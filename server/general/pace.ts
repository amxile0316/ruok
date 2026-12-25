/**
 * Added by the RUOK fork on 2026-12-25: 节奏机检（借鉴 Leonxlnx/cinetic 的 tempo.py 思路，MIT，
 * 未复制其代码）。用 ffmpeg 的 freezedetect 与场景切换检测找出「最弱的几秒」，
 * 让审片不再只靠抽帧目测；色彩标签检查避免把 bt2020/ntsc 素材当成 bt709 交付。
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { MachineCheck } from './review.ts';

const run = promisify(execFile);

export type StaticSpan = { start: number; end: number };

/** freezedetect 的 stderr → 静止段落。片尾没有 freeze_end 时按给定片长收尾，否则拖尾静止会漏报。 */
export function parseFreeze(stderr: string, duration?: number): StaticSpan[] {
  const spans: StaticSpan[] = [];
  let start: number | null = null;
  for (const line of stderr.split('\n')) {
    const begin = /freeze_start:\s*([\d.]+)/.exec(line);
    if (begin) { start = Number(begin[1]); continue; }
    const end = /freeze_end:\s*([\d.]+)/.exec(line);
    if (end && start !== null) {
      const stop = Number(end[1]);
      if (stop > start) spans.push({ start, end: stop });
      start = null;
    }
  }
  if (start !== null && typeof duration === 'number' && duration > start) spans.push({ start, end: duration });
  return spans;
}

/** select=gt(scene,...) + showinfo 的 stderr → 每次明显画面变化的秒数。 */
export function parseSceneCuts(stderr: string): number[] {
  return [...stderr.matchAll(/pts_time:([\d.]+)/g)]
    .map(m => Number(m[1]))
    .filter(t => Number.isFinite(t))
    .sort((a, b) => a - b);
}

export type PaceSummary = {
  weak: StaticSpan[];
  longestGap: number;
  gapStart: number;
  cuts: number;
  /** 最长间隔里真正静止的秒数：用来区分「停着不动」和「一直在动只是没有硬切」 */
  gapStill: number;
};

/** 静止段落与切镜间隔的合成结论：阈值之内的静止是允许的呼吸，不报告。 */
export function paceSummary(duration: number, spans: readonly StaticSpan[], cuts: readonly number[], options: { staticLimit?: number } = {}): PaceSummary {
  const staticLimit = options.staticLimit ?? 1.2;
  const weak = spans.filter(s => s.end - s.start >= staticLimit);
  const marks = [0, ...cuts.filter(t => t > 0 && t < duration), duration];
  let longestGap = 0, gapStart = 0;
  for (let i = 1; i < marks.length; i += 1) {
    const gap = marks[i] - marks[i - 1];
    if (gap > longestGap) { longestGap = gap; gapStart = marks[i - 1]; }
  }
  const gapEnd = gapStart + longestGap;
  const gapStill = spans.reduce((total, s) => total + Math.max(0, Math.min(s.end, gapEnd) - Math.max(s.start, gapStart)), 0);
  return { weak, longestGap, gapStart, cuts: cuts.length, gapStill };
}

const seconds = (value: number) => value.toFixed(1);

export function paceChecksFrom(summary: PaceSummary, duration: number, options: { staticLimit?: number; gapLimit?: number } = {}): MachineCheck[] {
  const staticLimit = options.staticLimit ?? 1.2;
  const gapLimit = options.gapLimit ?? 4;
  const checks: MachineCheck[] = [];
  if (summary.weak.length) {
    const detail = summary.weak.slice(0, 4).map(s => `${seconds(s.start)}–${seconds(s.end)} 秒（${seconds(s.end - s.start)} 秒）`).join('、');
    checks.push({ ok: false, text: `${summary.weak.length} 段画面静止超过 ${staticLimit} 秒：${detail}。在这些段落加一次切镜、推近或文字动效，不要整屏停着` });
  } else checks.push({ ok: true, text: `没有超过 ${staticLimit} 秒的静止画面` });
  // 间隔长不等于节奏差：匀速推近、渐变、文字动效这类连续运动不会被切镜检测算成变化，只有间隔里大半时间真的停着才算没变化。
  const still = summary.gapStill >= summary.longestGap / 2;
  const tooLong = summary.longestGap > gapLimit && duration > gapLimit * 2 && still;
  const moving = !still && summary.longestGap > gapLimit;
  checks.push({
    ok: !tooLong,
    text: `明显画面变化 ${summary.cuts} 次，最长间隔 ${seconds(summary.longestGap)} 秒（${seconds(summary.gapStart)}–${seconds(summary.gapStart + summary.longestGap)} 秒）${tooLong ? `：超过 ${gapLimit} 秒没有变化，是最该先改的一段` : ''}${moving ? '，这一段画面一直在动，只是没有硬切' : ''}`,
  });
  return checks;
}

export async function paceChecks(ffmpeg: string, video: string, duration: number): Promise<MachineCheck[]> {
  let freeze = '';
  let scenes = '';
  try {
    const frozen = await run(ffmpeg, ['-hide_banner', '-nostats', '-i', video, '-vf', 'freezedetect=n=-50dB:d=0.5', '-an', '-f', 'null', '-'], { maxBuffer: 32 << 20 });
    freeze = frozen.stderr;
  } catch { throw new Error('静止画面检测未完成，请检查媒体工具后重试，无需智能体返工'); }
  try {
    const changed = await run(ffmpeg, ['-hide_banner', '-nostats', '-i', video, '-vf', "select='gt(scene,0.1)',showinfo", '-an', '-f', 'null', '-'], { maxBuffer: 32 << 20 });
    scenes = changed.stderr;
  } catch { throw new Error('画面变化检测未完成，请检查媒体工具后重试，无需智能体返工'); }
  return paceChecksFrom(paceSummary(duration, parseFreeze(freeze, duration), parseSceneCuts(scenes)), duration);
}

export type VideoTags = { codec_name?: string; pix_fmt?: string; color_space?: string; color_transfer?: string; color_primaries?: string };

/** 未标注按 bt709 处理（本机编码器常省略标签）；标成别的色彩空间就必须修，否则手机端会偏色。 */
export function colorTagCheck(video: VideoTags | undefined): MachineCheck | null {
  if (!video || video.codec_name !== 'h264') return null;
  const space = video.color_space?.trim();
  const wrong = space && space !== 'bt709' && space !== 'unknown';
  const tags = `${video.pix_fmt || '?'} / ${space || '未标注'}`;
  return wrong
    ? { ok: false, text: `色彩空间是 ${space}（${tags}），交付应为 bt709：导出加 -color_primaries bt709 -color_trc bt709 -colorspace bt709` }
    : { ok: true, text: `色彩标签 ${tags}${space ? '' : '（按 bt709 处理）'}` };
}
