import test from 'node:test'
import assert from 'node:assert/strict'
import {detectUnresolvedQuestions, generateGapTopics, isUnresolvedQuestion, questionCore} from './topic-gaps.ts'
import {insightFromEvidencePack, mergeTopicInsights, parseEvidencePack, type EvidenceComment} from './topic-evidence.ts'
import {suggestedTopicFormat} from './topic-generator.ts'

const comments: EvidenceComment[] = [
  {text: '这个转场怎么做的？', likes: 120, videoTitle: 'AI 转场教程', videoUrl: 'https://example.com/v1'},
  {text: '请问大佬，提示词模板能分享吗', likes: 45},
  {text: '求提示词模板！', likes: 10},
  {text: 'AI 配音太假了', likes: 200},
  {text: 'How do you get this look?', likes: 8},
  {text: '666', likes: 99},
  {text: '这个转场怎么做的?', likes: 80},
]

test('识别评论区未解决问题：中英文提问都识别，非提问与过短内容跳过，去重保留高赞', () => {
  assert.equal(isUnresolvedQuestion('这个转场怎么做的？'), true)
  assert.equal(isUnresolvedQuestion('请问大佬，提示词模板能分享吗'), true)
  assert.equal(isUnresolvedQuestion('求提示词模板！'), true)
  assert.equal(isUnresolvedQuestion('How do you get this look?'), true)
  assert.equal(isUnresolvedQuestion('AI 配音太假了'), false)
  assert.equal(isUnresolvedQuestion('666'), false)
  assert.equal(isUnresolvedQuestion('   '), false)

  const gaps = detectUnresolvedQuestions(comments)
  assert.deepEqual(gaps.map(item => item.question), [
    '这个转场怎么做的？',
    '请问大佬，提示词模板能分享吗',
    '求提示词模板！',
    'How do you get this look?',
  ])
  // 重复问句只留点赞最高的一条，并保留来源视频
  assert.equal(gaps[0].likes, 120)
  assert.equal(gaps[0].videoUrl, 'https://example.com/v1')
  assert.equal(gaps[0].videoTitle, 'AI 转场教程')

  // 限制条数
  assert.equal(detectUnresolvedQuestions(comments, 2).length, 2)
  assert.equal(detectUnresolvedQuestions(comments, 0).length, 0)

  // 去掉客套前缀与结尾标点，得到可放进标题的核心问题
  assert.equal(questionCore('请问大佬，提示词模板能分享吗？'), '提示词模板能分享吗')
  assert.equal(questionCore('How do you get this look?'), 'How do you get this look')
  assert.equal(questionCore('？？'), '评论区的问题')
})

test('缺口选题：标题直接回应问题，依据引用原话与点赞数，按平台给时长与建议形式', () => {
  const gaps = detectUnresolvedQuestions(comments)
  const topics = generateGapTopics(gaps, 'xiaohongshu', 'checklist', {limit: 2})
  assert.equal(topics.length, 2)
  assert.equal(topics[0].title, '这个转场怎么做的？整理了 3 个直接照做的答案')
  assert.equal(topics[0].hook, '评论区 120 赞都在问：这个转场怎么做的？这条直接给答案。')
  assert.equal(topics[0].evidence, '评论区未解决：「这个转场怎么做的？」（120 赞） · 来自《AI 转场教程》')
  assert.equal(topics[0].evidenceUrl, 'https://example.com/v1')
  assert.equal(topics[0].platform, 'xiaohongshu')
  assert.equal(topics[0].duration, '45–60 秒')
  assert.equal(topics[0].format, suggestedTopicFormat('xiaohongshu', 'checklist'))
  assert.ok(topics[0].outline[0].includes('这个转场怎么做的'))
  assert.equal(topics[1].title, '提示词模板能分享吗？整理了 4 个直接照做的答案')
  assert.equal(topics[1].evidenceUrl, undefined)

  // 没有点赞数时不编造数字
  const noLikes = generateGapTopics([{question: 'How do you get this look?', likes: null}], 'douyin', 'tutorial')
  assert.equal(noLikes.length, 1)
  assert.equal(noLikes[0].title, 'How do you get this look？3 步直接给答案')
  assert.equal(noLikes[0].hook, '评论区有人问：How do you get this look？这条直接给答案。')
  assert.equal(noLikes[0].evidence, '评论区未解决：「How do you get this look?」')
  assert.equal(noLikes[0].format, suggestedTopicFormat('douyin', 'tutorial'))

  // 默认最多 10 条；空列表返回空数组
  const many = Array.from({length: 12}, (_, index) => ({question: `问题 ${index + 1} 到底怎么解决？`, likes: 12 - index}))
  assert.equal(generateGapTopics(many, 'bilibili', 'tutorial').length, 10)
  assert.deepEqual(generateGapTopics([], 'bilibili', 'tutorial'), [])
})

test('证据包与合并依据带上未解决问题：合并时按问句去重并保留更高点赞', () => {
  const pack = parseEvidencePack(JSON.stringify({
    name: '评论样本',
    comments: [
      {text: '怎么让配音更自然？', likes: 66},
      {text: '求工作流', likes: 20},
      {text: '这个工具真不错', likes: 500},
    ],
  }), {fileName: 'c.json', now: 10})
  const insight = insightFromEvidencePack(pack)
  assert.ok(insight)
  assert.deepEqual(insight.gaps?.map(item => item.question), ['怎么让配音更自然？', '求工作流'])

  const merged = mergeTopicInsights(insight, {
    source: '导入 · 另一份',
    channels: [],
    viral: [],
    keywords: [],
    bestBucket: null,
    gaps: [
      {question: '怎么让配音更自然?', likes: 90, videoUrl: 'https://example.com/v2'},
      {question: '字幕怎么对齐？', likes: 5},
    ],
  })
  assert.ok(merged?.gaps)
  assert.equal(merged.gaps.length, 3)
  assert.equal(merged.gaps[0].question, '怎么让配音更自然?')
  assert.equal(merged.gaps[0].likes, 90)
  assert.equal(merged.gaps[0].videoUrl, 'https://example.com/v2')

  // 合并后的依据可直接生成回应未解决问题的选题
  const topics = generateGapTopics(merged.gaps, 'shipinhao', 'checklist')
  assert.equal(topics.length, 3)
  assert.match(String(topics[0].evidence), /评论区未解决/)
  assert.equal(topics[0].evidenceUrl, 'https://example.com/v2')
})
