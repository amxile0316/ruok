import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http, {type IncomingMessage, type ServerResponse} from 'node:http';
import type {AddressInfo} from 'node:net';
import {handleAiToEarnApi} from './aitoearn-api.ts';
import {AiToEarnMcpClient, detectCapabilities, parseSimpleYaml, parseToolPayload} from './aitoearn-mcp.ts';
import type {AiToEarnDependencies, AiToEarnSecretStore} from './aitoearn-settings.ts';

const API_KEY = 'ai_test_key_12345';

function memoryStore(): AiToEarnSecretStore & {peek: () => string} {
  let value = '';
  return {
    read: async () => value,
    write: async key => { value = key; },
    remove: async () => { value = ''; },
    peek: () => value,
  };
}

function readBody(req: IncomingMessage) {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', chunk => chunks.push(Buffer.from(chunk)));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req: IncomingMessage) {
  const raw = await readBody(req);
  return JSON.parse(raw.toString('utf8') || '{}') as Record<string, unknown>;
}

function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, {'content-type': 'application/json', ...headers});
  res.end(JSON.stringify(body));
}

const sampleTools = [
  'listChannelPlatforms',
  'getChannelPlatform',
  'createChannelPublishFlow',
  'publishChannelTaskNow',
  'getChannelPublishRecordByFlowId',
  'listChannelWorks',
  'getChannelWorkAnalytics',
];

async function startFakeAiToEarn() {
  const calls = {
    mcp: [] as Array<{method: string; params: Record<string, unknown>}>,
    uploads: [] as Array<{bytes: number}>, 
    uploadSignBodies: [] as Array<Record<string, unknown>>,
  };
  let origin = '';
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    if (url.pathname === '/api/unified/mcp' && req.method === 'POST') {
      if (req.headers['x-api-key'] !== API_KEY) return json(res, 401, {message: 'unauthorized'});
      const body = await readJson(req);
      const method = typeof body.method === 'string' ? body.method : '';
      const params = (body.params && typeof body.params === 'object' ? body.params : {}) as Record<string, unknown>;
      calls.mcp.push({method, params});
      if (method === 'initialize') {
        return json(res, 200, {
          jsonrpc: '2.0',
          id: body.id,
          result: {protocolVersion: '2025-03-26', capabilities: {tools: {}}, serverInfo: {name: 'fake', version: '1'}},
        }, {'mcp-session-id': 'fake-session'});
      }
      if (req.headers['mcp-session-id'] !== 'fake-session') return json(res, 400, {message: 'missing session'});
      if (method === 'notifications/initialized') {
        res.writeHead(202).end();
        return;
      }
      if (method === 'tools/list') {
        return json(res, 200, {
          jsonrpc: '2.0',
          id: body.id,
          result: {tools: sampleTools.map(name => ({name, description: name, inputSchema: {type: 'object'}}))},
        });
      }
      if (method === 'tools/call') {
        const name = typeof params.name === 'string' ? params.name : '';
        const args = (params.arguments && typeof params.arguments === 'object' ? params.arguments : {}) as Record<string, unknown>;
        if (name === 'createChannelPublishFlow') {
          return json(res, 200, {
            jsonrpc: '2.0',
            id: body.id,
            result: {
              content: [{
                type: 'text',
                text: `resultRecords:\n  - id: rec-1\n    platform: xhs\n    accountId: acc-1\n    status: 0\nqueueRecords:\n  - id: rec-1\n    platform: xhs\n`,
              }],
            },
          });
        }
        if (name === 'publishChannelTaskNow') {
          return json(res, 200, {
            jsonrpc: '2.0',
            id: body.id,
            result: {content: [{type: 'text', text: `taskId: ${String(args.taskId)}\nstatus: 6\n`}]},
          });
        }
        if (name === 'getChannelPublishRecordByFlowId') {
          return json(res, 200, {
            jsonrpc: '2.0',
            id: body.id,
            result: {
              content: [{
                type: 'text',
                text: [
                  `flowId: ${String(args.flowId)}`,
                  'id: rec-1',
                  'platform: xhs',
                  'accountId: acc-1',
                  'status: 1',
                  'platformWorkId: work-1',
                  `workLink: https://www.xiaohongshu.com/explore/${String(args.flowId)}`,
                  'publishTime: 2026-12-20T08:00:00.000Z',
                ].join('\n'),
              }],
            },
          });
        }
        return json(res, 200, {jsonrpc: '2.0', id: body.id, result: {isError: true, content: [{type: 'text', text: `unknown tool ${name}`}]}});
      }
      return json(res, 200, {jsonrpc: '2.0', id: body.id, error: {message: `unsupported ${method}`}});
    }

    if (url.pathname === '/api/v2/channels/accounts' && req.method === 'GET') {
      if (req.headers['x-api-key'] !== API_KEY) return json(res, 401, {message: 'unauthorized'});
      return json(res, 200, {code: 0, data: {total: 1, list: [{id: 'acc-1', type: 'xhs', nickname: '测试小红书', uid: 'u-1'}]}});
    }
    if (url.pathname === '/api/assets/uploadSign' && req.method === 'POST') {
      if (req.headers['x-api-key'] !== API_KEY) return json(res, 401, {message: 'unauthorized'});
      const body = await readJson(req);
      calls.uploadSignBodies.push(body);
      return json(res, 200, {code: 0, data: {id: 'asset-1', url: `${origin}/oss/video.mp4`, uploadUrl: `${origin}/upload/asset-1`}});
    }
    if (url.pathname === '/upload/asset-1' && req.method === 'PUT') {
      const raw = await readBody(req);
      calls.uploads.push({bytes: raw.length});
      res.writeHead(200).end();
      return;
    }
    if (url.pathname === '/api/assets/asset-1/confirm' && req.method === 'POST') {
      if (req.headers['x-api-key'] !== API_KEY) return json(res, 401, {message: 'unauthorized'});
      return json(res, 200, {code: 0, data: {id: 'asset-1', url: `${origin}/oss/video.mp4`}});
    }
    json(res, 404, {message: 'not found'});
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    calls,
    close: () => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())),
  };
}

async function api(deps: AiToEarnDependencies, method: string, route: string, body?: unknown) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    req.url = url.pathname.replace(/^\/api\/aitoearn/, '') + url.search;
    await handleAiToEarnApi(req, res, deps);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const response = await fetch(`${origin}/api/aitoearn${route}`, {
      method,
      headers: {'content-type': 'application/json'},
      ...(body !== undefined ? {body: JSON.stringify(body)} : {}),
    });
    const payload = await response.json() as {ok: boolean; result?: Record<string, unknown>; error?: string};
    return {status: response.status, payload};
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

test('AiToEarn 设置、连接测试、账号与发布状态闭环（REST 账号/上传 + MCP 发布）', async t => {
  const fake = await startFakeAiToEarn();
  t.after(() => fake.close());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruok-aitoearn-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const store = memoryStore();
  const deps: AiToEarnDependencies = {
    settingsFile: path.join(dir, 'aitoearn-settings.json'),
    store,
    timeoutMs: 5_000,
  };

  const initial = await api(deps, 'GET', '/settings');
  assert.equal(initial.status, 200);
  assert.equal(initial.payload.result?.configured, false);
  assert.equal(initial.payload.result?.endpoint, 'http://127.0.0.1:8080/api/unified/mcp');

  const badEndpoint = await api(deps, 'PUT', '/settings', {preset: 'custom', endpoint: 'http://example.com/api/unified/mcp'});
  assert.equal(badEndpoint.status, 400);
  assert.match(badEndpoint.payload.error ?? '', /HTTPS/);

  const saved = await api(deps, 'PUT', '/settings', {preset: 'custom', endpoint: fake.origin, apiKey: API_KEY});
  assert.equal(saved.status, 200);
  assert.equal(saved.payload.result?.endpoint, `${fake.origin}/api/unified/mcp`);
  assert.equal(saved.payload.result?.configured, true);
  assert.equal(saved.payload.result?.hasApiKey, true);
  assert.equal(JSON.stringify(saved.payload).includes(API_KEY), false, '界面响应不能包含 API Key');
  const configFile = fs.readFileSync(deps.settingsFile!, 'utf8');
  assert.equal(configFile.includes(API_KEY), false, '配置文件不能明文保存 API Key');
  assert.equal(store.peek(), API_KEY);

  const tested = await api(deps, 'POST', '/test', {});
  assert.equal(tested.status, 200);
  assert.equal(tested.payload.result?.toolCount, sampleTools.length);
  const caps = tested.payload.result?.capabilities as Record<string, boolean>;
  assert.equal(caps.publish, true);
  assert.equal(caps.publishNow, true);
  assert.equal(caps.publishRecord, true);
  assert.equal(caps.accounts, false);
  assert.equal(JSON.stringify(tested.payload).includes(API_KEY), false);

  const accounts = await api(deps, 'GET', '/accounts');
  assert.equal(accounts.status, 200);
  assert.equal(accounts.payload.result?.source, 'rest');
  assert.deepEqual(
    (accounts.payload.result?.accounts as Array<Record<string, unknown>>).map(item => ({id: item.id, platform: item.platform, nickname: item.nickname})),
    [{id: 'acc-1', platform: 'xhs', nickname: '测试小红书'}],
  );

  const video = path.join(dir, 'demo.mp4');
  fs.writeFileSync(video, Buffer.from('fake-video-bytes'));
  const published = await api(deps, 'POST', '/publish', {
    draftId: 'draft-1',
    platform: 'xiaohongshu',
    accountId: 'acc-1',
    title: '测试标题',
    body: '测试正文',
    tags: ['测试', '#发布'],
    videoPath: video,
    immediate: true,
    option: {tid: 160},
  });
  assert.equal(published.status, 200);
  const flowId = String(published.payload.result?.flowId);
  assert.match(flowId, /^ruok-/);
  assert.equal((published.payload.result?.tasks as Array<{id: string}>)[0].id, 'rec-1');
  assert.equal(fake.calls.uploads[0]?.bytes, 16);
  assert.equal((fake.calls.uploadSignBodies[0] as {type?: string}).type, 'userMedia');
  const flowCall = fake.calls.mcp.find(call => call.method === 'tools/call' && call.params.name === 'createChannelPublishFlow');
  assert.ok(flowCall);
  const flowArgs = flowCall.params.arguments as {
    flowId: string;
    publishAt: string;
    content: {title: string; body: string; media: Array<{url: string}>};
    items: Array<{accountId: string; platform: string; option: {tid: number}}>;
    context: {taskId: string};
  };
  assert.equal(flowArgs.flowId, flowId);
  assert.equal(flowArgs.content.title, '测试标题');
  assert.equal(flowArgs.content.body, '测试正文\n\n#测试 #发布');
  assert.equal(flowArgs.content.media[0]?.url, `${fake.origin}/oss/video.mp4`);
  assert.equal(flowArgs.items[0]?.accountId, 'acc-1');
  assert.equal(flowArgs.items[0]?.platform, 'xhs');
  assert.equal(flowArgs.items[0]?.option.tid, 160);
  assert.equal(flowArgs.context.taskId, 'ruok:draft-1');
  const nowCall = fake.calls.mcp.find(call => call.method === 'tools/call' && call.params.name === 'publishChannelTaskNow');
  assert.equal((nowCall?.params.arguments as {taskId: string} | undefined)?.taskId, 'rec-1');

  const status = await api(deps, 'POST', '/publish/status', {flowId});
  assert.equal(status.status, 200);
  assert.equal(status.payload.result?.status, 1);
  assert.equal(status.payload.result?.statusLabel, '已发布');
  assert.equal(status.payload.result?.platformWorkId, 'work-1');
  assert.match(String(status.payload.result?.workLink), /xiaohongshu\.com/);

  const cleared = await api(deps, 'PUT', '/settings', {preset: 'custom', endpoint: fake.origin, clearApiKey: true});
  assert.equal(cleared.status, 200);
  assert.equal(cleared.payload.result?.configured, false);
  const noKey = await api(deps, 'POST', '/test', {});
  assert.equal(noKey.status, 400);
  assert.match(noKey.payload.error ?? '', /API Key/);
});

test('AiToEarn 发布参数校验与定时时间', async t => {
  const fake = await startFakeAiToEarn();
  t.after(() => fake.close());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruok-aitoearn-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const deps: AiToEarnDependencies = {
    settingsFile: path.join(dir, 'aitoearn-settings.json'),
    store: memoryStore(),
    timeoutMs: 5_000,
  };
  await api(deps, 'PUT', '/settings', {preset: 'custom', endpoint: fake.origin, apiKey: API_KEY});

  const missingAccount = await api(deps, 'POST', '/publish', {platform: 'xiaohongshu', title: '标题', body: '正文', immediate: true});
  assert.equal(missingAccount.status, 400);
  assert.match(missingAccount.payload.error ?? '', /账号/);

  const past = await api(deps, 'POST', '/publish', {
    platform: 'xiaohongshu', accountId: 'acc-1', title: '标题', body: '正文', immediate: false,
    publishAt: '2020-01-01T00:00:00.000Z',
  });
  assert.equal(past.status, 400);
  assert.match(past.payload.error ?? '', /晚于当前时间/);

  const future = new Date(Date.now() + 3_600_000).toISOString();
  const scheduled = await api(deps, 'POST', '/publish', {
    platform: 'bilibili', accountId: 'acc-1', title: '定时标题', body: '正文', immediate: false, publishAt: future,
  });
  assert.equal(scheduled.status, 200);
  assert.equal(scheduled.payload.result?.immediate, false);
  const flowCall = fake.calls.mcp.filter(call => call.method === 'tools/call' && call.params.name === 'createChannelPublishFlow').at(-1);
  const args = flowCall?.params.arguments as {publishAt: string; items: Array<{platform: string}>};
  assert.equal(args.publishAt, future);
  assert.equal(args.items[0]?.platform, 'bilibili');
});

test('MCP 客户端兼容 SSE、会话头与 snake_case 工具名', async () => {
  const requests: Array<{method: string; session: string | undefined; accept: string | undefined}> = [];
  const fetcher = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as {id?: number; method: string};
    const headers = new Headers(init?.headers);
    requests.push({method: body.method, session: headers.get('mcp-session-id') ?? undefined, accept: headers.get('accept') ?? undefined});
    if (body.method === 'initialize') {
      return new Response(
        `event: message\ndata: ${JSON.stringify({jsonrpc: '2.0', id: body.id, result: {protocolVersion: '2025-03-26'}})}\n\n`,
        {status: 200, headers: {'content-type': 'text/event-stream', 'mcp-session-id': 'sse-session'}},
      );
    }
    if (body.method === 'notifications/initialized') return new Response(null, {status: 202});
    if (body.method === 'tools/list') {
      return new Response(
        `data: ${JSON.stringify({jsonrpc: '2.0', id: body.id, result: {tools: [{name: 'list_channel_platforms'}, {name: 'create_channel_publish_flow'}, {name: 'publish_channel_task_now'}, {name: 'get_channel_publish_record_by_flow_id'}]}})}\n\n`,
        {status: 200, headers: {'content-type': 'text/event-stream'}},
      );
    }
    throw new Error('unexpected method');
  }) as typeof fetch;

  const client = new AiToEarnMcpClient('https://example.com/api/unified/mcp', 'ai_sse_key_12345', fetcher, 5_000);
  await client.initialize();
  const tools = await client.listTools();
  const caps = detectCapabilities(tools);
  assert.equal(caps.platforms, 'list_channel_platforms');
  assert.equal(caps.publish, 'create_channel_publish_flow');
  assert.equal(caps.publishNow, 'publish_channel_task_now');
  assert.equal(caps.publishRecord, 'get_channel_publish_record_by_flow_id');
  assert.deepEqual(requests.map(item => item.method), ['initialize', 'notifications/initialized', 'tools/list']);
  assert.equal(requests[2]?.session, 'sse-session');
  assert.equal(requests[0]?.accept, 'application/json, text/event-stream');
});

test('YAML 子集解析与发布结果归一化', () => {
  const parsed = parseToolPayload([
    'flowId: f-1',
    'tasks:',
    '  - id: r-1',
    '    platform: xhs',
    '    status: 0',
    '    workLink: https://example.com/a',
    '  - id: r-2',
    '    status: 1',
  ].join('\n')) as {flowId: string; tasks: Array<{id: string; status: number; workLink?: string}>};
  assert.equal(parsed.flowId, 'f-1');
  assert.equal(parsed.tasks.length, 2);
  assert.equal(parsed.tasks[0]?.status, 0);
  assert.equal(parsed.tasks[0]?.workLink, 'https://example.com/a');
  const localShape = parseToolPayload('resultRecords:\n  - id: rec-1\n    accountType: xhs\n    status: 0\nqueueRecords:\n  - id: rec-1\n    platform: xhs\n') as {resultRecords: Array<{id: string; accountType: string}>};
  assert.equal(localShape.resultRecords[0]?.accountType, 'xhs');
  assert.equal(parseSimpleYaml(''), null);
  assert.deepEqual(parseSimpleYaml('enabled: true\ncount: 3\nempty: null\nquoted: "a: b"'), {
    enabled: true, count: 3, empty: null, quoted: 'a: b',
  });
});
