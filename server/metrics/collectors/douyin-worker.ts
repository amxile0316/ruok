/** 抖音采集子进程：stdin 收 {refs, secUid}，stdout 回一行 RESULT:{works, followers}。 */
import { openDouyinBrowser } from './douyin-browser.ts';
import type { DouyinBatchInput, DouyinBatchResult } from './douyin.ts';

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

async function readInput(): Promise<DouyinBatchInput> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as DouyinBatchInput;
}

try {
  const input = await readInput();
  const browser = await openDouyinBrowser();
  try {
    const works: DouyinBatchResult['works'] = [];
    for (const [index, ref] of input.refs.entries()) {
      if (index > 0) await pause(1500);
      try {
        works.push({ ref, stat: await browser.workStat(ref) });
      } catch (error) {
        works.push({ ref, error: messageOf(error) });
      }
    }
    let followers: DouyinBatchResult['followers'] = null;
    if (input.secUid) {
      try {
        followers = { total: await browser.followers(input.secUid) };
      } catch (error) {
        followers = { total: null, error: messageOf(error) };
      }
    }
    process.stdout.write(`RESULT:${JSON.stringify({ works, followers })}\n`);
  } finally {
    await browser.close();
  }
} catch (error) {
  process.stderr.write(messageOf(error));
  process.exitCode = 1;
}
