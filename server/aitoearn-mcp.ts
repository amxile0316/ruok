/**
 * AiToEarn MCP 的最小 Streamable HTTP 客户端。
 * 只依赖 fetch，不引入第三方 SDK；兼容本地/云端的 JSON 与 SSE 响应，
 * 工具名按「去分隔符后忽略大小写」动态匹配，适配 camelCase 与 snake_case。
 */
import type {PublishPlatform} from '../src/workspace/handoff.ts';

export class AiToEarnError extends Error {}

export type McpTool = {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
};

export type McpToolResult = {
  text: string;
  structured?: unknown;
};

export type McpFetcher = typeof fetch;

export type AiToEarnCapabilities = {
  platforms: string | null;
  accounts: string | null;
  publish: string | null;
  publishNow: string | null;
  publishRecord: string | null;
  works: string | null;
  analytics: string | null;
};

export type AiToEarnPublishTask = {
  id: string;
  platform?: string;
  accountId?: string;
  status?: number;
  workLink?: string;
  platformWorkId?: string;
  errorMsg?: string;
  publishTime?: string;
};

export type AiToEarnFlowResult = {
  flowId: string;
  tasks: AiToEarnPublishTask[];
};

const DEFAULT_PROTOCOL_VERSION = '2025-03-26';

const CAPABILITY_ALIASES: Record<keyof AiToEarnCapabilities, string[]> = {
  platforms: ['listchannelplatforms', 'listplatforms'],
  accounts: ['listchannelaccounts', 'listaccounts', 'getchannelaccounts'],
  publish: ['createchannelpublishflow', 'createpublishflow'],
  publishNow: ['publishchanneltasknow', 'publishtasknow'],
  publishRecord: ['getchannelpublishrecordbyflowid', 'getpublishrecordbyflowid', 'listchannelpublishrecords'],
  works: ['listchannelworks', 'listworks'],
  analytics: ['getchannelworkanalytics', 'getworkanalytics', 'getchannelaccountanalytics'],
};

const compactName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');

export function detectCapabilities(tools: readonly McpTool[]): AiToEarnCapabilities {
  const found: AiToEarnCapabilities = {
    platforms: null,
    accounts: null,
    publish: null,
    publishNow: null,
    publishRecord: null,
    works: null,
    analytics: null,
  };
  const byName = new Map(tools.map(tool => [compactName(tool.name), tool.name]));
  for (const key of Object.keys(CAPABILITY_ALIASES) as (keyof AiToEarnCapabilities)[]) {
    for (const alias of CAPABILITY_ALIASES[key]) {
      const name = byName.get(alias);
      if (name) {
        found[key] = name;
        break;
      }
    }
  }
  return found;
}

export function capabilitySummary(capabilities: AiToEarnCapabilities) {
  return {
    platforms: Boolean(capabilities.platforms),
    accounts: Boolean(capabilities.accounts),
    publish: Boolean(capabilities.publish),
    publishNow: Boolean(capabilities.publishNow),
    publishRecord: Boolean(capabilities.publishRecord),
    works: Boolean(capabilities.works),
    analytics: Boolean(capabilities.analytics),
  };
}

/** RUOK 平台 id → AiToEarn AccountType。 */
export const RUOK_TO_AITOEARN_PLATFORM: Record<PublishPlatform, string> = {
  xiaohongshu: 'xhs',
  douyin: 'douyin',
  shipinhao: 'wxSph',
  bilibili: 'bilibili',
  youtube: 'youtube',
  x: 'twitter',
};

const PLATFORM_NAMES: Record<string, string> = {
  xhs: '小红书',
  douyin: '抖音',
  wxSph: '视频号',
  bilibili: 'B 站',
  youtube: 'YouTube',
  twitter: 'X',
  tiktok: 'TikTok',
  facebook: 'Facebook',
  instagram: 'Instagram',
  threads: 'Threads',
  pinterest: 'Pinterest',
  linkedin: 'LinkedIn',
  KWAI: '快手',
};

export const aiToEarnPlatformName = (platform: string) => PLATFORM_NAMES[platform] ?? platform;

export const PUBLISH_STATUS_LABELS: Record<number, string> = {
  [-1]: '发布失败',
  0: '等待发布',
  1: '已发布',
  2: '发布中',
  3: '等待更新',
  4: '更新中',
  5: '更新失败',
  6: '排队中',
  7: '平台已定时',
  8: '等待用户操作',
  9: '已取消',
};

export function publishStatusNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}

export function publishStatusLabel(value: unknown): string {
  const status = publishStatusNumber(value);
  return status === undefined ? '状态未知' : PUBLISH_STATUS_LABELS[status] ?? `状态 ${status}`;
}

/** 去掉密钥后再放进错误信息，避免上游把请求头内容回显到界面或日志。 */
export function redactSecret(text: string, secret: string) {
  if (!secret) return text;
  return text.split(secret).join('***');
}

function parseSseMessages(text: string): unknown[] {
  const messages: unknown[] = [];
  let data: string[] = [];
  const flush = () => {
    if (!data.length) return;
    const raw = data.join('\n').trim();
    data = [];
    if (!raw) return;
    try { messages.push(JSON.parse(raw)); } catch { /* 忽略无法解析的事件 */ }
  };
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) { flush(); continue; }
    if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
  }
  flush();
  return messages;
}

export class AiToEarnMcpClient {
  private readonly endpoint: string;
  private readonly apiKey: string;
  private readonly fetcher: McpFetcher;
  private readonly timeoutMs: number;
  private sessionId = '';
  private protocolVersion = DEFAULT_PROTOCOL_VERSION;
  private nextId = 1;

  constructor(endpoint: string, apiKey: string, fetcher: McpFetcher = fetch, timeoutMs = 20_000) {
    this.endpoint = endpoint;
    this.apiKey = apiKey;
    this.fetcher = fetcher;
    this.timeoutMs = timeoutMs;
  }

  private headers(): Record<string, string> {
    return {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'x-api-key': this.apiKey,
      authorization: `Bearer ${this.apiKey}`,
      ...(this.sessionId ? {'mcp-session-id': this.sessionId} : {}),
      'mcp-protocol-version': this.protocolVersion,
    };
  }

  private async post(body: Record<string, unknown>, expectResponse: boolean): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetcher(this.endpoint, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new AiToEarnError(`AiToEarn 请求超时（${this.timeoutMs}ms）：请检查 MCP 地址、网络或本地容器是否已启动`);
      }
      throw new AiToEarnError(`无法连接 AiToEarn（${this.endpoint}）：请检查服务是否已启动、地址是否正确`);
    }
    const session = response.headers.get('mcp-session-id');
    if (session) this.sessionId = session;

    const raw = await response.text().catch(() => '');
    if (!response.ok) {
      let detail = '';
      try {
        const parsed = JSON.parse(raw) as {error?: {message?: string} | string; message?: string};
        detail = typeof parsed.error === 'string' ? parsed.error : parsed.error?.message ?? parsed.message ?? '';
      } catch { detail = raw.trim().slice(0, 200); }
      detail = redactSecret(detail, this.apiKey);
      if (response.status === 401 || response.status === 403) {
        throw new AiToEarnError('AiToEarn 鉴权失败：请检查 API Key 是否有效、是否已过期或被删除');
      }
      if (response.status === 404) {
        throw new AiToEarnError('AiToEarn MCP 地址不存在（404）：请检查端点是否为 /api/unified/mcp');
      }
      if (response.status === 429) throw new AiToEarnError('AiToEarn 请求过于频繁（429），请稍后重试');
      if (response.status >= 500) {
        throw new AiToEarnError(`AiToEarn 服务暂时不可用（${response.status}），请检查自部署容器或稍后重试${detail ? `：${detail}` : ''}`);
      }
      throw new AiToEarnError(`AiToEarn 拒绝了请求（${response.status}）${detail ? `：${detail}` : ''}`);
    }
    if (!expectResponse || !raw.trim()) return null;

    const contentType = response.headers.get('content-type') ?? '';
    let messages: unknown[];
    if (contentType.includes('text/event-stream') || /^(?:event:|data:)/m.test(raw.trimStart())) {
      messages = parseSseMessages(raw);
    } else {
      try { messages = [JSON.parse(raw)]; }
      catch { throw new AiToEarnError('AiToEarn 返回了无法解析的 MCP 响应'); }
    }
    const list = Array.isArray(messages) ? messages : [messages];
    const id = body.id;
    const matched = id === undefined
      ? list[list.length - 1]
      : list.find(item => item && typeof item === 'object' && (item as {id?: unknown}).id === id) ?? list[list.length - 1];
    if (!matched || typeof matched !== 'object') {
      throw new AiToEarnError('AiToEarn 没有返回 MCP 结果');
    }
    const message = matched as {error?: {message?: string; code?: number}; result?: unknown};
    if (message.error) {
      const detail = redactSecret(message.error.message ?? '未知错误', this.apiKey);
      throw new AiToEarnError(`AiToEarn MCP 调用失败：${detail}`);
    }
    return message.result ?? matched;
  }

  async initialize() {
    const result = await this.post({
      jsonrpc: '2.0',
      id: this.nextId++,
      method: 'initialize',
      params: {
        protocolVersion: DEFAULT_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: {name: 'ruok', version: '2.12.0'},
      },
    }, true) as {protocolVersion?: string} | null;
    if (result?.protocolVersion) this.protocolVersion = result.protocolVersion;
    await this.post({jsonrpc: '2.0', method: 'notifications/initialized'}, false);
    return result;
  }

  async request(method: string, params: Record<string, unknown> = {}) {
    return await this.post({jsonrpc: '2.0', id: this.nextId++, method, params}, true);
  }

  async listTools(): Promise<McpTool[]> {
    const tools: McpTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const result = await this.request('tools/list', cursor ? {cursor} : {}) as {tools?: unknown; nextCursor?: string};
      const rows = Array.isArray(result?.tools) ? result.tools : [];
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const item = row as Record<string, unknown>;
        if (typeof item.name !== 'string' || !item.name.trim()) continue;
        tools.push({
          name: item.name.trim(),
          ...(typeof item.description === 'string' ? {description: item.description} : {}),
          ...(item.inputSchema && typeof item.inputSchema === 'object' ? {inputSchema: item.inputSchema as Record<string, unknown>} : {}),
        });
      }
      cursor = typeof result?.nextCursor === 'string' && result.nextCursor ? result.nextCursor : undefined;
      if (!cursor) break;
    }
    return tools;
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<McpToolResult> {
    const result = await this.request('tools/call', {name, arguments: args}) as {
      content?: Array<{type?: string; text?: string}>;
      isError?: boolean;
      structuredContent?: unknown;
    };
    const text = Array.isArray(result?.content)
      ? result.content.filter(item => item?.type === 'text' && typeof item.text === 'string').map(item => item.text).join('\n')
      : '';
    if (result?.isError) {
      throw new AiToEarnError(`AiToEarn 工具 ${name} 执行失败：${redactSecret(text.slice(0, 1200) || '未知错误', this.apiKey)}`);
    }
    return {
      text,
      ...(result?.structuredContent !== undefined ? {structured: result.structuredContent} : {}),
    };
  }
}

export async function openAiToEarnMcp(settings: {endpoint: string; apiKey: string}, fetcher: McpFetcher = fetch, timeoutMs = 20_000) {
  const client = new AiToEarnMcpClient(settings.endpoint, settings.apiKey, fetcher, timeoutMs);
  await client.initialize();
  const tools = await client.listTools();
  const capabilities = detectCapabilities(tools);
  return {client, tools, capabilities};
}

// ── 极简 YAML 子集解析：AiToEarn MCP 工具返回 YAML 文本，这里只处理映射/列表/标量。 ──

type YamlLine = {indent: number; text: string};

function unquote(value: string) {
  const text = value.trim();
  if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) {
    return text.slice(1, -1).replace(/''/g, "'");
  }
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    try { return JSON.parse(text) as string; } catch { return text.slice(1, -1); }
  }
  return text;
}

function findKeyColon(text: string) {
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quote) {
      if (char === quote) {
        if (quote === "'" && text[i + 1] === "'") { i++; continue; }
        quote = '';
      } else if (quote === '"' && char === '\\') {
        i++;
      }
      continue;
    }
    if (char === "'" || char === '"') { quote = char; continue; }
    if (char === ':') {
      const next = text[i + 1];
      if (next === undefined || /\s/.test(next)) return i;
    }
  }
  return -1;
}

function parseYamlScalar(raw: string): unknown {
  const text = raw.trim();
  if (!text) return null;
  if (text === 'null' || text === '~') return null;
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (text === '[]') return [];
  if (text === '{}') return {};
  if (text.startsWith('[') && text.endsWith(']')) {
    const inner = text.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map(item => parseYamlScalar(item));
  }
  if (text.startsWith('"') || text.startsWith("'")) return unquote(text);
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text)) return Number(text);
  return text;
}

function parseYamlMap(lines: YamlLine[], index: number, indent: number): [Record<string, unknown>, number] {
  const object: Record<string, unknown> = {};
  while (index < lines.length && lines[index].indent === indent && !(lines[index].text.startsWith('- ') || lines[index].text === '-')) {
    const line = lines[index];
    const colon = findKeyColon(line.text);
    if (colon < 0) { index++; continue; }
    const key = unquote(line.text.slice(0, colon).trim());
    const rest = line.text.slice(colon + 1).trim();
    index++;
    if (!rest) {
      if (index < lines.length && lines[index].indent > indent) {
        const [value, next] = parseYamlNode(lines, index, lines[index].indent);
        object[key] = value;
        index = next;
      } else {
        object[key] = null;
      }
    } else if (rest === '|' || rest === '>' || rest === '|-' || rest === '>-' || rest === '|+') {
      const chunks: string[] = [];
      while (index < lines.length && lines[index].indent > indent) { chunks.push(lines[index].text); index++; }
      object[key] = chunks.join(rest.startsWith('>') ? ' ' : '\n');
    } else {
      object[key] = parseYamlScalar(rest);
    }
  }
  return [object, index];
}

function parseYamlSequence(lines: YamlLine[], index: number, indent: number): [unknown[], number] {
  const array: unknown[] = [];
  while (index < lines.length && lines[index].indent === indent && (lines[index].text.startsWith('- ') || lines[index].text === '-')) {
    const line = lines[index];
    const rest = line.text.slice(1).trim();
    index++;
    if (!rest) {
      if (index < lines.length && lines[index].indent > indent) {
        const [value, next] = parseYamlNode(lines, index, lines[index].indent);
        array.push(value);
        index = next;
      } else {
        array.push(null);
      }
      continue;
    }
    const colon = findKeyColon(rest);
    if (colon > 0) {
      const item: Record<string, unknown> = {};
      const key = unquote(rest.slice(0, colon).trim());
      const value = rest.slice(colon + 1).trim();
      if (!value) {
        if (index < lines.length && lines[index].indent > indent) {
          const [nested, next] = parseYamlNode(lines, index, lines[index].indent);
          item[key] = nested;
          index = next;
        } else {
          item[key] = null;
        }
      } else {
        item[key] = parseYamlScalar(value);
      }
      if (index < lines.length && lines[index].indent > indent) {
        const itemIndent = lines[index].indent;
        const [extra, next] = parseYamlMap(lines, index, itemIndent);
        Object.assign(item, extra);
        index = next;
      }
      array.push(item);
    } else {
      array.push(parseYamlScalar(rest));
    }
  }
  return [array, index];
}

function parseYamlNode(lines: YamlLine[], index: number, indent: number): [unknown, number] {
  if (index >= lines.length) return [null, index];
  const text = lines[index].text;
  if (text.startsWith('- ') || text === '-') return parseYamlSequence(lines, index, indent);
  return parseYamlMap(lines, index, indent);
}

export function parseSimpleYaml(input: string): unknown {
  const lines: YamlLine[] = [];
  for (const raw of input.replace(/\r\n/g, '\n').split('\n')) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === '---' || trimmed === '...') continue;
    const indent = raw.match(/^ */)![0].length;
    lines.push({indent, text: raw.slice(indent)});
  }
  if (!lines.length) return null;
  const [value] = parseYamlNode(lines, 0, lines[0].indent);
  return value;
}

export function parseToolPayload(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try { return JSON.parse(trimmed); } catch { /* 不是 JSON 就按 YAML 读 */ }
  }
  return parseSimpleYaml(trimmed);
}

function textField(value: unknown) {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function normalizeTask(raw: unknown): AiToEarnPublishTask | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const id = textField(row.id) ?? textField(row.recordId) ?? textField(row.taskId);
  if (!id) return null;
  const status = publishStatusNumber(row.status);
  const platform = textField(row.platform) ?? textField(row.accountType);
  const accountId = textField(row.accountId);
  const workLink = textField(row.workLink);
  const platformWorkId = textField(row.platformWorkId);
  const errorMsg = textField(row.errorMsg);
  const publishTime = textField(row.publishTime);
  return {
    id,
    ...(platform ? {platform} : {}),
    ...(accountId ? {accountId} : {}),
    ...(status !== undefined ? {status} : {}),
    ...(workLink ? {workLink} : {}),
    ...(platformWorkId ? {platformWorkId} : {}),
    ...(errorMsg ? {errorMsg} : {}),
    ...(publishTime ? {publishTime} : {}),
  };
}

export function normalizeFlowResult(text: string, structured?: unknown, fallbackFlowId = ''): AiToEarnFlowResult {
  const rawPayload = structured !== undefined && structured !== null ? structured : parseToolPayload(text);
  const payload = Array.isArray(rawPayload) ? null : rawPayload as Record<string, unknown> | null;
  const flowId = textField(payload?.flowId) || fallbackFlowId || (text.match(/flowId:\s*([^\s]+)/)?.[1] ?? '');
  if (!flowId) throw new AiToEarnError('AiToEarn 已接受发布请求，但没有返回 flowId；请到 AiToEarn 发布记录中核对');
  // 本地 v2.5 createFlow 返回 { resultRecords, queueRecords }；云端可能返回 { flowId, tasks }。
  const rawTasks = Array.isArray(payload?.tasks)
    ? payload.tasks
    : Array.isArray(payload?.resultRecords)
      ? payload.resultRecords
      : Array.isArray(payload?.records)
        ? payload.records
        : Array.isArray(payload?.queueRecords)
          ? payload.queueRecords
          : Array.isArray(rawPayload) ? rawPayload : [];
  const tasks = rawTasks.map(normalizeTask).filter((item): item is AiToEarnPublishTask => item !== null);
  return {flowId, tasks};
}

export function normalizeRecordResult(text: string, structured?: unknown): AiToEarnPublishTask & {flowId?: string; errorData?: string} {
  const rawPayload = structured !== undefined && structured !== null ? structured : parseToolPayload(text);
  const payload = Array.isArray(rawPayload) ? rawPayload[0] : rawPayload;
  const row = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
  const task = normalizeTask(row);
  const errorData = row.errorData && typeof row.errorData === 'object'
    ? textField((row.errorData as Record<string, unknown>).message)
    : textField(row.errorData);
  const errorMsg = textField(row.errorMsg) ?? errorData;
  const platform = task?.platform ?? textField(row.accountType);
  const workLink = task?.workLink ?? textField(row.workLink);
  const platformWorkId = task?.platformWorkId ?? textField(row.platformWorkId);
  const publishTime = task?.publishTime ?? textField(row.publishTime);
  const flowId = textField(row.flowId);
  return {
    id: task?.id ?? textField(row.id) ?? textField(row.taskId) ?? '',
    ...(platform ? {platform} : {}),
    ...(task?.accountId ? {accountId: task.accountId} : {}),
    ...(task?.status !== undefined ? {status: task.status} : {}),
    ...(workLink ? {workLink} : {}),
    ...(platformWorkId ? {platformWorkId} : {}),
    ...(publishTime ? {publishTime} : {}),
    ...(errorMsg ? {errorMsg, errorData} : {}),
    ...(flowId ? {flowId} : {}),
  };
}
