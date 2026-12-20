import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { defaultConnection } from '../shared/agent-connections.ts';
import { handlePublishApi, buildPropagationRewritePrompt, rewritePropagationCopy } from './publish-api.ts';
import { checkPropagation } from '../src/publish/propagation.ts';

const ENV = ['LINKREADER_CONNECTION_SETTINGS_FILE'];

function fixture(configs: Record<string, unknown> | null, work: () => Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruok-publish-rewrite-'));
  const before = ENV.map(name => process.env[name]);
  const file = path.join(dir, 'agent-connections.json');
  process.env.LINKREADER_CONNECTION_SETTINGS_FILE = file;
  if (configs) fs.writeFileSync(file, JSON.stringify(configs));
  return (async () => {
    try {
      await work();
    } finally {
      ENV.forEach((name, index) => {
        const value = before[index];
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      });
      fs.rmSync(dir, { recursive: true, force: true });
    }
  })();
}

const kimiConfig = (patch: Record<string, unknown> = {}) => ({
  kimi: { ...defaultConnection('kimi'), mode: 'api', enabled: true, connected: true, hasKey: true, model: 'kimi-k2', ...patch },
});

const store = { read: async () => 'fixture-key', write: async () => {}, remove: async () => {} };

const weakCopy = {
  title: '如何做好月度工作汇报的 5 个通用结构模板与注意事项',
  hook: '大家好，今天给大家分享一些关于月度工作汇报的通用方法、模板和注意事项，真的很希望能对正在准备汇报的你有所帮助。',
  body: '月度工作汇报需要把数据整理清楚并且把结论写在前面同时还要补充细节这样就能让汇报看起来更加完整和专业也能让听众更容易理解我们想表达的重点内容并且留下比较好的印象。',
  tags: [],
};

const rewrittenCopy = {
  title: '汇报总被说没重点？先改这 3 个顺序',
  hook: '别急着堆数据，汇报第一句先说结论，听众才会继续听。',
  body: [
    '我以前汇报也爱从过程讲起，结果领导听了三分钟还不知道我要什么。',
    '',
    '后来我只改 3 个顺序：',
    '· 开头先给结论和需要拍板的事；',
    '· 中间只放 3 个关键数据，每个数据跟一句解释；',
    '· 结尾留一个二选一：先补预算还是先调排期？',
    '',
    '收藏这份顺序，下次汇报前对照一遍；也转给那个总说汇报没重点的同事。',
  ].join('\n'),
  tags: ['职场', '汇报', '工作方法'],
};

test('传播体检改写提示：带入平台规则、未通过项、事实素材和当前文案', () => {
  const report = checkPropagation(weakCopy, 'xiaohongshu');
  const prompt = buildPropagationRewritePrompt({
    source: '素材：这周复盘发现汇报要先说结论，再说三个数据。',
    platform: 'xiaohongshu',
    tone: '冷静、克制',
    profile: { displayName: '小若' },
    copy: weakCopy,
    report,
  });
  for (const expected of [
    '小红书',
    '平台要求：',
    '语气偏好：冷静、克制。',
    '账号画像（仅用于表达与受众适配，不能作为事实来源）：',
    '昵称/显示名：小若',
    '四级传播原则：',
    '注意力拦截',
    '体检未通过项（优先全部修复）：',
    '标题有读者卡点或反差',
    '素材：',
    '当前文案：',
    `标题：${weakCopy.title}`,
    '只返回 JSON',
  ]) {
    assert.ok(prompt.includes(expected), expected);
  }
  assert.ok(!prompt.includes('fixture-key'));
});

test('一键改写：调用可用模型连接，按未通过项返回整稿并保留原平台信息', async () => {
  await fixture(kimiConfig(), async () => {
    const prompts: string[] = [];
    const runText = async (_connectionId: string, prompt: string, _model: string | undefined) => {
      prompts.push(prompt);
      return JSON.stringify(rewrittenCopy);
    };
    const result = await rewritePropagationCopy({
      source: '素材：汇报先说结论，再列三个关键数据。',
      platform: 'xiaohongshu',
      tone: '冷静',
      copy: weakCopy,
    }, { store, runText: runText as never });
    assert.equal(result.connection.id, 'kimi');
    assert.equal(result.connection.name, 'Kimi');
    assert.equal(result.connection.model, 'kimi-k2');
    assert.equal(result.platform, 'xiaohongshu');
    assert.equal(result.platformName, '小红书');
    assert.equal(result.copy.title, rewrittenCopy.title);
    assert.equal(result.copy.hook, rewrittenCopy.hook);
    assert.deepEqual(result.copy.tags, rewrittenCopy.tags);
    assert.match(prompts[0], /体检未通过项/);
    assert.match(prompts[0], /标题有读者卡点或反差/);
    assert.match(prompts[0], /素材：汇报先说结论/);
    assert.match(prompts[0], new RegExp(weakCopy.title));
  });
});

test('一键改写接口：成功返回整稿，非 POST 与异常参数返回明确错误', async () => {
  await fixture(kimiConfig(), async () => {
    const runText = async () => JSON.stringify(rewrittenCopy);
    const deps = { store, runText: runText as never };
    const server = http.createServer((req, res) => { void handlePublishApi(req, res, deps) });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;
    try {
      const ok = await fetch(`${base}/rewrite`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ source: '素材：先给结论再列数据。', platform: 'xiaohongshu', copy: weakCopy }),
      });
      assert.equal(ok.status, 200);
      const payload = await ok.json() as { ok: boolean; result: { copy: { title: string }; connection: { id: string } } };
      assert.equal(payload.ok, true);
      assert.equal(payload.result.copy.title, rewrittenCopy.title);
      assert.equal(payload.result.connection.id, 'kimi');

      const wrongMethod = await fetch(`${base}/rewrite`, { method: 'GET' });
      assert.equal(wrongMethod.status, 405);
      assert.match((await wrongMethod.json() as { error: string }).error, /POST/);

      const emptyCopy = await fetch(`${base}/rewrite`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ platform: 'xiaohongshu', copy: { title: '', body: '', hook: '', tags: [] } }),
      });
      assert.equal(emptyCopy.status, 400);
      assert.match((await emptyCopy.json() as { error: string }).error, /标题和正文/);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});

test('一键改写：已通过体检、无模型接入和坏 JSON 都给中文提示', async () => {
  await fixture(kimiConfig(), async () => {
    const passed = checkPropagation(rewrittenCopy, 'xiaohongshu');
    assert.equal(passed.issues.length, 0);
    await assert.rejects(
      () => rewritePropagationCopy({ platform: 'xiaohongshu', copy: rewrittenCopy }, { store }),
      /已通过四级传播体检/,
    );
    await assert.rejects(
      () => rewritePropagationCopy({ platform: 'myspace', copy: weakCopy }, { store }),
      /平台/,
    );
    await assert.rejects(
      () => rewritePropagationCopy({ platform: 'xiaohongshu', copy: weakCopy }, {
        store,
        runText: (async () => '这不是 JSON') as never,
      }),
      /不是有效的文案 JSON/,
    );
  });
  await fixture(null, async () => {
    await assert.rejects(
      () => rewritePropagationCopy({ platform: 'xiaohongshu', copy: weakCopy }, { store }),
      /模型|接入/,
    );
  });
});
