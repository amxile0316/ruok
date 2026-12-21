import test from 'node:test'
import assert from 'node:assert/strict'
import {generateTopics, insightFromDistill, pickEvidence, suggestedTopicFormat, type TopicInsight} from './topic-generator.ts'
import {BILIBILI_DISTILL_INPUT_STORAGE, DISTILL_INPUT_STORAGE, DISTILL_STORAGE, clearDistillResult, loadBilibiliDistillInput, loadDistillHistory, loadDistillInput, loadDistillResult, saveBilibiliDistillInput, saveDistillInput, saveDistillResult} from '../analytics/distill-store.ts'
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

test('蒸馏来源标签：B 站 UP 主蒸馏使用自己的来源文案，旧数据仍按 YouTube 显示', () => {
  const youtube = insightFromDistill(distill())
  assert.equal(youtube?.source, 'YouTube 对标蒸馏 · 2 个频道 20 条作品')
  const bilibili = insightFromDistill({ ...distill(), platform: 'bilibili' })
  assert.equal(bilibili?.source, 'B 站 UP 主蒸馏 · 2 个 UP 主 20 条作品')
  const topics = generateTopics('AI 视频', 'bilibili', 'tutorial', 2, bilibili)
  assert.ok(topics.every(topic => String(topic.evidence).includes('对标爆款')))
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
  assert.equal(topics.length, 10, '有数据依据时一批 10 条')
  assert.ok(topics.every(topic => typeof topic.evidence === 'string' && topic.evidence.length > 0))
  assert.match(String(topics[0].evidence), /对标爆款《The Most Insane AI Film》/)
  assert.match(String(topics[0].evidence), /5–10 分钟档播放中位数 34\.9 万（2 条）/)
  assert.match(String(topics[1].evidence), /对标爆款《Wildest Trailer》/)
  assert.match(String(topics[0].evidence), /对标高频词：ai×15、video×7、film×6/)
  // 同参数同依据结果稳定
  assert.deepEqual(generateTopics('AI 视频', 'bilibili', 'tutorial', 2, insight), topics)
})

test('评论需求证据：没有爆款或只有原话分组时也能给出可追溯依据，每条选题带建议形式', () => {
  const groupsOnly: TopicInsight = {
    source: '导入 · 评论笔记',
    channels: [],
    viral: [],
    keywords: [{word: '配音', count: 3}],
    bestBucket: null,
    voiceGroups: [
      {tag: '配音不自然', quotes: ['AI 配音听起来很假'], count: 4},
      {tag: '不会写提示词', quotes: ['提示词模板能分享吗'], count: 2},
    ],
  }
  const topics = generateTopics('AI 视频', 'xiaohongshu', 'checklist', 1, groupsOnly)
  assert.equal(topics.length, 10, '带评论依据同样生成 10 条')
  assert.ok(topics.every(topic => topic.format === '清单图文（可配 45 秒口播）'))
  assert.match(String(topics[0].evidence), /评论需求「配音不自然」：「AI 配音听起来很假」/)
  assert.match(String(topics[1].evidence), /评论需求「不会写提示词」：「提示词模板能分享吗」/)
  assert.ok(topics.every(topic => topic.evidenceUrl === undefined))

  // 有高赞评论时优先引用评论原话与点赞数
  const withComments: TopicInsight = {
    ...groupsOnly,
    comments: [
      {text: '求完整工作流', likes: 320, videoTitle: 'AI 视频爆款', videoUrl: 'https://www.youtube.com/watch?v=v3'},
      {text: '用了哪个模型？', likes: null},
    ],
  }
  const commentTopics = generateTopics('AI 视频', 'bilibili', 'tutorial', 2, withComments)
  assert.match(String(commentTopics[0].evidence), /高赞评论（320 赞）：「求完整工作流」/)
  assert.match(String(commentTopics[1].evidence), /高赞评论：「用了哪个模型？」/)
  assert.equal(commentTopics[0].format, suggestedTopicFormat('bilibili', 'tutorial'))
  assert.ok(commentTopics.every(topic => topic.format))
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

test('蒸馏历史：保留最近多次供选题切换，同一份不重复，兼容旧单条格式', () => {
  const storage = memoryStorage()
  const first = distill({generatedAt: '2026-12-18T06:00:00.000Z'})
  const second = distill({generatedAt: '2026-12-19T06:00:00.000Z', viral: [
    {...distill().viral[0], videoId: 'v9', title: 'Another Hit', url: 'https://www.youtube.com/watch?v=v9', views: 900000, viralMultiple: 14.2},
  ]})
  saveDistillResult(first, storage)
  saveDistillResult(second, storage)
  const history = loadDistillHistory(storage)
  assert.equal(history.length, 2)
  assert.equal(history[0].result.generatedAt, '2026-12-19T06:00:00.000Z')
  assert.equal(history[1].result.generatedAt, '2026-12-18T06:00:00.000Z')
  // 同一份结果再保存一次只刷新保存时间，不新增条目
  saveDistillResult(first, storage)
  assert.equal(loadDistillHistory(storage).length, 2)
  assert.equal(loadDistillHistory(storage)[0].result.generatedAt, '2026-12-18T06:00:00.000Z')

  // 旧格式（单条 {savedAt, result}）能读成只有一条的历史
  const legacy = memoryStorage({[DISTILL_STORAGE]: JSON.stringify({savedAt: 5, result: first})})
  assert.deepEqual(loadDistillHistory(legacy).map(item => [item.savedAt, item.result.generatedAt]), [[5, '2026-12-18T06:00:00.000Z']])

  // 最多保留 5 条
  for (let index = 0; index < 7; index += 1) saveDistillResult(distill({generatedAt: `2026-12-${10 + index}T06:00:00.000Z`}), storage)
  assert.equal(loadDistillHistory(storage).length, 5)
})

test('蒸馏输入记忆：频道与采样数可读回，采样数夹在 5–50，空频道不覆盖，坏数据返回 null', () => {
  const storage = memoryStorage()
  assert.equal(loadDistillInput(storage), null)
  saveDistillInput({channels: '  @handle\nhttps://www.youtube.com/@other  ', limit: 18}, storage)
  assert.deepEqual(loadDistillInput(storage), {channels: '@handle\nhttps://www.youtube.com/@other', limit: 18})
  // 空频道不覆盖已有值；采样数越界会被夹到 5–50
  saveDistillInput({channels: '   ', limit: 99}, storage)
  saveDistillInput({channels: '@next', limit: 999}, storage)
  assert.deepEqual(loadDistillInput(storage), {channels: '@next', limit: 50})
  saveDistillInput({channels: '@next', limit: -3}, storage)
  assert.deepEqual(loadDistillInput(storage), {channels: '@next', limit: 5})
  storage.setItem(DISTILL_INPUT_STORAGE, '{broken')
  assert.equal(loadDistillInput(storage), null)
  storage.setItem(DISTILL_INPUT_STORAGE, JSON.stringify({channels: '', limit: 10}))
  assert.equal(loadDistillInput(storage), null)
})

test('B 站蒸馏输入与 YouTube 分开记住：互不覆盖，采样数同样夹在 5–50', () => {
  const storage = memoryStorage()
  saveDistillInput({channels: '@yt', limit: 20}, storage)
  saveBilibiliDistillInput({channels: 'https://space.bilibili.com/123456', limit: 99}, storage)
  assert.deepEqual(loadDistillInput(storage), {channels: '@yt', limit: 20})
  assert.deepEqual(loadBilibiliDistillInput(storage), {channels: 'https://space.bilibili.com/123456', limit: 50})
  // 再存 YouTube 不影响 B 站输入
  saveDistillInput({channels: '@yt2', limit: 10}, storage)
  assert.deepEqual(loadBilibiliDistillInput(storage), {channels: 'https://space.bilibili.com/123456', limit: 50})
  storage.setItem(BILIBILI_DISTILL_INPUT_STORAGE, '{broken')
  assert.equal(loadBilibiliDistillInput(storage), null)
})

test('对标依据按关键词匹配挑选，选题卡附原视频链接；一键用这条出同款时整批引用指定爆款', () => {
  const insight = insightFromDistill(distill())
  assert.ok(insight)
  assert.equal(insight.viral[0].url, 'https://www.youtube.com/watch?v=v1')
  // 关键词命中的爆款排前面：trailer 命中 v2，不再按原顺序从 v1 开始
  const matched = pickEvidence(insight, 0, 'Wildest Trailer')
  assert.match(matched.text, /《Wildest Trailer》/)
  assert.equal(matched.url, 'https://www.youtube.com/watch?v=v2')
  // 没有命中任何爆款时保持原顺序轮流引用
  assert.match(pickEvidence(insight, 0, '口播录制').text, /《The Most Insane AI Film》/)

  // 指定爆款：整批 10 条都引用它，并带同一条原视频链接
  const focus = generateTopics('AI 视频', 'douyin', 'checklist', 3, insight, {focusVideoId: 'v2'})
  assert.equal(focus.length, 10)
  assert.ok(focus.every(topic => /《Wildest Trailer》/.test(String(topic.evidence))))
  assert.ok(focus.every(topic => topic.evidenceUrl === 'https://www.youtube.com/watch?v=v2'))

  // 普通生成也带原视频链接（按关键词匹配后轮流）
  const topics = generateTopics('AI 视频', 'bilibili', 'tutorial', 2, insight)
  assert.ok(topics.every(topic => typeof topic.evidenceUrl === 'string' && topic.evidenceUrl.startsWith('https://www.youtube.com/watch?v=')))
})

test('开场钩子按角度生成：带入关键词、替换步骤占位符，整批不重复', () => {
  for (const angle of ['checklist', 'review', 'contrarian', 'pitfall', 'tutorial'] as const) {
    const topics = generateTopics('口播录制', 'xiaohongshu', angle, 1)
    assert.equal(topics.length, 6)
    assert.ok(topics.every(topic => topic.hook.includes('口播录制')))
    assert.ok(topics.every(topic => !/\{(?:k|n|a|b)\}/.test(topic.hook)))
    assert.equal(new Set(topics.map(topic => topic.hook)).size, 6)
  }
})
