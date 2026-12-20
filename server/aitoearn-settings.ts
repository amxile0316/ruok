/**
 * AiToEarn 直连配置：只保存预设/端点等元数据，API Key 走 Windows DPAPI 加密存储，
 * 不写日志、不回传界面。支持本地自部署、云端 cn/ai 与自定义地址。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import platform from './platform.ts';
import {atomicJsonSync} from './file-ops.ts';
import {windowsConnectionSecretStore} from './windows-connection-secrets.ts';
import type {ConnectionSecretStore} from './connection-secrets.ts';

export type AiToEarnPresetId = 'local' | 'cn' | 'ai' | 'custom';

export const AI_TO_EARN_PRESETS: Record<AiToEarnPresetId, {label: string; endpoint: string}> = {
  local: {label: '本地自部署（Docker）', endpoint: 'http://127.0.0.1:8080/api/unified/mcp'},
  cn: {label: 'AiToEarn 中国站', endpoint: 'https://aitoearn.cn/api/unified/mcp'},
  ai: {label: 'AiToEarn 国际站', endpoint: 'https://aitoearn.ai/api/unified/mcp'},
  custom: {label: '自定义 MCP 地址', endpoint: ''},
};

export type AiToEarnSettings = {
  version: 1;
  preset: AiToEarnPresetId;
  endpoint: string;
};

export type AiToEarnSettingsView = {
  preset: AiToEarnPresetId;
  endpoint: string;
  hasApiKey: boolean;
  configured: boolean;
  presets: Array<{id: AiToEarnPresetId; label: string; endpoint: string}>;
};

export type AiToEarnSecretStore = {
  read(): Promise<string>;
  write(key: string): Promise<void>;
  remove(): Promise<void>;
};

export type AiToEarnDependencies = {
  settingsFile?: string;
  store?: AiToEarnSecretStore;
  fetcher?: typeof fetch;
  timeoutMs?: number;
  uploadTimeoutMs?: number;
};

export const aiToEarnSettingsFile = () =>
  process.env.RUOK_AITOEARN_SETTINGS_FILE || path.join(platform.standardDataRoot(), 'aitoearn-settings.json');

const isPreset = (value: unknown): value is AiToEarnPresetId =>
  typeof value === 'string' && value in AI_TO_EARN_PRESETS;

const defaultSettings = (): AiToEarnSettings => ({
  version: 1,
  preset: 'local',
  endpoint: AI_TO_EARN_PRESETS.local.endpoint,
});

function presetList() {
  return (Object.keys(AI_TO_EARN_PRESETS) as AiToEarnPresetId[]).map(id => ({
    id,
    label: AI_TO_EARN_PRESETS[id].label,
    endpoint: AI_TO_EARN_PRESETS[id].endpoint,
  }));
}

function normalizeEndpoint(value: string) {
  const raw = value.trim();
  if (!raw) throw new Error('请填写 AiToEarn MCP 地址');
  if (raw.length > 2048) throw new Error('AiToEarn MCP 地址过长');
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('AiToEarn MCP 地址不是有效 URL'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('AiToEarn MCP 只支持 http/https 地址');
  if (url.username || url.password) throw new Error('AiToEarn MCP 地址不能包含用户名或密码');
  url.hash = '';
  const loopback = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname);
  if (url.protocol === 'http:' && !loopback) {
    throw new Error('非本机地址必须使用 HTTPS，避免 API Key 以明文传输');
  }
  let pathname = url.pathname.replace(/\/+$/, '');
  if (!pathname) pathname = '/api/unified/mcp';
  url.pathname = pathname;
  return url.toString();
}

/** 解析并校验预设/自定义地址；本地与云端预设固定，自定义支持站点根地址自动补 /api/unified/mcp。 */
export function resolveAiToEarnEndpoint(input: {preset?: unknown; endpoint?: unknown}, current?: AiToEarnSettings) {
  const presetRaw = input.preset ?? current?.preset ?? 'local';
  if (!isPreset(presetRaw)) throw new Error('未知的 AiToEarn 接入预设');
  if (presetRaw !== 'custom') {
    return {preset: presetRaw, endpoint: AI_TO_EARN_PRESETS[presetRaw].endpoint} as const;
  }
  const endpointInput = typeof input.endpoint === 'string' ? input.endpoint : current?.preset === 'custom' ? current.endpoint : '';
  return {preset: 'custom' as const, endpoint: normalizeEndpoint(endpointInput)};
}

function validateApiKey(value: unknown) {
  if (typeof value !== 'string') throw new Error('API Key 必须是字符串');
  const key = value.trim();
  if (!key) throw new Error('API Key 不能为空');
  if (key.length < 8 || key.length > 4096) throw new Error('API Key 长度不正确');
  if (/\s/.test(key)) throw new Error('API Key 不能包含空格或换行');
  return key;
}

function secretStore(file: string, deps: AiToEarnDependencies): AiToEarnSecretStore {
  if (deps.store) return deps.store;
  if (process.platform !== 'win32') {
    throw new Error('当前系统尚未适配 AiToEarn 密钥保护；不会把密钥存入明文文件');
  }
  const scope = crypto.createHash('sha256').update(path.resolve(file)).digest('hex').slice(0, 16);
  const store: ConnectionSecretStore = windowsConnectionSecretStore(path.join(path.dirname(file), 'aitoearn-secrets'), scope);
  return {
    read: () => store.read('api-key' as never),
    write: key => store.write('api-key' as never, key),
    remove: () => store.remove('api-key' as never),
  };
}

export function readAiToEarnSettings(deps: AiToEarnDependencies = {}): AiToEarnSettings {
  const file = deps.settingsFile ?? aiToEarnSettingsFile();
  if (!fs.existsSync(file)) return defaultSettings();
  try {
    const stored = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<AiToEarnSettings>;
    if (stored.version !== 1 || !isPreset(stored.preset) || typeof stored.endpoint !== 'string' || !stored.endpoint.trim()) {
      throw new Error('bad settings');
    }
    const resolved = resolveAiToEarnEndpoint({preset: stored.preset, endpoint: stored.endpoint});
    return {version: 1, preset: resolved.preset, endpoint: resolved.endpoint};
  } catch {
    throw new Error('AiToEarn 配置文件损坏，请检查 aitoearn-settings.json；不会自动清除已保存的 API Key');
  }
}

export async function readAiToEarnApiKey(deps: AiToEarnDependencies = {}) {
  const file = deps.settingsFile ?? aiToEarnSettingsFile();
  try {
    return (await secretStore(file, deps).read()).trim();
  } catch (error) {
    if (deps.store) throw error;
    // 还没有保存过密钥时，DPAPI 文件不存在应视为空；其它失败交给调用方提示。
    if (error instanceof Error && /无法保护|不可用|超时/.test(error.message)) throw error;
    return '';
  }
}

export async function aiToEarnSettingsView(deps: AiToEarnDependencies = {}): Promise<AiToEarnSettingsView> {
  const settings = readAiToEarnSettings(deps);
  let hasApiKey = false;
  try { hasApiKey = Boolean(await readAiToEarnApiKey(deps)); } catch { hasApiKey = false; }
  return {
    preset: settings.preset,
    endpoint: settings.endpoint,
    hasApiKey,
    configured: Boolean(settings.endpoint && hasApiKey),
    presets: presetList(),
  };
}

export async function saveAiToEarnSettings(value: unknown, deps: AiToEarnDependencies = {}): Promise<AiToEarnSettingsView> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('AiToEarn 配置必须是对象');
  const body = value as {preset?: unknown; endpoint?: unknown; apiKey?: unknown; clearApiKey?: unknown};
  const file = deps.settingsFile ?? aiToEarnSettingsFile();
  const current = fs.existsSync(file) ? readAiToEarnSettings(deps) : undefined;
  const resolved = resolveAiToEarnEndpoint(body, current);

  // 先处理密钥，密钥保存失败就不写入新端点，避免界面出现「已切换但密钥没保存」。
  const store = secretStore(file, deps);
  if (body.clearApiKey === true) {
    await store.remove();
  } else if (typeof body.apiKey === 'string' && body.apiKey.trim()) {
    await store.write(validateApiKey(body.apiKey));
  }

  const next: AiToEarnSettings = {version: 1, preset: resolved.preset, endpoint: resolved.endpoint};
  fs.mkdirSync(path.dirname(file), {recursive: true});
  atomicJsonSync(file, next, {mode: 0o600});
  return aiToEarnSettingsView(deps);
}

export async function readAiToEarnConnection(deps: AiToEarnDependencies = {}) {
  const settings = readAiToEarnSettings(deps);
  const apiKey = await readAiToEarnApiKey(deps);
  if (!apiKey) throw new Error('还没有保存 AiToEarn API Key，请先在发布中心顶部完成连接配置');
  return {...settings, apiKey};
}
