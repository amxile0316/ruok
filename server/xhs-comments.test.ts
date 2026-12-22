// Added by the RUOK fork on 2026-12-22: 小红书首屏评论采集离线回归测试（假浏览器，不发真实请求）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { xhsCommentsFromRaw, type XhsBatchInput, type XhsRunner } from './metrics/collectors/xhs.ts';
import { fetchXhsComments } from './metrics/collectors/xhs-comments.ts';
import { insightFromEvidencePack, packFromXhsComments } from '../src/topics/topic-evidence.ts';

const CREATED = 1767225600000;
const NOTE_URL = 'https://www.xiaohongshu.com/explore/0123456789abcdef01234567?xsec_token=abc&xsec_source=pc_search';

test('小红书首屏评论解析：兼容 list/数组、content/noteContent、数字与「1.2万」、秒/毫秒时间，过滤空内容并去重', () => {
  const rows = xhsCommentsFromRaw({
    list: [
      { id: 'c1', content: '怎么选调色？', likeCount: '1.2万', createTime: CREATED, userInfo: { nickname: '用户A', userId: 'u1' } },
      { id: 'c2', noteContent: { content: '用预设就行' }, likedCount: 8, createTime: 1767225600, userInfo: { nickname: '用户B' } },
      { id: 'c2', content: '用预设就行（重复）', likeCount: 8 },
      { id: 'c3', content: '   ', likeCount: 99 },
      { content: '没有 id 的评论', likeCount: '赞', userInfo: { nickname: '用户C' } },
    ],
  }, '0123456789abcdef01234567', 20);
  assert.deepEqual(rows.map(row => row.text), ['怎么选调色？', '用预设就行', '没有 id 的评论']);
  assert.equal(rows[0].likes, 12000);
  assert.equal(rows[0].author, '用户A');
  assert.equal(rows[0].createdAt, new Date(CREATED).toISOString());
  assert.equal(rows[1].likes, 8);
  assert.equal(rows[1].author, '用户B');
  assert.equal(rows[1].createdAt, new Date(CREATED).toISOString(), '秒级时间戳转毫秒');
  assert.equal(rows[2].likes, null, '「赞」认不出给 null，不猜');
  assert.match(rows[2].id, /^0123456789abcdef01234567-/);
  assert.deepEqual(xhsCommentsFromRaw(undefined, 'x'), []);
  assert.deepEqual(xhsCommentsFromRaw([], 'x'), []);
});

test('小红书首屏评论采集：笔记样本与评论一起返回，评论按点赞降序并带笔记标题/链接', async () => {
  let captured: XhsBatchInput | null = null;
  const runner: XhsRunner = async input => {
    captured = input;
    return {
      notes: [{
        ref: input.refs[0],
        stat: {
          noteId: '0123456789abcdef01234567', title: 'AI 调色实测', publishedAt: '2026-01-01T00:00:00.000Z',
          authorName: '小红书作者', authorId: 'u0', likesTotal: 900, commentsTotal: 60, savesTotal: 70, sharesTotal: 5, viewsTotal: null,
          comments: [
            { id: 'c1', noteId: '0123456789abcdef01234567', text: '怎么让 AI 配音更自然？', likes: 30, author: '提问用户', authorId: 'u1', createdAt: '2026-01-01T00:00:00.000Z' },
            { id: 'c2', noteId: '0123456789abcdef01234567', text: '用更好的模型', likes: 50, author: '热心用户', authorId: 'u2', createdAt: '2026-01-01T00:00:00.000Z' },
          ],
        },
      }],
    };
  };
  const result = await fetchXhsComments({ targets: NOTE_URL, limit: 15, xiaohongshu: runner });
  assert.equal(captured?.comments, true);
  assert.equal(captured?.commentsLimit, 15);
  assert.equal(result.videos.length, 1);
  assert.equal(result.videos[0].videoId, '0123456789abcdef01234567');
  assert.equal(result.videos[0].channelTitle, '小红书作者');
  assert.equal(result.videos[0].views, null);
  assert.deepEqual(result.comments.map(comment => comment.id), ['c2', 'c1']);
  assert.equal(result.comments[1].text, '怎么让 AI 配音更自然？');
  assert.equal(result.comments[1].videoTitle, 'AI 调色实测');
  assert.equal(result.comments[1].videoUrl, NOTE_URL);
  assert.equal(result.comments[1].likes, 30);
});

test('小红书首屏评论转证据包：评论进入证据与未解决问题识别', async () => {
  const runner: XhsRunner = async input => ({
    notes: [{
      ref: input.refs[0],
      stat: {
        noteId: input.refs[0].noteId, title: 'AI 调色实测', publishedAt: '2026-01-01T00:00:00.000Z',
        authorName: '小红书作者', authorId: 'u0', likesTotal: 900, commentsTotal: 60, savesTotal: 70, sharesTotal: 5, viewsTotal: null,
        comments: [
          { id: 'c1', noteId: input.refs[0].noteId, text: '怎么让 AI 配音更自然？', likes: 30, author: '提问用户', authorId: 'u1', createdAt: '2026-01-01T00:00:00.000Z' },
        ],
      },
    }],
  });
  const result = await fetchXhsComments({ targets: NOTE_URL, xiaohongshu: runner });
  const pack = packFromXhsComments(result, {fileName: 'xhs 评论', now: 80, id: 'xc1'});
  assert.equal(pack.source, 'xiaohongshu-comments');
  assert.equal(pack.sourceLabel, '小红书首屏评论');
  assert.equal(pack.name, 'xhs 评论');
  assert.equal(pack.videos[0].platform, 'xiaohongshu');
  const insight = insightFromEvidencePack(pack);
  assert.ok(insight);
  assert.match(insight.source, /^小红书首屏评论 · /);
  assert.deepEqual(insight.gaps?.map(gap => gap.question), ['怎么让 AI 配音更自然？']);
  assert.equal(insight.gaps?.[0].likes, 30);
});

test('小红书首屏评论入口：不支持或失败时给中文提示，首屏没评论仍保留笔记样本并警告', async () => {
  await assert.rejects(() => fetchXhsComments({ targets: '   ' }), /没有可采集的小红书笔记评论/);
  await assert.rejects(() => fetchXhsComments({ targets: 'https://www.xiaohongshu.com/explore/0123456789abcdef01234567' }), /没有可采集的小红书笔记评论/);

  const partial: XhsRunner = async input => ({
    notes: [
      { ref: input.refs[0], stat: { noteId: input.refs[0].noteId, title: '关闭评论的笔记', publishedAt: '', authorName: 'A', authorId: 'u1', likesTotal: 1, commentsTotal: 0, savesTotal: 0, sharesTotal: 0, viewsTotal: null, comments: [] } },
      { ref: { noteId: 'fedcba9876543210fedcba98', url: 'https://www.xiaohongshu.com/explore/fedcba9876543210fedcba98?xsec_token=x' }, error: '小红书笔记打不开：链接可能缺少 xsec_token、已过期或笔记已删除' },
    ],
  });
  const result = await fetchXhsComments({ targets: NOTE_URL, xiaohongshu: partial });
  assert.equal(result.videos.length, 1);
  assert.equal(result.comments.length, 0);
  assert.ok(result.warnings.some(item => item.includes('首屏没有公开评论')));
  assert.ok(result.warnings.some(item => item.includes('fedcba9876543210fedcba98') && item.includes('没采到')));

  const failing: XhsRunner = async () => ({ notes: [] });
  await assert.rejects(() => fetchXhsComments({ targets: NOTE_URL, xiaohongshu: failing }), /小红书评论没有取到数据/);
});
