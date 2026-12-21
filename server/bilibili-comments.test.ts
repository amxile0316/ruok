// Added by the RUOK fork on 2026-12-22: B 站公开评论采集离线回归测试（假站点，不发真实请求）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchBilibiliComments } from './metrics/collectors/bilibili-comments.ts';
import { insightFromEvidencePack, packFromBilibiliComments } from '../src/topics/topic-evidence.ts';
import type { HttpText } from './metrics/collectors/http.ts';

const CREATED = 1767225600;
const NAV = { data: { wbi_img: { img_url: 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png', sub_url: 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png' } } };
const VIEW = {
  code: 0,
  data: {
    aid: 12345,
    bvid: 'BV1aaaaaaaaa',
    title: 'AI 配音实测',
    pubdate: CREATED,
    duration: 180,
    owner: { mid: 1001, name: '测试 UP 主' },
    stat: { view: 30000, like: 3000, reply: 3 },
  },
};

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

const reply = (rpid: number, like: number, message: string, uname: string) => ({
  rpid,
  like,
  ctime: CREATED,
  member: { uname },
  content: { message },
});

test('B 站评论采集：wbi 接口取一级评论，置顶与普通评论合并、按点赞排序并去重', async () => {
  const site = stubHttp(url => {
    if (url.includes('/x/web-interface/nav')) return NAV;
    if (url.includes('/x/web-interface/view')) return VIEW;
    if (url.includes('/x/v2/reply/wbi/main')) {
      return {
        code: 0,
        data: {
          top_replies: [reply(1, 5, '置顶评论', '置顶用户')],
          replies: [
            reply(2, 30, '怎么让 AI 配音更自然？', '提问用户'),
            reply(3, 50, '用更好的模型就行', '热心用户'),
            reply(3, 50, '用更好的模型就行', '热心用户'),
            reply(4, 1, '   ', '空内容'),
          ],
        },
      };
    }
    return undefined;
  });
  const result = await fetchBilibiliComments({ targets: 'https://www.bilibili.com/video/BV1aaaaaaaaa', limit: 20, http: site.http });
  assert.ok(site.calls.some(url => url.includes('/x/v2/reply/wbi/main') && url.includes('oid=12345')));
  assert.equal(result.videos.length, 1);
  assert.equal(result.videos[0].videoId, 'BV1aaaaaaaaa');
  assert.equal(result.videos[0].channelTitle, '测试 UP 主');
  assert.equal(result.videos[0].views, 30000);

  assert.deepEqual(result.comments.map(comment => comment.id), ['3', '2', '1']);
  assert.equal(result.comments[0].likes, 50);
  assert.equal(result.comments[1].text, '怎么让 AI 配音更自然？');
  assert.equal(result.comments[1].author, '提问用户');
  assert.equal(result.comments[1].videoUrl, 'https://www.bilibili.com/video/BV1aaaaaaaaa');
  assert.equal(result.comments[1].publishedAt, new Date(CREATED * 1000).toISOString());
});

test('B 站评论采集：wbi 拿不到时回退旧 /x/v2/reply 接口', async () => {
  const site = stubHttp(url => {
    if (url.includes('/x/web-interface/nav')) return NAV;
    if (url.includes('/x/web-interface/view')) return VIEW;
    if (url.includes('/x/v2/reply/wbi/main')) return { code: -352, message: '风控校验失败' };
    if (url.includes('/x/v2/reply?')) return { code: 0, data: { replies: [reply(9, 12, '旧接口评论', '旧用户')] } };
    return undefined;
  });
  const result = await fetchBilibiliComments({ targets: 'BV1aaaaaaaaa', http: site.http });
  assert.ok(site.calls.some(url => url.includes('/x/v2/reply?') && url.includes('oid=12345')));
  assert.equal(result.comments.length, 1);
  assert.equal(result.comments[0].text, '旧接口评论');
  assert.equal(result.comments[0].likes, 12);
});

test('B 站评论转证据包：评论进入证据与未解决问题识别', async () => {
  const site = stubHttp(url => {
    if (url.includes('/x/web-interface/nav')) return NAV;
    if (url.includes('/x/web-interface/view')) return VIEW;
    if (url.includes('/x/v2/reply/wbi/main')) {
      return { code: 0, data: { replies: [reply(2, 30, '怎么让 AI 配音更自然？', '提问用户'), reply(3, 50, '用更好的模型就行', '热心用户')] } };
    }
    return undefined;
  });
  const result = await fetchBilibiliComments({ targets: 'BV1aaaaaaaaa', http: site.http });
  const pack = packFromBilibiliComments(result, { fileName: 'b 站评论', now: 70, id: 'bc1' });
  assert.equal(pack.source, 'bilibili-comments');
  assert.equal(pack.sourceLabel, 'B 站公开评论');
  assert.equal(pack.name, 'b 站评论');
  assert.equal(pack.videos[0].platform, 'bilibili');
  assert.equal(pack.comments.length, 2);
  const insight = insightFromEvidencePack(pack);
  assert.ok(insight);
  assert.match(insight.source, /^B 站公开评论 · /);
  assert.deepEqual(insight.gaps?.map(gap => gap.question), ['怎么让 AI 配音更自然？']);
  assert.equal(insight.gaps?.[0].likes, 30);
});

test('B 站评论入口：没给作品直接报错；单作品评论失败仍保留视频与警告；全部失败抛中文错误', async () => {
  await assert.rejects(() => fetchBilibiliComments({ targets: '   ' }), /没有可采集的 B 站评论作品/);

  const commentDown = stubHttp(url => {
    if (url.includes('/x/web-interface/nav')) return NAV;
    if (url.includes('/x/web-interface/view')) return VIEW;
    if (url.includes('/x/v2/reply/wbi/main')) return { code: -1, message: '评论关了' };
    if (url.includes('/x/v2/reply?')) return { code: -1, message: '评论关了' };
    return undefined;
  });
  const partial = await fetchBilibiliComments({ targets: 'BV1aaaaaaaaa', http: commentDown.http });
  assert.equal(partial.videos.length, 1);
  assert.equal(partial.comments.length, 0);
  assert.ok(partial.warnings.some(item => item.includes('评论没采到') && item.includes('评论关了')));

  const viewDown = stubHttp(() => ({ status: 404, body: '{}' }));
  await assert.rejects(() => fetchBilibiliComments({ targets: 'BV1aaaaaaaaa', http: viewDown.http }), /评论没采到/);
});
