/**
 * 外部选题证据包的本机存储：只存公开样本/评论/原话，不存 YouTube API Key。
 * 最多保留 5 份；配额不足时自动丢弃最旧的几份再试，仍存不下则静默降级为仅本次可用。
 */
import type {EvidencePack} from './topic-evidence.ts'

export const EVIDENCE_STORAGE = 'ruok.topics.evidence.v1'
export const MAX_EVIDENCE_PACKS = 5

type StorageLike = {getItem(key: string): string | null; setItem(key: string, value: string): void}

const storageOf = (storage?: StorageLike): StorageLike | null => {
  if (storage) return storage
  try { return window.localStorage } catch { return null }
}

const isPack = (value: unknown): value is EvidencePack => {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return row.version === 1
    && typeof row.id === 'string' && row.id.length > 0
    && typeof row.name === 'string'
    && (row.source === 'import' || row.source === 'youtube-comments' || row.source === 'bilibili-comments' || row.source === 'xiaohongshu-comments' || row.source === 'reddit' || row.source === 'platform')
    && typeof row.sourceLabel === 'string'
    && typeof row.createdAt === 'number' && Number.isFinite(row.createdAt)
    && typeof row.summary === 'string'
    && Array.isArray(row.videos)
    && Array.isArray(row.comments)
    && Array.isArray(row.voiceGroups)
    && Array.isArray(row.keywords)
    && Array.isArray(row.suggestedTopics)
    && Array.isArray(row.warnings)
}

export function loadEvidencePacks(storage?: StorageLike): EvidencePack[] {
  const store = storageOf(storage)
  if (!store) return []
  try {
    const raw = store.getItem(EVIDENCE_STORAGE)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as {packs?: unknown}).packs)
        ? (parsed as {packs: unknown[]}).packs
        : []
    return list.filter(isPack).sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_EVIDENCE_PACKS)
  } catch {
    return []
  }
}

export function saveEvidencePack(pack: EvidencePack, storage?: StorageLike): EvidencePack[] {
  const store = storageOf(storage)
  const next = [pack, ...loadEvidencePacks(storage).filter(item => item.id !== pack.id)].slice(0, MAX_EVIDENCE_PACKS)
  if (!store) return next
  for (let keep = next.length; keep >= 1; keep -= 1) {
    try {
      store.setItem(EVIDENCE_STORAGE, JSON.stringify({packs: next.slice(0, keep)}))
      return next.slice(0, keep)
    } catch { /* 配额不足时少留几份再试 */ }
  }
  return next
}

export function removeEvidencePack(id: string, storage?: StorageLike): EvidencePack[] {
  const next = loadEvidencePacks(storage).filter(item => item.id !== id)
  const store = storageOf(storage)
  if (store) {
    try { store.setItem(EVIDENCE_STORAGE, JSON.stringify({packs: next})) } catch { /* ignore */ }
  }
  return next
}

export function clearEvidencePacks(storage?: StorageLike) {
  const store = storageOf(storage)
  if (!store) return
  try { store.setItem(EVIDENCE_STORAGE, JSON.stringify({packs: []})) } catch { /* ignore */ }
}
