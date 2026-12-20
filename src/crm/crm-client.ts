/**
 * 客户运营的模型接口封装：只走 /api/crm/*，模型连接复用 RUOK 设置里的 API 接入。
 * 读取状态失败不抛错（界面回落到本机规则）；画像/回复建议失败抛中文错误，由人工决定是否复制发送。
 */
import type { FetchLike } from '../analytics/metrics-client.ts'
import type { CrmCustomer, CrmProfile } from './model.ts'

export type CrmModelCandidate = {
  connectionId: string
  name: string
  model: string
}

export type CrmModelStatus = {
  available: boolean
  connectionId?: string
  name?: string
  model?: string
  reason?: string
  candidates?: CrmModelCandidate[]
}

export type CrmAiConnection = {
  id?: string
  name?: string
  model?: string
}

export type CrmAiInteraction = {
  type: string
  content: string
  at?: number
  workTitle?: string
}

export type CrmAiCustomer = {
  name: string
  platform: string
  sourceType?: string
  sourceWork?: string
  stage?: string
  tags?: string[]
  note?: string
  interactions?: CrmAiInteraction[]
}

export type CrmAiReplyTemplate = {
  name: string
  scene?: string
  content: string
}

/** 只把分析需要的字段发给本机服务端，联系方式不上送。 */
export function toCrmAiCustomer(customer: CrmCustomer): CrmAiCustomer {
  return {
    name: customer.name,
    platform: customer.platform,
    sourceType: customer.sourceType,
    ...(customer.sourceWork ? { sourceWork: customer.sourceWork } : {}),
    ...(customer.stage ? { stage: customer.stage } : {}),
    ...(customer.tags.length ? { tags: customer.tags } : {}),
    ...(customer.note ? { note: customer.note } : {}),
    interactions: customer.interactions.slice(-30).map(item => ({
      type: item.type,
      content: item.content,
      at: item.at,
      ...(item.workTitle ? { workTitle: item.workTitle } : {}),
    })),
  }
}

export async function fetchCrmModelStatus(fetchImpl: FetchLike = fetch): Promise<CrmModelStatus> {
  try {
    const response = await fetchImpl('/api/crm/model', { cache: 'no-store' })
    const data = await response.json() as { ok?: boolean; result?: CrmModelStatus; error?: string }
    if (!response.ok || !data.ok || !data.result) {
      return { available: false, reason: data.error || '读不到模型连接状态' }
    }
    return data.result
  } catch {
    return { available: false, reason: '读不到模型连接状态（本机服务可能还没启动）' }
  }
}

export async function analyzeCustomerWithAi(
  input: { customer: CrmAiCustomer; connectionId?: string },
  fetchImpl: FetchLike = fetch,
): Promise<{ profile: CrmProfile; connection?: CrmAiConnection }> {
  const response = await fetchImpl('/api/crm/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      customer: input.customer,
      ...(input.connectionId ? { connectionId: input.connectionId } : {}),
    }),
  })
  const data = await response.json() as {
    ok?: boolean
    result?: { profile?: CrmProfile; connection?: CrmAiConnection }
    error?: string
  }
  if (!response.ok || !data.ok || !data.result?.profile) throw Error(data.error || '模型没有返回可用的客户画像')
  return { profile: data.result.profile, connection: data.result.connection }
}

export async function suggestReplyWithAi(
  input: {
    customer: CrmAiCustomer
    profile?: CrmProfile | null
    goal?: string
    templates?: CrmAiReplyTemplate[]
    connectionId?: string
  },
  fetchImpl: FetchLike = fetch,
): Promise<{ reply: string; connection?: CrmAiConnection }> {
  const response = await fetchImpl('/api/crm/reply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      customer: input.customer,
      ...(input.profile ? { profile: input.profile } : {}),
      ...(input.goal?.trim() ? { goal: input.goal.trim() } : {}),
      ...(input.templates?.length ? { templates: input.templates.slice(0, 5) } : {}),
      ...(input.connectionId ? { connectionId: input.connectionId } : {}),
    }),
  })
  const data = await response.json() as {
    ok?: boolean
    result?: { reply?: string; connection?: CrmAiConnection }
    error?: string
  }
  const reply = data.result?.reply?.trim() ?? ''
  if (!response.ok || !data.ok || !reply) throw Error(data.error || '模型没有返回可用的回复建议')
  return { reply, connection: data.result?.connection }
}
