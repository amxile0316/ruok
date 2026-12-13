/**
 * X（推特）公开数据：只读 X 官方的 syndication 公开接口，不带登录态、不带 cookie。
 *
 * 实测可取字段（2026-12 验证）：点赞数、回复数、正文、发布时间、作者名与账号。
 * 拿不到的字段必须留空而不是补 0：
 * - 播放/曝光只对作者本人可见，公开接口从来没有；
 * - 转发数、书签数也不在这份公开数据里。
 */
import { remoteText, type HttpText } from './http.ts';

const SYNDICATION = 'https://cdn.syndication.twimg.com/tweet-result';

/**
 * 从任意文本里抽推文 ID：`x.com/xxx/status/<id>`、`twitter.com/xxx/status/<id>`、
 * `?id=<id>` 以及裸数字都认，重复的只留一次。
 */
export function parseXRefs(input: string): string[] {
  const ids: string[] = [];
  const push = (id: string) => {
    if (!ids.includes(id)) ids.push(id);
  };
  for (const token of input.split(/[\s,，;；]+/).map(item => item.trim()).filter(Boolean)) {
    const fromPath = /\/status(?:es)?\/(\d+)/.exec(token);
    if (fromPath) { push(fromPath[1]); continue; }
    const fromQuery = /[?&]id=(\d+)/.exec(token);
    if (fromQuery) { push(fromQuery[1]); continue; }
    if (/^\d{5,}$/.test(token)) push(token);
  }
  return ids;
}

export type XTweetStat = {
  id: string;
  createdAt: string;
  text: string;
  authorName: string;
  authorHandle: string;
  likesTotal: number | null;
  repliesTotal: number | null;
};

const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** 单条公开推文；受保护账号、已删除、被限制的帖子直接报中文错误。 */
export async function xTweetStat(id: string, http: HttpText = remoteText): Promise<XTweetStat> {
  const { status, body } = await http(`${SYNDICATION}?id=${encodeURIComponent(id)}&token=a`, {
    referer: 'https://platform.twitter.com/',
  });
  let json: {
    __typename?: string;
    id_str?: string;
    created_at?: string;
    text?: string;
    favorite_count?: number;
    conversation_count?: number;
    user?: { name?: string; screen_name?: string };
  };
  try {
    json = JSON.parse(body);
  } catch {
    throw Error(`X 返回的不是 JSON（HTTP ${status}），这条先跳过`);
  }
  if (!json.id_str) {
    throw Error(`X 没有对 ${id} 返回公开数据（HTTP ${status}），可能是受保护账号、已删除或已限制`);
  }
  return {
    id: json.id_str,
    createdAt: json.created_at || '',
    text: json.text || '',
    authorName: json.user?.name || '',
    authorHandle: json.user?.screen_name || '',
    likesTotal: count(json.favorite_count),
    repliesTotal: count(json.conversation_count),
  };
}