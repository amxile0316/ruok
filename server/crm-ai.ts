// Added by the RUOK fork on 2026-12-20: 客户运营接入 RUOK 已有的模型连接，生成客户画像与回复建议。
import { z } from 'zod';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { bodyJson, sendJson } from './http.ts';
import { runConnectionText, type ConnectionDependencies } from './agent-connections.ts';
import { topicModelCandidates, topicModelStatus } from './topics-ai.ts';
import { CRM_INTERACTION_NAMES, CRM_PLATFORMS, CRM_SOURCE_TYPES, CRM_STAGES, type CrmProfile } from '../src/crm/model.ts';

const clean = (value: string | null | undefined, max: number) => (value ?? '').trim().slice(0, max);

const interactionInputSchema = z.object({
  type: z.string().max(30).optional().default('comment'),
  content: z.string().max(2000),
  at: z.number().optional(),
  workTitle: z.string().max(300).optional(),
});

const customerInputSchema = z.object({
  name: z.string().max(120).optional().default(''),
  platform: z.string().max(40).optional().default(''),
  sourceType: z.string().max(40).optional(),
  sourceWork: z.string().max(300).optional(),
  stage: z.string().max(40).optional(),
  tags: z.array(z.string().max(60)).max(30).optional(),
  note: z.string().max(1000).optional(),
  interactions: z.array(interactionInputSchema).max(60).optional(),
});

const profileInputSchema = z.object({
  summary: z.string().max(400).optional().default(''),
  needs: z.array(z.string().max(80)).max(10).optional().default([]),
  concerns: z.array(z.string().max(80)).max(10).optional().default([]),
  intent: z.string().max(20).optional().default('unknown'),
  suggestedAngle: z.string().max(300).optional().default(''),
});

const analyzeInputSchema = z.object({
  customer: customerInputSchema,
  connectionId: z.string().max(60).optional(),
});

const replyInputSchema = z.object({
  customer: customerInputSchema,
  profile: profileInputSchema.nullish(),
  goal: z.string().max(300).optional(),
  templates: z.array(z.object({
    name: z.string().max(80),
    scene: z.string().max(40).optional(),
    content: z.string().max(800),
  })).max(5).optional(),
  connectionId: z.string().max(60).optional(),
});

type CustomerInput = z.infer<typeof customerInputSchema>;
type ProfileInput = z.infer<typeof profileInputSchema>;

const modelProfileSchema = z.object({
  summary: z.string().nullish(),
  needs: z.union([z.array(z.string()), z.string()]).nullish(),
  concerns: z.union([z.array(z.string()), z.string()]).nullish(),
  intent: z.string().nullish(),
  suggestedAngle: z.string().nullish(),
});

const labelOf = (items: readonly { id: string; name: string }[], id: string | undefined) => {
  if (!id) return '';
  return items.find(item => item.id === id)?.name ?? id;
};

const fmtWhen = (at?: number) => {
  if (typeof at !== 'number' || !Number.isFinite(at)) return '';
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

function hasCustomerContext(customer: CustomerInput): boolean {
  return (customer.interactions ?? []).some(item => item.content.trim().length > 0)
    || Boolean(customer.note?.trim())
    || (customer.tags?.length ?? 0) > 0;
}

function customerLines(customer: CustomerInput): string[] {
  const lines: string[] = [];
  lines.push(`客户昵称：${customer.name?.trim() || '未填写'}`);
  const platform = labelOf(CRM_PLATFORMS, customer.platform) || '未标注';
  const sourceType = customer.sourceType ? labelOf(CRM_SOURCE_TYPES, customer.sourceType) : '';
  const stage = customer.stage ? labelOf(CRM_STAGES, customer.stage) : '';
  lines.push(`平台：${platform}${sourceType ? `；来源：${sourceType}` : ''}${stage ? `；当前阶段：${stage}` : ''}`);
  if (customer.sourceWork?.trim()) lines.push(`来源作品：《${customer.sourceWork.trim()}》`);
  if (customer.tags?.length) lines.push(`已有标签：${customer.tags.join('、')}`);
  if (customer.note?.trim()) lines.push(`人工备注：${customer.note.trim().replace(/\s+/g, ' ')}`);
  const interactions = (customer.interactions ?? [])
    .filter(item => item.content.trim())
    .slice(-30);
  if (interactions.length) {
    lines.push('互动记录（按时间从早到晚）：');
    for (const item of interactions) {
      const label = CRM_INTERACTION_NAMES[item.type as keyof typeof CRM_INTERACTION_NAMES] ?? item.type;
      const when = fmtWhen(item.at);
      const work = item.workTitle?.trim() ? `（作品《${item.workTitle.trim()}》）` : '';
      lines.push(`- [${label}${when ? ` ${when}` : ''}] 「${item.content.trim().replace(/\s+/g, ' ')}」${work}`);
    }
  } else {
    lines.push('互动记录：暂无');
  }
  return lines;
}

function analyzePrompt(customer: CustomerInput): string {
  return [
    '你是私域客户运营助理。请根据下面这位客户在本机记录里的公开互动与备注，输出一份客户画像。',
    '',
    ...customerLines(customer),
    '',
    '只返回 JSON，不要代码围栏，也不要多余说明。格式：',
    '{"summary":"60 字以内概括","needs":["需求1"],"concerns":["顾虑1"],"intent":"high|medium|low|unknown","suggestedAngle":"一句话下一步沟通建议"}',
    '规则：只依据上面的记录，不要编造客户没说过的价格、预算或身份；信息不足时 intent 用 unknown；needs 写 1–4 条，concerns 写 0–3 条（可以空数组）；suggestedAngle 要具体、能直接照着做。',
  ].join('\n');
}

function replyPrompt(
  customer: CustomerInput,
  profile: ProfileInput | null | undefined,
  goal: string | undefined,
  templates: readonly { name: string; scene?: string; content: string }[] | undefined,
): string {
  const lines: string[] = [
    '你是私域客户运营助理。请为下面这位客户起草一条中文回复建议，供人工确认后复制到平台发送（本工具不会自动群发）。',
    '',
    ...customerLines(customer),
  ];
  if (profile && (profile.summary || profile.needs.length || profile.suggestedAngle)) {
    lines.push('', '已有画像（仅供参考，如有冲突以互动记录为准）：');
    if (profile.summary) lines.push(`- 概括：${profile.summary}`);
    if (profile.needs.length) lines.push(`- 需求：${profile.needs.join('；')}`);
    if (profile.concerns.length) lines.push(`- 顾虑：${profile.concerns.join('；')}`);
    if (profile.intent) lines.push(`- 意向：${profile.intent}`);
    if (profile.suggestedAngle) lines.push(`- 沟通建议：${profile.suggestedAngle}`);
  } else {
    lines.push('', '暂无客户画像，请直接从互动记录判断。');
  }
  if (templates?.length) {
    lines.push('', '可参考的话术库模板（不必照抄，可以改得更贴合这位客户）：');
    for (const template of templates) {
      lines.push(`- ${template.name}${template.scene ? `（${template.scene}）` : ''}：${template.content.replace(/\s+/g, ' ')}`);
    }
  }
  lines.push(
    '',
    `本次目标：${goal?.trim() || '回应客户最近的问题，并自然推进下一步沟通'}`,
    '要求：中文口语、真诚、不超过 120 字；只解决一个主要问题，结尾给一个自然的下一步问题或动作；不承诺记录里没有的价格、效果、时效或结果；不引导违规导流到非官方渠道。',
    '只返回 JSON，不要代码围栏：{"reply":"回复正文"}',
  );
  return lines.join('\n');
}

function parseJsonLoose(raw: string): unknown {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try { return JSON.parse(trimmed); } catch { /* 继续从文本里截取 JSON */ }
  for (const [open, close] of [['{', '}'], ['[', ']']] as const) {
    const start = trimmed.indexOf(open);
    const end = trimmed.lastIndexOf(close);
    if (start >= 0 && end > start) {
      try { return JSON.parse(trimmed.slice(start, end + 1)); } catch { /* 换另一种括号再试 */ }
    }
  }
  throw Error('不是有效的 JSON');
}

function normalizeList(value: string[] | string | null | undefined, max: number, maxLen: number): string[] {
  const source = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[\n；;、]+/)
      : [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of source) {
    const item = clean(raw, maxLen);
    if (!item) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
    if (result.length >= max) break;
  }
  return result;
}

function normalizeIntent(value: string | null | undefined): CrmProfile['intent'] {
  const raw = String(value ?? '').trim().toLowerCase();
  if (['high', '高', '高意向', '强'].includes(raw)) return 'high';
  if (['medium', '中', '中意向', '一般'].includes(raw)) return 'medium';
  if (['low', '低', '低意向', '弱'].includes(raw)) return 'low';
  return 'unknown';
}

export function profileFromModelText(raw: string, now = Date.now()): CrmProfile {
  let parsed: unknown;
  try {
    parsed = parseJsonLoose(raw);
  } catch {
    throw Error('模型返回的客户画像不是有效 JSON（可以先用本机规则分析）');
  }
  const candidate = Array.isArray(parsed) ? parsed[0] : parsed;
  const checked = modelProfileSchema.safeParse(candidate);
  if (!checked.success) throw Error('模型返回的客户画像字段格式不正确（可以先用本机规则分析）');
  const summary = clean(checked.data.summary, 300);
  const needs = normalizeList(checked.data.needs, 5, 60);
  const concerns = normalizeList(checked.data.concerns, 4, 60);
  const suggestedAngle = clean(checked.data.suggestedAngle, 300);
  if (!summary && !needs.length && !suggestedAngle) throw Error('模型返回的客户画像内容为空（可以先用本机规则分析）');
  return {
    summary: summary || `主要关注：${needs.slice(0, 2).join('、') || '待进一步确认'}`,
    needs,
    concerns,
    intent: normalizeIntent(checked.data.intent),
    suggestedAngle,
    analyzedAt: now,
    source: 'ai',
  };
}

export function replyFromModelText(raw: string): string {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  if (!trimmed) throw Error('模型没有返回可用的回复建议');
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed === 'string' && parsed.trim()) return parsed.trim().slice(0, 800);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      for (const key of ['reply', 'text', 'content']) {
        const value = obj[key];
        if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 800);
      }
      throw Error('模型返回的回复建议缺少 reply 字段');
    }
    if (Array.isArray(parsed)) throw Error('模型返回的回复建议格式不正确');
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('模型返回的')) throw error;
    /* 不是 JSON 就按纯文本回复处理 */
  }
  return trimmed.slice(0, 800);
}

export type CrmAiDependencies = ConnectionDependencies & {
  /** 测试注入替身；不传走 runConnectionText。 */
  runText?: typeof runConnectionText;
};

type ConnectionInfo = { id: string; name: string; model: string };

function resolveConnection(preferredId: string | undefined, deps: CrmAiDependencies): { connection: ConnectionInfo; connectionId: Parameters<typeof runConnectionText>[0]; model: string | undefined } {
  const status = topicModelStatus(preferredId);
  if (!status.available || !status.connectionId) throw Error(status.reason ?? '还没有接通可用的模型 API');
  return {
    connection: { id: status.connectionId, name: status.name ?? status.connectionId, model: status.model ?? '' },
    connectionId: status.connectionId,
    model: status.model,
  };
}

export async function analyzeCustomerWithAi(input: unknown, deps: CrmAiDependencies = {}): Promise<{ profile: CrmProfile; connection: ConnectionInfo }> {
  const checked = analyzeInputSchema.safeParse(input);
  if (!checked.success) throw Error('客户画像参数不正确：需要客户对象与互动记录');
  const customer = checked.data.customer;
  if (!hasCustomerContext(customer)) throw Error('这位客户还没有可分析的互动、备注或标签，先补充记录再分析');
  const preferred = checked.data.connectionId?.trim() || undefined;
  const resolved = resolveConnection(preferred, deps);
  const runText = deps.runText ?? runConnectionText;
  const raw = await runText(resolved.connectionId, analyzePrompt(customer), resolved.model, undefined, deps);
  return { profile: profileFromModelText(raw), connection: resolved.connection };
}

export async function generateReplyWithAi(
  input: unknown,
  deps: CrmAiDependencies = {},
): Promise<{ reply: string; connection: ConnectionInfo }> {
  const checked = replyInputSchema.safeParse(input);
  if (!checked.success) throw Error('回复建议参数不正确：需要客户对象');
  const customer = checked.data.customer;
  const profile = checked.data.profile;
  const hasContext = hasCustomerContext(customer)
    || Boolean(profile && (profile.summary || profile.needs.length || profile.suggestedAngle))
    || Boolean(customer.sourceWork?.trim());
  if (!hasContext) throw Error('这位客户还没有互动记录、备注或画像，先补充信息再生成回复');
  const preferred = checked.data.connectionId?.trim() || undefined;
  const resolved = resolveConnection(preferred, deps);
  const runText = deps.runText ?? runConnectionText;
  const raw = await runText(resolved.connectionId, replyPrompt(customer, profile, checked.data.goal, checked.data.templates), resolved.model, undefined, deps);
  return { reply: replyFromModelText(raw), connection: resolved.connection };
}

export async function handleCrmApi(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url || '/', 'http://localhost');
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  try {
    if (parts.length === 1 && parts[0] === 'model' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, result: { ...topicModelStatus(), candidates: topicModelCandidates() } });
    }
    if (parts.length === 1 && parts[0] === 'analyze' && req.method === 'POST') {
      return sendJson(res, 200, { ok: true, result: await analyzeCustomerWithAi(await bodyJson(req)) });
    }
    if (parts.length === 1 && parts[0] === 'reply' && req.method === 'POST') {
      return sendJson(res, 200, { ok: true, result: await generateReplyWithAi(await bodyJson(req)) });
    }
    return sendJson(res, 404, { ok: false, error: '客户运营没有这个接口' });
  } catch (error) {
    return sendJson(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) });
  }
}
