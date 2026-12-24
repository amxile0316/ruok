import test from 'node:test';
import assert from 'node:assert/strict';
import { runWithClosedStdin } from './proc.ts';

// Modified by the RUOK fork on 2026-12-24: 余额/鉴权这类错误必须在 stderr 出现时立刻失败，
// 不能等到 timeout 才放弃（Codex 中转余额不足时会内部重试，曾经白等 180 秒）。

test('terminalStderr 命中余额错误时立刻终止子进程，不等 timeout', async () => {
  const started = Date.now();
  const error = await runWithClosedStdin(process.execPath, [
    '-e',
    'console.error("预扣费额度失败, 用户剩余额度: ＄0.000066"); setTimeout(() => {}, 30000)',
  ], {
    timeout: 25000,
    terminalStderr: text => (text.includes('预扣费额度失败') ? new Error('账户余额不足，请到服务商后台检查') : undefined),
  }).then(() => undefined, (reason: Error) => reason);

  assert.ok(error, '必须拒绝而不是正常返回');
  assert.match(error.message, /余额不足/);
  assert.ok(Date.now() - started < 10_000, '应在秒级失败，而不是拖到 timeout');
});

test('普通 stderr 不会触发快速失败，正常进程照常返回', async () => {
  const result = await runWithClosedStdin(process.execPath, [
    '-e',
    'console.error("只是普通日志"); console.log("done")',
  ], {
    timeout: 20000,
    terminalStderr: text => (text.includes('预扣费额度失败') ? new Error('不应触发') : undefined),
  });

  assert.match(result.stdout, /done/);
  assert.match(result.stderr, /普通日志/);
});
