import test from 'node:test'
import assert from 'node:assert/strict'
import {fetchBoard,fetchWorks,workFromSnapshot,worksFromDays,type Board,type FetchLike,type Snapshot} from './metrics-client.ts'

const snapshot = (patch: Partial<Snapshot> = {}): Snapshot => ({
  day: '2026-12-01', platform: 'xiaohongshu', platformWorkId: 'note-1', workId: null,
  views: null, likes: null, comments: null, saves: null, shares: null,
  extra: null, source: 'csv', collectedAt: '2026-12-01T00:00:00.000Z', spanDays: 1, ...patch,
})

test('服务端的 null 指标收口成 0，NaN 出现在任何数值位上都不外泄', () => {
  const empty = workFromSnapshot(snapshot())
  for (const key of ['views', 'likes', 'comments', 'shares', 'saves', 'follows'] as const) assert.equal(empty[key], 0, key)
  const messy = workFromSnapshot(snapshot({views: Number.NaN, likes: Number.POSITIVE_INFINITY, extra: {follows: 7, odd: Number.NaN}}))
  assert.equal(messy.views, 0)
  assert.equal(messy.likes, 0)
  assert.equal(messy.follows, 7)
  assert.deepEqual(messy.extra, {follows: 7})
  assert.ok(Object.values(messy).every(value => typeof value !== 'number' || Number.isFinite(value)))
  // CSV 没给作品 ID 时服务端退成 title:标题，这里还原成标题
  assert.equal(workFromSnapshot(snapshot({platformWorkId: 'title:同标题'})).title, '同标题')
  assert.equal(workFromSnapshot(snapshot({platformWorkId: 'note-1', workId: 'w-1'})).id, 'w-1')
  // 跨天补采的区间增量：spanDays 并进 extra，界面据此提示
  assert.deepEqual(workFromSnapshot(snapshot({spanDays: 3})).extra, {spanDays: 3})
  assert.equal(workFromSnapshot(snapshot({spanDays: 1})).extra, undefined)
})

test('平台 id 走映射表变中文名，表里没有的原样保留', () => {
  assert.equal(workFromSnapshot(snapshot({platform: 'bilibili'})).platform, 'B 站')
  assert.equal(workFromSnapshot(snapshot({platform: 'douyin'})).platform, '抖音')
  assert.equal(workFromSnapshot(snapshot({platform: 'shipinhao'})).platform, '视频号')
  assert.equal(workFromSnapshot(snapshot({platform: 'kuaishou'})).platform, 'kuaishou')
  assert.equal(workFromSnapshot(snapshot({platform: ''})).platform, '')
})

test('同一天多平台多作品归并：每条作品只取最近一天的快照', () => {
  const days = [
    {day: '2026-12-03', works: [
      snapshot({day: '2026-12-03', platform: 'xiaohongshu', platformWorkId: 'note-1', views: 300}),
      snapshot({day: '2026-12-03', platform: 'bilibili', platformWorkId: 'note-1', views: 900}),
    ]},
    {day: '2026-12-02', works: [
      snapshot({day: '2026-12-02', platform: 'xiaohongshu', platformWorkId: 'note-1', views: 200}),
      snapshot({day: '2026-12-02', platform: 'douyin', platformWorkId: 'd-1', views: 50}),
    ]},
    {day: '2026-12-01', works: [
      snapshot({day: '2026-12-01', platform: 'douyin', platformWorkId: 'd-1', views: 10}),
    ]},
  ]
  const works = worksFromDays(days)
  assert.deepEqual(works.map(work => [work.platform, work.platformWorkId, work.publishedAt, work.views]), [
    ['小红书', 'note-1', '2026-12-03', 300],
    ['B 站', 'note-1', '2026-12-03', 900],
    ['抖音', 'd-1', '2026-12-02', 50],
  ])
  assert.deepEqual(worksFromDays([]), [])
})

test('接口失败时抛错，调用方可以走回落路径；空结果给出说明文案', async () => {
  const offline: FetchLike = async () => { throw Error('接口连不上') }
  await assert.rejects(() => fetchWorks(offline), /接口连不上/)

  const refused: FetchLike = async () => ({ok: false, json: async () => ({ok: false, error: '运营数据接口不可用'})})
  await assert.rejects(() => fetchWorks(refused), /运营数据接口不可用/)

  const broken: FetchLike = async () => ({ok: true, json: async () => ({ok: true, result: {days: [{day: '2026-12-04', works: [snapshot({day: '2026-12-04', views: 12})]}]}})})
  const fetched = await fetchWorks(broken)
  assert.equal(fetched.works.length, 1)
  assert.equal(fetched.works[0].views, 12)
  assert.equal(fetched.note, '')

  const nothing: FetchLike = async () => ({ok: true, json: async () => ({ok: true, result: {days: []}})})
  assert.deepEqual(await fetchWorks(nothing), {works: [], note: '服务端还没有入库数据'})
})

const board: Board = {
  range: {from: '2026-12-07', to: '2026-12-13', days: 7},
  cards: {
    views: {value: 1200, previous: 0, delta: null},
    interaction: {value: 128, previous: 0, delta: null},
    engagementRate: {value: 128 / 1200, previous: null, delta: null},
    follows: {value: 6, previous: 0, delta: null},
  },
  trend: [
    {day: '2026-12-12', views: null, interaction: null, follows: null},
    {day: '2026-12-13', views: 1200, interaction: 128, follows: 6},
  ],
  platforms: [{platform: 'xiaohongshu', platformName: '小红书', views: 1200, interaction: 128, engagementRate: 128 / 1200, works: 1}],
  topWorks: [{platformWorkId: 'title:同标题', title: '同标题', platform: 'xiaohongshu', platformName: '小红书', views: 1200, interaction: 128, engagementRate: 128 / 1200, day: '2026-12-13'}],
  health: {
    staleWorks: 0, titleFallbackWorks: 1, lastCollectedAt: '2026-12-13T01:02:03.000Z', emptyDays: 1,
    lastDataDay: '2026-12-13', daysSinceLastData: 0,
    platformFreshness: [{platform: 'xiaohongshu', platformName: '小红书', lastDay: '2026-12-13', daysSince: 0}],
    intervalDays: [{day: '2026-12-13', spanDays: 3}],
  },
}

test('看板取数：带 days 与平台参数，失败抛中文错误让界面给重试', async () => {
  const urls: string[] = []
  const ok: FetchLike = async input => { urls.push(input); return {ok: true, json: async () => ({ok: true, result: board})} }
  assert.deepEqual(await fetchBoard({days: 7, platform: '小红书'}, ok), board)
  assert.equal(urls[0], '/api/metrics/board?days=7&platform=%E5%B0%8F%E7%BA%A2%E4%B9%A6')
  // 不传参数默认 30 天，也不带平台
  await fetchBoard({}, ok)
  assert.equal(urls[1], '/api/metrics/board?days=30')

  const refused: FetchLike = async () => ({ok: false, json: async () => ({ok: false, error: 'days 超出范围：只支持 1 到 180 天，收到 0'})})
  await assert.rejects(() => fetchBoard({days: 0}, refused), /days 超出范围/)
  const empty: FetchLike = async () => ({ok: true, json: async () => ({ok: true})})
  await assert.rejects(() => fetchBoard({}, empty), /看板接口不可用/)
})
