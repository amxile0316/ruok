import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { standardApi } from './standard/api.ts';
import { closeMetricsDatabase } from './metrics/db.ts';

const ENV = ['RUOK_METRICS_DB', 'OPENTAKE_STANDARD_USER_DATA', 'LINKREADER_SYSTEM_SETTINGS_FILE', 'LINK_READER_PROJECTS_DIR'];

/** 整个服务端都指到临时目录：运营库、系统设置、工程目录都不碰真实用户数据。 */
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruok-metrics-api-'));
  const before = ENV.map(name => process.env[name]);
  process.env.RUOK_METRICS_DB = path.join(dir, 'metrics.db');
  process.env.OPENTAKE_STANDARD_USER_DATA = dir;
  process.env.LINKREADER_SYSTEM_SETTINGS_FILE = path.join(dir, 'settings.json');
  process.env.LINK_READER_PROJECTS_DIR = path.join(dir, 'projects');
  return {
    done() {
      closeMetricsDatabase();
      ENV.forEach((name, index) => {
        const value = before[index];
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      });
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

const CSV = [
  '日期,平台,平台作品id,播放,点赞,评论,收藏,转发',
  '2026-12-01,小红书,note-1,1200,80,12,30,6',
  '2026-12-02,小红书,note-1,2000,140,20,44,9',
  '2026-12-02,B站,v-1,1.2万,"1,234",60,210,18',
].join('\n');

test('运营数据 API 冒烟：导入 → 按天 → 单作品序列 → 导出 CSV', async () => {
  const f = fixture();
  const server = http.createServer((req, res) => void standardApi(req, res, () => { res.statusCode = 404; res.end(); }));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const imported = await fetch(`${base}/api/metrics/import`, { method: 'POST', body: JSON.stringify({ csv: CSV, source: 'csv' }) }).then(response => response.json());
    assert.equal(imported.ok, true);
    assert.deepEqual(imported.result, { inserted: 3, updated: 0, rejected: [], warnings: [] });

    const again = await fetch(`${base}/api/metrics/import`, { method: 'POST', body: JSON.stringify({ csv: CSV }) }).then(response => response.json());
    assert.deepEqual({ inserted: again.result.inserted, updated: again.result.updated }, { inserted: 0, updated: 3 });

    const works = await fetch(`${base}/api/metrics/works?from=2026-12-01&to=2026-12-31`).then(response => response.json());
    assert.equal(works.ok, true);
    assert.deepEqual(works.result.days.map((day: { day: string }) => day.day), ['2026-12-02', '2026-12-01']);
    assert.equal(works.result.days[0].works.length, 2);
    assert.equal(works.result.days[1].works[0].platformWorkId, 'note-1');

    const filtered = await fetch(`${base}/api/metrics/works?platform=B%E7%AB%99`).then(response => response.json());
    assert.deepEqual(filtered.result.days.map((day: { day: string }) => day.day), ['2026-12-02']);
    assert.equal(filtered.result.days[0].works[0].platform, 'bilibili');
    assert.equal(filtered.result.days[0].works[0].views, 12000);

    const series = await fetch(`${base}/api/metrics/works/note-1/series`).then(response => response.json());
    assert.equal(series.ok, true);
    assert.deepEqual(series.result.points.map((point: { day: string; views: number }) => [point.day, point.views]), [['2026-12-01', 1200], ['2026-12-02', 2000]]);

    const exported = await fetch(`${base}/api/metrics/export.csv`);
    assert.equal(exported.status, 200);
    assert.match(exported.headers.get('content-type') ?? '', /text\/csv/);
    const text = await exported.text();
    const lines = text.replace(/^\uFEFF/, '').trim().split('\n');
    assert.equal(lines[0], 'day,platform,platform_work_id,work_id,views,likes,comments,saves,shares,extra_json,source,collected_at,span_days');
    assert.equal(lines.length, 4);
    assert.ok(text.includes('2026-12-02,bilibili,v-1,,12000,1234,60,210,18,'), text);

    const rows = await fetch(`${base}/api/metrics/import`, {
      method: 'POST',
      body: JSON.stringify({ source: 'manual', rows: [{ day: '2026-12-03', platform: '抖音', platformWorkId: 'd-1', views: 5 }, { day: '不是日期', platform: '抖音', platformWorkId: 'd-2' }] }),
    }).then(response => response.json());
    assert.deepEqual(rows.result, { inserted: 1, updated: 0, rejected: [{ line: 2, error: '日期「不是日期」无法解析，请用 YYYY-MM-DD' }], warnings: [] });

    const followers = await fetch(`${base}/api/metrics/followers`).then(response => response.json());
    assert.deepEqual(followers.result.points, []);

    const badDate = await fetch(`${base}/api/metrics/works?from=2026/12/01`);
    assert.equal(badDate.status, 400);
    assert.match((await badDate.json()).error, /YYYY-MM-DD/);

    const unknown = await fetch(`${base}/api/metrics/nope`);
    assert.equal(unknown.status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    f.done();
  }
});

test('YouTube 评论证据接口：POST /api/metrics/youtube/comments 已接通，没贴视频直接返回中文 400', async () => {
  const f = fixture();
  const server = http.createServer((req, res) => void standardApi(req, res, () => { res.statusCode = 404; res.end(); }));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const bad = await fetch(`${base}/api/metrics/youtube/comments`, { method: 'POST', body: JSON.stringify({ videos: '  ' }) });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /没有可采集评论的 YouTube 视频/);
    const wrongMethod = await fetch(`${base}/api/metrics/youtube/comments`);
    assert.equal(wrongMethod.status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    f.done();
  }
});

test('B 站 UP 主蒸馏接口：POST /api/metrics/bilibili/distill 已接通，没贴 UP 主直接返回中文 400', async () => {
  const f = fixture();
  const server = http.createServer((req, res) => void standardApi(req, res, () => { res.statusCode = 404; res.end(); }));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const bad = await fetch(`${base}/api/metrics/bilibili/distill`, { method: 'POST', body: JSON.stringify({ channels: '  ' }) });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /没有可蒸馏的 B 站 UP 主/);
    const wrongMethod = await fetch(`${base}/api/metrics/bilibili/distill`);
    assert.equal(wrongMethod.status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    f.done();
  }
});

test('Reddit 证据接口：POST /api/metrics/reddit/evidence 已接通，空目标直接返回中文 400', async () => {
  const f = fixture();
  const server = http.createServer((req, res) => void standardApi(req, res, () => { res.statusCode = 404; res.end(); }));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const bad = await fetch(`${base}/api/metrics/reddit/evidence`, { method: 'POST', body: JSON.stringify({ targets: '  ' }) });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /没有可采集的 Reddit 社区或帖子/);
    const wrongMethod = await fetch(`${base}/api/metrics/reddit/evidence`);
    assert.equal(wrongMethod.status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    f.done();
  }
});

test('小红书首屏评论接口：POST /api/metrics/xiaohongshu/comments 已接通，空目标返回中文 400', async () => {
  const f = fixture();
  const server = http.createServer((req, res) => void standardApi(req, res, () => { res.statusCode = 404; res.end(); }));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const bad = await fetch(`${base}/api/metrics/xiaohongshu/comments`, { method: 'POST', body: JSON.stringify({ targets: '  ' }) });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /没有可采集的小红书笔记评论/);
    const wrongMethod = await fetch(`${base}/api/metrics/xiaohongshu/comments`);
    assert.equal(wrongMethod.status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    f.done();
  }
});

test('B 站评论接口：POST /api/metrics/bilibili/comments 已接通，空目标返回中文 400', async () => {
  const f = fixture();
  const server = http.createServer((req, res) => void standardApi(req, res, () => { res.statusCode = 404; res.end(); }));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const bad = await fetch(`${base}/api/metrics/bilibili/comments`, { method: 'POST', body: JSON.stringify({ targets: '  ' }) });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /没有可采集的 B 站评论作品/);
    const wrongMethod = await fetch(`${base}/api/metrics/bilibili/comments`);
    assert.equal(wrongMethod.status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    f.done();
  }
});

test('多平台直连证据接口：POST /api/metrics/evidence/collect 已接通，不支持的平台返回中文 400', async () => {
  const f = fixture();
  const server = http.createServer((req, res) => void standardApi(req, res, () => { res.statusCode = 404; res.end(); }));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const bad = await fetch(`${base}/api/metrics/evidence/collect`, { method: 'POST', body: JSON.stringify({ platform: 'tiktok', targets: 'x' }) });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /只支持 B 站、X、抖音与小红书/);
    const wrongMethod = await fetch(`${base}/api/metrics/evidence/collect`);
    assert.equal(wrongMethod.status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    f.done();
  }
});

test('账号粉丝写入：同日同平台覆盖、平台归一、非法日期 400', async () => {
  const f = fixture();
  const server = http.createServer((req, res) => void standardApi(req, res, () => { res.statusCode = 404; res.end(); }));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (body: unknown) => fetch(`${base}/api/metrics/followers`, { method: 'POST', body: JSON.stringify(body) });
  const points = async () => (await fetch(`${base}/api/metrics/followers`).then(response => response.json())).result.points as Record<string, unknown>[];
  try {
    const first = await post({ day: '2026-12-10', platform: 'B站', total: '1,200', gain: 30, loss: 5 });
    assert.equal(first.status, 200);
    const saved = (await first.json()).result;
    assert.deepEqual(
      { day: saved.day, platform: saved.platform, total: saved.total, gain: saved.gain, loss: saved.loss, source: saved.source },
      { day: '2026-12-10', platform: 'bilibili', total: 1200, gain: 30, loss: 5, source: 'manual' },
    );

    // 同一天同一平台再写一次：覆盖而不是新增，斜杠日期与别名平台也认
    const second = await post({ day: '2026/12/10', platform: '哔哩哔哩', total: 1300 });
    assert.equal(second.status, 200);
    const rows = await points();
    assert.equal(rows.length, 1);
    assert.deepEqual(
      { day: rows[0].day, platform: rows[0].platform, total: rows[0].total, gain: rows[0].gain, loss: rows[0].loss },
      { day: '2026-12-10', platform: 'bilibili', total: 1300, gain: null, loss: null },
    );

    const badDay = await post({ day: '2026-13-01', platform: '抖音', total: 10 });
    assert.equal(badDay.status, 400);
    assert.match((await badDay.json()).error, /无法解析，请用 YYYY-MM-DD/);

    const noTotal = await post({ day: '2026-12-11', platform: '抖音' });
    assert.equal(noTotal.status, 400);
    assert.match((await noTotal.json()).error, /粉丝总数/);

    const badPlatform = await post({ day: '2026-12-11', platform: '快手', total: 10 });
    assert.equal(badPlatform.status, 400);
    assert.match((await badPlatform.json()).error, /不认识的平台/);

    // 被拒的写入不能落库
    assert.equal((await points()).length, 1);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    f.done();
  }
});
