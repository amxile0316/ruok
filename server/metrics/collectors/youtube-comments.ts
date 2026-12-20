/**
 * Added by the RUOK fork on 2026-12-20: YouTube 高赞评论证据原型。
 *
 * 复用 youtube.ts 的 Key、视频解析与请求封装，走官方 Data API v3：
 * - videos.list 取样本视频标题与统计（1 单位）；
 * - commentThreads.list 取公开一级评论（每视频 1 单位/页，一次最多 100 条），按点赞降序截取；
 * - 单个视频关闭评论或失败只记 warning；Key 无效/配额用完直接抛中文错误。
 * 不复制 viral-topic-distill 代码，也不依赖 Monid 等第三方服务；只读公开数据。
 */
import { remoteText, type HttpText } from './http.ts';
import {
  YOUTUBE_API,
  parseYouTubeVideoRefs,
  youtubeApiKey,
  youtubeCount,
  youtubeGetJson,
  youtubeVideos,
  type YouTubeWorkStat,
} from './youtube.ts';

export const MAX_COMMENT_VIDEOS = 5;
export const MAX_COMMENTS_PER_VIDEO = 50;

export type YouTubeCommentEvidence = {
  id: string;
  videoId: string;
  videoTitle: string;
  videoUrl: string;
  text: string;
  likes: number | null;
  author: string;
  publishedAt: string;
};

export type YouTubeCommentVideo = {
  videoId: string;
  title: string;
  url: string;
  channelTitle: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  publishedAt: string;
};

export type YouTubeCommentsResult = {
  generatedAt: string;
  limit: number;
  videos: YouTubeCommentVideo[];
  comments: YouTubeCommentEvidence[];
  warnings: string[];
};

export type YouTubeCommentsInput = {
  videos?: unknown;
  limit?: unknown;
  apiKey?: unknown;
  http?: HttpText;
  /** 仅测试用：直接指定 Key，跳过输入/环境变量解析。 */
  key?: string;
};

export function parseCommentVideoInput(input: unknown): string[] {
  const text = typeof input === 'string'
    ? input
    : Array.isArray(input)
      ? input.map(item => (typeof item === 'string' ? item : '')).join('\n')
      : '';
  return parseYouTubeVideoRefs(text);
}

type CommentThreadItem = {
  id?: string;
  snippet?: {
    topLevelComment?: {
      id?: string;
      snippet?: {
        textOriginal?: string;
        textDisplay?: string;
        likeCount?: number | string;
        authorDisplayName?: string;
        publishedAt?: string;
      };
    };
  };
};

const byLikesDesc = (a: { likes: number | null }, b: { likes: number | null }) => (b.likes ?? -1) - (a.likes ?? -1);

function clampLimit(value: unknown) {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : Number.NaN;
  return Number.isFinite(numeric) ? Math.min(MAX_COMMENTS_PER_VIDEO, Math.max(5, Math.round(numeric))) : 20;
}

/** 抓取最多 5 个 YouTube 视频的公开高赞评论，作为选题需求证据。 */
export async function fetchYouTubeComments(input: YouTubeCommentsInput = {}): Promise<YouTubeCommentsResult> {
  const ids = parseCommentVideoInput(input.videos);
  if (!ids.length) {
    throw Error('没有可采集评论的 YouTube 视频：贴 1–5 个视频链接（如 https://www.youtube.com/watch?v=...）或 11 位视频 ID');
  }
  const key = (typeof input.key === 'string' && input.key.trim()) || youtubeApiKey(input.apiKey);
  const warnings: string[] = [];
  const picked = ids.slice(0, MAX_COMMENT_VIDEOS);
  if (ids.length > MAX_COMMENT_VIDEOS) warnings.push(`一次最多采集 ${MAX_COMMENT_VIDEOS} 个视频的评论，只取前 ${MAX_COMMENT_VIDEOS} 个`);
  const limit = clampLimit(input.limit);
  const http = input.http ?? remoteText;

  let works: YouTubeWorkStat[] = [];
  try {
    const info = await youtubeVideos(picked, key, http);
    works = info.works;
    warnings.push(...info.warnings);
  } catch (error) {
    // 视频详情失败不应挡住评论；但 Key 无效/配额用完属于全局问题，直接抛给用户。
    const message = error instanceof Error ? error.message : String(error);
    if (/API Key|配额/.test(message)) throw error;
    warnings.push(`视频基础信息没取到，评论仍会尝试采集：${message}`);
  }
  const workById = new Map(works.map(work => [work.videoId, work]));

  const collected: YouTubeCommentEvidence[] = [];
  for (const videoId of picked) {
    const work = workById.get(videoId);
    const title = work?.title || `YouTube 视频 ${videoId}`;
    const videoUrl = `https://www.youtube.com/watch?v=${videoId}`;
    try {
      const url =
        `${YOUTUBE_API}/commentThreads?part=snippet&videoId=${encodeURIComponent(videoId)}` +
        `&maxResults=100&order=relevance&textFormat=plainText&key=${encodeURIComponent(key)}`;
      const json = await youtubeGetJson<{ items?: CommentThreadItem[] }>(url, http, '取视频评论');
      const perVideo: YouTubeCommentEvidence[] = [];
      for (const item of json.items ?? []) {
        const snippet = item.snippet?.topLevelComment?.snippet;
        const text = (snippet?.textOriginal ?? snippet?.textDisplay ?? '').trim();
        if (!text) continue;
        perVideo.push({
          id: item.snippet?.topLevelComment?.id || item.id || `${videoId}-${perVideo.length}`,
          videoId,
          videoTitle: title,
          videoUrl,
          text,
          likes: youtubeCount(snippet?.likeCount),
          author: snippet?.authorDisplayName ?? '',
          publishedAt: snippet?.publishedAt ?? '',
        });
      }
      perVideo.sort(byLikesDesc);
      collected.push(...perVideo.slice(0, limit));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/API Key|配额|限制了来源/.test(message)) throw error;
      warnings.push(`${videoId} 评论没采到：${message}`);
    }
  }

  // 同一段评论文字跨视频出现只保留点赞最高的一条，减少重复需求。
  const byText = new Map<string, YouTubeCommentEvidence>();
  for (const comment of collected) {
    const norm = comment.text.replace(/\s+/g, ' ').trim().toLowerCase();
    const current = byText.get(norm);
    if (!current || (comment.likes ?? -1) > (current.likes ?? -1)) byText.set(norm, comment);
  }
  const comments = [...byText.values()].sort(byLikesDesc);
  const videos: YouTubeCommentVideo[] = picked.map(videoId => {
    const work = workById.get(videoId);
    return {
      videoId,
      title: work?.title || `YouTube 视频 ${videoId}`,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      channelTitle: work?.channelTitle || '',
      views: work?.viewsTotal ?? null,
      likes: work?.likesTotal ?? null,
      comments: work?.commentsTotal ?? null,
      publishedAt: work?.publishedAt || '',
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    limit,
    videos,
    comments,
    warnings,
  };
}
