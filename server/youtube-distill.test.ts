// Added by the RUOK fork on 2026-12-19: 对标频道蒸馏与爆款榜的离线回归测试（假站点，不发真实请求）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DISTILL_BUCKETS,
  bucketOf,
  distillVideos,
  distillYouTubeChannels,
  median,
  parseDistillChannelRefs,
  parseIsoDuration,
  titleKeywords,
  type DistillVideo,
} from './metrics/collectors/youtube-distill.ts';
import type { HttpText } from './metrics/collectors/http.ts';

const video = (over: Partial<DistillVideo> & { videoId: string }): DistillVideo => ({
  title: `视频 ${over.videoId}`,
  publishedAt: '2026-01-01T00:00:00Z',
  durationSec: 120,
  views: 100,
  likes: 10,
  comments: 1,
  url: `https://www.youtube.com/watch?v=${over.videoId}`,
  ...over,
});

test('ISO 8601 时长转秒：常见写法都认，非法给 null 不当 0', () => {
  assert.equal(parseIsoDuration('PT45S'), 45);
  assert.equal(parseIsoDuration('PT12M34S'), 754);
  assert.equal(parseIsoDuration('PT1H2M3S'), 3723);
  assert.equal(parseIsoDuration('P1DT2H'), 93600);
  assert.equal(parseIsoDuration(''), null);
  assert.equal(parseIsoDuration('PT'), null);
  assert.equal(parseIsoDuration('12:34'), null);
});

test('中位数：奇数取中间、偶数取平均，无数据给 null', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([100, 300, 500, 1000]), 400);
  assert.equal(median([]), null);
  assert.equal(median([2.6, 1.4]), 2);
});

test('时长分档：边界值归到正确档位，未知时长不进任何档', () => {
  assert.equal(bucketOf(30)?.id, 'short');
  assert.equal(bucketOf(60)?.id, 'short');
  assert.equal(bucketOf(61)?.id, 'medium');
  assert.equal(bucketOf(300)?.id, 'medium');
  assert.equal(bucketOf(301)?.id, 'long');
  assert.equal(bucketOf(600)?.id, 'long');
  assert.equal(bucketOf(601)?.id, 'feature');
  assert.equal(bucketOf(null), null);
  assert.equal(bucketOf(-1), null);
  assert.equal(DISTILL_BUCKETS.length, 4);
});

test('频道引用解析：链接、@handle、UC 频道 ID 都认，重复只留一次', () => {
  const refs = parseDistillChannelRefs(
    [
      'https://www.youtube.com/@TheoreticallyMedia',
      'https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa',
      '@theoreticallymedia',
      'UCaaaaaaaaaaaaaaaaaaaaaa',
      'https://www.youtube.com/user/oldname',
      '随便写的一段无关文字',
    ].join('\n'),
  );
  assert.deepEqual(refs, [
    { kind: 'id', value: 'UCaaaaaaaaaaaaaaaaaaaaaa' },
    { kind: 'handle', value: 'TheoreticallyMedia' },
    { kind: 'username', value: 'oldname' },
  ]);
  assert.deepEqual(parseDistillChannelRefs('   \n  '), []);
});

test('标题高频词：英文去停用词、中文抽二字片段，只留出现 2 次以上的', () => {
  const words = titleKeywords([
    'Best AI tools 2026',
    'How to make AI video 教程',
    'AI video full tutorial 2026',
  ]);
  assert.deepEqual(words[0], { word: 'ai', count: 3 });
  assert.ok(words.some(item => item.word === 'video' && item.count === 2));
  assert.ok(words.some(item => item.word === '2026' && item.count === 2));
  assert.ok(!words.some(item => item.word === 'how' || item.word === 'the'));
  assert.ok(!words.some(item => item.word === '教程'), '只出现 1 次的词不收');
});

test('蒸馏纯计算：分档中位数、标题句式占比、最高播放与标题高频词', () => {
  const stats = distillVideos([
    video({ videoId: 'v1', title: 'Best AI tools 2026', durationSec: 30, views: 1000, likes: 10, comments: 1 }),
    video({ videoId: 'v2', title: 'How to make AI video 教程', durationSec: 120, views: 500, likes: 5, comments: 0 }),
    video({ videoId: 'v3', title: 'AI video full tutorial 2026', durationSec: 900, views: 300, likes: 3, comments: 0 }),
    video({ videoId: 'v4', title: '没有时长的视频', durationSec: null, views: null, likes: null, comments: null }),
  ]);
  assert.equal(stats.medianViews, 500, '中位数是 500，不是平均数 450（views 为 null 的不参与）');
  assert.equal(stats.maxViews, 1000);
  const short = stats.buckets.find(bucket => bucket.id === 'short');
  assert.deepEqual(short, { id: 'short', label: '1 分钟以内', count: 1, medianViews: 1000, maxViews: 1000 });
  assert.deepEqual(stats.buckets.find(bucket => bucket.id === 'long'), { id: 'long', label: '5–10 分钟', count: 0, medianViews: null, maxViews: null });
  assert.equal(stats.buckets.find(bucket => bucket.id === 'medium')?.medianViews, 500);
  assert.equal(stats.buckets.find(bucket => bucket.id === 'feature')?.medianViews, 300);
  const pattern = (id: string) => stats.patterns.find(item => item.id === id);
  assert.equal(pattern('number')?.count, 2);
  assert.equal(pattern('year')?.count, 2);
  assert.equal(pattern('howto')?.count, 2);
  assert.equal(pattern('howto')?.share, 0.5);
  assert.equal(pattern('listicle')?.count, 1);
  assert.equal(pattern('review'), undefined, '没有命中的句式不返回');
  assert.equal(stats.keywords[0].word, 'ai');
});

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

const CHANNEL_ID = 'UCaaaaaaaaaaaaaaaaaaaaaa';
const UPLOADS_ID = 'UUaaaaaaaaaaaaaaaaaaaaaa';

function alphaSite() {
  return stubHttp(url => {
    if (url.includes('/channels?')) {
      if (url.includes('forHandle=%40alpha')) {
        return {
          items: [
            {
              id: CHANNEL_ID,
              snippet: { title: 'Alpha 频道' },
              statistics: { subscriberCount: '1000', viewCount: '50000', videoCount: '10' },
              contentDetails: { relatedPlaylists: { uploads: UPLOADS_ID } },
            },
          ],
        };
      }
      return { items: [] };
    }
    if (url.includes('/playlistItems?')) {
      return {
        items: [
          { contentDetails: { videoId: 'vid00000001' } },
          { contentDetails: { videoId: 'vid00000002' } },
          { contentDetails: { videoId: 'vid00000003' } },
        ],
      };
    }
    if (url.includes('/videos?')) {
      return {
        items: [
          {
            id: 'vid00000001',
            snippet: { title: 'Best AI tools 2026', publishedAt: '2026-02-01T00:00:00Z' },
            contentDetails: { duration: 'PT30S' },
            statistics: { viewCount: '1000', likeCount: '10', commentCount: '1' },
          },
          {
            id: 'vid00000002',
            snippet: { title: 'How to make AI video 教程', publishedAt: '2026-02-02T00:00:00Z' },
            contentDetails: { duration: 'PT2M' },
            statistics: { viewCount: '500', likeCount: '5', commentCount: '0' },
          },
          {
            id: 'vid00000003',
            snippet: { title: 'AI video full tutorial 2026', publishedAt: '2026-02-03T00:00:00Z' },
            contentDetails: { duration: 'PT15M' },
            statistics: { viewCount: '300', likeCount: '3', commentCount: '0' },
          },
        ],
      };
    }
    return undefined;
  });
}

test('多频道蒸馏：单频道失败只记警告，爆款榜跨频道按播放排序并算中位数倍数', async () => {
  const { http, calls } = alphaSite();
  const result = await distillYouTubeChannels({
    channels: 'https://www.youtube.com/@alpha\n@beta',
    limit: 10,
    apiKey: 'test-key',
    http,
  });
  assert.equal(result.channels.length, 1);
  assert.equal(result.channels[0].title, 'Alpha 频道');
  assert.equal(result.channels[0].subscribers, 1000);
  assert.equal(result.channels[0].videoCount, 10);
  assert.equal(result.channels[0].sampled, 3);
  assert.equal(result.channels[0].medianViews, 500);
  assert.equal(result.channels[0].topVideos[0].videoId, 'vid00000001');
  assert.ok(result.warnings.some(item => item.includes('@beta') && item.includes('没找到')));
  assert.deepEqual(
    result.viral.map(item => [item.videoId, item.views, item.viralMultiple, item.bucketLabel]),
    [
      ['vid00000001', 1000, 2, '1 分钟以内'],
      ['vid00000002', 500, 1, '1–5 分钟'],
      ['vid00000003', 300, 0.6, '10 分钟以上'],
    ],
  );
  // 每个请求都走假站点，Key 只放在请求参数里，不落到结果里
  assert.ok(calls.every(url => url.startsWith('https://www.googleapis.com/youtube/v3/')));
  assert.ok(!JSON.stringify(result).includes('test-key'));
});

test('蒸馏入口：没给频道、没给 Key 或全部频道失败都报中文错误', async () => {
  const { http } = alphaSite();
  const saved = process.env.RUOK_YOUTUBE_API_KEY;
  const savedAlt = process.env.YOUTUBE_API_KEY;
  delete process.env.RUOK_YOUTUBE_API_KEY;
  delete process.env.YOUTUBE_API_KEY;
  try {
    await assert.rejects(() => distillYouTubeChannels({ channels: '@alpha', http }), /还没有配置 YouTube API Key/);
    await assert.rejects(() => distillYouTubeChannels({ channels: '没有频道', apiKey: 'k', http }), /没有可蒸馏的 YouTube 频道/);
    await assert.rejects(() => distillYouTubeChannels({ channels: '@nobody', apiKey: 'k', http }), /蒸馏失败：YouTube 没找到这个频道/);
  } finally {
    if (saved === undefined) delete process.env.RUOK_YOUTUBE_API_KEY;
    else process.env.RUOK_YOUTUBE_API_KEY = saved;
    if (savedAlt === undefined) delete process.env.YOUTUBE_API_KEY;
    else process.env.YOUTUBE_API_KEY = savedAlt;
  }
});
