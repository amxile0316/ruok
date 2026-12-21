/**
 * 运营库取数与归一的纯逻辑：不碰 DOM，界面与 node:test 共用。
 * 服务端接口的字段名以 server/metrics-api.ts 为准。
 */
import {PLATFORM_NAME_BY_ID,type PlatformId,type Work} from './model.ts'

/** 服务端 GET /api/metrics/works 的一条快照，字段名与 server/metrics-api.ts 的 Snapshot 一致。 */
export type Snapshot = {
  day: string
  platform: string
  platformWorkId: string
  workId: string | null
  views: number | null
  likes: number | null
  comments: number | null
  saves: number | null
  shares: number | null
  extra: Record<string, unknown> | null
  source: string
  collectedAt: string
  /** 增量覆盖的天数：1 = 当天值；>1 = 断档后补采的区间增量。 */
  spanDays?: number
}

/** 服务端 GET /api/metrics/followers 的一个点。 */
export type FollowerPoint = {day: string; platform: string; total: number | null; gain: number | null; loss: number | null; spanDays?: number}

/** 可注入的 fetch：测试用桩替换，浏览器里用全局 fetch。 */
export type FetchLike = (input: string, init?: {cache?: RequestCache; method?: string; headers?: Record<string, string>; body?: string}) => Promise<{ok: boolean; json(): Promise<unknown>}>

const amount = (value: number | null) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
const numericExtra = (extra: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(extra).filter(([, value]) => typeof value === 'number' && Number.isFinite(value))) as Record<string, number>
const extraNumber = (extra: Record<string, unknown> | null, key: string) => {
  const value = extra?.[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/**
 * 快照 → 界面作品行：缺失的指标按 0 收口（NaN 绝不进指标计算）。
 * 标题优先用平台作品 ID；CSV 没给 ID 时服务端会退成 `title:标题`，这里还原成标题。
 * 平台 id 走固定映射表变中文名，表里没有的原样保留，不做猜测。
 */
export function workFromSnapshot(row: Snapshot): Work {
  return {
    id: row.workId ?? `metrics:${row.platform}:${row.platformWorkId}`,
    platformWorkId: row.platformWorkId,
    title: row.platformWorkId.startsWith('title:') ? row.platformWorkId.slice(6) : row.platformWorkId,
    platform: PLATFORM_NAME_BY_ID[row.platform as PlatformId] ?? row.platform,
    publishedAt: row.day,
    durationSec: 0,
    style: '',
    hook: '',
    topic: '',
    views: amount(row.views),
    likes: amount(row.likes),
    comments: amount(row.comments),
    shares: amount(row.shares),
    saves: amount(row.saves),
    follows: extraNumber(row.extra, 'follows'),
    ...(row.collectedAt ? {metricsCapturedAt: row.collectedAt} : {}),
    metricsSource: 'api',
    ...(row.extra || (row.spanDays ?? 1) > 1
      ? {extra: {...(row.extra ? numericExtra(row.extra) : {}), ...((row.spanDays ?? 1) > 1 ? {spanDays: row.spanDays!} : {})}}
      : {}),
  }
}

/** 每条作品只取最近一天的快照：服务端按 day 倒序返回，先出现的那条就是最新。 */
export function worksFromDays(days: {day: string; works: Snapshot[]}[]): Work[] {
  const seen = new Set<string>()
  const rows: Work[] = []
  for (const day of days) {
    for (const row of day.works) {
      const key = `${row.platform}\u0000${row.platformWorkId}`
      if (seen.has(key)) continue
      seen.add(key)
      rows.push(workFromSnapshot(row))
    }
  }
  return rows
}

/** 取服务端快照并归一；接口不可用时抛错，由调用方决定是否回落到本机存储。 */
export async function fetchWorks(fetchImpl: FetchLike = fetch): Promise<{works: Work[]; note: string}> {
  const response = await fetchImpl('/api/metrics/works', {cache: 'no-store'})
  const data = await response.json() as {ok?: boolean; result?: {days?: {day: string; works: Snapshot[]}[]}; error?: string}
  if (!response.ok || !data.ok) throw Error(data.error || '运营数据接口不可用')
  const rows = worksFromDays(data.result?.days ?? [])
  return {works: rows, note: rows.length ? '' : '服务端还没有入库数据'}
}

/** 取账号粉丝日序列；接口不可用时抛错，界面自己决定展示什么。 */
export async function fetchFollowers(fetchImpl: FetchLike = fetch): Promise<FollowerPoint[]> {
  const response = await fetchImpl('/api/metrics/followers', {cache: 'no-store'})
  const data = await response.json() as {ok?: boolean; result?: {points?: FollowerPoint[]}; error?: string}
  if (!response.ok || !data.ok) throw Error(data.error || '粉丝接口不可用')
  return data.result?.points ?? []
}

export type FollowerInput = {day: string; platform: string; total: number; gain?: number; loss?: number}

/** 看板的四个指标卡：value 为 null 只在互动率（播放为 0）时出现，delta 为 null 表示没有可比周期。 */
export type BoardCard = {value: number | null; previous: number | null; delta: number | null}
/** 趋势点：没有数据的日期三项都是 null，界面必须断线而不是连到 0。 */
export type BoardTrendPoint = {day: string; views: number | null; interaction: number | null; follows: number | null}
export type BoardPlatform = {platform: string; platformName: string; views: number; interaction: number; engagementRate: number | null; works: number}
export type BoardWork = {
  platformWorkId: string
  title: string
  platform: string
  platformName: string
  views: number | null
  interaction: number | null
  engagementRate: number | null
  day: string
}
export type BoardPlatformFreshness = {platform: string; platformName: string; lastDay: string; daysSince: number}
export type BoardHealth = {
  staleWorks: number
  titleFallbackWorks: number
  lastCollectedAt: string | null
  emptyDays: number
  /** 全库最近一天有数据的日期；空库为 null */
  lastDataDay: string | null
  /** 0 = 今天已有数据；1 = 今天还没采；≥2 = 断档天数；空库为 null */
  daysSinceLastData: number | null
  /** 每个平台最近一天，按断档天数从大到小 */
  platformFreshness: BoardPlatformFreshness[]
  /** 区间内包含「区间增量」（漏采跨天后补采）的日期，按日期升序 */
  intervalDays?: {day: string; spanDays: number}[]
}

/** 服务端 GET /api/metrics/board 的返回结构，字段名以 server/metrics-board.ts 为准。 */
export type Board = {
  range: {from: string; to: string; days: number}
  cards: {views: BoardCard; interaction: BoardCard; engagementRate: BoardCard; follows: BoardCard}
  trend: BoardTrendPoint[]
  platforms: BoardPlatform[]
  topWorks: BoardWork[]
  health: BoardHealth
}

/** 取看板聚合；days 缺省 30（服务端上限 180），platform 用中文名，服务端负责归一。 */
export async function fetchBoard(query: {days?: number; platform?: string} = {}, fetchImpl: FetchLike = fetch): Promise<Board> {
  const params = new URLSearchParams({days: String(query.days ?? 30)})
  if (query.platform) params.set('platform', query.platform)
  const response = await fetchImpl(`/api/metrics/board?${params.toString()}`, {cache: 'no-store'})
  const data = await response.json() as {ok?: boolean; result?: Board; error?: string}
  if (!response.ok || !data.ok || !data.result) throw Error(data.error || '看板接口不可用')
  return data.result
}

/** 写一条账号粉丝（同一天同一平台服务端覆盖）；失败抛中文错误，界面直接展示。 */
export async function saveFollowers(input: FollowerInput, fetchImpl: FetchLike = fetch): Promise<{day: string; platform: string; total: number | null}> {
  const response = await fetchImpl('/api/metrics/followers', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({...input, source: 'manual'}),
  })
  const data = await response.json() as {ok?: boolean; result?: {day?: string; platform?: string; total?: number | null}; error?: string}
  if (!response.ok || !data.ok || !data.result) throw Error(data.error || '粉丝数据没有写入服务端')
  return {day: String(data.result.day ?? input.day), platform: String(data.result.platform ?? input.platform), total: data.result.total ?? null}
}

/** 采集结果里每条作品的回执，note 说明「为什么这天没有增量」（首次采集 / 平台不公开播放 / 累计回退）。 */
export type CollectWork = {platformWorkId: string; title: string; day: string; views: number | null; viewsTotal: number | null; note: string; spanDays?: number}

/** 一次平台采集的结果：字段名以 server/metrics/collect.ts 的 CollectResult 为准。 */
export type CollectResult = {
  runId: number
  platform: string
  day: string
  inserted: number
  updated: number
  works: CollectWork[]
  warnings: string[]
  followers: {total: number; gain: number | null; spanDays?: number} | null
}

/** 打开小红书登录窗口扫码；返回是否登录成功与中文提示。 */
export async function loginXiaohongshu(fetchImpl: FetchLike = fetch): Promise<{ok: boolean; message: string}> {
  const response = await fetchImpl('/api/metrics/xiaohongshu/login', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: '{}',
  })
  const data = await response.json() as {ok?: boolean; result?: {ok?: boolean; message?: string}; error?: string}
  if (!response.ok || !data.ok || !data.result) throw Error(data.error || '小红书登录接口不可用')
  return {ok: Boolean(data.result.ok), message: String(data.result.message ?? '')}
}

/** 触发一次公开数据采集；平台支持 B 站、X、抖音、小红书与 YouTube，其余服务端会回中文错误。 */
export async function collectFromPlatform(
  input: {platform: string; targets?: string; uid?: string; limit?: number; apiKey?: string},
  fetchImpl: FetchLike = fetch,
): Promise<CollectResult> {
  const response = await fetchImpl('/api/metrics/collect', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(input),
  })
  const data = await response.json() as {ok?: boolean; result?: CollectResult; error?: string}
  if (!response.ok || !data.ok || !data.result) throw Error(data.error || '采集没有返回结果')
  return data.result
}

/** 对标频道蒸馏里的一条作品，字段名以 server/metrics/collectors/youtube-distill.ts 为准。 */
export type DistillVideo = {
  videoId: string
  title: string
  publishedAt: string
  durationSec: number | null
  views: number | null
  likes: number | null
  comments: number | null
  url: string
}

export type DistillBucketStat = {id: string; label: string; count: number; medianViews: number | null; maxViews: number | null}
export type TitlePattern = {id: string; label: string; count: number; share: number}

export type YouTubeDistillChannel = {
  channelId: string
  title: string
  subscribers: number | null
  videoCount: number | null
  sampled: number
  medianViews: number | null
  maxViews: number | null
  buckets: DistillBucketStat[]
  patterns: TitlePattern[]
  keywords: {word: string; count: number}[]
  topVideos: DistillVideo[]
  warnings: string[]
}

export type YouTubeViralVideo = DistillVideo & {
  channelId: string
  channelTitle: string
  bucketLabel: string
  viralMultiple: number | null
}

export type YouTubeDistillResult = {
  generatedAt: string
  limit: number
  /** 蒸馏来源平台；旧数据没有这个字段时按 YouTube 处理。 */
  platform?: 'youtube' | 'bilibili'
  channels: YouTubeDistillChannel[]
  viral: YouTubeViralVideo[]
  warnings: string[]
}

/** 对标频道蒸馏：最多 5 个频道，按最近作品算时长分档中位数、标题句式与跨频道爆款榜。 */
export async function distillYouTubeChannels(
  input: {channels: string; limit?: number; apiKey?: string},
  fetchImpl: FetchLike = fetch,
): Promise<YouTubeDistillResult> {
  const response = await fetchImpl('/api/metrics/youtube/distill', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(input),
  })
  const data = await response.json() as {ok?: boolean; result?: YouTubeDistillResult; error?: string}
  if (!response.ok || !data.ok || !data.result) throw Error(data.error || '频道蒸馏没有返回结果')
  return data.result
}

/** B 站对标 UP 主蒸馏：公开接口，不需要 API Key；结果结构与 YouTube 蒸馏一致。 */
export async function distillBilibiliChannels(
  input: {channels: string; limit?: number},
  fetchImpl: FetchLike = fetch,
): Promise<YouTubeDistillResult> {
  const response = await fetchImpl('/api/metrics/bilibili/distill', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(input),
  })
  const data = await response.json() as {ok?: boolean; result?: YouTubeDistillResult; error?: string}
  if (!response.ok || !data.ok || !data.result) throw Error(data.error || 'UP 主蒸馏没有返回结果')
  return data.result
}
