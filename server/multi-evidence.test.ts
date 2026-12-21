// Added by the RUOK fork on 2026-12-22: 多平台链接直连采集证据离线回归测试（假站点/假浏览器，不发真实请求）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchMultiEvidence } from './metrics/collectors/multi-evidence.ts';
import { insightFromEvidencePack, packFromMultiPlatform } from '../src/topics/topic-evidence.ts';
import type { HttpText } from './metrics/collectors/http.ts';
import type { DouyinRunner } from './metrics/collectors/douyin.ts';
import type { XhsRunner } from './metrics/collectors/xhs.ts';

const CREATED = '2026-01-01T00:00:00.000Z';
const NAV = { data: { wbi_img: { img_url: 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png', sub_url: 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png' } } };

function stubHttp(route: (url: string) => unknown) {
  const calls: string[] = [];
  const http: HttpText = async url => {
    calls.push(url);
    const hit = route(url);
    if (hit === undefined) return { status: 404, body: '{}' };
    return { status: 200, body: typeof hit === 'string' ? hit : JSON.stringify(hit) };
  };
  return { http, calls };
}

test('B 站直连：作品链接与 UID 最近作品都进证据样本，带播放/点赞/评论', async () => {
  const site = stubHttp(url => {
    if (url.includes('/x/web-interface/nav')) return NAV;
    if (url.includes('/x/space/wbi/arc/search') && url.includes('mid=1001')) {
      return { code: 0, data: { list: { vlist: [{ bvid: 'BV1aaaaaaaaa' }] } } };
    }
    if (url.includes('/x/web-interface/view?bvid=BV1aaaaaaaaa')) {
      return {
        code: 0,
        data: { bvid: 'BV1aaaaaaaaa', title: '10 个剪辑技巧', pubdate: 1767225600, duration: 240, owner: { mid: 1001, name: '测试 UP 主' }, stat: { view: 20000, like: 2000, reply: 200 } },
      };
    }
    return undefined;
  });
  const result = await fetchMultiEvidence({ platform: 'bilibili', targets: 'BV1aaaaaaaaa', uid: '1001', limit: 10, http: site.http });
  assert.equal(result.platform, 'bilibili');
  // 同一 BV 只留一条（链接与 UID 列表去重）
  assert.equal(result.items.length, 1);
  assert.deepEqual(result.items[0], {
    id: 'BV1aaaaaaaaa',
    platform: 'bilibili',
    title: '10 个剪辑技巧',
    url: 'https://www.bilibili.com/video/BV1aaaaaaaaa',
    author: '测试 UP 主',
    views: 20000,
    likes: 2000,
    comments: 200,
    publishedAt: new Date(1767225600 * 1000).toISOString(),
  });

  const pack = packFromMultiPlatform(result, { fileName: 'b站样本', now: 50, id: 'm1' });
  assert.equal(pack.source, 'platform');
  assert.equal(pack.sourceLabel, '直连采集 · B 站');
  assert.equal(pack.videos[0].channel, '测试 UP 主');
  const insight = insightFromEvidencePack(pack);
  assert.ok(insight);
  assert.match(insight.source, /直连采集 · B 站/);
  assert.equal(insight.viral.length, 1);
});

test('X 直连：syndication 公开数据映射成样本，失败帖子只记警告', async () => {
  const site = stubHttp(url => {
    if (url.includes('tweet-result?id=1234567890')) {
      return { id_str: '1234567890', created_at: CREATED, text: 'How to edit faster with AI', favorite_count: 88, conversation_count: 12, user: { name: 'Test User', screen_name: 'testuser' } };
    }
    if (url.includes('tweet-result?id=2222222222')) return { __typename: 'TweetTombstone' };
    return undefined;
  });
  const result = await fetchMultiEvidence({ platform: 'x', targets: 'https://x.com/testuser/status/1234567890\nhttps://x.com/testuser/status/2222222222', http: site.http });
  assert.equal(result.platform, 'x');
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].id, '1234567890');
  assert.equal(result.items[0].url, 'https://x.com/i/status/1234567890');
  assert.equal(result.items[0].author, '@testuser');
  assert.equal(result.items[0].title, '@testuser：How to edit faster with AI');
  assert.equal(result.items[0].views, null);
  assert.equal(result.items[0].likes, 88);
  assert.equal(result.items[0].comments, 12);
  assert.equal(result.items[0].text, 'How to edit faster with AI');
  assert.ok(result.warnings.some(item => item.includes('2222222222') && item.includes('没有对 2222222222 返回公开数据')));
});

test('抖音与小红书直连：注入假浏览器采集器也能拿到样本并转成证据包', async () => {
  const douyin: DouyinRunner = async () => ({
    works: [{
      ref: { kind: 'id', id: '7300000000000000000' },
      stat: {
        awemeId: '7300000000000000000', title: 'AI 转场教程', publishedAt: CREATED, authorName: '抖音作者',
        authorSecUid: 'MS4wLjABAAAAfixture', authorFollowerTotal: 1200,
        likesTotal: 500, commentsTotal: 30, savesTotal: 80, sharesTotal: 10, viewsTotal: null,
      },
    }],
    followers: { total: 1200 },
  });
  const dy = await fetchMultiEvidence({ platform: 'douyin', targets: 'https://www.douyin.com/video/7300000000000000000', douyin });
  assert.equal(dy.items.length, 1);
  assert.equal(dy.items[0].url, 'https://www.douyin.com/video/7300000000000000000');
  assert.equal(dy.items[0].views, null);
  assert.equal(dy.items[0].likes, 500);
  assert.equal(dy.items[0].comments, 30);

  const xhs: XhsRunner = async ({ refs }) => ({
    notes: [{
      ref: refs[0],
      stat: {
        noteId: refs[0].noteId, title: 'AI 配音实测', publishedAt: CREATED, authorName: '小红书作者', authorId: 'u1',
        likesTotal: 900, commentsTotal: 60, savesTotal: 70, sharesTotal: 5, viewsTotal: null,
      },
    }],
  });
  const xhsUrl = 'https://www.xiaohongshu.com/explore/0123456789abcdef01234567?xsec_token=abc&xsec_source=pc_search';
  const xhsResult = await fetchMultiEvidence({ platform: 'xiaohongshu', targets: xhsUrl, xiaohongshu: xhs });
  assert.equal(xhsResult.platform, 'xiaohongshu');
  assert.equal(xhsResult.items.length, 1);
  assert.equal(xhsResult.items[0].url, xhsUrl);
  assert.equal(xhsResult.items[0].author, '小红书作者');
  assert.equal(xhsResult.items[0].views, null);
  assert.equal(xhsResult.items[0].likes, 900);

  const pack = packFromMultiPlatform(xhsResult, { now: 60, id: 'm2' });
  assert.equal(pack.sourceLabel, '直连采集 · 小红书');
  assert.match(pack.videos[0].title, /AI 配音实测/);
  assert.equal(pack.videos[0].comments, 60);
});

test('多平台直连入口：不支持的平台、没给目标、缺 xsec_token 都给中文提示', async () => {
  await assert.rejects(() => fetchMultiEvidence({ platform: 'tiktok', targets: 'https://www.tiktok.com/@a/video/1' }), /只支持 B 站、X、抖音与小红书/);
  await assert.rejects(() => fetchMultiEvidence({ platform: 'bilibili', targets: '   ', uid: '' }), /没有可采集的 B 站作品/);
  await assert.rejects(() => fetchMultiEvidence({ platform: 'x', targets: '   ' }), /没有可采集的 X 帖子/);
  await assert.rejects(() => fetchMultiEvidence({ platform: 'douyin', targets: '   ', uid: '' }), /没有可采集的抖音作品/);
  await assert.rejects(
    () => fetchMultiEvidence({ platform: 'xiaohongshu', targets: 'https://www.xiaohongshu.com/explore/0123456789abcdef01234567' }),
    /缺少 xsec_token/,
  );
});
