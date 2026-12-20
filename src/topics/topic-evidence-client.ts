/**
 * YouTube 高赞评论证据接口封装：只走 /api/metrics/youtube/comments。
 * API Key 只用于本次请求（与运营分析的 YouTube 采集共用本机记录），不会写入证据包。
 */
import type {FetchLike} from '../analytics/metrics-client.ts'
import {packFromYouTubeComments, type EvidencePack, type YouTubeCommentsResult} from './topic-evidence.ts'

export type YouTubeCommentsInput = {
  videos: string
  limit?: number
  apiKey?: string
}

export async function fetchYouTubeCommentEvidence(input: YouTubeCommentsInput, fetchImpl: FetchLike = fetch): Promise<EvidencePack> {
  const response = await fetchImpl('/api/metrics/youtube/comments', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      videos: input.videos,
      limit: input.limit,
      ...(input.apiKey?.trim() ? {apiKey: input.apiKey.trim()} : {}),
    }),
  })
  const data = await response.json() as {ok?: boolean; result?: YouTubeCommentsResult; error?: string}
  if (!response.ok || !data.ok || !data.result) throw Error(data.error || 'YouTube 评论没有返回结果')
  return packFromYouTubeComments(data.result)
}
