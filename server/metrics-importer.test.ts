import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { metricsDatabase, closeMetricsDatabase } from './metrics/db.ts';
import { migrateMetrics, schemaVersion, tableColumns } from './metrics/migrate.ts';
import { SCHEMA_VERSION, TABLES } from './metrics/schema.ts';
import { importCsv, normalizePlatform, parseCount, upsertRows } from './metrics/importer.ts';
import { workSeries } from './metrics-api.ts';

/** 每个用例独占一个临时库：RUOK_METRICS_DB 指过去，收尾时关闭连接再删目录。 */
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruok-metrics-'));
  const before = process.env.RUOK_METRICS_DB;
  process.env.RUOK_METRICS_DB = path.join(dir, 'metrics.db');
  return {
    file: process.env.RUOK_METRICS_DB,
    done() {
      closeMetricsDatabase();
      if (before === undefined) delete process.env.RUOK_METRICS_DB;
      else process.env.RUOK_METRICS_DB = before;
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

const count = (sql: string, ...params: string[]) =>
  Number((metricsDatabase().prepare(sql).get(...params) as { n: number }).n);

test('迁移幂等：连续三次迁移表结构与版本号一致', () => {
  const f = fixture();
  try {
    const db = metricsDatabase();
    migrateMetrics(db);
    const structure = () => ({ version: schemaVersion(db), tables: Object.fromEntries(TABLES.map(table => [table.name, tableColumns(db, table.name)])) });
    const first = structure();
    assert.equal(first.version, SCHEMA_VERSION);
    migrateMetrics(db);
    migrateMetrics(db);
    assert.deepEqual(structure(), first);
  } finally { f.done(); }
});

test('迁移补列：缺列的旧库补上列且保留已有数据', () => {
  const f = fixture();
  try {
    const legacy = new DatabaseSync(f.file);
    legacy.exec('CREATE TABLE metric_snapshots (day TEXT NOT NULL, platform TEXT NOT NULL, platform_work_id TEXT NOT NULL, views INTEGER, PRIMARY KEY (day, platform, platform_work_id))');
    legacy.exec("INSERT INTO metric_snapshots VALUES ('2026-12-01', 'x', 'old-1', 10)");
    legacy.close();
    const db = metricsDatabase();
    migrateMetrics(db);
    const columns = tableColumns(db, 'metric_snapshots');
    for (const name of ['work_id', 'likes', 'comments', 'saves', 'shares', 'extra_json', 'source', 'collected_at', 'span_days']) assert.ok(columns.includes(name), name);
    assert.ok(tableColumns(db, 'account_followers').includes('span_days'));
    assert.equal((db.prepare('SELECT views FROM metric_snapshots').get() as { views: number }).views, 10);
    assert.equal(schemaVersion(db), SCHEMA_VERSION);
  } finally { f.done(); }
});

const DAILY = [
  '日期,平台,平台作品id,播放,点赞,评论,收藏,转发',
  '2026-12-01,小红书,note-1,1200,80,12,30,6',
  '2026-12-02,小红书,note-1,2000,140,20,44,9',
].join('\n');

test('重复导入不翻倍：同一份 CSV 导两次行数不变，第二次全是更新', () => {
  const f = fixture();
  try {
    const first = importCsv(DAILY);
    assert.deepEqual({ inserted: first.inserted, updated: first.updated }, { inserted: 2, updated: 0 });
    assert.deepEqual(first.rejected, []);
    const second = importCsv(DAILY);
    assert.equal(second.inserted, 0);
    assert.equal(second.updated, 2);
    assert.equal(count('SELECT COUNT(*) AS n FROM metric_snapshots'), 2);
    const same = upsertRows([{ day: '2026-12-01', platform: '小红书', platformWorkId: 'note-1', views: 1200 }]);
    assert.deepEqual(same, { inserted: 0, updated: 1 });
    const batch = upsertRows([
      { day: '2026-12-03', platform: 'xhs', platformWorkId: 'note-2', views: 1 },
      { day: '2026-12-03', platform: 'xiaohongshu', platformWorkId: 'note-2', views: 9 },
    ]);
    assert.deepEqual(batch, { inserted: 1, updated: 0 });
    assert.equal(count('SELECT COUNT(*) AS n FROM metric_snapshots'), 3);
    assert.equal((metricsDatabase().prepare("SELECT views FROM metric_snapshots WHERE day='2026-12-03'").get() as { views: number }).views, 9);
  } finally { f.done(); }
});

test('中文单位与千分位：1.2万、1,234、2.5w 都按整数入库', () => {
  const f = fixture();
  try {
    assert.equal(parseCount('1.2万'), 12000);
    assert.equal(parseCount('1,234'), 1234);
    assert.equal(parseCount('2.5w'), 25000);
    assert.equal(parseCount('1.5亿'), 150_000_000);
    assert.equal(parseCount(''), null);
    assert.equal(parseCount('  '), null);
    assert.equal(parseCount('很多'), null);
    assert.equal(parseCount(Number.NaN), null);
    const csv = ['日期,平台,作品id,播放,点赞', '2026-12-03,B站,v-1,1.2万,"1,234"'].join('\n');
    const result = importCsv(csv);
    assert.deepEqual(result.rejected, []);
    const row = metricsDatabase().prepare('SELECT platform, views, likes FROM metric_snapshots').get() as Record<string, unknown>;
    assert.deepEqual({ ...row }, { platform: 'bilibili', views: 12000, likes: 1234 });
  } finally { f.done(); }
});

test('非法行整行拒绝：报行号与原因，表里不留脏数据', () => {
  const f = fixture();
  try {
    const csv = [
      '日期,平台,作品id,播放',
      '2026-12-04,xhs,ok-1,100',
      '2026-99-01,xhs,bad-day,50',
      ',抖音,no-day,10',
      '2026-12-04,头条,bad-platform,10',
      '2026-12-04,xhs,bad-number,abc',
    ].join('\n');
    const result = importCsv(csv);
    assert.equal(result.inserted, 1);
    assert.equal(result.updated, 0);
    assert.deepEqual(result.rejected.map(item => item.line), [3, 4, 5, 6]);
    assert.match(result.rejected[0].error, /日期/);
    assert.match(result.rejected[1].error, /日期为空/);
    assert.match(result.rejected[2].error, /不认识的平台/);
    assert.match(result.rejected[3].error, /不是数字/);
    assert.equal(count('SELECT COUNT(*) AS n FROM metric_snapshots'), 1);
    assert.deepEqual(metricsDatabase().prepare('SELECT platform_work_id FROM metric_snapshots').all().map(row => (row as { platform_work_id: string }).platform_work_id), ['ok-1']);
  } finally { f.done(); }
});

test('平台归一：B站、xhs、视频号落到固定 id，未知平台报中文错误', () => {
  const f = fixture();
  try {
    assert.equal(normalizePlatform('B站'), 'bilibili');
    assert.equal(normalizePlatform('B 站'), 'bilibili');
    assert.equal(normalizePlatform('bilibili'), 'bilibili');
    assert.equal(normalizePlatform('xhs'), 'xiaohongshu');
    assert.equal(normalizePlatform('小红书'), 'xiaohongshu');
    assert.equal(normalizePlatform('xiaohongshu'), 'xiaohongshu');
    assert.equal(normalizePlatform('抖音'), 'douyin');
    assert.equal(normalizePlatform('视频号'), 'shipinhao');
    assert.equal(normalizePlatform('channels'), 'shipinhao');
    assert.equal(normalizePlatform('YouTube'), 'youtube');
    assert.equal(normalizePlatform('Twitter'), 'x');
    assert.throws(() => normalizePlatform('快手'), /不认识的平台/);
    assert.throws(() => normalizePlatform(undefined), /不认识的平台/);
    const csv = ['日期,平台,作品id,播放', '2026-12-06,B 站,v-2,10', '2026-12-06,视频号,s-2,20', '2026-12-06,xhs,n-2,30'].join('\n');
    assert.deepEqual(importCsv(csv).rejected, []);
    assert.deepEqual(
      metricsDatabase().prepare('SELECT platform FROM metric_snapshots ORDER BY platform').all().map(row => (row as { platform: string }).platform),
      ['bilibili', 'shipinhao', 'xiaohongshu'],
    );
  } finally { f.done(); }
});

test('缺失指标写 NULL 而非 0，序列不返回 NaN', () => {
  const f = fixture();
  try {
    const csv = ['日期,平台,作品id,播放', '2026-12-05,bilibili,v-9,300'].join('\n');
    assert.deepEqual(importCsv(csv).rejected, []);
    const row = metricsDatabase().prepare('SELECT views, likes, comments, saves, shares FROM metric_snapshots').get() as Record<string, number | null>;
    assert.equal(row.views, 300);
    for (const key of ['likes', 'comments', 'saves', 'shares']) assert.equal(row[key], null, key);
    const series = workSeries('v-9');
    assert.equal(series.points.length, 1);
    assert.equal(series.points[0].likes, null);
    assert.equal(series.points[0].extra, null);
    assert.ok(series.points.every(point => Object.values(point).every(value => !(typeof value === 'number' && Number.isNaN(value)))));
  } finally { f.done(); }
});

test('本应用导出的 CSV 能原样导回：发布日期与中文表头都认得', () => {
  const f = fixture();
  try {
    const csv = [
      '标题,平台,发布日期,时长,风格,钩子,题材,播放,点赞,评论,转发,收藏,涨粉',
      '测试作品,B 站,2026-12-01,42,口播,提问,效率,"1.2万",340,12,8,120,36',
      '另一条,小红书,2026-12-02,30,剧情,反转,生活,8600,210,6,3,90,12',
    ].join('\n');
    const result = importCsv(csv);
    assert.deepEqual(result.rejected, []);
    assert.equal(result.inserted, 2);
    const rows = metricsDatabase().prepare('SELECT day, platform, views, extra_json FROM metric_snapshots ORDER BY day').all() as Record<string, string | number>[];
    assert.deepEqual(rows.map(row => [row.day, row.platform, row.views]), [['2026-12-01', 'bilibili', 12000], ['2026-12-02', 'xiaohongshu', 8600]]);
    assert.equal(JSON.parse(String(rows[0].extra_json)).follows, 36);
  } finally { f.done(); }
});

test('表头「平台作品ID」认得；缺 ID 的行按标题兜底并给出合并风险提示', () => {
  const f = fixture();
  try {
    const csv = [
      '标题,平台,发布日期,时长,风格,钩子,题材,播放,点赞,评论,转发,收藏,涨粉,平台作品ID',
      '带ID,B 站,2026-12-07,40,,,,100,1,2,3,4,5,bili-77',
      '同标题,小红书,2026-12-07,30,,,,200,1,2,3,4,5,',
      '同标题,小红书,2026-12-07,30,,,,999,1,2,3,4,5,',
      '同标题,小红书,2026-12-08,30,,,,300,1,2,3,4,5,',
    ].join('\n');
    const result = importCsv(csv);
    assert.deepEqual(result.rejected, []);
    assert.equal(result.rows, 4);
    // 同一天同标题的两行被合并成一条，这正是提示要说的风险
    assert.deepEqual({ inserted: result.inserted, updated: result.updated }, { inserted: 3, updated: 0 });
    assert.equal(result.warnings.length, 1);
    assert.match(result.warnings[0], /3 行没有平台作品 ID/);
    assert.match(result.warnings[0], /合并/);
    const ids = metricsDatabase().prepare('SELECT platform_work_id, views FROM metric_snapshots ORDER BY platform_work_id, day').all() as { platform_work_id: string; views: number | null }[];
    assert.deepEqual(ids.map(row => row.platform_work_id), ['bili-77', 'title:同标题', 'title:同标题']);
    assert.equal(ids.find(row => row.platform_work_id === 'title:同标题' && row.views === 999)?.views, 999);

    // 带空格的「平台作品 ID」也认得，命中后不再有兜底提示
    const spaced = ['标题,平台,发布日期,平台作品 ID,播放', '带空格,xhs,2026-12-09,note-9,10'].join('\n');
    const second = importCsv(spaced);
    assert.deepEqual(second.rejected, []);
    assert.deepEqual(second.warnings, []);
    assert.ok((metricsDatabase().prepare("SELECT 1 AS hit FROM metric_snapshots WHERE platform_work_id='note-9'").get() as { hit: number } | undefined)?.hit);
  } finally { f.done(); }
});
