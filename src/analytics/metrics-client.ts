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
}

/** 服务端 GET /api/metrics/followers 的一个点。 */
export type FollowerPoint = {day: string; platform: string; total: number | null; gain: number | null; loss: number | null}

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
    ...(row.extra ? {extra: numericExtra(row.extra)} : {}),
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
