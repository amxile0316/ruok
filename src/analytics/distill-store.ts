/**
 * YouTube 对标蒸馏结果的本机存储，供智能选题读取作为对标依据。
 * 保留最近几次蒸馏（最多 5 次），选题页可以切换用哪一次；只存公开频道/视频的统计结果，不存 API Key。
 * 存储形状兼容最早的「单条 {savedAt, result}」，读到旧数据会自动升级成历史列表。
 */
import type {YouTubeDistillResult} from './metrics-client.ts'

export const DISTILL_STORAGE = 'ruok.metrics.youtube-distill.v1'
export const DISTILL_INPUT_STORAGE = 'ruok.metrics.youtube-distill-last.v1'
export const BILIBILI_DISTILL_INPUT_STORAGE = 'ruok.metrics.bilibili-distill-last.v1'
/** 本机最多保留最近几次蒸馏，够切换对比又不至于把 localStorage 撑满。 */
export const MAX_DISTILL_HISTORY = 5

export type StoredDistill = {savedAt: number; result: YouTubeDistillResult}
/** 上一次蒸馏填的频道与采样数，下次打开自动带出，省得反复贴长链接。 */
export type DistillInput = {channels: string; limit: number}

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

const toStored = (value: unknown): StoredDistill | null => {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  if (!isDistillResult(row.result)) return null
  const savedAt = typeof row.savedAt === 'number' && Number.isFinite(row.savedAt) ? row.savedAt : 0
  return {savedAt, result: row.result}
}

/** 同一份蒸馏结果的指纹：频道 id + 爆款 id + 生成时间，用来避免重复点保存把历史塞满。 */
function signatureOf(result: YouTubeDistillResult) {
  return [result.generatedAt, ...result.channels.map(channel => channel.channelId), ...result.viral.map(video => video.videoId)].join('|')
}

/** 读取最近几次蒸馏，最新的排在最前面；旧格式单条结果也能读成只有一条的历史。损坏时返回空数组，不抛错。 */
export function loadDistillHistory(storage?: StorageLike): StoredDistill[] {
  const store = storageOf(storage)
  if (!store) return []
  try {
    const raw = store.getItem(DISTILL_STORAGE)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return []
    if (Array.isArray(parsed)) {
      return parsed.map(toStored).filter((item): item is StoredDistill => item !== null).slice(0, MAX_DISTILL_HISTORY)
    }
    const row = parsed as Record<string, unknown>
    if (Array.isArray(row.history)) {
      const history = row.history
        .map(toStored)
        .filter((item): item is StoredDistill => item !== null)
        .sort((a, b) => b.savedAt - a.savedAt)
        .slice(0, MAX_DISTILL_HISTORY)
      return history
    }
    // 旧版本只存了单条
    const single = toStored(row)
    return single ? [single] : []
  } catch {
    return []
  }
}

/** 保存一次蒸馏到历史最前面：同一份结果只刷新保存时间，不新增一条；最多保留 5 条。 */
export function saveDistillResult(result: YouTubeDistillResult, storage?: StorageLike): StoredDistill | null {
  const previous = loadDistillHistory(storage)
  const signature = signatureOf(result)
  const sameIndex = previous.findIndex(item => signatureOf(item.result) === signature)
  const savedAt = Math.max(Date.now(), (previous[0]?.savedAt ?? 0) + 1)
  const stored: StoredDistill = {savedAt, result}
  const history = [stored, ...previous.filter((_, index) => index !== sameIndex)].slice(0, MAX_DISTILL_HISTORY)
  const store = storageOf(storage)
  if (!store) return stored
  try { store.setItem(DISTILL_STORAGE, JSON.stringify({history})) } catch { /* 配额满时忽略 */ }
  return stored
}

/** 读取最近一次蒸馏；没有或结构损坏时返回 null，不抛错。 */
export function loadDistillResult(storage?: StorageLike): StoredDistill | null {
  return loadDistillHistory(storage)[0] ?? null
}

export function clearDistillResult(storage?: StorageLike) {
  const store = storageOf(storage)
  if (!store) return
  try { store.removeItem?.(DISTILL_STORAGE) } catch { /* ignore */ }
}

const clampDistillLimit = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(50, Math.max(5, Math.round(value))) : 30

/** 读取某个平台上次蒸馏输入；没有或格式损坏时返回 null，不抛错。 */
function loadInputOf(key: string, storage?: StorageLike): DistillInput | null {
  const store = storageOf(storage)
  if (!store) return null
  try {
    const raw = store.getItem(key)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    const row = parsed as Record<string, unknown>
    const channels = typeof row.channels === 'string' ? row.channels.trim() : ''
    if (!channels) return null
    return {channels, limit: clampDistillLimit(row.limit)}
  } catch {
    return null
  }
}

/** 记住某个平台上次蒸馏输入；频道为空时不覆盖已有记录。 */
function saveInputOf(key: string, input: DistillInput, storage?: StorageLike) {
  const store = storageOf(storage)
  if (!store) return
  const channels = typeof input.channels === 'string' ? input.channels.trim() : ''
  if (!channels) return
  try {
    store.setItem(key, JSON.stringify({channels, limit: clampDistillLimit(input.limit)}))
  } catch { /* 存不下只影响下次自动带出 */ }
}

/** 读取上次 YouTube 蒸馏输入；没有或格式损坏时返回 null，不抛错。 */
export function loadDistillInput(storage?: StorageLike): DistillInput | null {
  return loadInputOf(DISTILL_INPUT_STORAGE, storage)
}

/** 记住上次 YouTube 蒸馏输入；频道为空时不覆盖已有记录。 */
export function saveDistillInput(input: DistillInput, storage?: StorageLike) {
  saveInputOf(DISTILL_INPUT_STORAGE, input, storage)
}

/** 读取上次 B 站 UP 主蒸馏输入。 */
export function loadBilibiliDistillInput(storage?: StorageLike): DistillInput | null {
  return loadInputOf(BILIBILI_DISTILL_INPUT_STORAGE, storage)
}

/** 记住上次 B 站 UP 主蒸馏输入。 */
export function saveBilibiliDistillInput(input: DistillInput, storage?: StorageLike) {
  saveInputOf(BILIBILI_DISTILL_INPUT_STORAGE, input, storage)
}
