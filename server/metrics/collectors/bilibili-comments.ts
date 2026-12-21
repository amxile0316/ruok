/**
 * Added by the RUOK fork on 2026-12-22: B 站公开一级评论采集（多平台评论区需求）。
 *
 * 复用 bilibili.ts 的 view 与 wbi 签名能力：
 * - 先取 view 拿到 aid 与作品统计；
 * - 评论优先走 wbi 签名的 /x/v2/reply/wbi/main（mode=3 按热度），拿不到时回退旧 /x/v2/reply；
 * - 只读公开一级评论（不翻楼中楼），过滤空内容，按点赞降序；
 * - 最多 5 个作品 × 每作品 5–50 条（默认 20），单作品失败只记警告，全部失败才抛中文错误。
 */
import { remoteText, type HttpText } from './http.ts';
import { bilibiliWorkStat, parseBilibiliRefs, signWbi, wbiKeys, type WbiKeys } from './bilibili.ts';

const MAX_VIDEOS = 5;
const MAX_COMMENTS = 150;
const REFERER = 'https://www.bilibili.com/';

export type BilibiliCommentRow = {
  id: string;
  videoId: string;
  videoTitle: string;
  videoUrl: string;
  text: string;
  likes: number | null;
  author: string;
  publishedAt: string;
};

export type BilibiliCommentsResult = {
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
  comments: BilibiliCommentRow[];
  warnings: string[];
};

export type BilibiliCommentsInput = {
  targets?: unknown;
  limit?: unknown;
  http?: HttpText;
};

const textOf = (raw: unknown) =>
  typeof raw === 'string' ? raw : Array.isArray(raw) ? raw.map(String).join('\n') : '';
const numOrNull = (raw: unknown) => (typeof raw === 'number' && Number.isFinite(raw) ? Math.round(raw) : null);

type ReplyRaw = {
  rpid?: number | string;
  like?: number;
  ctime?: number;
  member?: { uname?: string };
  content?: { message?: string };
};

type ReplyJson = {
  code?: number;
  message?: string;
  data?: { replies?: unknown[] | null; top_replies?: unknown[] | null };
};

function parseReplyJson(body: string): ReplyJson | null {
  try {
    return JSON.parse(body) as ReplyJson;
  } catch {
    return null;
  }
}

async function fetchReplies(
  aid: string,
  limit: number,
  http: HttpText,
  keys: WbiKeys | null,
  warnings: string[],
): Promise<ReplyRaw[]> {
  if (keys) {
    try {
      const query = signWbi(
        {
          oid: aid,
          type: '1',
          mode: '3',
          plat: '1',
          pagination_str: JSON.stringify({ offset: '' }),
          web_location: '1315875',
        },
        keys,
      );
      const { status, body } = await http(`https://api.bilibili.com/x/v2/reply/wbi/main?${query}`, { referer: REFERER });
      if (status === 412) throw Error('触发了风控（412）');
      const json = parseReplyJson(body);
      if (json && json.code === 0 && json.data) {
        const rows = [...(json.data.top_replies ?? []), ...(json.data.replies ?? [])] as ReplyRaw[];
        if (rows.length) return rows;
      }
    } catch (error) {
      warnings.push(`作品 ${aid} 的 wbi 评论接口没取到：${error instanceof Error ? error.message : String(error)}，改试旧接口`);
    }
  }
  const { status, body } = await http(
    `https://api.bilibili.com/x/v2/reply?type=1&oid=${encodeURIComponent(aid)}&sort=2&ps=${limit}&pn=1&nohot=1`,
    { referer: REFERER },
  );
  if (status === 412) throw Error('B 站评论接口触发了风控（412），等一会儿再采');
  const json = parseReplyJson(body);
  if (!json || json.code !== 0) throw Error(`B 站评论取不到：${json?.message || `code ${json?.code ?? status}`}`);
  return [...(json.data?.top_replies ?? []), ...(json.data?.replies ?? [])] as ReplyRaw[];
}

/**
 * 采集 B 站作品公开一级评论：作品链接/BV/av 号 1–5 个，每作品默认 20 条（5–50）。
 * 视频统计一并返回，前端可转成统一评论证据包并识别未解决问题。
 */
export async function fetchBilibiliComments(input: BilibiliCommentsInput = {}): Promise<BilibiliCommentsResult> {
  const refs = parseBilibiliRefs(textOf(input.targets));
  if (!refs.length) throw Error('没有可采集的 B 站评论作品：贴 1–5 个作品链接、BV 号或 av 号');
  const rawLimit = typeof input.limit === 'number' ? input.limit : typeof input.limit === 'string' ? Number(input.limit.trim()) : NaN;
  const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(5, Math.round(rawLimit))) : 20;
  const http = input.http ?? remoteText;
  const warnings: string[] = [];
  if (refs.length > MAX_VIDEOS) warnings.push(`一次最多采集 ${MAX_VIDEOS} 个作品的评论，只取前 ${MAX_VIDEOS} 个`);
  const picked = refs.slice(0, MAX_VIDEOS);
  const keys = await wbiKeys(http).catch(() => null);

  const videos: BilibiliCommentsResult['videos'] = [];
  const comments: BilibiliCommentRow[] = [];
  const seen = new Set<string>();
  for (const ref of picked) {
    try {
      const stat = await bilibiliWorkStat(ref, http);
      const title = stat.title || `B 站视频 ${stat.bvid}`;
      const url = `https://www.bilibili.com/video/${stat.bvid}`;
      videos.push({
        videoId: stat.bvid,
        title,
        url,
        channelTitle: stat.ownerName,
        views: stat.viewsTotal,
        likes: stat.likesTotal,
        comments: stat.commentsTotal,
        publishedAt: stat.publishedAt,
      });
      if (!stat.aid) {
        warnings.push(`作品 ${stat.bvid} 没取到 aid，跳过评论`);
        continue;
      }
      const rows = await fetchReplies(String(stat.aid), limit, http, keys, warnings);
      const mapped: BilibiliCommentRow[] = [];
      for (const row of rows) {
        const text = (row.content?.message ?? '').trim();
        if (!text) continue;
        const id = String(row.rpid ?? `${stat.bvid}-${text.slice(0, 12)}`);
        if (seen.has(id)) continue;
        seen.add(id);
        mapped.push({
          id,
          videoId: stat.bvid,
          videoTitle: title,
          videoUrl: url,
          text: text.slice(0, 1200),
          likes: numOrNull(row.like),
          author: (row.member?.uname ?? '').slice(0, 80),
          publishedAt: typeof row.ctime === 'number' ? new Date(row.ctime * 1000).toISOString() : '',
        });
      }
      mapped.sort((a, b) => (b.likes ?? -1) - (a.likes ?? -1));
      comments.push(...mapped.slice(0, limit));
    } catch (error) {
      warnings.push(`作品 ${ref} 评论没采到：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (!videos.length) throw Error(warnings[0] ?? 'B 站评论没有取到数据');
  comments.sort((a, b) => (b.likes ?? -1) - (a.likes ?? -1));
  return {
    generatedAt: new Date().toISOString(),
    limit,
    videos,
    comments: comments.slice(0, MAX_COMMENTS),
    warnings,
  };
}
