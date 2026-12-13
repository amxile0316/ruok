import type { DatabaseSync } from 'node:sqlite';
import { TABLES, SCHEMA_VERSION, createTableSql, type Column } from './schema.ts';
import { metricsDatabase } from './db.ts';

export const schemaVersion = (db: DatabaseSync) =>
  Number((db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined)?.user_version ?? 0);

export const tableColumns = (db: DatabaseSync, table: string) =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(item => item.name);

/** 补列不能带 NOT NULL：老数据行没有值，写入侧负责非空。 */
const additive = (column: Column) =>
  column.ddl.includes('DEFAULT') ? column.ddl : column.ddl.replace(/\s+NOT NULL\b/, '');

/** 幂等迁移：建表用 IF NOT EXISTS，老库只补缺少的列，重复调用不改任何东西。 */
export function migrateMetrics(db: DatabaseSync = metricsDatabase()) {
  const from = schemaVersion(db);
  if (from > SCHEMA_VERSION) throw Error(`运营数据库版本 ${from} 高于当前程序支持的 ${SCHEMA_VERSION}，请先升级 RUOK`);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const table of TABLES) {
      db.exec(createTableSql(table));
      const existing = new Set(tableColumns(db, table.name));
      for (const column of table.columns) {
        if (!existing.has(column.name)) db.exec(`ALTER TABLE ${table.name} ADD COLUMN ${additive(column)}`);
      }
    }
    db.exec(`PRAGMA user_version=${SCHEMA_VERSION}`);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { version: SCHEMA_VERSION, tables: TABLES.map(table => table.name) };
}

const ready = new WeakSet<DatabaseSync>();

/** 请求路径上的轻量入口：同一个连接只迁移一次。 */
export function ensureMetricsSchema(db: DatabaseSync = metricsDatabase()) {
  if (ready.has(db)) return;
  migrateMetrics(db);
  ready.add(db);
}