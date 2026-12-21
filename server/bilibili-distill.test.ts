// Added by the RUOK fork on 2026-12-22: B 站 UP 主对标蒸馏离线回归测试（假站点，不发真实请求）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { distillBilibiliChannels, parseBilibiliDistillRefs } from './metrics/collectors/bilibili-distill.ts';
import type { HttpText } from './metrics/collectors/http.ts';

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

const NAV = { data: { wbi_img: { img_url: 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png', sub_url: 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png' } } };

const view = (bvid: string, title: string, duration: number, viewCount: number) => ({
  code: 0,
  data: {
    bvid,
    title,
    pubdate: 1767225600,
    duration,
    owner: { mid: 1001, name: '测试 UP 主' },
    stat: { view: viewCount, like: Math.round(viewCount / 10), reply: Math.round(viewCount / 100) },
  },
});

function upSite() {
  return stubHttp(url => {
    if (url.includes('/x/web-interface/nav')) return NAV;
    if (url.includes('/x/relation/stat') && url.includes('vmid=1001')) return { code: 0, data: { follower: 5200 } };
    if (url.includes('/x/space/wbi/arc/search') && url.includes('mid=1001')) {
      return { code: 0, data: { list: { vlist: [{ bvid: 'BV1aaaaaaaaa' }, { bvid: 'BV1bbbbbbbbb' }] } } };
    }
    if (url.includes('/x/web-interface/view?bvid=BV1aaaaaaaaa')) return view('BV1aaaaaaaaa', '10 个剪辑技巧', 240, 20000);
    if (url.includes('/x/web-interface/view?bvid=BV1bbbbbbbbb')) return view('BV1bbbbbbbbb', '剪辑新手怎么剪短片', 90, 4000);
    if (url.includes('/x/space/wbi/arc/search') && url.includes('mid=1002')) return { code: -404, message: '啥都木有' };
    return undefined;
  });
}

test('B 站 UP 主引用解析：空间链接、UID 前缀与裸数字都认，重复只留一次', () => {
  const refs = parseBilibiliDistillRefs([
    'https://space.bilibili.com/123456/video',
    'UID:123456',
    '789012',
    'https://www.bilibili.com/video/BV1aaaaaaaaa',
    '随便一段文字',
  ].join('\n'));
  assert.deepEqual(refs, ['123456', '789012']);
  assert.deepEqual(parseBilibiliDistillRefs('   \n  '), []);
});

test('B 站 UP 主蒸馏：公开接口取作品与粉丝，复用分档/标题句式/爆款榜口径，单 UP 失败只记警告', async () => {
  const site = upSite();
  const result = await distillBilibiliChannels({ channels: 'https://space.bilibili.com/1001\n1002', limit: 10, http: site.http });
  assert.equal(result.platform, 'bilibili');
  assert.equal(result.limit, 10);
  assert.ok(site.calls.some(url => url.includes('/x/space/wbi/arc/search') && url.includes('ps=10')), '采样数传给空间作品列表');

  assert.equal(result.channels.length, 1);
  const channel = result.channels[0];
  assert.equal(channel.channelId, '1001');
  assert.equal(channel.title, '测试 UP 主');
  assert.equal(channel.subscribers, 5200);
  assert.equal(channel.sampled, 2);
  assert.equal(channel.medianViews, 12000, '偶数个作品取中间两数平均：(20000+4000)/2');
  assert.ok(channel.keywords.some(item => item.word === '剪辑' && item.count === 2));

  // 时长分档：240 秒与 90 秒都进 1–5 分钟档
  const medium = channel.buckets.find(bucket => bucket.id === 'medium');
  assert.equal(medium?.count, 2);
  assert.equal(medium?.maxViews, 20000);

  // 跨 UP 主爆款榜按播放降序，附相对中位数倍数
  assert.equal(result.viral.length, 2);
  assert.equal(result.viral[0].videoId, 'BV1aaaaaaaaa');
  assert.equal(result.viral[0].url, 'https://www.bilibili.com/video/BV1aaaaaaaaa');
  assert.equal(result.viral[0].bucketLabel, '1–5 分钟');
  assert.equal(result.viral[0].viralMultiple, 1.67);
  assert.equal(result.viral[0].channelTitle, '测试 UP 主');
  assert.equal(result.viral[1].videoId, 'BV1bbbbbbbbb');

  // 1002 失败不影响 1001，进警告
  assert.ok(result.warnings.some(item => item.includes('UID 1002') && item.includes('啥都木有')));
});

test('B 站 UP 主蒸馏：没有可解析引用或全部失败时抛中文错误', async () => {
  await assert.rejects(() => distillBilibiliChannels({ channels: '随便写点东西' }), /没有可蒸馏的 B 站 UP 主/);
  const failing = stubHttp(url => {
    if (url.includes('/x/web-interface/nav')) return NAV;
    if (url.includes('/x/space/wbi/arc/search')) return { code: -404, message: '啥都木有' };
    return undefined;
  });
  await assert.rejects(() => distillBilibiliChannels({ channels: '1002', http: failing.http }), /UID 1002 蒸馏失败/);
});
