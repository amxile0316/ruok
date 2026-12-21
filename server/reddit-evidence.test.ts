// Added by the RUOK fork on 2026-12-22: Reddit 公开热帖/评论采集离线回归测试（假站点，不发真实请求）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchRedditEvidence, parseRedditTargets } from './metrics/collectors/reddit-evidence.ts';
import { insightFromEvidencePack, packFromReddit } from '../src/topics/topic-evidence.ts';
import type { HttpText } from './metrics/collectors/http.ts';

const CREATED = 1767225600;

function stubHttp(route: (url: string) => unknown) {
  const calls: string[] = [];
  const http: HttpText = async url => {
    calls.push(url);
    const hit = route(url);
    if (hit === undefined) return { status: 404, body: '{}' };
    if (hit && typeof hit === 'object' && 'status' in hit) return hit as { status: number; body: string };
    return { status: 200, body: typeof hit === 'string' ? hit : JSON.stringify(hit) };
  };
  return { http, calls };
}

const SUB_LISTING = {
  data: {
    children: [
      { kind: 't3', data: { id: 'p1', title: 'Best local models 2026', subreddit: 'LocalLLaMA', author: 'u/a', score: 1500, num_comments: 220, created_utc: CREATED, permalink: '/r/LocalLLaMA/comments/p1/best_local_models/' } },
      { kind: 't3', data: { id: 'p2', title: 'How to run 70B on one GPU?', subreddit: 'LocalLLaMA', author: 'u/b', score: 800, num_comments: 80, created_utc: CREATED, permalink: '/r/LocalLLaMA/comments/p2/how_to_run/' } },
    ],
  },
};

const POST_THREAD = [
  {
    data: {
      children: [
        { kind: 't3', data: { id: 'abc123', title: 'Need help with prompts', subreddit: 'LocalLLaMA', author: 'u/c', score: 99, num_comments: 3, created_utc: CREATED, permalink: '/r/LocalLLaMA/comments/abc123/need_help/' } },
      ],
    },
  },
  {
    data: {
      children: [
        { kind: 't1', data: { id: 'c1', body: '怎么让这些模型跑得更快？', score: 15, author: 'u/x', created_utc: CREATED } },
        { kind: 't1', data: { id: 'c2', body: 'Use quantization and batch inference.', score: 42, author: 'u/y', created_utc: CREATED } },
        { kind: 't1', data: { id: 'c3', body: '[deleted]', score: 1, author: 'u/z', created_utc: CREATED } },
      ],
    },
  },
];

function redditSite() {
  return stubHttp(url => {
    if (url.includes('/r/LocalLLaMA/top.json')) return SUB_LISTING;
    if (url.includes('/comments/abc123.json')) return POST_THREAD;
    if (url.includes('/r/Broken/top.json')) return { status: 403, body: '{}' };
    return undefined;
  });
}

test('Reddit 目标解析：社区名、r/ 前缀、帖子链接与 redd.it 都认，重复只留一次', () => {
  const targets = parseRedditTargets([
    'r/LocalLLaMA',
    'https://www.reddit.com/r/SomeSub/comments/abc123/need_help/',
    'https://redd.it/xyz789',
    'plain_sub',
    'samelower',
    'r/SameLower',
  ].join('\n'));
  assert.deepEqual(targets, [
    { kind: 'post', value: 'abc123' },
    { kind: 'post', value: 'xyz789' },
    { kind: 'subreddit', value: 'LocalLLaMA' },
    { kind: 'subreddit', value: 'plain_sub' },
    { kind: 'subreddit', value: 'samelower' },
  ]);
  assert.deepEqual(parseRedditTargets('   \n '), []);
});

test('Reddit 采集：社区取近一月热帖，帖子取公开一级评论，单目标失败只记警告', async () => {
  const site = redditSite();
  const result = await fetchRedditEvidence({
    targets: 'r/LocalLLaMA\nhttps://www.reddit.com/r/LocalLLaMA/comments/abc123/need_help/\nr/Broken',
    limit: 10,
    commentsLimit: 20,
    http: site.http,
  });
  assert.ok(site.calls.some(url => url.includes('/r/LocalLLaMA/top.json?t=month&limit=10')));
  assert.ok(site.calls.some(url => url.includes('/comments/abc123.json?sort=top&limit=20')));

  // 帖子按分数降序，合并社区热帖与单帖样本
  assert.deepEqual(result.posts.map(post => post.id), ['p1', 'p2', 'abc123']);
  assert.equal(result.posts[0].url, 'https://www.reddit.com/r/LocalLLaMA/comments/p1/best_local_models/');
  assert.equal(result.posts[0].score, 1500);
  assert.equal(result.posts[0].comments, 220);
  assert.match(result.posts[0].createdAt, /^2026-01-01T/);

  // 评论按分数降序，过滤 [deleted]
  assert.deepEqual(result.comments.map(comment => comment.id), ['c2', 'c1']);
  assert.equal(result.comments[0].postTitle, 'Need help with prompts');
  assert.equal(result.comments[0].postUrl, 'https://www.reddit.com/r/LocalLLaMA/comments/abc123/need_help/');
  assert.equal(result.comments[0].score, 42);

  // 被限流的社区只进警告，不影响其他目标
  assert.ok(result.warnings.some(item => item.includes('r/Broken') && item.includes('HTTP 403')));
});

test('Reddit 结果转证据包：社区作爆款样本、评论进证据与未解决问题', async () => {
  const site = redditSite();
  const result = await fetchRedditEvidence({
    targets: 'r/LocalLLaMA\nhttps://www.reddit.com/r/LocalLLaMA/comments/abc123/need_help/',
    http: site.http,
  });
  const pack = packFromReddit(result, {fileName: 'reddit 样本', now: 100, id: 'r1'});
  assert.equal(pack.source, 'reddit');
  assert.equal(pack.sourceLabel, 'Reddit 公开热帖/评论');
  assert.equal(pack.name, 'reddit 样本');
  assert.equal(pack.videos.length, 3);
  assert.equal(pack.videos[0].platform, 'reddit');
  assert.equal(pack.videos[0].channel, 'r/LocalLLaMA');
  assert.equal(pack.videos[0].views, null);
  assert.equal(pack.videos[0].likes, 1500);
  assert.equal(pack.comments.length, 2);

  const insight = insightFromEvidencePack(pack);
  assert.ok(insight);
  assert.deepEqual(insight.gaps?.map(gap => gap.question), ['怎么让这些模型跑得更快？']);
  assert.equal(insight.gaps?.[0].likes, 15);
});

test('Reddit 采集入口：没给目标、全部失败或返回非 JSON 都报中文错误', async () => {
  await assert.rejects(() => fetchRedditEvidence({targets: '   '}), /没有可采集的 Reddit 社区或帖子/);
  const failing = stubHttp(url => (url.includes('/r/Broken/top.json') ? { status: 403, body: '{}' } : undefined));
  await assert.rejects(() => fetchRedditEvidence({targets: 'r/Broken', http: failing.http}), /HTTP 403/);
  const html = stubHttp(() => ({ status: 200, body: '<html>blocked</html>' }));
  await assert.rejects(() => fetchRedditEvidence({targets: 'r/Html', http: html.http}), /返回的不是 JSON/);
});
