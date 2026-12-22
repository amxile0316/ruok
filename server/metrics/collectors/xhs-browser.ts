/**
 * 小红书浏览器会话：持久化 profile 放 standardDataRoot() 下，不写任何 cookie 文件。
 *
 * - 登录：openXhsLoginWindow 打开可见窗口让用户扫码，检测到 web_session 后自动关窗；
 * - 采集：openXhsBrowser 无头打开同一 profile，只读笔记页 __INITIAL_STATE__；
 * - 页面跳 /login 或 /404?error_code=300031 时直接给中文原因，不硬撞。
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type BrowserContext, type Page } from 'playwright-core';
import platform from '../../platform.ts';
import { chromePath } from '../../general/runtime-tools.ts';
import { directHostRules } from './browser-net.ts';
import { pause } from './http.ts';
import { leftLoginPage, xhsCommentsFromRaw, xhsStatFromRaw, type XhsLoginResult, type XhsNoteStat, type XhsRef } from './xhs.ts';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const LOGIN_URL = 'https://www.xiaohongshu.com/login';

export type XhsBrowser = {
  loggedIn(): Promise<boolean>;
  noteStat(ref: XhsRef, options?: { comments?: boolean; commentsLimit?: number }): Promise<XhsNoteStat>;
  close(): Promise<void>;
};

export const xhsProfileDir = () =>
  process.env.RUOK_XHS_PROFILE_DIR || path.join(platform.standardDataRoot(), 'browser-profiles', 'xiaohongshu');

async function launch(headless: boolean): Promise<BrowserContext> {
  const rule = await directHostRules(['www.xiaohongshu.com', 'edith.xiaohongshu.com']);
  const args = ['--no-proxy-server', '--disable-quic', '--disable-blink-features=AutomationControlled'];
  if (rule) args.push(`--host-resolver-rules=${rule}`);
  fs.mkdirSync(xhsProfileDir(), { recursive: true });
  return chromium.launchPersistentContext(xhsProfileDir(), {
    executablePath: chromePath(),
    headless,
    args,
    userAgent: USER_AGENT,
    locale: 'zh-CN',
    viewport: { width: 1280, height: 800 },
    timeout: 30_000,
  });
}

async function hasSession(context: BrowserContext): Promise<boolean> {
  const cookies = await context.cookies('https://www.xiaohongshu.com').catch(() => []);
  return cookies.some(cookie => cookie.name === 'web_session' && Boolean(cookie.value));
}

/** 页面里只取需要的字段（整块 __INITIAL_STATE__ 可能几 MB），再交给 xhsStatFromRaw 归一。 */
function readNote(page: Page, noteId: string) {
  return page
    .evaluate(id => {
      const state = (window as unknown as { __INITIAL_STATE__?: { note?: { noteDetailMap?: Record<string, unknown> } } }).__INITIAL_STATE__;
      const map = state?.note?.noteDetailMap;
      if (!map) return null;
      const pick = (entry: unknown) => (entry as { note?: Record<string, unknown> } | null)?.note ?? null;
      let note = pick(map[id]);
      if (!note) {
        for (const key of Object.keys(map)) {
          if (key === 'undefined') continue;
          note = pick(map[key]);
          if (note) break;
        }
      }
      if (!note) return null;
      const user = (note.user ?? {}) as Record<string, unknown>;
      return {
        noteId: note.noteId,
        title: note.title,
        time: note.time,
        user: { nickname: user.nickname, userId: user.userId },
        interactInfo: note.interactInfo,
        comments: note.comments,
      };
    }, noteId)
    .catch(() => null);
}

function pageProblem(url: string): string | null {
  if (/\/login\b/.test(url)) return '小红书登录态失效或还没登录：先在「平台采集」点「登录小红书」扫码后再采';
  if (/\/404\b/.test(url) || url.includes('error_code=300031')) {
    return '小红书笔记打不开：链接可能缺少 xsec_token、已过期或笔记已删除';
  }
  return null;
}

export async function openXhsBrowser(): Promise<XhsBrowser> {
  const context = await launch(true);
  return {
    loggedIn: () => hasSession(context),
    async noteStat(ref: XhsRef, options?: { comments?: boolean; commentsLimit?: number }): Promise<XhsNoteStat> {
      const page = await context.newPage();
      try {
        try {
          await page.goto(ref.url, { waitUntil: 'domcontentloaded', timeout: 40_000 });
        } catch {
          // 页面资源慢不代表笔记没渲染出来，下面按 URL 与页面状态判断
        }
        for (let attempt = 0; attempt < 10; attempt++) {
          const problem = pageProblem(page.url());
          if (problem) throw Error(problem);
          const raw = await readNote(page, ref.noteId);
          const stat = xhsStatFromRaw(raw, ref.noteId);
          if (stat) {
            if (options?.comments) {
              let comments = xhsCommentsFromRaw((raw as { comments?: unknown } | null)?.comments, ref.noteId, options.commentsLimit ?? 20);
              // 评论有时比笔记主体晚一点写进 __INITIAL_STATE__，首屏为空时最多再等 2 次
              for (let wait = 0; !comments.length && wait < 2; wait++) {
                await pause(1000);
                const again = await readNote(page, ref.noteId);
                comments = xhsCommentsFromRaw((again as { comments?: unknown } | null)?.comments, ref.noteId, options.commentsLimit ?? 20);
              }
              stat.comments = comments;
            }
            return stat;
          }
          await pause(1200);
        }
        throw Error(`小红书没有返回笔记 ${ref.noteId} 的数据（可能要求安全验证、链接已过期或未登录）`);
      } finally {
        await page.close().catch(() => {});
      }
    },
    async close(): Promise<void> {
      await context.close().catch(() => {});
    },
  };
}

/** 打开可见窗口让用户扫码；检测到 web_session 或用户关窗后返回。 */
export async function openXhsLoginWindow(timeoutMs = 180_000): Promise<XhsLoginResult> {
  const context = await launch(false);
  try {
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => {});
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const open = context.pages().filter(item => !item.isClosed());
        if (!open.length) return { ok: false, message: '登录窗口已关闭，没检测到登录成功' };
        // 登录页一打开就会发游客 web_session，不能只看 cookie；必须等页面离开 /login 才算登录成功。
        const landed = open.some(item => leftLoginPage(item.url()));
        if (landed && (await hasSession(context))) {
          await pause(2000);
          return { ok: true, message: '已登录小红书，登录窗口已关闭' };
        }
      } catch {
        return { ok: false, message: '登录窗口已关闭，没检测到登录成功' };
      }
      await pause(1500);
    }
    return { ok: false, message: '等太久没检测到登录成功，请重试' };
  } finally {
    await context.close().catch(() => {});
  }
}
