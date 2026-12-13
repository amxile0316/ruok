/**
 * 运营监控看板：把区间内的快照聚合成指标卡、趋势、平台对比、作品排行与数据健康。
 *
 * 两条硬约定：
 * 1. 播放为 0 或缺失时，互动率一律 null —— 不返回 0，也绝不让 0/0 变成 NaN；
 * 2. 区间里没有数据的日期在趋势里是 null 而不是 0 —— 界面据此断线，
 *    不会画出「当天播放跌到 0」的假曲线。
 */
import { metricsDatabase } from './metrics/db.ts';
import { ensureMetricsSchema } from './metrics/migrate.ts';
import { normalizePlatform } from './metrics/importer.ts';
import { PLATFORM_NAME_BY_ID, type PlatformId } from '../src/analytics/model.ts';

export const BOARD_DEFAULT_DAYS = 30;
export const BOARD_MAX_DAYS = 180;
/** 快照超过这么多天没回填就算陈旧。 */
export const BOARD_STALE_DAYS = 14;
export const BOARD_TOP_WORKS = 10;

export type BoardCard = { value: number | null; previous: number | null; delta: number | null };
export type BoardTrendPoint = { day: string; views: number | null; interaction: number | null; follows: number | null };
export type BoardPlatform = { platform: string; platformName: string; views: number; interaction: number; engagementRate: number | null; works: number };
export type BoardWork = {
  platformWorkId: string;
  title: string;
  platform: string;
  platformName: string;
  views: number | null;
  interaction: number | null;
  engagementRate: number | null;
  day: string;
};
export type BoardHealth = { staleWorks: number; titleFallbackWorks: number; lastCollectedAt: string | null; emptyDays: number };
export type Board = {
  range: { from: string; to: string; days: number };
  cards: { views: BoardCard; interaction: BoardCard; engagementRate: BoardCard; follows: BoardCard };
  trend: BoardTrendPoint[];
  platforms: BoardPlatform[];
  topWorks: BoardWork[];
  health: BoardHealth;
};
export type BoardFilters = { days?: unknown; platform?: unknown; today?: string };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const pad = (value: number) => String(value).padStart(2, '0');

/** 本地日历的今天：看板按用户所在时区算「今天」，不按 UTC 算，否则东八区凌晨会少一天。 */
export function todayLocal(time: number = Date.now()) {
  const date = new Date(time);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// 日期串一律当 UTC 零点处理：加减天数用毫秒运算，跨时区与夏令时都不会串天。
const timeOf = (day: string) => Date.parse(`${day}T00:00:00.000Z`);
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);
export const shiftDay = (day: string, offset: number) => dayOf(timeOf(day) + offset * 86_400_000);
const dayGap = (later: string, earlier: string) => Math.round((timeOf(later) - timeOf(earlier)) / 86_400_000);

/** days 只收 1–180 的整数；缺省 30，其余给中文错误，由 API 层转成 400。 */
export function parseBoardDays(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') return BOARD_DEFAULT_DAYS;
  const text = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d+$/.test(text)) throw Error(`days 需要是 1 到 ${BOARD_MAX_DAYS} 之间的整数，收到「${String(raw)}」`);
  const days = Number(text);
  if (days < 1 || days > BOARD_MAX_DAYS) throw Error(`days 超出范围：只支持 1 到 ${BOARD_MAX_DAYS} 天，收到 ${days}`);
  return days;
}

const finite = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** 一行快照归一后的形状；缺失值保持 null，不填空成 0。 */
type Row = {
  day: string;
  platform: string;
  platformWorkId: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  saves: number | null;
  shares: number | null;
  follows: number | null;
  collectedAt: string;
};

/** 涨粉存在 extra_json 里（导入器与手动录入都这么写），读不出来就是 null。 */
const followsOf = (raw: unknown) => {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const extra = JSON.parse(raw) as Record<string, unknown>;
    return finite(extra?.follows);
  } catch {
    return null;
  }
};

const rowOf = (raw: Record<string, unknown>): Row => ({
  day: String(raw.day),
  platform: String(raw.platform),
  platformWorkId: String(raw.platform_work_id),
  views: finite(raw.views),
  likes: finite(raw.likes),
  comments: finite(raw.comments),
  saves: finite(raw.saves),
  shares: finite(raw.shares),
  follows: followsOf(raw.extra_json),
  collectedAt: typeof raw.collected_at === 'string' ? raw.collected_at : '',
});

/** 求和但要分清「没有数据」与「数据是 0」：全是 null 时返回 null。 */
const total = (values: (number | null)[]): number | null =>
  values.some(value => value !== null) ? values.reduce<number>((sum, value) => sum + (value ?? 0), 0) : null;

/** 一行快照的互动 = 赞 + 评 + 转 + 藏；四项都缺失给 null。 */
const interactionOf = (row: Row) => total([row.likes, row.comments, row.saves, row.shares]);

/** 互动率：播放为 null 或 0 时给 null（不是 0，也不是 NaN）。 */
const rateOf = (interaction: number | null, views: number | null): number | null =>
  interaction === null || views === null || views <= 0 ? null : interaction / views;

/** 环比：上一周期为 null 或 0 时没有可比基准，给 null 而不是 Infinity。 */
const deltaOf = (value: number | null, previous: number | null): number | null =>
  value === null || previous === null || previous === 0 ? null : (value - previous) / previous;

const card = (value: number | null, previous: number | null): BoardCard => ({ value, previous, delta: deltaOf(value, previous) });

const platformName = (platform: string) => PLATFORM_NAME_BY_ID[platform as PlatformId] ?? platform;

const titleOf = (platformWorkId: string) => (platformWorkId.startsWith('title:') ? platformWorkId.slice(6) : platformWorkId);

const SELECT = `SELECT day, platform, platform_work_id, views, likes, comments, saves, shares, extra_json, collected_at FROM metric_snapshots`;

export function buildBoard(filters: BoardFilters = {}): Board {
  const days = parseBoardDays(filters.days);
  const rawPlatform = typeof filters.platform === 'string' ? filters.platform.trim() : filters.platform;
  const platform = rawPlatform ? normalizePlatform(rawPlatform) : undefined;
  const to = filters.today && DAY.test(filters.today) ? filters.today : todayLocal();
  const from = shiftDay(to, -(days - 1));
  // 上一个周期紧邻当前周期且等长；一次查询覆盖两段，不按天或按周期拆成多次查询。
  const previousFrom = shiftDay(from, -days);

  const db = metricsDatabase();
  ensureMetricsSchema(db);
  const clauses = ['day >= ?', 'day <= ?'];
  const params: (string | number)[] = [previousFrom, to];
  if (platform) { clauses.push('platform = ?'); params.push(platform); }
  const rows = (db.prepare(`${SELECT} WHERE ${clauses.join(' AND ')} ORDER BY day`).all(...params) as Record<string, unknown>[]).map(rowOf);

  const current = rows.filter(row => row.day >= from);
  const previous = rows.filter(row => row.day < from);

  // 卡片按周期合计；互动用四个互动指标之和，涨粉取 extra_json.follows。
  const sumOf = (list: Row[]) => ({
    views: total(list.map(row => row.views)) ?? 0,
    interaction: total(list.map(interactionOf)) ?? 0,
    follows: total(list.map(row => row.follows)) ?? 0,
  });
  const now = sumOf(current);
  const before = sumOf(previous);
  const nowRate = rateOf(total(current.map(interactionOf)), total(current.map(row => row.views)));
  const beforeRate = rateOf(total(previous.map(interactionOf)), total(previous.map(row => row.views)));

  // 趋势：区间内每一天都给一个点，没数据的那天三项都是 null，界面据此断线。
  const byDay = new Map<string, Row[]>();
  for (const row of current) byDay.set(row.day, [...(byDay.get(row.day) ?? []), row]);
  const trend: BoardTrendPoint[] = [];
  for (let offset = 0; offset < days; offset++) {
    const day = shiftDay(from, offset);
    const list = byDay.get(day) ?? [];
    trend.push({
      day,
      views: total(list.map(row => row.views)),
      interaction: total(list.map(interactionOf)),
      follows: total(list.map(row => row.follows)),
    });
  }

  // 平台对比：只看当前周期，按播放降序；播放 0 的平台留着，界面显示「—」。
  const byPlatform = new Map<string, Row[]>();
  for (const row of current) byPlatform.set(row.platform, [...(byPlatform.get(row.platform) ?? []), row]);
  const platforms: BoardPlatform[] = [...byPlatform]
    .map(([id, list]) => {
      const views = total(list.map(row => row.views));
      const interaction = total(list.map(interactionOf));
      return {
        platform: id,
        platformName: platformName(id),
        views: views ?? 0,
        interaction: interaction ?? 0,
        engagementRate: rateOf(interaction, views),
        works: new Set(list.map(row => row.platformWorkId)).size,
      };
    })
    .sort((a, b) => b.views - a.views || a.platformName.localeCompare(b.platformName, 'zh-Hans-CN'));

  // 作品排行：每条作品取区间内最近一天的那行快照（播放是累计值，跨天相加会重复计数）。
  const latest = new Map<string, Row>();
  for (const row of current) {
    const key = `${row.platform}\u0000${row.platformWorkId}`;
    const seen = latest.get(key);
    if (!seen || row.day > seen.day) latest.set(key, row);
  }
  const topWorks: BoardWork[] = [...latest.values()]
    .map(row => {
      const interaction = interactionOf(row);
      return {
        platformWorkId: row.platformWorkId,
        title: titleOf(row.platformWorkId),
        platform: row.platform,
        platformName: platformName(row.platform),
        views: row.views,
        interaction,
        engagementRate: rateOf(interaction, row.views),
        day: row.day,
      };
    })
    .sort((a, b) => (b.views ?? -1) - (a.views ?? -1) || (b.interaction ?? -1) - (a.interaction ?? -1) || a.platformWorkId.localeCompare(b.platformWorkId))
    .slice(0, BOARD_TOP_WORKS);

  // 数据健康：按作品看最后一天有数据的日期，跨出区间也要算，否则久未回填的作品会被区间藏起来。
  const healthRows = db
    .prepare(`SELECT platform_work_id, MAX(day) AS last_day, MAX(collected_at) AS last_collected FROM metric_snapshots${platform ? ' WHERE platform = ?' : ''} GROUP BY platform, platform_work_id`)
    .all(...(platform ? [platform] : [])) as { platform_work_id: string; last_day: string; last_collected: string | null }[];
  const lastCollectedAt = healthRows.reduce<string | null>((latest, row) => (row.last_collected && (!latest || row.last_collected > latest) ? row.last_collected : latest), null);
  const health: BoardHealth = {
    staleWorks: healthRows.filter(row => dayGap(to, row.last_day) > BOARD_STALE_DAYS).length,
    titleFallbackWorks: healthRows.filter(row => String(row.platform_work_id).startsWith('title:')).length,
    lastCollectedAt,
    emptyDays: trend.filter(point => point.views === null && point.interaction === null && point.follows === null).length,
  };

  return {
    range: { from, to, days },
    cards: {
      views: card(now.views, before.views),
      interaction: card(now.interaction, before.interaction),
      engagementRate: card(nowRate, beforeRate),
      follows: card(now.follows, before.follows),
    },
    trend,
    platforms,
    topWorks,
    health,
  };
}