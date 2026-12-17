/**
 * 浏览器采集器共用的网络判断：有些网络 IPv4 到国内站点超时、只有 IPv6 通，
 * 而 Chromium 会先试 IPv4 然后卡死。这里先探 IPv4，连不上再让 Chromium 用 AAAA。
 */
import dns from 'node:dns/promises';
import net from 'node:net';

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

/** 返回 Chromium 的 --host-resolver-rules 值；所有域名 IPv4 都通时返回 undefined。 */
export async function directHostRules(hosts: string[]): Promise<string | undefined> {
  const rules: string[] = [];
  for (const host of hosts) {
    try {
      const v4 = await dns.resolve4(host);
      if (v4.length && (await Promise.all(v4.map(ip => tcpReachable(ip, 443, 1500)))).some(Boolean)) continue;
      const v6 = await dns.resolve6(host);
      if (v6.length) rules.push(`MAP ${host} [${v6[0]}]`);
    } catch {
      // 解析不出来就不加规则，按系统 DNS 走，让浏览器自己报错
    }
  }
  return rules.length ? rules.join(', ') : undefined;
}
