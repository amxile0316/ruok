import test from 'node:test'
import assert from 'node:assert/strict'
import {
  extractEvidenceKeywords,
  insightFromEvidencePack,
  mergeTopicInsights,
  packFromYouTubeComments,
  parseEvidencePack,
  type YouTubeCommentsResult,
} from './topic-evidence.ts'
import {clearEvidencePacks, loadEvidencePacks, removeEvidencePack, saveEvidencePack} from './evidence-store.ts'
import {generateTopics} from './topic-generator.ts'

function memoryStorage(seed: Record<string, string> = {}) {
  const values = new Map(Object.entries(seed))
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
    values,
  }
}

const insightsJson = {
  track: 'AI 视频工具',
  headline: '观众最想看“从脚本到成片”的完整流程',
  findings: [
    {p: '高赞评论集中在“不会写提示词”和“配音不自然”'},
    {p: '教程类选题收藏率最高'},
  ],
  channel: {name: 'Theoretically Media', keywords: ['ai', 'workflow']},
  voice: {
    groups: [
      {tag: '不会写提示词', quote: '提示词到底怎么写才能稳定出片？'},
      {tag: '配音不自然', quote: 'AI 配音太假了，有没有自然一点的方案？'},
    ],
  },
  topics: [
    {h: '提示词模板：照着填就能出片', p: '来自 25 条高赞评论', content_type: '清单图文'},
    {h: 'AI 配音自然度实测', p: '对照 3 个配音工具'},
  ],
}

test('导入 viral-topic-distill insights.json：识别分组、原话、原有选题和关键词', () => {
  const pack = parseEvidencePack(JSON.stringify(insightsJson), {fileName: 'insights.json', now: 100, id: 'p1'})
  assert.equal(pack.id, 'p1')
  assert.equal(pack.source, 'import')
  assert.equal(pack.sourceLabel, '导入 · viral-topic-distill')
  assert.equal(pack.name, 'AI 视频工具')
  assert.match(pack.summary, /从脚本到成片/)
  assert.match(pack.summary, /不会写提示词.*配音不自然/)
  assert.equal(pack.voiceGroups.length, 2)
  assert.equal(pack.voiceGroups[0].tag, '不会写提示词')
  assert.equal(pack.voiceGroups[0].count, 1)
  assert.equal(pack.suggestedTopics.length, 2)
  assert.equal(pack.suggestedTopics[0].title, '提示词模板：照着填就能出片')
  assert.equal(pack.suggestedTopics[0].evidence, '来自 25 条高赞评论')
  assert.equal(pack.suggestedTopics[0].format, '清单图文')
  assert.ok(pack.keywords.some(item => item.word === 'ai'))
})

test('导入通用证据 JSON：视频与评论归一化，生成依据与建议形式', () => {
  const raw = {
    name: '手动整理',
    summary: '评论区痛点',
    videos: [
      {title: 'AI 视频爆款', url: 'https://example.com/v1', channel: '频道A', views: '12.5万', likes: 3000, platform: 'youtube'},
    ],
    comments: [
      {text: '求提示词模板！', likes: 88, author: '小王', videoTitle: 'AI 视频爆款'},
      {text: '不知道用什么配音', likes: 42},
      {text: '求提示词模板！', likes: 20},
    ],
    voiceGroups: [{tag: '模板需求', quotes: ['求提示词模板！'], count: 2}],
  }
  const pack = parseEvidencePack(JSON.stringify(raw), {fileName: 'my-pack.json', now: 200})
  assert.equal(pack.name, '手动整理')
  assert.equal(pack.videos[0].views, 125000)
  assert.equal(pack.comments[0].likes, 88)
  assert.equal(pack.voiceGroups[0].tag, '模板需求')

  const insight = insightFromEvidencePack(pack)
  assert.ok(insight)
  assert.equal(insight.viral[0].title, 'AI 视频爆款')
  assert.equal(insight.comments?.length, 3)
  const topics = generateTopics('AI 视频', 'bilibili', 'tutorial', 1, insight)
  assert.ok(topics.every(topic => topic.format && topic.format.includes('录屏')))
  assert.match(String(topics[0].evidence), /对标爆款《AI 视频爆款》/)
  assert.match(String(topics[0].evidence), /高赞评论（88 赞）：「求提示词模板！」/)
  assert.equal(topics[0].evidenceUrl, 'https://example.com/v1')
})

test('导入 YouTube 原始评论 JSON：从 cmt-<videoId>.json 文件名补视频信息', () => {
  const apiResponse = {
    items: [
      {
        snippet: {
          videoId: 'dQw4w9WgXcQ',
          topLevelComment: {snippet: {textOriginal: '这个转场怎么做的？', likeCount: 120, authorDisplayName: 'A'}},
        },
      },
      {
        snippet: {
          topLevelComment: {snippet: {textDisplay: '求模型名字', likeCount: 9, authorDisplayName: 'B'}},
        },
      },
    ],
  }
  const pack = parseEvidencePack(JSON.stringify(apiResponse), {fileName: 'cmt-dQw4w9WgXcQ.json', now: 300})
  assert.equal(pack.comments.length, 2)
  assert.equal(pack.comments[0].text, '这个转场怎么做的？')
  assert.equal(pack.comments[0].likes, 120)
  assert.equal(pack.comments[0].videoUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ')
  assert.equal(pack.videos[0].url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ')
})

test('导入 Monid 风格 cmt-<videoId>.json：外层 output/data 包装的 text/likes 也能识别', () => {
  const wrapped = {
    output: {
      data: {
        comments: [
          {text: '求字幕和提示词', likes: 42, author: {displayName: 'viewer'}},
          {text: '第二个问题', likes: 3},
        ],
      },
    },
  }
  const pack = parseEvidencePack(JSON.stringify(wrapped), {fileName: 'cmt-dQw4w9WgXcQ.json', now: 350})
  assert.equal(pack.comments.length, 2)
  assert.equal(pack.comments[0].text, '求字幕和提示词')
  assert.equal(pack.comments[0].likes, 42)
  assert.equal(pack.comments[0].videoTitle, 'YouTube 视频 dQw4w9WgXcQ')
  assert.equal(pack.videos[0].url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ')
})

test('导入 CSV：支持中英文字段、视频与评论混合行', () => {
  const csv = [
    '标题,链接,播放量,点赞数,评论内容,评论点赞',
    'AI 视频怎么做,https://example.com/a,2万,500,求教程！,30',
    'AI 视频怎么做,https://example.com/a,2万,500,提示词能分享吗,18',
  ].join('\n')
  const pack = parseEvidencePack(csv, {fileName: 'comments.csv', now: 400})
  assert.equal(pack.videos.length, 2)
  assert.equal(pack.comments.length, 2)
  // 中文列“评论点赞”优先于“点赞数”作为评论点赞
  assert.equal(pack.comments[0].likes, 30)
  assert.equal(pack.comments[0].videoTitle, 'AI 视频怎么做')
})

test('导入 Markdown：识别选题、评论与爆款段落', () => {
  const md = [
    '# AI 视频选题笔记',
    '## 选题',
    '- **提示词模板照着填** | 来自高赞评论 | （形式：清单图文）',
    '2. AI 配音自然度实测 — 评论区反复提到配音假',
    '## 评论需求',
    '### 不会写提示词',
    '- 提示词到底怎么写？（赞 88）',
    '### 配音不自然',
    '- AI 配音太假了 (👍 35)',
    '## 爆款样本',
    '- [AI 视频爆款](https://www.youtube.com/watch?v=dQw4w9WgXcQ) 播放 12万 点赞 3000',
  ].join('\n')
  const pack = parseEvidencePack(md, {fileName: 'notes.md', now: 500})
  assert.equal(pack.name, 'AI 视频选题笔记')
  assert.equal(pack.suggestedTopics.length, 2)
  assert.equal(pack.suggestedTopics[0].title, '提示词模板照着填')
  assert.equal(pack.suggestedTopics[0].format, '清单图文')
  assert.equal(pack.comments.length, 2)
  assert.equal(pack.comments[0].likes, 88)
  assert.equal(pack.comments[0].text, '提示词到底怎么写？')
  assert.equal(pack.comments[1].likes, 35)
  assert.equal(pack.videos.length, 1)
  assert.equal(pack.videos[0].title, 'AI 视频爆款')
  assert.equal(pack.videos[0].views, 120000)
  assert.equal(pack.voiceGroups.length, 2)
})

test('解析失败给出中文错误；空内容/未知格式不静默通过', () => {
  assert.throws(() => parseEvidencePack('   '), /请选择数据包文件/)
  assert.throws(() => parseEvidencePack('{bad json'), /JSON 解析失败/)
  assert.throws(() => parseEvidencePack('{"hello":"world"}', {fileName: 'x.json'}), /没有识别到/)
  assert.throws(() => parseEvidencePack('只是一段普通日记\n没有任何结构'), /Markdown 里没有识别到/)
})

test('YouTube 评论结果转证据包；关键词抽取过滤停用词；合并依据保留评论与分组', () => {
  const result: YouTubeCommentsResult = {
    generatedAt: '2026-12-20T00:00:00.000Z',
    limit: 20,
    videos: [{videoId: 'v1', title: 'AI 工作流教程', url: 'https://www.youtube.com/watch?v=v1', channelTitle: '频道A', views: 50000, likes: 1000, comments: 100, publishedAt: '2026-12-01'}],
    comments: [
      {id: 'c1', videoId: 'v1', videoTitle: 'AI 工作流教程', videoUrl: 'https://www.youtube.com/watch?v=v1', text: '求提示词模板，工作流怎么搭？', likes: 66, author: 'A', publishedAt: ''},
      {id: 'c2', videoId: 'v1', videoTitle: 'AI 工作流教程', videoUrl: 'https://www.youtube.com/watch?v=v1', text: 'AI 配音太假了', likes: 12, author: 'B', publishedAt: ''},
    ],
    warnings: ['v2 评论没采到'],
  }
  const pack = packFromYouTubeComments(result, {now: 600, id: 'yt1'})
  assert.equal(pack.source, 'youtube-comments')
  assert.equal(pack.sourceLabel, 'YouTube 高赞评论')
  assert.equal(pack.comments.length, 2)
  assert.deepEqual(pack.warnings, ['v2 评论没采到'])
  assert.ok(pack.keywords.length > 0)
  assert.ok(!pack.keywords.some(item => /什么|怎么|这个|我们/.test(item.word)))

  const keys = extractEvidenceKeywords(['AI 视频 workflow 教程，AI 视频 workflow', '提示词模板怎么选'])
  assert.ok(keys.some(item => item.word === 'ai' && item.count === 2))
  assert.ok(keys.some(item => item.word === 'workflow' && item.count === 2))
  assert.ok(keys.some(item => item.word === '视频' && item.count === 2))

  const insight = insightFromEvidencePack(pack)
  assert.ok(insight?.comments?.length)
  const merged = mergeTopicInsights(
    {
      source: 'YouTube 对标蒸馏 · 1 个频道 15 条作品',
      channels: ['频道A'],
      viral: [{videoId: 'd1', url: 'https://youtube.com/watch?v=d1', title: '蒸馏爆款', channelTitle: '频道A', views: 99, viralMultiple: 2, bucketLabel: '5–10 分钟', durationSec: 300}],
      keywords: [{word: 'ai', count: 3}],
      bestBucket: {label: '5–10 分钟', medianViews: 100, count: 2},
      voiceGroups: [{tag: '痛点', quotes: ['太贵了'], count: 1}],
    },
    insight,
  )
  assert.ok(merged)
  assert.equal(merged.viral.length, 2)
  assert.equal(merged.bestBucket?.label, '5–10 分钟')
  assert.ok(merged.comments && merged.comments.length >= 2)
  assert.ok(merged.voiceGroups && merged.voiceGroups.length >= 1)
  assert.equal(merged.keywords[0].word, 'ai')
  // 合并后的依据仍能驱动生成，并且同时带爆款和评论依据
  const topics = generateTopics('AI 视频', 'douyin', 'tutorial', 1, merged)
  assert.match(String(topics[0].evidence), /高赞评论/)
  assert.ok(topics.every(topic => topic.format))
})

test('证据包本机存储：最多 5 份、按时间倒序、可删除、坏数据忽略', () => {
  const storage = memoryStorage()
  assert.deepEqual(loadEvidencePacks(storage), [])
  for (let index = 0; index < 7; index += 1) {
    const pack = parseEvidencePack(JSON.stringify(insightsJson), {fileName: 'insights.json', now: 1000 + index, id: `p${index}`})
    saveEvidencePack(pack, storage)
  }
  const loaded = loadEvidencePacks(storage)
  assert.equal(loaded.length, 5)
  assert.equal(loaded[0].id, 'p6')
  assert.equal(loaded[4].id, 'p2')
  assert.equal(removeEvidencePack('p6', storage).length, 4)
  assert.equal(loadEvidencePacks(storage)[0].id, 'p5')
  storage.setItem('ruok.topics.evidence.v1', '{broken')
  assert.deepEqual(loadEvidencePacks(storage), [])
  clearEvidencePacks(storage)
  assert.deepEqual(loadEvidencePacks(storage), [])
})

test('导入失败时不抛未处理异常：CSV 只有空行报错', () => {
  assert.throws(() => parseEvidencePack('title,url\n\n', {fileName: 'empty.csv'}), /没有识别到/)
})
