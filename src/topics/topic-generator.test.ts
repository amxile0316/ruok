import test from 'node:test'
import assert from 'node:assert/strict'
import {generateTopics, insightFromDistill} from './topic-generator.ts'
import {DISTILL_STORAGE, clearDistillResult, loadDistillResult, saveDistillResult} from '../analytics/distill-store.ts'
import type {YouTubeDistillResult} from '../analytics/metrics-client.ts'

function memoryStorage(seed: Record<string, string> = {}) {
  const values = new Map(Object.entries(seed))
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
    values,
  }
}

const distill = (patch: Partial<YouTubeDistillResult> = {}): YouTubeDistillResult => ({
  generatedAt: '2026-12-19T06:00:00.000Z',
  limit: 15,
  channels: [
    {
      channelId: 'UC1', title: 'Theoretically Media', subscribers: 205000, videoCount: 429, sampled: 15,
      medianViews: 60544, maxViews: 648536,
      buckets: [
        {id: 'under1', label: '1 分钟以内', count: 2, medianViews: 6673, maxViews: 8682},
        {id: 'long', label: '10 分钟以上', count: 10, medianViews: 63147, maxViews: 123596},
        {id: 'mid', label: '5–10 分钟', count: 2, medianViews: 348624, maxViews: 648536},
        {id: 'empty', label: '空档', count: 0, medianViews: null, maxViews: null},
      ],
      patterns: [{id: 'number', label: '带数字', count: 8, share: 0.53}],
      keywords: [{word: 'ai', count: 13}, {word: 'video', count: 7}, {word: 'film', count: 6}],
      topVideos: [],
      warnings: [],
    },
    {
      channelId: 'UC2', title: 'Second Channel', subscribers: 1000, videoCount: 10, sampled: 5,
      medianViews: 1000, maxViews: 5000,
      buckets: [{id: 'short', label: '1–5 分钟', count: 5, medianViews: 1000, maxViews: 5000}],
      patterns: [],
      keywords: [{word: 'ai', count: 2}, {word: 'flow', count: 4}],
      topVideos: [],
      warnings: [],
    },
  ],
  viral: [
    {
      videoId: 'v1', title: 'The Most Insane AI Film', publishedAt: '2026-11-02', durationSec: 315,
      views: 648536, likes: 5963, comments: 661, url: 'https://www.youtube.com/watch?v=v1',
      channelId: 'UC1', channelTitle: 'Theoretically Media', bucketLabel: '5–10 分钟', viralMultiple: 10.71,
    },
    {
      videoId: 'v2', title: 'Wildest Trailer', publishedAt: '2026-12-07', durationSec: 154,
      views: 378456, likes: 9737, comments: 1142, url: 'https://www.youtube.com/watch?v=v2',
      channelId: 'UC1', channelTitle: 'Theoretically Media', bucketLabel: '1–5 分钟', viralMultiple: 6.25,
    },
  ],
  warnings: [],
  ...patch,
})

test('不传对标依据时：仍按规则生成 6 条，选题不带依据', () => {
  const topics = generateTopics('口播录制', 'xiaohongshu', 'checklist', 1)
  assert.equal(topics.length, 6)
  assert.ok(topics.every(topic => !('evidence' in topic)))
})

test('蒸馏压成选题依据：高频词跨频道合并排序、最佳档位取有效中位数最高的一档', () => {
  const insight = insightFromDistill(distill())
  assert.ok(insight)
  assert.equal(insight.source, 'YouTube 对标蒸馏 · 2 个频道 20 条作品')
  assert.deepEqual(insight.channels, ['Theoretically Media', 'Second Channel'])
  // ai 合并两个频道 = 15，排第一；film ×6 与 flow ×4 按次数排
  assert.deepEqual(insight.keywords.slice(0, 3), [{word: 'ai', count: 15}, {word: 'video', count: 7}, {word: 'film', count: 6}])
  assert.equal(insight.keywords.length, 4)
  assert.deepEqual(insight.bestBucket, {label: '5–10 分钟', medianViews: 348624, count: 2})
  assert.equal(insight.viral.length, 2)
  assert.equal(insight.viral[0].viralMultiple, 10.71)

  assert.equal(insightFromDistill(distill({channels: [], viral: [], warnings: []})), null)
})

test('最佳档位：单条样本的档位即使中位数更高也让位给 ≥2 条的档位，避免被孤例带偏', () => {
  const result = distill({
    channels: [{
      ...distill().channels[0],
      buckets: [
        {id: 'single', label: '单条档', count: 1, medianViews: 900000, maxViews: 900000},
        {id: 'stable', label: '稳定档', count: 4, medianViews: 120000, maxViews: 300000},
        {id: 'empty', label: '空档', count: 0, medianViews: null, maxViews: null},
      ],
    }],
  })
  assert.deepEqual(insightFromDistill(result)?.bestBucket, {label: '稳定档', medianViews: 120000, count: 4})
  // 所有档位都只有 1 条时，仍从这些档位里选中位数最高的
  const allSingle = distill({
    channels: [{
      ...distill().channels[0],
      buckets: [
        {id: 'a', label: 'A 档', count: 1, medianViews: 300, maxViews: 300},
        {id: 'b', label: 'B 档', count: 1, medianViews: 500, maxViews: 500},
      ],
    }],
  })
  assert.deepEqual(insightFromDistill(allSingle)?.bestBucket, {label: 'B 档', medianViews: 500, count: 1})
})

test('带入对标依据后：每条选题都有可追溯依据，轮流引用不同爆款，首条带时长档位', () => {
  const insight = insightFromDistill(distill())
  assert.ok(insight)
  const topics = generateTopics('AI 视频', 'bilibili', 'tutorial', 2, insight)
  assert.equal(topics.length, 6)
  assert.ok(topics.every(topic => typeof topic.evidence === 'string' && topic.evidence.length > 0))
  assert.match(String(topics[0].evidence), /对标爆款《The Most Insane AI Film》/)
  assert.match(String(topics[0].evidence), /5–10 分钟档播放中位数 34\.9 万（2 条）/)
  assert.match(String(topics[1].evidence), /对标爆款《Wildest Trailer》/)
  assert.match(String(topics[0].evidence), /对标高频词：ai×15、video×7、film×6/)
  // 同参数同依据结果稳定
  assert.deepEqual(generateTopics('AI 视频', 'bilibili', 'tutorial', 2, insight), topics)
})

test('蒸馏结果本机存储：保存后可读回，损坏数据与空存储返回 null，可清除', () => {
  const storage = memoryStorage()
  assert.equal(loadDistillResult(storage), null)
  const saved = saveDistillResult(distill(), storage)
  assert.ok(saved && saved.savedAt > 0)
  const loaded = loadDistillResult(storage)
  assert.equal(loaded?.result.channels.length, 2)
  assert.equal(loaded?.result.viral[0].videoId, 'v1')

  clearDistillResult(storage)
  assert.equal(loadDistillResult(storage), null)
  storage.setItem(DISTILL_STORAGE, '{broken')
  assert.equal(loadDistillResult(storage), null)
  storage.setItem(DISTILL_STORAGE, JSON.stringify({savedAt: 1, result: {channels: 'not-array'}}))
  assert.equal(loadDistillResult(storage), null)
})
