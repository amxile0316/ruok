/**
 * 运营监控看板：把区间内的快照聚合成指标卡、趋势、平台对比、作品排行与数据健康。
 *
 * 两条硬约定：
 * 1. 播放为 0 或缺失时，互动率一律 null —— 不返回 0，也绝不让 0/0 变成 NaN；
 * 2. 区间里没有数据的日期在趋势里是 null 而不是 0 —— 界面据此断线，
 *    不会画出「当天播放跌到 0」的假曲线。
 *
 * 一条口径（与采集器一致）：快照的数值列是「当天新增」，卡片、趋势、平台对比都按天相加；
 * 平台累计原值在 extra_json 的 *Total 里，只给作品排行用，跨天相加会重复计数。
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
export type BoardPlatformFreshness = { platform: string; platformName: string; lastDay: string; daysSince: number };
export type BoardIntervalDay = { day: string; spanDays: number };
export type BoardHealth = {
  staleWorks: number;
  titleFallbackWorks: number;
  lastCollectedAt: string | null;
  emptyDays: number;
  /** 全库最近一天有数据的日期（按 day 而不是 collected_at，手动录入/CSV 也算）。 */
  lastDataDay: string | null;
  /** 距「今天」多少天没有新数据：0 = 今天已有数据，1 = 今天还没采，≥2 = 断档；空库为 null。 */
  daysSinceLastData: number | null;
  /** 每个出现过数据的平台最近一天，按断档天数从大到小排；用于提醒哪个平台该补采。 */
  platformFreshness: BoardPlatformFreshness[];
  /** 区间内包含「区间增量」的日期（漏采跨天后补采的差值），按日期升序；界面据此提示趋势被抬高。 */
  intervalDays: BoardIntervalDay[];
};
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
  viewsTotal: number | null;
  likes: number | null;
  comments: number | null;
  saves: number | null;
  shares: number | null;
  /** 平台累计互动（采集器写的四项 *Total 之和）；手动录入没有，为 null。 */
  interactionTotal: number | null;
  follows: number | null;
  /** 采集器写进 extra_json 的标题；手动录入没有，为 null。 */
  title: string | null;
  collectedAt: string;
  /** 增量覆盖的天数：1 = 当天值；>1 = 漏采后补采的区间增量。 */
  spanDays: number;
};

const extraObject = (raw: unknown): Record<string, unknown> => {
  if (typeof raw !== 'string' || !raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

const rowOf = (raw: Record<string, unknown>): Row => {
  const extra = extraObject(raw.extra_json);
  const interactionTotals = ['likesTotal', 'commentsTotal', 'savesTotal', 'sharesTotal'].map(key => finite(extra[key]));
  return {
    day: String(raw.day),
    platform: String(raw.platform),
    platformWorkId: String(raw.platform_work_id),
    views: finite(raw.views),
    // 数值列存的是「当天新增」，排行榜要的是累计：优先取平台原值，手动录入没有原值就退回数值列。
    viewsTotal: finite(extra.viewsTotal) ?? finite(raw.views),
    likes: finite(raw.likes),
    comments: finite(raw.comments),
    saves: finite(raw.saves),
    shares: finite(raw.shares),
    interactionTotal: interactionTotals.some(value => value !== null)
      ? interactionTotals.reduce<number>((sum, value) => sum + (value ?? 0), 0)
      : null,
    follows: finite(extra.follows),
    title: typeof extra.title === 'string' && extra.title.trim() ? extra.title.trim() : null,
    collectedAt: typeof raw.collected_at === 'string' ? raw.collected_at : '',
    spanDays: (() => {
      const span = finite(raw.span_days) ?? finite(extra.spanDays) ?? 1;
      return span > 1 ? Math.round(span) : 1;
    })(),
  };
};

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

const SELECT = `SELECT day, platform, platform_work_id, views, likes, comments, saves, shares, extra_json, collected_at, span_days FROM metric_snapshots`;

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

  // 涨粉优先读账号粉丝表：采集器写的是「平台累计粉丝的当天差」，是全账号口径；
  // 表里没有记录时回退到快照里的 extra.follows（手动/CSV 按作品填的涨粉）。
  const followerRows = db
    .prepare(
      `SELECT day, gain, span_days FROM account_followers WHERE day >= ? AND day <= ? AND gain IS NOT NULL${platform ? ' AND platform = ?' : ''}`,
    )
    .all(...(platform ? [previousFrom, to, platform] : [previousFrom, to])) as { day: string; gain: number | null; span_days: number | null }[];
  const followerByDay = new Map<string, { gain: number; spanDays: number }>();
  for (const row of followerRows) {
    const seen = followerByDay.get(row.day);
    const spanDays = typeof row.span_days === 'number' && row.span_days > 1 ? Math.round(row.span_days) : 1;
    followerByDay.set(row.day, { gain: (seen?.gain ?? 0) + (row.gain ?? 0), spanDays: Math.max(seen?.spanDays ?? 1, spanDays) });
  }
  const useFollowerTable = followerByDay.size > 0;
  const followsInRange = (list: Row[], start: string, end: string) => {
    if (!useFollowerTable) return total(list.map(row => row.follows));
    const values = [...followerByDay].filter(([day]) => day >= start && day <= end).map(([, entry]) => entry.gain);
    return values.length ? values.reduce((sum, gain) => sum + gain, 0) : null;
  };

  // 卡片按周期合计；互动用四个互动指标之和，涨粉取上面的口径。
  const sumOf = (list: Row[], start: string, end: string) => ({
    views: total(list.map(row => row.views)) ?? 0,
    interaction: total(list.map(interactionOf)) ?? 0,
    follows: followsInRange(list, start, end) ?? 0,
  });
  const now = sumOf(current, from, to);
  const before = sumOf(previous, previousFrom, shiftDay(from, -1));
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
      follows: useFollowerTable ? (followerByDay.get(day)?.gain ?? null) : total(list.map(row => row.follows)),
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

  // 作品排行：每条作品取区间内最近一天的那行快照，用平台累计值比较（数值列是当天新增，跨天相加会重复计数）。
  const latest = new Map<string, Row>();
  for (const row of current) {
    const key = `${row.platform}\u0000${row.platformWorkId}`;
    const seen = latest.get(key);
    if (!seen || row.day > seen.day) latest.set(key, row);
  }
  const topWorks: BoardWork[] = [...latest.values()]
    .map(row => {
      // 播放与互动都按累计口径取，互动率才是「累计互动 / 累计播放」；没有累计值时退回当天值。
      const interaction = row.interactionTotal ?? interactionOf(row);
      return {
        platformWorkId: row.platformWorkId,
        title: row.title ?? titleOf(row.platformWorkId),
        platform: row.platform,
        platformName: platformName(row.platform),
        views: row.viewsTotal,
        interaction,
        engagementRate: rateOf(interaction, row.viewsTotal),
        day: row.day,
      };
    })
    .sort((a, b) => (b.views ?? -1) - (a.views ?? -1) || (b.interaction ?? -1) - (a.interaction ?? -1) || a.platformWorkId.localeCompare(b.platformWorkId))
    .slice(0, BOARD_TOP_WORKS);

  // 数据健康：按作品看最后一天有数据的日期，跨出区间也要算，否则久未回填的作品会被区间藏起来。
  const healthRows = db
    .prepare(`SELECT platform, platform_work_id, MAX(day) AS last_day, MAX(collected_at) AS last_collected FROM metric_snapshots${platform ? ' WHERE platform = ?' : ''} GROUP BY platform, platform_work_id`)
    .all(...(platform ? [platform] : [])) as { platform: string; platform_work_id: string; last_day: string; last_collected: string | null }[];
  const lastCollectedAt = healthRows.reduce<string | null>((latest, row) => (row.last_collected && (!latest || row.last_collected > latest) ? row.last_collected : latest), null);
  const lastDayByPlatform = new Map<string, string>();
  for (const row of healthRows) {
    const seen = lastDayByPlatform.get(row.platform);
    if (!seen || row.last_day > seen) lastDayByPlatform.set(row.platform, row.last_day);
  }
  const platformFreshness: BoardPlatformFreshness[] = [...lastDayByPlatform]
    .map(([id, lastDay]) => ({ platform: id, platformName: platformName(id), lastDay, daysSince: Math.max(0, dayGap(to, lastDay)) }))
    .sort((a, b) => b.daysSince - a.daysSince || a.platformName.localeCompare(b.platformName, 'zh-Hans-CN'));
  const lastDataDay = platformFreshness.reduce<string | null>((latest, row) => (!latest || row.lastDay > latest ? row.lastDay : latest), null);
  // 区间增量：当前周期里那些跨了多天才补采出来的差值（快照 span_days > 1 或粉丝 span_days > 1），
  // 数值仍在趋势里，但界面必须标出来，免得被当成单日新增去比较。
  const intervalByDay = new Map<string, number>();
  for (const row of current) {
    if (row.spanDays > 1) intervalByDay.set(row.day, Math.max(intervalByDay.get(row.day) ?? 1, row.spanDays));
  }
  for (const [day, entry] of followerByDay) {
    if (entry.spanDays > 1 && day >= from && day <= to) intervalByDay.set(day, Math.max(intervalByDay.get(day) ?? 1, entry.spanDays));
  }
  const intervalDays = [...intervalByDay]
    .map(([day, spanDays]) => ({ day, spanDays }))
    .sort((a, b) => a.day.localeCompare(b.day));
  const health: BoardHealth = {
    staleWorks: healthRows.filter(row => dayGap(to, row.last_day) > BOARD_STALE_DAYS).length,
    titleFallbackWorks: healthRows.filter(row => String(row.platform_work_id).startsWith('title:')).length,
    lastCollectedAt,
    emptyDays: trend.filter(point => point.views === null && point.interaction === null && point.follows === null).length,
    lastDataDay,
    daysSinceLastData: lastDataDay ? Math.max(0, dayGap(to, lastDataDay)) : null,
    platformFreshness,
    intervalDays,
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