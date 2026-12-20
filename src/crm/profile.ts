/**
 * 客户自动打标签、规则画像与本机回复建议：全部在本机按关键词和现有档案推导，
 * 不联网、不编造客户没说过的信息；AI 画像/回复建议只在用户点按钮时另行请求。
 */
import {
  customerDisplayName,
  platformName,
  sourceTypeName,
  stageName,
  uniqueTags,
  type CrmCustomer,
  type CrmIntent,
  type CrmProfile,
  type CrmReplyTemplate,
  type CrmState,
  type CrmTagRule,
} from './model.ts'

/** 按规则命中关键词，返回去重后的标签列表（保持规则顺序）。 */
export function matchTags(text: string, rules: readonly CrmTagRule[]): string[] {
  const haystack = text.toLowerCase()
  if (!haystack.trim()) return []
  const hits: string[] = []
  for (const rule of rules) {
    const tag = rule.tag.trim()
    if (!tag) continue
    const matched = rule.keywords.some(keyword => {
      const needle = keyword.trim().toLowerCase()
      return needle.length > 0 && haystack.includes(needle)
    })
    if (matched) hits.push(tag)
  }
  return uniqueTags(hits)
}

export function customerInteractionText(customer: Pick<CrmCustomer, 'interactions' | 'note'>): string {
  return [...customer.interactions.map(item => item.content), customer.note].filter(Boolean).join('\n')
}

/** 把规则命中的标签并进客户档案；没有新增时返回原对象，方便调用方判断是否要保存。 */
export function applyAutoTags(customer: CrmCustomer, rules: readonly CrmTagRule[], now = Date.now()): CrmCustomer {
  const matched = matchTags(customerInteractionText(customer), rules)
  if (!matched.length) return customer
  const existing = new Set(customer.tags.map(tag => tag.toLowerCase()))
  const additions = matched.filter(tag => !existing.has(tag.toLowerCase()))
  if (!additions.length) return customer
  return { ...customer, tags: uniqueTags([...customer.tags, ...additions]), updatedAt: now }
}

/** 对全部客户重新跑一遍标签规则；返回新增了标签的客户数。 */
export function applyTagRulesToAll(state: CrmState, rules: readonly CrmTagRule[], now = Date.now()): { state: CrmState; tagged: number } {
  let tagged = 0
  const customers = state.customers.map(customer => {
    const next = applyAutoTags(customer, rules, now)
    if (next !== customer) tagged += 1
    return next
  })
  if (!tagged) return { state, tagged: 0 }
  return { state: { ...state, customers, updatedAt: now }, tagged }
}

const NEED_BY_TAG: Readonly<Record<string, string>> = {
  价格咨询: '想了解价格与收费',
  求教程: '想要教程或具体操作方法',
  购买意向: '有购买或报名意向',
  商务合作: '有商务合作需求',
  售后问题: '需要售后处理',
  索要联系方式: '希望获得联系方式，进一步沟通',
  好评: '正向反馈，适合维护关系与口碑',
  负面反馈: '有负面体验，需要优先安抚',
}

const CONCERN_BY_TAG: Readonly<Record<string, string>> = {
  价格咨询: '关注性价比，担心不划算',
  售后问题: '担心交付与售后没人管',
  索要联系方式: '觉得平台沟通不方便，想私下沟通',
  负面反馈: '情绪需要先安抚，再谈方案',
}

const ANGLE_BY_TAG: Readonly<Record<string, string>> = {
  价格咨询: '先给价格区间和包含项，再补一份价值对比，降低决策成本。',
  求教程: '直接给能照做的步骤或清单，并请对方卡住时发截图继续问。',
  购买意向: '确认使用时间与主要用途，再给明确的官方下单或报名方式，全程人工确认。',
  商务合作: '先问品牌/产品、合作形式与大致预算，再判断是否匹配并给案例。',
  售后问题: '先共情并核实订单与问题，立刻给处理方案和明确时间点。',
  索要联系方式: '先在平台私信确认需求，再按客户意愿提供官方渠道，不引导违规导流。',
  好评: '感谢认可，顺势问一个具体问题或邀请对方看下一条相关内容。',
  负面反馈: '先道歉并核实事实，公开和私信都给解决路径，避免争辩。',
}

function hasTag(customer: CrmCustomer, tag: string): boolean {
  const target = tag.toLowerCase()
  return customer.tags.some(item => item.toLowerCase() === target)
}

function deriveNeeds(customer: CrmCustomer): string[] {
  const needs: string[] = []
  for (const tag of customer.tags) {
    const need = NEED_BY_TAG[tag]
    if (need && !needs.includes(need)) needs.push(need)
  }
  return needs.slice(0, 4)
}

function deriveConcerns(customer: CrmCustomer): string[] {
  const concerns: string[] = []
  for (const tag of customer.tags) {
    const concern = CONCERN_BY_TAG[tag]
    if (concern && !concerns.includes(concern)) concerns.push(concern)
  }
  return concerns.slice(0, 3)
}

function deriveIntent(customer: CrmCustomer, hasText: boolean): CrmIntent {
  if (hasTag(customer, '购买意向') || hasTag(customer, '商务合作') || hasTag(customer, '价格咨询') || hasTag(customer, '索要联系方式')) return 'high'
  if (customer.stage === 'intent') return 'high'
  if (hasTag(customer, '求教程') || hasTag(customer, '售后问题') || customer.stage === 'following') return 'medium'
  if (!hasText && !customer.tags.length) return 'unknown'
  return 'low'
}

function deriveAngle(customer: CrmCustomer): string {
  for (const tag of customer.tags) {
    const angle = ANGLE_BY_TAG[tag]
    if (angle) return angle
  }
  if (customer.stage === 'converted') return '维护好关系，适当回访使用体验，争取转介绍或复购。'
  if (customer.stage === 'lost') return '停止高频打扰，保留在池子里，有新产品或新内容时再低频触达。'
  if (customer.stage === 'following') return '给一个具体、轻量的下一步问题，降低对方回复成本。'
  return '先感谢关注，追问一个具体问题，让对话继续。'
}

/** 本机规则画像：只依据已记录的互动、备注、标签和阶段推导。 */
export function buildRuleProfile(customer: CrmCustomer, now = Date.now()): CrmProfile {
  const hasText = customer.interactions.length > 0 || Boolean(customer.note.trim())
  const needs = deriveNeeds(customer)
  const concerns = deriveConcerns(customer)
  const intent = deriveIntent(customer, hasText)
  const sourceWork = customer.sourceWork.trim()
  const parts: string[] = [
    `来自${platformName(customer.platform)}的${sourceTypeName(customer.sourceType)}，当前阶段：${stageName(customer.stage)}`,
  ]
  if (sourceWork) parts.push(`来源作品《${sourceWork}》`)
  if (customer.interactions.length) parts.push(`共 ${customer.interactions.length} 条互动记录`)
  const detail = needs.length ? `主要关注：${needs.join('；')}。` : hasText ? '有互动记录，但还没命中明确需求标签。' : '还没有互动记录，暂无法判断具体需求。'
  return {
    summary: `${parts.join('，')}。${detail}`,
    needs,
    concerns,
    intent,
    suggestedAngle: deriveAngle(customer),
    analyzedAt: now,
    source: 'rules',
  }
}

export function renderTemplate(content: string, customer: Pick<CrmCustomer, 'name' | 'handle' | 'contact' | 'sourceWork' | 'platform'>): string {
  const name = customerDisplayName(customer)
  return content
    .replace(/\{name\}/g, name)
    .replace(/\{work\}/g, customer.sourceWork.trim() || '这条内容')
    .replace(/\{platform\}/g, platformName(customer.platform))
}

export type ReplySuggestion = {
  templateId: string
  name: string
  scene: string
  content: string
}

/** 按客户标签和阶段从话术库里挑最贴近的 3 条，并替换 {name}/{work} 占位符。 */
export function suggestLocalReplies(
  customer: CrmCustomer,
  templates: readonly Pick<CrmReplyTemplate, 'id' | 'name' | 'scene' | 'content'>[],
): ReplySuggestion[] {
  const tags = new Set(customer.tags.map(tag => tag.toLowerCase()))
  const scored = templates.map((template, index) => {
    const scene = template.scene.trim()
    let score = scene === '通用' ? 1 : 0
    if (scene && tags.has(scene.toLowerCase())) score += 5
    if (customer.stage === 'intent' && (scene === '购买意向' || scene === '价格咨询')) score += 1
    if (customer.stage === 'following' && scene === '跟进') score += 2
    return { template, score, index }
  })
  return scored
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 3)
    .map(({ template }) => ({
      templateId: template.id,
      name: template.name,
      scene: template.scene,
      content: renderTemplate(template.content, customer),
    }))
}
