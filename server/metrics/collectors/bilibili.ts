/**
 * B 站公开数据：只读公开接口，不带登录态。
 *
 * 覆盖面（本文件负责的部分）：
 * - 单个作品：x/web-interface/view     → 标题、发布、累计播放/点赞/评论/收藏/转发/弹幕/投币
 * - 账号粉丝：x/relation/stat          → 累计粉丝
 * - 账号作品：x/space/wbi/arc/search   → 需要 wbi 签名，只用公开的 nav 接口取密钥
 *
 * 三条硬约定：
 * 1. 平台给的都是「累计值」，本文件只做原样取回，换算成当天增量由 server/metrics/collect.ts 负责；
 * 2. 412 是 B 站风控，不当成「没有数据」，而是抛出可读的中文错误，让界面能提示用户换输入方式；
 * 3. 只请求 GET、只读、不写任何东西到 B 站。
 */
import { createHash } from 'node:crypto';
import { pause, remoteText, type HttpText } from './http.ts';

export const BILIBILI_API = 'https://api.bilibili.com';
const REFERER = 'https://www.bilibili.com/';

/** BV 号是 BV1 + 9 位 base58 字符；av 号是纯数字。 */
const BV_PATTERN = /BV1[0-9A-HJ-NP-Za-km-z]{9}/g;
const AV_PATTERN = /(?<![0-9A-Za-z])av(\d{2,})/gi;

/**
 * 从任意文本里抽作品号：BV 号、av 号、完整链接都认，重复的只保留一次。
 * 认不出的片段直接丢掉，交给上层「没有可采集的作品」统一报错。
 */
export function parseBilibiliRefs(input: string): string[] {
  const refs: string[] = [];
  const push = (id: string) => {
    if (!refs.includes(id)) refs.push(id);
  };
  for (const match of input.matchAll(BV_PATTERN)) push(match[0]);
  for (const match of input.matchAll(AV_PATTERN)) push(`av${match[1]}`);
  return refs;
}

/** 从空间链接或纯数字里抽 UID；抽不到给 null，不做猜测。 */
export function parseBilibiliMid(input: string): string | null {
  const fromUrl = /space\.bilibili\.com\/(\d{3,})/.exec(input);
  if (fromUrl) return fromUrl[1];
  const trimmed = input.trim();
  return /^\d{3,}$/.test(trimmed) ? trimmed : null;
}

/** wbi 签名的固定换位表，B 站前端硬编码，顺序不能改。 */
const MIXIN_ORDER = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
  37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];

export type WbiKeys = { imgKey: string; subKey: string };

const fileName = (url?: string) => (url ?? '').split('/').pop()?.split('.')[0] ?? '';

/** 签名密钥取自公开的 nav 接口：未登录也能拿到，只是不带登录信息。 */
export async function wbiKeys(http: HttpText = remoteText): Promise<WbiKeys> {
  const { body } = await http(`${BILIBILI_API}/x/web-interface/nav`, { referer: REFERER });
  const json = JSON.parse(body) as { data?: { wbi_img?: { img_url?: string; sub_url?: string } } };
  const imgKey = fileName(json.data?.wbi_img?.img_url);
  const subKey = fileName(json.data?.wbi_img?.sub_url);
  if (!imgKey || !subKey) throw Error('B 站没有返回签名密钥，账号作品列表暂时取不到，先用作品链接或 BV 号采集');
  return { imgKey, subKey };
}

/**
 * wbi 签名：参数按字典序拼成 query，再串上换位后的 mixinKey 做 md5。
 * 时间戳可注入，测试里用固定值就能断言签名结果。
 */
export function signWbi(params: Record<string, string>, keys: WbiKeys, at: number = Date.now()): string {
  const raw = keys.imgKey + keys.subKey;
  const mixinKey = MIXIN_ORDER.map(index => raw[index] ?? '').join('').slice(0, 32);
  const query = new URLSearchParams({ ...params, wts: String(Math.round(at / 1000)) });
  const base = [...query.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value.replace(/[!'()*]/g, ''))}`)
    .join('&');
  return `${base}&w_rid=${createHash('md5').update(base + mixinKey).digest('hex')}`;
}

export type BilibiliWorkStat = {
  bvid: string;
  /** 作品 aid：评论接口需要，view 不返回时留 null。 */
  aid: number | null;
  title: string;
  publishedAt: string;
  durationSec: number | null;
  ownerMid: string;
  ownerName: string;
  viewsTotal: number | null;
  likesTotal: number | null;
  commentsTotal: number | null;
  savesTotal: number | null;
  sharesTotal: number | null;
  danmaku: number | null;
  coins: number | null;
};

const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/**
 * 412 是 B 站的频率风控，不是「没有数据」：同一个请求间隔重试两次通常就能过，第三次还不行才报错。
 * 只重试风控，其他错误（比如作品不存在）立刻抛出，别把真错误拖成慢失败。
 */
async function retry412<T>(work: () => Promise<T>, attempts = 3): Promise<T> {
  let last: unknown;
  for (let index = 0; index < attempts; index++) {
    try {
      return await work();
    } catch (error) {
      last = error;
      if (!(error instanceof Error) || !error.message.includes('风控')) throw error;
      await pause(400 * (index + 1));
    }
  }
  throw last;
}

/** 单作品公开统计。ref 可以是 BV 号或 av 号，返回里统一成 BV 号。 */
export async function bilibiliWorkStat(ref: string, http: HttpText = remoteText): Promise<BilibiliWorkStat> {
  return retry412(() => workStatOnce(ref, http));
}

async function workStatOnce(ref: string, http: HttpText): Promise<BilibiliWorkStat> {
  const query = ref.toLowerCase().startsWith('av') ? `aid=${encodeURIComponent(ref.slice(2))}` : `bvid=${encodeURIComponent(ref)}`;
  const { status, body } = await http(`${BILIBILI_API}/x/web-interface/view?${query}`, { referer: REFERER });
  if (status === 412) throw Error('B 站接口触发了风控（412），等一会儿再采');
  let json: {
    code?: number;
    message?: string;
    data?: {
      aid?: number;
      bvid?: string;
      title?: string;
      pubdate?: number;
      duration?: number;
      owner?: { mid?: number; name?: string };
      stat?: Record<string, unknown>;
    };
  };
  try {
    json = JSON.parse(body);
  } catch {
    throw Error(`B 站返回的不是 JSON（HTTP ${status}），这次先跳过`);
  }
  if (json.code !== 0 || !json.data) throw Error(`B 站取不到 ${ref}：${json.message || `code ${json.code}`}`);
  const data = json.data;
  const stat = data.stat ?? {};
  return {
    bvid: data.bvid || ref,
    aid: count(data.aid),
    title: data.title || '',
    publishedAt: typeof data.pubdate === 'number' ? new Date(data.pubdate * 1000).toISOString() : '',
    durationSec: typeof data.duration === 'number' && Number.isFinite(data.duration) && data.duration >= 0 ? Math.round(data.duration) : null,
    ownerMid: data.owner?.mid === undefined ? '' : String(data.owner.mid),
    ownerName: data.owner?.name || '',
    viewsTotal: count(stat.view),
    likesTotal: count(stat.like),
    commentsTotal: count(stat.reply),
    savesTotal: count(stat.favorite),
    sharesTotal: count(stat.share),
    danmaku: count(stat.danmaku),
    coins: count(stat.coin),
  };
}

/** 账号累计粉丝；取不到返回 null，账号主页隐藏粉丝数时 B 站本来就不返回。 */
export async function bilibiliFollowers(mid: string, http: HttpText = remoteText): Promise<number | null> {
  const { body } = await http(`${BILIBILI_API}/x/relation/stat?vmid=${encodeURIComponent(mid)}`, { referer: REFERER });
  try {
    const json = JSON.parse(body) as { code?: number; data?: { follower?: number } };
    return count(json.data?.follower);
  } catch {
    return null;
  }
}

/** 账号最近作品：走 wbi 签名接口，返回 BV 号列表；列表本身不含完整互动数据，仍需逐个取 view。 */
export async function bilibiliAccountRefs(mid: string, limit: number, http: HttpText = remoteText): Promise<string[]> {
  return retry412(() => accountRefsOnce(mid, limit, http));
}

async function accountRefsOnce(mid: string, limit: number, http: HttpText): Promise<string[]> {
  const keys = await wbiKeys(http);
  const query = signWbi({ mid, ps: String(limit), pn: '1', order: 'pubdate', platform: 'web' }, keys);
  const { status, body } = await http(`${BILIBILI_API}/x/space/wbi/arc/search?${query}`, {
    referer: `https://space.bilibili.com/${mid}/video`,
  });
  if (status === 412) throw Error('B 站账号作品列表触发了风控（412），先用作品链接或 BV 号逐个采集');
  let json: { code?: number; message?: string; data?: { list?: { vlist?: { bvid?: string }[] } } };
  try {
    json = JSON.parse(body);
  } catch {
    throw Error(`B 站账号作品列表返回的不是 JSON（HTTP ${status}）`);
  }
  if (json.code !== 0) throw Error(`B 站账号作品列表取不到：${json.message || `code ${json.code}`}`);
  return (json.data?.list?.vlist ?? []).flatMap(item => (item.bvid ? [item.bvid] : []));
}

/**
 * 批量取作品统计：一条失败只记警告，不让整次采集失败。
 * 请求之间有间隔，避免连续打同一个接口被风控。
 */
export async function bilibiliWorkStats(refs: string[], http: HttpText = remoteText) {
  const works: BilibiliWorkStat[] = [];
  const warnings: string[] = [];
  for (const [index, ref] of refs.entries()) {
    if (index > 0) await pause();
    let stat: BilibiliWorkStat;
    try {
      stat = await bilibiliWorkStat(ref, http);
    } catch (error) {
      warnings.push(`${ref} 没采到：${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (!works.some(work => work.bvid === stat.bvid)) works.push(stat);
  }
  return { works, warnings };
}