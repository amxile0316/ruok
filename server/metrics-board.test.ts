import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { closeMetricsDatabase, metricsDatabase } from './metrics/db.ts';
import { upsertRows } from './metrics/importer.ts';
import { buildBoard, shiftDay, todayLocal } from './metrics-board.ts';
import { standardApi } from './standard/api.ts';

const ENV = ['RUOK_METRICS_DB', 'OPENTAKE_STANDARD_USER_DATA', 'LINKREADER_SYSTEM_SETTINGS_FILE', 'LINK_READER_PROJECTS_DIR'];

/** 每个用例一个临时库：运营库指到临时目录，断言之间互不影响。 */
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruok-metrics-board-'));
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

const note = (patch: Record<string, unknown>) => ({
  day: '2026-12-13', platform: '小红书', platformWorkId: 'note-1',
  views: 0, likes: 0, comments: 0, saves: 0, shares: 0, ...patch,
});

test('空库：卡片全 0、环比 null、趋势与空白天数全 null', () => {
  const f = fixture();
  try {
    const board = buildBoard({ days: 7, today: '2026-12-13' });
    assert.deepEqual(board.range, { from: '2026-12-07', to: '2026-12-13', days: 7 });
    for (const key of ['views', 'interaction', 'follows'] as const) {
      assert.deepEqual(board.cards[key], { value: 0, previous: 0, delta: null }, key);
    }
    // 播放为 0 时互动率只能是 null，不能是 0 或 NaN
    assert.deepEqual(board.cards.engagementRate, { value: null, previous: null, delta: null });
    assert.deepEqual(board.trend.map(point => point.day), ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']);
    assert.ok(board.trend.every(point => point.views === null && point.interaction === null && point.follows === null));
    assert.deepEqual(board.platforms, []);
    assert.deepEqual(board.topWorks, []);
    assert.deepEqual(board.health, {
      staleWorks: 0, titleFallbackWorks: 0, lastCollectedAt: null, emptyDays: 7,
      lastDataDay: null, daysSinceLastData: null, platformFreshness: [], intervalDays: [],
    });
  } finally {
    f.done();
  }
});

test('单日数据：只有那天有点，其余日期是 null 而不是 0', () => {
  const f = fixture();
  try {
    upsertRows([note({ day: '2026-12-13', views: 1200, likes: 80, comments: 12, saves: 30, shares: 6, extra: { follows: 6 } })], 'csv');
    const board = buildBoard({ days: 7, today: '2026-12-13' });
    assert.deepEqual(board.cards.views, { value: 1200, previous: 0, delta: null });
    assert.deepEqual(board.cards.interaction, { value: 128, previous: 0, delta: null });
    assert.deepEqual(board.cards.follows, { value: 6, previous: 0, delta: null });
    assert.equal(board.cards.engagementRate.value, 128 / 1200);
    assert.equal(board.cards.engagementRate.delta, null);

    const filled = board.trend.filter(point => point.views !== null);
    assert.deepEqual(filled, [{ day: '2026-12-13', views: 1200, interaction: 128, follows: 6 }]);
    assert.equal(board.trend.length, 7);
    assert.equal(board.health.emptyDays, 6);
    assert.equal(board.platforms.length, 1);
    assert.deepEqual(board.platforms[0], { platform: 'xiaohongshu', platformName: '小红书', views: 1200, interaction: 128, engagementRate: 128 / 1200, works: 1 });
  } finally {
    f.done();
  }
});

test('跨两个周期：卡片给出环比，上一周期为 0 时环比仍是 null', () => {
  const f = fixture();
  try {
    upsertRows([
      // 当前周期 2026-12-08 ~ 2026-12-10
      note({ day: '2026-12-09', views: 1200, likes: 60, extra: { follows: 6 } }),
      // 上一周期 2026-12-05 ~ 2026-12-07
      note({ day: '2026-12-06', views: 800, likes: 40, extra: { follows: 4 } }),
    ], 'csv');
    const board = buildBoard({ days: 3, today: '2026-12-10' });
    assert.deepEqual(board.range, { from: '2026-12-08', to: '2026-12-10', days: 3 });
    assert.deepEqual(board.cards.views, { value: 1200, previous: 800, delta: 0.5 });
    assert.deepEqual(board.cards.interaction, { value: 60, previous: 40, delta: 0.5 });
    assert.deepEqual(board.cards.follows, { value: 6, previous: 4, delta: 0.5 });
    assert.deepEqual(board.cards.engagementRate, { value: 0.05, previous: 0.05, delta: 0 });

    // 当前周期没有数据、上一周期有：环比是 -100%，不是一个假的 null
    const shifted = buildBoard({ days: 3, today: '2026-12-13' });
    assert.deepEqual(shifted.cards.views, { value: 0, previous: 1200, delta: -1 });

    // 上一周期为 0：没有可比基准，环比退回 null 而不是把 0 当分母算出无穷大
    const fresh = buildBoard({ days: 3, today: '2026-12-08' });
    assert.deepEqual(fresh.cards.views, { value: 800, previous: 0, delta: null });
    assert.equal(fresh.cards.engagementRate.delta, null);
  } finally {
    f.done();
  }
});

test('播放为 0 时互动率是 null：卡片、平台、排行三处都不返回 0 或 NaN', () => {
  const f = fixture();
  try {
    upsertRows([note({ day: '2026-12-13', views: 0, likes: 5, comments: 0, saves: 0, shares: 0 })], 'csv');
    const board = buildBoard({ days: 7, today: '2026-12-13' });
    assert.equal(board.cards.views.value, 0);
    assert.equal(board.cards.interaction.value, 5);
    assert.equal(board.cards.engagementRate.value, null);
    assert.equal(board.platforms[0].views, 0);
    assert.equal(board.platforms[0].engagementRate, null);
    assert.equal(board.topWorks[0].views, 0);
    assert.equal(board.topWorks[0].engagementRate, null);
    // 当天的播放就是 0（有数据），不能和「没有数据」的 null 混为一谈
    assert.deepEqual(board.trend[6], { day: '2026-12-13', views: 0, interaction: 5, follows: null });
    assert.ok(!JSON.stringify(board).includes('NaN'));
  } finally {
    f.done();
  }
});

test('趋势缺口：断档日期给 null，相邻日期照常有值', () => {
  const f = fixture();
  try {
    upsertRows([
      note({ day: '2026-12-01', platformWorkId: 'note-1', views: 100, likes: 10 }),
      note({ day: '2026-12-03', platformWorkId: 'note-1', views: 300, likes: 30 }),
      note({ day: '2026-12-03', platform: '抖音', platformWorkId: 'd-1', views: 900, likes: 90 }),
    ], 'csv');
    const board = buildBoard({ days: 5, today: '2026-12-05' });
    assert.deepEqual(board.trend, [
      { day: '2026-12-01', views: 100, interaction: 10, follows: null },
      { day: '2026-12-02', views: null, interaction: null, follows: null },
      { day: '2026-12-03', views: 1200, interaction: 120, follows: null },
      { day: '2026-12-04', views: null, interaction: null, follows: null },
      { day: '2026-12-05', views: null, interaction: null, follows: null },
    ]);
    assert.equal(board.health.emptyDays, 3);
    assert.deepEqual(board.platforms.map(item => [item.platformName, item.views]), [['抖音', 900], ['小红书', 400]]);
  } finally {
    f.done();
  }
});

test('作品排行：title: 还原成标题，按播放降序截断到 10 条', () => {
  const f = fixture();
  try {
    const rows = Array.from({ length: 12 }, (_, index) => note({
      day: '2026-12-13',
      platformWorkId: `note-${index}`,
      views: (index + 1) * 100,
      likes: index + 1,
    }));
    // 一条用标题兜底的作品：标题要从 `title:` 前缀还原，播放最高排第一
    rows.push(note({ day: '2026-12-13', platformWorkId: 'title:同标题作品', views: 5000, likes: 50, comments: 5 }));
    upsertRows(rows, 'csv');

    const board = buildBoard({ days: 7, today: '2026-12-13' });
    assert.equal(board.topWorks.length, 10);
    assert.equal(board.topWorks[0].title, '同标题作品');
    assert.equal(board.topWorks[0].platformWorkId, 'title:同标题作品');
    assert.equal(board.topWorks[0].views, 5000);
    assert.equal(board.topWorks[0].engagementRate, 55 / 5000);
    assert.equal(board.topWorks[0].day, '2026-12-13');
    assert.deepEqual(board.topWorks.slice(1).map(work => work.views), [1200, 1100, 1000, 900, 800, 700, 600, 500, 400]);
    // 排行里每条都带平台中文名，界面不用再查表
    assert.equal(board.topWorks[1].platformName, '小红书');
    assert.equal(board.health.titleFallbackWorks, 1);
  } finally {
    f.done();
  }
});

test('数据健康：超过 14 天未回填的作品跨区间也要算进来', () => {
  const f = fixture();
  try {
    upsertRows([
      // 25 天前之后再没数据：区间只看 7 天会漏掉它，health 必须照算
      note({ day: '2026-11-18', platformWorkId: 'stale-1', views: 100, likes: 1 }),
      note({ day: '2026-12-12', platformWorkId: 'fresh-1', views: 200, likes: 2 }),
    ], 'csv');
    const board = buildBoard({ days: 7, today: '2026-12-13' });
    assert.equal(board.health.staleWorks, 1);
    assert.equal(board.health.titleFallbackWorks, 0);
    assert.match(String(board.health.lastCollectedAt), /^\d{4}-\d{2}-\d{2}T/);
  } finally {
    f.done();
  }
});

test('采集断档：最近数据日、断档天数与各平台新鲜度按今天算', () => {
  const f = fixture();
  try {
    upsertRows([
      note({ day: '2026-12-10', platform: 'B站', platformWorkId: 'v-1', views: 100, likes: 1 }),
      note({ day: '2026-12-12', platform: '小红书', platformWorkId: 'note-1', views: 200, likes: 2 }),
    ], 'csv');
    const gap = buildBoard({ days: 7, today: '2026-12-13' });
    assert.equal(gap.health.lastDataDay, '2026-12-12');
    assert.equal(gap.health.daysSinceLastData, 1);
    assert.deepEqual(gap.health.platformFreshness, [
      { platform: 'bilibili', platformName: 'B 站', lastDay: '2026-12-10', daysSince: 3 },
      { platform: 'xiaohongshu', platformName: '小红书', lastDay: '2026-12-12', daysSince: 1 },
    ]);

    // 当天已采：断档 0 天；平台过滤只算该平台
    upsertRows([note({ day: '2026-12-13', platform: '小红书', platformWorkId: 'note-1', views: 50, likes: 1 })], 'csv');
    const fresh = buildBoard({ days: 7, today: '2026-12-13', platform: '小红书' });
    assert.equal(fresh.health.lastDataDay, '2026-12-13');
    assert.equal(fresh.health.daysSinceLastData, 0);
    assert.deepEqual(fresh.health.platformFreshness, [{ platform: 'xiaohongshu', platformName: '小红书', lastDay: '2026-12-13', daysSince: 0 }]);
  } finally {
    f.done();
  }
});

test('区间增量：跨天补采的行按 span_days 标进 health.intervalDays，数值保留但不算普通单日', () => {
  const f = fixture();
  try {
    upsertRows([
      // 漏采 3 天后补采：这行差额是 3 天的区间增量
      note({ day: '2026-12-10', platformWorkId: 'note-1', views: 900, likes: 90, spanDays: 3 }),
      note({ day: '2026-12-11', platformWorkId: 'note-2', views: 100, likes: 10 }),
    ], 'csv');
    const board = buildBoard({ days: 5, today: '2026-12-13' });
    assert.deepEqual(board.health.intervalDays, [{ day: '2026-12-10', spanDays: 3 }]);
    // 数值仍在趋势与卡片里，但界面会按 intervalDays 标成区间增量
    assert.equal(board.trend.find(point => point.day === '2026-12-10')?.views, 900);
    assert.equal(board.cards.views.value, 1000);

    // 粉丝跨天补采也记区间增量：gain 仍参与涨粉合计，同一天标出来
    metricsDatabase().prepare(`INSERT INTO account_followers (day, platform, total, gain, loss, source, collected_at, span_days) VALUES ('2026-12-12', 'bilibili', 1500, 300, NULL, 'api', '2026-12-12T01:00:00.000Z', 4)`).run();
    const withFollowers = buildBoard({ days: 5, today: '2026-12-13', platform: 'B 站' });
    assert.deepEqual(withFollowers.health.intervalDays, [{ day: '2026-12-12', spanDays: 4 }]);
    assert.equal(withFollowers.cards.follows.value, 300);
  } finally {
    f.done();
  }
});

test('days 参数校验：只收 1–180 的整数，缺省 30', () => {
  const f = fixture();
  try {
    assert.equal(buildBoard({ today: '2026-12-13' }).range.days, 30);
    assert.equal(buildBoard({ days: 180, today: '2026-12-13' }).range.days, 180);
    assert.equal(buildBoard({ days: '30', today: '2026-12-13' }).range.days, 30);
    assert.equal(buildBoard({ days: 1, today: '2026-12-13' }).trend.length, 1);

    assert.throws(() => buildBoard({ days: 0 }), /days 超出范围：只支持 1 到 180 天/);
    assert.throws(() => buildBoard({ days: 999 }), /days 超出范围：只支持 1 到 180 天/);
    assert.throws(() => buildBoard({ days: -1 }), /days 需要是 1 到 180 之间的整数/);
    assert.throws(() => buildBoard({ days: 'abc' }), /days 需要是 1 到 180 之间的整数/);
    assert.throws(() => buildBoard({ days: 1.5 }), /days 需要是 1 到 180 之间的整数/);
    assert.throws(() => buildBoard({ days: 7, platform: '快手' }), /不认识的平台/);
  } finally {
    f.done();
  }
});

test('看板接口：默认 30 天、平台可过滤、非法 days 给 400 中文错误', async () => {
  const f = fixture();
  const server = http.createServer((req, res) => void standardApi(req, res, () => { res.statusCode = 404; res.end(); }));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    // 接口里没有 today 参数，这里用真实「今天」往前推两天，避免写死日期后过期
    const day = shiftDay(todayLocal(), -2);
    upsertRows([
      note({ day, platformWorkId: 'note-1', views: 1200, likes: 60 }),
      note({ day, platform: 'B站', platformWorkId: 'v-1', views: 300, likes: 30 }),
    ], 'csv');

    const all = await fetch(`${base}/api/metrics/board`).then(response => response.json());
    assert.equal(all.ok, true);
    assert.equal(all.result.range.days, 30);
    assert.deepEqual(all.result.platforms.map((item: { platform: string }) => item.platform), ['xiaohongshu', 'bilibili']);
    assert.equal(all.result.trend.at(-3).views, 1500);

    const only = await fetch(`${base}/api/metrics/board?days=7&platform=${encodeURIComponent('B 站')}`).then(response => response.json());
    assert.deepEqual(only.result.platforms, [{ platform: 'bilibili', platformName: 'B 站', views: 300, interaction: 30, engagementRate: 0.1, works: 1 }]);

    for (const query of ['days=0', 'days=999', 'days=abc']) {
      const bad = await fetch(`${base}/api/metrics/board?${query}`);
      assert.equal(bad.status, 400, query);
      assert.match((await bad.json()).error, /days/, query);
    }
    const badPlatform = await fetch(`${base}/api/metrics/board?platform=${encodeURIComponent('快手')}`);
    assert.equal(badPlatform.status, 400);
    assert.match((await badPlatform.json()).error, /不认识的平台/);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    f.done();
  }
});