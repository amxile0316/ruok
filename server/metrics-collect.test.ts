import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeMetricsDatabase } from './metrics/db.ts';
import { collectMetrics, recentCollectRuns } from './metrics/collect.ts';
import { writeFollower } from './metrics/followers.ts';
import {
  parseBilibiliMid,
  parseBilibiliRefs,
  signWbi,
} from './metrics/collectors/bilibili.ts';
import { parseXRefs } from './metrics/collectors/x.ts';
import {
  parseDouyinRefs,
  parseDouyinSecUid,
  type DouyinBatchInput,
  type DouyinRunner,
  type DouyinWorkStat,
} from './metrics/collectors/douyin.ts';
import {
  extractXhsNote,
  leftLoginPage,
  parseXhsCount,
  parseXhsRefs,
  type XhsRunner,
} from './metrics/collectors/xhs.ts';
import { parseYouTubeChannelRef, parseYouTubeVideoRefs } from './metrics/collectors/youtube.ts';
import { metricsDatabase } from './metrics/db.ts';
import type { HttpText } from './metrics/collectors/http.ts';
import { dechunk, parseHttpResponse, parseProxyValue } from './metrics/collectors/proxy.ts';
import { buildBoard } from './metrics-board.ts';

const ENV = ['RUOK_METRICS_DB', 'OPENTAKE_STANDARD_USER_DATA', 'LINKREADER_SYSTEM_SETTINGS_FILE', 'LINK_READER_PROJECTS_DIR'];

/** 每个用例一个临时库：采集写进去的数据互不影响。 */
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruok-metrics-collect-'));
  const before = ENV.map(name => process.env[name]);
  process.env.RUOK_METRICS_DB = path.join(dir, 'metrics.db');
  process.env.OPENTAKE_STANDARD_USER_DATA = dir;
  process.env.LINKREADER_SYSTEM_SETTINGS_FILE = path.join(dir, 'settings.json');
  process.env.LINK_READER_PROJECTS_DIR = path.join(dir, 'projects');
  return {
    done() {
      closeMetricsDatabase();
      ENV.forEach((name, index) => {
        const value = before[index];
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      });
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** 可注入的假站点：只按 URL 应答，测代码里绝不发真实请求。 */
function stubHttp(route: (url: string) => { status?: number; body: unknown } | undefined) {
  const calls: string[] = [];
  const http: HttpText = async url => {
    calls.push(url);
    const hit = route(url);
    if (!hit) return { status: 404, body: '{}' };
    return { status: hit.status ?? 200, body: typeof hit.body === 'string' ? hit.body : JSON.stringify(hit.body) };
  };
  return { http, calls };
}

const view = (bvid: string, stat: Record<string, number>) => ({
  code: 0,
  data: {
    bvid,
    title: `作品 ${bvid}`,
    pubdate: 1_765_000_000,
    owner: { mid: 546195, name: '测试账号' },
    stat: { danmaku: 3, coin: 4, like: 0, reply: 0, favorite: 0, share: 0, ...stat },
  },
});

const IMG_KEY = '7cd084941338484aae1ad9425b84077c';
const SUB_KEY = '4932caff0ff746eac0e4d53d5a9f9b0f';
const navBody = { code: -101, data: { wbi_img: { img_url: `https://i0.hdslb.com/bfs/wbi/${IMG_KEY}.png`, sub_url: `https://i0.hdslb.com/bfs/wbi/${SUB_KEY}.png` } } };

test('B 站作品号：BV、av、完整链接都认，重复只留一个', () => {
  const refs = parseBilibiliRefs(
    'https://www.bilibili.com/video/BV1GJ411x7h7?p=1 和 BV1GJ411x7h7\nhttps://b23.tv/av80433022，av170001',
  );
  assert.deepEqual(refs, ['BV1GJ411x7h7', 'av80433022', 'av170001']);
  assert.deepEqual(parseBilibiliRefs('随便一段没有作品号的文字'), []);
  // 小写 av 也认，避免用户手打不一致
  assert.deepEqual(parseBilibiliRefs('av170001 AV170001'), ['av170001']);
});

test('B 站 UID：空间链接与纯数字都认，别的东西给 null', () => {
  assert.equal(parseBilibiliMid('https://space.bilibili.com/546195/video'), '546195');
  assert.equal(parseBilibiliMid(' 546195 '), '546195');
  assert.equal(parseBilibiliMid('BV1GJ411x7h7'), null);
});

test('X 帖子 ID：status 链接、id 参数与裸数字都认', () => {
  assert.deepEqual(parseXRefs('https://x.com/jack/status/20 https://twitter.com/jack/statuses/21'), ['20', '21']);
  assert.deepEqual(parseXRefs('20\nhttps://x.com/jack/status/20'), ['20']);
  assert.deepEqual(parseXRefs('https://cdn.syndication.twimg.com/tweet-result?id=22'), ['22']);
  assert.deepEqual(parseXRefs('没有帖子 ID'), []);
});

test('wbi 签名：参数顺序不影响结果，时间戳变了签名就变', () => {
  const keys = { imgKey: IMG_KEY, subKey: SUB_KEY };
  const signed = signWbi({ mid: '546195', ps: '3' }, keys, 1_700_000_000_000);
  assert.match(signed, /^mid=546195&ps=3&wts=1700000000&w_rid=[0-9a-f]{32}$/);
  assert.equal(signWbi({ ps: '3', mid: '546195' }, keys, 1_700_000_000_000), signed);
  assert.notEqual(signWbi({ mid: '546195', ps: '3' }, keys, 1_700_000_001_000), signed);
});

test('系统代理：host:port 与 http=/https= 写法都认，读不出来给 null', () => {
  assert.deepEqual(parseProxyValue('127.0.0.1:17890'), { host: '127.0.0.1', port: 17890 });
  assert.deepEqual(parseProxyValue('http://127.0.0.1:7890/'), { host: '127.0.0.1', port: 7890 });
  assert.deepEqual(parseProxyValue('http=10.0.0.2:8888;https=10.0.0.3:8889'), { host: '10.0.0.3', port: 8889 });
  assert.equal(parseProxyValue(''), null);
  assert.equal(parseProxyValue('socks=127.0.0.1:1080'), null, 'SOCKS 不支持就用直连，不猜');
  assert.equal(parseProxyValue('127.0.0.1'), null);
});

test('代理隧道响应：普通响应与 chunked 都能解出状态码和正文', () => {
  const plain = Buffer.from('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"code":0}', 'latin1');
  assert.deepEqual(parseHttpResponse(plain), { status: 200, body: '{"code":0}' });

  const chunked = Buffer.concat([
    Buffer.from('HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n', 'latin1'),
    Buffer.from('5\r\n{"cod\r\n', 'latin1'),
    Buffer.from('5\r\ne":0}\r\n', 'latin1'),
    Buffer.from('0\r\n\r\n', 'latin1'),
  ]);
  assert.deepEqual(parseHttpResponse(chunked), { status: 200, body: '{"code":0}' });
  assert.equal(dechunk(Buffer.from('3\r\nabc\r\n0\r\n\r\n', 'latin1')).toString('utf8'), 'abc');

  // 头部都没收到的半截响应不能崩，状态码按 0 报
  assert.equal(parseHttpResponse(Buffer.from('oops', 'latin1')).status, 0);
});

test('B 站单作品：首次只记累计，第二天算当天增量，同一天重采幂等', async () => {
  const f = fixture();
  try {
    let views = 1000;
    const { http } = stubHttp(url =>
      url.includes('/x/web-interface/view') ? { body: view('BV1xx411c7mD', { view: views, like: 100, reply: 10, favorite: 5, share: 2 }) } : undefined,
    );

    const first = await collectMetrics({ platform: 'bilibili', targets: 'https://www.bilibili.com/video/BV1xx411c7mD', today: '2026-12-12', http });
    assert.equal(first.inserted, 1);
    assert.equal(first.works[0].views, null, '没有上一条快照时不能拿累计冒充当天');
    assert.equal(first.works[0].viewsTotal, 1000);
    assert.match(first.works[0].note, /首次采集只记累计/);

    views = 1250;
    const second = await collectMetrics({ platform: 'bilibili', targets: 'BV1xx411c7mD', today: '2026-12-13', http });
    assert.equal(second.works[0].views, 250);

    // 同一天再采一次：覆盖同一行，增量仍相对 12-12 的累计，不叠加
    views = 1300;
    const again = await collectMetrics({ platform: 'bilibili', targets: 'BV1xx411c7mD', today: '2026-12-13', http });
    assert.equal(again.updated, 1);
    assert.equal(again.works[0].views, 300);

    const board = buildBoard({ days: 2, today: '2026-12-13' });
    assert.equal(board.cards.views.value, 300, '卡片是当天增量相加，不是累计相加');
    assert.equal(board.trend[1].views, 300);
    assert.equal(board.topWorks[0].views, 1300, '排行用平台累计值');
    assert.equal(board.topWorks[0].title, '作品 BV1xx411c7mD');
    assert.ok(!JSON.stringify(board).includes('NaN'));
  } finally {
    f.done();
  }
});

test('漏采跨天后补采：差值标成区间增量并记 span_days，不冒充当天新增', async () => {
  const f = fixture();
  try {
    let views = 1000;
    const { http } = stubHttp(url =>
      url.includes('/x/web-interface/view') ? { body: view('BV1zz411c7mF', { view: views, like: 100, reply: 10, favorite: 5, share: 2 }) } : undefined,
    );
    await collectMetrics({ platform: 'bilibili', targets: 'BV1zz411c7mF', today: '2026-12-12', http });
    views = 1900;
    const later = await collectMetrics({ platform: 'bilibili', targets: 'BV1zz411c7mF', today: '2026-12-15', http });
    assert.equal(later.works[0].views, 900);
    assert.equal(later.works[0].spanDays, 3);
    assert.match(later.works[0].note, /3 天的区间增量/);
    const row = metricsDatabase()
      .prepare(`SELECT span_days FROM metric_snapshots WHERE platform='bilibili' AND platform_work_id='BV1zz411c7mF' AND day='2026-12-15'`)
      .get() as { span_days: number };
    assert.equal(row.span_days, 3);

    const board = buildBoard({ days: 5, today: '2026-12-15' });
    assert.deepEqual(board.health.intervalDays, [{ day: '2026-12-15', spanDays: 3 }]);
    assert.equal(board.trend.at(-1)?.views, 900);
    assert.ok(!JSON.stringify(board).includes('NaN'));
  } finally {
    f.done();
  }
});

test('B 站累计回退：不给负增量，也不补 0，只留一条警告', async () => {
  const f = fixture();
  try {
    let views = 1000;
    const { http } = stubHttp(url => (url.includes('/x/web-interface/view') ? { body: view('BV1yy411c7mE', { view: views }) } : undefined));
    await collectMetrics({ platform: 'bilibili', targets: 'BV1yy411c7mE', today: '2026-12-12', http });
    views = 980;
    const result = await collectMetrics({ platform: 'bilibili', targets: 'BV1yy411c7mE', today: '2026-12-13', http });
    assert.equal(result.works[0].views, null);
    assert.equal(result.works[0].viewsTotal, 980);
    assert.match(result.works[0].note, /累计播放回退/);
    assert.match(result.warnings.join('|'), /比上次（2026-12-12）小/);
  } finally {
    f.done();
  }
});

test('账号 UID：签名拉最近作品、粉丝按天算涨粉，运行记录落库', async () => {
  const f = fixture();
  try {
    const { http, calls } = stubHttp(url => {
      if (url.includes('/x/web-interface/nav')) return { body: navBody };
      if (url.includes('/x/space/wbi/arc/search')) return { body: { code: 0, data: { list: { vlist: [{ bvid: 'BV1aa411c7m1' }, { bvid: 'BV1bb411c7m2' }] } } } };
      if (url.includes('/x/web-interface/view')) {
        const bvid = /bvid=([^&]+)/.exec(url)?.[1] ?? 'unknown';
        return { body: view(bvid, { view: 500 }) };
      }
      if (url.includes('/x/relation/stat')) return { body: { code: 0, data: { follower: 1020 } } };
      return undefined;
    });
    writeFollower({ day: '2026-12-12', platform: 'bilibili', total: 1000, gain: null, loss: null, source: 'api' });

    const result = await collectMetrics({
      platform: 'bilibili',
      targets: '',
      uid: 'https://space.bilibili.com/546195/video',
      limit: 5,
      today: '2026-12-13',
      http,
    });
    assert.equal(result.works.length, 2);
    assert.deepEqual(result.works.map(work => work.platformWorkId), ['BV1aa411c7m1', 'BV1bb411c7m2']);
    assert.equal(result.followers?.total, 1020);
    assert.equal(result.followers?.gain, 20);
    assert.ok(calls.some(url => url.includes('w_rid=')), '账号作品列表要带 wbi 签名');

    const runs = recentCollectRuns();
    assert.equal(runs[0].status, 'ok');
    assert.equal(runs[0].platformName, 'B 站');
    assert.match(runs[0].startedAt, /^\d{4}-\d{2}-\d{2}T/);

    // 看板涨粉优先读账号粉丝表，而不是快照里的 extra.follows
    const board = buildBoard({ days: 2, today: '2026-12-13' });
    assert.equal(board.cards.follows.value, 20);
    assert.equal(board.trend[1].follows, 20);
  } finally {
    f.done();
  }
});

test('抖音作品号：完整链接、分享页、裸 ID 与短链都认，重复只留一个', () => {
  const refs = parseDouyinRefs(
    'https://www.douyin.com/video/7693171939753331987?previous_page=app_code_link\nhttps://www.iesdouyin.com/share/video/7309707853126716706/\n7693171939753331987\nhttps://v.douyin.com/1sqTQNfAytl/ 复制此链接',
  );
  assert.deepEqual(refs, [
    { kind: 'id', id: '7693171939753331987' },
    { kind: 'id', id: '7309707853126716706' },
    { kind: 'url', url: 'https://v.douyin.com/1sqTQNfAytl/' },
  ]);
  assert.deepEqual(parseDouyinRefs('没有作品号，只有 2026-12-17 和手机号 13800138000'), []);
  assert.equal(parseDouyinSecUid(`https://www.douyin.com/user/${SEC_UID}`), SEC_UID);
  assert.equal(parseDouyinSecUid(`MS4wLjABAAAA${'x'.repeat(24)}`), `MS4wLjABAAAA${'x'.repeat(24)}`);
  assert.equal(parseDouyinSecUid('https://www.douyin.com/video/7693171939753331987'), null);
});

const SEC_UID = 'MS4wLjABAAAAGJvr-YIysX8sVg_TGdhKdmNHa-nYtUJSxo6ZATvm-tKSoHAKo-Rm5Bq8q0K-FAUh';

const douyinStat = (id: string, likes: number): DouyinWorkStat => ({
  awemeId: id,
  title: `抖音作品 ${id}`,
  publishedAt: '2026-12-10T00:00:00.000Z',
  authorName: '测试作者',
  authorSecUid: 'MS4wLjABAAAAauthor',
  authorFollowerTotal: 29923,
  likesTotal: likes,
  commentsTotal: 1,
  savesTotal: 1,
  sharesTotal: 1,
  viewsTotal: null,
});

test('抖音单作品：取互动数、播放留空，主页粉丝按天算涨粉，坏的一条只记警告', async () => {
  const f = fixture();
  try {
    let likes = 224;
    const calls: DouyinBatchInput[] = [];
    const douyin: DouyinRunner = async input => {
      calls.push(input);
      return {
        works: input.refs.map(ref =>
          ref.kind === 'id' && ref.id === '7693171939753331987'
            ? { ref, stat: douyinStat(ref.id, likes) }
            : { ref, error: '抖音页面没有返回作品数据' },
        ),
        followers: input.secUid ? { total: 29923 } : null,
      };
    };
    writeFollower({ day: '2026-12-12', platform: 'douyin', total: 29000, gain: null, loss: null, source: 'api' });

    const first = await collectMetrics({
      platform: 'douyin',
      targets: 'https://www.douyin.com/video/7693171939753331987\nhttps://www.douyin.com/video/7309707853126716706',
      uid: `https://www.douyin.com/user/${SEC_UID}`,
      today: '2026-12-13',
      douyin,
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].secUid, SEC_UID);
    assert.equal(first.works.length, 1);
    assert.equal(first.works[0].platformWorkId, '7693171939753331987');
    assert.equal(first.works[0].views, null, '抖音公开页没有播放量，必须留空');
    assert.equal(first.works[0].viewsTotal, null);
    assert.match(first.works[0].note, /不公开播放量/);
    assert.match(first.warnings.join('|'), /7309707853126716706 没采到/);
    assert.equal(first.followers?.total, 29923);
    assert.equal(first.followers?.gain, 923);

    likes = 260;
    await collectMetrics({
      platform: 'douyin',
      targets: '7693171939753331987',
      today: '2026-12-14',
      douyin,
    });
    const row = metricsDatabase()
      .prepare(`SELECT likes, extra_json FROM metric_snapshots WHERE platform='douyin' AND platform_work_id=? AND day='2026-12-14'`)
      .get('7693171939753331987') as { likes: number; extra_json: string };
    assert.equal(row.likes, 36, '第二天点赞增量 = 260 - 224');
    const extra = JSON.parse(row.extra_json) as Record<string, unknown>;
    assert.equal(extra.authorName, '测试作者');
    assert.equal(extra.authorFollowerTotal, 29923);
    assert.equal(extra.likesTotal, 260);
    assert.equal(extra.viewsTotal, null);

    const board = buildBoard({ days: 2, today: '2026-12-14' });
    assert.equal(board.trend[1].interaction, 36);
    assert.equal(board.topWorks[0].views, null);
    assert.equal(board.topWorks[0].interaction, 263, '排行用平台累计互动：260+1+1+1');
    assert.equal(board.cards.engagementRate.value, null, '没有播放就不给互动率');
    assert.ok(!JSON.stringify(board).includes('NaN'));

    // 只填主页链接也能单独取粉丝总数
    const followersOnly = await collectMetrics({
      platform: 'douyin',
      targets: '',
      uid: SEC_UID,
      today: '2026-12-14',
      douyin,
    });
    assert.equal(followersOnly.works.length, 0);
    assert.equal(followersOnly.followers?.total, 29923);
  } finally {
    f.done();
  }
});

test('抖音一条都没采到要报错，运行记录标成 error', async () => {
  const f = fixture();
  try {
    const douyin: DouyinRunner = async input => ({
      works: input.refs.map(ref => ({ ref, error: '抖音页面要求安全验证' })),
      followers: null,
    });
    await assert.rejects(
      () => collectMetrics({ platform: 'douyin', targets: '7693171939753331987', today: '2026-12-13', douyin }),
      /抖音一条都没采到/,
    );
    const runs = recentCollectRuns();
    assert.equal(runs[0].status, 'error');
    assert.equal(runs[0].platformName, '抖音');
    assert.match(runs[0].error ?? '', /抖音一条都没采到/);
  } finally {
    f.done();
  }
});

test('小红书笔记链接：必须带 xsec_token，裸链接与裸编号都给出原因', () => {
  const good = 'https://www.xiaohongshu.com/explore/6aa4b5e80000000028037e0b?xsec_token=ABArs&xsec_source=pc_search';
  const parsed = parseXhsRefs(
    `${good}\n${good}\nhttps://www.xiaohongshu.com/explore/6cc4b5e80000000028037e0d\nhttps://www.rednote.com/explore/6bb4b5e80000000028037e0c?xsec_token=XYZ`,
  );
  assert.equal(parsed.refs.length, 2);
  assert.equal(parsed.refs[0].noteId, '6aa4b5e80000000028037e0b');
  assert.equal(parsed.refs[0].url, 'https://www.xiaohongshu.com/explore/6aa4b5e80000000028037e0b?xsec_token=ABArs&xsec_source=pc_search');
  assert.equal(parsed.refs[1].url, 'https://www.rednote.com/explore/6bb4b5e80000000028037e0c?xsec_token=XYZ');
  assert.ok(parsed.problems.some(problem => problem.includes('6cc4b5e80000000028037e0d') && /缺少 xsec_token/.test(problem)));
  const bare = parseXhsRefs('https://www.xiaohongshu.com/explore/6aa4b5e80000000028037e0b');
  assert.equal(bare.refs.length, 0);
  assert.match(bare.problems[0], /缺少 xsec_token/);
  const random = parseXhsRefs('没有链接');
  assert.equal(random.refs.length, 0);
  assert.match(random.problems[0], /没从输入里认出/);
});

test('小红书互动数与页面状态提取：缺失留空、万为单位换算', () => {
  assert.equal(parseXhsCount('85'), 85);
  assert.equal(parseXhsCount('1.2万'), 12000);
  assert.equal(parseXhsCount('10万+'), 100000);
  assert.equal(parseXhsCount('赞'), null);
  assert.equal(parseXhsCount(undefined), null);
  const state = {
    note: {
      noteDetailMap: {
        '6aa4b5e80000000028037e0b': {
          note: {
            noteId: '6aa4b5e80000000028037e0b',
            title: '周末徒步',
            time: 1_765_000_000_000,
            user: { nickname: '测试作者', userId: 'u1' },
            interactInfo: { likedCount: '85', collectedCount: '1.2万', commentCount: '3', shareCount: '' },
          },
        },
      },
    },
  };
  const stat = extractXhsNote(state, '6aa4b5e80000000028037e0b');
  assert.equal(stat?.likesTotal, 85);
  assert.equal(stat?.savesTotal, 12000);
  assert.equal(stat?.commentsTotal, 3);
  assert.equal(stat?.sharesTotal, null);
  assert.equal(stat?.viewsTotal, null);
  assert.equal(stat?.authorName, '测试作者');
  assert.equal(stat?.publishedAt, new Date(1_765_000_000_000).toISOString());
  assert.equal(extractXhsNote({ note: { noteDetailMap: { undefined: {} } } }, 'x'), null);
});

test('小红书单篇：读已渲染笔记页取互动数，播放留空，缺 token 的链接只记警告', async () => {
  const f = fixture();
  try {
    let likes = 85;
    const calls: string[][] = [];
    const xiaohongshu: XhsRunner = async input => {
      calls.push(input.refs.map(ref => ref.noteId));
      return {
        notes: input.refs.map(ref => ({
          ref,
          stat: {
            noteId: ref.noteId,
            title: '周末徒步',
            publishedAt: '2026-12-10T00:00:00.000Z',
            authorName: '测试作者',
            authorId: 'u1',
            likesTotal: likes,
            commentsTotal: 3,
            savesTotal: 10,
            sharesTotal: 1,
            viewsTotal: null,
          },
        })),
      };
    };
    const good = 'https://www.xiaohongshu.com/explore/6aa4b5e80000000028037e0b?xsec_token=ABArs&xsec_source=pc_search';
    const bare = 'https://www.xiaohongshu.com/explore/6cc4b5e80000000028037e0d';
    const first = await collectMetrics({ platform: 'xiaohongshu', targets: `${good}\n${bare}`, today: '2026-12-12', xiaohongshu });
    assert.deepEqual(calls[0], ['6aa4b5e80000000028037e0b']);
    assert.equal(first.works.length, 1);
    assert.equal(first.works[0].platformWorkId, '6aa4b5e80000000028037e0b');
    assert.equal(first.works[0].views, null, '小红书公开页没有播放量，必须留空');
    assert.match(first.works[0].note, /不公开播放量/);
    assert.ok(first.warnings.some(warning => /缺少 xsec_token/.test(warning)));

    likes = 100;
    await collectMetrics({ platform: 'xiaohongshu', targets: good, today: '2026-12-13', xiaohongshu });
    const row = metricsDatabase()
      .prepare(`SELECT likes, extra_json FROM metric_snapshots WHERE platform='xiaohongshu' AND platform_work_id=? AND day='2026-12-13'`)
      .get('6aa4b5e80000000028037e0b') as { likes: number; extra_json: string };
    assert.equal(row.likes, 15, '第二天点赞增量 = 100 - 85');
    const extra = JSON.parse(row.extra_json) as Record<string, unknown>;
    assert.equal(extra.authorName, '测试作者');
    assert.equal(extra.likesTotal, 100);
    assert.equal(extra.viewsTotal, null);

    const board = buildBoard({ days: 2, today: '2026-12-13' });
    assert.equal(board.trend[1].interaction, 15);
    assert.equal(board.cards.engagementRate.value, null, '没有播放就不给互动率');
    assert.ok(!JSON.stringify(board).includes('NaN'));
  } finally {
    f.done();
  }
});

test('小红书登录判定：登录页本身有 web_session，必须离开 /login 才算登录成功', () => {
  assert.equal(leftLoginPage('https://www.xiaohongshu.com/login?redirectPath=http%3A%2F%2Fwww.xiaohongshu.com%2Fexplore'), false);
  assert.equal(leftLoginPage('https://www.xiaohongshu.com/explore'), true);
  assert.equal(leftLoginPage('https://www.xiaohongshu.com/'), true);
  assert.equal(leftLoginPage('https://www.rednote.com/explore'), false);
  assert.equal(leftLoginPage('about:blank'), false);
});

test('小红书没有链接或一条都没采到都要报错并留痕', async () => {
  const f = fixture();
  try {
    await assert.rejects(
      () => collectMetrics({ platform: 'xiaohongshu', targets: '没有链接', today: '2026-12-13', xiaohongshu: async () => ({ notes: [] }) }),
      /没有可采集的小红书笔记/,
    );
    const xiaohongshu: XhsRunner = async input => ({
      notes: input.refs.map(ref => ({ ref, error: '小红书登录态失效或还没登录' })),
    });
    await assert.rejects(
      () =>
        collectMetrics({
          platform: 'xiaohongshu',
          targets: 'https://www.xiaohongshu.com/explore/6aa4b5e80000000028037e0b?xsec_token=ABArs',
          today: '2026-12-13',
          xiaohongshu,
        }),
      /小红书一条都没采到/,
    );
    const runs = recentCollectRuns();
    assert.equal(runs[0].status, 'error');
    assert.equal(runs[0].platformName, '小红书');
    assert.match(runs[0].error ?? '', /小红书一条都没采到/);
  } finally {
    f.done();
  }
});

test('X 单帖：只记赞与回复，播放留空并说明原因', async () => {
  const f = fixture();
  try {
    let likes = 300;
    let replies = 12;
    const { http } = stubHttp(url =>
      url.includes('syndication')
        ? {
            body: {
              __typename: 'Tweet',
              id_str: '20',
              created_at: '2006-03-21T20:50:14.000Z',
              text: 'just setting up my twttr',
              favorite_count: likes,
              conversation_count: replies,
              user: { name: 'jack', screen_name: 'jack' },
            },
          }
        : undefined,
    );
    const first = await collectMetrics({ platform: 'x', targets: 'https://x.com/jack/status/20', today: '2026-12-12', http });
    assert.equal(first.works[0].platformWorkId, '20');
    assert.equal(first.works[0].views, null);
    assert.equal(first.works[0].viewsTotal, null);
    assert.match(first.works[0].note, /不公开播放量/);

    likes = 310;
    replies = 14;
    const second = await collectMetrics({ platform: 'x', targets: 'https://x.com/jack/status/20', today: '2026-12-13', http });
    assert.equal(second.works[0].views, null);

    const board = buildBoard({ days: 2, today: '2026-12-13' });
    assert.equal(board.trend[1].interaction, 12, '第二天互动增量 = 赞 +10 与回复 +2');
    assert.equal(board.cards.engagementRate.value, null, '没有播放就不给互动率');
    assert.equal(board.topWorks[0].views, null);
    assert.equal(board.topWorks[0].interaction, 324, '排行用平台累计互动');
    assert.ok(!JSON.stringify(board).includes('NaN'));
  } finally {
    f.done();
  }
});

test('YouTube 链接：视频 ID 与频道引用都认，普通单词不误判', () => {
  assert.deepEqual(
    parseYouTubeVideoRefs(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ https://youtu.be/dQw4w9WgXcQ\nhttps://www.youtube.com/shorts/abcdefghijk 和 dQw4w9WgXcQ',
    ),
    ['dQw4w9WgXcQ', 'abcdefghijk'],
  );
  assert.deepEqual(parseYouTubeVideoRefs('hello world 没有视频'), []);
  assert.deepEqual(parseYouTubeChannelRef('https://www.youtube.com/@SomeChannel/videos'), { kind: 'handle', value: 'SomeChannel' });
  assert.deepEqual(parseYouTubeChannelRef('@SomeChannel'), { kind: 'handle', value: 'SomeChannel' });
  assert.deepEqual(parseYouTubeChannelRef('https://www.youtube.com/channel/UC1234567890123456789012'), {
    kind: 'id',
    value: 'UC1234567890123456789012',
  });
  assert.deepEqual(parseYouTubeChannelRef('https://www.youtube.com/user/oldname'), { kind: 'username', value: 'oldname' });
  assert.equal(parseYouTubeChannelRef('随便什么'), null);
});

test('YouTube 采集：视频取播放/点赞/评论，频道顺带粉丝与最新作品，第二天算增量', async () => {
  const f = fixture();
  const savedKey = process.env.RUOK_YOUTUBE_API_KEY;
  const savedLegacy = process.env.YOUTUBE_API_KEY;
  delete process.env.RUOK_YOUTUBE_API_KEY;
  delete process.env.YOUTUBE_API_KEY;
  try {
    let views = 1000;
    let likes = 50;
    let comments = 5;
    const { http, calls } = stubHttp(url => {
      if (url.includes('/youtube/v3/channels')) {
        return {
          body: {
            items: [
              {
                id: 'UC1234567890123456789012',
                snippet: { title: '测试频道' },
                statistics: { subscriberCount: '12345', viewCount: '999999', videoCount: '88' },
                contentDetails: { relatedPlaylists: { uploads: 'UU1234567890123456789012' } },
              },
            ],
          },
        };
      }
      if (url.includes('/youtube/v3/playlistItems')) {
        return { body: { items: [{ contentDetails: { videoId: 'dQw4w9WgXcQ' } }] } };
      }
      if (url.includes('/youtube/v3/videos')) {
        return {
          body: {
            items: [
              {
                id: 'dQw4w9WgXcQ',
                snippet: { title: '测试视频', publishedAt: '2026-12-01T00:00:00Z', channelId: 'UC1234567890123456789012', channelTitle: '测试频道' },
                statistics: { viewCount: String(views), likeCount: String(likes), commentCount: String(comments) },
              },
            ],
          },
        };
      }
      return undefined;
    });
    const first = await collectMetrics({
      platform: 'youtube',
      targets: 'https://youtu.be/dQw4w9WgXcQ',
      uid: 'https://www.youtube.com/@TestChannel',
      today: '2026-12-16',
      http,
      apiKey: 'TEST_KEY',
    });
    assert.equal(first.works[0].platformWorkId, 'dQw4w9WgXcQ');
    assert.equal(first.works[0].viewsTotal, 1000);
    assert.equal(first.works[0].views, null, '首次采集只记累计，不算增量');
    assert.equal(first.followers?.total, 12345);
    assert.ok(calls.every(url => url.includes('key=TEST_KEY')));

    views = 1120;
    likes = 60;
    comments = 7;
    const second = await collectMetrics({ platform: 'youtube', targets: 'dQw4w9WgXcQ', today: '2026-12-17', http, apiKey: 'TEST_KEY' });
    assert.equal(second.works[0].views, 120, '第二天播放增量 120');
    const board = buildBoard({ days: 2, today: '2026-12-17' });
    assert.equal(board.trend[1].views, 120);
    assert.equal(board.topWorks[0].views, 1120, '排行用累计播放');
    assert.equal(board.topWorks[0].platformName, 'YouTube');
  } finally {
    if (savedKey === undefined) delete process.env.RUOK_YOUTUBE_API_KEY;
    else process.env.RUOK_YOUTUBE_API_KEY = savedKey;
    if (savedLegacy === undefined) delete process.env.YOUTUBE_API_KEY;
    else process.env.YOUTUBE_API_KEY = savedLegacy;
    f.done();
  }
});

test('YouTube 没有 API Key 或 Key 无效：明确中文提示并记 error，错误里不泄露 Key', async () => {
  const f = fixture();
  const savedKey = process.env.RUOK_YOUTUBE_API_KEY;
  const savedLegacy = process.env.YOUTUBE_API_KEY;
  delete process.env.RUOK_YOUTUBE_API_KEY;
  delete process.env.YOUTUBE_API_KEY;
  try {
    await assert.rejects(
      () => collectMetrics({ platform: 'youtube', targets: 'dQw4w9WgXcQ', today: '2026-12-17' }),
      /还没有配置 YouTube API Key/,
    );
    const runs = recentCollectRuns();
    assert.equal(runs[0].status, 'error');
    assert.equal(runs[0].platformName, 'YouTube');

    const { http } = stubHttp(() => ({
      status: 400,
      body: { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', errors: [{ reason: 'keyInvalid' }] } },
    }));
    await assert.rejects(
      () => collectMetrics({ platform: 'youtube', targets: 'dQw4w9WgXcQ', today: '2026-12-17', http, apiKey: 'SECRET_KEY_123' }),
      error => /YouTube API Key 无效/.test(String(error)) && !String(error).includes('SECRET_KEY_123'),
    );
  } finally {
    if (savedKey === undefined) delete process.env.RUOK_YOUTUBE_API_KEY;
    else process.env.RUOK_YOUTUBE_API_KEY = savedKey;
    if (savedLegacy === undefined) delete process.env.YOUTUBE_API_KEY;
    else process.env.YOUTUBE_API_KEY = savedLegacy;
    f.done();
  }
});

test('采集失败要留痕：一条都没采到时报错，运行记录标成 error', async () => {
  const f = fixture();
  try {
    const { http } = stubHttp(() => ({ body: { code: -404, message: '啥都没有' } }));
    await assert.rejects(
      () => collectMetrics({ platform: 'bilibili', targets: 'BV1xx411c7mD', today: '2026-12-13', http }),
      /一条都没采到/,
    );
    const runs = recentCollectRuns();
    assert.equal(runs[0].status, 'error');
    assert.match(runs[0].error ?? '', /一条都没采到/);
    // 视频号这些还没有公开采集器，要明确说不支持，而不是静默成功
    await assert.rejects(() => collectMetrics({ platform: '视频号', targets: 'x' }), /还没有公开数据采集器/);
  } finally {
    f.done();
  }
});