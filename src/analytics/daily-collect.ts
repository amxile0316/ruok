/**
 * 每日一键采集：按平台记住上一次成功采集的目标（链接 / UID / 频道），之后按顺序逐个平台采集。
 * 只存公开目标，不存密码或 Key；YouTube API Key 沿用平台采集面板自己的本机存储。
 */
import {collectFromPlatform, type CollectResult} from './metrics-client.ts'

const PLATFORMS = ['bilibili', 'x', 'douyin', 'xiaohongshu', 'youtube'] as const
export type CollectPlatformId = (typeof PLATFORMS)[number]

export type DailyCollectConfig = {
  platform: CollectPlatformId
  /** 作品链接或 ID，多行 */
  targets: string
  /** 账号 UID / 频道链接（X 与小红书不使用） */
  uid: string
  savedAt: number
}

export const DAILY_COLLECT_STORAGE = 'ruok.metrics.daily-collect.v1'
export const DAILY_COLLECT_LAST_STORAGE = 'ruok.metrics.daily-collect-last.v1'

type StorageLike = {getItem(key: string): string | null; setItem(key: string, value: string): void}

const platformIds: readonly string[] = PLATFORMS
const isPlatform = (value: unknown): value is CollectPlatformId => typeof value === 'string' && platformIds.includes(value)
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
const orderOf = (platform: CollectPlatformId) => PLATFORMS.indexOf(platform)
const storageOf = (storage?: StorageLike): StorageLike | null => {
  if (storage) return storage
  try { return window.localStorage } catch { return null }
}

const sortConfigs = (configs: DailyCollectConfig[]) => [...configs].sort((a, b) => orderOf(a.platform) - orderOf(b.platform))

/** 读取已经记住的每平台目标；脏数据、重复平台与空配置一律丢掉，不抛错。 */
export function loadDailyCollectConfigs(storage?: StorageLike): DailyCollectConfig[] {
  const store = storageOf(storage)
  if (!store) return []
  try {
    const raw = store.getItem(DAILY_COLLECT_STORAGE)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    if (!Array.isArray(parsed)) return []
    const byPlatform = new Map<CollectPlatformId, DailyCollectConfig>()
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const row = item as Record<string, unknown>
      if (!isPlatform(row.platform)) continue
      const targets = text(row.targets)
      const uid = text(row.uid)
      if (!targets && !uid) continue
      const savedAt = typeof row.savedAt === 'number' && Number.isFinite(row.savedAt) ? row.savedAt : 0
      if (!byPlatform.has(row.platform)) byPlatform.set(row.platform, {platform: row.platform, targets, uid, savedAt})
    }
    return sortConfigs([...byPlatform.values()])
  } catch {
    return []
  }
}

function write(configs: DailyCollectConfig[], storage?: StorageLike) {
  const store = storageOf(storage)
  if (!store) return
  try { store.setItem(DAILY_COLLECT_STORAGE, JSON.stringify(sortConfigs(configs))) } catch { /* 存不下只影响下次一键采集 */ }
}

/** 记住某个平台的目标；两个字段都清空等于从每日采集里移除该平台。返回保存后的完整清单。 */
export function saveDailyCollectConfig(input: {platform: CollectPlatformId; targets?: string; uid?: string}, storage?: StorageLike): DailyCollectConfig[] {
  const targets = text(input.targets)
  const uid = text(input.uid)
  const rest = loadDailyCollectConfigs(storage).filter(item => item.platform !== input.platform)
  const next = targets || uid ? [...rest, {platform: input.platform, targets, uid, savedAt: Date.now()}] : rest
  write(next, storage)
  return sortConfigs(next)
}

export function removeDailyCollectConfig(platform: CollectPlatformId, storage?: StorageLike): DailyCollectConfig[] {
  const next = loadDailyCollectConfigs(storage).filter(item => item.platform !== platform)
  write(next, storage)
  return next
}

const platformLabel: Record<CollectPlatformId, string> = {
  bilibili: 'B 站',
  x: 'X',
  douyin: '抖音',
  xiaohongshu: '小红书',
  youtube: 'YouTube',
}

export const collectPlatformName = (platform: CollectPlatformId) => platformLabel[platform]

/** 一行说明这份配置每天会采什么，例如「B 站 · UID 546195 + 2 条」。 */
export function describeCollectConfig(config: DailyCollectConfig): string {
  const parts: string[] = []
  const uid = text(config.uid)
  if (uid && config.platform === 'bilibili') parts.push(`UID ${uid}`)
  else if (uid && config.platform === 'douyin') parts.push('主页')
  else if (uid && config.platform === 'youtube') parts.push('频道')
  const lines = config.targets.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  if (lines.length) parts.push(`${lines.length} 条`)
  return parts.join(' + ') || '未设置'
}

export type DailyCollectOutcome =
  | {platform: CollectPlatformId; ok: true; result: CollectResult}
  | {platform: CollectPlatformId; ok: false; error: string}

export type RunDailyCollectOptions = {
  /** 只传给 YouTube 的 API Key；其它平台不带。 */
  apiKey?: string
  collect?: typeof collectFromPlatform
  onProgress?: (done: number, total: number, outcome: DailyCollectOutcome) => void
}

/** 逐个平台顺序采集：单个失败不影响后面的平台，结果按平台记下错误原文。 */
export async function runDailyCollect(
  configs: readonly DailyCollectConfig[],
  options: RunDailyCollectOptions = {},
): Promise<DailyCollectOutcome[]> {
  const collect = options.collect ?? collectFromPlatform
  const outcomes: DailyCollectOutcome[] = []
  for (const [index, config] of configs.entries()) {
    let outcome: DailyCollectOutcome
    try {
      const result = await collect({
        platform: config.platform,
        targets: config.targets,
        uid: config.uid,
        ...(config.platform === 'youtube' && options.apiKey?.trim() ? {apiKey: options.apiKey.trim()} : {}),
      })
      outcome = {platform: config.platform, ok: true, result}
    } catch (failure) {
      outcome = {platform: config.platform, ok: false, error: failure instanceof Error ? failure.message : String(failure)}
    }
    outcomes.push(outcome)
    options.onProgress?.(index + 1, configs.length, outcome)
  }
  return outcomes
}

/** 一键采集结束后的摘要：成功的写条数与增量，失败的写原因。 */
export function summarizeDailyCollect(outcomes: readonly DailyCollectOutcome[]): string {
  if (!outcomes.length) return '还没有保存任何平台目标'
  return outcomes
    .map(outcome => outcome.ok
      ? `${platformLabel[outcome.platform]}：采到 ${outcome.result.works.length} 条（新增 ${outcome.result.inserted}、覆盖 ${outcome.result.updated}）`
      : `${platformLabel[outcome.platform]}：失败（${outcome.error}）`)
    .join(' · ')
}

/** 一次一键采集里某个平台的结果摘要：存进本机，页面刷新后还能看到上次采到什么、谁失败了。 */
export type StoredDailyOutcome = {
  platform: CollectPlatformId
  ok: boolean
  works: number
  inserted: number
  updated: number
  /** 这次采集里最大的区间天数（>1 表示包含跨天补采的区间增量）。 */
  spanDays: number
  error?: string
}

export type StoredDailyRun = {
  startedAt: number
  finishedAt: number
  outcomes: StoredDailyOutcome[]
}

function outcomeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : null
}

export function toStoredOutcome(outcome: DailyCollectOutcome): StoredDailyOutcome {
  if (!outcome.ok) {
    return {platform: outcome.platform, ok: false, works: 0, inserted: 0, updated: 0, spanDays: 1, error: outcome.error}
  }
  const result = outcome.result
  const spanDays = result.works.reduce((max, work) => Math.max(max, typeof work.spanDays === 'number' && work.spanDays > 1 ? work.spanDays : 1), 1)
  return {
    platform: outcome.platform,
    ok: true,
    works: outcomeNumber(result.works.length) ?? 0,
    inserted: outcomeNumber(result.inserted) ?? 0,
    updated: outcomeNumber(result.updated) ?? 0,
    spanDays,
  }
}

/** 单平台结果的一行说明（含区间增量提示）。 */
export function describeStoredOutcome(item: StoredDailyOutcome): string {
  if (!item.ok) return `${platformLabel[item.platform]}：失败（${item.error ?? '未知错误'}）`
  const span = item.spanDays > 1 ? `，含 ${item.spanDays} 天区间增量` : ''
  return `${platformLabel[item.platform]}：采到 ${item.works} 条（新增 ${item.inserted}、覆盖 ${item.updated}）${span}`
}

/**
 * 把一次执行结果合并进上次记录：同一平台用新结果覆盖，其它平台保留。
 * 单平台重试时 startedAt 沿用上次，finishedAt 更新为这次；首次执行两者相同。
 */
export function mergeDailyOutcomes(
  previous: StoredDailyRun | null,
  outcomes: readonly DailyCollectOutcome[],
  at: number = Date.now(),
): StoredDailyRun {
  const byPlatform = new Map<CollectPlatformId, StoredDailyOutcome>()
  for (const item of previous?.outcomes ?? []) byPlatform.set(item.platform, item)
  for (const outcome of outcomes) byPlatform.set(outcome.platform, toStoredOutcome(outcome))
  const merged = [...byPlatform.values()].sort((a, b) => orderOf(a.platform) - orderOf(b.platform))
  return {
    startedAt: previous?.startedAt ?? at,
    finishedAt: at,
    outcomes: merged,
  }
}

/** 读取上次一键采集记录；脏数据、重复平台都丢掉，不抛错。 */
export function loadDailyCollectLastRun(storage?: StorageLike): StoredDailyRun | null {
  const store = storageOf(storage)
  if (!store) return null
  try {
    const raw = store.getItem(DAILY_COLLECT_LAST_STORAGE)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    const row = parsed as Record<string, unknown>
    if (!Array.isArray(row.outcomes)) return null
    const byPlatform = new Map<CollectPlatformId, StoredDailyOutcome>()
    for (const item of row.outcomes) {
      if (!item || typeof item !== 'object') continue
      const entry = item as Record<string, unknown>
      if (!isPlatform(entry.platform) || typeof entry.ok !== 'boolean') continue
      const works = outcomeNumber(entry.works) ?? 0
      const inserted = outcomeNumber(entry.inserted) ?? 0
      const updated = outcomeNumber(entry.updated) ?? 0
      const spanDays = outcomeNumber(entry.spanDays) ?? 1
      const error = text(entry.error)
      if (!byPlatform.has(entry.platform)) {
        byPlatform.set(entry.platform, {
          platform: entry.platform,
          ok: entry.ok,
          works,
          inserted,
          updated,
          spanDays: spanDays > 1 ? spanDays : 1,
          ...(!entry.ok ? {error: error || '未知错误'} : {}),
        })
      }
    }
    if (!byPlatform.size) return null
    const startedAt = typeof row.startedAt === 'number' && Number.isFinite(row.startedAt) ? row.startedAt : 0
    const finishedAt = typeof row.finishedAt === 'number' && Number.isFinite(row.finishedAt) ? row.finishedAt : startedAt
    return {
      startedAt,
      finishedAt,
      outcomes: [...byPlatform.values()].sort((a, b) => orderOf(a.platform) - orderOf(b.platform)),
    }
  } catch {
    return null
  }
}

export function saveDailyCollectLastRun(run: StoredDailyRun, storage?: StorageLike): StoredDailyRun {
  const store = storageOf(storage)
  if (store) {
    try { store.setItem(DAILY_COLLECT_LAST_STORAGE, JSON.stringify(run)) } catch { /* 存不下只影响上次结果展示 */ }
  }
  return run
}

/** 上次一键采集的一行摘要：几分钟前 / 今天 08:00 / 12-18 08:00，带成功平台数。 */
export function describeDailyRun(run: StoredDailyRun): string {
  const ok = run.outcomes.filter(item => item.ok).length
  const date = new Date(run.finishedAt || run.startedAt)
  const stamp = Number.isNaN(date.getTime())
    ? '未知时间'
    : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  return `${stamp} · ${ok}/${run.outcomes.length} 个平台成功`
}
