// Added by the RUOK fork on 2026-12-21: 评论区未解决问题 → 缺口选题，补齐「评论需求 → 选题」闭环。
/**
 * 从评论证据里识别提问/求助类原话（评论区未解决问题），并直接生成回应这些问题的选题。
 * 纯函数模块：不访问网络、不读写 localStorage，方便单测与服务端复用。
 */
import type {EvidenceComment} from './topic-evidence.ts'
import {
  suggestedTopicFormat,
  topicDuration,
  type Topic,
  type TopicAngle,
  type TopicInsightGap,
  type TopicPlatform,
} from './topic-generator.ts'

export type UnresolvedQuestion = TopicInsightGap

const QUESTION_MARK = /[?？]/
const ZH_QUESTION = /怎么|如何|为什么|为啥|咋办|咋做|咋弄|求教|求问|求解|求(?!职|生|人|助)|请问|有没有|哪里|哪儿|哪个|哪种|哪家|能不能|可不可以|可以吗|行吗|是不是|怎么办|教教|大佬|多少|吗$/
const EN_QUESTION = /^\s*(how|what|why|which|where|when|who|can|could|should|do|does|did|is|are|will|would)\b/i

const keyOf = (text: string) => text.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')

/** 是否像一条没有解决的提问：有问号、中文疑问词或英文疑问开头，且去掉符号后至少 4 个字符。 */
export function isUnresolvedQuestion(text: string): boolean {
  const compact = text.replace(/\s+/g, ' ').trim()
  if (!compact) return false
  if (keyOf(compact).length < 4) return false
  return QUESTION_MARK.test(compact) || ZH_QUESTION.test(compact) || EN_QUESTION.test(compact)
}

/**
 * 识别评论区里的未解决问题：按相似原话去重（保留点赞最高的一条），按点赞降序、无赞排后，默认最多 10 条。
 */
export function detectUnresolvedQuestions(comments: readonly EvidenceComment[], limit = 10): UnresolvedQuestion[] {
  const seen = new Map<string, {item: UnresolvedQuestion; order: number}>()
  comments.forEach((comment, order) => {
    const question = comment.text.replace(/\s+/g, ' ').trim()
    if (!isUnresolvedQuestion(question)) return
    const key = keyOf(question)
    if (!key) return
    const item: UnresolvedQuestion = {
      question: question.slice(0, 160),
      likes: comment.likes,
      ...(comment.videoTitle ? {videoTitle: comment.videoTitle} : {}),
      ...(comment.videoUrl ? {videoUrl: comment.videoUrl} : {}),
    }
    const current = seen.get(key)
    if (!current) {
      seen.set(key, {item, order})
      return
    }
    if ((item.likes ?? -1) > (current.item.likes ?? -1)) seen.set(key, {item, order: current.order})
  })
  return [...seen.values()]
    .sort((a, b) => (b.item.likes ?? -1) - (a.item.likes ?? -1) || a.order - b.order)
    .slice(0, Math.max(0, Math.round(limit)))
    .map(entry => entry.item)
}

const PREFIX = /^(?:请问一下|请问|问一下|想问下|想问一问|想问|大佬们|大佬|有没有人知道|有人知道|有人能告诉我|求问|求教|求解|各位)[，,：:\s]*/u

/** 把评论问句去掉客套前缀和结尾标点，得到能直接放进标题的核心问题。 */
export function questionCore(text: string): string {
  let q = text.replace(/\s+/g, ' ').trim()
  for (let round = 0; round < 3; round += 1) {
    const next = q.replace(PREFIX, '')
    if (next === q) break
    q = next
  }
  q = q.replace(/^[，,：:\-—\s]+/, '').replace(/[？?！!。.…~～\s]+$/u, '')
  return (q || '评论区的问题').slice(0, 44)
}

const compactLikes = (value: number) => (value >= 10000 ? `${(value / 10000).toFixed(1)} 万` : String(value))
const truncate = (text: string, max = 56) => (text.length > max ? `${text.slice(0, max)}…` : text)

const GAP_TITLES: Readonly<Record<TopicPlatform, (question: string, steps: number) => string>> = {
  xiaohongshu: (q, steps) => `${q}？整理了 ${steps} 个直接照做的答案`,
  douyin: (q, steps) => `${q}？${steps} 步直接给答案`,
  shipinhao: (q, steps) => `${q}？这条一次讲透`,
  bilibili: (q, steps) => `【答疑】${q}？一次讲清附演示`,
}

const gapHook = (question: string, likes: number | null) =>
  likes !== null && likes > 0
    ? `评论区 ${compactLikes(likes)} 赞都在问：${question}？这条直接给答案。`
    : `评论区有人问：${question}？这条直接给答案。`

const gapOutline = (question: string, steps: number) => [
  `开场：念出评论区的问题「${question}」，先给一句结论`,
  `拆解：为什么会卡在这个问题，点出最常见的 ${steps} 个误区`,
  `给方法：分 ${steps} 步讲清可照做的做法或判断标准`,
  '结尾：提醒收藏，并邀请观众把没解决的问题继续留在评论区',
]

/**
 * 把评论区未解决问题直接转成选题（最多 10 条）：标题回应问题，依据引用原话与点赞数，可挂回原视频。
 * 相同问题去重；点赞越高越靠前（调用方传入的 questions 顺序即为生成顺序）。
 */
export function generateGapTopics(
  questions: readonly UnresolvedQuestion[],
  platform: TopicPlatform,
  angle: TopicAngle,
  options: {readonly limit?: number} = {},
): Topic[] {
  const limit = Math.min(10, Math.max(1, Math.round(options.limit ?? 10)))
  const seen = new Set<string>()
  const topics: Topic[] = []
  questions.forEach((question, index) => {
    if (topics.length >= limit) return
    const raw = question.question.replace(/\s+/g, ' ').trim()
    if (!raw) return
    const core = questionCore(raw)
    const key = core.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    const steps = 3 + (index % 3)
    const likes = question.likes !== null && question.likes > 0 ? `（${compactLikes(question.likes)} 赞）` : ''
    const from = question.videoTitle ? ` · 来自《${question.videoTitle.slice(0, 60)}》` : ''
    topics.push({
      id: `gap-${platform}-${angle}-${index}-${core.length}`,
      title: GAP_TITLES[platform](core, steps),
      hook: gapHook(core, question.likes),
      outline: gapOutline(core, steps),
      angle,
      platform,
      duration: topicDuration(platform),
      format: suggestedTopicFormat(platform, angle),
      evidence: `评论区未解决：「${truncate(raw)}」${likes}${from}`,
      ...(question.videoUrl ? {evidenceUrl: question.videoUrl} : {}),
    })
  })
  return topics
}
