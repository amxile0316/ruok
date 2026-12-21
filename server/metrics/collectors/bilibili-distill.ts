/**
 * Added by the RUOK fork on 2026-12-22: B 站对标 UP 主蒸馏与爆款榜（多平台对标蒸馏）。
 *
 * 复用 bilibili.ts 的公开接口（wbi 签名的空间作品列表 + 单作品 view + 粉丝数），只读公开数据、不带登录态：
 * - UP 主最近作品：x/space/wbi/arc/search 取 BV 号，再逐个取 view 拿到时长、播放、点赞、评论；
 * - 蒸馏复用 youtube-distill.ts 的纯计算：时长分档播放中位数、标题句式、标题高频词；
 * - 爆款榜跨 UP 主按播放排序，附相对本 UP 主播放中位数的倍数；
 * - 单个 UP 主失败只记警告，全部失败才抛中文错误；不抓登录态内容，也不走第三方数据服务。
 */
import { remoteText, type HttpText } from './http.ts';
import { bilibiliAccountRefs, bilibiliFollowers, bilibiliWorkStats } from './bilibili.ts';
import {
  MAX_DISTILL_CHANNELS,
  MAX_VIRAL_VIDEOS,
  bucketOf,
  distillVideos,
  type ChannelDistillation,
  type DistillResult,
  type DistillVideo,
  type ViralVideo,
} from './youtube-distill.ts';

/** 从一段文本里抽 B 站 UP 主 UID：空间链接（space.bilibili.com/<mid>）或 3 位以上纯数字，重复只留一次。 */
export function parseBilibiliDistillRefs(input: string): string[] {
  const refs: string[] = [];
  const push = (mid: string) => {
    if (mid && !refs.includes(mid)) refs.push(mid);
  };
  const text = (input ?? '').trim();
  if (!text) return refs;
  const rest = text.replace(/space\.bilibili\.com\/(\d{3,})/gi, (_whole, mid: string) => {
    push(mid);
    return ' ';
  });
  for (const token of rest.split(/[\s,，;；、]+/).map(item => item.trim()).filter(Boolean)) {
    const cleaned = token.replace(/^uid[:：]?/i, '');
    if (/^\d{3,}$/.test(cleaned)) push(cleaned);
  }
  return refs;
}

const byViewsDesc = (a: { views: number | null }, b: { views: number | null }) => (b.views ?? -1) - (a.views ?? -1);

export type DistillBilibiliInput = {
  channels?: unknown;
  limit?: unknown;
  http?: HttpText;
};

/**
 * 多 UP 主蒸馏 + 跨 UP 主爆款榜：
 * - 最多 5 个 UID，每个默认取最近 30 条（5–50）；
 * - 单个 UP 主失败（风控/隐藏作品）只记警告；全部失败才抛错；
 * - 返回结构与 YouTube 蒸馏一致，便于共用本机存储与智能选题依据。
 */
export async function distillBilibiliChannels(input: DistillBilibiliInput = {}): Promise<DistillResult> {
  const rawChannels =
    typeof input.channels === 'string'
      ? input.channels
      : Array.isArray(input.channels)
        ? input.channels.map(String).join('\n')
        : '';
  const refs = parseBilibiliDistillRefs(rawChannels);
  if (!refs.length) {
    throw Error('没有可蒸馏的 B 站 UP 主：贴空间链接（如 https://space.bilibili.com/123456）或纯数字 UID');
  }
  const rawLimit = typeof input.limit === 'number' ? input.limit : typeof input.limit === 'string' ? Number(input.limit.trim()) : NaN;
  const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(5, Math.round(rawLimit))) : 30;
  const http = input.http ?? remoteText;
  const warnings: string[] = [];
  const picked = refs.slice(0, MAX_DISTILL_CHANNELS);
  if (refs.length > MAX_DISTILL_CHANNELS) warnings.push(`一次最多蒸馏 ${MAX_DISTILL_CHANNELS} 个 UP 主，只取前 ${MAX_DISTILL_CHANNELS} 个`);

  const channels: ChannelDistillation[] = [];
  const viralCandidates: ViralVideo[] = [];
  const failures: string[] = [];
  const sampledIds = new Set<string>();
  for (const mid of picked) {
    try {
      const workRefs = await bilibiliAccountRefs(mid, limit, http);
      if (!workRefs.length) throw Error('最近没有公开作品');
      const [followers, batch] = await Promise.all([
        bilibiliFollowers(mid, http).catch(() => null),
        bilibiliWorkStats(workRefs, http),
      ]);
      const videos: DistillVideo[] = batch.works.map(stat => ({
        videoId: stat.bvid,
        title: stat.title || `B 站视频 ${stat.bvid}`,
        publishedAt: stat.publishedAt,
        durationSec: stat.durationSec,
        views: stat.viewsTotal,
        likes: stat.likesTotal,
        comments: stat.commentsTotal,
        url: `https://www.bilibili.com/video/${stat.bvid}`,
      }));
      if (!videos.length) throw Error('作品数据没取到');
      const upName = batch.works.find(work => work.ownerName)?.ownerName || `UP 主 ${mid}`;
      const channelWarnings = [...batch.warnings];
      if (followers === null) channelWarnings.push('没取到粉丝数');
      const summary: ChannelDistillation = {
        channelId: mid,
        title: upName,
        subscribers: followers,
        videoCount: null,
        sampled: videos.length,
        ...distillVideos(videos),
        topVideos: [...videos].sort(byViewsDesc).slice(0, 5),
        warnings: channelWarnings,
      };
      channels.push(summary);
      for (const video of videos) {
        if (sampledIds.has(video.videoId)) continue;
        sampledIds.add(video.videoId);
        viralCandidates.push({
          ...video,
          channelId: mid,
          channelTitle: upName,
          bucketLabel: bucketOf(video.durationSec)?.label ?? '未知时长',
          viralMultiple:
            summary.medianViews && summary.medianViews > 0 && video.views !== null
              ? Number((video.views / summary.medianViews).toFixed(2))
              : null,
        });
      }
    } catch (error) {
      failures.push(`UID ${mid} 蒸馏失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (!channels.length) throw Error(failures[0] ?? 'B 站 UP 主蒸馏没有取到数据');
  warnings.push(...failures);
  viralCandidates.sort(byViewsDesc);
  return {
    generatedAt: new Date().toISOString(),
    limit,
    platform: 'bilibili',
    channels,
    viral: viralCandidates.slice(0, MAX_VIRAL_VIDEOS),
    warnings,
  };
}
