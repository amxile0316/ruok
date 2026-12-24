// Added by the RUOK fork on 2026-12-24: 「评论区引爆推荐算法」落进选题互动设计与发布后首小时动作。
/**
 * 讨论缺口、二选一提问与首小时动作清单：评论权重高于点赞，写的时候就要给评论区留接口。
 * 纯规则文本，不联网、不调用模型。
 */
import type {TopicAngle} from './topic-generator.ts'

/** 故意不写满的两成：留给评论区补充、分歧与槽点。 */
export const DISCUSSION_GAP_RATIO = 0.2

export type EngagementPlan = {
  /** 讨论缺口：这条内容故意留白的部分。 */
  readonly gap: string
  /** 二选一提问：门槛低到只敲一个字母就能互动。 */
  readonly poll: string
  readonly options?: readonly [string, string]
  /** 置顶评论：发布后 5 分钟内占住神评位，带起整栋楼的节奏。 */
  readonly seedComment: string
}

/** 置顶评论的四种写法，按角度各挑一种，保证每条选题的置顶都不重样。 */
export type SeedCommentStyle = '补充' | '彩蛋' | '反问' | '追问' | '参数' | '翻车点' | '新旧对比'

const SEED_STYLE_BY_ANGLE: Readonly<Record<TopicAngle, SeedCommentStyle>> = {
  checklist: '补充',
  review: '彩蛋',
  contrarian: '反问',
  pitfall: '追问',
  tutorial: '参数',
  'cross-niche': '翻车点',
  reissue: '新旧对比',
}

const SEED_TEMPLATE: Readonly<Record<SeedCommentStyle, (keyword: string, step: string, step2: string) => string>> = {
  补充: (k, step, step2) => `清单里第 3 条我只在${step}跑通过，「${k}」换到${step2}还得改两处——你那边卡在哪一步？`,
  彩蛋: (k, step, step2) => `补一个视频里没放的：${k}这版我前后改了 3 次，${step}那步的中间稿截图放这了，要的扣 1。`,
  反问: (k, step, step2) => `先别急着同意：${k}的${step}真比${step2}重要吗？我自己也还在验证，反对的理由欢迎写在这条下面。`,
  追问: (k, step, step2) => `${k}在${step}上我还漏了一个坑，${step2}那条我暂时没解——踩过的把你当时的做法写下来。`,
  参数: (k, step, step2) => `${k}用的参数放这：${step}这条我压到 3 次内跑通，${step2}保持默认；有更好的数值直接贴。`,
  翻车点: (k, step, step2) => `提醒一个搬过来会翻车的地方：${step}这套在原赛道成立，换到${k}的${step2}要重算，别照抄。`,
  新旧对比: (k, step, step2) => `「${k}」新旧两版差别就一处：原来先${step}，现在先${step2}；老观众可以对比下自己当时学的哪版。`,
}

export type SeedComment = {readonly style: SeedCommentStyle; readonly text: string}

/** 置顶评论文案：一条选题对应一条可直接复制的神评。 */
export function seedComment(input: {
  readonly keyword: string
  readonly angle: TopicAngle
  readonly step?: string
  readonly step2?: string
}): SeedComment {
  const keyword = input.keyword.trim() || '这个主题'
  const step = input.step ?? '定方向'
  const step2 = input.step2 ?? '做准备'
  const style = SEED_STYLE_BY_ANGLE[input.angle]
  return {style, text: SEED_TEMPLATE[style](keyword, step, step2)}
}

const GAP_BY_ANGLE: Readonly<Record<TopicAngle, (step: string, step2: string) => string>> = {
  checklist: (step, step2) => `清单只写你验证过的几条，留一句「${step}和${step2}的顺序我还没完全跑通，做过的来补」——两成空间让给评论区。`,
  review: (step, step2) => `复盘里留一处没结论的分歧（${step} vs ${step2}），别替观众把判断下完。`,
  contrarian: (step, step2) => `观点讲七成，剩三成用一个开放问句收尾（比如「${step}和${step2}你更信哪个」），不要把反方一次说服完。`,
  pitfall: (step, step2) => `最后留一个「${step}上我还没踩过的坑」，请观众补自己的翻车点。`,
  tutorial: (step, step2) => `演示到最后留一个没展开的分支（${step2}的另一种做法），让人来评论里问。`,
  'cross-niche': (step, step2) => `跨界那部分别讲满分，留一句「哪些能搬、哪些搬过来会翻车」，让人补${step}和${step2}的经验。`,
  reissue: (step, step2) => `新旧版本的取舍留一个开放项，让老观众来投票：${step}还是${step2}。`,
}

export function engagementPlan(input: {
  readonly keyword: string
  readonly angle: TopicAngle
  readonly step?: string
  readonly step2?: string
}): EngagementPlan {
  const keyword = input.keyword.trim() || '这个主题'
  const step = input.step ?? '定方向'
  const step2 = input.step2 ?? '做准备'
  const optionA = `A · 先 ${step}`
  const optionB = `B · 先 ${step2}`
  return {
    gap: GAP_BY_ANGLE[input.angle](step, step2),
    poll: `做「${keyword}」你会先动${step}还是先动${step2}？回 A 或 B 就行。`,
    options: [optionA, optionB],
    seedComment: seedComment({keyword, angle: input.angle, step, step2}).text,
  }
}

export type FirstHourAction = {readonly at: string; readonly action: string}

/** 发布后首小时的固定动作：置顶、固定二选一、接梗回复、把追问变成下一期。 */
export function firstHourActions(): readonly FirstHourAction[] {
  return [
    {at: '发布后 5 分钟', action: '在评论区置顶一条补充：视频里没展开的细节、参数或彩蛋；第一条置顶决定整栋楼的高度。'},
    {at: '发布后 10 分钟', action: '把二选一提问固定在最上面，让人只敲一个字母 A / B 就能互动。'},
    {at: '前 60 分钟', action: '逐条回复早期评论，并在回复里反问一句把对方聊回来，一条评论能裂成五条盖楼。'},
    {at: '当天收尾', action: '把点赞最高的追问记下来，回智能选题直接生成下一条回应它的选题。'},
  ]
}
