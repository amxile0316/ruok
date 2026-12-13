import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import platform from '../platform.ts';

let open: DatabaseSync | undefined;

/** 库文件放在 %APPDATA%\RUOK，测试用 RUOK_METRICS_DB 指到临时目录。 */
export const metricsDatabaseFile = () =>
  process.env.RUOK_METRICS_DB || path.join(platform.standardDataRoot(), 'metrics.db');

/** 单例：服务进程只有一个写者，重复打开只会多占一把文件锁。 */
export function metricsDatabase() {
  if (open) return open;
  const file = metricsDatabaseFile();
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL');
  db.exec('PRAGMA busy_timeout=5000');
  open = db;
  return db;
}

/** 测试收尾：关掉连接，否则临时目录里的 -wal/-shm 删不掉。 */
export function closeMetricsDatabase() {
  open?.close();
  open = undefined;
}