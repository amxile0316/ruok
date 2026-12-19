import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DAILY_COLLECT_STORAGE,
  describeCollectConfig,
  loadDailyCollectConfigs,
  removeDailyCollectConfig,
  runDailyCollect,
  saveDailyCollectConfig,
  summarizeDailyCollect,
  type DailyCollectOutcome,
} from './daily-collect.ts'
import type {CollectResult} from './metrics-client.ts'

function memoryStorage(seed: Record<string, string> = {}) {
  const values = new Map(Object.entries(seed))
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    values,
  }
}

const success = (platform: string, inserted = 1): CollectResult => ({
  runId: 1, platform, day: '2026-12-19', inserted, updated: 0, works: [], warnings: [], followers: null,
})

test('每日采集配置：按平台记住目标，读取时按固定平台顺序并去重', () => {
  const storage = memoryStorage()
  saveDailyCollectConfig({platform: 'youtube', targets: 'https://www.youtube.com/watch?v=abc', uid: '@chan'}, storage)
  saveDailyCollectConfig({platform: 'bilibili', targets: '  BV1xx\n BV2yy ', uid: '546195'}, storage)
  saveDailyCollectConfig({platform: 'x', targets: 'https://x.com/a/status/1'}, storage)

  const configs = loadDailyCollectConfigs(storage)
  assert.deepEqual(configs.map(item => item.platform), ['bilibili', 'x', 'youtube'])
  assert.equal(configs[0].targets, 'BV1xx\n BV2yy')
  assert.equal(configs[0].uid, '546195')
  assert.ok(configs.every(item => typeof item.savedAt === 'number'))

  // 同一平台再保存一次只替换旧的目标
  saveDailyCollectConfig({platform: 'bilibili', targets: 'BV3zz'}, storage)
  assert.deepEqual(loadDailyCollectConfigs(storage).filter(item => item.platform === 'bilibili')[0], {
    platform: 'bilibili', targets: 'BV3zz', uid: '', savedAt: loadDailyCollectConfigs(storage)[0].savedAt,
  })
})

test('每日采集配置：清空目标等于移除；脏数据不抛错', () => {
  const storage = memoryStorage()
  saveDailyCollectConfig({platform: 'douyin', targets: 'https://v.douyin.com/x'}, storage)
  assert.equal(loadDailyCollectConfigs(storage).length, 1)
  // 目标和 UID 都空：等价于从每日采集里移除
  assert.deepEqual(saveDailyCollectConfig({platform: 'douyin', targets: '  ', uid: ''}, storage), [])
  assert.deepEqual(loadDailyCollectConfigs(storage), [])

  storage.setItem(DAILY_COLLECT_STORAGE, '{not json')
  assert.deepEqual(loadDailyCollectConfigs(storage), [])
  storage.setItem(DAILY_COLLECT_STORAGE, JSON.stringify([
    null, 42, {platform: 'weibo', targets: 'x'}, {platform: 'x', targets: ''}, {platform: 'x', targets: 'id-1'}, {platform: 'x', targets: 'id-2'},
  ]))
  assert.deepEqual(loadDailyCollectConfigs(storage).map(item => [item.platform, item.targets]), [['x', 'id-1']])

  // 没有可用存储（隐私模式/测试环境）时同样不抛错
  assert.deepEqual(loadDailyCollectConfigs(memoryStorage({[DAILY_COLLECT_STORAGE]: '[]'})), [])
  saveDailyCollectConfig({platform: 'x', targets: 'id-3'}, storage)
  assert.deepEqual(removeDailyCollectConfig('x', storage), [])
})

test('每日采集配置的描述：UID、频道与链接条数分别说明', () => {
  assert.equal(describeCollectConfig({platform: 'bilibili', targets: 'BV1\nBV2', uid: '546195', savedAt: 0}), 'UID 546195 + 2 条')
  assert.equal(describeCollectConfig({platform: 'youtube', targets: 'dQw4w9WgXcQ', uid: '@handle', savedAt: 0}), '频道 + 1 条')
  assert.equal(describeCollectConfig({platform: 'douyin', targets: '', uid: 'https://www.douyin.com/user/x', savedAt: 0}), '主页')
  assert.equal(describeCollectConfig({platform: 'x', targets: '', uid: '', savedAt: 0}), '未设置')
})

test('每日一键采集：顺序执行，单个失败不影响其它平台，YouTube 才带 Key', async () => {
  const calls: {platform: string; targets: string; uid: string; apiKey?: string}[] = []
  const outcomes = await runDailyCollect([
    {platform: 'youtube', targets: 'vid-1', uid: '@chan', savedAt: 0},
    {platform: 'x', targets: 'tweet-1', uid: '', savedAt: 0},
    {platform: 'bilibili', targets: 'BV1', uid: '', savedAt: 0},
  ], {
    apiKey: ' test-key ',
    collect: async input => {
      calls.push(input as {platform: string; targets: string; uid: string; apiKey?: string})
      if (input.platform === 'x') throw Error('X 没有采到')
      return success(input.platform, input.platform === 'youtube' ? 2 : 1)
    },
  })

  assert.deepEqual(calls.map(call => call.platform), ['youtube', 'x', 'bilibili'])
  assert.equal(calls[0].apiKey, 'test-key')
  assert.equal(calls[1].apiKey, undefined)
  assert.equal(calls[2].apiKey, undefined)
  assert.deepEqual(outcomes.map(item => [item.platform, item.ok]), [['youtube', true], ['x', false], ['bilibili', true]])
  const failed = outcomes[1]
  assert.equal(failed.ok, false)
  if (!failed.ok) assert.equal(failed.error, 'X 没有采到')

  const summary = summarizeDailyCollect(outcomes)
  assert.match(summary, /YouTube：采到 0 条（新增 2、覆盖 0）/)
  assert.match(summary, /X：失败（X 没有采到）/)
  assert.match(summary, /B 站：采到 0 条（新增 1、覆盖 0）/)
  assert.equal(summarizeDailyCollect([]), '还没有保存任何平台目标')
})

test('每日一键采集：进度回调逐个报告完成数', async () => {
  const seen: string[] = []
  await runDailyCollect(
    [{platform: 'x', targets: 'a', uid: '', savedAt: 0}, {platform: 'douyin', targets: 'b', uid: '', savedAt: 0}],
    {
      collect: async input => success(input.platform),
      onProgress: (done, total, outcome: DailyCollectOutcome) => { seen.push(`${done}/${total}:${outcome.platform}:${outcome.ok}`) },
    },
  )
  assert.deepEqual(seen, ['1/2:x:true', '2/2:douyin:true'])
})
