/** 小红书采集子进程：stdin 收 {refs}，stdout 回一行 RESULT:{notes}。 */
import { openXhsBrowser } from './xhs-browser.ts';
import type { XhsBatchInput, XhsBatchResult } from './xhs.ts';

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

async function readInput(): Promise<XhsBatchInput> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as XhsBatchInput;
}

try {
  const input = await readInput();
  const browser = await openXhsBrowser();
  try {
    if (!(await browser.loggedIn())) {
      throw Error('小红书还没登录：先在「平台采集」点「登录小红书」扫码，再回来采集');
    }
    const notes: XhsBatchResult['notes'] = [];
    for (const [index, ref] of input.refs.entries()) {
      if (index > 0) await pause(3000);
      try {
        notes.push({ ref, stat: await browser.noteStat(ref, { comments: input.comments, commentsLimit: input.commentsLimit }) });
      } catch (error) {
        notes.push({ ref, error: messageOf(error) });
      }
    }
    process.stdout.write(`RESULT:${JSON.stringify({ notes })}\n`);
  } finally {
    await browser.close();
  }
} catch (error) {
  process.stderr.write(messageOf(error));
  process.exitCode = 1;
}
