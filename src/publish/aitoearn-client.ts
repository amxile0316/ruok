import type {PublishPlatform} from '@/workspace/handoff'

export type AiToEarnPresetId = 'local' | 'cn' | 'ai' | 'custom'

export type AiToEarnSettingsView = {
  preset: AiToEarnPresetId
  endpoint: string
  hasApiKey: boolean
  configured: boolean
  presets: Array<{id: AiToEarnPresetId; label: string; endpoint: string}>
}

export type AiToEarnCapabilities = {
  platforms: boolean
  accounts: boolean
  publish: boolean
  publishNow: boolean
  publishRecord: boolean
  works: boolean
  analytics: boolean
}

export type AiToEarnTestResult = {
  ok: true
  endpoint: string
  message: string
  toolCount: number
  tools: string[]
  capabilities: AiToEarnCapabilities
  publishTool?: string
}

export type AiToEarnAccount = {
  id: string
  platform: string
  platformName: string
  nickname: string
  uid: string
  avatar?: string
  fansCount?: number
}

export type AiToEarnAccountList = {
  accounts: AiToEarnAccount[]
  source: 'mcp' | 'rest'
}

export type AiToEarnTask = {
  id: string
  platform?: string
  accountId?: string
  status?: number
  workLink?: string
  platformWorkId?: string
  errorMsg?: string
  publishTime?: string
}

export type AiToEarnPublishPayload = {
  draftId: string
  platform: PublishPlatform
  accountId: string
  title: string
  body: string
  tags: string[]
  hook?: string
  videoPath?: string
  coverPath?: string
  immediate: boolean
  publishAt?: string
  option?: Record<string, unknown>
}

export type AiToEarnPublishResponse = {
  flowId: string
  tasks: AiToEarnTask[]
  platform: PublishPlatform
  aiPlatform: string
  accountId: string
  immediate: boolean
  mediaUrl?: string
  coverUrl?: string
  warnings?: string[]
}

export type AiToEarnStatusResponse = {
  flowId: string
  taskId?: string
  status: number | null
  statusLabel: string
  workLink?: string
  platformWorkId?: string
  publishTime?: string
  error?: string
  aiPlatform?: string
}

export const RUOK_TO_AITOEARN_PLATFORM: Record<PublishPlatform, string> = {
  xiaohongshu: 'xhs',
  douyin: 'douyin',
  shipinhao: 'wxSph',
  bilibili: 'bilibili',
  youtube: 'youtube',
  x: 'twitter',
}

const AI_PLATFORM_NAMES: Record<string, string> = {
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
}

export const aiPlatformName = (platform: string) => AI_PLATFORM_NAMES[platform] ?? platform

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, {
      ...init,
      headers: {'content-type': 'application/json', ...(init?.headers ?? {})},
    })
  } catch {
    throw new Error('无法连接 RUOK 本地服务，请确认桌面应用仍在运行')
  }
  let body: {ok?: boolean; result?: T; error?: string}
  try { body = await response.json() as {ok?: boolean; result?: T; error?: string} }
  catch { throw new Error('AiToEarn 接口返回了无法解析的响应') }
  if (!response.ok || !body.ok) throw new Error(body.error || `请求失败（${response.status}）`)
  return body.result as T
}

export const loadAiToEarnSettings = () => request<AiToEarnSettingsView>('/api/aitoearn/settings')

export const saveAiToEarnSettings = (input: {preset: AiToEarnPresetId; endpoint?: string; apiKey?: string; clearApiKey?: boolean}) =>
  request<AiToEarnSettingsView>('/api/aitoearn/settings', {method: 'PUT', body: JSON.stringify(input)})

export const testAiToEarn = () => request<AiToEarnTestResult>('/api/aitoearn/test', {method: 'POST', body: '{}'})

export const loadAiToEarnAccounts = () => request<AiToEarnAccountList>('/api/aitoearn/accounts')

export const submitAiToEarnPublish = (payload: AiToEarnPublishPayload) =>
  request<AiToEarnPublishResponse>('/api/aitoearn/publish', {method: 'POST', body: JSON.stringify(payload)})

export const refreshAiToEarnStatus = (flowId: string) =>
  request<AiToEarnStatusResponse>('/api/aitoearn/publish/status', {method: 'POST', body: JSON.stringify({flowId})})
