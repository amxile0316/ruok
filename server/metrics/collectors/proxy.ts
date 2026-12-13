/**
 * 采集用的 HTTP 出口：有系统代理就走代理隧道，没有就直连。
 *
 * 为什么需要它：Node 内建的 fetch 不读 Windows 的系统代理，本机开着本地代理时
 * X 这类域外站点会直接连超时（实测 connect timeout），而浏览器/Electron 是通的。
 *
 * 只支持 HTTP 代理的 CONNECT 隧道（Windows 系统代理与常见的本地代理都是这种）；
 * SOCKS 不在这里处理，配了也当直连，宁可报错也不静默走错路。
 */
import { execFileSync } from 'node:child_process';
import net from 'node:net';
import tls from 'node:tls';

export type Proxy = { host: string; port: number };

const REG_PATH = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';

/** 注册表里的 ProxyServer 既可能是 host:port，也可能是 http=host:port;https=host:port。 */
export function parseProxyValue(raw: string): Proxy | null {
  const text = raw.trim();
  if (!text) return null;
  // https= 优先：同一个值里同时写了 http= 与 https= 时，采集走的是 https 那条。
  const pick = /(?:^|;)\s*https=([^;]+)/i.exec(text)?.[1] ?? /(?:^|;)\s*http=([^;]+)/i.exec(text)?.[1] ?? text;
  const cleaned = pick.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  // 还带 = 说明是 socks=... 这类不支持的写法，宁可当直连也不猜。
  if (cleaned.includes('=')) return null;
  const match = /^([^:]+):(\d{2,5})$/.exec(cleaned);
  if (!match) return null;
  const port = Number(match[2]);
  if (!Number.isFinite(port) || port <= 0 || port > 65535) return null;
  return { host: match[1], port };
}

const regQuery = (name: string) => {
  try {
    return execFileSync('reg', ['query', REG_PATH, '/v', name], { encoding: 'utf8', windowsHide: true });
  } catch {
    return '';
  }
};

let cached: { proxy: Proxy | null } | undefined;

/**
 * 出口代理：环境变量优先（RUOK_METRICS_PROXY 方便排查），其次 Windows 系统代理。
 * 结果缓存一次，采集一批作品不会反复读注册表。
 */
export function systemProxy(): Proxy | null {
  if (cached) return cached.proxy;
  const fromEnv =
    parseProxyValue(process.env.RUOK_METRICS_PROXY ?? '') ??
    parseProxyValue(process.env.HTTPS_PROXY ?? process.env.https_proxy ?? process.env.HTTP_PROXY ?? process.env.http_proxy ?? '');
  let proxy = fromEnv;
  if (!proxy && process.platform === 'win32') {
    const enabled = /ProxyEnable\s+REG_DWORD\s+0x1/.test(regQuery('ProxyEnable'));
    if (enabled) proxy = parseProxyValue(/ProxyServer\s+REG_SZ\s+(.+)/.exec(regQuery('ProxyServer'))?.[1] ?? '');
  }
  cached = { proxy };
  return proxy;
}

/** 测试用：忘掉缓存，换环境变量后立刻生效。 */
export const resetSystemProxyCache = () => {
  cached = undefined;
};

const readUntil = (socket: net.Socket, marker: string) =>
  new Promise<{ text: string; rest: Buffer }>((resolve, reject) => {
    let buffered = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      const at = buffered.indexOf(marker);
      if (at < 0) return;
      cleanup();
      resolve({ text: buffered.subarray(0, at).toString('latin1'), rest: buffered.subarray(at + marker.length) });
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const cleanup = () => {
      socket.off('data', onData);
      socket.off('error', onError);
    };
    socket.on('data', onData);
    socket.on('error', onError);
  });

const readToEnd = (socket: net.Socket) =>
  new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    socket.on('data', (chunk: Buffer) => chunks.push(chunk));
    socket.on('end', () => resolve(Buffer.concat(chunks)));
    socket.on('error', reject);
  });

/** 把 chunked 传输解码成原文；不是 chunked 就别调用它。 */
export function dechunk(body: Buffer): Buffer {
  const parts: Buffer[] = [];
  let offset = 0;
  while (offset < body.length) {
    const lineEnd = body.indexOf('\r\n', offset);
    if (lineEnd < 0) break;
    const size = Number.parseInt(body.subarray(offset, lineEnd).toString('latin1').split(';')[0].trim(), 16);
    if (!Number.isFinite(size) || size <= 0) break;
    parts.push(body.subarray(lineEnd + 2, lineEnd + 2 + size));
    offset = lineEnd + 2 + size + 2;
  }
  return Buffer.concat(parts);
}

/** 只认状态行 + 头 + 体；chunked 与 Content-Encoding 交给调用方（我们只请求 identity）。 */
export function parseHttpResponse(raw: Buffer): { status: number; body: string } {
  const marker = Buffer.from('\r\n\r\n', 'latin1');
  const at = raw.indexOf(marker);
  if (at < 0) return { status: 0, body: raw.toString('utf8') };
  const head = raw.subarray(0, at).toString('latin1').split('\r\n');
  const status = Number(head[0]?.split(' ')[1] ?? 0);
  const headers = new Map<string, string>();
  for (const line of head.slice(1)) {
    const colon = line.indexOf(':');
    if (colon > 0) headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
  }
  const payload = raw.subarray(at + marker.length);
  const body = /chunked/i.test(headers.get('transfer-encoding') ?? '') ? dechunk(payload).toString('utf8') : payload.toString('utf8');
  return { status, body };
}

/** 通过 HTTP 代理的 CONNECT 隧道发一个 GET，返回状态码与文本。 */
export async function proxyGet(url: string, headers: Record<string, string>, proxy: Proxy): Promise<{ status: number; body: string }> {
  const target = new URL(url);
  const port = Number(target.port || 443);
  const socket = net.connect({ host: proxy.host, port: proxy.port });
  socket.setTimeout(15_000, () => socket.destroy(Error('代理连接超时')));
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('error', reject);
  });
  socket.write(`CONNECT ${target.hostname}:${port} HTTP/1.1\r\nHost: ${target.hostname}:${port}\r\n\r\n`);
  const tunnel = await readUntil(socket, '\r\n\r\n');
  if (!/^HTTP\/1\.[01] 200/.test(tunnel.text)) {
    socket.destroy();
    throw Error(`代理 ${proxy.host}:${proxy.port} 没有放行 ${target.hostname}（${tunnel.text.split('\r\n')[0] || '无响应'}）`);
  }
  if (tunnel.rest.length) socket.unshift(tunnel.rest);
  socket.setTimeout(0);
  const secure = tls.connect({ socket, servername: target.hostname });
  secure.setTimeout(20_000, () => secure.destroy(Error('代理隧道读取超时')));
  await new Promise<void>((resolve, reject) => {
    secure.once('secureConnect', resolve);
    secure.once('error', reject);
  });
  const head = [`GET ${target.pathname}${target.search} HTTP/1.1`, `Host: ${target.host}`]
    .concat(Object.entries(headers).map(([key, value]) => `${key}: ${value}`))
    .concat(['Accept-Encoding: identity', 'Connection: close', '', ''])
    .join('\r\n');
  secure.write(head);
  const raw = await readToEnd(secure);
  secure.destroy();
  return parseHttpResponse(raw);
}