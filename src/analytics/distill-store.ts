/**
 * 最近一次 YouTube 对标蒸馏结果的本机存储，供智能选题读取作为对标依据。
 * 只存公开频道/视频的统计结果，不存 API Key；存在浏览器 localStorage，按需覆盖。
 */
import type {YouTubeDistillResult} from './metrics-client.ts'

export const DISTILL_STORAGE = 'ruok.metrics.youtube-distill.v1'

export type StoredDistill = {savedAt: number; result: YouTubeDistillResult}

type StorageLike = {getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem?(key: string): void}

const storageOf = (storage?: StorageLike): StorageLike | null => {
  if (storage) return storage
  try { return window.localStorage } catch { return null }
}

const isDistillResult = (value: unknown): value is YouTubeDistillResult => {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return Array.isArray(row.channels) && Array.isArray(row.viral) && Array.isArray(row.warnings) && typeof row.generatedAt === 'string'
}

/** 保存最近一次蒸馏；存不下只影响选题页的对标参考，不报错。 */
export function saveDistillResult(result: YouTubeDistillResult, storage?: StorageLike): StoredDistill | null {
  const stored: StoredDistill = {savedAt: Date.now(), result}
  const store = storageOf(storage)
  if (!store) return stored
  try { store.setItem(DISTILL_STORAGE, JSON.stringify(stored)) } catch { /* 配额满时忽略 */ }
  return stored
}

/** 读取上一次蒸馏；没有或结构损坏时返回 null，不抛错。 */
export function loadDistillResult(storage?: StorageLike): StoredDistill | null {
  const store = storageOf(storage)
  if (!store) return null
  try {
    const raw = store.getItem(DISTILL_STORAGE)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    const row = parsed as Record<string, unknown>
    if (!isDistillResult(row.result)) return null
    const savedAt = typeof row.savedAt === 'number' && Number.isFinite(row.savedAt) ? row.savedAt : 0
    return {savedAt, result: row.result}
  } catch {
    return null
  }
}

export function clearDistillResult(storage?: StorageLike) {
  const store = storageOf(storage)
  if (!store) return
  try { store.removeItem?.(DISTILL_STORAGE) } catch { /* ignore */ }
}
