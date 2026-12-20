/**
 * 线索导入：支持 CSV / TSV / Markdown 表格 / JSON 数组 / 逐行纯文本。
 * 解析和合并都在本机完成；同一平台、同一账号/联系方式/昵称/评论内容再次导入时会合并到原客户，不重复建档。
 */
import {
  createCustomer,
  interactionTypeOf,
  newCrmId,
  normalizeCrmPlatform,
  normalizeCrmSourceType,
  normalizeCrmStage,
  parseTagList,
  sourceTypeName,
  uniqueTags,
  type CrmCustomer,
  type CrmPlatform,
  type CrmSourceType,
  type CrmStage,
  type CrmState,
  type CrmTagRule,
} from './model.ts'
import { matchTags } from './profile.ts'

export type LeadField =
  | 'name'
  | 'platform'
  | 'handle'
  | 'contact'
  | 'sourceType'
  | 'sourceWork'
  | 'sourceWorkUrl'
  | 'text'
  | 'tags'
  | 'note'
  | 'stage'
  | 'group'
  | 'at'

export type ParsedLead = {
  name: string
  platform: CrmPlatform
  handle: string
  contact: string
  sourceType: CrmSourceType
  sourceWork: string
  sourceWorkUrl: string
  text: string
  tags: string[]
  note: string
  stage: CrmStage | null
  group: string
  at: number | null
}

export type ImportFormat = 'json' | 'csv' | 'tsv' | 'markdown' | 'text' | 'empty'

export type ParseOptions = {
  defaultPlatform?: CrmPlatform
  defaultSourceType?: CrmSourceType
  defaultWork?: string
  now?: number
}

export type ParseResult = {
  leads: ParsedLead[]
  warnings: string[]
  format: ImportFormat
}

export type ImportSummary = {
  added: number
  merged: number
  skipped: number
  /** 按规则自动补上的标签数量（不含用户自己填的标签）。 */
  autoTagged: number
  warnings: string[]
  createdIds: string[]
  mergedIds: string[]
}

export type ImportReport = ImportSummary & { format: ImportFormat }

export type ImportOptions = ParseOptions & { rules?: readonly CrmTagRule[] }

const normalizeHeader = (value: string) => value.trim().toLowerCase().replace(/[\s_\-（）()【】[\]]/g, '')

const FIELD_ALIASES: Readonly<Record<LeadField, readonly string[]>> = {
  name: ['name', '昵称', '姓名', '客户', '客户名', '客户昵称', '客户姓名', '用户名', '用户', 'nickname', 'user', 'username'],
  platform: ['platform', '平台', '来源平台', '渠道', '渠道平台'],
  handle: ['handle', '用户id', 'uid', '账号', '账号id', 'platformuserid', '主页id', '抖音号', '小红书号', 'b站uid', '平台id'],
  contact: ['contact', '联系方式', '微信', '微信号', '手机', '手机号', '电话', 'wechat', 'wx', 'phone', 'mobile'],
  sourceType: ['type', '类型', '来源类型', '线索类型', 'sourcetype'],
  sourceWork: ['work', '作品', '来源作品', '视频', '笔记', 'sourcework', 'video', 'worktitle', '来源视频', '来源笔记'],
  sourceWorkUrl: ['workurl', '作品链接', '来源链接', '视频链接', '链接', 'url', 'link', 'sourceworkurl'],
  text: ['text', '内容', '互动内容', '互动记录', '评论', '私信', '留言', '需求', 'message', 'comment', 'content', '需求描述', '咨询内容', '正文', '评论内容', '私信内容'],
  tags: ['tags', 'tag', '标签', '标记'],
  note: ['note', '备注', 'remark', '说明'],
  stage: ['stage', '阶段', '跟进阶段'],
  group: ['group', '分组', '归类'],
  at: ['at', '时间', '日期', 'time', 'date', 'createdat', '留言时间', '评论时间', '创建时间', '私信时间'],
}

const ALIAS_TO_FIELD = new Map<string, LeadField>()
for (const [field, aliases] of Object.entries(FIELD_ALIASES) as [LeadField, readonly string[]][]) {
  for (const alias of aliases) {
    const key = normalizeHeader(alias)
    if (!ALIAS_TO_FIELD.has(key)) ALIAS_TO_FIELD.set(key, field)
  }
}

const cleanText = (value: string | undefined, max: number) => (value ?? '').trim().slice(0, max)

export function parseWhen(value: string | undefined | null): number | null {
  const raw = String(value ?? '').trim()
  if (!raw) return null
  if (/^\d{12,13}$/.test(raw)) {
    const time = Number(raw)
    return Number.isFinite(time) ? time : null
  }
  if (/^\d{10}$/.test(raw)) {
    const time = Number(raw)
    return Number.isFinite(time) ? time * 1000 : null
  }
  let normalized = raw
  if (/^\d{4}[./年]/.test(raw)) {
    normalized = raw.replace(/[./年]/g, '-').replace(/月/g, '-').replace(/日/g, '')
  }
  const dateOnly = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(normalized)
  if (dateOnly) {
    const time = new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3])).getTime()
    return Number.isFinite(time) ? time : null
  }
  const time = Date.parse(normalized)
  return Number.isFinite(time) ? time : null
}

function hashText(text: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(36)
}

function textKey(platform: CrmPlatform, content: string): string {
  return `${platform}:text:${hashText(content.trim().toLowerCase())}`
}

/** 同一个人的判定顺序：平台账号 > 联系方式 > 昵称 > 评论/私信内容。 */
export function leadIdentityKey(lead: ParsedLead): string {
  const norm = (value: string) => value.trim().toLowerCase()
  if (lead.handle.trim()) return `${lead.platform}:id:${norm(lead.handle)}`
  if (lead.contact.trim()) return `${lead.platform}:contact:${norm(lead.contact)}`
  if (lead.name.trim()) return `${lead.platform}:name:${norm(lead.name)}`
  return textKey(lead.platform, lead.text)
}

function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index]
    if (quoted) {
      if (ch === '"') {
        if (text[index + 1] === '"') {
          field += '"'
          index += 1
        } else quoted = false
      } else field += ch
    } else if (ch === '"' && field === '') {
      quoted = true
    } else if (ch === delimiter) {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[index + 1] === '\n') index += 1
      row.push(field)
      field = ''
      if (row.some(cell => cell.trim() !== '')) rows.push(row)
      row = []
    } else field += ch
  }
  row.push(field)
  if (row.some(cell => cell.trim() !== '')) rows.push(row)
  return rows
}

function detectDelimiter(line: string): ',' | '\t' | null {
  let comma = 0
  let tab = 0
  let quoted = false
  for (let index = 0; index < line.length; index += 1) {
    const ch = line[index]
    if (ch === '"') quoted = !quoted
    else if (!quoted && ch === ',') comma += 1
    else if (!quoted && ch === '\t') tab += 1
  }
  if (tab > 0 && tab >= comma) return '\t'
  if (comma > 0) return ','
  return null
}

type HeaderMap = { fields: (LeadField | null)[]; recognized: number }

function mapHeader(header: readonly string[]): HeaderMap {
  const fields: (LeadField | null)[] = []
  let recognized = 0
  for (const cell of header) {
    const field = ALIAS_TO_FIELD.get(normalizeHeader(cell)) ?? null
    if (field) recognized += 1
    fields.push(field)
  }
  return { fields, recognized }
}

function headingWarnings(warnings: string[], message: string) {
  if (warnings.length < 30) warnings.push(message)
}

function parseLeadRecord(
  record: Partial<Record<LeadField, string>>,
  rowNumber: number,
  options: ParseOptions,
  warnings: string[],
): ParsedLead | null {
  const name = cleanText(record.name, 120)
  const text = cleanText(record.text, 2000)
  const handle = cleanText(record.handle, 120)
  const contact = cleanText(record.contact, 120)
  if (!name && !text && !handle && !contact) {
    headingWarnings(warnings, `第 ${rowNumber} 行没有昵称、内容或联系方式，已跳过`)
    return null
  }
  const platform = record.platform?.trim()
    ? normalizeCrmPlatform(record.platform)
    : options.defaultPlatform ?? 'other'
  const sourceType = normalizeCrmSourceType(record.sourceType) ?? options.defaultSourceType ?? 'comment'
  const rawAt = cleanText(record.at, 60)
  let at: number | null = null
  if (rawAt) {
    at = parseWhen(rawAt)
    if (at === null) headingWarnings(warnings, `第 ${rowNumber} 行时间「${rawAt}」无法识别，已按导入时间记录`)
  }
  return {
    name,
    platform,
    handle,
    contact,
    sourceType,
    sourceWork: cleanText(record.sourceWork, 300) || (options.defaultWork ?? '').trim().slice(0, 300),
    sourceWorkUrl: cleanText(record.sourceWorkUrl, 600),
    text,
    tags: parseTagList(record.tags ?? ''),
    note: cleanText(record.note, 1000),
    stage: normalizeCrmStage(record.stage),
    group: cleanText(record.group, 40),
    at,
  }
}

function jsonRecords(value: unknown): Record<string, unknown>[] | null {
  if (Array.isArray(value)) {
    return value.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    for (const key of ['leads', 'customers', 'data', 'items']) {
      if (Array.isArray(obj[key])) {
        return (obj[key] as unknown[]).filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
      }
    }
    return [obj]
  }
  return null
}

function objectToRecord(value: Record<string, unknown>): Partial<Record<LeadField, string>> {
  const record: Partial<Record<LeadField, string>> = {}
  for (const [key, raw] of Object.entries(value)) {
    const field = ALIAS_TO_FIELD.get(normalizeHeader(key))
    if (!field || record[field] !== undefined) continue
    if (Array.isArray(raw)) record[field] = raw.filter(item => typeof item === 'string' || typeof item === 'number').join(',')
    else if (typeof raw === 'string' || typeof raw === 'number') record[field] = String(raw)
  }
  return record
}

export function parseLeadImport(text: string, options: ParseOptions = {}): ParseResult {
  const warnings: string[] = []
  if (!text || !text.trim()) return { leads: [], warnings: [], format: 'empty' }
  const trimmed = text.replace(/^\uFEFF/, '').trim()

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      const records = jsonRecords(parsed)
      if (records) {
        const leads: ParsedLead[] = []
        records.forEach((record, index) => {
          const lead = parseLeadRecord(objectToRecord(record), index + 1, options, warnings)
          if (lead) leads.push(lead)
        })
        return { leads, warnings, format: 'json' }
      }
    } catch { /* 不是 JSON 就继续按表格或逐行文本解析 */ }
  }

  const lines = trimmed.split(/\r?\n/).map(line => line.trim()).filter(Boolean)

  if (lines.some(line => line.startsWith('|'))) {
    const rows = lines
      .filter(line => line.startsWith('|'))
      .map(line => line.replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim()))
      .filter(cells => !cells.every(cell => /^:?-{2,}:?$/.test(cell)))
    if (rows.length) {
      const header = mapHeader(rows[0])
      if (header.recognized > 0) {
        const leads: ParsedLead[] = []
        rows.slice(1).forEach((row, index) => {
          const record: Partial<Record<LeadField, string>> = {}
          header.fields.forEach((field, column) => {
            if (field && row[column] !== undefined && record[field] === undefined) record[field] = row[column]
          })
          const lead = parseLeadRecord(record, index + 2, options, warnings)
          if (lead) leads.push(lead)
        })
        return { leads, warnings, format: 'markdown' }
      }
      headingWarnings(warnings, '没有识别到表头字段，已按每行一条内容导入')
    }
  }

  const firstLine = lines[0] ?? ''
  const delimiter = detectDelimiter(firstLine)
  if (delimiter) {
    const rows = parseDelimited(trimmed, delimiter)
    if (rows.length) {
      const header = mapHeader(rows[0])
      if (header.recognized > 0) {
        const leads: ParsedLead[] = []
        rows.slice(1).forEach((row, index) => {
          const record: Partial<Record<LeadField, string>> = {}
          header.fields.forEach((field, column) => {
            if (field && row[column] !== undefined && record[field] === undefined) record[field] = row[column]
          })
          const lead = parseLeadRecord(record, index + 2, options, warnings)
          if (lead) leads.push(lead)
        })
        return { leads, warnings, format: delimiter === '\t' ? 'tsv' : 'csv' }
      }
      if (rows.length >= 2) headingWarnings(warnings, '没有识别到表头字段，已按每行一条内容导入')
    }
  }

  const leads: ParsedLead[] = []
  lines.forEach((line, index) => {
    const lead = parseLeadRecord({ text: line }, index + 1, options, warnings)
    if (lead) leads.push(lead)
  })
  return { leads, warnings, format: 'text' }
}

function mergeIntoCustomer(
  customer: CrmCustomer,
  lead: ParsedLead,
  rules: readonly CrmTagRule[],
  now: number,
): { customer: CrmCustomer; changed: boolean; autoTags: number } {
  const working: CrmCustomer = { ...customer, tags: [...customer.tags], interactions: [...customer.interactions] }
  let changed = false
  let autoTags = 0

  if (!working.handle.trim() && lead.handle.trim()) {
    working.handle = lead.handle.trim().slice(0, 120)
    changed = true
  }
  if (!working.contact.trim() && lead.contact.trim()) {
    working.contact = lead.contact.trim().slice(0, 120)
    changed = true
  }
  if (!working.sourceWork.trim() && lead.sourceWork.trim()) {
    working.sourceWork = lead.sourceWork.trim().slice(0, 300)
    changed = true
  }
  if (!working.sourceWorkUrl.trim() && lead.sourceWorkUrl.trim()) {
    working.sourceWorkUrl = lead.sourceWorkUrl.trim().slice(0, 600)
    changed = true
  }
  if (!working.group.trim() && lead.group.trim()) {
    working.group = lead.group.trim().slice(0, 40)
    changed = true
  }
  if (lead.note.trim() && !working.note.includes(lead.note.trim())) {
    working.note = working.note.trim() ? `${working.note.trim()}\n${lead.note.trim()}`.slice(0, 1000) : lead.note.trim().slice(0, 1000)
    changed = true
  }
  if (lead.stage && working.stage === 'new' && lead.stage !== 'new') {
    working.stage = lead.stage
    changed = true
  }

  const matched = matchTags(`${lead.text}\n${lead.note}`, rules)
  const matchedKeys = new Set(matched.map(tag => tag.toLowerCase()))
  const candidates = uniqueTags([...lead.tags, ...matched])
  const existingKeys = new Set(working.tags.map(tag => tag.toLowerCase()))
  for (const tag of candidates) {
    const key = tag.toLowerCase()
    if (existingKeys.has(key)) continue
    existingKeys.add(key)
    working.tags.push(tag)
    changed = true
    if (matchedKeys.has(key)) autoTags += 1
  }

  const type = interactionTypeOf(lead.sourceType)
  const content = lead.text.trim()
    || `${sourceTypeName(lead.sourceType)}线索${lead.sourceWork.trim() ? ` · 来自《${lead.sourceWork.trim()}》` : ''}`
  const duplicate = working.interactions.some(item => item.type === type && item.content.trim() === content)
  if (!duplicate) {
    const at = lead.at ?? now
    const workTitle = lead.sourceWork.trim()
    working.interactions.push({
      id: newCrmId('int', now),
      type,
      content: content.slice(0, 2000),
      at,
      ...(workTitle ? { workTitle } : {}),
      ...(lead.sourceWorkUrl.trim() ? { workUrl: lead.sourceWorkUrl.trim() } : {}),
    })
    working.lastInteractionAt = Math.max(working.lastInteractionAt, at)
    changed = true
  }

  if (!changed) return { customer, changed: false, autoTags: 0 }
  working.updatedAt = now
  return { customer: working, changed: true, autoTags }
}

export function mergeParsedLeads(
  state: CrmState,
  leads: readonly ParsedLead[],
  options: { now?: number; rules?: readonly CrmTagRule[] } = {},
): { state: CrmState; report: ImportSummary } {
  const now = options.now ?? Date.now()
  const rules = options.rules ?? state.tagRules
  const report: ImportSummary = { added: 0, merged: 0, skipped: 0, autoTagged: 0, warnings: [], createdIds: [], mergedIds: [] }
  const byId = new Map<string, CrmCustomer>()
  const byKey = new Map<string, string>()
  const norm = (value: string) => value.trim().toLowerCase()

  const indexCustomer = (customer: CrmCustomer) => {
    byId.set(customer.id, customer)
    if (customer.handle.trim()) byKey.set(`${customer.platform}:id:${norm(customer.handle)}`, customer.id)
    if (customer.contact.trim()) byKey.set(`${customer.platform}:contact:${norm(customer.contact)}`, customer.id)
    if (customer.name.trim()) byKey.set(`${customer.platform}:name:${norm(customer.name)}`, customer.id)
    for (const interaction of customer.interactions) byKey.set(textKey(customer.platform, interaction.content), customer.id)
  }
  for (const customer of state.customers) indexCustomer(customer)

  for (const lead of leads) {
    const key = leadIdentityKey(lead)
    const existingId = byKey.get(key)
    if (existingId) {
      const existing = byId.get(existingId)
      if (!existing) continue
      const result = mergeIntoCustomer(existing, lead, rules, now)
      if (result.changed) {
        byId.set(existing.id, result.customer)
        for (const interaction of result.customer.interactions) byKey.set(textKey(result.customer.platform, interaction.content), result.customer.id)
        report.merged += 1
        report.mergedIds.push(existing.id)
        report.autoTagged += result.autoTags
      } else {
        report.skipped += 1
      }
      continue
    }
    const matched = matchTags(`${lead.text}\n${lead.note}`, rules)
    const tags = uniqueTags([...lead.tags, ...matched])
    const leadTagKeys = new Set(lead.tags.map(tag => tag.toLowerCase()))
    const customer = createCustomer({
      name: lead.name,
      platform: lead.platform,
      handle: lead.handle,
      contact: lead.contact,
      sourceType: lead.sourceType,
      sourceWork: lead.sourceWork,
      sourceWorkUrl: lead.sourceWorkUrl,
      stage: lead.stage ?? 'new',
      group: lead.group,
      tags,
      note: lead.note,
      text: lead.text,
      at: lead.at ?? now,
    }, now)
    indexCustomer(customer)
    byKey.set(key, customer.id)
    report.added += 1
    report.createdIds.push(customer.id)
    report.autoTagged += uniqueTags(matched).filter(tag => !leadTagKeys.has(tag.toLowerCase())).length
  }

  const changed = report.added + report.merged > 0
  return {
    state: changed ? { ...state, customers: Array.from(byId.values()), updatedAt: now } : state,
    report,
  }
}

export function importLeadsFromText(
  state: CrmState,
  text: string,
  options: ImportOptions = {},
): { state: CrmState; report: ImportReport } {
  const parsed = parseLeadImport(text, options)
  const merged = mergeParsedLeads(state, parsed.leads, { now: options.now, rules: options.rules ?? state.tagRules })
  return {
    state: merged.state,
    report: {
      ...merged.report,
      format: parsed.format,
      warnings: [...parsed.warnings, ...merged.report.warnings],
    },
  }
}
