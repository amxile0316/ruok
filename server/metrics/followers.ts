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
};

export function writeFollower(input: FollowerWrite) {
  const db = metricsDatabase();
  ensureMetricsSchema(db);
  const collectedAt = input.collectedAt || new Date().toISOString();
  db.prepare(`INSERT INTO account_followers (day, platform, total, gain, loss, source, collected_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (day, platform) DO UPDATE SET
      total=excluded.total, gain=excluded.gain, loss=excluded.loss, source=excluded.source, collected_at=excluded.collected_at`)
    .run(input.day, input.platform, input.total, input.gain, input.loss, input.source, collectedAt);
  return { day: input.day, platform: input.platform, total: input.total, gain: input.gain, loss: input.loss, source: input.source, collectedAt };
}

/** 日期早于 beforeDay 的最近一次粉丝总数：用来算当天涨粉；没有记录给 null，不拿 0 凑。 */
export function previousFollowerTotal(platform: string, beforeDay: string | undefined): number | null {
  const db = metricsDatabase();
  ensureMetricsSchema(db);
  const row = db
    .prepare(`SELECT total FROM account_followers WHERE platform=?${beforeDay ? ' AND day<?' : ''} ORDER BY day DESC LIMIT 1`)
    .get(...(beforeDay ? [platform, beforeDay] : [platform])) as { total?: number | null } | undefined;
  return typeof row?.total === 'number' ? row.total : null;
}