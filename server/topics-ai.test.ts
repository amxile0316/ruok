import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultConnection } from '../shared/agent-connections.ts';
import { generateTopicsWithAi, topicModelCandidates, topicModelStatus, topicsFromModelText } from './topics-ai.ts';
import { insightFromDistill, type TopicInsight } from '../src/topics/topic-generator.ts';
import type { YouTubeDistillResult } from '../src/analytics/metrics-client.ts';

const ENV = ['LINKREADER_CONNECTION_SETTINGS_FILE'];

function fixture(configs: Record<string, unknown> | null, work: (deps: { fetcher: typeof fetch }) => Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruok-topics-ai-'));
  const before = ENV.map(name => process.env[name]);
  const file = path.join(dir, 'agent-connections.json');
  process.env.LINKREADER_CONNECTION_SETTINGS_FILE = file;
  if (configs) fs.writeFileSync(file, JSON.stringify(configs));
  const deps = {
    store: { read: async () => 'fixture-key', write: async () => {}, remove: async () => {} },
    fetcher: (async () => Response.json({ error: { message: 'unexpected' } })) as unknown as typeof fetch,
  };
  return (async () => {
    try {
      await work({ fetcher: deps.fetcher });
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

const distill = (): YouTubeDistillResult => ({
  generatedAt: '2026-12-19T06:00:00.000Z',
  limit: 15,
  channels: [{
    channelId: 'UC1', title: 'Theoretically Media', subscribers: 205000, videoCount: 429, sampled: 15,
    medianViews: 60544, maxViews: 648536,
    buckets: [{ id: 'long', label: '10 分钟以上', count: 10, medianViews: 63147, maxViews: 123596 }],
    patterns: [], keywords: [{ word: 'ai', count: 13 }, { word: 'film', count: 6 }], topVideos: [], warnings: [],
  }],
  viral: [{
    videoId: 'v1', title: 'The Most Insane AI Film', publishedAt: '2026-11-02', durationSec: 315,
    views: 648536, likes: 5963, comments: 661, url: 'https://www.youtube.com/watch?v=v1',
    channelId: 'UC1', channelTitle: 'Theoretically Media', bucketLabel: '10 分钟以上', viralMultiple: 10.71,
  }],
  warnings: [],
});

const insight = (): TopicInsight => {
  const value = insightFromDistill(distill());
  assert.ok(value);
  return value;
};

test('模型连接状态：优先选已接通且选了模型的文字接入，未配置给出中文原因', async () => {
  await fixture(null, async () => {
    const none = topicModelStatus();
    assert.equal(none.available, false);
    assert.match(String(none.reason), /还没有接通可用的模型/);
  });
  // 已接通但模型仍是 default：不能生成，提示去选模型
  await fixture({ codex: { ...defaultConnection('codex'), mode: 'api', enabled: true, connected: true, hasKey: true } }, async () => {
    const missing = topicModelStatus();
    assert.equal(missing.available, false);
    assert.match(String(missing.reason), /选择模型/);
  });
  await fixture(kimiConfig(), async () => {
    const ready = topicModelStatus();
    assert.equal(ready.available, true);
    assert.equal(ready.connectionId, 'kimi');
    assert.equal(ready.name, 'Kimi');
    assert.equal(ready.model, 'kimi-k2');
    assert.deepEqual(topicModelCandidates().map(item => item.connectionId), ['kimi']);
  });
});

test('模型来源可切换：多家接入时按选择调用千问 API，保存候选清单，指定未接通接入报中文原因', async () => {
  await fixture({ ...kimiConfig(), ...qwenConfig() }, async () => {
    const candidates = topicModelCandidates();
    assert.deepEqual(candidates.map(item => item.connectionId), ['kimi', 'qwen']);
    assert.equal(candidates[1].name, 'Qwen Code');
    assert.equal(candidates[1].model, 'qwen4-max', 'API 模式 default 回落到 Qwen 默认清单模型');
    assert.equal(topicModelStatus('qwen').connectionId, 'qwen');
    assert.equal(topicModelStatus().connectionId, 'kimi', '没指定时仍按固定顺序取第一条');
    assert.match(String(topicModelStatus('deepseek').reason), /还没接通/);
    assert.match(String(topicModelStatus('nope').reason), /不存在/);

    let received: { url: string; body: any } | null = null;
    const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
      received = { url: String(input), body: JSON.parse(String(init?.body)) };
      return Response.json({ choices: [{ message: { content: JSON.stringify([{ title: '千问生成的选题', hook: '开场', outline: ['一', '二'], evidence: '' }]) } }] });
    }) as typeof fetch;
    const result = await generateTopicsWithAi(
      { keyword: 'AI 视频', platform: 'douyin', angle: 'checklist', connectionId: 'qwen' },
      { store: { read: async () => 'fixture-key', write: async () => {}, remove: async () => {} }, fetcher },
    );
    assert.ok(received);
    assert.match(received!.url, /^https:\/\/token-plan\.maas\.qianwenaiapi\.com\/compatible-mode\/v1\/chat\/completions$/);
    assert.equal(received!.body.model, 'qwen4-max');
    assert.equal(result.connection.id, 'qwen');
    assert.equal(result.connection.name, 'Qwen Code');
    assert.equal(result.connection.model, 'qwen4-max');
    assert.equal(result.topics[0].title, '千问生成的选题');
  });
});

test('模型生成选题：把蒸馏摘要发给模型，返回 10 条带依据与原标题/链接的选题', async () => {
  await fixture(kimiConfig(), async () => {
    let received: { url: string; body: any } | null = null;
    const topicsJson = {
      topics: Array.from({ length: 10 }, (_, index) => ({
        title: `AI 视频选题 ${index + 1}`,
        hook: `开场钩子 ${index + 1}`,
        outline: ['第一步', '第二步', '第三步'],
        evidence: `参考对标爆款《The Most Insane AI Film》（${index + 1}）`,
      })),
    };
    const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
      received = { url: String(input), body: JSON.parse(String(init?.body)) };
      return Response.json({ choices: [{ message: { content: JSON.stringify(topicsJson) } }] });
    }) as typeof fetch;
    const result = await generateTopicsWithAi(
      { keyword: 'AI 视频', platform: 'xiaohongshu', angle: 'checklist', insight: insight(), seed: 7 },
      { store: { read: async () => 'fixture-key', write: async () => {}, remove: async () => {} }, fetcher },
    );
    assert.ok(received);
    assert.match(received!.url, /\/chat\/completions$/);
    assert.equal(received!.body.model, 'kimi-k2');
    const prompt = String(received!.body.messages[0].content);
    assert.match(prompt, /正好 10 条/);
    assert.match(prompt, /The Most Insane AI Film/);
    assert.match(prompt, /标题高频词：ai×13、film×6/);
    assert.match(prompt, /AI 视频/);
    // 五条钩子心法逐条进提示词，并要求给开头赛马
    assert.match(prompt, /五条心法/);
    assert.match(prompt, /零铺垫/);
    assert.match(prompt, /数字 \+ 痛点/);
    assert.match(prompt, /好奇缺口/);
    assert.match(prompt, /开头赛马/);
    assert.match(prompt, /hookVariants/);
    // 爆款拆解复刻与评论区互动也要写进提示词
    assert.match(prompt, /爆款四件套|复刻爆款先拆四件套/);
    assert.match(prompt, /题：|钩：|构：|情：/);
    assert.match(prompt, /跨界移植/);
    assert.match(prompt, /旧母题换壳/);
    assert.match(prompt, /三成独家干货/);
    assert.match(prompt, /对标标题句式库/);
    assert.match(prompt, /二选一提问/);
    assert.match(prompt, /讨论缺口|故意不写满/);

    assert.equal(result.topics.length, 10);
    assert.equal(result.connection.name, 'Kimi');
    assert.equal(result.connection.model, 'kimi-k2');
    assert.ok(result.topics.every(topic => topic.id.startsWith('ai-7-') && topic.platform === 'xiaohongshu' && topic.angle === 'checklist'));
    assert.equal(result.topics[0].duration, '45–60 秒');
    assert.ok(result.topics.every(topic => topic.evidenceUrl === 'https://www.youtube.com/watch?v=v1'));
  });
});

test('模型生成选题：评论证据与需求分组进入 prompt，返回内容形式 format（缺省用平台/角度兜底）', async () => {
  await fixture(kimiConfig(), async () => {
    let prompt = '';
    const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
      prompt = JSON.parse(String(init?.body)).messages[0].content;
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        topics: [
          { title: '评论驱动选题一', hook: '你是不是也卡在这里', outline: ['一', '二', '三'], evidence: '来自高赞评论「求提示词模板」', format: '口播 + 屏幕演示' },
          { title: '评论驱动选题二', hook: '马上讲清', outline: ['一', '二', '三'], evidence: '参考需求分组「不会写提示词」' },
        ],
      }) } }] });
    }) as typeof fetch;
    const insightWithComments: TopicInsight = {
      ...insight(),
      comments: [
        { text: '提示词到底怎么写才能稳定出片？', likes: 128, videoTitle: 'The Most Insane AI Film', videoUrl: 'https://www.youtube.com/watch?v=v1' },
        { text: 'AI 配音太假了，有没有自然一点的方案？', likes: 64 },
      ],
      voiceGroups: [
        { tag: '不会写提示词', quotes: ['提示词模板能分享吗？'], count: 3 },
        { tag: '配音不自然', quotes: ['配音听起来像机器人'], count: 2 },
      ],
    };
    const result = await generateTopicsWithAi(
      { keyword: 'AI 视频', platform: 'bilibili', angle: 'tutorial', insight: insightWithComments, seed: 9 },
      { store: { read: async () => 'fixture-key', write: async () => {}, remove: async () => {} }, fetcher },
    );
    assert.match(prompt, /高赞评论（按点赞从高到低）/);
    assert.match(prompt, /提示词到底怎么写才能稳定出片？/);
    assert.match(prompt, /128 赞/);
    assert.match(prompt, /评论需求分组/);
    assert.match(prompt, /不会写提示词（3 条）/);
    assert.match(prompt, /"format":"建议内容形式"/);
    assert.equal(result.topics.length, 2);
    assert.equal(result.topics[0].format, '口播 + 屏幕演示');
    // 模型没给 format 时按平台 + 角度补齐（B 站教程 = 全流程录屏教程）
    assert.equal(result.topics[1].format, '全流程录屏教程');
    assert.match(String(result.topics[0].evidence), /来自高赞评论/);
  });
});

test('评论区未解决问题进入 prompt：模型被要求优先回应提问并引用原话', async () => {
  await fixture(kimiConfig(), async () => {
    let prompt = '';
    const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
      prompt = JSON.parse(String(init?.body)).messages[0].content;
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        topics: [{ title: '回答评论区的问题', hook: '评论区都在问', outline: ['一', '二', '三'], evidence: '评论区未解决「提示词到底怎么写？」' }],
      }) } }] });
    }) as typeof fetch;
    const insightWithGaps: TopicInsight = {
      ...insight(),
      gaps: [
        { question: '提示词到底怎么写才能稳定出片？', likes: 128, videoTitle: 'The Most Insane AI Film', videoUrl: 'https://www.youtube.com/watch?v=v1' },
        { question: '配音怎么调自然？', likes: null },
      ],
    };
    const result = await generateTopicsWithAi(
      { keyword: 'AI 视频', platform: 'xiaohongshu', angle: 'checklist', insight: insightWithGaps, seed: 11 },
      { store: { read: async () => 'fixture-key', write: async () => {}, remove: async () => {} }, fetcher },
    );
    assert.match(prompt, /评论区未解决的问题（提问\/求助，优先用它们出选题）/);
    assert.match(prompt, /「提示词到底怎么写才能稳定出片？」（128 赞，来自《The Most Insane AI Film》）/);
    assert.match(prompt, /「配音怎么调自然？」（赞数未知）/);
    assert.match(prompt, /至少一半选题要直接回应上面的未解决问题/);
    assert.equal(result.topics.length, 1);
    assert.match(String(result.topics[0].evidence), /评论区未解决/);
  });
});

test('开头赛马：模型的备选开场去重、去掉与主钩子重复的，最多留 5 条', () => {
  const base = { keyword: 'AI 视频', platform: 'douyin' as const, angle: 'pitfall' as const, seed: 4 };
  const topics = topicsFromModelText(JSON.stringify({
    topics: [{
      title: '开头赛马选题',
      hook: '第一句先给结论',
      hookVariants: ['第一句先给结论', '备选一', '备选一', '   ', '备选二', '备选三', '备选四', '备选五'],
      outline: ['一'],
    }],
  }), base);
  assert.deepEqual(topics[0].hookVariants?.map(variant => variant.text), ['备选一', '备选二', '备选三', '备选四', '备选五']);
  assert.equal(topics[0].hookVariants?.[0].formula, undefined, '模型给的备选不带心法标签');

  // 换行分隔也能拆；没有 hookVariants 时不编造
  const lines = topicsFromModelText(JSON.stringify({ topics: [
    { title: '换行赛马', hook: '主钩子', hookVariants: '备选甲\n备选乙' },
    { title: '没有赛马', hook: '主钩子二' },
  ] }), base);
  assert.deepEqual(lines[0].hookVariants?.map(variant => variant.text), ['备选甲', '备选乙']);
  assert.equal(lines[1].hookVariants, undefined);
});

test('模型返回的 JSON 容错：代码围栏/数组根/缺依据时用本机依据补齐，坏内容报中文错误', () => {  const base = { keyword: 'AI 视频', platform: 'douyin' as const, angle: 'pitfall' as const, insight: insight(), seed: 3 };
  const fenced = '```json\n' + JSON.stringify({
    topics: [
      { title: '只有标题的选题', hook: '', outline: '第一步\n第二步', evidence: '' },
      { title: '只有标题的选题', hook: '重复标题应跳过', outline: [] },
      { title: '引用别的爆款', evidence: '参考《不存在的爆款》的节奏' },
    ],
  }) + '\n```';
  const topics = topicsFromModelText(fenced, base);
  assert.equal(topics.length, 2);
  assert.equal(topics[0].title, '只有标题的选题');
  assert.deepEqual(topics[0].outline, ['第一步', '第二步']);
  assert.equal(topics[0].format, '情景演示 + 避坑字幕');
  assert.match(String(topics[0].evidence), /参考对标爆款《The Most Insane AI Film》/);
  assert.equal(topics[0].evidenceUrl, 'https://www.youtube.com/watch?v=v1');
  assert.equal(topics[1].evidence, '参考《不存在的爆款》的节奏');

  // 数组根也能解析；没有蒸馏依据时不编造依据
  const arrayRoot = topicsFromModelText(JSON.stringify([{ title: '无依据选题', evidence: '' }]), { ...base, insight: null });
  assert.equal(arrayRoot.length, 1);
  assert.equal(arrayRoot[0].evidence, undefined);
  assert.equal(arrayRoot[0].evidenceUrl, undefined);

  // 指定爆款：缺依据时整批都引用它
  const focused = topicsFromModelText(JSON.stringify([{ title: '同款一' }, { title: '同款二' }]), { ...base, focusVideoId: 'v1' });
  assert.ok(focused.every(topic => /The Most Insane AI Film/.test(String(topic.evidence))));
  assert.ok(focused.every(topic => topic.evidenceUrl === 'https://www.youtube.com/watch?v=v1'));

  assert.throws(() => topicsFromModelText('完全不是 JSON', base), /不是有效的选题 JSON/);
  assert.throws(() => topicsFromModelText(JSON.stringify({ topics: 'broken' }), base), /字段格式不正确/);
  assert.throws(() => topicsFromModelText(JSON.stringify({ topics: [{ title: '  ' }] }), base), /没有返回可用的选题/);
});

test('互动设计：模型的讨论缺口与二选一优先，没给的按规则补齐', () => {
  const base = { keyword: '口播录制', platform: 'xiaohongshu' as const, angle: 'checklist' as const, insight: null, seed: 9 };
  const topics = topicsFromModelText(JSON.stringify({
    topics: [
      { title: '带互动设计的选题', hook: '先给结论', gap: '  同步口型那条我还没跑通  ', poll: '先写稿还是先录？回 A / B' },
      { title: '没给互动设计的选题', hook: '先给结论二' },
    ],
  }), base);
  assert.equal(topics[0].engagement?.gap, '同步口型那条我还没跑通');
  assert.equal(topics[0].engagement?.poll, '先写稿还是先录？回 A / B');
  assert.equal(topics[0].engagement?.options, undefined, '模型给了自己的 poll 就不再套模板选项');
  assert.match(String(topics[1].engagement?.poll), /口播录制/);
  assert.equal(topics[1].engagement?.options?.length, 2);
  assert.ok(String(topics[1].engagement?.gap).length > 10);
});

test('未接通模型时生成直接报中文原因，参数不对也报中文错误', async () => {
  await fixture(null, async () => {
    await assert.rejects(
      () => generateTopicsWithAi({ keyword: 'AI', platform: 'douyin', angle: 'checklist' }),
      /还没有接通可用的模型/,
    );
  });
  await fixture(kimiConfig(), async () => {
    await assert.rejects(
      () => generateTopicsWithAi({ keyword: 'AI', platform: 'kuaishou', angle: 'checklist' }),
      /选题参数不正确/,
    );
  });
});
