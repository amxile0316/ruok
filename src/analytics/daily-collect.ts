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
