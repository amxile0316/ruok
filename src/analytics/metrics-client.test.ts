import test from 'node:test'
import assert from 'node:assert/strict'
import {fetchWorks,workFromSnapshot,worksFromDays,type FetchLike,type Snapshot} from './metrics-client.ts'

const snapshot = (patch: Partial<Snapshot> = {}): Snapshot => ({
  day: '2026-12-01', platform: 'xiaohongshu', platformWorkId: 'note-1', workId: null,
  views: null, likes: null, comments: null, saves: null, shares: null,
  extra: null, source: 'csv', collectedAt: '2026-12-01T00:00:00.000Z', ...patch,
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
