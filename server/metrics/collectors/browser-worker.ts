/**
 * 浏览器采集子进程的公共启动器：输入走 stdin 的 JSON，结果走 stdout 的 RESULT 行。
 * 与内置出片的 worker 同一套约定，Electron 下用 ELECTRON_RUN_AS_NODE 跑。
 */
import { spawn } from 'node:child_process';

export function spawnWorker<T>(script: string, input: unknown, timeoutMs: number, timeoutMessage: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const env: NodeJS.ProcessEnv = { ...process.env, ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}) };
    const child = spawn(process.execPath, ['--experimental-strip-types', script], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let out = '';
    let err = '';
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(() => reject(Error(timeoutMessage)));
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (data: string) => { out = (out + data).slice(-2_000_000); });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (data: string) => { err = (err + data).slice(-8_000); });
    child.once('error', error => finish(() => reject(error)));
    child.once('close', code => {
      const line = out.split('\n').filter(item => item.startsWith('RESULT:')).at(-1);
      if (code === 0 && line) {
        try {
          const parsed = JSON.parse(line.slice(7)) as T;
          finish(() => resolve(parsed));
          return;
        } catch { /* 落到下面的报错 */ }
      }
      finish(() => reject(Error((err.trim() || out.trim() || `退出码 ${code}`).split('\n').slice(-6).join(' '))));
    });
    child.stdin.end(JSON.stringify(input));
  });
}
