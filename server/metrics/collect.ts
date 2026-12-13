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
import { previousFollowerTotal, writeFollower } from './followers.ts';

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
};

export type CollectResult = {
  runId: number;
  platform: PlatformId;
  day: string;
  inserted: number;
  updated: number;
  works: CollectedWork[];
  warnings: string[];
  followers: { total: number; gain: number | null } | null;
};

export type CollectInput = {
  platform?: unknown;
  targets?: unknown;
  uid?: unknown;
  limit?: unknown;
  today?: string;
  http?: HttpText;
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

/** 把平台原值换算成当天新增，顺便把「为什么没有增量」写清楚。 */
export function buildSnapshotRow(draft: SnapshotDraft): { row: MetricRow; note: string } {
  const previous = previousTotals(draft.platform, draft.platformWorkId, draft.day);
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
    },
    note,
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

const limitOf = (raw: unknown) => {
  const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : NaN;
  if (!Number.isFinite(value)) return 10;
  return Math.min(20, Math.max(1, Math.round(value)));
};

const targetsOf = (raw: unknown) => (typeof raw === 'string' ? raw : Array.isArray(raw) ? raw.map(String).join('\n') : '');

/** 采集入口：platform 只认 bilibili 与 x，其余平台明确报「还没有采集器」。 */
export async function collectMetrics(input: CollectInput = {}): Promise<CollectResult> {
  const platform = normalizePlatform(input.platform);
  if (platform !== 'bilibili' && platform !== 'x') {
    throw Error(`${PLATFORM_NAMES[platform]} 还没有公开数据采集器，目前只支持 ${PLATFORM_NAMES.bilibili} 与 ${PLATFORM_NAMES.x}`);
  }
  const day = typeof input.today === 'string' && DAY.test(input.today) ? input.today : todayLocal();
  const http = input.http ?? remoteText;
  const targets = targetsOf(input.targets);
  const uid = platform === 'bilibili' && typeof input.uid === 'string' && input.uid.trim() ? parseBilibiliMid(input.uid) : null;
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
      });
    }
    const { inserted, updated } = upsertRows(rows, 'api');
    let followers: CollectResult['followers'] = null;
    if (bucket.followers) {
      const before = previousFollowerTotal(platform, day);
      const gain = before === null || bucket.followers.total < before ? null : bucket.followers.total - before;
      writeFollower({ day, platform, total: bucket.followers.total, gain, loss: null, source: 'api' });
      followers = { total: bucket.followers.total, gain };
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