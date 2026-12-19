/**
 * 智能选题的模型生成接口封装：只走 /api/metrics/topics/*，模型连接由服务端已有接入设置决定。
 * 状态读取失败不抛错（界面据此回落到本机规则生成）；生成失败抛中文错误。
 */
import type { FetchLike } from '../analytics/metrics-client.ts'
import type { Topic, TopicAngle, TopicInsight, TopicPlatform } from './topic-generator.ts'

export type TopicModelCandidate = {
  connectionId: string
  name: string
  model: string
}

export type TopicModelStatus = {
  available: boolean
  connectionId?: string
  name?: string
  model?: string
  reason?: string
  /** 所有可用的纯文字模型接入；多于一家时选题页可以切换模型来源。 */
  candidates?: TopicModelCandidate[]
}

export type TopicModelResult = {
  topics: Topic[]
  connection?: { id?: string; name?: string; model?: string }
}

export async function fetchTopicModelStatus(fetchImpl: FetchLike = fetch): Promise<TopicModelStatus> {
  try {
    const response = await fetchImpl('/api/metrics/topics/model', { cache: 'no-store' })
    const data = await response.json() as { ok?: boolean; result?: TopicModelStatus; error?: string }
    if (!response.ok || !data.ok || !data.result) {
      return { available: false, reason: data.error || '读不到模型连接状态' }
    }
    return data.result
  } catch {
    return { available: false, reason: '读不到模型连接状态（本机服务可能还没启动）' }
  }
}

export async function generateTopicsWithModel(
  input: { keyword: string; platform: TopicPlatform; angle: TopicAngle; insight: TopicInsight | null; focusVideoId?: string; connectionId?: string },
  fetchImpl: FetchLike = fetch,
): Promise<TopicModelResult> {
  const response = await fetchImpl('/api/metrics/topics/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      keyword: input.keyword,
      platform: input.platform,
      angle: input.angle,
      insight: input.insight,
      ...(input.focusVideoId ? { focusVideoId: input.focusVideoId } : {}),
      ...(input.connectionId ? { connectionId: input.connectionId } : {}),
    }),
  })
  const data = await response.json() as { ok?: boolean; result?: TopicModelResult; error?: string }
  if (!response.ok || !data.ok || !data.result?.topics?.length) throw Error(data.error || '模型没有返回可用的选题')
  return data.result
}
