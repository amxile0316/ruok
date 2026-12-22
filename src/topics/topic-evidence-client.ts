/**
 * YouTube 高赞评论证据接口封装：只走 /api/metrics/youtube/comments。
 * API Key 只用于本次请求（与运营分析的 YouTube 采集共用本机记录），不会写入证据包。
 */
import type {FetchLike} from '../analytics/metrics-client.ts'
import {packFromBilibiliComments, packFromMultiPlatform, packFromReddit, packFromXhsComments, packFromYouTubeComments, type BilibiliCommentsResult, type EvidencePack, type MultiPlatformEvidenceResult, type RedditEvidenceResult, type XhsCommentsResult, type YouTubeCommentsResult} from './topic-evidence.ts'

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

export type BilibiliCommentsInput = {
  /** 1–5 个 B 站作品链接、BV 号或 av 号（每行一个）。 */
  targets: string
  /** 每个作品的公开一级评论数（5–50）。 */
  limit?: number
}

/** B 站公开高赞一级评论证据：走本机服务端公开接口，不需要登录或 API Key。 */
export async function fetchBilibiliCommentEvidence(input: BilibiliCommentsInput, fetchImpl: FetchLike = fetch): Promise<EvidencePack> {
  const response = await fetchImpl('/api/metrics/bilibili/comments', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({targets: input.targets, limit: input.limit}),
  })
  const data = await response.json() as {ok?: boolean; result?: BilibiliCommentsResult; error?: string}
  if (!response.ok || !data.ok || !data.result) throw Error(data.error || 'B 站评论没有返回结果')
  return packFromBilibiliComments(data.result)
}

export type XhsCommentsInput = {
  /** 1–5 个带 xsec_token 的小红书笔记链接（每行一个）。 */
  targets: string
  /** 每篇笔记首屏公开评论数（5–50）。 */
  limit?: number
}

/** 小红书首屏公开评论证据：复用本机已登录的持久化浏览器会话，需要先在运营分析扫码登录。 */
export async function fetchXhsCommentEvidence(input: XhsCommentsInput, fetchImpl: FetchLike = fetch): Promise<EvidencePack> {
  const response = await fetchImpl('/api/metrics/xiaohongshu/comments', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({targets: input.targets, limit: input.limit}),
  })
  const data = await response.json() as {ok?: boolean; result?: XhsCommentsResult; error?: string}
  if (!response.ok || !data.ok || !data.result) throw Error(data.error || '小红书评论没有返回结果')
  return packFromXhsComments(data.result)
}

export type RedditEvidenceInput = {
  targets: string
  /** 每个社区取的近一月热帖数（5–25）。 */
  limit?: number
  /** 每个帖子取的公开一级评论数（5–50）。 */
  commentsLimit?: number
}

/** Reddit 公开热帖/评论证据：只走本机服务端公开 JSON 采集，不需要登录或 API Key。 */
export async function fetchRedditEvidence(input: RedditEvidenceInput, fetchImpl: FetchLike = fetch): Promise<EvidencePack> {
  const response = await fetchImpl('/api/metrics/reddit/evidence', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      targets: input.targets,
      limit: input.limit,
      commentsLimit: input.commentsLimit,
    }),
  })
  const data = await response.json() as {ok?: boolean; result?: RedditEvidenceResult; error?: string}
  if (!response.ok || !data.ok || !data.result) throw Error(data.error || 'Reddit 没有返回结果')
  return packFromReddit(data.result)
}

export type MultiPlatformEvidenceInput = {
  platform: 'bilibili' | 'x' | 'douyin' | 'xiaohongshu'
  targets: string
  /** 可选账号标识：B 站 UID 或抖音主页链接 / sec_uid。 */
  uid?: string
  limit?: number
}

/** B 站 / X / 抖音 / 小红书链接直连采集为选题证据包；复用本机服务端现有公开采集器。 */
export async function fetchMultiPlatformEvidence(input: MultiPlatformEvidenceInput, fetchImpl: FetchLike = fetch): Promise<EvidencePack> {
  const response = await fetchImpl('/api/metrics/evidence/collect', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      platform: input.platform,
      targets: input.targets,
      uid: input.uid ?? '',
      limit: input.limit,
    }),
  })
  const data = await response.json() as {ok?: boolean; result?: MultiPlatformEvidenceResult; error?: string}
  if (!response.ok || !data.ok || !data.result) throw Error(data.error || '多平台直连采集没有返回结果')
  return packFromMultiPlatform(data.result)
}
