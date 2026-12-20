/**
 * RUOK ↔ AiToEarn 直连 API（可选连接器，MVP）。
 * 发布链路：MCP 创建发布 flow →（可选）立即发布 → MCP 查询发布记录；
 * 媒体文件因 MCP 只接受 URL，借 AiToEarn REST 资产上传取得 URL。
 */
import crypto from 'node:crypto';
import type {IncomingMessage, ServerResponse} from 'node:http';
import {bodyJson, sendJson} from './http.ts';
import {
  aiToEarnSettingsView,
  readAiToEarnConnection,
  readAiToEarnSettings,
  saveAiToEarnSettings,
  type AiToEarnDependencies,
} from './aitoearn-settings.ts';
import {
  AiToEarnError,
  RUOK_TO_AITOEARN_PLATFORM,
  aiToEarnPlatformName,
  capabilitySummary,
  normalizeFlowResult,
  normalizeRecordResult,
  openAiToEarnMcp,
  parseToolPayload,
  publishStatusLabel,
  publishStatusNumber,
  type AiToEarnCapabilities,
  type AiToEarnPublishTask,
} from './aitoearn-mcp.ts';
import {fetchAiToEarnAccounts, uploadAiToEarnAsset, type AiToEarnAccount} from './aitoearn-rest.ts';
import type {PublishPlatform} from '../src/workspace/handoff.ts';

function connectionOptions(deps: AiToEarnDependencies) {
  return {
    fetcher: deps.fetcher ?? fetch,
    timeoutMs: deps.timeoutMs ?? 20_000,
  };
}

export async function testAiToEarnConnection(deps: AiToEarnDependencies = {}) {
  const connection = await readAiToEarnConnection(deps);
  const {tools, capabilities} = await openAiToEarnMcp(connection, connectionOptions(deps).fetcher, connectionOptions(deps).timeoutMs);
  return {
    ok: true,
    endpoint: connection.endpoint,
    message: `连接成功，发现 ${tools.length} 个 MCP 工具`,
    toolCount: tools.length,
    tools: tools.map(tool => tool.name),
    capabilities: capabilitySummary(capabilities),
    ...(capabilities.publish ? {publishTool: capabilities.publish} : {}),
  };
}

function parseAccountsFromMcp(payload: unknown): AiToEarnAccount[] {
  const data = payload && typeof payload === 'object' && (payload as {data?: unknown}).data !== undefined
    ? (payload as {data: unknown}).data
    : payload;
  const list = Array.isArray(data)
    ? data
    : Array.isArray((data as {list?: unknown})?.list) ? (data as {list: unknown[]}).list : [];
  return list.flatMap(item => {
    if (!item || typeof item !== 'object') return [];
    const row = item as Record<string, unknown>;
    const id = typeof row.id === 'string' ? row.id : typeof row._id === 'string' ? row._id : '';
    if (!id) return [];
    const platform = typeof row.type === 'string' ? row.type : typeof row.platform === 'string' ? row.platform : typeof row.accountType === 'string' ? row.accountType : '';
    const nickname = typeof row.nickname === 'string' && row.nickname.trim() ? row.nickname.trim() : typeof row.account === 'string' ? row.account : id;
    const uid = typeof row.uid === 'string' ? row.uid : typeof row.uid === 'number' ? String(row.uid) : '';
    return [{id, platform, nickname, uid}];
  });
}

async function listAccounts(
  connection: {endpoint: string; apiKey: string},
  client: Awaited<ReturnType<typeof openAiToEarnMcp>>['client'],
  capabilities: AiToEarnCapabilities,
  deps: AiToEarnDependencies,
): Promise<{accounts: AiToEarnAccount[]; source: 'mcp' | 'rest'; warning?: string}> {
  let mcpError = '';
  if (capabilities.accounts) {
    try {
      const result = await client.callTool(capabilities.accounts, {});
      const accounts = parseAccountsFromMcp(result.structured ?? parseToolPayload(result.text));
      if (accounts.length) return {accounts, source: 'mcp'};
    } catch (error) {
      mcpError = error instanceof Error ? error.message : String(error);
    }
  }
  // 本地 v2.5 的 MCP 还没有账号列表工具，用同一 API Key 的 REST 接口补齐。
  try {
    const accounts = await fetchAiToEarnAccounts(connection, deps);
    return {accounts, source: 'rest'};
  } catch (restError) {
    const restMessage = restError instanceof Error ? restError.message : String(restError);
    if (mcpError) throw new AiToEarnError(`账号列表读取失败：MCP（${mcpError}）；REST（${restMessage}）`);
    throw restError;
  }
}

export async function fetchAiToEarnAccountList(deps: AiToEarnDependencies = {}) {
  const connection = await readAiToEarnConnection(deps);
  const {client, capabilities} = await openAiToEarnMcp(connection, connectionOptions(deps).fetcher, connectionOptions(deps).timeoutMs);
  const result = await listAccounts(connection, client, capabilities, deps);
  return {
    accounts: result.accounts.map(account => ({
      ...account,
      platformName: aiToEarnPlatformName(account.platform),
    })),
    source: result.source,
  };
}

type PublishPayload = {
  draftId?: string;
  platform: PublishPlatform;
  aiPlatform: string;
  accountId: string;
  title: string;
  body: string;
  publishAt: string;
  immediate: boolean;
  videoPath?: string;
  coverPath?: string;
  option?: Record<string, unknown>;
};

function validatePublishPayload(value: unknown): PublishPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AiToEarnError('发布请求必须是对象');
  const body = value as Record<string, unknown>;
  const platform = typeof body.platform === 'string' ? body.platform : '';
  if (!(platform in RUOK_TO_AITOEARN_PLATFORM)) throw new AiToEarnError('不支持的发布平台');
  const aiPlatform = RUOK_TO_AITOEARN_PLATFORM[platform as PublishPlatform];
  const accountId = typeof body.accountId === 'string' ? body.accountId.trim() : '';
  if (!accountId) throw new AiToEarnError('请选择或填写 AiToEarn 账号 ID');
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title) throw new AiToEarnError('标题不能为空');
  if (title.length > 500) throw new AiToEarnError('标题不能超过 500 字');
  const bodyText = typeof body.body === 'string' ? body.body.trim() : '';
  if (bodyText.length > 100_000) throw new AiToEarnError('正文过长，请精简后再发布');
  const tags = Array.isArray(body.tags)
    ? body.tags.filter((tag): tag is string => typeof tag === 'string').map(tag => tag.replace(/^#/, '').trim()).filter(Boolean).slice(0, 20)
    : [];
  const bodyWithTags = [bodyText, tags.length ? tags.map(tag => `#${tag}`).join(' ') : ''].filter(Boolean).join('\n\n');
  if (!bodyWithTags) throw new AiToEarnError('正文和话题不能同时为空');

  const immediate = body.immediate !== false;
  let publishAt = '';
  if (immediate) {
    publishAt = new Date().toISOString();
  } else {
    const raw = typeof body.publishAt === 'string' ? body.publishAt.trim() : '';
    const stamp = Date.parse(raw);
    if (!raw || !Number.isFinite(stamp)) throw new AiToEarnError('定时发布时间无效');
    if (stamp <= Date.now()) throw new AiToEarnError('定时发布时间必须晚于当前时间；想立刻发布请选择立即发布');
    publishAt = new Date(stamp).toISOString();
  }

  const videoPath = typeof body.videoPath === 'string' && body.videoPath.trim() ? body.videoPath.trim() : undefined;
  const coverPath = typeof body.coverPath === 'string' && body.coverPath.trim() ? body.coverPath.trim() : undefined;
  let option: Record<string, unknown> | undefined;
  if (body.option !== undefined && body.option !== null) {
    if (typeof body.option !== 'object' || Array.isArray(body.option)) throw new AiToEarnError('平台选项必须是 JSON 对象');
    if (JSON.stringify(body.option).length > 16_384) throw new AiToEarnError('平台选项内容过长');
    if (Object.keys(body.option as Record<string, unknown>).length) option = body.option as Record<string, unknown>;
  }
  const draftId = typeof body.draftId === 'string' && /^[\w-]{1,100}$/.test(body.draftId) ? body.draftId : undefined;
  return {
    ...(draftId ? {draftId} : {}),
    platform: platform as PublishPlatform,
    aiPlatform,
    accountId,
    title,
    body: bodyWithTags,
    publishAt,
    immediate,
    ...(videoPath ? {videoPath} : {}),
    ...(coverPath ? {coverPath} : {}),
    ...(option ? {option} : {}),
  };
}

export async function publishToAiToEarn(value: unknown, deps: AiToEarnDependencies = {}) {
  const payload = validatePublishPayload(value);
  const connection = await readAiToEarnConnection(deps);
  const {fetcher, timeoutMs} = connectionOptions(deps);
  const {client, capabilities} = await openAiToEarnMcp(connection, fetcher, timeoutMs);
  if (!capabilities.publish) {
    throw new AiToEarnError('当前 AiToEarn MCP 没有提供发布工具（createChannelPublishFlow）；请确认接入的是 unified MCP 且版本支持发布');
  }
  if (payload.immediate && !capabilities.publishNow) {
    throw new AiToEarnError('当前 AiToEarn MCP 没有提供立即发布工具（publishChannelTaskNow）；请改为定时发布，或升级 AiToEarn');
  }

  const warnings: string[] = [];
  let mediaUrl = '';
  let coverUrl = '';
  if (payload.videoPath) mediaUrl = (await uploadAiToEarnAsset(connection, payload.videoPath, deps)).url;
  if (payload.coverPath) coverUrl = (await uploadAiToEarnAsset(connection, payload.coverPath, deps)).url;

  const flowId = `ruok-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  const content: Record<string, unknown> = {
    title: payload.title,
    body: payload.body,
    media: mediaUrl ? [{url: mediaUrl}] : [],
    ...(coverUrl ? {cover: {url: coverUrl}} : {}),
  };
  const item: Record<string, unknown> = {
    accountId: payload.accountId,
    platform: payload.aiPlatform,
    ...(payload.option ? {option: payload.option} : {}),
  };
  const args: Record<string, unknown> = {
    flowId,
    content,
    publishAt: payload.publishAt,
    ...(payload.draftId ? {context: {taskId: `ruok:${payload.draftId}`}} : {}),
    items: [item],
  };
  const created = await client.callTool(capabilities.publish, args);
  const flow = normalizeFlowResult(created.text, created.structured, flowId);
  const taskWarnings: string[] = [];

  if (payload.immediate && flow.tasks.length) {
    for (const task of flow.tasks) {
      // 1 已发布 / 2 发布中 / 7 平台已定时：不再重复触发。
      if (task.status === 1 || task.status === 2 || task.status === 7) continue;
      if (!capabilities.publishNow) continue;
      try {
        await client.callTool(capabilities.publishNow, {taskId: task.id});
        task.status = task.status === 0 ? 6 : task.status;
      } catch (error) {
        taskWarnings.push(`任务 ${task.id} 立即发布调用失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
  if (payload.immediate && !flow.tasks.length) {
    warnings.push('AiToEarn 没有返回发布任务 ID，无法自动触发立即发布；请到 AiToEarn 发布记录中查看');
  }
  warnings.push(...taskWarnings);

  return {
    flowId: flow.flowId,
    tasks: flow.tasks,
    platform: payload.platform,
    aiPlatform: payload.aiPlatform,
    accountId: payload.accountId,
    immediate: payload.immediate,
    ...(mediaUrl ? {mediaUrl} : {}),
    ...(coverUrl ? {coverUrl} : {}),
    ...(warnings.length ? {warnings} : {}),
  };
}

export async function fetchAiToEarnPublishStatus(value: unknown, deps: AiToEarnDependencies = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AiToEarnError('请求必须是对象');
  const flowId = typeof (value as {flowId?: unknown}).flowId === 'string' ? (value as {flowId: string}).flowId.trim() : '';
  if (!flowId) throw new AiToEarnError('缺少 flowId');
  const connection = await readAiToEarnConnection(deps);
  const {fetcher, timeoutMs} = connectionOptions(deps);
  const {client, capabilities} = await openAiToEarnMcp(connection, fetcher, timeoutMs);
  if (!capabilities.publishRecord) {
    throw new AiToEarnError('当前 AiToEarn MCP 没有提供发布记录查询工具（getChannelPublishRecordByFlowId）');
  }
  const result = await client.callTool(capabilities.publishRecord, {flowId});
  const record = normalizeRecordResult(result.text, result.structured);
  const status = publishStatusNumber(record.status);
  return {
    flowId: record.flowId ?? flowId,
    taskId: record.id || undefined,
    status: status ?? null,
    statusLabel: status === undefined ? '未找到发布记录' : publishStatusLabel(status),
    ...(record.workLink ? {workLink: record.workLink} : {}),
    ...(record.platformWorkId ? {platformWorkId: record.platformWorkId} : {}),
    ...(record.publishTime ? {publishTime: record.publishTime} : {}),
    ...(record.errorMsg ? {error: record.errorMsg} : {}),
    ...(record.platform ? {aiPlatform: record.platform} : {}),
  };
}

export async function handleAiToEarnApi(req: IncomingMessage, res: ServerResponse, deps: AiToEarnDependencies = {}) {
  const url = new URL(req.url || '/', 'http://localhost');
  const pathname = url.pathname;
  try {
    if (pathname === '/settings' && req.method === 'GET') {
      return sendJson(res, 200, {ok: true, result: await aiToEarnSettingsView(deps)});
    }
    if (pathname === '/settings' && req.method === 'PUT') {
      return sendJson(res, 200, {ok: true, result: await saveAiToEarnSettings(await bodyJson(req), deps)});
    }
    if (pathname === '/test' && req.method === 'POST') {
      return sendJson(res, 200, {ok: true, result: await testAiToEarnConnection(deps)});
    }
    if (pathname === '/accounts' && req.method === 'GET') {
      return sendJson(res, 200, {ok: true, result: await fetchAiToEarnAccountList(deps)});
    }
    if (pathname === '/publish' && req.method === 'POST') {
      return sendJson(res, 200, {ok: true, result: await publishToAiToEarn(await bodyJson(req), deps)});
    }
    if (pathname === '/publish/status' && req.method === 'POST') {
      return sendJson(res, 200, {ok: true, result: await fetchAiToEarnPublishStatus(await bodyJson(req), deps)});
    }
    return sendJson(res, 404, {ok: false, error: 'AiToEarn 没有这个接口'});
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // 配置/密钥输入问题用 400；保留中文原因，不回传堆栈或密钥。
    return sendJson(res, 400, {ok: false, error: message});
  }
}

// 供设置页/调试复用：当前读取到的配置（不含密钥）。
export function currentAiToEarnSettings(deps: AiToEarnDependencies = {}) {
  return readAiToEarnSettings(deps);
}
