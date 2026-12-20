import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { defaultConnection } from '../shared/agent-connections.ts';
import { analyzeCustomerWithAi, generateReplyWithAi, handleCrmApi, profileFromModelText, replyFromModelText } from './crm-ai.ts';
import { createCustomer, createInitialState } from '../src/crm/model.ts';
import { applyAutoTags, buildRuleProfile } from '../src/crm/profile.ts';

const ENV = ['LINKREADER_CONNECTION_SETTINGS_FILE'];
const NOW = Date.parse('2026-12-20T12:00:00+08:00');

function fixture(configs: Record<string, unknown> | null, work: () => Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruok-crm-ai-'));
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

const qwenConfig = (patch: Record<string, unknown> = {}) => ({
  qwen: { ...defaultConnection('qwen'), mode: 'api', enabled: true, connected: true, hasKey: true, model: 'default', ...patch },
});

const store = { read: async () => 'fixture-key', write: async () => {}, remove: async () => {} };

function demoCustomer() {
  const state = createInitialState(NOW);
  const raw = createCustomer({
    name: '阿哲',
    platform: 'douyin',
    sourceType: 'dm',
    sourceWork: 'AI 口播怎么不假',
    text: '这套多少钱？什么时候能开始？',
    at: NOW - 3600_000,
  }, NOW);
  return applyAutoTags(raw, state.tagRules, NOW);
}

test('模型返回解析：画像容错 JSON、字段归一；回复支持 JSON 与纯文本，坏内容报中文错误', () => {
  const profile = profileFromModelText(
    '```json\n{"summary":" 关注价格 ","needs":["了解价格","了解价格","  ","想要教程"],"concerns":"担心售后；怕不划算","intent":"高","suggestedAngle":" 先给区间 ","extra":"ignored"}\n```',
    NOW,
  );
  assert.equal(profile.summary, '关注价格');
  assert.deepEqual(profile.needs, ['了解价格', '想要教程']);
  assert.deepEqual(profile.concerns, ['担心售后', '怕不划算']);
  assert.equal(profile.intent, 'high');
  assert.equal(profile.suggestedAngle, '先给区间');
  assert.equal(profile.source, 'ai');
  assert.equal(profile.analyzedAt, NOW);

  const fallbackSummary = profileFromModelText('{"needs":["想了解价格"],"intent":"unknown"}', NOW);
  assert.match(fallbackSummary.summary, /主要关注：想了解价格/);
  assert.equal(fallbackSummary.intent, 'unknown');
  assert.throws(() => profileFromModelText('完全不是 JSON', NOW), /不是有效 JSON/);
  assert.throws(() => profileFromModelText('{"needs": 123}', NOW), /字段格式不正确/);
  assert.throws(() => profileFromModelText('{"summary":" ","needs":[]}', NOW), /内容为空/);

  assert.equal(replyFromModelText('{"reply":" 你好，方便说下用途吗？ "}'), '你好，方便说下用途吗？');
  assert.equal(replyFromModelText('```json\n{"text":"纯文本字段也认"}\n```'), '纯文本字段也认');
  assert.equal(replyFromModelText('你好，这条没有包 JSON。'), '你好，这条没有包 JSON。');
  assert.throws(() => replyFromModelText('  '), /没有返回可用的回复建议/);
  assert.throws(() => replyFromModelText('{"reply":"  "}'), /缺少 reply 字段/);
  assert.throws(() => replyFromModelText('["a"]'), /格式不正确/);
});

test('模型生成客户画像与回复建议：把互动、标签、模板与目标带进 prompt，调用可用接入', async () => {
  await fixture(kimiConfig(), async () => {
    const customer = demoCustomer();
    const prompts: string[] = [];
    const runText = async (_connectionId: string, prompt: string, _model: string | undefined) => {
      prompts.push(prompt);
      if (prompts.length === 1) {
        return JSON.stringify({
          summary: '想了解价格，准备近期开始',
          needs: ['了解价格', '确认开始时间'],
          concerns: ['担心效果'],
          intent: 'high',
          suggestedAngle: '先给价格区间，再问使用场景',
        });
      }
      return JSON.stringify({ reply: '你好，这套按使用场景分几档，方便说下你主要做什么内容吗？' });
    };

    const analyzed = await analyzeCustomerWithAi({ customer, connectionId: 'kimi' }, { store, runText: runText as never });
    assert.equal(analyzed.connection.id, 'kimi');
    assert.equal(analyzed.connection.name, 'Kimi');
    assert.equal(analyzed.connection.model, 'kimi-k2');
    assert.equal(analyzed.profile.intent, 'high');
    assert.deepEqual(analyzed.profile.needs, ['了解价格', '确认开始时间']);
    assert.equal(analyzed.profile.source, 'ai');
    assert.match(prompts[0], /客户昵称：阿哲/);
    assert.match(prompts[0], /平台：抖音；来源：私信/);
    assert.match(prompts[0], /来源作品：《AI 口播怎么不假》/);
    assert.match(prompts[0], /已有标签：价格咨询/);
    assert.match(prompts[0], /这套多少钱？什么时候能开始？/);
    assert.match(prompts[0], /"intent":"high\|medium\|low\|unknown"/);

    const profile = buildRuleProfile(customer, NOW);
    const replied = await generateReplyWithAi({
      customer,
      profile,
      goal: '回应价格并问用途',
      templates: [{ name: '价格咨询', scene: '价格咨询', content: '方便说一下你的使用场景和预算吗？' }],
      connectionId: 'kimi',
    }, { store, runText: runText as never });
    assert.equal(replied.reply, '你好，这套按使用场景分几档，方便说下你主要做什么内容吗？');
    assert.equal(replied.connection.name, 'Kimi');
    assert.match(prompts[1], /本次目标：回应价格并问用途/);
    assert.match(prompts[1], /价格咨询（价格咨询）：方便说一下你的使用场景和预算吗？/);
    assert.match(prompts[1], /已有画像/);
    assert.match(prompts[1], /只返回 JSON/);
  });
});

test('模型参数校验：无互动记录、未接通模型、参数不对都报中文原因', async () => {
  await fixture(null, async () => {
    const empty = createCustomer({ name: '空白' }, NOW);
    await assert.rejects(() => analyzeCustomerWithAi({ customer: empty }), /还没有可分析的互动、备注或标签/);
    const customer = demoCustomer();
    await assert.rejects(() => analyzeCustomerWithAi({ customer }), /还没有接通可用的模型/);
    await assert.rejects(() => generateReplyWithAi({ customer }), /还没有接通可用的模型/);
    const bare = createCustomer({ name: '只有名字' }, NOW);
    await assert.rejects(() => generateReplyWithAi({ customer: bare }), /还没有互动记录、备注或画像/);
    await assert.rejects(() => analyzeCustomerWithAi({}), /客户画像参数不正确/);
    await assert.rejects(() => generateReplyWithAi({}), /回复建议参数不正确/);
  });
  await fixture({ ...kimiConfig(), ...qwenConfig() }, async () => {
    const customer = demoCustomer();
    await assert.rejects(() => analyzeCustomerWithAi({ customer, connectionId: 'deepseek' }), /还没接通/);
    let called = 0;
    const runText = async () => { called += 1; return '{"reply":"ok"}'; };
    const result = await generateReplyWithAi({ customer, connectionId: 'qwen' }, { store, runText: runText as never });
    assert.equal(called, 1);
    assert.equal(result.connection.id, 'qwen');
    assert.equal(result.connection.name, 'Qwen Code');
    assert.equal(result.connection.model, 'qwen4-max');
  });
});

test('客户运营 API 路由：GET /model 返回可用接入，POST 参数校验返回中文 400，未知接口 404', async () => {
  await fixture({ ...kimiConfig(), ...qwenConfig() }, async () => {
    const server = http.createServer((req, res) => {
      req.url = String(req.url ?? '/').replace(/^\/api\/crm/, '') || '/';
      void handleCrmApi(req, res);
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/crm`;
    try {
      const model = await fetch(`${base}/model`).then(response => response.json());
      assert.equal(model.ok, true);
      assert.equal(model.result.available, true);
      assert.equal(model.result.connectionId, 'kimi');
      assert.deepEqual(model.result.candidates.map((item: { connectionId: string }) => item.connectionId), ['kimi', 'qwen']);

      const bad = await fetch(`${base}/analyze`, { method: 'POST', body: JSON.stringify({ customer: { name: '空白' } }) });
      assert.equal(bad.status, 400);
      const badBody = await bad.json();
      assert.equal(badBody.ok, false);
      assert.match(badBody.error, /还没有可分析的互动/);

      const badReply = await fetch(`${base}/reply`, { method: 'POST', body: JSON.stringify({ customer: { name: '只有名字' } }) });
      assert.equal(badReply.status, 400);
      assert.match((await badReply.json()).error, /还没有互动记录、备注或画像/);

      const missing = await fetch(`${base}/nope`);
      assert.equal(missing.status, 404);
      assert.match((await missing.json()).error, /客户运营没有这个接口/);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});
