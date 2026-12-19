/**
 * YouTube 公开数据：走官方 YouTube Data API v3，只读公开视频与频道。
 *
 * 为什么走官方 API：网页解析要过同意页/风控，还会随改版失效；官方接口只要一个 API Key，
 * 每天 10,000 单位配额（videos.list / channels.list / playlistItems.list 各 1 单位，search.list 单独 100 次/天）。
 *
 * 能拿到的字段：
 * - 视频：标题、发布时间、播放、点赞、评论（收藏与转发官方不公开，留 null）；
 * - 频道：频道名、粉丝数、总播放、作品数（隐藏粉丝数时留 null）。
 * 拿不到的字段一律留 null，不补 0。
 */
import { remoteText, type HttpText } from './http.ts';

export const YOUTUBE_API = 'https://www.googleapis.com/youtube/v3';

/** API Key：界面传进来的优先，其次环境变量；都没有就抛中文错误，不发请求。 */
export function youtubeApiKey(override?: unknown): string {
  const fromInput = typeof override === 'string' ? override.trim() : '';
  const fromEnv = (process.env.RUOK_YOUTUBE_API_KEY ?? '').trim() || (process.env.YOUTUBE_API_KEY ?? '').trim();
  const key = fromInput || fromEnv;
  if (!key) {
    throw Error(
      '还没有配置 YouTube API Key：在 Google Cloud 开启 YouTube Data API v3 并创建 API Key，填到「平台采集」里，或设置环境变量 RUOK_YOUTUBE_API_KEY 后重启',
    );
  }
  return key;
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
/** 裸 ID 至少要有数字、短横线、下划线或大小写混合，避免把普通英文单词当视频 ID。 */
const looksLikeBareId = (token: string) => VIDEO_ID.test(token) && (/[0-9_-]/.test(token) || (/[A-Z]/.test(token) && /[a-z]/.test(token)));

/**
 * 从任意文本里抽视频 ID：watch?v=、youtu.be/、shorts/、embed/、live/、v/ 与裸 11 位 ID 都认，重复只留一次。
 */
export function parseYouTubeVideoRefs(input: string): string[] {
  const ids: string[] = [];
  const push = (id: string) => {
    if (id && !ids.includes(id)) ids.push(id);
  };
  for (const match of input.matchAll(/(?:youtube\.com|youtube-nocookie\.com)\/watch\?[^\s#]*\bv=([A-Za-z0-9_-]{11})/g)) push(match[1]);
  for (const match of input.matchAll(/youtu\.be\/([A-Za-z0-9_-]{11})/g)) push(match[1]);
  for (const match of input.matchAll(/(?:youtube\.com|youtube-nocookie\.com)\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/g)) push(match[1]);
  for (const token of input.split(/[\s,，;；]+/).map(item => item.trim()).filter(Boolean)) {
    if (looksLikeBareId(token)) push(token);
  }
  return ids;
}

export type YouTubeChannelRef = { kind: 'id' | 'handle' | 'username'; value: string };

const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const HANDLE = /^[A-Za-z0-9._-]{2,40}$/;
const USERNAME = /^[A-Za-z0-9._-]{2,40}$/;

/**
 * 从频道链接或纯 ID 里抽频道引用：
 * - youtube.com/channel/UC… 或裸 UC… → id
 * - youtube.com/@handle 或裸 @handle → handle
 * - youtube.com/user/name → username（老式用户名）
 * 自定义路径 /c/ 官方 Data API 查不了，直接返回 null，不做猜测。
 */
export function parseYouTubeChannelRef(input: string): YouTubeChannelRef | null {
  const text = input.trim();
  if (!text) return null;
  const byChannel = /youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})/i.exec(text);
  if (byChannel) return { kind: 'id', value: byChannel[1] };
  const byHandle = /youtube\.com\/@([A-Za-z0-9._-]{2,40})/i.exec(text);
  if (byHandle) return { kind: 'handle', value: byHandle[1] };
  const byUser = /youtube\.com\/user\/([A-Za-z0-9._-]{2,40})/i.exec(text);
  if (byUser) return { kind: 'username', value: byUser[1] };
  if (CHANNEL_ID.test(text)) return { kind: 'id', value: text };
  if (text.startsWith('@') && HANDLE.test(text.slice(1))) return { kind: 'handle', value: text.slice(1) };
  return null;
}

export type YouTubeWorkStat = {
  videoId: string;
  title: string;
  publishedAt: string;
  channelId: string;
  channelTitle: string;
  viewsTotal: number | null;
  likesTotal: number | null;
  commentsTotal: number | null;
  savesTotal: number | null;
  sharesTotal: number | null;
};

export type YouTubeChannelStat = {
  channelId: string;
  title: string;
  subscriberTotal: number | null;
  viewsTotal: number | null;
  videoCount: number | null;
  uploadsPlaylistId: string;
};

export const youtubeCount = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
};

type ApiError = { error?: { code?: number; message?: string; errors?: { reason?: string }[] } };

/** 把 Google API 的错误翻成用户能看懂的中文；错误里绝不带上 API Key。 */
function apiError(json: ApiError | null, status: number, what: string): Error {
  const reason = json?.error?.errors?.[0]?.reason ?? '';
  const message = json?.error?.message ?? '';
  if (reason === 'keyInvalid' || /API key not valid/i.test(message)) {
    return Error('YouTube API Key 无效：检查是否复制完整，并在 Google Cloud 里启用了 YouTube Data API v3');
  }
  if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded' || /quota/i.test(message)) {
    return Error('YouTube API 今天的配额用完了（每天 10,000 单位，太平洋时间零点重置），明天再采');
  }
  if (reason === 'ipRefererBlocked' || /referer|IP/i.test(message)) {
    return Error('YouTube API Key 限制了来源，当前请求被拒绝：检查 Key 的应用限制设置');
  }
  return Error(`YouTube ${what}失败（HTTP ${status}）：${message || `reason ${reason || '未知'}`}`);
}

export async function youtubeGetJson<T>(url: string, http: HttpText, what: string): Promise<T> {
  const { status, body } = await http(url, { referer: 'https://www.youtube.com/' });
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    throw Error(`YouTube ${what}返回的不是 JSON（HTTP ${status}）`);
  }
  if (status >= 400 || (json as ApiError).error) throw apiError(json as ApiError, status, what);
  return json as T;
}

/** 单批视频（最多 50 个 ID）：videos.list 一次取回，缺的 ID 记警告。 */
export async function youtubeVideos(
  ids: string[],
  key: string,
  http: HttpText = remoteText,
): Promise<{ works: YouTubeWorkStat[]; warnings: string[] }> {
  const unique = [...new Set(ids)].slice(0, 50);
  const warnings: string[] = [];
  if (!unique.length) return { works: [], warnings };
  const url = `${YOUTUBE_API}/videos?part=snippet,statistics&id=${encodeURIComponent(unique.join(','))}&key=${encodeURIComponent(key)}`;
  const json = await youtubeGetJson<{
    items?: {
      id?: string;
      snippet?: { title?: string; publishedAt?: string; channelId?: string; channelTitle?: string };
      statistics?: Record<string, unknown>;
    }[];
  }>(url, http, '取视频数据');
  const works: YouTubeWorkStat[] = [];
  for (const item of json.items ?? []) {
    if (!item.id) continue;
    const stat = item.statistics ?? {};
    works.push({
      videoId: item.id,
      title: item.snippet?.title || `YouTube 视频 ${item.id}`,
      publishedAt: item.snippet?.publishedAt || '',
      channelId: item.snippet?.channelId || '',
      channelTitle: item.snippet?.channelTitle || '',
      viewsTotal: youtubeCount(stat.viewCount),
      likesTotal: youtubeCount(stat.likeCount),
      commentsTotal: youtubeCount(stat.commentCount),
      savesTotal: null,
      sharesTotal: null,
    });
  }
  const found = new Set(works.map(work => work.videoId));
  for (const id of unique) if (!found.has(id)) warnings.push(`${id} 没采到：视频不存在、已删除或不是公开视频`);
  return { works, warnings };
}

/** 按频道引用取频道统计；隐藏订阅数时 subscriberTotal 留 null。 */
export async function youtubeChannel(
  ref: YouTubeChannelRef,
  key: string,
  http: HttpText = remoteText,
): Promise<YouTubeChannelStat> {
  const selector =
    ref.kind === 'id'
      ? `id=${encodeURIComponent(ref.value)}`
      : ref.kind === 'handle'
        ? `forHandle=${encodeURIComponent(`@${ref.value}`)}`
        : `forUsername=${encodeURIComponent(ref.value)}`;
  const url = `${YOUTUBE_API}/channels?part=snippet,statistics,contentDetails&${selector}&key=${encodeURIComponent(key)}`;
  const json = await youtubeGetJson<{
    items?: {
      id?: string;
      snippet?: { title?: string };
      statistics?: Record<string, unknown>;
      contentDetails?: { relatedPlaylists?: { uploads?: string } };
    }[];
  }>(url, http, '取频道数据');
  const item = json.items?.[0];
  if (!item?.id) throw Error(`YouTube 没找到这个频道：${ref.value}`);
  const stat = item.statistics ?? {};
  const hidden = stat.hiddenSubscriberCount === true;
  return {
    channelId: item.id,
    title: item.snippet?.title || item.id,
    subscriberTotal: hidden ? null : youtubeCount(stat.subscriberCount),
    viewsTotal: youtubeCount(stat.viewCount),
    videoCount: youtubeCount(stat.videoCount),
    uploadsPlaylistId: item.contentDetails?.relatedPlaylists?.uploads || '',
  };
}

/** 频道最近作品：从上传播放列表取视频 ID，再交给 videos.list 取统计。 */
export async function youtubeChannelUploads(
  channel: YouTubeChannelStat,
  key: string,
  limit: number,
  http: HttpText = remoteText,
): Promise<string[]> {
  if (!channel.uploadsPlaylistId) return [];
  const max = Math.min(50, Math.max(1, Math.round(limit)));
  const url = `${YOUTUBE_API}/playlistItems?part=contentDetails&maxResults=${max}&playlistId=${encodeURIComponent(channel.uploadsPlaylistId)}&key=${encodeURIComponent(key)}`;
  const json = await youtubeGetJson<{ items?: { contentDetails?: { videoId?: string } }[] }>(url, http, '取频道作品列表');
  return (json.items ?? []).flatMap(item => (item.contentDetails?.videoId ? [item.contentDetails.videoId] : []));
}

/** 批量取视频统计：一条都没采到时由上层统一报错。 */
export async function youtubeWorkStats(ids: string[], key: string, http: HttpText = remoteText) {
  return youtubeVideos(ids, key, http);
}
