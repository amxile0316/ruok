/**
 * 抖音浏览器采集器：只用本机已带的 Chromium（出片同一套），不新增依赖。
 *
 * 关键点：
 * - 页面自己发 /aweme/v1/web/aweme/detail/ 时会带齐签名，我们只读响应，不自己拼接口；
 * - 用 --no-proxy-server 直连抖音：Windows 系统代理常把国内站点重置；
 * - 有些网络只有 IPv6 能到 www.douyin.com（IPv4 超时），这时用 host-resolver-rules 把域名指到 AAAA；
 * - 每个作品新开一页、页间留间隔，失败只影响这一条。
 */
import dns from 'node:dns/promises';
import net from 'node:net';
import { chromium, type Browser, type BrowserContext, type Page, type Response } from 'playwright-core';
import { chromePath } from '../../general/runtime-tools.ts';
import type { DouyinRef, DouyinWorkStat } from './douyin.ts';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const DETAIL_API = '/aweme/v1/web/aweme/detail/';
const PROFILE_API = '/aweme/v1/web/user/profile/other/';
const PAGE_TIMEOUT = 30_000;
const DATA_TIMEOUT = 25_000;

export type DouyinBrowser = {
  workStat(ref: DouyinRef): Promise<DouyinWorkStat>;
  followers(secUid: string): Promise<number | null>;
  close(): Promise<void>;
};

type RawDetail = {
  aweme_id?: string;
  desc?: string;
  create_time?: number;
  statistics?: Record<string, unknown>;
  author?: { nickname?: string; sec_uid?: string; follower_count?: number };
};

const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

function tcpReachable(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise(resolve => {
    const socket = net.connect({ host, port });
    const done = (ok: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/** IPv4 连不上而 DNS 有 AAAA 时，让 Chromium 走 IPv6；正常网络不加规则。 */
async function hostRules(): Promise<string | undefined> {
  try {
    const v4 = await dns.resolve4('www.douyin.com');
    if (v4.length && (await Promise.all(v4.map(ip => tcpReachable(ip, 443, 1500)))).some(Boolean)) return undefined;
    const v6 = await dns.resolve6('www.douyin.com');
    if (v6.length) return `MAP www.douyin.com [${v6[0]}]`;
  } catch {
    // 解析不出来就按系统 DNS 走，让浏览器自己报错
  }
  return undefined;
}

function toStat(raw: RawDetail): DouyinWorkStat {
  const stat = raw.statistics ?? {};
  return {
    awemeId: String(raw.aweme_id ?? ''),
    title: String(raw.desc ?? '').trim(),
    publishedAt: typeof raw.create_time === 'number' ? new Date(raw.create_time * 1000).toISOString() : '',
    authorName: raw.author?.nickname ?? '',
    authorSecUid: raw.author?.sec_uid ?? '',
    authorFollowerTotal: count(raw.author?.follower_count),
    likesTotal: count(stat.digg_count),
    commentsTotal: count(stat.comment_count),
    savesTotal: count(stat.collect_count),
    sharesTotal: count(stat.share_count),
    viewsTotal: null,
  };
}

function waitForDetail(page: Page, ref: DouyinRef): Promise<RawDetail> {
  return new Promise((resolve, reject) => {
    let done = false;
    const cleanup = () => {
      clearTimeout(timer);
      page.off('response', onResponse);
    };
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      cleanup();
      reject(Error('抖音页面没有返回作品数据（可能视频已删除、要求安全验证或网络不通）'));
    }, DATA_TIMEOUT);
    const onResponse = async (response: Response) => {
      if (done) return;
      const url = response.url();
      if (!url.includes(DETAIL_API)) return;
      if (ref.kind === 'id' && !url.includes(`aweme_id=${ref.id}`)) return;
      try {
        const json = (await response.json()) as { aweme_detail?: RawDetail };
        const detail = json.aweme_detail;
        if (!detail || !detail.aweme_id) return;
        done = true;
        cleanup();
        resolve(detail);
      } catch {
        // 响应不是 JSON 就继续等下一个
      }
    };
    page.on('response', onResponse);
  });
}

function waitForFollowers(page: Page): Promise<number | null> {
  return new Promise((resolve, reject) => {
    let done = false;
    const cleanup = () => {
      clearTimeout(timer);
      page.off('response', onResponse);
    };
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      cleanup();
      reject(Error('抖音没有返回该账号的粉丝数（可能链接不对、要求安全验证或网络不通）'));
    }, DATA_TIMEOUT);
    const onResponse = async (response: Response) => {
      if (done) return;
      if (!response.url().includes(PROFILE_API)) return;
      try {
        const json = (await response.json()) as {
          user?: { follower_count?: number };
          user_profile?: { follower_count?: number };
        };
        done = true;
        cleanup();
        resolve(count(json.user?.follower_count) ?? count(json.user_profile?.follower_count));
      } catch {
        // 继续等下一个
      }
    };
    page.on('response', onResponse);
  });
}

export async function openDouyinBrowser(): Promise<DouyinBrowser> {
  const rule = await hostRules();
  const args = ['--no-proxy-server', '--disable-quic', '--disable-blink-features=AutomationControlled'];
  if (rule) args.push(`--host-resolver-rules=${rule}`);
  const browser: Browser = await chromium.launch({ executablePath: chromePath(), headless: true, args, timeout: 30_000 });
  const context: BrowserContext = await browser.newContext({
    userAgent: USER_AGENT,
    locale: 'zh-CN',
    viewport: { width: 1280, height: 800 },
  });

  return {
    async workStat(ref: DouyinRef): Promise<DouyinWorkStat> {
      const page = await context.newPage();
      try {
        const target = ref.kind === 'id' ? `https://www.douyin.com/video/${ref.id}` : ref.url;
        const pending = waitForDetail(page, ref);
        try {
          await page.goto(target, { waitUntil: 'commit', timeout: PAGE_TIMEOUT });
        } catch {
          // 首屏资源可能拖慢，但接口响应往往已经回来了，继续等数据
        }
        const detail = await pending;
        const stat = toStat(detail);
        if (!stat.awemeId) throw Error('抖音返回的作品数据里没有作品号');
        return stat;
      } finally {
        await page.close().catch(() => {});
      }
    },
    async followers(secUid: string): Promise<number | null> {
      const page = await context.newPage();
      try {
        const pending = waitForFollowers(page);
        try {
          await page.goto(`https://www.douyin.com/user/${encodeURIComponent(secUid)}`, { waitUntil: 'commit', timeout: PAGE_TIMEOUT });
        } catch {
          // 同上：页面慢不等于接口没回来
        }
        return await pending;
      } finally {
        await page.close().catch(() => {});
      }
    },
    async close(): Promise<void> {
      await browser.close().catch(() => {});
    },
  };
}
