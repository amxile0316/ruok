/**
 * 口播 ASR：把素材转成带时间的逐字稿。
 *
 * 引擎复用 RUOK 安装包里已经带着的 whisper.cpp（OpenScreen 的 whisper-stt-server），
 * 所以不增加安装包体积；模型单独按需下载，下完校验 SHA-256 再改名，不留半截文件。
 * 转出的结果是 SRT，直接喂给 shared/talk.ts 的 parseTranscript，句子自带真实时间。
 */
import {execFile,spawn,type ChildProcess} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {createServer} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {createWriteStream} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {buildSrt,type TalkSentence} from '../shared/talk.ts';
import {ffmpegPath,ffprobePath} from './general/kit-env.ts';
import {sendJson} from './http.ts';
import {removeWithRetrySync} from './file-ops.ts';

const exec = promisify(execFile);
const REPO_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)), '..');
/** whisper.cpp 的引擎在安装包里跟 OpenScreen 放在一起。 */
const ENGINE_RELATIVE = path.join('openscreen','resources','electron','native','bin','win32-x64','whisper-stt-server.exe');
export const MODEL_FILE = 'ggml-small-q8_0.bin';
/** 与 OpenScreen 的 modelManager 同一版本、同一摘要，两边下的模型可以互认。 */
const MODEL_REVISION = '5359861c739e955e79d9a303bcbc70fb988958b1';
export const MODEL_SHA256 = '49c8fb02b65e6049d5fa6c04f81f53b867b5ec9540406812c643f177317f779f';
export const MODEL_BYTES = 264_464_607;
/** 官方源在国内经常连不上，默认按「官方 → hf-mirror 镜像」的顺序试；RUOK_WHISPER_MODEL_URL 可整个换掉。 */
export const MODEL_URLS = [
  `https://huggingface.co/ggerganov/whisper.cpp/resolve/${MODEL_REVISION}/${MODEL_FILE}`,
  `https://hf-mirror.com/ggerganov/whisper.cpp/resolve/${MODEL_REVISION}/${MODEL_FILE}`,
];
/** 一段音频切多大再送进引擎：整段送进去会撞上 280 秒的请求上限。 */
export const CHUNK_SECONDS = 120;
const REQUEST_TIMEOUT_MS = 280_000;
const IDLE_SHUTDOWN_MS = 120_000;

/** 引擎候选路径：环境变量优先，其次安装包的运行库，最后是本地准备出来的 runtime-payload。 */
export function whisperBinaryCandidates(env: NodeJS.ProcessEnv = process.env): string[] {
  const out: string[] = [];
  if (env.RUOK_WHISPER_BIN) out.push(env.RUOK_WHISPER_BIN);
  if (env.OPENSCREEN_BIN) out.push(path.join(path.dirname(env.OPENSCREEN_BIN),'resources','electron','native','bin','win32-x64','whisper-stt-server.exe'));
  out.push(path.join(REPO_ROOT,'..','runtime-payload',ENGINE_RELATIVE));
  return [...new Set(out)];
}

export function whisperBinary(env: NodeJS.ProcessEnv = process.env): string | null {
  for (const candidate of whisperBinaryCandidates(env)) {
    try { if (fs.statSync(candidate).isFile()) return candidate } catch { /* 下一个候选 */ }
  }
  return null;
}

/** 模型目录：跟 OpenScreen 共用一个路径，谁先下载另一边都省一次 264 MB。 */
export function asrModelDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.RUOK_ASR_DIR) return env.RUOK_ASR_DIR;
  const profile = env.OPENSCREEN_USER_DATA_DIR?.trim();
  return profile ? path.join(profile,'stt-models') : path.join(REPO_ROOT,'.build','asr-models');
}

/** 下载落点（也是没内置模型时的读取位置）。 */
export function asrModelPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(asrModelDir(env),'whisper-ggml',MODEL_FILE);
}

/** 随安装包一起装进来的模型：装好就能转写，不需要联网。 */
export function bundledModelPath(env: NodeJS.ProcessEnv = process.env): string | null {
  const candidates = [
    ...(env.RUOK_WHISPER_MODEL ? [env.RUOK_WHISPER_MODEL] : []),
    path.join(REPO_ROOT,'..','runtime-payload','asr','whisper-ggml',MODEL_FILE),
  ];
  for (const candidate of candidates) {
    if (modelBytesAt(candidate) > 0) return candidate;
  }
  return null;
}

/** 转写实际用哪份模型：内置优先，其次才是下载到本地的。 */
export function asrActiveModel(env: NodeJS.ProcessEnv = process.env): {path: string; source: 'bundled' | 'cache' | 'none'} {
  const bundled = bundledModelPath(env);
  if (bundled) return {path: bundled,source: 'bundled'};
  const cached = asrModelPath(env);
  return modelBytesAt(cached) > 0 ? {path: cached,source: 'cache'} : {path: cached,source: 'none'};
}

export type AsrDownload = {state: 'idle' | 'downloading' | 'ready' | 'error'; received: number; total: number; error: string | null};
export type AsrStatus = {
  engine: boolean;
  enginePath: string | null;
  model: boolean;
  /** bundled = 随安装包内置；cache = 之前下载到本机；none = 还没有。 */
  modelSource: 'bundled' | 'cache' | 'none';
  modelPath: string;
  modelBytes: number;
  modelTotal: number;
  download: AsrDownload;
};

const download: AsrDownload = {state: 'idle', received: 0, total: MODEL_BYTES, error: null};

function modelBytesAt(file: string): number {
  try { const stat = fs.statSync(file); return stat.isFile() ? stat.size : 0 } catch { return 0 }
}

export function asrStatus(env: NodeJS.ProcessEnv = process.env): AsrStatus {
  const binary = whisperBinary(env);
  const active = asrActiveModel(env);
  return {
    engine: Boolean(binary), enginePath: binary,
    model: active.source !== 'none', modelSource: active.source,
    modelPath: active.path, modelBytes: modelBytesAt(active.path), modelTotal: MODEL_BYTES,
    download: {...download},
  };
}

/** 下载模型。已经在下的不重复启动；内置模型直接算就绪。下完校验摘要，对不上就删掉重来。 */
export function startModelDownload(env: NodeJS.ProcessEnv = process.env): AsrDownload {
  if (download.state === 'downloading') return {...download};
  const bundled = bundledModelPath(env);
  if (bundled) { download.state = 'ready'; download.received = modelBytesAt(bundled); return {...download} }
  const target = asrModelPath(env);
  if (modelBytesAt(target) > 0) { download.state = 'ready'; download.received = modelBytesAt(target); return {...download} }
  download.state = 'downloading'; download.received = 0; download.total = MODEL_BYTES; download.error = null;
  void (async () => {
    fs.mkdirSync(path.dirname(target),{recursive:true});
    const partial = `${target}.partial`;
    const urls = env.RUOK_WHISPER_MODEL_URL ? [env.RUOK_WHISPER_MODEL_URL] : MODEL_URLS;
    const failures: string[] = [];
    for (const url of urls) {
      try {
        await downloadOnce(url,partial,target);
        download.state = 'ready';
        return;
      } catch (error) {
        failures.push(`${new URL(url).host}：${error instanceof Error ? error.message : String(error)}`);
        download.received = 0;
        removeWithRetrySync(partial,{force: true});
      }
    }
    download.state = 'error';
    download.error = `模型下载失败，已换过 ${urls.length} 个源。${failures.join('；')}`;
  })();
  return {...download};
}

/** 一个源下一次：边写边算摘要，写完校验，通过才改名成正式文件。 */
async function downloadOnce(url: string,partial: string,target: string): Promise<void> {
  // 不设整体超时：AbortSignal 会把正在读的 264 MB 响应体一起掐掉。
  const response = await fetch(url,{headers: {'user-agent': 'ruok-asr'}});
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
  download.total = Number(response.headers.get('content-length')) || MODEL_BYTES;
  const hash = crypto.createHash('sha256');
  const out = createWriteStream(partial);
  const reader = response.body.getReader();
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      hash.update(chunk);
      download.received += chunk.length;
      if (!out.write(chunk)) await new Promise<void>(resolve => out.once('drain',() => resolve()));
    }
  } finally {
    await new Promise<void>(resolve => { out.end(() => resolve()) });
  }
  const digest = hash.digest('hex');
  if (digest.toLowerCase() !== MODEL_SHA256.toLowerCase()) {
    throw new Error(`校验不通过（期望 ${MODEL_SHA256.slice(0,12)}…，实际 ${digest.slice(0,12)}…）`);
  }
  fs.renameSync(partial,target);
}

type WhisperProcess = {process: ChildProcess | null; port: number | null; model: string; idle: NodeJS.Timeout | null; stderr: string};
const whisper: WhisperProcess = {process: null,port: null,model: '',idle: null,stderr: ''};
// 服务进程退出时把引擎一起带走，别在用户机器上留下孤立进程。
process.once('exit',() => { whisper.process?.kill() });

function pickPort(): Promise<number> {
  return new Promise((resolve,reject) => {
    const probe = createServer();
    probe.unref();
    probe.on('error',reject);
    probe.listen(0,'127.0.0.1',() => {
      const address = probe.address();
      if (!address || typeof address === 'string') { probe.close(); reject(new Error('找不到空闲端口')); return }
      probe.close(() => resolve(address.port));
    });
  });
}

async function pollReady(port: number, alive: () => boolean): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (!alive()) throw new Error(`语音引擎启动失败：${whisper.stderr.slice(-400) || '进程已退出'}`);
    try {
      const response = await fetch(`http://127.0.0.1:${port}`,{signal: AbortSignal.timeout(2_000)});
      if (response.ok) return;
    } catch { /* 还没起来 */ }
    await new Promise(resolve => setTimeout(resolve,250));
  }
  throw new Error('语音引擎 30 秒内没有响应');
}

function touchIdle() {
  if (whisper.idle) clearTimeout(whisper.idle);
  whisper.idle = setTimeout(() => { void stopWhisper() },IDLE_SHUTDOWN_MS);
  whisper.idle.unref?.();
}

async function stopWhisper(): Promise<void> {
  if (whisper.idle) { clearTimeout(whisper.idle); whisper.idle = null }
  const child = whisper.process;
  whisper.process = null; whisper.port = null; whisper.model = '';
  if (!child) return;
  await new Promise<void>(resolve => {
    child.once('exit',() => resolve());
    child.kill();
    setTimeout(resolve,3_000).unref?.();
  });
}

async function ensureWhisper(modelPath: string): Promise<number> {
  if (whisper.process && whisper.port && whisper.model === modelPath) { touchIdle(); return whisper.port }
  await stopWhisper();
  const binary = whisperBinary();
  if (!binary) throw Object.assign(new Error('本机找不到语音引擎：只有安装版内置了 whisper，源码运行需要先准备运行库'),{status: 503});
  if (modelBytesAt(modelPath) <= 0) throw Object.assign(new Error('还没下载语音模型'),{status: 409,needModel: true});
  const port = await pickPort();
  whisper.stderr = '';
  const child = spawn(binary,['--model',modelPath,'--port',String(port),'--host','127.0.0.1','--threads',String(Math.max(1,Math.min(8,os.cpus().length)))],{stdio: ['ignore','ignore','pipe']});
  child.stderr?.on('data',chunk => { whisper.stderr = (whisper.stderr + String(chunk)).slice(-4_000) });
  child.once('exit',() => { if (whisper.process === child) { whisper.process = null; whisper.port = null; whisper.model = '' } });
  whisper.process = child; whisper.port = port; whisper.model = modelPath;
  await pollReady(port,() => whisper.process === child);
  touchIdle();
  return port;
}

type EngineSegment = {text?: string; start?: number | string; end?: number | string};

async function infer(port: number,wav: string): Promise<EngineSegment[]> {
  const form = new FormData();
  form.set('file',new Blob([await fs.promises.readFile(wav)],{type: 'audio/wav'}),path.basename(wav));
  form.set('response_format','verbose_json');
  form.set('language','auto');
  const response = await fetch(`http://127.0.0.1:${port}/inference`,{method: 'POST',body: form,signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)});
  if (!response.ok) throw new Error(`语音引擎返回 HTTP ${response.status}：${(await response.text()).slice(0,300)}`);
  const payload = (await response.json()) as {segments?: EngineSegment[]};
  touchIdle();
  return payload.segments || [];
}

const toSeconds = (value: number | string | undefined,fallback: number) => {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n : fallback;
};

/** 把引擎给的分段转成口播页用的句子，`offset` 是这一段在原素材里的起点。 */
export function segmentsToSentences(segments: readonly EngineSegment[],offset = 0): TalkSentence[] {
  return segments
    .map((segment,index) => {
      const text = String(segment.text || '').trim();
      const start = offset + toSeconds(segment.start,0);
      const end = offset + toSeconds(segment.end,start + 0.5);
      return {id: `asr-${offset}-${index + 1}`,text,keep: true,start: +start.toFixed(3),end: +Math.max(start + 0.2,end).toFixed(3)};
    })
    .filter(sentence => sentence.text.length > 0);
}

/** 按时长切块：每块不超过 CHUNK_SECONDS，返回每块的预计起点。 */
export function chunkPlan(duration: number): number[] {
  const blocks = Math.max(1,Math.ceil(duration / CHUNK_SECONDS));
  return Array.from({length: blocks},(_,index) => index * CHUNK_SECONDS);
}

async function probeSeconds(file: string): Promise<number> {
  const {stdout} = await exec(ffprobePath(),['-v','error','-show_entries','format=duration','-of','csv=p=0',file],{maxBuffer: 1 << 20});
  const seconds = Number(String(stdout).trim());
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
}

export type TalkTranscribeResult = {srt: string; text: string; duration: number; sentences: number; engine: string};

/** 素材 → 逐字稿。中间音频、切片都写在临时目录，结束后一起删掉。 */
export async function transcribeMedia(input: string): Promise<TalkTranscribeResult> {
  const binary = whisperBinary();
  if (!binary) throw Object.assign(new Error('本机找不到语音引擎：只有安装版内置了 whisper，源码运行需要先准备运行库'),{status: 503});
  const active = asrActiveModel();
  if (active.source === 'none') throw Object.assign(new Error('还没下载语音模型（约 264 MB）'),{status: 409,needModel: true});
  const modelPath = active.path;
  const work = fs.mkdtempSync(path.join(os.tmpdir(),'ruok-asr-'));
  try {
    const wav = path.join(work,'source.wav');
    await exec(ffmpegPath(),['-hide_banner','-loglevel','error','-y','-i',input,'-vn','-ac','1','-ar','16000','-c:a','pcm_s16le',wav],{maxBuffer: 16 << 20});
    const duration = await probeSeconds(input) || await probeSeconds(wav);
    if (!duration) throw Object.assign(new Error('读不出这段素材的时长'),{status: 415});
    const blocks = chunkPlan(duration);
    let slices = [wav];
    if (blocks.length > 1) {
      const pattern = path.join(work,'chunk-%04d.wav');
      await exec(ffmpegPath(),['-hide_banner','-loglevel','error','-y','-i',wav,'-f','segment','-segment_time',String(CHUNK_SECONDS),'-reset_timestamps','1',pattern],{maxBuffer: 16 << 20});
      slices = fs.readdirSync(work).filter(name => name.startsWith('chunk-')).sort().map(name => path.join(work,name));
      if (!slices.length) throw new Error('音频切块失败');
    }
    const port = await ensureWhisper(modelPath);
    const sentences: TalkSentence[] = [];
    for (const [index,slice] of slices.entries()) {
      sentences.push(...segmentsToSentences(await infer(port,slice),index * CHUNK_SECONDS));
    }
    if (!sentences.length) throw Object.assign(new Error('这段素材里没有识别到说话声'),{status: 422});
    return {
      srt: buildSrt(sentences),
      text: sentences.map(sentence => sentence.text).join('\n'),
      duration: +duration.toFixed(3),
      sentences: sentences.length,
      engine: 'whisper.cpp',
    };
  } finally {
    removeWithRetrySync(work,{recursive: true,force: true});
  }
}

/** 把上传的字节流落成临时文件，供 ffmpeg 读取。 */
function saveUpload(req: IncomingMessage,file: string): Promise<void> {
  return new Promise((resolve,reject) => {
    const out = createWriteStream(file);
    req.on('error',reject);
    out.once('error',reject);
    out.once('finish',() => resolve());
    req.pipe(out);
  });
}

/** /api/talk/asr：状态、下载模型、转写三个动作。 */
export async function handleTalkAsr(req: IncomingMessage,res: ServerResponse) {
  const url = new URL(req.url || '/','http://local');
  try {
    if (url.pathname === '/' || url.pathname === '') {
      return sendJson(res,200,{ok: true,result: asrStatus()});
    }
    if (url.pathname === '/model' && req.method === 'POST') {
      return sendJson(res,202,{ok: true,result: startModelDownload()});
    }
    if (url.pathname === '/transcribe' && req.method === 'POST') {
      const work = fs.mkdtempSync(path.join(os.tmpdir(),'ruok-asr-upload-'));
      const target = path.join(work,'source');
      try {
        await saveUpload(req,target);
        if (!modelBytesAt(target)) throw Object.assign(new Error('上传的素材是空的'),{status: 400});
        return sendJson(res,200,{ok: true,result: await transcribeMedia(target)});
      } finally {
        removeWithRetrySync(work,{recursive: true,force: true});
      }
    }
    return sendJson(res,404,{ok: false,error: '口播转写没有这个接口'});
  } catch (error) {
    const status = (error as {status?: number}).status || 500;
    return sendJson(res,status,{ok: false,error: error instanceof Error ? error.message : String(error),needModel: Boolean((error as {needModel?: boolean}).needModel)});
  }
}