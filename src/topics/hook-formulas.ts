// Added by the RUOK fork on 2026-12-24: 「黄金 3 秒钩子公式」五条心法落进规则生成、模型提示词与选题卡自检。
/**
 * 五大钩子心法：规则生成按心法挑模板，模型提示词逐条要求，选题卡用同一套标准自检。
 * 只做结构化的规则与文字判断，不联网、不调用模型。
 */
export type HookFormulaId = 'zero-fluff' | 'number-pain' | 'curiosity-gap' | 'dual-channel' | 'race'

export type HookFormula = {
  readonly id: HookFormulaId
  readonly name: string
  readonly line: string
  /** 一句话规则：直接进模型提示词与选题卡提示。 */
  readonly rule: string
}

export const HOOK_FORMULAS: readonly HookFormula[] = [
  {
    id: 'zero-fluff',
    name: '零铺垫',
    line: '第一句直接抛结果',
    rule: '删掉「大家好」「今天分享」这类寒暄，第一句直接给最炸的结论、结果或画面。',
  },
  {
    id: 'number-pain',
    name: '数字 + 痛点',
    line: '具体数字召唤目标人',
    rule: '用具体数字加明确痛点代替空泛说法，让人一眼知道这条是讲给谁、能解决什么。',
  },
  {
    id: 'curiosity-gap',
    name: '好奇缺口',
    line: '常识 + 意外反转',
    rule: '先摆出大家都信的说法，紧跟一句反转（其实大多数人做反了），观众为了填补缺口会继续看。',
  },
  {
    id: 'dual-channel',
    name: '双通道',
    line: '画面配字幕',
    rule: '文字抛悬念的同时，给首帧大字和动作画面对齐，静音刷也能一秒入戏。',
  },
  {
    id: 'race',
    name: '开头赛马',
    line: '一条脚本五个开头',
    rule: '同一条脚本至少写五个不同心法的开头，小流量测点击，跑赢的那条再加码。',
  },
]

export const HOOK_FORMULA_MAP: Readonly<Record<HookFormulaId, HookFormula>> = {
  'zero-fluff': HOOK_FORMULAS[0],
  'number-pain': HOOK_FORMULAS[1],
  'curiosity-gap': HOOK_FORMULAS[2],
  'dual-channel': HOOK_FORMULAS[3],
  race: HOOK_FORMULAS[4],
}

/** 一条脚本至少写这么多条开头，跑赢数据的那条再放大。 */
export const HOOK_RACE_SIZE = 5

const countChars = (text: string) => [...text].length

/** 3 秒口播大约 20–25 字；超过这个长度后半句基本听不到。 */
const HOOK_MAX_CHARS = 45

const SELF_INTRO = /^(?:大家好|哈喽|hello|hi\b|我是|欢迎(?:回到|来到)|今天(?:给大家|跟大家|来给大家|分享)|这期(?:视频|内容)?|首先(?:做个)?(?:自我)?介绍)/i

const SUSPENSE = /(返工|踩坑|坑|翻车|做反|做错|弯路|省|少走|浪费|亏|后悔|风险|差距|涨|爆|凭什么|为什么|居然|其实|真相|别再|先别|别急|不用|完整|全流程|反而|相反|恰恰|才知道|才发现|结论|结果|不是|只|没做|漏|白做|多花|删|比)/u

const NUMBER = /\d|[一二三四五六七八九十百千万两半]{1,4}(?:个|条|步|秒|分钟|倍|成|次|种|天|篇)/u

const ADDRESS = /(你|做.{0,8}的人|新手|同行|观众|大家)/u

export type HookCheckId = 'no-self-intro' | 'topic-in-time' | 'suspense-or-benefit' | 'number-or-pain'

export type HookCheck = {
  readonly id: HookCheckId
  readonly label: string
  readonly passed: boolean
  readonly hint: string
}

export type HookCheckResult = {
  readonly items: readonly HookCheck[]
  readonly passed: number
  readonly total: number
  readonly failed: readonly HookCheck[]
  /** 一句结论，选题卡直接显示。 */
  readonly verdict: string
}

/** 按五大心法里的可判定项自检一条开场钩子：不自我介绍、3 秒交代主题、自带悬念或利益、有数字或痛点。 */
export function checkHook(hook: string): HookCheckResult {
  const text = hook.trim()
  const items: HookCheck[] = [
    {
      id: 'no-self-intro',
      label: '不自我介绍',
      passed: text.length > 0 && !SELF_INTRO.test(text),
      hint: '删掉「大家好」「我是…」这类开场，第一句直接给结论。',
    },
    {
      id: 'topic-in-time',
      label: '3 秒交代主题',
      passed: text.length > 0 && countChars(text) <= HOOK_MAX_CHARS,
      hint: `前 3 秒大约 20–25 字，现在 ${countChars(text)} 字，超过 ${HOOK_MAX_CHARS} 字后半句多半听不到。`,
    },
    {
      id: 'suspense-or-benefit',
      label: '自带悬念或利益',
      passed: SUSPENSE.test(text) || /[？?]/.test(text),
      hint: '加一句反转、损失预警或明确的获得，观众才有理由留下。',
    },
    {
      id: 'number-or-pain',
      label: '数字或点名痛点',
      passed: NUMBER.test(text) || ADDRESS.test(text),
      hint: '给一个具体数字，或者直接点名目标人和他的卡点。',
    },
  ]
  const passed = items.filter(item => item.passed).length
  const failed = items.filter(item => !item.passed)
  return {
    items,
    passed,
    total: items.length,
    failed,
    verdict: passed === items.length ? '可以直接开拍' : `${failed.map(item => item.label).join('、')}待改`,
  }
}

/** 首帧大字：把标题压到 12 字以内，配合钩子做「画面 + 字幕」双通道。 */
export function hookCaption(title: string, max = 12): string {
  const cleaned = title
    .replace(/[「」『』《》【】“”‘’"'（）()]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  // 「做这个主题前先看这篇：4 条清单」这类标题，冒号前是引子、冒号后才是要打在首帧上的大字。
  const colon = Math.max(cleaned.lastIndexOf('：'), cleaned.lastIndexOf(':'))
  const focus = colon >= 0 ? cleaned.slice(colon + 1).trim() : ''
  const text = countChars(focus) >= 4 ? focus : cleaned
  if (countChars(text) <= max) return text
  const head = [...text].slice(0, max).join('').replace(/[｜|、，,。.·—\-~～/：:；;！!？?]+$/u, '')
  return `${head}…`
}

/** 赛马开头的短标签：规则生成带心法名，模型给的只编号。 */
export function hookVariantLabel(formula: HookFormulaId | undefined, index: number): string {
  return formula ? HOOK_FORMULA_MAP[formula].name : `赛马 ${index + 1}`
}
