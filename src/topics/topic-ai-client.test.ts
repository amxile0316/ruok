import test from 'node:test'
import assert from 'node:assert/strict'
import {fetchTopicModelStatus, generateTopicsWithModel} from './topic-ai-client.ts'
import type {FetchLike} from '../analytics/metrics-client.ts'
import type {TopicInsight} from './topic-generator.ts'

const insight: TopicInsight = {
  source: 'YouTube 对标蒸馏 · 1 个频道 10 条作品',
  channels: ['Chan'],
  viral: [],
  keywords: [{word: 'ai', count: 3}],
  bestBucket: null,
}

test('模型状态：读不到状态或接口报错时不抛错，回落到不可用并带中文原因', async () => {
  const offline: FetchLike = async () => { throw Error('连接失败') }
  const status = await fetchTopicModelStatus(offline)
  assert.equal(status.available, false)
  assert.match(String(status.reason), /读不到模型连接状态/)

  const refused: FetchLike = async () => ({ok: false, json: async () => ({ok: false, error: '还没有接通可用的模型 API'})})
  assert.deepEqual(await fetchTopicModelStatus(refused), {available: false, reason: '还没有接通可用的模型 API'})

  const ready: FetchLike = async () => ({ok: true, json: async () => ({ok: true, result: {available: true, connectionId: 'kimi', name: 'Kimi', model: 'kimi-k2'}})})
  assert.equal((await fetchTopicModelStatus(ready)).model, 'kimi-k2')
})

test('模型生成：带上关键词、平台、角度与蒸馏依据，失败抛中文错误', async () => {
  const sent: {url: string; body: Record<string, unknown>}[] = []
  const ok: FetchLike = async (url, init) => {
    sent.push({url, body: JSON.parse(String(init?.body))})
    return {
      ok: true,
      json: async () => ({
        ok: true,
        result: {
          topics: [{id: 'ai-1', title: '选题一', hook: '钩子', outline: ['一步'], angle: 'checklist', platform: 'xiaohongshu', duration: '45–60 秒', evidence: '依据', evidenceUrl: 'https://www.youtube.com/watch?v=v1'}],
          connection: {id: 'kimi', name: 'Kimi', model: 'kimi-k2'},
        },
      }),
    }
  }
  const result = await generateTopicsWithModel({keyword: 'AI 视频', platform: 'xiaohongshu', angle: 'checklist', insight, focusVideoId: 'v1'}, ok)
  assert.equal(sent[0].url, '/api/metrics/topics/generate')
  assert.equal(sent[0].body.keyword, 'AI 视频')
  assert.equal(sent[0].body.platform, 'xiaohongshu')
  assert.equal(sent[0].body.focusVideoId, 'v1')
  assert.deepEqual(sent[0].body.insight, insight)
  assert.equal(result.topics.length, 1)
  assert.equal(result.connection?.name, 'Kimi')

  const failed: FetchLike = async () => ({ok: false, json: async () => ({ok: false, error: '模型返回的内容不是有效的选题 JSON'})})
  await assert.rejects(() => generateTopicsWithModel({keyword: 'AI', platform: 'douyin', angle: 'review', insight: null}, failed), /不是有效的选题 JSON/)
  const empty: FetchLike = async () => ({ok: true, json: async () => ({ok: true, result: {topics: []}})})
  await assert.rejects(() => generateTopicsWithModel({keyword: 'AI', platform: 'douyin', angle: 'review', insight: null}, empty), /模型没有返回可用的选题/)
})
