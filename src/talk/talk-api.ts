/**
 * 口播落轨的页面侧接口：POST /api/talk/place。回应沿用 {ok, result} / {ok:false, error}。
 */
import {GeneralApiError} from '../general/general-api'
import type {TalkPlaceCaption, TalkPlaceSegment} from '../../shared/talk'

export type TalkPlaceStyle = {fontSize: number; position: 'bottom' | 'middle'}
export type TalkPlaceInput = {
  projectId: string
  mediaId: string
  style: TalkPlaceStyle
  title?: string
  segments: TalkPlaceSegment[]
  captions: TalkPlaceCaption[]
}
export type TalkPlaceResult = {
  projectId: string
  projectName: string
  n: number
  duration: number
  kept: number
  captions: number
  videoUrl: string
  posterUrl: string
  layersUrl: string
}

export async function placeTalk(input: TalkPlaceInput): Promise<TalkPlaceResult> {
  let response: Response
  try {
    response = await fetch('/api/talk/place', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(input),
      cache: 'no-store',
    })
  } catch {
    throw new GeneralApiError('连不上本机服务，落轨没有开始', 0)
  }
  let data: unknown
  try { data = await response.json() } catch { data = undefined }
  const envelope = (data && typeof data === 'object' ? data : {}) as {ok?: boolean; result?: TalkPlaceResult; error?: string}
  if (!response.ok || envelope.ok === false || !envelope.result) {
    throw new GeneralApiError(envelope.error || `落轨失败（${response.status}）`, response.status)
  }
  return envelope.result
}

/** 素材转写：引擎在安装包里，模型按需下载。 */
export type TalkAsrDownload = {state: 'idle' | 'downloading' | 'ready' | 'error'; received: number; total: number; error: string | null}
export type TalkAsrStatus = {
  engine: boolean
  enginePath: string | null
  model: boolean
  modelSource: 'bundled' | 'cache' | 'none'
  modelPath: string
  modelBytes: number
  modelTotal: number
  download: TalkAsrDownload
}
export type TalkTranscribeResult = {srt: string; text: string; duration: number; sentences: number; engine: string}

async function asrEnvelope<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api/talk/asr${path}`, {cache: 'no-store', ...init})
  } catch {
    throw new GeneralApiError('连不上本机服务，转写没有开始', 0)
  }
  let data: unknown
  try { data = await response.json() } catch { data = undefined }
  const envelope = (data && typeof data === 'object' ? data : {}) as {ok?: boolean; result?: T; error?: string}
  if (!response.ok || envelope.ok === false || !envelope.result) {
    throw new GeneralApiError(envelope.error || `转写失败（${response.status}）`, response.status)
  }
  return envelope.result
}

export const asrStatus = () => asrEnvelope<TalkAsrStatus>('')
export const startAsrModelDownload = () => asrEnvelope<TalkAsrDownload>('/model', {method: 'POST'})

/** 直接把素材字节推给本机服务，不经过工程；服务端转完就删临时文件。 */
export function transcribeMediaFile(file: File): Promise<TalkTranscribeResult> {
  return asrEnvelope<TalkTranscribeResult>('/transcribe', {
    method: 'POST',
    headers: {'Content-Type': 'application/octet-stream', 'X-Ruok-Name': encodeURIComponent(file.name)},
    body: file,
  })
}
