/** 客户运营页面共用的小格式化函数与回调类型。 */
import type { CrmState } from './model.ts'

export type CrmMutate = (updater: (current: CrmState) => CrmState) => void
export type CrmFlash = (message: string) => void

const pad = (value: number) => String(value).padStart(2, '0')

export const fmtTime = (value: number | null | undefined): string => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  return new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export const fmtDay = (value: number | null | undefined): string => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '未设日期'
  const date = new Date(value)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export const fmtPercent = (value: number): string => `${(Math.max(0, value) * 100).toFixed(1)}%`

/** 日期输入框用 YYYY-MM-DD（本地时区）。 */
export const toDateInput = (value: number | null): string => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return ''
  const date = new Date(value)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** 截止日期按本地当天 23:59:59 存，避免上午就显示逾期。 */
export const fromDateInput = (value: string): number | null => {
  if (!value.trim()) return null
  const time = new Date(`${value}T23:59:59`).getTime()
  return Number.isFinite(time) ? time : null
}

export const isOverdue = (dueAt: number | null, now = Date.now()): boolean => {
  if (dueAt === null) return false
  return dueAt < now
}
