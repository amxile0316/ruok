/**
 * 视觉自检 v1：出片后用包里的 ffmpeg 抽几帧，只看几何——空白帧、文字贴边出画、上下两段文字黏在一起（字幕压到大字）。
 *
 * 为什么不交给模型看图：本机接通的是 chat 协议的文字模型，看图能力没有可验证的通道；
 * 而这几类硬伤都能直接用像素算出来，确定、免费、离线，还不用给安装包加依赖。
 * 判出问题只写进结果与 versions/vN/visual-check.json，绝不阻断出片。
 */
import {spawn} from 'node:child_process';
import {ffmpegPath} from './kit-env.ts';
import type {Film2} from './layers.ts';

export type VisualIssue = { kind: 'blank' | 'edge' | 'overlap' | 'tight'; time: number; detail: string };
export type FilmFrame = { width: number; height: number; pixels: Buffer };
export type VisualCheck = { frames: number; times: number[]; issues: VisualIssue[]; skipped?: string };
export type FrameSampler = (video: string, time: number, portrait: boolean) => Promise<FilmFrame>;

/** 抽帧的短边像素数：够分清文字块，一帧又只有一两百 KB。 */
const SHORT = 360;
/** 亮像素阈值：页面背景 #0b0d10（≈14），副题 #a8b0ba（≈175），大字 #f5f6f7（≈245）。 */
const BRIGHT = 140;
/** 字幕底边离画面下沿的距离（短边的比例），与 kit/web/text.js 一致：边距 7%，字幕再抬到 1.4 倍。 */
const CAPTION_BOTTOM = 0.098;
/** 字幕离上沿的距离：那里不抬 1.4 倍。 */
const CAPTION_TOP = 0.07;
/** 字幕块高过短边的 20%：这一块已经从字幕长到上面的文字里去了。 */
const CAPTION_TALL = 0.2;
/** 字幕块离上一块文字不足短边的 1.2%：挤在一起。 */
const GAP_TIGHT = 0.012;
/** 认字幕块的位置容差：短边的 2%。 */
const NEAR = 0.02;
/** 外框 2% 内出现文字：贴边，再挤就出画。 */
const EDGE = 0.02;
/** 亮像素占比低于万分之四：画面基本是空的。 */
const BLANK = 0.0004;

/** 抽帧时间点：每个整屏页面在动画稳住之后取一处、换场之前再取一处，最多 5 帧。 */
export function sampleTimes(film: Pick<Film2, 'picture' | 'duration'>): number[] {
  const times: number[] = [];
  const clips = [...film.picture].sort((left, right) => left.start - right.start);
  for (const clip of clips) {
    const span = Math.max(0, clip.end - clip.start);
    if (span < 0.2) continue;
    const settle = Math.min(1.3, span * 0.5);
    const late = Math.max(settle + 0.05, span * 0.85);
    for (const offset of [settle, late]) {
      const time = Math.round(Math.min(clip.start + offset, Math.max(clip.start, clip.end - 0.02), film.duration - 0.02) * 100) / 100;
      if (time <= clip.start) continue;
      if (times.some(item => Math.abs(item - time) < 0.35)) continue;
      times.push(time);
    }
    if (times.length >= 5) break;
  }
  return times.slice(0, 5);
}

/** 字幕按 place 落在哪一行：下排靠在字幕底边，上排靠在上边距，其余居中。 */
function anchorY(place: string, height: number, short: number): number {
  if (place === 'bottom' || place.startsWith('lower')) return height - CAPTION_BOTTOM * short;
  if (place === 'top' || place.startsWith('upper')) return CAPTION_TOP * short;
  return height / 2;
}
const topAnchored = (place: string) => place === 'top' || place.startsWith('upper');

/**
 * 一帧的硬伤：全黑、贴边、字幕压到大字。anchors 是这一帧该有的字幕位置（film.json 的 text.place），
 * 没有字幕就不猜，只查空白与贴边。纯几何，同样的像素永远同样的结论。
 */
export function analyzeFrame(frame: FilmFrame, time: number, anchors: readonly string[] = []): VisualIssue[] {
  const { width, height, pixels } = frame;
  if (!width || !height || pixels.length !== width * height) return [{ kind: 'blank', time, detail: '这一帧的像素数据不完整，读不出画面' }];
  const short = Math.min(width, height);
  const rows = new Uint32Array(height);
  const columns = new Uint32Array(width);
  let bright = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (pixels[y * width + x] >= BRIGHT) {
        rows[y] += 1;
        columns[x] += 1;
        bright += 1;
      }
    }
  }
  if (bright / (width * height) < BLANK) return [{ kind: 'blank', time, detail: '这一帧几乎只有背景，页面可能没画出来' }];
  const issues: VisualIssue[] = [];
  const edge = Math.max(2, Math.round(short * EDGE));
  const atRow = [rows.subarray(0, edge), rows.subarray(height - edge)].some(band => band.some(count => count > 0));
  const atColumn = [columns.subarray(0, edge), columns.subarray(width - edge)].some(band => band.some(count => count > 0));
  if (atRow || atColumn) issues.push({ kind: 'edge', time, detail: `文字贴到了画面${atRow ? '上下' : '左右'}边上（留白不足 ${Math.round(EDGE * 100)}%），可能已经出画或被裁` });
  // 行方向的文字块：紧挨着的亮行算一块（隔开一行就分开，两行字幕之间本来就有行距）
  const blocks: { top: number; bottom: number }[] = [];
  for (let y = 0; y < height; y += 1) {
    if (!rows[y]) continue;
    const last = blocks.at(-1);
    if (last && y - last.bottom === 1) last.bottom = y;
    else blocks.push({ top: y, bottom: y });
  }
  const near = Math.round(short * NEAR);
  const tall = Math.round(short * CAPTION_TALL);
  const tight = Math.max(2, Math.round(short * GAP_TIGHT));
  const seen = new Set<string>();
  for (const place of anchors) {
    const y = anchorY(place, height, short);
    // 下排的字幕块底边压在字幕基线上，上排的顶边压在上边距上
    const block = blocks.find(item => topAnchored(place) ? Math.abs(item.top - y) <= near : place === 'center' || place === 'left' || place === 'right' ? Math.abs((item.top + item.bottom) / 2 - y) <= near * 2 : Math.abs(item.bottom - y) <= near);
    if (!block) continue;
    const key = `${block.top}-${block.bottom}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const span = block.bottom - block.top + 1;
    if (span > tall) issues.push({ kind: 'overlap', time, detail: `字幕那一块高 ${Math.round(span / short * 100)}%（短边），已经和上面的文字连成一片，多半压住了大字` });
    const index = blocks.indexOf(block);
    if (index > 0) {
      const gap = Math.max(0, block.top - blocks[index - 1].bottom - 1);
      if (gap < tight) issues.push({ kind: 'tight', time, detail: `字幕离上面的文字只隔 ${gap} 像素（短边的 ${(gap / short * 100).toFixed(1)}%），挤在一起了` });
    }
  }
  return issues;
}

/** 抽一帧并缩成短边 360 的灰度图：rawvideo 一字节一个亮度，不用图片库。 */
function grab(ffmpeg: string, video: string, time: number, portrait: boolean): Promise<FilmFrame> {
  return new Promise((resolve, reject) => {
    const scale = portrait ? `scale=${SHORT}:-2` : `scale=-2:${SHORT}`;
    const child = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-ss', time.toFixed(3), '-i', video, '-frames:v', '1', '-vf', scale, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (text: string) => { stderr = (stderr + text).slice(-2000); });
    child.once('error', reject);
    child.once('close', code => {
      const pixels = Buffer.concat(chunks);
      if (code !== 0 || !pixels.length) return reject(Error(stderr.trim() || `ffmpeg 退出码 ${code}`));
      // 短边固定 360（-2 保证另一边是偶数），另一边按抽到的字节数还原
      if (pixels.length % SHORT !== 0) return reject(Error('抽帧数据不完整'));
      const other = pixels.length / SHORT;
      if (!other) return reject(Error('抽帧数据不完整'));
      resolve(portrait ? { width: SHORT, height: other, pixels } : { width: other, height: SHORT, pixels });
    });
  });
}

/**
 * 视觉自检：抽 3–5 帧逐帧判硬伤。抽不出帧（没有 ffmpeg、片子里没画面）时给中文原因，绝不抛错。
 * sample 只在测试里注入，真跑一律用包里的 ffmpeg。
 */
export async function visualCheck(video: string, film: Pick<Film2, 'width' | 'height' | 'picture' | 'duration' | 'text'>, deps: { sample?: FrameSampler; ffmpeg?: string } = {}): Promise<VisualCheck> {
  const portrait = film.height >= film.width;
  const times = sampleTimes(film);
  if (!times.length) return { frames: 0, times: [], issues: [], skipped: '这条片子没有整屏画面，没有可查的帧' };
  const sample = deps.sample ?? ((file: string, time: number, isPortrait: boolean) => grab(deps.ffmpeg ?? ffmpegPath(), file, time, isPortrait));
  const checked: number[] = [];
  const issues: VisualIssue[] = [];
  let firstError = '';
  for (const time of times) {
    let frame: FilmFrame;
    try {
      frame = await sample(video, time, portrait);
    } catch (error) {
      firstError = firstError || (error instanceof Error ? error.message : String(error));
      continue;
    }
    checked.push(time);
    // 这一帧该出现在哪些位置的字幕：只按这些位置去认字幕块，没有字幕就不猜
    const anchors = film.text.filter(item => time >= item.start && time < item.end).map(item => item.place);
    issues.push(...analyzeFrame(frame, time, anchors));
  }
  if (!checked.length) return { frames: 0, times: [], issues: [], skipped: `抽帧失败，这次没做视觉自检：${firstError || '原因不明'}` };
  return { frames: checked.length, times: checked, issues, ...(checked.length < times.length ? { skipped: `${times.length - checked.length} 帧没抽出来，自检不完整：${firstError}` } : {}) };
}