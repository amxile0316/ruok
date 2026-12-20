/**
 * 客户运营（本地私域）领域模型：客户档案、互动记录、标签规则、跟进任务与回复话术。
 * 纯 TS，不依赖 DOM，界面与 node:test 共用；所有数据只保存在本机。
 */

export const CRM_STATE_VERSION = 1 as const

export const CRM_PLATFORMS = [
  { id: 'douyin', name: '抖音' },
  { id: 'xiaohongshu', name: '小红书' },
  { id: 'bilibili', name: 'B 站' },
  { id: 'shipinhao', name: '视频号' },
  { id: 'wechat', name: '微信/企微' },
  { id: 'other', name: '其他' },
] as const

export type CrmPlatform = (typeof CRM_PLATFORMS)[number]['id']

export const CRM_STAGES = [
  { id: 'new', name: '新线索', hint: '刚进来的评论、私信或线索，还没开始跟进' },
  { id: 'following', name: '跟进中', hint: '已经人工触达过一次，等待对方回复' },
  { id: 'intent', name: '高意向', hint: '明确问价、问购买或商务合作，需要尽快处理' },
  { id: 'converted', name: '已转化', hint: '已成交，或已进入私域/正式服务' },
  { id: 'lost', name: '已流失', hint: '明确不感兴趣，或长期没有回应' },
] as const

export type CrmStage = (typeof CRM_STAGES)[number]['id']

export const CRM_SOURCE_TYPES = [
  { id: 'comment', name: '评论' },
  { id: 'dm', name: '私信' },
  { id: 'lead', name: '表单/线索' },
  { id: 'manual', name: '手动录入' },
] as const

export type CrmSourceType = (typeof CRM_SOURCE_TYPES)[number]['id']

export const CRM_INTERACTION_NAMES: Readonly<Record<CrmInteraction['type'], string>> = {
  comment: '评论',
  dm: '私信',
  lead: '线索',
  note: '备注',
  reply: '人工回复',
  stage: '阶段变化',
  task: '跟进任务',
}

export const CRM_INTENT_NAMES: Readonly<Record<CrmIntent, string>> = {
  high: '高意向',
  medium: '中意向',
  low: '低意向',
  unknown: '待判断',
}

export type CrmIntent = 'high' | 'medium' | 'low' | 'unknown'

export type CrmInteraction = {
  id: string
  type: 'comment' | 'dm' | 'lead' | 'note' | 'reply' | 'stage' | 'task'
  content: string
  at: number
  workTitle?: string
  workUrl?: string
}

export type CrmProfile = {
  summary: string
  needs: string[]
  concerns: string[]
  intent: CrmIntent
  suggestedAngle: string
  analyzedAt: number
  source: 'rules' | 'ai'
}

export type CrmCustomer = {
  id: string
  name: string
  platform: CrmPlatform
  handle: string
  contact: string
  sourceType: CrmSourceType
  sourceWork: string
  sourceWorkUrl: string
  stage: CrmStage
  group: string
  tags: string[]
  note: string
  profile: CrmProfile | null
  interactions: CrmInteraction[]
  createdAt: number
  updatedAt: number
  lastInteractionAt: number
  nextFollowAt: number | null
}

export type CrmReplyTemplate = {
  id: string
  name: string
  scene: string
  content: string
  createdAt: number
  updatedAt: number
}

export type CrmFollowTask = {
  id: string
  customerId: string
  title: string
  dueAt: number | null
  done: boolean
  createdAt: number
  completedAt: number | null
}

export type CrmTagRule = {
  id: string
  tag: string
  keywords: string[]
}

export type CrmState = {
  version: typeof CRM_STATE_VERSION
  customers: CrmCustomer[]
  templates: CrmReplyTemplate[]
  tasks: CrmFollowTask[]
  tagRules: CrmTagRule[]
  updatedAt: number
}

export const DEFAULT_TAG_RULES: readonly CrmTagRule[] = [
  { id: 'rule-price', tag: '价格咨询', keywords: ['多少钱', '价格', '收费', '费用', '贵不贵', '什么价'] },
  { id: 'rule-tutorial', tag: '求教程', keywords: ['教程', '怎么做', '怎么弄', '如何', '求教', '新手', '怎么学'] },
  { id: 'rule-buy', tag: '购买意向', keywords: ['购买', '下单', '怎么买', '在哪买', '链接', '报名', '团购', '想买', '入手'] },
  { id: 'rule-coop', tag: '商务合作', keywords: ['合作', '商务', '推广', '投放', '广告', '品牌方', '接单'] },
  { id: 'rule-after', tag: '售后问题', keywords: ['退款', '售后', '客服', '没收到', '坏了', '打不开', '退货'] },
  { id: 'rule-contact', tag: '索要联系方式', keywords: ['微信', '加v', '加V', 'vx', '联系方式', '私信我', '求联系'] },
  { id: 'rule-positive', tag: '好评', keywords: ['太棒', '喜欢', '支持', '有用', '感谢', '谢谢', '收藏了'] },
  { id: 'rule-negative', tag: '负面反馈', keywords: ['垃圾', '骗人', '失望', '差评', '难用', '没用', '坑'] },
]

export const DEFAULT_TEMPLATES: readonly Omit<CrmReplyTemplate, 'id' | 'createdAt' | 'updatedAt'>[] = [
  {
    name: '通用招呼',
    scene: '通用',
    content: '你好～看到你在《{work}》下留言了，谢谢关注。想了解哪一部分可以直接说，我这边看到就回复你。',
  },
  {
    name: '价格咨询',
    scene: '价格咨询',
    content: '你好，价格会根据具体需求有些差异。方便说一下你的使用场景和预算吗？我按你的情况给一个准确区间，不合适也会直说。',
  },
  {
    name: '求教程',
    scene: '求教程',
    content: '收到～这条的步骤我整理好了：先按流程走一遍，卡在哪一步直接把截图发我，我帮你对照检查。',
  },
  {
    name: '购买意向',
    scene: '购买意向',
    content: '你好，看到你有购买/报名意向。为了不走弯路，我先确认两个信息：你的使用时间和主要用途。确认后我把对应的官方下单方式和说明发你，全程人工确认，不着急下单。',
  },
  {
    name: '商务合作',
    scene: '商务合作',
    content: '你好，感谢认可～商务合作麻烦先发一下品牌/产品、合作形式和大致预算，我看过之后回复是否匹配，谢谢理解。',
  },
  {
    name: '售后问题',
    scene: '售后问题',
    content: '抱歉给你带来不好的体验，先别着急。麻烦把订单信息和具体情况发我，我这边优先核实处理，能当天解决的不会拖到明天。',
  },
  {
    name: '沉默跟进',
    scene: '跟进',
    content: '你好，之前你问的《{work}》相关问题，我这边补充整理了一份说明，需要的话回我一句，我发你。',
  },
]

let idCounter = 0

export function newCrmId(prefix: string, now = Date.now()): string {
  idCounter = (idCounter + 1) % 1_000_000
  return `${prefix}_${now.toString(36)}_${idCounter.toString(36)}_${Math.random().toString(36).slice(2, 6)}`
}

export function isCrmPlatform(value: unknown): value is CrmPlatform {
  return typeof value === 'string' && CRM_PLATFORMS.some(item => item.id === value)
}

export function isCrmStage(value: unknown): value is CrmStage {
  return typeof value === 'string' && CRM_STAGES.some(item => item.id === value)
}

export function isCrmSourceType(value: unknown): value is CrmSourceType {
  return typeof value === 'string' && CRM_SOURCE_TYPES.some(item => item.id === value)
}

export function platformName(id: CrmPlatform): string {
  return CRM_PLATFORMS.find(item => item.id === id)?.name ?? '其他'
}

export function stageName(id: CrmStage): string {
  return CRM_STAGES.find(item => item.id === id)?.name ?? id
}

export function sourceTypeName(id: CrmSourceType): string {
  return CRM_SOURCE_TYPES.find(item => item.id === id)?.name ?? id
}

/** 把各平台的常见写法归一成内部平台 id；认不出来的一律归到 other。 */
export function normalizeCrmPlatform(value: string | undefined | null): CrmPlatform {
  const raw = String(value ?? '').trim().toLowerCase().replace(/\s+/g, '')
  if (!raw) return 'other'
  if (['抖音', 'douyin', 'dy', 'tiktok', '抖音短视频'].includes(raw)) return 'douyin'
  if (['小红书', 'xiaohongshu', 'xhs', 'red', '小红书号'].includes(raw)) return 'xiaohongshu'
  if (['b站', 'bilibili', 'bili', '哔哩哔哩', '哔哩'].includes(raw)) return 'bilibili'
  if (['视频号', '微信视频号', 'shipinhao', 'channels', '视频号小店'].includes(raw)) return 'shipinhao'
  if (['微信', '企微', '企业微信', 'wechat', 'wx', 'weixin'].includes(raw)) return 'wechat'
  return 'other'
}

export function normalizeCrmSourceType(value: string | undefined | null): CrmSourceType | null {
  const raw = String(value ?? '').trim().toLowerCase()
  if (!raw) return null
  if (['评论', 'comment', 'comments', '留言'].includes(raw)) return 'comment'
  if (['私信', 'dm', 'message', '私聊'].includes(raw)) return 'dm'
  if (['线索', 'lead', '表单', '表单线索', '留资', 'form'].includes(raw)) return 'lead'
  if (['手动', '手动录入', 'manual'].includes(raw)) return 'manual'
  return null
}

export function normalizeCrmStage(value: string | undefined | null): CrmStage | null {
  const raw = String(value ?? '').trim().toLowerCase()
  if (!raw) return null
  const byId = CRM_STAGES.find(item => item.id === raw || item.name.toLowerCase() === raw)
  return byId?.id ?? null
}

/** 标签统一去空白、去前导 #、去重，保留第一次出现的写法。 */
export function uniqueTags(tags: readonly string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of tags) {
    const tag = raw.trim().replace(/^#+/, '').replace(/\s+/g, ' ').slice(0, 24)
    if (!tag) continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(tag)
  }
  return result
}

export function parseTagList(text: string): string[] {
  return uniqueTags(text.split(/[,，、;；\n]+/))
}

export function splitKeywords(text: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of text.split(/[,，、;；\n]+/)) {
    const keyword = raw.trim().slice(0, 40)
    if (!keyword) continue
    const key = keyword.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(keyword)
  }
  return result
}

export function customerDisplayName(customer: Pick<CrmCustomer, 'name' | 'handle' | 'contact'>): string {
  return customer.name.trim() || customer.handle.trim() || customer.contact.trim() || '未命名客户'
}

export function cloneTagRules(rules: readonly CrmTagRule[] = DEFAULT_TAG_RULES): CrmTagRule[] {
  return rules.map(rule => ({ id: rule.id, tag: rule.tag, keywords: [...rule.keywords] }))
}

export function createInitialState(now = Date.now()): CrmState {
  return {
    version: CRM_STATE_VERSION,
    customers: [],
    templates: DEFAULT_TEMPLATES.map(template => ({
      id: newCrmId('tpl', now),
      name: template.name,
      scene: template.scene,
      content: template.content,
      createdAt: now,
      updatedAt: now,
    })),
    tasks: [],
    tagRules: cloneTagRules(),
    updatedAt: now,
  }
}

export type CustomerInput = {
  name?: string
  platform?: CrmPlatform | string
  handle?: string
  contact?: string
  sourceType?: CrmSourceType | string
  sourceWork?: string
  sourceWorkUrl?: string
  stage?: CrmStage | string
  group?: string
  tags?: readonly string[]
  note?: string
  text?: string
  at?: number
}

export function interactionTypeOf(sourceType: CrmSourceType): CrmInteraction['type'] {
  if (sourceType === 'comment') return 'comment'
  if (sourceType === 'dm') return 'dm'
  if (sourceType === 'lead') return 'lead'
  return 'note'
}

/** 从导入或手动录入的原始字段建一份完整客户档案；缺省字段给空值，不往数据里留 undefined。 */
export function createCustomer(input: CustomerInput, now = Date.now()): CrmCustomer {
  const platform = isCrmPlatform(input.platform) ? input.platform : normalizeCrmPlatform(String(input.platform ?? ''))
  const sourceType = isCrmSourceType(input.sourceType) ? input.sourceType : 'manual'
  const stage = isCrmStage(input.stage) ? input.stage : 'new'
  const at = typeof input.at === 'number' && Number.isFinite(input.at) ? input.at : now
  const text = (input.text ?? '').trim().slice(0, 2000)
  const sourceWork = (input.sourceWork ?? '').trim().slice(0, 300)
  const sourceWorkUrl = (input.sourceWorkUrl ?? '').trim().slice(0, 600)
  const interactions: CrmInteraction[] = []
  if (text) {
    interactions.push({
      id: newCrmId('int', at),
      type: interactionTypeOf(sourceType),
      content: text,
      at,
      ...(sourceWork ? { workTitle: sourceWork } : {}),
      ...(sourceWorkUrl ? { workUrl: sourceWorkUrl } : {}),
    })
  }
  const name = (input.name ?? '').trim().slice(0, 120)
  const handle = (input.handle ?? '').trim().slice(0, 120)
  const contact = (input.contact ?? '').trim().slice(0, 120)
  return {
    id: newCrmId('cus', now),
    name: name || handle || contact || text.slice(0, 16) || '未命名客户',
    platform,
    handle,
    contact,
    sourceType,
    sourceWork,
    sourceWorkUrl,
    stage,
    group: (input.group ?? '').trim().slice(0, 40),
    tags: uniqueTags(input.tags ?? []),
    note: (input.note ?? '').trim().slice(0, 1000),
    profile: null,
    interactions,
    createdAt: now,
    updatedAt: now,
    lastInteractionAt: interactions.length ? Math.max(...interactions.map(item => item.at)) : now,
    nextFollowAt: null,
  }
}

export function addInteraction(
  customer: CrmCustomer,
  input: { type: CrmInteraction['type']; content: string; at?: number; workTitle?: string; workUrl?: string },
  now = Date.now(),
): CrmCustomer {
  const content = input.content.trim().slice(0, 2000)
  if (!content) return customer
  const at = typeof input.at === 'number' && Number.isFinite(input.at) ? input.at : now
  const entry: CrmInteraction = {
    id: newCrmId('int', now),
    type: input.type,
    content,
    at,
    ...(input.workTitle ? { workTitle: input.workTitle.slice(0, 300) } : {}),
    ...(input.workUrl ? { workUrl: input.workUrl.slice(0, 600) } : {}),
  }
  return {
    ...customer,
    interactions: [...customer.interactions, entry],
    lastInteractionAt: Math.max(customer.lastInteractionAt, at),
    updatedAt: now,
  }
}
