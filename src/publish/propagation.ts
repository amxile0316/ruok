/**
 * 四级传播体检：把「拦截 → 承接 → 扩散 → 适配」拆成可复核的本机规则，
 * 给文案发布页一个不依赖网络的体检分与改写清单。
 */
import { PLATFORM_GUIDANCE, textLength } from './platforms.ts'
import type { PublishPlatform } from '../workspace/handoff.ts'

export type PropagationLevelId = 'capture' | 'retention' | 'diffusion' | 'adaptation'

export type PropagationCopy = {
  readonly title: string
  readonly body: string
  readonly hook: string
  readonly tags: readonly string[]
}

export type PropagationIssue = {
  readonly level: PropagationLevelId
  readonly levelName: string
  readonly code: string
  readonly label: string
  readonly detail: string
  readonly fix: string
}

export type PropagationLevel = {
  readonly id: PropagationLevelId
  readonly name: string
  readonly fullName: string
  readonly score: number
  readonly verdict: string
  readonly passed: readonly string[]
  readonly issues: readonly PropagationIssue[]
}

export type PropagationReport = {
  readonly overall: number
  readonly verdict: string
  readonly ready: boolean
  readonly levels: readonly PropagationLevel[]
  readonly issues: readonly PropagationIssue[]
}

const LEVEL_NAMES: Readonly<Record<PropagationLevelId, { readonly name: string; readonly fullName: string }>> = {
  capture: { name: '拦截', fullName: '注意力拦截' },
  retention: { name: '承接', fullName: '认知承接' },
  diffusion: { name: '扩散', fullName: '社会扩散' },
  adaptation: { name: '适配', fullName: '媒介适配' },
}

const HOOK_MAX: Readonly<Record<PublishPlatform, number>> = {
  xiaohongshu: 45,
  douyin: 35,
  shipinhao: 50,
  bilibili: 80,
  youtube: 100,
  x: 140,
}

const PAIN_SIGNAL = /卡在|返工|踩坑|翻车|错了|做反|别急|别再|少走|少返|省下|避免|白做|白忙|亏|为什么|其实|反而|多数人|大部分人|很多人|没人告诉|原来|真相|问题不在|不是.{1,12}而是|误区|没重点|不清|混乱|没思路|没条理|没效果|做不好|不会做|总是|反复|低效|浪费时间/
const CONCRETE_TITLE = /\d|[一二两三四五六七八九十百千万]\s*(?:个|条|步|件|分钟|秒|天|周|倍|%)|清单|步骤|流程|顺序|对比|复盘|实测|案例|拆解|模板|检查表|避坑|教程|方法|要点|原则|结构|开头|结尾|话术|口径/
const HOOK_SIGNAL = /别再|别急|先别|其实|反而|越.{1,8}越|为什么|卡在|返工|踩坑|错了|做反|反了|多数人|大部分人|很多人|没人|原来|真相|先说结论|直接|记住|只要|不用|不是.{1,12}而是|\d|[一二两三四五六七八九十]\s*(?:个|条|步|件|分钟|秒|天|周|倍|%)|\d+%/
const OPENING_FILLER = /^(大家好|哈喽|嗨，|欢迎来到|今天(?:给大家|和大家|来)?分享|这期(?:视频|节目)|本期(?:视频|节目))/
const SEQUENCE_MARK = /第一步|首先|先|再|然后|接着|最后|第[一二三四五六七八九十\d]+[步点条]|1[.、)）]\s*|·|•|^- /m
const ACTION_DETAIL = /\d|第一|第二|首先|然后|接着|最后|步骤|动作|参数|口径|比如|例如|清单|检查|对照|照做|换成|删掉|加上|先/
const COMMENT_SEAT = /评论区|留言|你会选|你站哪|你更(?:支持|倾向|喜欢|愿意)|说说你|你怎么看|你会怎么|二选一|还是.{0,14}[？?]|[？?]/
const HIGH_FRICTION_COMMENT = /欢迎在评论区(?:聊聊|说说|分享).{0,10}(?:看法|想法|观点)/
const SHARE_REASON = /转给|发给|分享给|收藏|存下|存着|留着|自查|对照|别踩|少走|如果你也|同款|真相|本质|不是.{1,12}而是|真正的/
const SPECIFIC_CTA = /收藏|转给|发给|评论区|留言|照着做|照做|对照|自查|试试|先存|存下/
const PLATFORM_TONE: Readonly<Record<PublishPlatform, { readonly label: string; readonly pass: (copy: PropagationCopy, bodyText: string, avgSentence: number) => boolean; readonly detail: string; readonly fix: string }>> = {
  xiaohongshu: {
    label: '像真人在分享',
    pass: copy => /我(?!们)|自己|亲测|实测|真实|分享/.test(`${copy.title}${copy.body}`),
    detail: '缺少第一人称或亲身经验，读起来像说明文。',
    fix: '加一句「我」的真实做法或前后对比，保持口语。',
  },
  douyin: {
    label: '开头像口播钩子',
    pass: copy => /别|先|其实|直接|为什么|不用|记住|只要|就|先看/.test(`${copy.title}${copy.hook}`),
    detail: '标题和钩子偏书面，不像 3 秒内会说出口的话。',
    fix: '把开头改成一个短促的口播判断或提醒，比如「先别急着…」。',
  },
  shipinhao: {
    label: '判断或价值点前置',
    pass: copy => /判断|价值|其实|先|原则|经验|方法|明白|重点/.test(`${copy.title}${copy.hook}${copy.body}`),
    detail: '开头缺少明确判断或价值点，容易显得绕。',
    fix: '先用一句话给出判断，再解释理由和做法。',
  },
  bilibili: {
    label: '标题信息量够高',
    pass: copy => /\d|全流程|完整|拆解|逐个|一次讲|清单|教程|对比|复盘|避坑/.test(copy.title),
    detail: '标题信息密度偏低，不像一个完整的教程或拆解。',
    fix: '把范围、步骤数或拆解对象写进标题。',
  },
  youtube: {
    label: '标题有明确范围',
    pass: copy => textLength(copy.title) >= 8,
    detail: '标题太短，信息量不足。',
    fix: '在标题里补上主题范围和结果承诺。',
  },
  x: {
    label: '句子够短',
    pass: (_copy, _body, avgSentence) => avgSentence <= 32,
    detail: '长句偏多，不适合短帖阅读。',
    fix: '拆成短句，一句只讲一个意思。',
  },
}

const clean = (value: string) => (value ?? '').replace(/\r\n/g, '\n').trim()

function sentencesOf(text: string): string[] {
  return text
    .split(/\n+|[。！？!?；;]+/)
    .map(item => item.trim())
    .filter(Boolean)
}

function visibleSentences(text: string): string[] {
  return sentencesOf(text.replace(/^\s*(?:[·•\-]|\d+[.、)）])\s*/gm, ''))
}

function averageSentenceLength(text: string): number {
  const sentences = visibleSentences(text)
  if (!sentences.length) return 0
  return Math.round(sentences.reduce((sum, item) => sum + textLength(item), 0) / sentences.length)
}

function verdictOf(score: number): string {
  if (score >= 85) return '结构完整'
  if (score >= 70) return '基本可用'
  if (score >= 50) return '短板明显'
  return '需要重写'
}

type Check = {
  readonly code: string
  readonly label: string
  readonly passed: boolean
  readonly detail: string
  readonly fix: string
}

function evaluateLevel(id: PropagationLevelId, checks: readonly Check[]): PropagationLevel {
  const passed = checks.filter(check => check.passed).map(check => check.label)
  const issues: PropagationIssue[] = checks
    .filter(check => !check.passed)
    .map(check => ({
      level: id,
      levelName: LEVEL_NAMES[id].fullName,
      code: check.code,
      label: check.label,
      detail: check.detail,
      fix: check.fix,
    }))
  const score = checks.length
    ? Math.round((passed.length / checks.length) * 100)
    : 100
  return {
    id,
    name: LEVEL_NAMES[id].name,
    fullName: LEVEL_NAMES[id].fullName,
    score,
    verdict: verdictOf(score),
    passed,
    issues,
  }
}

/** 输入文案 → 四级传播体检报告；纯本地计算，结果供界面提示与 AI 改写共用。 */
export function checkPropagation(
  input: PropagationCopy,
  platform: PublishPlatform,
): PropagationReport {
  const copy: PropagationCopy = {
    title: clean(input.title),
    body: clean(input.body),
    hook: clean(input.hook),
    tags: (input.tags ?? []).map(tag => clean(String(tag)).replace(/^#/, '')).filter(Boolean),
  }
  const guide = PLATFORM_GUIDANCE[platform] ?? PLATFORM_GUIDANCE.xiaohongshu
  const hookMax = HOOK_MAX[platform] ?? HOOK_MAX.xiaohongshu
  const titleLength = textLength(copy.title)
  const bodyLength = textLength(copy.body)
  const hookLength = textLength(copy.hook)
  const blocks = copy.body.split(/\n+/).map(item => item.trim()).filter(Boolean)
  const avgSentence = averageSentenceLength(copy.body)
  const uniqueTags = new Set(copy.tags)

  const captureChecks: Check[] = [
    {
      code: 'title-pain',
      label: '标题有读者卡点或反差',
      passed: Boolean(copy.title) && PAIN_SIGNAL.test(copy.title),
      detail: copy.title ? '标题更像在讲知识点，缺少读者的具体困境、损失或反差。' : '标题为空。',
      fix: '把标题改写成「谁卡在哪 + 能得到什么」，优先用痛点、损失预警或反直觉冲突。',
    },
    {
      code: 'title-concrete',
      label: '标题有具体锚点',
      passed: Boolean(copy.title) && CONCRETE_TITLE.test(copy.title),
      detail: '标题缺少数字、步骤、清单或明确范围，读者很难预期能拿到什么。',
      fix: '补一个具体数字、步骤数或明确对象，让预期价值凭证可见。',
    },
    {
      code: 'hook-value',
      label: '钩子给继续看的理由',
      passed: Boolean(copy.hook) && HOOK_SIGNAL.test(copy.hook),
      detail: copy.hook ? '钩子偏陈述或寒暄，没有反直觉、损失预警、异常数据或信息缺口。' : '没有填写开场钩子。',
      fix: '前 3 秒先给结论、卡点或反直觉判断，删掉「大家好」「今天分享」这类寒暄。',
    },
    {
      code: 'hook-short',
      label: '钩子短且不等于标题',
      passed: Boolean(copy.hook) && hookLength <= hookMax && copy.hook !== copy.title,
      detail: copy.hook && copy.hook === copy.title
        ? '钩子和标题完全一样，开场没有新增信息。'
        : `钩子 ${hookLength} 字，超过建议的 ${hookMax} 字。`,
      fix: `把钩子压到 ${hookMax} 字内，用一句口语把结论或冲突说清。`,
    },
  ]

  const retentionChecks: Check[] = [
    {
      code: 'body-depth',
      label: '正文信息量足够',
      passed: bodyLength >= (platform === 'x' ? 30 : 60),
      detail: `正文只有 ${bodyLength} 字，读者很难拿到完整做法。`,
      fix: '至少补到一个具体步骤、例子或判断标准，让正文能独立成立。',
    },
    {
      code: 'body-early',
      label: '开头直接交付价值',
      passed: Boolean(copy.body) && !OPENING_FILLER.test(copy.body) && textLength(blocks[0] ?? '') >= 12,
      detail: '正文开头像寒暄或铺垫，第一屏没有给出结论或第一层解释。',
      fix: '第一句直接给结论、卡点或第一层解释，再展开步骤。',
    },
    {
      code: 'body-structure',
      label: '正文有分段或步骤结构',
      passed: blocks.length >= 2 || SEQUENCE_MARK.test(copy.body),
      detail: '正文是一整块，缺少分段或步骤，读者很难坚持读完。',
      fix: '拆成 2–3 个短段或步骤，每段只交付一个重点。',
    },
    {
      code: 'body-sentence',
      label: '句子不过长',
      passed: avgSentence > 0 && avgSentence <= 38,
      detail: avgSentence > 0 ? `正文平均每句约 ${avgSentence} 字，长句偏多。` : '正文为空或缺少完整句子。',
      fix: '把长句拆成短句，一句只讲一个动作或判断。',
    },
    {
      code: 'body-action',
      label: '有可照做的细节',
      passed: ACTION_DETAIL.test(copy.body),
      detail: '正文缺少可照做的动作、步骤或数字，读完只记得观点。',
      fix: '补一个具体动作、参数或例子，比如先删什么、再加什么。',
    },
  ]

  const diffusionChecks: Check[] = [
    {
      code: 'comment-seat',
      label: '给评论区留低门槛席位',
      passed: COMMENT_SEAT.test(`${copy.body}\n${copy.hook}`) && !HIGH_FRICTION_COMMENT.test(copy.body),
      detail: HIGH_FRICTION_COMMENT.test(copy.body)
        ? '结尾是「欢迎在评论区聊聊看法」这类高摩擦引导。'
        : '缺少二选一、立场题或具体提问，读者没有插话的入口。',
      fix: '结尾抛一个二选一或立场问题，比如「你会先改结构还是先换封面？」',
    },
    {
      code: 'social-value',
      label: '有愿意转发的理由',
      passed: SHARE_REASON.test(`${copy.title}${copy.hook}${copy.body}`),
      detail: '内容只提供工具价值，缺少一句值得替自己发声或转给别人的立场/清单。',
      fix: '补一句明确立场、对照清单或「转给需要的人」的场景。',
    },
    {
      code: 'specific-cta',
      label: '结尾动作具体',
      passed: SPECIFIC_CTA.test(copy.body.slice(-160)),
      detail: '结尾没有具体动作，读者看完容易直接划走。',
      fix: '在结尾给一个具体动作：收藏自查、转给同事或留下选择。',
    },
    {
      code: 'tags-ready',
      label: '话题标签可用',
      passed: copy.tags.length >= 1 && copy.tags.length <= guide.tagsMax && uniqueTags.size === copy.tags.length,
      detail: copy.tags.length < 1
        ? '还没有话题标签。'
        : copy.tags.length > guide.tagsMax
          ? `话题 ${copy.tags.length} 个，超过建议的 ${guide.tagsMax} 个。`
          : '话题里有重复标签。',
      fix: `保留 1–${guide.tagsMax} 个与内容直接相关的话题，去重后再发。`,
    },
  ]

  const tone = PLATFORM_TONE[platform] ?? PLATFORM_TONE.xiaohongshu
  const adaptationChecks: Check[] = [
    {
      code: 'title-limit',
      label: '标题长度适配平台',
      passed: Boolean(copy.title) && titleLength <= guide.titleMax,
      detail: `标题 ${titleLength} 字，超过${guide.note}建议的 ${guide.titleMax} 字。`,
      fix: `把标题压到 ${guide.titleMax} 字内，保留最有反差的词。`,
    },
    {
      code: 'body-limit',
      label: '正文长度适配平台',
      passed: bodyLength <= guide.bodyMax,
      detail: `正文 ${bodyLength} 字，超过建议的 ${guide.bodyMax} 字。`,
      fix: `删去重复解释，把正文压到 ${guide.bodyMax} 字内，或拆成系列。`,
    },
    {
      code: 'hook-limit',
      label: '钩子节奏适配平台',
      passed: Boolean(copy.hook) && hookLength <= hookMax,
      detail: `钩子 ${hookLength} 字，超过该平台建议的 ${hookMax} 字。`,
      fix: '把钩子缩短成一句能马上说出口的话。',
    },
    {
      code: 'platform-tone',
      label: tone.label,
      passed: tone.pass(copy, copy.body, avgSentence),
      detail: tone.detail,
      fix: tone.fix,
    },
  ]

  const levels: PropagationLevel[] = [
    evaluateLevel('capture', captureChecks),
    evaluateLevel('retention', retentionChecks),
    evaluateLevel('diffusion', diffusionChecks),
    evaluateLevel('adaptation', adaptationChecks),
  ]
  const overall = Math.round(levels.reduce((sum, level) => sum + level.score, 0) / levels.length)
  const issues = levels.flatMap(level => level.issues)
  return {
    overall,
    verdict: verdictOf(overall),
    ready: overall >= 75 && levels[0].score >= 75,
    levels,
    issues,
  }
}

/** 供服务端改写提示与测试复用的纯文本清单。 */
export function propagationIssueLines(report: PropagationReport): string[] {
  return report.issues.slice(0, 10).map((issue, index) => (
    `${index + 1}. [${issue.levelName}] ${issue.label}：${issue.detail} → 改法：${issue.fix}`
  ))
}
