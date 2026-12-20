/**
 * AiToEarn REST 辅助：MCP 工具列表里没有账号列表/本地文件上传工具时，
 * 复用同一套 API Key 调用已观察到的 REST 接口：
 * - GET  /v2/channels/accounts
 * - POST /assets/uploadSign → PUT uploadUrl → POST /assets/:id/confirm
 * 端点从 MCP 地址推导（去掉 /unified/mcp 或 /mcp）。
 */
import fs from 'node:fs';
import path from 'node:path';
import type {AiToEarnDependencies} from './aitoearn-settings.ts';
import {AiToEarnError, redactSecret, type McpFetcher} from './aitoearn-mcp.ts';

export type AiToEarnAccount = {
  id: string;
  platform: string;
  nickname: string;
  uid: string;
  avatar?: string;
  fansCount?: number;
};

export const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024;

const MIME_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
};

export const mimeTypeOf = (file: string) => MIME_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';

export function apiBaseFromEndpoint(endpoint: string) {
  const url = new URL(endpoint);
  let pathname = url.pathname.replace(/\/+$/, '');
  if (pathname.endsWith('/unified/mcp')) pathname = pathname.slice(0, -'/unified/mcp'.length);
  else if (pathname.endsWith('/mcp')) pathname = pathname.slice(0, -'/mcp'.length);
  return `${url.origin}${pathname}`;
}

function headers(apiKey: string, json = false): Record<string, string> {
  return {
    accept: 'application/json',
    'x-api-key': apiKey,
    authorization: `Bearer ${apiKey}`,
    ...(json ? {'content-type': 'application/json'} : {}),
  };
}

function absoluteUrl(value: string, endpoint: string) {
  if (/^https?:\/\//i.test(value)) return value;
  try { return new URL(value, new URL(endpoint).origin).toString(); } catch { return value; }
}

async function parseRestError(response: Response, apiKey: string) {
  const raw = await response.text().catch(() => '');
  let detail = '';
  try {
    const parsed = JSON.parse(raw) as {message?: string; error?: string | {message?: string}};
    detail = typeof parsed.error === 'string' ? parsed.error : parsed.error?.message ?? parsed.message ?? '';
  } catch { detail = raw.trim().slice(0, 200); }
  detail = redactSecret(detail, apiKey);
  if (response.status === 401 || response.status === 403) {
    return new AiToEarnError('AiToEarn 鉴权失败：请检查 API Key 是否有效、是否已过期或被删除');
  }
  if (response.status === 404) {
    return new AiToEarnError('AiToEarn REST 接口不存在（404）：请检查端点是否为 /api/unified/mcp，或自部署版本是否包含该接口');
  }
  return new AiToEarnError(`AiToEarn REST 请求失败（${response.status}）${detail ? `：${detail}` : ''}`);
}

function unwrapEnvelope(payload: unknown) {
  if (!payload || typeof payload !== 'object') return payload;
  const row = payload as Record<string, unknown>;
  if ('data' in row && (typeof row.code === 'number' || typeof row.message === 'string')) return row.data;
  return payload;
}

async function restFetch(url: string, init: RequestInit, endpoint: string, apiKey: string, timeoutMs: number, fetcher: McpFetcher) {
  let response: Response;
  try {
    response = await fetcher(url, {...init, signal: AbortSignal.timeout(timeoutMs)});
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'TimeoutError' || name === 'AbortError') {
      throw new AiToEarnError(`AiToEarn 请求超时（${timeoutMs}ms）：请检查地址、网络或本地容器是否已启动`);
    }
    throw new AiToEarnError(`无法连接 AiToEarn（${endpoint}）：请检查服务是否已启动、地址是否正确`);
  }
  if (!response.ok) throw await parseRestError(response, apiKey);
  return response;
}

async function restJson(method: 'GET' | 'POST', url: string, body: unknown, endpoint: string, apiKey: string, timeoutMs: number, fetcher: McpFetcher) {
  const response = await restFetch(url, {
    method,
    headers: headers(apiKey, body !== undefined),
    ...(body !== undefined ? {body: JSON.stringify(body)} : {}),
  }, endpoint, apiKey, timeoutMs, fetcher);
  const text = await response.text();
  if (!text.trim()) return null;
  try { return unwrapEnvelope(JSON.parse(text)); }
  catch { throw new AiToEarnError('AiToEarn 返回了无法解析的 REST 响应'); }
}

export async function fetchAiToEarnAccounts(
  settings: {endpoint: string; apiKey: string},
  deps: AiToEarnDependencies = {},
): Promise<AiToEarnAccount[]> {
  const fetcher = deps.fetcher ?? fetch;
  const timeoutMs = deps.timeoutMs ?? 20_000;
  const base = apiBaseFromEndpoint(settings.endpoint);
  const payload = await restJson('GET', `${base}/v2/channels/accounts`, undefined, settings.endpoint, settings.apiKey, timeoutMs, fetcher);
  const list = Array.isArray(payload)
    ? payload
    : Array.isArray((payload as {list?: unknown})?.list)
      ? (payload as {list: unknown[]}).list
      : [];
  return list.flatMap(item => {
    if (!item || typeof item !== 'object') return [];
    const row = item as Record<string, unknown>;
    const id = typeof row.id === 'string' ? row.id : typeof row._id === 'string' ? row._id : '';
    if (!id) return [];
    const platform = typeof row.type === 'string' ? row.type : typeof row.platform === 'string' ? row.platform : '';
    const nickname = typeof row.nickname === 'string' && row.nickname.trim()
      ? row.nickname.trim()
      : typeof row.account === 'string' ? row.account.trim() : id;
    const uid = typeof row.uid === 'string' ? row.uid : typeof row.uid === 'number' ? String(row.uid) : '';
    return [{
      id,
      platform,
      nickname,
      uid,
      ...(typeof row.avatar === 'string' && row.avatar ? {avatar: row.avatar} : {}),
      ...(typeof row.fansCount === 'number' && Number.isFinite(row.fansCount) ? {fansCount: row.fansCount} : {}),
    }];
  });
}

export async function uploadAiToEarnAsset(
  settings: {endpoint: string; apiKey: string},
  filePath: string,
  deps: AiToEarnDependencies = {},
): Promise<{id: string; url: string}> {
  if (!path.isAbsolute(filePath)) throw new AiToEarnError('只能上传本机绝对路径的素材');
  let stat: fs.Stats;
  try { stat = fs.statSync(filePath); } catch { throw new AiToEarnError('找不到素材文件，可能已被移动或删除'); }
  if (!stat.isFile()) throw new AiToEarnError('选择的素材不是文件');
  if (stat.size <= 0) throw new AiToEarnError('素材文件为空');
  if (stat.size > MAX_UPLOAD_BYTES) throw new AiToEarnError('素材超过 1GB，MVP 暂不支持上传这么大的文件');

  const fetcher = deps.fetcher ?? fetch;
  const timeoutMs = deps.timeoutMs ?? 20_000;
  const uploadTimeoutMs = deps.uploadTimeoutMs ?? 10 * 60_000;
  const base = apiBaseFromEndpoint(settings.endpoint);
  const filename = path.basename(filePath);

  const sign = await restJson('POST', `${base}/assets/uploadSign`, {
    filename,
    size: stat.size,
    type: 'userMedia',
  }, settings.endpoint, settings.apiKey, timeoutMs, fetcher) as {id?: unknown; url?: unknown; uploadUrl?: unknown} | null;
  const id = typeof sign?.id === 'string' ? sign.id : '';
  const uploadUrl = typeof sign?.uploadUrl === 'string' ? sign.uploadUrl : '';
  if (!id || !uploadUrl) throw new AiToEarnError('AiToEarn 没有返回可用的上传地址');

  const stream = fs.createReadStream(filePath);
  const contentType = mimeTypeOf(filePath);
  try {
    await restFetch(uploadUrl, {
      method: 'PUT',
      headers: {'content-type': contentType, 'content-length': String(stat.size)},
      body: stream as unknown as BodyInit,
      duplex: 'half',
    } as RequestInit & {duplex: 'half'}, settings.endpoint, settings.apiKey, uploadTimeoutMs, fetcher);
  } catch (error) {
    stream.destroy();
    throw error;
  }

  const confirmed = await restJson('POST', `${base}/assets/${encodeURIComponent(id)}/confirm`, {id}, settings.endpoint, settings.apiKey, timeoutMs, fetcher) as {url?: unknown} | null;
  const finalUrl = typeof confirmed?.url === 'string' && confirmed.url.trim()
    ? confirmed.url.trim()
    : typeof sign?.url === 'string' ? sign.url.trim() : '';
  if (!finalUrl) throw new AiToEarnError('素材上传成功，但 AiToEarn 没有返回可访问的 URL');
  return {id, url: absoluteUrl(finalUrl, settings.endpoint)};
}
