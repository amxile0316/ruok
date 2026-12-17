/**
 * 抖音公开数据（原型）：用本机 Chromium 渲染公开页面，截获页面自己发出的已签名请求响应。
 *
 * 为什么不直接发 HTTP：2026-12 实测，分享页返回的是 jsvmprt 混淆壳，旧 iteminfo 接口要
 * encrypt_data，web 的 aweme/detail 不带签名直接 403。页面自己打开时签名由页面 JS 算，
 * 我们只监听 /aweme/v1/web/aweme/detail/ 的响应，不登录、不带 cookie、不碰 a_bogus。
 *
 * 口径：
 * - 只读公开页面；不写任何东西到抖音；
 * - 公开页的 play_count 恒为 0（不公开），viewsTotal 一律 null，交给上层写「平台不公开播放量」；
 * - 主页只取粉丝总数，不翻作品列表。
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** 作品引用：完整链接/裸 ID 直接认；短链 v.douyin.com 只能交给页面跳转。 */
export type DouyinRef = { kind: 'id'; id: string } | { kind: 'url'; url: string };

export type DouyinWorkStat = {
  awemeId: string;
  title: string;
  publishedAt: string;
  authorName: string;
  authorSecUid: string;
  authorFollowerTotal: number | null;
  likesTotal: number | null;
  commentsTotal: number | null;
  savesTotal: number | null;
  sharesTotal: number | null;
  viewsTotal: null;
};

export type DouyinBatchInput = { refs: DouyinRef[]; secUid: string | null };

export type DouyinBatchResult = {
  works: { ref: DouyinRef; stat?: DouyinWorkStat; error?: string }[];
  followers?: { total: number | null; error?: string } | null;
};

/** 可注入的浏览器采集器：测试用假实现，运行时走子进程里的 Playwright。 */
export type DouyinRunner = (input: DouyinBatchInput) => Promise<DouyinBatchResult>;

const VIDEO_PATH = /(?:douyin\.com|iesdouyin\.com)\/(?:share\/)?video\/(\d{15,22})/gi;
const VIDEO_QUERY = /[?&](?:modal_id|aweme_id)=(\d{15,22})/gi;
const BARE_ID = /(?<!\d)(\d{15,22})(?!\d)/g;
const SHORT_LINK = /https?:\/\/v\.douyin\.com\/[A-Za-z0-9_-]+\/?/gi;
const SEC_UID_PATH = /douyin\.com\/user\/([A-Za-z0-9_-]{20,})/;
const BARE_SEC_UID = /^MS4wLjABAAAA[A-Za-z0-9_-]{20,}$/;

/**
 * 从任意文本里抽抖音作品：完整链接、分享页链接、modal_id 参数、裸数字 ID、短链都认。
 * 同一个作品号/短链只留一次；认不出的片段丢掉，由上层统一报「没有可采集的作品」。
 */
export function parseDouyinRefs(input: string): DouyinRef[] {
  const refs: DouyinRef[] = [];
  const seen = new Set<string>();
  const pushId = (id: string) => {
    if (seen.has(`id:${id}`)) return;
    seen.add(`id:${id}`);
    refs.push({ kind: 'id', id });
  };
  for (const pattern of [VIDEO_PATH, VIDEO_QUERY, BARE_ID]) {
    for (const match of input.matchAll(pattern)) pushId(match[1]);
  }
  for (const match of input.matchAll(SHORT_LINK)) {
    const url = match[0];
    if (seen.has(`url:${url}`)) continue;
    seen.add(`url:${url}`);
    refs.push({ kind: 'url', url });
  }
  return refs;
}

/** 从主页链接或裸 sec_uid 里抽账号标识；认不出给 null，不做猜测。 */
export function parseDouyinSecUid(input: string): string | null {
  const trimmed = input.trim();
  const fromUrl = SEC_UID_PATH.exec(trimmed);
  if (fromUrl) return fromUrl[1];
  return BARE_SEC_UID.test(trimmed) ? trimmed : null;
}

const WORKER = fileURLToPath(new URL('./douyin-worker.ts', import.meta.url));

/**
 * 浏览器渲染放在独立子进程里：启动慢、可能被平台风控拖住，失败或超时都不影响主服务。
 * 输入走 stdin、结果走 stdout 的 RESULT 行，和内置出片的 worker 同一套约定。
 */
export function runDouyinBrowser(input: DouyinBatchInput, timeoutMs = 180_000): Promise<DouyinBatchResult> {
  return new Promise((resolve, reject) => {
    const env: NodeJS.ProcessEnv = { ...process.env, ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}) };
    const child = spawn(process.execPath, ['--experimental-strip-types', WORKER], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let out = '';
    let err = '';
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(() => reject(Error('抖音采集超时：浏览器渲染太久，先少贴几条再试')));
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (data: string) => { out = (out + data).slice(-2_000_000); });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (data: string) => { err = (err + data).slice(-8_000); });
    child.once('error', error => finish(() => reject(error)));
    child.once('close', code => {
      const line = out.split('\n').filter(item => item.startsWith('RESULT:')).at(-1);
      if (code === 0 && line) {
        try {
          const parsed = JSON.parse(line.slice(7)) as DouyinBatchResult;
          finish(() => resolve(parsed));
          return;
        } catch { /* 落到下面的报错 */ }
      }
      finish(() => reject(Error(`抖音采集失败：${(err.trim() || out.trim() || `退出码 ${code}`).split('\n').slice(-6).join(' ')}`)));
    });
    child.stdin.end(JSON.stringify(input));
  });
}
