/**
 * 客户运营本机存储（localStorage）：数据不出本机，读盘失败就回落到初始状态，不覆盖坏数据。
 * 纯解析入口不访问浏览器，方便 node:test 用内存存储验证。
 */
import { z } from 'zod'
import {
  CRM_STATE_VERSION,
  createInitialState,
  type CrmCustomer,
  type CrmFollowTask,
  type CrmInteraction,
  type CrmProfile,
  type CrmReplyTemplate,
  type CrmState,
  type CrmTagRule,
} from './model.ts'

export const CRM_STORAGE_KEY = 'ruok.crm.v1'

export interface CrmStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export type ParseCrmResult = { ok: true; state: CrmState } | { ok: false; error: string }
export type LoadCrmResult = { ok: boolean; state: CrmState; error?: string }

const time = z.number().refine(value => Number.isFinite(value), '时间戳必须是有限数字')
const platformSchema = z.enum(['douyin', 'xiaohongshu', 'bilibili', 'shipinhao', 'wechat', 'other'])
const stageSchema = z.enum(['new', 'following', 'intent', 'converted', 'lost'])
const sourceTypeSchema = z.enum(['comment', 'dm', 'lead', 'manual'])

const InteractionSchema = z.object({
  id: z.string().min(1),
  type: z.enum(['comment', 'dm', 'lead', 'note', 'reply', 'stage', 'task']),
  content: z.string(),
  at: time,
  workTitle: z.string().optional(),
  workUrl: z.string().optional(),
}).strict() satisfies z.ZodType<CrmInteraction>

const ProfileSchema = z.object({
  summary: z.string(),
  needs: z.array(z.string()),
  concerns: z.array(z.string()),
  intent: z.enum(['high', 'medium', 'low', 'unknown']),
  suggestedAngle: z.string(),
  analyzedAt: time,
  source: z.enum(['rules', 'ai']),
}).strict() satisfies z.ZodType<CrmProfile>

const CustomerSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  platform: platformSchema,
  handle: z.string(),
  contact: z.string(),
  sourceType: sourceTypeSchema,
  sourceWork: z.string(),
  sourceWorkUrl: z.string(),
  stage: stageSchema,
  group: z.string(),
  tags: z.array(z.string()),
  note: z.string(),
  profile: ProfileSchema.nullable(),
  interactions: z.array(InteractionSchema),
  createdAt: time,
  updatedAt: time,
  lastInteractionAt: time,
  nextFollowAt: time.nullable(),
}).strict() satisfies z.ZodType<CrmCustomer>

const TemplateSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  scene: z.string(),
  content: z.string(),
  createdAt: time,
  updatedAt: time,
}).strict() satisfies z.ZodType<CrmReplyTemplate>

const TaskSchema = z.object({
  id: z.string().min(1),
  customerId: z.string().min(1),
  title: z.string(),
  dueAt: time.nullable(),
  done: z.boolean(),
  createdAt: time,
  completedAt: time.nullable(),
}).strict() satisfies z.ZodType<CrmFollowTask>

const TagRuleSchema = z.object({
  id: z.string().min(1),
  tag: z.string().min(1),
  keywords: z.array(z.string()),
}).strict() satisfies z.ZodType<CrmTagRule>

const CrmStateSchema = z.object({
  version: z.literal(CRM_STATE_VERSION),
  customers: z.array(CustomerSchema),
  templates: z.array(TemplateSchema),
  tasks: z.array(TaskSchema),
  tagRules: z.array(TagRuleSchema),
  updatedAt: time,
}).strict() satisfies z.ZodType<CrmState>

export function parseCrmState(raw: string): ParseCrmResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, error: '客户运营存储不是有效 JSON' }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: '客户运营存储必须是对象' }
  }
  const version = (parsed as { version?: unknown }).version
  if (version !== CRM_STATE_VERSION) {
    return {
      ok: false,
      error: version === undefined
        ? `客户运营存储缺少 version: ${CRM_STATE_VERSION}`
        : `不支持的客户运营存储版本：${String(version)}`,
    }
  }
  const checked = CrmStateSchema.safeParse(parsed)
  return checked.success ? { ok: true, state: checked.data } : { ok: false, error: '客户运营存储字段校验失败' }
}

function storageOf(storage?: CrmStorage): CrmStorage | null {
  if (storage) return storage
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/** 读本地档案；没有存档时返回带默认话术和标签规则的初始状态。 */
export function loadCrmState(storage?: CrmStorage, now = Date.now()): LoadCrmResult {
  const store = storageOf(storage)
  if (!store) return { ok: false, error: '无法访问本机存储，本次只在内存中保留数据', state: createInitialState(now) }
  let raw: string | null
  try {
    raw = store.getItem(CRM_STORAGE_KEY)
  } catch {
    return { ok: false, error: '无法读取客户运营存储，本次只在内存中保留数据', state: createInitialState(now) }
  }
  if (!raw) return { ok: true, state: createInitialState(now) }
  const parsed = parseCrmState(raw)
  if (!parsed.ok) {
    return { ok: false, error: `${parsed.error}，已回落到空白客户池（原数据未被覆盖）`, state: createInitialState(now) }
  }
  return { ok: true, state: parsed.state }
}

export function saveCrmState(state: CrmState, storage?: CrmStorage): boolean {
  const store = storageOf(storage)
  if (!store) return false
  const checked = CrmStateSchema.safeParse(state)
  if (!checked.success) return false
  try {
    store.setItem(CRM_STORAGE_KEY, JSON.stringify(checked.data))
    return true
  } catch {
    return false
  }
}
