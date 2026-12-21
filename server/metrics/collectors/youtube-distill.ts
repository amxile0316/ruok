/**
 * Added by the RUOK fork on 2026-12-19: YouTube 对标频道蒸馏与爆款榜原型。
 *
 * 只走官方 Data API v3（复用 youtube.ts 的 Key、频道解析与请求封装），只读公开数据：
 * - 频道最近作品：playlistItems（1 单位/页）+ videos（1 单位/批，含时长与统计）；
 * - 蒸馏：按视频时长分档算播放中位数（不用平均数）、标题句式分布、标题高频词；
 * - 爆款榜：跨频道按播放量排序，附相对频道播放中位数的倍数。
 *
 * 方法借鉴 lonely-dance-lab/viral-topic-distill（MIT）的「时长分档中位数 + 标题句式 + 爆款榜」思路，
 * 未复制其代码，也不依赖它的 Monid / popost 第三方数据服务；API Key 拿不到字幕，所以不做「开头字幕」分析。
 */
import { remoteText, type HttpText } from './http.ts';
import {
  YOUTUBE_API,
  parseYouTubeChannelRef,
  youtubeApiKey,
  youtubeChannel,
  youtubeCount,
  youtubeGetJson,
  type YouTubeChannelRef,
} from './youtube.ts';

export const DISTILL_BUCKETS = [
  { id: 'short', label: '1 分钟以内', maxSec: 60 },
  { id: 'medium', label: '1–5 分钟', maxSec: 300 },
  { id: 'long', label: '5–10 分钟', maxSec: 600 },
  { id: 'feature', label: '10 分钟以上', maxSec: Number.POSITIVE_INFINITY },
] as const;

export type DistillBucketId = (typeof DISTILL_BUCKETS)[number]['id'];

export function bucketOf(durationSec: number | null): { id: DistillBucketId; label: string } | null {
  if (durationSec === null || !Number.isFinite(durationSec) || durationSec < 0) return null;
  for (const bucket of DISTILL_BUCKETS) {
    if (durationSec <= bucket.maxSec) return { id: bucket.id, label: bucket.label };
  }
  return null;
}

/** ISO 8601 时长（PT1H2M3S / PT45S / P1DT2H）转秒；解析不了给 null，绝不按 0 处理。 */
export function parseIsoDuration(raw: string): number | null {
  const text = (raw ?? '').trim();
  if (!text) return null;
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(text);
  if (!match) return null;
  const [, days, hours, minutes, seconds] = match;
  if (!days && !hours && !minutes && !seconds) return null;
  return (
    Number(days ?? 0) * 86400 +
    Number(hours ?? 0) * 3600 +
    Number(minutes ?? 0) * 60 +
    Math.floor(Number(seconds ?? 0))
  );
}

/** 中位数：偶数个取中间两数平均；没有数据给 null，不补 0。 */
export function median(values: number[]): number | null {
  const sorted = values.filter(value => Number.isFinite(value)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export type DistillVideo = {
  videoId: string;
  title: string;
  publishedAt: string;
  durationSec: number | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  url: string;
};

const TITLE_SIGNALS: { id: string; label: string; test: (title: string) => boolean }[] = [
  { id: 'number', label: '带数字（数量/排行）', test: title => /[0-9０-９]/.test(title) },
  { id: 'question', label: '疑问句（?？/为什么/怎么/如何）', test: title => /[?？]|为什么|怎么|如何|吗\s*$/.test(title) },
  { id: 'bracket', label: '带方括号/圆括号', test: title => /[【\[（(]/.test(title) },
  { id: 'year', label: '带年份（20xx）', test: title => /20\d{2}/.test(title) },
  { id: 'howto', label: '教程/步骤（How to / Tutorial / Guide / 教程）', test: title => /\bhow\s*to\b|\btutorial\b|\bguide\b|教程|步骤|上手/i.test(title) },
  { id: 'listicle', label: '盘点/榜单（Top / Best / 排行 / 推荐）', test: title => /\btop\s*\d+|\bbest\b|排行|推荐|盘点|榜单/i.test(title) },
  { id: 'comparison', label: '对比（vs / 对比 / 还是）', test: title => /\bvs\.?\b|对比|还是/i.test(title) },
  { id: 'review', label: '测评/复盘（Review / 测评 / 实测）', test: title => /\breview\b|测评|实测|复盘/i.test(title) },
  { id: 'exclaim', label: '带感叹号', test: title => /[!！]/.test(title) },
];

const ENGLISH_STOP = new Set(
  'the a an and or but of to in on for with at by from as is are was were be been being this that these those it its you your yours we our us they them their he she his her him i me my how what why when where who which can could will would should do does did not no yes new get make more most all any about into than then so if just one out up down over after before'.split(' '),
);
const CJK_STOP = new Set('的了是在我你他她它们这那有和与就都也不吗呢吧啊呀着过把被让给到说要会能做很太最更个些第为以之于及而或但如因所其已并等一二三上下里中'.split(''));

/** 标题高频词：英文词（去停用词）+ 2 位以上数字 + 中文二字片段（去虚词），至少出现 2 次才收。 */
export function titleKeywords(titles: string[], limit = 12): { word: string; count: number }[] {
  const counts = new Map<string, number>();
  const bump = (word: string) => counts.set(word, (counts.get(word) ?? 0) + 1);
  for (const raw of titles) {
    const title = raw.toLowerCase();
    for (const word of title.match(/[a-z][a-z0-9'’-]{1,}/g) ?? []) {
      if (!ENGLISH_STOP.has(word)) bump(word);
    }
    for (const number of title.match(/\b\d{2,}\b/g) ?? []) bump(number);
    for (const run of title.match(/[\u4e00-\u9fff]{2,}/g) ?? []) {
      for (let index = 0; index + 1 < run.length; index += 1) {
        const gram = run.slice(index, index + 2);
        if (!CJK_STOP.has(gram[0]) && !CJK_STOP.has(gram[1])) bump(gram);
      }
    }
  }
  return [...counts.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([word, count]) => ({ word, count }));
}

export type DistillBucketStat = {
  id: DistillBucketId;
  label: string;
  count: number;
  medianViews: number | null;
  maxViews: number | null;
};

export type TitlePattern = { id: string; label: string; count: number; share: number };

export type DistillStats = {
  medianViews: number | null;
  maxViews: number | null;
  buckets: DistillBucketStat[];
  patterns: TitlePattern[];
  keywords: { word: string; count: number }[];
};

/** 纯计算：给一批视频，算出分档中位数、标题句式与高频词；测试直接调它。 */
export function distillVideos(videos: DistillVideo[]): DistillStats {
  const allViews = videos.map(video => video.views).filter((views): views is number => views !== null);
  const buckets: DistillBucketStat[] = DISTILL_BUCKETS.map(bucket => {
    const items = videos.filter(video => bucketOf(video.durationSec)?.id === bucket.id);
    const views = items.map(video => video.views).filter((value): value is number => value !== null);
    return {
      id: bucket.id,
      label: bucket.label,
      count: items.length,
      medianViews: median(views),
      maxViews: views.length ? Math.max(...views) : null,
    };
  });
  const titles = videos.map(video => video.title).filter(Boolean);
  const patterns = TITLE_SIGNALS.map(signal => {
    const count = titles.filter(title => signal.test(title)).length;
    return { id: signal.id, label: signal.label, count, share: titles.length ? Number((count / titles.length).toFixed(4)) : 0 };
  })
    .filter(pattern => pattern.count > 0)
    .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
  return {
    medianViews: median(allViews),
    maxViews: allViews.length ? Math.max(...allViews) : null,
    buckets,
    patterns,
    keywords: titleKeywords(titles),
  };
}

export type ChannelDistillation = DistillStats & {
  channelId: string;
  title: string;
  subscribers: number | null;
  /** 频道自报的作品总数（可能包含未公开作品）。 */
  videoCount: number | null;
  /** 本次实际采样的作品数。 */
  sampled: number;
  topVideos: DistillVideo[];
  warnings: string[];
};

export type ViralVideo = DistillVideo & {
  channelId: string;
  channelTitle: string;
  bucketLabel: string;
  /** 播放量相对本频道播放中位数的倍数；中位数缺失或为 0 时给 null。 */
  viralMultiple: number | null;
};

export type DistillResult = {
  generatedAt: string;
  limit: number;
  /** 蒸馏来源平台；旧数据没有这个字段时按 YouTube 处理。 */
  platform?: 'youtube' | 'bilibili';
  channels: ChannelDistillation[];
  viral: ViralVideo[];
  warnings: string[];
};

/**
 * 从一段文本里抽多个频道引用：频道链接、@handle、UC 频道 ID 都认，空白/逗号/换行分隔，重复只留一次。
 */
export function parseDistillChannelRefs(input: string): YouTubeChannelRef[] {
  const refs: YouTubeChannelRef[] = [];
  const seen = new Set<string>();
  const push = (ref: YouTubeChannelRef | null) => {
    if (!ref) return;
    const key = `${ref.kind}:${ref.kind === 'id' ? ref.value : ref.value.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    refs.push(ref);
  };
  const text = (input ?? '').trim();
  if (!text) return refs;
  for (const match of text.matchAll(/youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})/gi)) push({ kind: 'id', value: match[1] });
  for (const match of text.matchAll(/youtube\.com\/@([A-Za-z0-9._-]{2,40})/gi)) push({ kind: 'handle', value: match[1] });
  for (const match of text.matchAll(/youtube\.com\/user\/([A-Za-z0-9._-]{2,40})/gi)) push({ kind: 'username', value: match[1] });
  for (const token of text.split(/[\s,，;；、]+/).map(item => item.trim()).filter(Boolean)) push(parseYouTubeChannelRef(token));
  return refs;
}

/** 上传播放列表翻页取视频 ID，最多 limit 个；每页 50 个（1 配额单位）。 */
export async function fetchChannelVideoIds(
  playlistId: string,
  key: string,
  limit: number,
  http: HttpText = remoteText,
): Promise<string[]> {
  const max = Math.min(50, Math.max(1, Math.round(limit)));
  const ids: string[] = [];
  let pageToken: string | undefined;
  while (ids.length < max) {
    const want = Math.min(50, max - ids.length);
    const url =
      `${YOUTUBE_API}/playlistItems?part=contentDetails&maxResults=${want}` +
      `&playlistId=${encodeURIComponent(playlistId)}&key=${encodeURIComponent(key)}` +
      (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
    const json = await youtubeGetJson<{ items?: { contentDetails?: { videoId?: string } }[]; nextPageToken?: string }>(
      url,
      http,
      '取频道作品列表',
    );
    const items = json.items ?? [];
    for (const item of items) {
      const id = item.contentDetails?.videoId;
      if (id && !ids.includes(id)) ids.push(id);
      if (ids.length >= max) break;
    }
    if (!json.nextPageToken || !items.length) break;
    pageToken = json.nextPageToken;
  }
  return ids;
}

type VideoItem = {
  id?: string;
  snippet?: { title?: string; publishedAt?: string };
  contentDetails?: { duration?: string };
  statistics?: Record<string, unknown>;
};

/** 按视频 ID 批量取详情（每批最多 50 个，1 配额单位）：标题、发布时间、时长、播放/点赞/评论。 */
export async function fetchDistillVideos(
  ids: string[],
  key: string,
  http: HttpText = remoteText,
): Promise<{ works: DistillVideo[]; warnings: string[] }> {
  const works: DistillVideo[] = [];
  const warnings: string[] = [];
  for (let index = 0; index < ids.length; index += 50) {
    const batch = ids.slice(index, index + 50);
    const url =
      `${YOUTUBE_API}/videos?part=snippet,statistics,contentDetails` +
      `&id=${encodeURIComponent(batch.join(','))}&key=${encodeURIComponent(key)}`;
    const json = await youtubeGetJson<{ items?: VideoItem[] }>(url, http, '取视频数据');
    for (const item of json.items ?? []) {
      if (!item.id) continue;
      const stat = item.statistics ?? {};
      works.push({
        videoId: item.id,
        title: item.snippet?.title || `YouTube 视频 ${item.id}`,
        publishedAt: item.snippet?.publishedAt || '',
        durationSec: parseIsoDuration(item.contentDetails?.duration ?? ''),
        views: youtubeCount(stat.viewCount),
        likes: youtubeCount(stat.likeCount),
        comments: youtubeCount(stat.commentCount),
        url: `https://www.youtube.com/watch?v=${item.id}`,
      });
    }
  }
  const found = new Set(works.map(work => work.videoId));
  for (const id of ids) if (!found.has(id)) warnings.push(`${id} 没取到：视频不存在、已删除或不是公开视频`);
  return { works, warnings };
}

const byViewsDesc = (a: { views: number | null }, b: { views: number | null }) => (b.views ?? -1) - (a.views ?? -1);

async function distillChannelWithVideos(
  ref: YouTubeChannelRef,
  options: { apiKey: string; limit: number; http: HttpText },
): Promise<{ summary: ChannelDistillation; videos: DistillVideo[] }> {
  const channel = await youtubeChannel(ref, options.apiKey, options.http);
  const warnings: string[] = [];
  if (channel.subscriberTotal === null) warnings.push('频道隐藏了粉丝数');
  if (!channel.uploadsPlaylistId) throw Error(`频道 ${channel.title} 没有公开的上传播放列表，无法取最近作品`);
  const ids = await fetchChannelVideoIds(channel.uploadsPlaylistId, options.apiKey, options.limit, options.http);
  if (!ids.length) throw Error(`频道 ${channel.title} 最近没有公开作品`);
  const { works, warnings: missing } = await fetchDistillVideos(ids, options.apiKey, options.http);
  warnings.push(...missing);
  if (!works.length) throw Error(`频道 ${channel.title} 的作品数据没取到`);
  const summary: ChannelDistillation = {
    channelId: channel.channelId,
    title: channel.title,
    subscribers: channel.subscriberTotal,
    videoCount: channel.videoCount,
    sampled: works.length,
    ...distillVideos(works),
    topVideos: [...works].sort(byViewsDesc).slice(0, 5),
    warnings,
  };
  return { summary, videos: works };
}

/** 单个频道蒸馏：频道信息 + 最近作品 → 分档中位数、标题句式、高频词、频道内 Top 5。 */
export async function distillChannel(
  ref: YouTubeChannelRef,
  options: { apiKey: string; limit?: number; http?: HttpText },
): Promise<ChannelDistillation> {
  const limit = Math.min(50, Math.max(5, Math.round(options.limit ?? 30)));
  const result = await distillChannelWithVideos(ref, {
    apiKey: options.apiKey,
    limit,
    http: options.http ?? remoteText,
  });
  return result.summary;
}

export type DistillYouTubeInput = {
  channels?: unknown;
  limit?: unknown;
  apiKey?: unknown;
  http?: HttpText;
};

export const MAX_DISTILL_CHANNELS = 5;
export const MAX_VIRAL_VIDEOS = 10;

/**
 * 多频道蒸馏 + 跨频道爆款榜：
 * - 最多 5 个频道，每频道默认取最近 30 条（5–50）；
 * - 单个频道失败只记警告，其他频道照常出结果；全部失败才抛错；
 * - 爆款榜按播放量降序取前 10，附相对本频道播放中位数的倍数。
 */
export async function distillYouTubeChannels(input: DistillYouTubeInput = {}): Promise<DistillResult> {
  const key = youtubeApiKey(input.apiKey);
  const rawChannels =
    typeof input.channels === 'string'
      ? input.channels
      : Array.isArray(input.channels)
        ? input.channels.map(String).join('\n')
        : '';
  const refs = parseDistillChannelRefs(rawChannels);
  if (!refs.length) {
    throw Error('没有可蒸馏的 YouTube 频道：贴频道链接（如 https://www.youtube.com/@handle）、@handle 或 UC 开头的频道 ID');
  }
  const warnings: string[] = [];
  const picked = refs.slice(0, MAX_DISTILL_CHANNELS);
  if (refs.length > MAX_DISTILL_CHANNELS) warnings.push(`一次最多蒸馏 ${MAX_DISTILL_CHANNELS} 个频道，只取前 ${MAX_DISTILL_CHANNELS} 个`);
  const rawLimit = typeof input.limit === 'number' ? input.limit : typeof input.limit === 'string' ? Number(input.limit.trim()) : NaN;
  const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(5, Math.round(rawLimit))) : 30;
  const http = input.http ?? remoteText;

  const channels: ChannelDistillation[] = [];
  const viralCandidates: ViralVideo[] = [];
  const failures: string[] = [];
  const sampledIds = new Set<string>();
  for (const ref of picked) {
    try {
      const { summary, videos } = await distillChannelWithVideos(ref, { apiKey: key, limit, http });
      channels.push(summary);
      for (const video of videos) {
        if (sampledIds.has(video.videoId)) continue;
        sampledIds.add(video.videoId);
        viralCandidates.push({
          ...video,
          channelId: summary.channelId,
          channelTitle: summary.title,
          bucketLabel: bucketOf(video.durationSec)?.label ?? '未知时长',
          viralMultiple:
            summary.medianViews && summary.medianViews > 0 && video.views !== null
              ? Number((video.views / summary.medianViews).toFixed(2))
              : null,
        });
      }
    } catch (error) {
      const label = ref.kind === 'handle' ? `@${ref.value}` : ref.value;
      failures.push(`${label} 蒸馏失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (!channels.length) throw Error(failures[0] ?? '频道蒸馏没有取到数据');
  warnings.push(...failures);
  viralCandidates.sort(byViewsDesc);
  return {
    generatedAt: new Date().toISOString(),
    limit,
    platform: 'youtube',
    channels,
    viral: viralCandidates.slice(0, MAX_VIRAL_VIDEOS),
    warnings,
  };
}
