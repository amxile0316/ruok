import type { IncomingMessage, ServerResponse } from 'node:http';
import { bodyJson, sendJson } from './http.ts';
import { metricsDatabase } from './metrics/db.ts';
import { ensureMetricsSchema } from './metrics/migrate.ts';
import { importCsv, normalizePlatform, parseCount, parseDay, upsertRows, type ImportRejection, type MetricRow } from './metrics/importer.ts';
import { buildBoard } from './metrics-board.ts';
import { collectMetrics, recentCollectRuns } from './metrics/collect.ts';
import { runXhsLogin } from './metrics/collectors/xhs.ts';
import { distillYouTubeChannels } from './metrics/collectors/youtube-distill.ts';
import { distillBilibiliChannels } from './metrics/collectors/bilibili-distill.ts';
import { fetchYouTubeComments } from './metrics/collectors/youtube-comments.ts';
import { fetchRedditEvidence } from './metrics/collectors/reddit-evidence.ts';
import { fetchMultiEvidence } from './metrics/collectors/multi-evidence.ts';
import { fetchBilibiliComments } from './metrics/collectors/bilibili-comments.ts';
import { fetchXhsComments } from './metrics/collectors/xhs-comments.ts';
import { writeFollower } from './metrics/followers.ts';
import { generateTopicsWithAi, topicModelCandidates, topicModelStatus } from './topics-ai.ts';
import { SNAPSHOT_COLUMNS } from './metrics/schema.ts';
import { METRIC_SOURCES, type MetricsSource } from '../src/analytics/model.ts';

const db = () => {
  const database = metricsDatabase();
  ensureMetricsSchema(database);
  return database;
};

export type Snapshot = {
  day: string;
  platform: string;
  platformWorkId: string;
  workId: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  saves: number | null;
  shares: number | null;
  extra: Record<string, unknown> | null;
  source: string;
  collectedAt: string;
  /** 增量覆盖的天数：1 = 当天值；>1 = 断档后补采的区间增量。 */
  spanDays: number;
};

type RawRow = Record<string, unknown>;

const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const string = (value: unknown) => (typeof value === 'string' ? value : null);

const snapshot = (row: RawRow): Snapshot => ({
  day: String(row.day),
  platform: String(row.platform),
  platformWorkId: String(row.platform_work_id),
  workId: string(row.work_id),
  views: number(row.views),
  likes: number(row.likes),
  comments: number(row.comments),
  saves: number(row.saves),
  shares: number(row.shares),
  extra: (() => {
    if (typeof row.extra_json !== 'string' || !row.extra_json) return null;
    try { return JSON.parse(row.extra_json) as Record<string, unknown>; } catch { return null; }
  })(),
  source: String(row.source ?? 'manual'),
  collectedAt: String(row.collected_at ?? ''),
  spanDays: typeof row.span_days === 'number' && row.span_days > 1 ? row.span_days : 1,
});

const SELECT = `SELECT day, platform, platform_work_id, work_id, views, likes, comments, saves, shares, extra_json, source, collected_at, span_days FROM metric_snapshots`;
const where = (filters: { from?: string; to?: string; platform?: string; platformWorkId?: string }) => {
  const clauses: string[] = [];
  const params: (string | number)[] = [];
  if (filters.from) { clauses.push('day >= ?'); params.push(filters.from); }
  if (filters.to) { clauses.push('day <= ?'); params.push(filters.to); }
  if (filters.platform) { clauses.push('platform = ?'); params.push(normalizePlatform(filters.platform)); }
  if (filters.platformWorkId) { clauses.push('platform_work_id = ?'); params.push(filters.platformWorkId); }
  return { sql: clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '', params };
};

/** 按天分组的快照：界面的「某天各平台数据」直接照这个渲染。 */
export function worksByDay(filters: { from?: string; to?: string; platform?: string } = {}) {
  const limit = where(filters);
  const rows = (db().prepare(`${SELECT}${limit.sql} ORDER BY day DESC, platform, platform_work_id`).all(...limit.params) as RawRow[]).map(snapshot);
  const days = new Map<string, Snapshot[]>();
  for (const row of rows) days.set(row.day, [...(days.get(row.day) ?? []), row]);
  return { from: filters.from ?? null, to: filters.to ?? null, days: [...days].map(([day, works]) => ({ day, works })) };
}

/** 单作品的日序列：缺指标的点保持 null，不做 0 填充，前端也就不会画出 NaN。 */
export function workSeries(platformWorkId: string, platform?: string) {
  const limit = where({ platformWorkId, platform });
  const rows = (db().prepare(`${SELECT}${limit.sql} ORDER BY day`).all(...limit.params) as RawRow[]).map(snapshot);
  return { platformWorkId, platform: platform ? normalizePlatform(platform) : null, points: rows };
}

export function followersSeries(filters: { from?: string; to?: string } = {}) {
  const clauses: string[] = [];
  const params: string[] = [];
  if (filters.from) { clauses.push('day >= ?'); params.push(filters.from); }
  if (filters.to) { clauses.push('day <= ?'); params.push(filters.to); }
  const rows = db()
    .prepare(`SELECT day, platform, total, gain, loss, source, collected_at, span_days FROM account_followers${clauses.length ? ` WHERE ${clauses.join(' AND ')}` : ''} ORDER BY day, platform`)
    .all(...params) as RawRow[];
  return {
    points: rows.map(row => ({
      day: String(row.day),
      platform: String(row.platform),
      total: number(row.total),
      gain: number(row.gain),
      loss: number(row.loss),
      source: String(row.source ?? 'manual'),
      collectedAt: String(row.collected_at ?? ''),
      spanDays: typeof row.span_days === 'number' && row.span_days > 1 ? row.span_days : 1,
    })),
  };
}

export type FollowersInput = { day?: unknown; platform?: unknown; total?: unknown; gain?: unknown; loss?: unknown; source?: unknown };

const shown = (value: unknown) => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '');

/**
 * 账号粉丝按 (day, platform) 幂等写入：同一天同一平台再写一次只覆盖，不会多出一行。
 * 平台归一直接复用 importer 的 normalizePlatform，保证与 metric_snapshots.platform 同一套 id。
 */
export function upsertFollowers(input: FollowersInput) {
  const day = parseDay(input.day);
  if (!day) throw Error(`日期「${shown(input.day)}」无法解析，请用 YYYY-MM-DD`);
  const platform = normalizePlatform(input.platform);
  const total = parseCount(input.total);
  if (total === null) throw Error(`粉丝总数「${shown(input.total)}」不是数字，请填一个整数`);
  if (total < 0) throw Error('粉丝总数不能是负数');
  const gain = parseCount(input.gain);
  const loss = parseCount(input.loss);
  const source: MetricsSource = METRIC_SOURCES.includes(input.source as MetricsSource) ? input.source as MetricsSource : 'manual';
  const collectedAt = new Date().toISOString();
  return writeFollower({ day, platform, total, gain, loss, source, collectedAt });
}

const csvCell = (value: unknown) => {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** 导出快照表全量，列序与建表一致；带 BOM 让 Excel 直接认 UTF-8。 */
export function exportSnapshotsCsv() {
  const rows = db().prepare(`SELECT ${SNAPSHOT_COLUMNS.join(', ')} FROM metric_snapshots ORDER BY day, platform, platform_work_id`).all() as RawRow[];
  return `\uFEFF${[SNAPSHOT_COLUMNS.join(','), ...rows.map(row => SNAPSHOT_COLUMNS.map(name => csvCell(row[name])).join(','))].join('\n')}`;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export async function handleMetricsApi(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url || '/', 'http://localhost');
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const params = url.searchParams;
  const day = (name: string) => {
    const value = (params.get(name) ?? '').trim();
    if (!value) return undefined;
    if (!DAY.test(value)) throw Error(`${name} 的格式应为 YYYY-MM-DD`);
    return value;
  };
  try {
    // days 缺省 30、上限 180；非法值由 buildBoard 抛中文错误，这里统一成 400。
    if (parts[0] === 'board' && parts.length === 1 && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, result: buildBoard({ days: params.get('days') ?? undefined, platform: params.get('platform') ?? undefined }) });
    }
    if (parts[0] === 'works' && req.method === 'GET') {
      if (parts.length === 1) return sendJson(res, 200, { ok: true, result: worksByDay({ from: day('from'), to: day('to'), platform: params.get('platform') ?? undefined }) });
      if (parts.length === 3 && parts[2] === 'series') return sendJson(res, 200, { ok: true, result: workSeries(parts[1], params.get('platform') ?? undefined) });
    }
    if (parts[0] === 'followers' && parts.length === 1 && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, result: followersSeries({ from: day('from'), to: day('to') }) });
    }
    if (parts[0] === 'followers' && parts.length === 1 && req.method === 'POST') {
      const body = await bodyJson(req);
      return sendJson(res, 200, { ok: true, result: upsertFollowers(body) });
    }
    if (parts[0] === 'export.csv' && parts.length === 1 && req.method === 'GET') {
      const csv = exportSnapshotsCsv();
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="metrics-snapshots.csv"');
      return res.end(csv);
    }
    if (parts[0] === 'collect' && parts.length === 1 && req.method === 'POST') {
      return sendJson(res, 200, { ok: true, result: await collectMetrics(await bodyJson(req)) });
    }
    if (parts[0] === 'collect-runs' && parts.length === 1 && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, result: { runs: recentCollectRuns(Number(params.get('limit')) || 10) } });
    }
    if (parts[0] === 'youtube' && parts[1] === 'distill' && parts.length === 2 && req.method === 'POST') {
      const body = await bodyJson(req);
      return sendJson(res, 200, {
        ok: true,
        result: await distillYouTubeChannels({ channels: body.channels, limit: body.limit, apiKey: body.apiKey }),
      });
    }
    if (parts[0] === 'bilibili' && parts[1] === 'distill' && parts.length === 2 && req.method === 'POST') {
      const body = await bodyJson(req);
      return sendJson(res, 200, {
        ok: true,
        result: await distillBilibiliChannels({ channels: body.channels, limit: body.limit }),
      });
    }
    if (parts[0] === 'youtube' && parts[1] === 'comments' && parts.length === 2 && req.method === 'POST') {
      const body = await bodyJson(req);
      return sendJson(res, 200, {
        ok: true,
        result: await fetchYouTubeComments({ videos: body.videos, limit: body.limit, apiKey: body.apiKey }),
      });
    }
    if (parts[0] === 'xiaohongshu' && parts[1] === 'comments' && parts.length === 2 && req.method === 'POST') {
      const body = await bodyJson(req);
      return sendJson(res, 200, {
        ok: true,
        result: await fetchXhsComments({ targets: body.targets, limit: body.limit }),
      });
    }
    if (parts[0] === 'bilibili' && parts[1] === 'comments' && parts.length === 2 && req.method === 'POST') {
      const body = await bodyJson(req);
      return sendJson(res, 200, {
        ok: true,
        result: await fetchBilibiliComments({ targets: body.targets, limit: body.limit }),
      });
    }
    if (parts[0] === 'evidence' && parts[1] === 'collect' && parts.length === 2 && req.method === 'POST') {
      // 多平台链接直连证据采集：只返回样本，不写运营库。
      const body = await bodyJson(req);
      return sendJson(res, 200, {
        ok: true,
        result: await fetchMultiEvidence({
          platform: body.platform,
          targets: body.targets,
          uid: body.uid,
          limit: body.limit,
        }),
      });
    }
    if (parts[0] === 'reddit' && parts[1] === 'evidence' && parts.length === 2 && req.method === 'POST') {
      const body = await bodyJson(req);
      return sendJson(res, 200, {
        ok: true,
        result: await fetchRedditEvidence({ targets: body.targets, limit: body.limit, commentsLimit: body.commentsLimit }),
      });
    }
    if (parts[0] === 'xiaohongshu' && parts[1] === 'login' && parts.length === 2 && req.method === 'POST') {
      return sendJson(res, 200, { ok: true, result: await runXhsLogin() });
    }
    if (parts[0] === 'topics' && parts[1] === 'model' && parts.length === 2 && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, result: { ...topicModelStatus(), candidates: topicModelCandidates() } });
    }
    if (parts[0] === 'topics' && parts[1] === 'generate' && parts.length === 2 && req.method === 'POST') {
      return sendJson(res, 200, { ok: true, result: await generateTopicsWithAi(await bodyJson(req)) });
    }
    if (parts[0] === 'import' && parts.length === 1 && req.method === 'POST') {
      const body = await bodyJson(req) as { csv?: unknown; rows?: unknown; source?: unknown };
      const source: MetricsSource = METRIC_SOURCES.includes(body.source as MetricsSource) ? body.source as MetricsSource : 'csv';
      const rejected: ImportRejection[] = [];
      const warnings: string[] = [];
      let inserted = 0;
      let updated = 0;
      if (typeof body.csv === 'string' && body.csv.trim()) {
        const result = importCsv(body.csv, source);
        inserted += result.inserted;
        updated += result.updated;
        rejected.push(...result.rejected);
        warnings.push(...result.warnings);
      }
      if (Array.isArray(body.rows)) {
        body.rows.forEach((row, index) => {
          try { const one = upsertRows([row as MetricRow], source); inserted += one.inserted; updated += one.updated; }
          catch (error) { rejected.push({ line: index + 1, error: error instanceof Error ? error.message : String(error) }); }
        });
      }
      if (typeof body.csv !== 'string' && !Array.isArray(body.rows)) return sendJson(res, 400, { ok: false, error: '请给出 csv 文本或 rows 数组' });
      return sendJson(res, 200, { ok: true, result: { inserted, updated, rejected, warnings } });
    }
    return sendJson(res, 404, { ok: false, error: '运营数据没有这个接口' });
  } catch (error) {
    return sendJson(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) });
  }
}
