/**
 * Added by the RUOK fork on 2026-12-22: 多平台链接直连采集到选题证据（B 站 / X / 抖音 / 小红书）。
 *
 * 复用现有公开采集器，只产出选题证据样本，不写运营库、不落快照：
 * - B 站：公开接口取作品与（可选）UID 最近作品，包含播放/点赞/评论/作者/发布时间；
 * - X：官方 syndication 公开接口取单条推文正文、点赞、回复与作者（没有播放量）；
 * - 抖音：本机 Chromium 渲染公开页截获作品数据（公开页没有播放量）；
 * - 小红书：沿用已登录的持久化浏览器会话读单篇笔记（需要先在运营分析扫码登录）；
 * - TikTok 目前没有公开匿名采集器，继续走数据包导入；评论区原文仍来自 YouTube、Reddit 或导入。
 */
import { pause, remoteText, type HttpText } from './http.ts';
import {
  bilibiliAccountRefs,
  bilibiliWorkStats,
  parseBilibiliMid,
  parseBilibiliRefs,
} from './bilibili.ts';
import { parseXRefs, xTweetStat } from './x.ts';
import {
  parseDouyinRefs,
  parseDouyinSecUid,
  runDouyinBrowser,
  type DouyinRunner,
} from './douyin.ts';
import { parseXhsRefs, runXhsBrowser, type XhsRunner } from './xhs.ts';

export const MULTI_EVIDENCE_PLATFORMS = ['bilibili', 'x', 'douyin', 'xiaohongshu'] as const;
export type MultiEvidencePlatform = (typeof MULTI_EVIDENCE_PLATFORMS)[number];

export type MultiEvidenceItem = {
  id: string;
  platform: string;
  title: string;
  url: string;
  author: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  publishedAt: string;
  /** 推文正文等纯文本原话；没有就省略。 */
  text?: string;
};

export type MultiEvidenceResult = {
  generatedAt: string;
  platform: MultiEvidencePlatform;
  items: MultiEvidenceItem[];
  warnings: string[];
};

export type MultiEvidenceInput = {
  platform?: unknown;
  targets?: unknown;
  uid?: unknown;
  limit?: unknown;
  http?: HttpText;
  douyin?: DouyinRunner;
  xiaohongshu?: XhsRunner;
};

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const textOf = (raw: unknown) =>
  typeof raw === 'string' ? raw : Array.isArray(raw) ? raw.map(String).join('\n') : '';

const limitOf = (raw: unknown, max = 20) => {
  const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : NaN;
  if (!Number.isFinite(value)) return 10;
  return Math.min(max, Math.max(1, Math.round(value)));
};

/**
 * 直连采集多平台公开内容为选题证据：平台只认 B 站 / X / 抖音 / 小红书，其余明确报中文错误。
 * 目标解析完全复用原采集器的链接/ID 规则；单条失败只进 warnings，全部失败才抛错。
 */
export async function fetchMultiEvidence(input: MultiEvidenceInput = {}): Promise<MultiEvidenceResult> {
  const platform = typeof input.platform === 'string' ? input.platform.trim().toLowerCase() : '';
  if (!(MULTI_EVIDENCE_PLATFORMS as readonly string[]).includes(platform)) {
    throw Error('直连采集目前只支持 B 站、X、抖音与小红书；TikTok 没有公开匿名接口，请改用数据包导入');
  }
  const kind = platform as MultiEvidencePlatform;
  const http = input.http ?? remoteText;
  const targets = textOf(input.targets).trim();
  const uidRaw = typeof input.uid === 'string' ? input.uid.trim() : '';
  const limit = limitOf(input.limit, kind === 'xiaohongshu' ? 5 : 20);
  const warnings: string[] = [];
  const items: MultiEvidenceItem[] = [];

  if (kind === 'bilibili') {
    const refs = parseBilibiliRefs(targets);
    const mid = uidRaw ? parseBilibiliMid(uidRaw) : null;
    if (mid) {
      try {
        const fromAccount = await bilibiliAccountRefs(mid, limit, http);
        for (const ref of fromAccount) {
          if (!refs.includes(ref) && refs.length < limit) refs.push(ref);
        }
      } catch (error) {
        warnings.push(`UID ${mid} 的作品列表没取到：${messageOf(error)}`);
      }
    } else if (uidRaw) {
      warnings.push(`账号「${uidRaw}」不像 B 站 UID 或空间链接，已忽略`);
    }
    if (!refs.length) throw Error('没有可采集的 B 站作品：贴作品链接、BV 号或 av 号，或者填 UID');
    if (refs.length > limit) warnings.push(`一次最多采 ${limit} 条 B 站作品，只取前 ${limit} 条`);
    const batch = await bilibiliWorkStats(refs.slice(0, limit), http);
    warnings.push(...batch.warnings);
    for (const work of batch.works) {
      items.push({
        id: work.bvid,
        platform: 'bilibili',
        title: work.title || `B 站视频 ${work.bvid}`,
        url: `https://www.bilibili.com/video/${work.bvid}`,
        author: work.ownerName,
        views: work.viewsTotal,
        likes: work.likesTotal,
        comments: work.commentsTotal,
        publishedAt: work.publishedAt,
      });
    }
    if (!items.length) throw Error(`B 站一条都没采到：${warnings[0] ?? '接口没有返回数据'}`);
  } else if (kind === 'x') {
    const all = parseXRefs(targets);
    if (!all.length) throw Error('没有可采集的 X 帖子：贴帖子链接或推文 ID');
    if (all.length > limit) warnings.push(`一次最多采 ${limit} 条 X 帖子，只取前 ${limit} 条`);
    for (const [index, id] of all.slice(0, limit).entries()) {
      if (index > 0) await pause();
      try {
        const stat = await xTweetStat(id, http);
        const author = stat.authorHandle ? `@${stat.authorHandle}` : stat.authorName;
        const title = stat.text ? `${author ? `${author}：` : ''}${stat.text.slice(0, 60)}` : `X 帖子 ${stat.id}`;
        items.push({
          id: stat.id,
          platform: 'x',
          title,
          url: `https://x.com/i/status/${stat.id}`,
          author,
          views: null,
          likes: stat.likesTotal,
          comments: stat.repliesTotal,
          publishedAt: stat.createdAt,
          ...(stat.text ? { text: stat.text.slice(0, 1200) } : {}),
        });
      } catch (error) {
        warnings.push(`${id} 没采到：${messageOf(error)}`);
      }
    }
    if (!items.length) throw Error(`X 一条都没采到：${warnings[0] ?? '接口没有返回数据'}`);
  } else if (kind === 'douyin') {
    const all = parseDouyinRefs(targets);
    const noTargets = targets && !all.length ? '没从输入里认出抖音作品链接或视频 ID' : '';
    if (noTargets) warnings.push(noTargets);
    const refs = all.slice(0, Math.min(10, limit));
    if (all.length > 10) warnings.push('一次最多采 10 条抖音作品，只取前 10 条');
    const secUid = uidRaw ? parseDouyinSecUid(uidRaw) : null;
    if (uidRaw && !secUid) warnings.push(`账号「${uidRaw}」不像抖音主页链接或 sec_uid，已忽略`);
    if (!refs.length) throw Error('没有可采集的抖音作品：贴作品链接、分享短链或视频 ID');
    const batch = await (input.douyin ?? runDouyinBrowser)({ refs, secUid });
    for (const item of batch.works) {
      const label = item.ref.kind === 'id' ? item.ref.id : item.ref.url;
      if (!item.stat) {
        warnings.push(`${label} 没采到：${item.error ?? '页面没有返回作品数据'}`);
        continue;
      }
      const stat = item.stat;
      items.push({
        id: stat.awemeId,
        platform: 'douyin',
        title: stat.title || `抖音作品 ${stat.awemeId}`,
        url: `https://www.douyin.com/video/${stat.awemeId}`,
        author: stat.authorName,
        views: stat.viewsTotal,
        likes: stat.likesTotal,
        comments: stat.commentsTotal,
        publishedAt: stat.publishedAt,
      });
    }
    if (batch.followers?.error) warnings.push(`账号粉丝没采到：${batch.followers.error}`);
    if (!items.length) throw Error(`抖音一条都没采到：${warnings[0] ?? '页面没有返回作品数据'}`);
  } else {
    const parsed = parseXhsRefs(targets);
    warnings.push(...parsed.problems);
    const refs = parsed.refs.slice(0, Math.min(5, limit));
    if (parsed.refs.length > 5) warnings.push('一次最多采 5 篇小红书笔记，只取前 5 篇');
    if (!refs.length) {
      throw Error(`没有可采集的小红书笔记：${parsed.problems[0] ?? '贴带 xsec_token 的完整笔记链接；先在运营分析点「登录小红书」扫码'}`);
    }
    const batch = await (input.xiaohongshu ?? runXhsBrowser)({ refs });
    for (const item of batch.notes) {
      if (!item.stat) {
        warnings.push(`笔记 ${item.ref.noteId} 没采到：${item.error ?? '页面没有返回笔记数据'}`);
        continue;
      }
      const stat = item.stat;
      items.push({
        id: stat.noteId,
        platform: 'xiaohongshu',
        title: stat.title || `小红书笔记 ${stat.noteId}`,
        url: item.ref.url,
        author: stat.authorName,
        views: stat.viewsTotal,
        likes: stat.likesTotal,
        comments: stat.commentsTotal,
        publishedAt: stat.publishedAt,
      });
    }
    if (!items.length) throw Error(`小红书一条都没采到：${warnings[0] ?? '页面没有返回笔记数据'}`);
  }

  return { generatedAt: new Date().toISOString(), platform: kind, items, warnings };
}
