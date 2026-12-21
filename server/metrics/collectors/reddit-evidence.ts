/**
 * Added by the RUOK fork on 2026-12-22: Reddit 公开热帖 / 评论证据采集（多平台评论区需求）。
 *
 * 只走 Reddit 公开 JSON（/r/<sub>/top.json 与 /comments/<id>.json），不带登录态、不保存凭据：
 * - 社区名或社区链接：取近一月热门帖子当爆款样本（标题、分数、评论数）；
 * - 帖子链接：取该帖公开一级评论（按分数排序，不抓楼中楼），交给选题页识别未解决问题；
 * - 最多 5 个目标；单目标失败只记警告，全部失败抛中文错误；不依赖第三方数据服务。
 */
import { pause, remoteText, type HttpText } from './http.ts';

export const REDDIT_API = 'https://www.reddit.com';
export const MAX_REDDIT_TARGETS = 5;
const MAX_POSTS = 30;
const MAX_COMMENTS = 200;

export type RedditTarget = { kind: 'subreddit'; value: string } | { kind: 'post'; value: string };

export type RedditPostRow = {
  id: string;
  title: string;
  subreddit: string;
  author: string;
  score: number | null;
  comments: number | null;
  createdAt: string;
  url: string;
};

export type RedditCommentRow = {
  id: string;
  postId: string;
  postTitle: string;
  postUrl: string;
  text: string;
  score: number | null;
  author: string;
  createdAt: string;
};

export type RedditEvidenceResult = {
  generatedAt: string;
  targets: RedditTarget[];
  posts: RedditPostRow[];
  comments: RedditCommentRow[];
  warnings: string[];
};

/**
 * 从文本里抽 Reddit 目标：帖子链接（/r/<sub>/comments/<id>、redd.it/<id>）优先认成帖子；
 * 其余 reddit.com/r/<name> 与裸社区名（可带 r/ 前缀）认成社区；重复只留一次。
 */
export function parseRedditTargets(input: string): RedditTarget[] {
  const targets: RedditTarget[] = [];
  const seen = new Set<string>();
  const push = (target: RedditTarget) => {
    const key = `${target.kind}:${target.value.toLowerCase()}`;
    if (!target.value || seen.has(key)) return;
    seen.add(key);
    targets.push(target);
  };
  const text = (input ?? '').trim();
  if (!text) return targets;
  let rest = text.replace(
    /(?:https?:\/\/)?(?:www\.|old\.|new\.)?reddit\.com\/r\/[A-Za-z0-9_]+\/comments\/([a-z0-9]+)(?:\/[^\s]*)?/gi,
    (_whole, id: string) => {
      push({ kind: 'post', value: id });
      return ' ';
    },
  );
  rest = rest.replace(/(?:https?:\/\/)?redd\.it\/([a-z0-9]+)(?:\/[^\s]*)?/gi, (_whole, id: string) => {
    push({ kind: 'post', value: id });
    return ' ';
  });
  rest = rest.replace(
    /(?:https?:\/\/)?(?:www\.|old\.|new\.)?reddit\.com\/r\/([A-Za-z0-9_]{2,30})[^\s]*/gi,
    (_whole, name: string) => {
      push({ kind: 'subreddit', value: name });
      return ' ';
    },
  );
  for (const token of rest.split(/[\s,，;；、]+/).map(item => item.trim()).filter(Boolean)) {
    const cleaned = token.replace(/^r\//i, '').replace(/^\/+|\/+$/g, '');
    if (/^[A-Za-z0-9_]{2,30}$/.test(cleaned)) push({ kind: 'subreddit', value: cleaned });
  }
  return targets;
}

type Listing = { data?: { children?: { kind?: string; data?: Record<string, unknown> }[] } };

const textOf = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const numOrNull = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null);
const isoOf = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? new Date(value * 1000).toISOString() : '');

function postUrlOf(data: Record<string, unknown>, subreddit: string, id: string): string {
  const permalink = textOf(data.permalink);
  if (permalink) return `https://www.reddit.com${permalink.startsWith('/') ? '' : '/'}${permalink}`;
  return `https://www.reddit.com/r/${subreddit || 'all'}/comments/${id}`;
}

function postRow(data: Record<string, unknown>): RedditPostRow | null {
  const id = textOf(data.id);
  if (!id) return null;
  const subreddit = textOf(data.subreddit);
  return {
    id,
    title: (textOf(data.title) || `Reddit 帖子 ${id}`).slice(0, 300),
    subreddit: subreddit.slice(0, 60),
    author: textOf(data.author).slice(0, 80),
    score: numOrNull(data.score),
    comments: numOrNull(data.num_comments),
    createdAt: isoOf(data.created_utc),
    url: postUrlOf(data, subreddit, id),
  };
}

function commentRow(data: Record<string, unknown>, post: RedditPostRow): RedditCommentRow | null {
  const body = textOf(data.body);
  if (!body || body === '[deleted]' || body === '[removed]') return null;
  return {
    id: textOf(data.id) || `${post.id}-${body.slice(0, 12)}`,
    postId: post.id,
    postTitle: post.title,
    postUrl: post.url,
    text: body.slice(0, 1200),
    score: numOrNull(data.score),
    author: textOf(data.author).slice(0, 80),
    createdAt: isoOf(data.created_utc),
  };
}

function httpError(label: string, status: number) {
  return Error(`${label} 取不到：Reddit 返回 HTTP ${status}（可能被限流或地区限制，稍后再试）`);
}

async function fetchSubredditPosts(name: string, limit: number, http: HttpText): Promise<RedditPostRow[]> {
  const url = `${REDDIT_API}/r/${encodeURIComponent(name)}/top.json?t=month&limit=${limit}&raw_json=1`;
  const { status, body } = await http(url);
  if (status < 200 || status >= 300) throw httpError(`r/${name}`, status);
  let json: Listing;
  try {
    json = JSON.parse(body) as Listing;
  } catch {
    throw Error(`r/${name} 返回的不是 JSON（可能被限流或需要验证）`);
  }
  const posts = (json.data?.children ?? [])
    .map(child => postRow(child?.data ?? {}))
    .filter((post): post is RedditPostRow => post !== null);
  if (!posts.length) throw Error(`r/${name} 最近没有公开热帖`);
  return posts.slice(0, limit);
}

async function fetchPostWithComments(
  id: string,
  commentsLimit: number,
  http: HttpText,
): Promise<{ post: RedditPostRow; comments: RedditCommentRow[] }> {
  const url = `${REDDIT_API}/comments/${encodeURIComponent(id)}.json?sort=top&limit=${commentsLimit}&raw_json=1`;
  const { status, body } = await http(url);
  if (status < 200 || status >= 300) throw httpError(`帖子 ${id}`, status);
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw Error(`帖子 ${id} 返回的不是 JSON（可能被限流或需要验证）`);
  }
  const listings = (Array.isArray(parsed) ? parsed : []) as Listing[];
  const postData = listings
    .flatMap(listing => listing?.data?.children ?? [])
    .map(child => child?.data ?? {})
    .find(data => textOf(data.title) !== '');
  if (!postData) throw Error(`帖子 ${id} 没取到公开内容（可能已删除或需要登录）`);
  const post = postRow(postData);
  if (!post) throw Error(`帖子 ${id} 没取到公开内容（可能已删除或需要登录）`);
  const comments = listings
    .flatMap(listing => listing?.data?.children ?? [])
    .map(child => child?.data ?? {})
    .filter(data => textOf(data.body) !== '' && data.title === undefined)
    .map(data => commentRow(data, post))
    .filter((row): row is RedditCommentRow => row !== null)
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
    .slice(0, commentsLimit);
  return { post, comments };
}

export type RedditEvidenceInput = {
  targets?: unknown;
  limit?: unknown;
  commentsLimit?: unknown;
  http?: HttpText;
};

/**
 * 采集 Reddit 公开热帖/评论：社区取近一月热门前 N 条，帖子链接取公开一级评论并按分数排序。
 * 社区热帖数限制 5–25（默认 10），每帖评论数限制 5–50（默认 20）。
 */
export async function fetchRedditEvidence(input: RedditEvidenceInput = {}): Promise<RedditEvidenceResult> {
  const rawTargets =
    typeof input.targets === 'string'
      ? input.targets
      : Array.isArray(input.targets)
        ? input.targets.map(String).join('\n')
        : '';
  const parsed = parseRedditTargets(rawTargets);
  if (!parsed.length) {
    throw Error('没有可采集的 Reddit 社区或帖子：贴社区名（如 r/LocalLLaMA）或帖子链接');
  }
  const rawLimit = typeof input.limit === 'number' ? input.limit : typeof input.limit === 'string' ? Number(input.limit.trim()) : NaN;
  const limit = Number.isFinite(rawLimit) ? Math.min(25, Math.max(5, Math.round(rawLimit))) : 10;
  const rawComments = typeof input.commentsLimit === 'number' ? input.commentsLimit : typeof input.commentsLimit === 'string' ? Number(input.commentsLimit.trim()) : NaN;
  const commentsLimit = Number.isFinite(rawComments) ? Math.min(50, Math.max(5, Math.round(rawComments))) : 20;
  const http = input.http ?? remoteText;
  const warnings: string[] = [];
  const picked = parsed.slice(0, MAX_REDDIT_TARGETS);
  if (parsed.length > MAX_REDDIT_TARGETS) warnings.push(`一次最多采集 ${MAX_REDDIT_TARGETS} 个社区/帖子，只取前 ${MAX_REDDIT_TARGETS} 个`);

  const posts: RedditPostRow[] = [];
  const comments: RedditCommentRow[] = [];
  const failures: string[] = [];
  const seenPosts = new Set<string>();
  const seenComments = new Set<string>();
  for (const [index, target] of picked.entries()) {
    if (index > 0) await pause();
    try {
      if (target.kind === 'subreddit') {
        const list = await fetchSubredditPosts(target.value, limit, http);
        for (const post of list) {
          if (seenPosts.has(post.id)) continue;
          seenPosts.add(post.id);
          posts.push(post);
        }
      } else {
        const { post, comments: rows } = await fetchPostWithComments(target.value, commentsLimit, http);
        if (!seenPosts.has(post.id)) {
          seenPosts.add(post.id);
          posts.push(post);
        }
        for (const row of rows) {
          if (seenComments.has(row.id)) continue;
          seenComments.add(row.id);
          comments.push(row);
        }
      }
    } catch (error) {
      const label = target.kind === 'subreddit' ? `r/${target.value}` : `帖子 ${target.value}`;
      failures.push(`Reddit ${label} 采集失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (!posts.length && !comments.length) throw Error(failures[0] ?? 'Reddit 没有取到公开数据');
  warnings.push(...failures);
  posts.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  comments.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  return {
    generatedAt: new Date().toISOString(),
    targets: picked,
    posts: posts.slice(0, MAX_POSTS),
    comments: comments.slice(0, MAX_COMMENTS),
    warnings,
  };
}
