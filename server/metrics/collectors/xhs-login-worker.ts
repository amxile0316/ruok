/** 小红书登录窗口子进程：打开可见浏览器让用户扫码，结果走 RESULT 行。 */
import { openXhsLoginWindow } from './xhs-browser.ts';

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

try {
  for await (const _chunk of process.stdin) { /* 只为消费完 stdin，保持与 spawnWorker 同一套约定 */ }
  const result = await openXhsLoginWindow();
  process.stdout.write(`RESULT:${JSON.stringify(result)}\n`);
} catch (error) {
  process.stderr.write(messageOf(error));
  process.exitCode = 1;
}
