/**
 * 客户池筛选、阶段漏斗、平台分布与来源作品归因：纯函数，界面与测试共用。
 * 来源作品按"首次来源作品"归因（合并同一个人时不覆盖首个作品），互动记录里仍保留每次作品信息。
 */
import {
  CRM_PLATFORMS,
  CRM_STAGES,
  platformName,
  type CrmCustomer,
  type CrmFollowTask,
  type CrmPlatform,
  type CrmStage,
} from './model.ts'

export type CrmFilter = {
  search?: string
  platform?: CrmPlatform | ''
  stage?: CrmStage | ''
  tag?: string
  group?: string
}

export function filterCustomers(customers: readonly CrmCustomer[], filter: CrmFilter): CrmCustomer[] {
  const search = (filter.search ?? '').trim().toLowerCase()
  return customers.filter(customer => {
    if (filter.platform && customer.platform !== filter.platform) return false
    if (filter.stage && customer.stage !== filter.stage) return false
    if (filter.tag && !customer.tags.some(tag => tag.toLowerCase() === filter.tag!.toLowerCase())) return false
    if (filter.group && customer.group.trim() !== filter.group.trim()) return false
    if (!search) return true
    const haystack = [
      customer.name,
      customer.handle,
      customer.contact,
      customer.sourceWork,
      customer.group,
      customer.note,
      ...customer.tags,
      ...customer.interactions.map(item => item.content),
    ].join('\n').toLowerCase()
    return haystack.includes(search)
  })
}

export function collectTags(customers: readonly CrmCustomer[]): string[] {
  const counts = new Map<string, number>()
  const display = new Map<string, string>()
  for (const customer of customers) {
    for (const tag of customer.tags) {
      const key = tag.toLowerCase()
      counts.set(key, (counts.get(key) ?? 0) + 1)
      if (!display.has(key)) display.set(key, tag)
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
    .map(([key]) => display.get(key) ?? key)
}

export function collectGroups(customers: readonly CrmCustomer[]): string[] {
  const groups = new Set<string>()
  for (const customer of customers) {
    if (customer.group.trim()) groups.add(customer.group.trim())
  }
  return Array.from(groups).sort((a, b) => a.localeCompare(b, 'zh-CN'))
}

export type StageSlice = {
  id: CrmStage
  name: string
  count: number
  rate: number
}

export function stageDistribution(customers: readonly CrmCustomer[]): StageSlice[] {
  const total = customers.length
  return CRM_STAGES.map(stage => {
    const count = customers.filter(customer => customer.stage === stage.id).length
    return { id: stage.id, name: stage.name, count, rate: total ? count / total : 0 }
  })
}

export type PlatformSlice = {
  id: CrmPlatform
  name: string
  total: number
  intent: number
  converted: number
  rate: number
}

export function platformBreakdown(customers: readonly CrmCustomer[]): PlatformSlice[] {
  return CRM_PLATFORMS.map(platform => {
    const rows = customers.filter(customer => customer.platform === platform.id)
    const converted = rows.filter(customer => customer.stage === 'converted').length
    const intent = rows.filter(customer => customer.stage === 'intent').length
    return {
      id: platform.id,
      name: platform.name,
      total: rows.length,
      intent,
      converted,
      rate: rows.length ? converted / rows.length : 0,
    }
  })
    .filter(item => item.total > 0)
    .sort((a, b) => b.total - a.total || b.converted - a.converted)
}

export type WorkAttribution = {
  work: string
  url: string
  total: number
  intent: number
  converted: number
  rate: number
}

export function workAttribution(customers: readonly CrmCustomer[], limit = 20): WorkAttribution[] {
  const groups = new Map<string, { work: string; url: string; total: number; intent: number; converted: number }>()
  for (const customer of customers) {
    const work = customer.sourceWork.trim() || '未标注来源作品'
    const existing = groups.get(work)
    const bucket = existing ?? { work, url: '', total: 0, intent: 0, converted: 0 }
    if (!bucket.url && customer.sourceWorkUrl.trim()) bucket.url = customer.sourceWorkUrl.trim()
    bucket.total += 1
    if (customer.stage === 'intent') bucket.intent += 1
    if (customer.stage === 'converted') bucket.converted += 1
    groups.set(work, bucket)
  }
  return Array.from(groups.values())
    .map(item => ({ ...item, rate: item.total ? item.converted / item.total : 0 }))
    .sort((a, b) => b.total - a.total || b.converted - a.converted || a.work.localeCompare(b.work, 'zh-CN'))
    .slice(0, limit)
}

export type CrmOverview = {
  total: number
  stageCounts: Record<CrmStage, number>
  converted: number
  conversionRate: number
  highIntent: number
  openTasks: number
  dueSoonTasks: number
  totalInteractions: number
}

export function computeOverview(customers: readonly CrmCustomer[], tasks: readonly CrmFollowTask[], now = Date.now()): CrmOverview {
  const stageCounts = Object.fromEntries(CRM_STAGES.map(stage => [stage.id, 0])) as Record<CrmStage, number>
  let totalInteractions = 0
  for (const customer of customers) {
    stageCounts[customer.stage] += 1
    totalInteractions += customer.interactions.length
  }
  const total = customers.length
  const converted = stageCounts.converted
  const endOfDay = new Date(now)
  endOfDay.setHours(23, 59, 59, 999)
  const openTasks = tasks.filter(task => !task.done)
  const dueSoonTasks = openTasks.filter(task => task.dueAt !== null && task.dueAt <= endOfDay.getTime()).length
  return {
    total,
    stageCounts,
    converted,
    conversionRate: total ? converted / total : 0,
    highIntent: stageCounts.intent,
    openTasks: openTasks.length,
    dueSoonTasks,
    totalInteractions,
  }
}

export function platformLabel(id: CrmPlatform): string {
  return platformName(id)
}
