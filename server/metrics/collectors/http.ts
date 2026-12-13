/**
 * 采集器共用的最小 HTTP：只要能拿到状态码与文本。
 * 只带普通浏览器的 UA 与 Referer，不带 cookie、不带登录态——公开数据采集不做任何登录模拟。
 */
import { proxyGet, systemProxy } from './proxy.ts';

export const BROWSER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export type HttpText = (url: string, init?: { referer?: string }) => Promise<{ status: number; body: string }>;

export const remoteText: HttpText = async (url, init) => {
  const headers: Record<string, string> = {
    'User-Agent': BROWSER_AGENT,
    ...(init?.referer ? { Referer: init.referer } : {}),
    Accept: 'application/json, text/plain, */*',
  };
  // 有系统代理就走隧道：Node 的 fetch 不读系统代理，域外站点会直接连超时。
  const proxy = systemProxy();
  try {
    if (proxy) return await proxyGet(url, headers, proxy);
    const response = await fetch(url, { headers });
    return { status: response.status, body: await response.text() };
  } catch (error) {
    const host = new URL(url).host;
    const reason = error instanceof Error ? error.message : String(error);
    const via = proxy ? `经代理 ${proxy.host}:${proxy.port}` : '';
    throw Error(`连不上 ${host}${via}（${reason}）`);
  }
};

/** 连续请求同一站点之间留一点间隔，避免被当成爬虫直接风控。 */
export const pause = (ms = 120) => new Promise<void>(resolve => setTimeout(resolve, ms));