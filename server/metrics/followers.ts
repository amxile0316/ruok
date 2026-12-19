import { metricsDatabase } from './db.ts';
import { ensureMetricsSchema } from './migrate.ts';
import type { MetricsSource } from '../../src/analytics/model.ts';

/**
 * account_followers 的唯一写入点：手动录入与平台采集都走这里，
 * 保证「同一天同一平台再写一次只覆盖」这条幂等规则只有一份实现。
 */
export type FollowerWrite = {
  day: string;
  platform: string;
  total: number;
  gain: number | null;
  loss: number | null;
  source: MetricsSource;
  collectedAt?: string;
  /** 差值覆盖的天数：1 = 当天涨粉；>1 = 断档后补采的区间涨粉。省略按 1。 */
  spanDays?: number | null;
};

export function writeFollower(input: FollowerWrite) {
  const db = metricsDatabase();
  ensureMetricsSchema(db);
  const collectedAt = input.collectedAt || new Date().toISOString();
  const spanDays = typeof input.spanDays === 'number' && Number.isFinite(input.spanDays) && input.spanDays > 1 ? Math.round(input.spanDays) : 1;
  db.prepare(`INSERT INTO account_followers (day, platform, total, gain, loss, source, collected_at, span_days)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (day, platform) DO UPDATE SET
      total=excluded.total, gain=excluded.gain, loss=excluded.loss, source=excluded.source, collected_at=excluded.collected_at, span_days=excluded.span_days`)
    .run(input.day, input.platform, input.total, input.gain, input.loss, input.source, collectedAt, spanDays);
  return { day: input.day, platform: input.platform, total: input.total, gain: input.gain, loss: input.loss, source: input.source, collectedAt, spanDays };
}

/** 日期早于 beforeDay 的最近一次粉丝记录：用来算涨粉与跨度；没有记录给 null，不拿 0 凑。 */
export function previousFollower(platform: string, beforeDay: string | undefined): { day: string; total: number } | null {
  const db = metricsDatabase();
  ensureMetricsSchema(db);
  const row = db
    .prepare(`SELECT day, total FROM account_followers WHERE platform=?${beforeDay ? ' AND day<?' : ''} ORDER BY day DESC LIMIT 1`)
    .get(...(beforeDay ? [platform, beforeDay] : [platform])) as { day?: unknown; total?: unknown } | undefined;
  if (!row || typeof row.total !== 'number' || typeof row.day !== 'string') return null;
  return { day: row.day, total: row.total };
}

export function previousFollowerTotal(platform: string, beforeDay: string | undefined): number | null {
  return previousFollower(platform, beforeDay)?.total ?? null;
}