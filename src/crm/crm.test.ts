import test from 'node:test'
import assert from 'node:assert/strict'
import {
  addInteraction,
  createCustomer,
  createInitialState,
  newCrmId,
  normalizeCrmPlatform,
  parseTagList,
  splitKeywords,
  type CrmCustomer,
  type CrmState,
} from './model.ts'
import { importLeadsFromText, parseLeadImport, parseWhen } from './import.ts'
import { applyAutoTags, applyTagRulesToAll, buildRuleProfile, matchTags, suggestLocalReplies } from './profile.ts'
import { collectGroups, collectTags, computeOverview, filterCustomers, platformBreakdown, stageDistribution, workAttribution } from './insights.ts'
import { CRM_STORAGE_KEY, loadCrmState, parseCrmState, saveCrmState } from './storage.ts'
import { analyzeCustomerWithAi, fetchCrmModelStatus, suggestReplyWithAi, toCrmAiCustomer } from './crm-client.ts'
import type { FetchLike } from '../analytics/metrics-client.ts'

const NOW = Date.parse('2026-12-20T12:00:00+08:00')

const CSV = [
  '昵称,平台,来源类型,来源作品,互动内容,联系方式,标签,时间',
  '小鹿爱剪辑,小红书,评论,3 步做出高级感片头,"教程能出详细版吗？",,,2026-12-19 10:30',
  '阿哲,抖音,私信,AI 口播怎么不假,这套多少钱？,wx_azhe,,',
  '小鹿爱剪辑,小红书,评论,3 步做出高级感片头,"跟着做了一遍，还是卡在转场",,,',
].join('\n')

test('导入解析：中文/英文表头、引号逗号、平台归一与时间解析', () => {
  const parsed = parseLeadImport(CSV)
  assert.equal(parsed.format, 'csv')
  assert.equal(parsed.leads.length, 3)
  assert.deepEqual(parsed.warnings, [])
  const [first, second, third] = parsed.leads
  assert.equal(first.name, '小鹿爱剪辑')
  assert.equal(first.platform, 'xiaohongshu')
  assert.equal(first.sourceType, 'comment')
  assert.equal(first.sourceWork, '3 步做出高级感片头')
  assert.equal(first.text, '教程能出详细版吗？')
  assert.equal(first.at, Date.parse('2026-12-19 10:30'))
  assert.equal(second.platform, 'douyin')
  assert.equal(second.contact, 'wx_azhe')
  assert.equal(second.sourceType, 'dm')
  assert.equal(third.name, '小鹿爱剪辑')

  assert.equal(normalizeCrmPlatform('B站'), 'bilibili')
  assert.equal(normalizeCrmPlatform('视频号'), 'shipinhao')
  assert.equal(normalizeCrmPlatform('Bilibili'), 'bilibili')
  assert.equal(normalizeCrmPlatform('快手'), 'other')
  assert.equal(parseWhen('1734567890'), 1734567890000)
  assert.equal(parseWhen('2026/12/19 10:30'), Date.parse('2026-12-19 10:30'))
  assert.equal(parseWhen('2026-12-19'), Date.parse('2026-12-19T00:00:00'))
  assert.equal(parseWhen('不是时间'), null)
  assert.deepEqual(parseTagList('#价格咨询，价格咨询、 求教程 '), ['价格咨询', '求教程'])
  assert.deepEqual(splitKeywords('多少钱, 价格；多少钱\n收费'), ['多少钱', '价格', '收费'])
})

test('导入合并：同平台同昵称合并互动、自动打标签，重复导入幂等不重复建档', () => {
  const state = createInitialState(NOW)
  const first = importLeadsFromText(state, CSV, { now: NOW })
  assert.equal(first.report.format, 'csv')
  assert.equal(first.report.added, 2)
  assert.equal(first.report.merged, 1)
  assert.equal(first.report.skipped, 0)
  assert.equal(first.report.autoTagged, 2)
  assert.equal(first.state.customers.length, 2)

  const xiaolu = first.state.customers.find(item => item.name === '小鹿爱剪辑')!
  assert.deepEqual(xiaolu.tags, ['求教程'])
  assert.equal(xiaolu.interactions.length, 2)
  assert.equal(xiaolu.interactions[0].workTitle, '3 步做出高级感片头')
  assert.equal(xiaolu.interactions[1].content, '跟着做了一遍，还是卡在转场')
  assert.equal(xiaolu.lastInteractionAt, NOW)

  const azhe = first.state.customers.find(item => item.name === '阿哲')!
  assert.deepEqual(azhe.tags, ['价格咨询'])
  assert.equal(azhe.contact, 'wx_azhe')
  assert.equal(azhe.sourceWork, 'AI 口播怎么不假')

  const again = importLeadsFromText(first.state, CSV, { now: NOW + 60_000 })
  assert.equal(again.report.added, 0)
  assert.equal(again.report.merged, 0)
  assert.equal(again.report.skipped, 3)
  assert.equal(again.report.autoTagged, 0)
  assert.equal(again.state.customers.length, 2)
  assert.equal(again.state.customers.find(item => item.name === '小鹿爱剪辑')!.interactions.length, 2)
})

test('导入解析：Markdown 表格、JSON 数组、逐行文本与异常行提示', () => {
  const markdown = parseLeadImport([
    '| 昵称 | 平台 | 互动内容 |',
    '| --- | --- | --- |',
    '| 阿星 | B站 | 求个教程 |',
  ].join('\n'), { defaultSourceType: 'comment' })
  assert.equal(markdown.format, 'markdown')
  assert.equal(markdown.leads.length, 1)
  assert.equal(markdown.leads[0].platform, 'bilibili')
  assert.equal(markdown.leads[0].text, '求个教程')

  const json = parseLeadImport(JSON.stringify([
    { 昵称: 'Mia', 平台: '视频号', 内容: '已收藏，太有用了！', 来源作品: '笔记A', 标签: ['老客户'], 时间: '2026-12-18' },
  ]))
  assert.equal(json.format, 'json')
  assert.equal(json.leads.length, 1)
  assert.equal(json.leads[0].platform, 'shipinhao')
  assert.deepEqual(json.leads[0].tags, ['老客户'])

  const imported = importLeadsFromText(createInitialState(NOW), JSON.stringify([
    { 昵称: 'Mia', 平台: '视频号', 内容: '已收藏，太有用了！', 来源作品: '笔记A', 标签: ['老客户'], 时间: '2026-12-18' },
  ]), { now: NOW })
  assert.equal(imported.report.autoTagged, 1)
  assert.deepEqual(imported.state.customers[0].tags, ['老客户', '好评'])

  const text = parseLeadImport('第一行：多少钱？\n第二行：怎么买', { defaultPlatform: 'douyin', defaultSourceType: 'comment' })
  assert.equal(text.format, 'text')
  assert.equal(text.leads.length, 2)
  assert.equal(text.leads[0].name, '')
  assert.equal(text.leads[0].platform, 'douyin')
  const textImported = importLeadsFromText(createInitialState(NOW), '第一行：多少钱？\n第二行：怎么买', { defaultPlatform: 'douyin', defaultSourceType: 'comment', now: NOW })
  assert.equal(textImported.report.added, 2)
  assert.deepEqual(textImported.state.customers.map(item => item.name).sort(), ['第一行：多少钱？', '第二行：怎么买'].sort())
  const tags = textImported.state.customers.flatMap(item => item.tags).sort()
  assert.deepEqual(tags, ['价格咨询', '购买意向'].sort())
  const textAgain = importLeadsFromText(textImported.state, '第一行：多少钱？\n第二行：怎么买', { defaultPlatform: 'douyin', defaultSourceType: 'comment', now: NOW + 1000 })
  assert.equal(textAgain.report.skipped, 2)
  assert.equal(textAgain.state.customers.length, 2)

  const warnings = parseLeadImport([
    '昵称,平台,互动内容,时间',
    ',抖音,,',
    '小北,抖音,你好,不是时间',
  ].join('\n'))
  assert.equal(warnings.leads.length, 1)
  assert.equal(warnings.warnings.length, 2)
  assert.match(warnings.warnings[0], /第 2 行没有昵称、内容或联系方式/)
  assert.match(warnings.warnings[1], /第 3 行时间「不是时间」无法识别/)
  assert.equal(parseLeadImport('   ').format, 'empty')
})

test('自动标签与规则画像：命中关键词补标签，重复执行不重复添加', () => {
  const state = createInitialState(NOW)
  const raw = createCustomer({ name: '阿哲', platform: 'douyin', sourceType: 'dm', sourceWork: 'AI 口播怎么不假', text: '这套多少钱？加个微信聊' }, NOW)
  const tagged = applyAutoTags(raw, state.tagRules, NOW + 1)
  assert.deepEqual(tagged.tags, ['价格咨询', '索要联系方式'])
  assert.equal(applyAutoTags(tagged, state.tagRules, NOW + 2), tagged)
  assert.deepEqual(matchTags('求个教程，谢谢', state.tagRules), ['求教程', '好评'])

  const profile = buildRuleProfile(tagged, NOW + 5)
  assert.equal(profile.source, 'rules')
  assert.equal(profile.intent, 'high')
  assert.ok(profile.needs.includes('想了解价格与收费'))
  assert.ok(profile.concerns.length >= 2)
  assert.match(profile.summary, /来自抖音的私信/)
  assert.match(profile.summary, /AI 口播怎么不假/)
  assert.match(profile.suggestedAngle, /价格区间/)

  const empty = buildRuleProfile(createCustomer({ name: '空白客户', platform: 'xiaohongshu' }, NOW), NOW)
  assert.equal(empty.intent, 'unknown')
  assert.deepEqual(empty.needs, [])
  assert.match(empty.summary, /还没有互动记录/)

  const withoutTags: CrmState = { ...state, customers: [createCustomer({ name: '晚到客户', text: '什么时候报名？' }, NOW)] }
  const applied = applyTagRulesToAll(withoutTags, state.tagRules, NOW + 10)
  assert.equal(applied.tagged, 1)
  assert.deepEqual(applied.state.customers[0].tags, ['购买意向'])
  const repeated = applyTagRulesToAll(applied.state, state.tagRules, NOW + 11)
  assert.equal(repeated.tagged, 0)
  assert.equal(repeated.state, applied.state)
})

test('本机回复建议：按标签匹配话术并替换称呼与来源作品占位符', () => {
  const templates = [
    { id: 't1', name: '通用招呼', scene: '通用', content: '{name} 你好，看到你在《{work}》下留言了' },
    { id: 't2', name: '价格咨询', scene: '价格咨询', content: '方便说下使用场景吗？' },
    { id: 't3', name: '购买意向', scene: '购买意向', content: '我先帮你确认用途' },
    { id: 't4', name: '录播', scene: '录播', content: '不相关' },
  ]
  const customer = createCustomer({ name: '阿哲', platform: 'douyin', sourceType: 'dm', sourceWork: '片头教程', text: '这套多少钱？' }, NOW)
  const withTags = applyAutoTags(customer, createInitialState(NOW).tagRules, NOW)
  const suggestions = suggestLocalReplies(withTags, templates)
  assert.equal(suggestions.length, 3)
  assert.equal(suggestions[0].templateId, 't2')
  const generic = suggestions.find(item => item.templateId === 't1')
  assert.ok(generic)
  assert.equal(generic!.content, '阿哲 你好，看到你在《片头教程》下留言了')
})

test('筛选、阶段分布、平台来源、作品归因与概览任务统计', () => {
  const state = createInitialState(NOW)
  const c1 = { ...createCustomer({ name: '小鹿', platform: 'xiaohongshu', sourceWork: '作品A', tags: ['价格咨询'], group: '待跟进', text: '多少钱' }, NOW), stage: 'new' as const }
  const c2 = { ...createCustomer({ name: '阿哲', platform: 'douyin', sourceWork: '作品A', sourceWorkUrl: 'https://example.com/a', tags: ['求教程'], text: '求教程' }, NOW), stage: 'intent' as const }
  const c3 = { ...createCustomer({ name: 'Mia', platform: 'xiaohongshu', sourceWork: '作品B', tags: ['购买意向'], text: '想买' }, NOW), stage: 'converted' as const }
  const c4 = { ...createCustomer({ name: '路人', platform: 'douyin', tags: [], text: '看看' }, NOW), stage: 'lost' as const }
  const customers: CrmCustomer[] = [c1, c2, c3, c4]
  const tasks = [
    { id: newCrmId('task', NOW), customerId: c1.id, title: '今天回访', dueAt: Date.parse('2026-12-20T23:00:00+08:00'), done: false, createdAt: NOW, completedAt: null },
    { id: newCrmId('task', NOW), customerId: c2.id, title: '明天报价', dueAt: Date.parse('2026-12-21T10:00:00+08:00'), done: false, createdAt: NOW, completedAt: null },
    { id: newCrmId('task', NOW), customerId: c3.id, title: '已完成任务', dueAt: Date.parse('2026-12-20T09:00:00+08:00'), done: true, createdAt: NOW, completedAt: NOW },
  ]
  const fullState: CrmState = { ...state, customers, tasks }

  assert.deepEqual(filterCustomers(customers, { search: '作品A' }).map(item => item.name), ['小鹿', '阿哲'])
  assert.equal(filterCustomers(customers, { platform: 'douyin' }).length, 2)
  assert.deepEqual(filterCustomers(customers, { tag: '价格咨询' }).map(item => item.name), ['小鹿'])
  assert.deepEqual(filterCustomers(customers, { stage: 'intent' }).map(item => item.name), ['阿哲'])
  assert.deepEqual(filterCustomers(customers, { group: '待跟进' }).map(item => item.name), ['小鹿'])
  assert.deepEqual(collectGroups(customers), ['待跟进'])
  assert.equal(collectTags(customers).length, 3)
  assert.ok(collectTags(customers).includes('购买意向'))

  const stages = stageDistribution(customers)
  assert.deepEqual(stages.map(item => [item.id, item.count, item.rate]), [
    ['new', 1, 0.25],
    ['following', 0, 0],
    ['intent', 1, 0.25],
    ['converted', 1, 0.25],
    ['lost', 1, 0.25],
  ])

  const platforms = platformBreakdown(customers)
  assert.equal(platforms[0].id, 'xiaohongshu')
  assert.equal(platforms[0].total, 2)
  assert.equal(platforms[0].converted, 1)
  assert.equal(platforms[0].rate, 0.5)
  const douyin = platforms.find(item => item.id === 'douyin')!
  assert.equal(douyin.total, 2)
  assert.equal(douyin.intent, 1)
  assert.equal(douyin.converted, 0)

  const works = workAttribution(customers)
  assert.equal(works[0].work, '作品A')
  assert.equal(works[0].total, 2)
  assert.equal(works[0].url, 'https://example.com/a')
  assert.equal(works[1].work, '作品B')
  assert.equal(works[1].converted, 1)
  assert.equal(works[2].work, '未标注来源作品')

  const overview = computeOverview(customers, tasks, NOW)
  assert.equal(overview.total, 4)
  assert.equal(overview.converted, 1)
  assert.equal(overview.conversionRate, 0.25)
  assert.equal(overview.highIntent, 1)
  assert.equal(overview.openTasks, 2)
  assert.equal(overview.dueSoonTasks, 1)
  assert.equal(overview.totalInteractions, 4)
  assert.equal(overview.stageCounts.lost, 1)
})

test('本地存储：保存后可按原样读回；坏 JSON、缺版本或不支持版本回落初始状态且不覆盖原数据', () => {
  const memory = new Map<string, string>()
  const storage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => { memory.set(key, value) },
  }
  const state = createInitialState(NOW)
  const customer = applyAutoTags(addInteraction(createCustomer({ name: '小鹿', platform: 'xiaohongshu', sourceWork: '片头教程', text: '教程能出详细版吗？' }, NOW), { type: 'note', content: '已加微信，待跟进' }, NOW + 5), state.tagRules, NOW + 5)
  state.customers.push({ ...customer, profile: buildRuleProfile(customer, NOW + 6) })
  state.tasks.push({ id: newCrmId('task', NOW), customerId: customer.id, title: '明天发教程', dueAt: null, done: false, createdAt: NOW, completedAt: null })
  assert.equal(saveCrmState(state, storage), true)
  assert.ok(memory.get(CRM_STORAGE_KEY))

  const loaded = loadCrmState(storage, NOW)
  assert.equal(loaded.ok, true)
  assert.deepEqual(loaded.state, state)

  memory.set(CRM_STORAGE_KEY, '{broken')
  const bad = loadCrmState(storage, NOW)
  assert.equal(bad.ok, false)
  assert.match(bad.error ?? '', /不是有效 JSON/)
  assert.equal(bad.state.customers.length, 0)
  assert.equal(bad.state.templates.length, 7)
  assert.equal(memory.get(CRM_STORAGE_KEY), '{broken', '读取失败不应覆盖原存储')

  const parseBadVersion = parseCrmState(JSON.stringify({ ...state, version: 9 }))
  assert.equal(parseBadVersion.ok, false)
  assert.match(parseBadVersion.error, /不支持的客户运营存储版本/)
  const parseMissingVersion = parseCrmState(JSON.stringify({ customers: [] }))
  assert.equal(parseMissingVersion.ok, false)
  assert.match(parseMissingVersion.error, /缺少 version/)
  assert.equal(saveCrmState({ ...state, version: 9 as unknown as 1 }, storage), false)
})

test('AI 客户端：状态读取失败不抛错；画像与回复建议请求本机接口并在失败时抛中文错误', async () => {
  const offline: FetchLike = async () => { throw Error('连接失败') }
  const offlineStatus = await fetchCrmModelStatus(offline)
  assert.equal(offlineStatus.available, false)
  assert.match(String(offlineStatus.reason), /读不到模型连接状态/)

  const ready: FetchLike = async () => ({
    ok: true,
    json: async () => ({ ok: true, result: { available: true, connectionId: 'kimi', name: 'Kimi', model: 'kimi-k2', candidates: [] } }),
  })
  assert.equal((await fetchCrmModelStatus(ready)).connectionId, 'kimi')

  const customer = createCustomer({ name: '阿哲', platform: 'douyin', sourceType: 'dm', sourceWork: 'AI 口播', contact: 'wx_secret', text: '多少钱？' }, NOW)
  const payload = toCrmAiCustomer(customer)
  assert.equal(payload.name, '阿哲')
  assert.equal((payload as unknown as Record<string, unknown>).contact, undefined, '联系方式不应发给模型接口')
  assert.equal(payload.interactions?.[0].content, '多少钱？')

  const sent: { url: string; body: Record<string, unknown> }[] = []
  const ok: FetchLike = async (url, init) => {
    sent.push({ url, body: JSON.parse(String(init?.body)) })
    if (url === '/api/crm/analyze') {
      return {
        ok: true,
        json: async () => ({
          ok: true,
          result: {
            profile: { summary: '关注价格', needs: ['了解价格'], concerns: [], intent: 'high', suggestedAngle: '给区间', analyzedAt: NOW, source: 'ai' },
            connection: { id: 'kimi', name: 'Kimi', model: 'kimi-k2' },
          },
        }),
      }
    }
    return { ok: true, json: async () => ({ ok: true, result: { reply: '你好，方便说下用途吗？', connection: { id: 'kimi', name: 'Kimi' } } }) }
  }
  const analyzed = await analyzeCustomerWithAi({ customer: payload, connectionId: 'kimi' }, ok)
  assert.equal(analyzed.profile.intent, 'high')
  assert.equal(sent[0].url, '/api/crm/analyze')
  assert.equal(sent[0].body.connectionId, 'kimi')
  assert.equal((sent[0].body.customer as Record<string, unknown>).name, '阿哲')

  const replied = await suggestReplyWithAi({ customer: payload, profile: analyzed.profile, goal: '回应价格', templates: [{ name: '价格咨询', scene: '价格咨询', content: '...' }], connectionId: 'kimi' }, ok)
  assert.equal(replied.reply, '你好，方便说下用途吗？')
  assert.equal(sent[1].url, '/api/crm/reply')
  assert.equal(sent[1].body.goal, '回应价格')
  assert.equal((sent[1].body.templates as unknown[]).length, 1)

  const failed: FetchLike = async () => ({ ok: false, json: async () => ({ ok: false, error: '还没有接通可用的模型 API' }) })
  await assert.rejects(() => analyzeCustomerWithAi({ customer: payload }, failed), /还没有接通可用的模型 API/)
  await assert.rejects(() => suggestReplyWithAi({ customer: payload }, failed), /还没有接通可用的模型 API/)
  const emptyReply: FetchLike = async () => ({ ok: true, json: async () => ({ ok: true, result: { reply: '  ' } }) })
  await assert.rejects(() => suggestReplyWithAi({ customer: payload }, emptyReply), /模型没有返回可用的回复建议/)
})
