/**
 * 小红书公开数据（原型）：最保守路线，沿用 OPERATIONS-DATA.md 阶段 3 的约定。
 *
 * - 只用用户已登录的持久化浏览器会话（profile 放 standardDataRoot()，不写 cookie 文件）；
 * - 只读笔记页已渲染的 window.__INITIAL_STATE__.note.noteDetailMap，不调签名接口、不算 x-s；
 * - 笔记链接必须带 xsec_token（裸链接会被 300031 拦住）；缺 token、未登录都直接给中文提示；
 * - 公开页只有点赞/收藏/评论/分享，没有播放量，viewsTotal 一律 null。
 */
import { fileURLToPath } from 'node:url';
import { spawnWorker } from './browser-worker.ts';

export type XhsRef = { noteId: string; url: string };

/** 小红书笔记页首屏已渲染的公开评论（不滚动加载更多、不调签名接口）。 */
export type XhsCommentStat = {
  id: string;
  noteId: string;
  text: string;
  likes: number | null;
  author: string;
  authorId: string;
  createdAt: string;
};

export type XhsNoteStat = {
  noteId: string;
  title: string;
  publishedAt: string;
  authorName: string;
  authorId: string;
  likesTotal: number | null;
  commentsTotal: number | null;
  savesTotal: number | null;
  sharesTotal: number | null;
  viewsTotal: null;
  /** 仅当采集时要求带评论才会出现；首屏没有评论时为空数组。 */
  comments?: XhsCommentStat[];
};

export type XhsBatchInput = { refs: XhsRef[]; comments?: boolean; commentsLimit?: number };
export type XhsBatchResult = { notes: { ref: XhsRef; stat?: XhsNoteStat; error?: string }[] };
export type XhsRunner = (input: XhsBatchInput) => Promise<XhsBatchResult>;
export type XhsLoginResult = { ok: boolean; message: string };

const NOTE_URL = /https?:\/\/(?:www\.)?(?:xiaohongshu\.com|rednote\.com)\/(?:explore|discovery\/item)\/([0-9a-f]{24})(\?[^\s]*)?/gi;
const BARE_NOTE_ID = /(?<![0-9a-f])([0-9a-f]{24})(?![0-9a-f])/gi;

/**
 * 从文本里抽笔记链接：只认 /explore/<24 位 id> 或 /discovery/item/<id>，且必须带 xsec_token。
 * 缺 token 的链接与裸编号单独放进 problems，由上层转成中文警告。
 */
export function parseXhsRefs(input: string): { refs: XhsRef[]; problems: string[] } {
  const refs: XhsRef[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  const rest = input.replace(NOTE_URL, (whole, id: string) => {
    if (seen.has(id)) return ' ';
    seen.add(id);
    let url: URL;
    try {
      url = new URL(whole);
    } catch {
      problems.push(`笔记 ${id} 的链接格式不对`);
      return ' ';
    }
    const token = url.searchParams.get('xsec_token');
    if (!token) {
      problems.push(`笔记 ${id} 的链接缺少 xsec_token：请从搜索结果或分享里复制完整链接`);
      return ' ';
    }
    const source = url.searchParams.get('xsec_source');
    const host = /rednote\.com$/i.test(url.hostname) ? 'www.rednote.com' : 'www.xiaohongshu.com';
    const query = new URLSearchParams({ xsec_token: token, ...(source ? { xsec_source: source } : {}) });
    refs.push({ noteId: id, url: `https://${host}/explore/${id}?${query.toString()}` });
    return ' ';
  });
  for (const match of rest.matchAll(BARE_NOTE_ID)) {
    const id = match[1];
    if (seen.has(id)) continue;
    seen.add(id);
    problems.push(`笔记 ${id} 只有编号没有链接：需要带 xsec_token 的完整分享链接`);
  }
  if (input.trim() && !refs.length && !problems.length) {
    problems.push('没从输入里认出小红书笔记链接：需要 https://www.xiaohongshu.com/explore/<id>?xsec_token=… 的完整链接');
  }
  return { refs, problems };
}

/** 小红书互动数常是字符串："85"、"1.2万"、"10万+"；认不出（如"赞"）给 null，不猜。 */
export function parseXhsCount(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.round(raw) : null;
  if (typeof raw !== 'string') return null;
  const text = raw.trim().replace(/,/g, '');
  if (!text) return null;
  const match = /^(\d+(?:\.\d+)?)\s*(万|w|W)?\s*\+?$/.exec(text);
  if (!match) return null;
  const base = Number(match[1]);
  if (!Number.isFinite(base)) return null;
  return Math.round(match[2] ? base * 10_000 : base);
}

const textOf = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** 页面里只取需要的字段（整块 __INITIAL_STATE__ 可能几 MB），再在 Node 侧归一成统计。 */
export function xhsStatFromRaw(raw: unknown, fallbackId: string): XhsNoteStat | null {
  if (!raw || typeof raw !== 'object') return null;
  const note = raw as Record<string, unknown>;
  const interact = (note.interactInfo ?? {}) as Record<string, unknown>;
  const user = (note.user ?? {}) as Record<string, unknown>;
  const time = number(note.time) ?? (typeof note.time === 'string' && Number.isFinite(Number(note.time)) ? Number(note.time) : null);
  return {
    noteId: textOf(note.noteId) || fallbackId,
    title: textOf(note.title),
    publishedAt: time === null ? '' : new Date(time).toISOString(),
    authorName: textOf(user.nickname),
    authorId: textOf(user.userId),
    likesTotal: parseXhsCount(interact.likedCount),
    commentsTotal: parseXhsCount(interact.commentCount),
    savesTotal: parseXhsCount(interact.collectedCount),
    sharesTotal: parseXhsCount(interact.shareCount),
    viewsTotal: null,
  };
}

/**
 * 从笔记页 __INITIAL_STATE__ 的 comments 原始结构里归一首页评论；
 * 兼容 comments.list / comments 数组、content 或 noteContent 文本、likeCount/likedCount 数字或「1.2万」。
 * 按点赞降序，过滤空文本与重复 id，最多取 limit 条（上限 50）。
 */
export function xhsCommentsFromRaw(raw: unknown, fallbackNoteId: string, limit = 20): XhsCommentStat[] {
  if (!raw || typeof raw !== 'object') return [];
  const root = raw as Record<string, unknown> | unknown[];
  const list = Array.isArray(root)
    ? root
    : Array.isArray((root as Record<string, unknown>).list)
      ? ((root as Record<string, unknown>).list as unknown[])
      : Array.isArray((root as Record<string, unknown>).comments)
        ? ((root as Record<string, unknown>).comments as unknown[])
        : [];
  const rows: XhsCommentStat[] = [];
  const seen = new Set<string>();
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const nested = item.noteContent && typeof item.noteContent === 'object' ? (item.noteContent as Record<string, unknown>) : null;
    const text = textOf(item.content) || textOf(item.noteContent) || textOf(nested?.content);
    if (!text) continue;
    const id = textOf(item.id) || textOf(item.commentId) || `${fallbackNoteId}-${text.slice(0, 12)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const userInfo = (item.userInfo ?? item.user ?? {}) as Record<string, unknown>;
    const author = textOf(userInfo.nickname) || textOf(item.nickname);
    const authorId = textOf(userInfo.userId) || textOf(item.userId);
    const rawTime = item.createTime ?? item.time ?? item.createdAt;
    const time = typeof rawTime === 'number' && Number.isFinite(rawTime) ? rawTime : typeof rawTime === 'string' && Number.isFinite(Number(rawTime)) ? Number(rawTime) : null;
    const createdAt = time === null ? '' : new Date(time < 1e12 ? time * 1000 : time).toISOString();
    rows.push({
      id,
      noteId: fallbackNoteId,
      text: text.slice(0, 1200),
      likes: parseXhsCount(item.likeCount ?? item.likedCount ?? item.like_count),
      author: author.slice(0, 80),
      authorId,
      createdAt,
    });
  }
  rows.sort((a, b) => (b.likes ?? -1) - (a.likes ?? -1));
  return rows.slice(0, Math.min(50, Math.max(1, Math.round(limit))));
}

/** 从 window.__INITIAL_STATE__ 里取单篇笔记；未登录时 noteDetailMap 只有 "undefined" 占位，返回 null。 */
export function extractXhsNote(state: unknown, noteId: string): XhsNoteStat | null {
  const map = (state as { note?: { noteDetailMap?: Record<string, unknown> } } | null)?.note?.noteDetailMap;
  if (!map || typeof map !== 'object') return null;
  const pick = (entry: unknown) => (entry as { note?: Record<string, unknown> } | null)?.note;
  let note = pick(map[noteId]);
  if (!note) {
    for (const key of Object.keys(map)) {
      if (key === 'undefined') continue;
      note = pick(map[key]);
      if (note) break;
    }
  }
  return xhsStatFromRaw(note, noteId);
}

/**
 * 登录成功的页面信号：必须离开 /login。
 * 登录页本身就会下发游客 web_session，只看 cookie 会把未登录误判成已登录。
 */
export function leftLoginPage(url: string): boolean {
  try {
    const parsed = new URL(url);
    return /(^|\.)xiaohongshu\.com$/i.test(parsed.hostname) && !parsed.pathname.startsWith('/login');
  } catch {
    return false;
  }
}

const WORKER = fileURLToPath(new URL('./xhs-worker.ts', import.meta.url));
const LOGIN_WORKER = fileURLToPath(new URL('./xhs-login-worker.ts', import.meta.url));

export async function runXhsBrowser(input: XhsBatchInput, timeoutMs = 180_000): Promise<XhsBatchResult> {
  try {
    return await spawnWorker<XhsBatchResult>(WORKER, input, timeoutMs, '小红书采集超时：浏览器渲染太久，先少贴几条再试');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw Error(message.startsWith('小红书') ? message : `小红书采集失败：${message}`);
  }
}

/** 打开可见的登录窗口让用户扫码，登录成功或窗口关闭后返回。 */
export async function runXhsLogin(timeoutMs = 210_000): Promise<XhsLoginResult> {
  try {
    return await spawnWorker<XhsLoginResult>(LOGIN_WORKER, {}, timeoutMs, '小红书登录窗口等待超时');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, message: message.startsWith('小红书') ? message : `小红书登录失败：${message}` };
  }
}
