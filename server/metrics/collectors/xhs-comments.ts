/**
 * Added by the RUOK fork on 2026-12-22: 小红书首屏公开评论采集（多平台评论区需求）。
 *
 * 复用 xhs.ts 的链接解析与 xhs-browser.ts 的已登录持久化会话：
 * - 只读笔记页首屏已渲染的公开评论（不滚动加载更多、不调签名接口、不写 cookie 文件）；
 * - 只认带 xsec_token 的完整笔记链接，最多 5 篇，每篇 5–50 条（默认 20）；
 * - 返回结构与 B 站评论一致（videos + comments），便于共用评论证据包与未解决问题识别；
 * - 单篇失败只记警告，全部失败才抛中文错误；首屏没有评论时仍返回笔记样本并提示。
 */
import { parseXhsRefs, runXhsBrowser, type XhsRunner } from './xhs.ts';

const MAX_NOTES = 5;
const MAX_COMMENTS = 150;

export type XhsCommentRow = {
  id: string;
  videoId: string;
  videoTitle: string;
  videoUrl: string;
  text: string;
  likes: number | null;
  author: string;
  publishedAt: string;
};

export type XhsCommentsResult = {
  generatedAt: string;
  limit: number;
  videos: Array<{
    videoId: string;
    title: string;
    url: string;
    channelTitle: string;
    views: number | null;
    likes: number | null;
    comments: number | null;
    publishedAt: string;
  }>;
  comments: XhsCommentRow[];
  warnings: string[];
};

export type XhsCommentsInput = {
  targets?: unknown;
  limit?: unknown;
  xiaohongshu?: XhsRunner;
};

const textOf = (raw: unknown) =>
  typeof raw === 'string' ? raw : Array.isArray(raw) ? raw.map(String).join('\n') : '';

/**
 * 采集小红书作品首屏公开评论：笔记链接 1–5 篇，每篇默认 20 条（5–50）。
 * 只读首屏已渲染评论，不滚动；评论按点赞降序，并附带笔记统计作爆款样本。
 */
export async function fetchXhsComments(input: XhsCommentsInput = {}): Promise<XhsCommentsResult> {
  const parsed = parseXhsRefs(textOf(input.targets));
  const warnings: string[] = [...parsed.problems];
  if (!parsed.refs.length) {
    throw Error(
      `没有可采集的小红书笔记评论：${parsed.problems[0] ?? '贴带 xsec_token 的完整笔记链接；先在运营分析点「登录小红书」扫码'}`,
    );
  }
  const rawLimit = typeof input.limit === 'number' ? input.limit : typeof input.limit === 'string' ? Number(input.limit.trim()) : NaN;
  const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(5, Math.round(rawLimit))) : 20;
  if (parsed.refs.length > MAX_NOTES) warnings.push(`一次最多采集 ${MAX_NOTES} 篇笔记的评论，只取前 ${MAX_NOTES} 篇`);
  const refs = parsed.refs.slice(0, MAX_NOTES);
  const batch = await (input.xiaohongshu ?? runXhsBrowser)({ refs, comments: true, commentsLimit: limit });

  const videos: XhsCommentsResult['videos'] = [];
  const comments: XhsCommentRow[] = [];
  const seen = new Set<string>();
  for (const item of batch.notes) {
    const ref = item.ref;
    if (!item.stat) {
      warnings.push(`笔记 ${ref.noteId} 没采到：${item.error ?? '页面没有返回笔记数据'}`);
      continue;
    }
    const stat = item.stat;
    const noteId = stat.noteId || ref.noteId;
    const title = stat.title || `小红书笔记 ${noteId}`;
    videos.push({
      videoId: noteId,
      title,
      url: ref.url,
      channelTitle: stat.authorName,
      views: stat.viewsTotal,
      likes: stat.likesTotal,
      comments: stat.commentsTotal,
      publishedAt: stat.publishedAt,
    });
    for (const row of stat.comments ?? []) {
      const key = `${noteId}:${row.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      comments.push({
        id: row.id,
        videoId: noteId,
        videoTitle: title,
        videoUrl: ref.url,
        text: row.text,
        likes: row.likes,
        author: row.author,
        publishedAt: row.createdAt,
      });
    }
  }
  if (!videos.length) throw Error(warnings[0] ?? '小红书评论没有取到数据');
  if (!comments.length) warnings.push('首屏没有公开评论（可能需要展开评论区，或笔记关闭了评论）');
  comments.sort((a, b) => (b.likes ?? -1) - (a.likes ?? -1));
  return {
    generatedAt: new Date().toISOString(),
    limit,
    videos,
    comments: comments.slice(0, MAX_COMMENTS),
    warnings,
  };
}
