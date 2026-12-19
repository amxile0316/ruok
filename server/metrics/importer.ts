import { metricsDatabase } from './db.ts';
import { ensureMetricsSchema } from './migrate.ts';
import type { MetricsSource } from '../../src/analytics/model.ts';

export const PLATFORM_IDS = ['bilibili', 'xiaohongshu', 'douyin', 'shipinhao', 'youtube', 'x'] as const;
export type PlatformId = (typeof PLATFORM_IDS)[number];

export const PLATFORM_NAMES: Record<PlatformId, string> = {
  bilibili: 'B 站',
  xiaohongshu: '小红书',
  douyin: '抖音',
  shipinhao: '视频号',
  youtube: 'YouTube',
  x: 'X',
};

/** 显式映射，不做模糊匹配：键已去空格小写，值是唯一的平台 id。 */
const PLATFORM_ALIASES: Record<string, PlatformId> = {
  bilibili: 'bilibili',
  'b站': 'bilibili',
  '哔哩哔哩': 'bilibili',
  '哔哩': 'bilibili',
  xiaohongshu: 'xiaohongshu',
  xhs: 'xiaohongshu',
  '小红书': 'xiaohongshu',
  douyin: 'douyin',
  '抖音': 'douyin',
  shipinhao: 'shipinhao',
  channels: 'shipinhao',
  '视频号': 'shipinhao',
  '微信视频号': 'shipinhao',
  youtube: 'youtube',
  '油管': 'youtube',
  x: 'x',
  twitter: 'x',
  '推特': 'x',
};

const platformKey = (value: string) => value.trim().toLowerCase().replace(/[\s\u3000]+/g, '');

export function normalizePlatform(raw: unknown): PlatformId {
  if (typeof raw === 'string') {
    const id = PLATFORM_ALIASES[platformKey(raw)];
    if (id) return id;
  }
  const shown = typeof raw === 'string' ? raw.trim() : String(raw ?? '');
  throw Error(`不认识的平台「${shown}」，只支持 ${PLATFORM_IDS.join('、')} 或 ${Object.values(PLATFORM_NAMES).join('、')}`);
}

/** 数字宽容读取：千分位、1.2万、1.2w、1.5亿；空值给 null，读不出来也给 null。 */
export function parseCount(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.round(raw) : null;
  if (typeof raw !== 'string') return null;
  const text = raw.trim().replace(/[\s\u3000,，_]/g, '');
  if (!text) return null;
  const match = /^(-?\d+(?:\.\d+)?)(万|亿|w|W)?\+?$/.exec(text);
  if (!match) return null;
  const scale = match[2] === '亿' ? 100_000_000 : match[2] ? 10_000 : 1;
  return Math.round(Number(match[1]) * scale);
}

/** 日期统一成 YYYY-MM-DD；2026/12/1、2026.12.1、20261201 都接受。 */
export function parseDay(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim().replace(/[/.]/g, '-');
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(text);
  if (!match) return null;
  const [, year, month, day] = match;
  const stamp = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (stamp.getUTCFullYear() !== Number(year) || stamp.getUTCMonth() !== Number(month) - 1 || stamp.getUTCDate() !== Number(day)) return null;
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

export type MetricRow = {
  day: string;
  platform: string;
  platformWorkId: string;
  workId?: string | null;
  views?: number | string | null;
  likes?: number | string | null;
  comments?: number | string | null;
  saves?: number | string | null;
  shares?: number | string | null;
  extra?: Record<string, unknown> | null;
  source?: MetricsSource;
  collectedAt?: string;
  /** 差值覆盖的天数：1 = 当天值；>1 = 断档后补采的区间增量。省略按 1。 */
  spanDays?: number | string | null;
};

type CleanRow = {
  day: string;
  platform: PlatformId;
  platformWorkId: string;
  workId: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  saves: number | null;
  shares: number | null;
  extraJson: string | null;
  source: MetricsSource;
  collectedAt: string;
  spanDays: number;
};

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '');

/** 入库前统一收口：NaN、undefined、空串一律变 null，绝不让它们进数值列。 */
function cleanRow(row: MetricRow, fallbackSource: MetricsSource): CleanRow {
  const day = parseDay(row.day);
  if (!day) throw Error(`日期「${text(row.day)}」无法解析，请用 YYYY-MM-DD`);
  const platform = normalizePlatform(row.platform);
  const platformWorkId = text(row.platformWorkId);
  if (!platformWorkId) throw Error('缺少平台作品 ID，无法按天去重');
  const extra = row.extra && typeof row.extra === 'object' ? row.extra : null;
  const extraJson = extra && Object.keys(extra).length ? JSON.stringify(extra) : null;
  const span = parseCount(row.spanDays);
  return {
    day,
    platform,
    platformWorkId,
    workId: text(row.workId) || null,
    views: parseCount(row.views),
    likes: parseCount(row.likes),
    comments: parseCount(row.comments),
    saves: parseCount(row.saves),
    shares: parseCount(row.shares),
    extraJson,
    source: (['manual', 'csv', 'api'] as const).includes(row.source as MetricsSource) ? (row.source as MetricsSource) : fallbackSource,
    collectedAt: text(row.collectedAt) || new Date().toISOString(),
    spanDays: span !== null && span > 1 ? span : 1,
  };
}

const UPSERT = `INSERT INTO metric_snapshots
  (day, platform, platform_work_id, work_id, views, likes, comments, saves, shares, extra_json, source, collected_at, span_days)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (day, platform, platform_work_id) DO UPDATE SET
    work_id=excluded.work_id, views=excluded.views, likes=excluded.likes, comments=excluded.comments,
    saves=excluded.saves, shares=excluded.shares, extra_json=excluded.extra_json,
    source=excluded.source, collected_at=excluded.collected_at, span_days=excluded.span_days`;

/** 按 (day, platform, platform_work_id) 幂等写入；同批重复键以最后一条为准。 */
export function upsertRows(rows: MetricRow[], source: MetricsSource = 'manual'): { inserted: number; updated: number } {
  const db = metricsDatabase();
  ensureMetricsSchema(db);
  const batch = new Map<string, CleanRow>();
  for (const row of rows) {
    const clean = cleanRow(row, source);
    batch.set(`${clean.day}\u0000${clean.platform}\u0000${clean.platformWorkId}`, clean);
  }
  const find = db.prepare('SELECT 1 AS hit FROM metric_snapshots WHERE day=? AND platform=? AND platform_work_id=?');
  const write = db.prepare(UPSERT);
  let inserted = 0;
  let updated = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const row of batch.values()) {
      if (find.get(row.day, row.platform, row.platformWorkId)) updated++;
      else inserted++;
      write.run(row.day, row.platform, row.platformWorkId, row.workId, row.views, row.likes, row.comments, row.saves, row.shares, row.extraJson, row.source, row.collectedAt, row.spanDays);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { inserted, updated };
}

type Field = 'day' | 'platform' | 'platformWorkId' | 'workId' | 'title' | 'views' | 'likes' | 'comments' | 'saves' | 'shares' | 'follows' | 'collectedAt' | 'source';

/** 表头别名：大小写、空格、下划线不敏感，中文常见叫法都认。 */
const HEADER_ALIASES: Record<Field, string[]> = {
  day: ['日期', '统计日期', '数据日期', '发布日期', '发布日', 'day', 'date', 'published'],
  platform: ['平台', '渠道', 'platform', 'channel'],
  platformWorkId: ['平台作品id', '作品id', '笔记id', '视频id', '作品编号', 'platformworkid', 'noteid', 'videoid', 'itemid'],
  workId: ['本地作品id', '本地id', 'workid', 'internalid'],
  title: ['标题', '作品标题', 'title', 'name'],
  views: ['播放', '播放量', '浏览', '浏览量', '观看', '观看量', 'views', 'view', 'plays'],
  likes: ['点赞', '点赞数', '赞', 'likes', 'like'],
  comments: ['评论', '评论数', 'comments', 'comment'],
  saves: ['收藏', '收藏数', 'saves', 'favorites', 'favorite'],
  shares: ['转发', '转发数', '分享', '分享数', 'shares', 'share', 'reposts'],
  follows: ['涨粉', '涨粉数', '新增粉丝', 'follows', 'fans'],
  collectedAt: ['采集时间', '更新时间', 'collectedat', 'updatedat'],
  source: ['数据来源', '来源', 'source'],
};

const headerKey = (value: string) => value.replace(/^\uFEFF/, '').trim().toLowerCase().replace(/[\s\u3000_]+/g, '');

/** 一行拆单元格，支持引号与内部逗号/换行。 */
export function splitCsvLine(line: string) {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (quoted) {
      if (char === '"' && line[index + 1] === '"') { cell += '"'; index++; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { cells.push(cell.trim()); cell = ''; }
    else cell += char;
  }
  cells.push(cell.trim());
  return cells;
}

export type ImportRejection = { line: number; error: string };
export type ImportResult = { inserted: number; updated: number; rejected: ImportRejection[]; rows: number; warnings: string[] };

/**
 * CSV 导入：按表头对齐列，单行解析失败整行拒收并报行号，绝不为凑数写 0。
 * 没有作品 ID 时退回本地作品 ID，再退回标题（`title:` 前缀），保证同一天同一条只更新不新增；
 * 用标题兜底的行会在 warnings 里说明，因为同标题作品会被合并。
 */
export function importCsv(input: string, source: MetricsSource = 'csv'): ImportResult {
  const lines = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const start = lines.findIndex(line => line.trim());
  const rejected: ImportRejection[] = [];
  if (start < 0) return { inserted: 0, updated: 0, rejected, rows: 0, warnings: [] };
  const headers = splitCsvLine(lines[start]);
  const columns = new Map<Field, number>();
  headers.forEach((header, index) => {
    const key = headerKey(header);
    for (const field of Object.keys(HEADER_ALIASES) as Field[]) {
      if (columns.has(field)) continue;
      if (HEADER_ALIASES[field].some(alias => headerKey(alias) === key)) { columns.set(field, index); return; }
    }
  });
  const rows: MetricRow[] = [];
  let titleFallbacks = 0;
  for (let index = start + 1; index < lines.length; index++) {
    const line = lines[index];
    if (!line.trim()) continue;
    const lineNumber = index + 1;
    const cells = splitCsvLine(line);
    const cell = (field: Field) => (columns.has(field) ? (cells[columns.get(field)!] ?? '').trim() : '');
    const reject = (error: string) => rejected.push({ line: lineNumber, error });
    if (!cell('platform')) { reject('平台为空'); continue; }
    let platform: PlatformId;
    try { platform = normalizePlatform(cell('platform')); } catch (error) { reject((error as Error).message); continue; }
    const day = parseDay(cell('day'));
    if (!day) { reject(cell('day') ? `日期「${cell('day')}」无法解析，请用 YYYY-MM-DD` : '日期为空'); continue; }
    const explicitId = cell('platformWorkId') || cell('workId');
    const platformWorkId = explicitId || (cell('title') ? `title:${cell('title')}` : '');
    if (!platformWorkId) { reject('缺少作品 ID 或标题，无法按天去重'); continue; }
    if (!explicitId) titleFallbacks++;
    const counts: Partial<Record<Field, number | null>> = {};
    let bad = '';
    for (const field of ['views', 'likes', 'comments', 'saves', 'shares', 'follows'] as Field[]) {
      const raw = cell(field);
      const value = parseCount(raw);
      if (raw && value === null) { bad = `「${headers[columns.get(field)!] ?? field}」不是数字：${raw}`; break; }
      counts[field] = value;
    }
    if (bad) { reject(bad); continue; }
    const follows = counts.follows ?? null;
    rows.push({
      day,
      platform,
      platformWorkId,
      workId: cell('workId') || null,
      views: counts.views ?? null,
      likes: counts.likes ?? null,
      comments: counts.comments ?? null,
      saves: counts.saves ?? null,
      shares: counts.shares ?? null,
      extra: follows === null ? null : { follows },
      collectedAt: cell('collectedAt') || undefined,
      source: (['manual', 'csv', 'api'] as const).includes(cell('source') as MetricsSource) ? (cell('source') as MetricsSource) : source,
    });
  }
  const written = rows.length ? upsertRows(rows, source) : { inserted: 0, updated: 0 };
  const warnings = titleFallbacks
    ? [`${titleFallbacks} 行没有平台作品 ID，已用标题兜底去重：同一天同标题的作品会被合并成一条，建议在 CSV 里补「平台作品ID」列`]
    : [];
  return { ...written, rejected, rows: rows.length, warnings };
}
