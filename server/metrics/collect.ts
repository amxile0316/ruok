/**
 * 平台公开数据采集：一次采集 = 每个作品一条快照 + 一条 collect_runs 运行记录。
 *
 * 口径（全库统一，看板按这套读）：
 * - metric_snapshots 的数值列（views/likes/comments/saves/shares）统一表示「当天新增」；
 * - 平台给的累计原值写进 extra_json 的 *Total 字段，只用于追溯与作品排行；
 * - 当天增量 = 本次累计 − 同一作品上一条「平台采集」快照（日期早于今天）的累计。
 *   没有上一条就留 null 并用 note 说明，绝不拿「累计」冒充「当天」，也不补 0。
 *
 * 只读公开数据：不存账号密码、不带 cookie、不模拟登录。
 */
import { metricsDatabase } from './db.ts';
import { ensureMetricsSchema } from './migrate.ts';
import { normalizePlatform, upsertRows, PLATFORM_NAMES, type MetricRow, type PlatformId } from './importer.ts';
import { todayLocal } from '../metrics-board.ts';
import { pause, remoteText, type HttpText } from './collectors/http.ts';
import {
  bilibiliAccountRefs,
  bilibiliFollowers,
  bilibiliWorkStats,
  parseBilibiliMid,
  parseBilibiliRefs,
} from './collectors/bilibili.ts';
import { parseXRefs, xTweetStat } from './collectors/x.ts';
import {
  parseDouyinRefs,
  parseDouyinSecUid,
  runDouyinBrowser,
  type DouyinRunner,
} from './collectors/douyin.ts';
import { parseXhsRefs, runXhsBrowser, type XhsRunner } from './collectors/xhs.ts';
import {
  parseYouTubeChannelRef,
  parseYouTubeVideoRefs,
  youtubeApiKey,
  youtubeChannel,
  youtubeChannelUploads,
  youtubeWorkStats,
} from './collectors/youtube.ts';
import { previousFollower, writeFollower } from './followers.ts';

export const COUNTERS = ['views', 'likes', 'comments', 'saves', 'shares'] as const;
export type Counter = (typeof COUNTERS)[number];
export type Totals = Record<Counter, number | null>;

/** 一次采集里最少的字段：平台原值 + 归属。 */
export type SnapshotDraft = {
  platform: PlatformId;
  day: string;
  platformWorkId: string;
  title: string;
  totals: Totals;
  extra: Record<string, unknown>;
  warnings: string[];
};

export type CollectedWork = {
  platformWorkId: string;
  title: string;
  day: string;
  views: number | null;
  viewsTotal: number | null;
  note: string;
  /** 增量覆盖的天数：1 = 当天新增；>1 = 漏采后补采的区间增量。 */
  spanDays: number;
};

export type CollectResult = {
  runId: number;
  platform: PlatformId;
  day: string;
  inserted: number;
  updated: number;
  works: CollectedWork[];
  warnings: string[];
  followers: { total: number; gain: number | null; spanDays: number } | null;
};

export type CollectInput = {
  platform?: unknown;
  targets?: unknown;
  uid?: unknown;
  limit?: unknown;
  today?: string;
  http?: HttpText;
  /** 抖音走浏览器渲染，测试注入假实现；不传就起子进程。 */
  douyin?: DouyinRunner;
  /** 小红书走已登录的持久化浏览器会话，测试同样注入假实现。 */
  xiaohongshu?: XhsRunner;
  /** YouTube 官方 Data API 的 API Key；不传就读环境变量 RUOK_YOUTUBE_API_KEY / YOUTUBE_API_KEY。 */
  apiKey?: unknown;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

const extraObject = (raw: unknown): Record<string, unknown> => {
  if (typeof raw !== 'string' || !raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/**
 * 上一条「平台采集」快照的累计值：只认 source='api' 的行。
 * 手动录入与 CSV 写的是当天数字而不是平台累计，混进来会把增量算错。
 */
export function previousTotals(platform: string, platformWorkId: string, beforeDay: string): { day: string; totals: Totals } | null {
  const db = metricsDatabase();
  ensureMetricsSchema(db);
  const row = db
    .prepare(`SELECT day, views, likes, comments, saves, shares, extra_json FROM metric_snapshots
      WHERE platform=? AND platform_work_id=? AND source='api' AND day<? ORDER BY day DESC LIMIT 1`)
    .get(platform, platformWorkId, beforeDay) as Record<string, unknown> | undefined;
  if (!row) return null;
  const extra = extraObject(row.extra_json);
  const pick = (key: Counter) => number(extra[`${key}Total`]) ?? number(row[key]);
  return {
    day: String(row.day),
    totals: { views: pick('views'), likes: pick('likes'), comments: pick('comments'), saves: pick('saves'), shares: pick('shares') },
  };
}

const LABELS: Record<Counter, string> = {
  views: '累计播放',
  likes: '累计点赞',
  comments: '累计评论',
  saves: '累计收藏',
  shares: '累计转发',
};

/** 两天之间相差的自然日数：漏采跨天后差值不再是「当天新增」，而是这么多天的区间增量。 */
export function spanDaysBetween(day: string, earlier: string): number {
  const later = Date.parse(`${day}T00:00:00.000Z`);
  const before = Date.parse(`${earlier}T00:00:00.000Z`);
  if (!Number.isFinite(later) || !Number.isFinite(before)) return 1;
  return Math.max(1, Math.round((later - before) / 86_400_000));
}

/** 把平台原值换算成当天新增（跨天漏采时是区间增量，记下 spanDays），顺便把「为什么没有增量」写清楚。 */
export function buildSnapshotRow(draft: SnapshotDraft): { row: MetricRow; note: string; spanDays: number } {
  const previous = previousTotals(draft.platform, draft.platformWorkId, draft.day);
  const spanDays = previous ? spanDaysBetween(draft.day, previous.day) : 1;
  const values: Totals = { views: null, likes: null, comments: null, saves: null, shares: null };
  for (const key of COUNTERS) {
    const current = draft.totals[key];
    const before = previous?.totals[key] ?? null;
    if (current === null || before === null) continue;
    if (current < before) {
      // 平台修正或作品被降权：回退时不算负增量，也不硬凑成 0。
      draft.warnings.push(`${draft.title || draft.platformWorkId} 的${LABELS[key]}比上次（${previous!.day}）小，这次没算增量`);
      continue;
    }
    values[key] = current - before;
  }
  const note =
    draft.totals.views === null
      ? '平台不公开播放量，只记互动'
      : previous === null
        ? '首次采集只记累计，下次采集才有当天增量'
        : values.views === null
          ? '累计播放回退，这次没算增量'
          : spanDays > 1
            ? `距上次采集 ${spanDays} 天，这次差值是 ${spanDays} 天的区间增量，不是当天新增`
            : '';
  const extra: Record<string, unknown> = { ...draft.extra };
  for (const key of COUNTERS) extra[`${key}Total`] = draft.totals[key];
  return {
    row: {
      day: draft.day,
      platform: draft.platform,
      platformWorkId: draft.platformWorkId,
      views: values.views,
      likes: values.likes,
      comments: values.comments,
      saves: values.saves,
      shares: values.shares,
      extra,
      source: 'api',
      spanDays,
    },
    note,
    spanDays,
  };
}

type Bucket = { drafts: SnapshotDraft[]; followers: { total: number } | null; warnings: string[] };

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function collectBilibili(input: {
  targets: string;
  uid: string | null;
  limit: number;
  day: string;
  http: HttpText;
  warnings: string[];
}): Promise<Bucket> {
  const refs = parseBilibiliRefs(input.targets);
  if (input.uid) {
    try {
      const fromAccount = await bilibiliAccountRefs(input.uid, input.limit, input.http);
      for (const ref of fromAccount) if (!refs.includes(ref)) refs.push(ref);
    } catch (error) {
      input.warnings.push(`账号 ${input.uid} 的作品列表没取到：${messageOf(error)}`);
    }
  }
  if (!refs.length) throw Error('没有可采集的 B 站作品：贴作品链接、BV 号或 av 号，或者填一个账号 UID');
  const { works, warnings } = await bilibiliWorkStats(refs, input.http);
  input.warnings.push(...warnings);
  if (!works.length) throw Error(`B 站一条都没采到：${warnings[0] ?? '接口没有返回数据'}`);
  const drafts: SnapshotDraft[] = works.map(work => ({
    platform: 'bilibili' as PlatformId,
    day: input.day,
    platformWorkId: work.bvid,
    title: work.title,
    totals: {
      views: work.viewsTotal,
      likes: work.likesTotal,
      comments: work.commentsTotal,
      saves: work.savesTotal,
      shares: work.sharesTotal,
    },
    extra: {
      title: work.title,
      publishedAt: work.publishedAt,
      ownerMid: work.ownerMid,
      ownerName: work.ownerName,
      danmaku: work.danmaku,
      coins: work.coins,
      collectedBy: 'bilibili-public',
    },
    warnings: input.warnings,
  }));
  let followers: { total: number } | null = null;
  if (input.uid) {
    const total = await bilibiliFollowers(input.uid, input.http).catch(() => null);
    if (total !== null) followers = { total };
  }
  return { drafts, followers, warnings: input.warnings };
}

async function collectX(input: { targets: string; day: string; http: HttpText; warnings: string[] }): Promise<Bucket> {
  const ids = parseXRefs(input.targets);
  if (!ids.length) throw Error('没有可采集的 X 帖子：贴帖子链接或推文 ID');
  const drafts: SnapshotDraft[] = [];
  for (const [index, id] of ids.entries()) {
    if (index > 0) await pause();
    try {
      const stat = await xTweetStat(id, input.http);
      const title = stat.authorHandle ? `@${stat.authorHandle}：${stat.text.slice(0, 40)}` : stat.text.slice(0, 40);
      drafts.push({
        platform: 'x',
        day: input.day,
        platformWorkId: stat.id,
        title,
        totals: { views: null, likes: stat.likesTotal, comments: stat.repliesTotal, saves: null, shares: null },
        extra: {
          title,
          publishedAt: stat.createdAt,
          authorHandle: stat.authorHandle,
          authorName: stat.authorName,
          text: stat.text,
          viewsNote: 'X 只对作者本人公开播放量',
          collectedBy: 'x-syndication',
        },
        warnings: input.warnings,
      });
    } catch (error) {
      input.warnings.push(`${id} 没采到：${messageOf(error)}`);
    }
  }
  if (!drafts.length) throw Error(`X 一条都没采到：${input.warnings[0] ?? '接口没有返回数据'}`);
  return { drafts, followers: null, warnings: input.warnings };
}

const MAX_DOUYIN = 10;

/**
 * 抖音：只读单条作品与主页粉丝，靠浏览器渲染页面截获公开接口响应。
 * 公开页不返回播放量，views 留 null，由 buildSnapshotRow 写「平台不公开播放量」。
 */
async function collectDouyin(input: {
  targets: string;
  secUid: string | null;
  uidRaw: string;
  day: string;
  warnings: string[];
  run: DouyinRunner;
}): Promise<Bucket> {
  const all = parseDouyinRefs(input.targets);
  const refs = all.slice(0, MAX_DOUYIN);
  if (all.length > MAX_DOUYIN) input.warnings.push(`一次最多采 ${MAX_DOUYIN} 条抖音作品，只取前 ${MAX_DOUYIN} 条`);
  if (input.targets.trim() && !all.length) input.warnings.push('没从输入里认出抖音作品链接或视频 ID');
  if (input.uidRaw && !input.secUid) input.warnings.push(`账号「${input.uidRaw}」不像抖音主页链接或 sec_uid，已忽略`);
  if (!refs.length && !input.secUid) throw Error('没有可采集的抖音作品：贴作品链接、视频 ID 或主页链接（sec_uid）');

  const batch = await input.run({ refs, secUid: input.secUid });
  const drafts: SnapshotDraft[] = [];
  for (const item of batch.works) {
    const label = item.ref.kind === 'id' ? item.ref.id : item.ref.url;
    if (!item.stat) {
      input.warnings.push(`${label} 没采到：${item.error ?? '页面没有返回作品数据'}`);
      continue;
    }
    const stat = item.stat;
    const title = stat.title || `抖音作品 ${stat.awemeId}`;
    drafts.push({
      platform: 'douyin',
      day: input.day,
      platformWorkId: stat.awemeId,
      title,
      totals: {
        views: stat.viewsTotal,
        likes: stat.likesTotal,
        comments: stat.commentsTotal,
        saves: stat.savesTotal,
        shares: stat.sharesTotal,
      },
      extra: {
        title,
        publishedAt: stat.publishedAt,
        authorName: stat.authorName,
        authorSecUid: stat.authorSecUid,
        authorFollowerTotal: stat.authorFollowerTotal,
        viewsNote: '抖音公开页面不返回播放量',
        collectedBy: 'douyin-browser',
      },
      warnings: input.warnings,
    });
  }
  let followers: { total: number } | null = null;
  if (input.secUid) {
    if (typeof batch.followers?.total === 'number') followers = { total: batch.followers.total };
    else if (batch.followers?.error) input.warnings.push(`账号粉丝没采到：${batch.followers.error}`);
  }
  if (!drafts.length) {
    if (followers) return { drafts, followers, warnings: input.warnings };
    throw Error(`抖音一条都没采到：${batch.followers?.error ?? input.warnings[0] ?? '页面没有返回作品数据'}`);
  }
  return { drafts, followers, warnings: input.warnings };
}

const MAX_XHS = 5;

/**
 * 小红书：只采用户给的单篇笔记（链接必须带 xsec_token），只读已渲染页面。
 * 需要先在界面点「登录小红书」扫码；公开页没有播放量，views 留 null。
 */
async function collectXiaohongshu(input: {
  targets: string;
  day: string;
  warnings: string[];
  run: XhsRunner;
}): Promise<Bucket> {
  const parsed = parseXhsRefs(input.targets);
  input.warnings.push(...parsed.problems);
  const refs = parsed.refs.slice(0, MAX_XHS);
  if (parsed.refs.length > MAX_XHS) input.warnings.push(`一次最多采 ${MAX_XHS} 篇小红书笔记，只取前 ${MAX_XHS} 篇`);
  if (!refs.length) throw Error(`没有可采集的小红书笔记：${parsed.problems[0] ?? '贴带 xsec_token 的完整笔记链接'}`);

  const batch = await input.run({ refs });
  const drafts: SnapshotDraft[] = [];
  for (const item of batch.notes) {
    if (!item.stat) {
      input.warnings.push(`笔记 ${item.ref.noteId} 没采到：${item.error ?? '页面没有返回笔记数据'}`);
      continue;
    }
    const stat = item.stat;
    const title = stat.title || `小红书笔记 ${stat.noteId}`;
    drafts.push({
      platform: 'xiaohongshu',
      day: input.day,
      platformWorkId: stat.noteId,
      title,
      totals: {
        views: stat.viewsTotal,
        likes: stat.likesTotal,
        comments: stat.commentsTotal,
        saves: stat.savesTotal,
        shares: stat.sharesTotal,
      },
      extra: {
        title,
        publishedAt: stat.publishedAt,
        authorName: stat.authorName,
        authorId: stat.authorId,
        viewsNote: '小红书公开页不返回播放量',
        collectedBy: 'xiaohongshu-browser',
      },
      warnings: input.warnings,
    });
  }
  if (!drafts.length) throw Error(`小红书一条都没采到：${input.warnings[0] ?? '页面没有返回笔记数据'}`);
  return { drafts, followers: null, warnings: input.warnings };
}

const MAX_YOUTUBE = 10;

/**
 * YouTube：官方 Data API v3，需要 API Key（界面传入或环境变量）。
 * 视频给播放/点赞/评论；频道给粉丝数，并可顺带取上传播放列表里的最新作品。
 */
async function collectYouTube(input: {
  targets: string;
  uidRaw: string;
  limit: number;
  day: string;
  warnings: string[];
  http: HttpText;
  apiKey: unknown;
}): Promise<Bucket> {
  const key = youtubeApiKey(input.apiKey);
  const all = parseYouTubeVideoRefs(input.targets);
  const refs = all.slice(0, MAX_YOUTUBE);
  if (all.length > MAX_YOUTUBE) input.warnings.push(`一次最多采 ${MAX_YOUTUBE} 条 YouTube 视频，只取前 ${MAX_YOUTUBE} 条`);
  if (input.targets.trim() && !all.length && !parseYouTubeChannelRef(input.uidRaw)) {
    input.warnings.push('没从输入里认出 YouTube 视频链接或 11 位视频 ID');
  }
  const channelRef = parseYouTubeChannelRef(input.uidRaw);
  if (input.uidRaw && !channelRef) input.warnings.push(`账号「${input.uidRaw}」不像 YouTube 频道链接、@handle 或频道 ID，已忽略`);
  if (!refs.length && !channelRef) throw Error('没有可采集的 YouTube 内容：贴视频链接或 11 位视频 ID，或者填频道链接、@handle 或频道 ID');

  let channel = null as Awaited<ReturnType<typeof youtubeChannel>> | null;
  if (channelRef) {
    try {
      channel = await youtubeChannel(channelRef, key, input.http);
    } catch (error) {
      input.warnings.push(`频道没取到：${messageOf(error)}`);
    }
  }
  if (channel) {
    try {
      const uploads = await youtubeChannelUploads(channel, key, input.limit, input.http);
      for (const id of uploads) if (!refs.includes(id) && refs.length < MAX_YOUTUBE) refs.push(id);
    } catch (error) {
      input.warnings.push(`频道作品列表没取到：${messageOf(error)}`);
    }
  }

  const { works, warnings } = refs.length
    ? await youtubeWorkStats(refs, key, input.http)
    : { works: [], warnings: [] as string[] };
  input.warnings.push(...warnings);
  const drafts: SnapshotDraft[] = works.map(work => ({
    platform: 'youtube' as PlatformId,
    day: input.day,
    platformWorkId: work.videoId,
    title: work.title,
    totals: {
      views: work.viewsTotal,
      likes: work.likesTotal,
      comments: work.commentsTotal,
      saves: work.savesTotal,
      shares: work.sharesTotal,
    },
    extra: {
      title: work.title,
      publishedAt: work.publishedAt,
      channelId: work.channelId,
      channelTitle: work.channelTitle,
      savesNote: 'YouTube 官方接口不返回收藏与转发',
      collectedBy: 'youtube-data-api',
    },
    warnings: input.warnings,
  }));
  const followers = channel && typeof channel.subscriberTotal === 'number' ? { total: channel.subscriberTotal } : null;
  if (channel && channel.subscriberTotal === null) input.warnings.push('频道隐藏了粉丝数，这次不写粉丝');
  if (!drafts.length) {
    if (followers) return { drafts, followers, warnings: input.warnings };
    throw Error(`YouTube 一条都没采到：${input.warnings[0] ?? '接口没有返回数据'}`);
  }
  return { drafts, followers, warnings: input.warnings };
}

const limitOf = (raw: unknown) => {
  const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : NaN;
  if (!Number.isFinite(value)) return 10;
  return Math.min(20, Math.max(1, Math.round(value)));
};

const targetsOf = (raw: unknown) => (typeof raw === 'string' ? raw : Array.isArray(raw) ? raw.map(String).join('\n') : '');

/** 采集入口：platform 认 bilibili、x、douyin、xiaohongshu、youtube，其余平台明确报「还没有采集器」。 */
export async function collectMetrics(input: CollectInput = {}): Promise<CollectResult> {
  const platform = normalizePlatform(input.platform);
  if (platform !== 'bilibili' && platform !== 'x' && platform !== 'douyin' && platform !== 'xiaohongshu' && platform !== 'youtube') {
    throw Error(`${PLATFORM_NAMES[platform]} 还没有公开数据采集器，目前只支持 ${PLATFORM_NAMES.bilibili}、${PLATFORM_NAMES.x}、${PLATFORM_NAMES.douyin}、${PLATFORM_NAMES.xiaohongshu} 与 ${PLATFORM_NAMES.youtube}`);
  }
  const day = typeof input.today === 'string' && DAY.test(input.today) ? input.today : todayLocal();
  const http = input.http ?? remoteText;
  const targets = targetsOf(input.targets);
  const uidRaw = typeof input.uid === 'string' ? input.uid.trim() : '';
  const uid = platform === 'bilibili' && uidRaw ? parseBilibiliMid(uidRaw) : null;
  const secUid = platform === 'douyin' && uidRaw ? parseDouyinSecUid(uidRaw) : null;
  const limit = limitOf(input.limit);
  const db = metricsDatabase();
  ensureMetricsSchema(db);
  const runId = Number(
    db.prepare(`INSERT INTO collect_runs (platform, started_at, status) VALUES (?, ?, 'running')`).run(platform, new Date().toISOString())
      .lastInsertRowid,
  );
  const warnings: string[] = [];
  try {
    const bucket =
      platform === 'bilibili'
        ? await collectBilibili({ targets, uid, limit, day, http, warnings })
        : platform === 'douyin'
          ? await collectDouyin({ targets, secUid, uidRaw, day, warnings, run: input.douyin ?? runDouyinBrowser })
          : platform === 'xiaohongshu'
            ? await collectXiaohongshu({ targets, day, warnings, run: input.xiaohongshu ?? runXhsBrowser })
            : platform === 'youtube'
              ? await collectYouTube({ targets, uidRaw, limit, day, warnings, http, apiKey: input.apiKey })
              : await collectX({ targets, day, http, warnings });
    const rows: MetricRow[] = [];
    const works: CollectedWork[] = [];
    for (const draft of bucket.drafts) {
      const built = buildSnapshotRow(draft);
      rows.push(built.row);
      works.push({
        platformWorkId: draft.platformWorkId,
        title: draft.title,
        day: draft.day,
        views: number(built.row.views),
        viewsTotal: draft.totals.views,
        note: built.note,
        spanDays: built.spanDays,
      });
    }
    const { inserted, updated } = upsertRows(rows, 'api');
    let followers: CollectResult['followers'] = null;
    if (bucket.followers) {
      const before = previousFollower(platform, day);
      const spanDays = before ? spanDaysBetween(day, before.day) : 1;
      const gain = before === null || bucket.followers.total < before.total ? null : bucket.followers.total - before.total;
      writeFollower({ day, platform, total: bucket.followers.total, gain, loss: null, source: 'api', spanDays });
      followers = { total: bucket.followers.total, gain, spanDays };
    }
    db.prepare(`UPDATE collect_runs SET finished_at=?, status='ok' WHERE id=?`).run(new Date().toISOString(), runId);
    return { runId, platform, day, inserted, updated, works, warnings, followers };
  } catch (error) {
    db.prepare(`UPDATE collect_runs SET finished_at=?, status='error', error=? WHERE id=?`).run(
      new Date().toISOString(),
      messageOf(error),
      runId,
    );
    throw error;
  }
}

/** 最近的采集记录：界面用来回答「上次采到什么时候、成没成」。 */
export function recentCollectRuns(limit = 10) {
  const db = metricsDatabase();
  ensureMetricsSchema(db);
  const count = Math.min(50, Math.max(1, Math.round(limit)));
  const rows = db
    .prepare(`SELECT id, platform, started_at, finished_at, status, error FROM collect_runs ORDER BY id DESC LIMIT ?`)
    .all(count) as Record<string, unknown>[];
  return rows.map(row => ({
    id: Number(row.id),
    platform: String(row.platform),
    platformName: PLATFORM_NAMES[row.platform as PlatformId] ?? String(row.platform),
    startedAt: String(row.started_at),
    finishedAt: typeof row.finished_at === 'string' ? row.finished_at : null,
    status: String(row.status),
    error: typeof row.error === 'string' ? row.error : null,
  }));
}