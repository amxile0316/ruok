/** 运营数据的表结构快照：迁移按此建表并逐列补齐，版本号只在结构变化时加一。 */
export const SCHEMA_VERSION = 2;

export type Column = { name: string; ddl: string };
export type Table = { name: string; columns: Column[]; keys: string[] };

const column = (name: string, type: string, ...rest: string[]): Column => ({ name, ddl: [name, type, ...rest].join(' ') });

export const TABLES: Table[] = [
  {
    name: 'metric_snapshots',
    columns: [
      column('day', 'TEXT', 'NOT NULL'),
      column('platform', 'TEXT', 'NOT NULL'),
      column('platform_work_id', 'TEXT', 'NOT NULL'),
      column('work_id', 'TEXT'),
      column('views', 'INTEGER'),
      column('likes', 'INTEGER'),
      column('comments', 'INTEGER'),
      column('saves', 'INTEGER'),
      column('shares', 'INTEGER'),
      column('extra_json', 'TEXT'),
      column('source', 'TEXT', 'NOT NULL', "DEFAULT 'manual'"),
      column('collected_at', 'TEXT', 'NOT NULL'),
      // 增量覆盖的天数：1 = 当天新增；>1 = 漏采后补采的区间增量（差值跨了这么多天），不能当「当天新增」读。
      column('span_days', 'INTEGER'),
    ],
    keys: ['PRIMARY KEY (day, platform, platform_work_id)'],
  },
  {
    name: 'account_followers',
    columns: [
      column('day', 'TEXT', 'NOT NULL'),
      column('platform', 'TEXT', 'NOT NULL'),
      column('total', 'INTEGER'),
      column('gain', 'INTEGER'),
      column('loss', 'INTEGER'),
      column('source', 'TEXT', 'NOT NULL', "DEFAULT 'manual'"),
      column('collected_at', 'TEXT', 'NOT NULL'),
      // 涨粉差值覆盖的天数：1 = 当天涨粉；>1 = 断档后补采的区间涨粉。
      column('span_days', 'INTEGER'),
    ],
    keys: ['PRIMARY KEY (day, platform)'],
  },
  {
    name: 'collect_runs',
    columns: [
      column('id', 'INTEGER', 'PRIMARY KEY', 'AUTOINCREMENT'),
      column('platform', 'TEXT', 'NOT NULL'),
      column('started_at', 'TEXT', 'NOT NULL'),
      column('finished_at', 'TEXT'),
      column('status', 'TEXT', 'NOT NULL'),
      column('error', 'TEXT'),
    ],
    keys: [],
  },
  {
    name: 'meta',
    columns: [column('key', 'TEXT', 'PRIMARY KEY'), column('value', 'TEXT')],
    keys: [],
  },
];

export const createTableSql = (table: Table) =>
  `CREATE TABLE IF NOT EXISTS ${table.name} (\n  ${[...table.columns.map(item => item.ddl), ...table.keys].join(',\n  ')}\n)`;

/** 快照表的对外列顺序，导出 CSV 与 API 都按它走。 */
export const SNAPSHOT_COLUMNS = TABLES[0].columns.map(item => item.name);