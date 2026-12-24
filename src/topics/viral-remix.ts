// Added by the RUOK fork on 2026-12-24: 「爆款跨界拆解复刻」落进对标蒸馏、选题角度与文案检查。
/**
 * 拆解四件套（题、钩、构、情）、标题句式库与「三成独家干货」检查。
 * 只做确定性的文字判断，不联网、不调用模型。
 */
import type {TopicAngle} from './topic-generator.ts'

export type RemixPartId = 'title' | 'hook' | 'structure' | 'emotion'

export type RemixPart = {
  readonly id: RemixPartId
  readonly name: string
  /** 一句话说明这一件要拆什么，直接进模型提示词与界面提示。 */
  readonly rule: string
}

/** 拆爆款只盯四件套：题、钩、构、情。 */
export const REMIX_PARTS: readonly RemixPart[] = [
  {id: 'title', name: '题', rule: '先看标题句式：数字、反差、提问还是结果前置，记下能复用的那个句式。'},
  {id: 'hook', name: '钩', rule: '再看前 3 秒怎么拦人：零铺垫抛结果、数字痛点还是好奇缺口。'},
  {id: 'structure', name: '构', rule: '看正文骨架：几段、每段做什么、转折放在第几段。'},
  {id: 'emotion', name: '情', rule: '看情绪落点：观众看完该产生哪种情绪，结尾用哪句话收。'},
]

/** 两条可复制的复刻打法：跨界移植与旧母题换壳。 */
export const REMIX_STRATEGIES: readonly {readonly id: string; readonly name: string; readonly rule: string; readonly angle?: TopicAngle}[] = [
  {
    id: 'cross-niche',
    name: '跨界移植',
    rule: '同行之间互抄只会内卷；把别的赛道已验证的骨架搬到自己领域，才是降维打击。',
    angle: 'cross-niche',
  },
  {
    id: 'repeat-hit',
    name: '旧母题换壳',
    rule: '验证过的好选题，半年后换新案例、新切口或新形式重讲一遍，八成新观众没看过。',
    angle: 'reissue',
  },
  {
    id: 'value-add',
    name: '三成独家干货',
    rule: '结构可以借，案例、数据、金句和实操经验必须长在自己身上，否则只是空壳搬运。',
  },
]

export type TitleFormula = {
  readonly label: string
  readonly count: number
  /** 代表标题（已截断），用来回看句式长什么样。 */
  readonly example: string
}

type FormulaRule = {readonly label: string; readonly test: (title: string) => boolean}

const FORMULA_RULES: readonly FormulaRule[] = [
  {label: '数字清单式', test: title => /\d\s*(?:个|条|步|招|种|件|期)/.test(title)},
  {label: '时间承诺式', test: title => /\d\s*(?:秒|分钟|小时|天|周|个月|年)/.test(title) || /(两个月|半年|一年|一夜|30 秒)/.test(title)},
  {label: '反常识式', test: title => /(其实|不是.{0,14}而是|反而|恰恰|别再|别急|原来|真相|很少人|没人|做反)/.test(title)},
  {label: '提问式', test: title => /[？?]|(为什么|怎么|如何|到底|吗$)/.test(title)},
  {label: '对比反差式', test: title => /(从.{1,10}到|前后|对比|vs|VS|｜|\|)/.test(title)},
  {label: '结果前置式', test: title => /(我|我们).{0,8}(把|用|做完|实测|重做|拆)/.test(title)},
]

const FLAT_LABEL = '平铺直述式'

/** 一条标题属于哪种句式：先命中的规则胜出，都不命中就是平铺直述。 */
export function titleFormula(title: string): string {
  const text = title.trim()
  if (!text) return FLAT_LABEL
  return FORMULA_RULES.find(rule => rule.test(text))?.label ?? FLAT_LABEL
}

/** 一批爆款标题压成句式库：按出现次数排序，给出代表标题。 */
export function formulaBank(titles: readonly string[], max = 5): TitleFormula[] {
  const buckets = new Map<string, {count: number; example: string}>()
  for (const raw of titles) {
    const title = raw.trim()
    if (!title) continue
    const label = titleFormula(title)
    const current = buckets.get(label)
    if (current) current.count += 1
    else buckets.set(label, {count: 1, example: title.length > 42 ? `${title.slice(0, 42)}…` : title})
  }
  return [...buckets]
    .map(([label, value]) => ({label, count: value.count, example: value.example}))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, Math.max(1, max))
}

/** 句式 → 可直接用的标题骨架：先挑骨架再填血肉，不用从零憋标题。 */
const FORMULA_TEMPLATES: Readonly<Record<string, (keyword: string) => string>> = {
  数字清单式: keyword => `${keyword}：4 条能直接照做的清单，少返工两个月`,
  时间承诺式: keyword => `${keyword}只要 30 秒，先把这一步做对`,
  反常识式: keyword => `${keyword}最容易被做反的一步，其实不是设备`,
  提问式: keyword => `${keyword}到底该先做哪一步？`,
  对比反差式: keyword => `从${keyword}的准备到执行，我重排了一遍`,
  结果前置式: keyword => `我把${keyword}重做了一遍，最后只留 4 个动作`,
}

/** 按句式给一条能直接改的标题；没有对应句式时给平铺直述的兜底。 */
export function titleFromFormula(label: string, keyword: string): string {
  const key = keyword.trim() || '这个主题'
  return (FORMULA_TEMPLATES[label] ?? (k => `${k}：我实测下来最省事的一套做法`))(key)
}

export type ReissueSwap = {readonly label: string; readonly suggestion: string}

export type ReissuePlan = {
  readonly motif: string
  /** 旧标题用的句式，换壳时保留。 */
  readonly formula: string
  /** 距上次存下的月数；没有时间信息时为 null。 */
  readonly ageMonths: number | null
  readonly keep: string
  readonly swaps: readonly ReissueSwap[]
  /** 可直接复制的换壳清单。 */
  readonly checklist: string
}

const MONTH_MS = 30 * 24 * 60 * 60 * 1000

/**
 * 旧母题换壳：把存过、跑过的选题当母题，保留被验证过的句式与情绪落点，
 * 只换新切口、新案例、新形式，再发一次。
 */
export function reissuePlan(input: {readonly title: string; readonly savedAt?: number; readonly now?: number}): ReissuePlan {
  const motif = input.title.trim()
  const formula = titleFormula(motif)
  const ageMonths = input.savedAt && input.now
    ? Math.max(0, Math.floor((input.now - input.savedAt) / MONTH_MS))
    : null
  const keep = ageMonths !== null && ageMonths >= 6
    ? `保留「${formula}」的句式和原来的情绪落点；已隔 ${ageMonths} 个月，八成新观众没看过。`
    : `保留「${formula}」的句式和原来的情绪落点，只换血肉，不要重写结构。`
  const swaps: ReissueSwap[] = [
    {label: '新切口', suggestion: '把旧角度换成今年最常被问的那个问题（预算、时间、返工任选其一），标题里直接点出来。'},
    {label: '新案例', suggestion: '旧稿里的例子全部换成本季度新做的 1–2 个，带前后对比和具体数字。'},
    {label: '新形式', suggestion: '换载体：上次怎么发的，这次换另一种（图文 ↔ 口播 ↔ 录屏），同一母题重新包装。'},
  ]
  const checklist = [
    '旧母题换壳清单',
    `母题：${motif || '（空标题）'}`,
    `保留：${keep}`,
    ...swaps.map((swap, index) => `${index + 1}. ${swap.label}：${swap.suggestion}`),
  ].join('\n')
  return {motif, formula, ageMonths, keep, swaps, checklist}
}

export type ExclusiveKind = {readonly id: string; readonly name: string}

const EXCLUSIVE_KINDS: readonly (ExclusiveKind & {readonly test: (text: string) => boolean})[] = [
  {id: 'data', name: '数据', test: text => /\d+(?:\.\d+)?\s*(?:%|万|千|次|天|小时|分钟|秒|条|个|步|倍|块|元)/.test(text)},
  {id: 'case', name: '案例', test: text => /(我|我们|上次|上周|之前|有个|一位|客户|身边|团队).{0,20}(做|试|踩|遇到|复盘|用|改|做错)/.test(text)},
  {id: 'line', name: '金句', test: text => /(记住|一句话|结论是|别再|从来|真正|说到底)/.test(text)},
  {id: 'howto', name: '实操', test: text => /(第一步|第二步|步骤|参数|设置|点开|照做|操作|流程)/.test(text)},
]

export type ExclusiveResult = {
  readonly kinds: readonly ExclusiveKind[]
  readonly passed: boolean
  /** 一句改法，直接显示在文案结果旁边。 */
  readonly hint: string
}

/** 三成独家干货：文案里至少要有两类自己的东西（数据 / 案例 / 金句 / 实操）。 */
export function exclusiveValue(text: string): ExclusiveResult {
  const kinds = EXCLUSIVE_KINDS.filter(kind => kind.test(text)).map(({id, name}) => ({id, name}))
  const passed = kinds.length >= 2
  const missing = EXCLUSIVE_KINDS.filter(kind => !kinds.some(item => item.id === kind.id)).map(kind => kind.name)
  return {
    kinds,
    passed,
    hint: passed
      ? `已有 ${kinds.map(item => item.name).join('、')}，骨架是自己的`
      : `还缺 ${missing.slice(0, 3).join('、')}：结构可以借，案例和数据要换成自己的`,
  }
}
