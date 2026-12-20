import test from 'node:test'
import assert from 'node:assert/strict'
import {fetchYouTubeComments, parseCommentVideoInput} from './youtube-comments.ts'
import type {HttpText} from './http.ts'

const V1 = 'dQw4w9WgXcQ'
const V2 = '9bZkp7q19f0'

function fakeHttp(routes: Array<{match: RegExp; status?: number; body: unknown}>): {http: HttpText; urls: string[]} {
  const urls: string[] = []
  const http: HttpText = async (url) => {
    urls.push(url)
    const route = routes.find(item => item.match.test(url))
    if (!route) return {status: 404, body: JSON.stringify({error: {message: 'not found'}})}
    return {status: route.status ?? 200, body: typeof route.body === 'string' ? route.body : JSON.stringify(route.body)}
  }
  return {http, urls}
}

const videoListBody = {
  items: [
    {
      id: V1,
      snippet: {title: 'How I Made This AI Film', publishedAt: '2026-12-01T00:00:00Z', channelId: 'UC1', channelTitle: 'Creator One'},
      statistics: {viewCount: '120000', likeCount: '5000', commentCount: '800'},
    },
    {
      id: V2,
      snippet: {title: 'Second Video', publishedAt: '2026-12-02T00:00:00Z', channelId: 'UC2', channelTitle: 'Creator Two'},
      statistics: {viewCount: '80000', likeCount: '2000', commentCount: '300'},
    },
  ],
}

const thread = (id: string, text: string, likes: number) => ({
  id,
  snippet: {
    topLevelComment: {
      id,
      snippet: {textOriginal: text, likeCount: likes, authorDisplayName: 'viewer', publishedAt: '2026-12-03T00:00:00Z'},
    },
  },
})

test('评论视频输入：支持 watch/youtu.be/shorts/裸 ID，并去重', () => {
  const ids = parseCommentVideoInput(
    `https://www.youtube.com/watch?v=${V1}\nhttps://youtu.be/${V2}\nhttps://www.youtube.com/shorts/${V1}\n${V2}`,
  )
  assert.deepEqual(ids, [V1, V2])
  assert.deepEqual(parseCommentVideoInput(''), [])
})

test('没贴视频链接时直接报中文错误（不用等 Key）', async () => {
  await assert.rejects(() => fetchYouTubeComments({videos: '  '}), /没有可采集评论的 YouTube 视频/)
})

test('采集评论：合并视频信息、按点赞排序与截取、跨视频按文字去重', async () => {
  const {http, urls} = fakeHttp([
    {match: /\/videos\?part=snippet,statistics/, body: videoListBody},
    {
      match: new RegExp(`commentThreads.*videoId=${V1}`),
      body: {
        items: [
          thread('c1', '低赞评论', 2),
          thread('c2', '求详细教程！', 90),
          thread('c3', '用的什么模型？', 15),
          thread('c4', 'V1 评论 4', 7),
          thread('c5', 'V1 评论 5', 6),
          thread('c6', 'V1 评论 6', 5),
          thread('c7', 'V1 评论 7', 4),
        ],
      },
    },
    {
      match: new RegExp(`commentThreads.*videoId=${V2}`),
      body: {
        items: [
          thread('c8', '求详细教程！', 40),
          thread('c9', '第二支视频的评论', 3),
          thread('c10', 'V2 评论 2', 8),
          thread('c11', 'V2 评论 3', 12),
          thread('c12', 'V2 评论 4', 11),
          thread('c13', 'V2 评论 5', 10),
          thread('c14', 'V2 评论 6', 1),
        ],
      },
    },
  ])
  const result = await fetchYouTubeComments({videos: `${V1}\n${V2}`, limit: 5, http, key: 'test-key'})
  assert.equal(result.limit, 5)
  assert.equal(result.videos.length, 2)
  assert.equal(result.videos[0].title, 'How I Made This AI Film')
  assert.equal(result.videos[0].views, 120000)
  assert.equal(result.videos[1].channelTitle, 'Creator Two')
  // 每个视频先按点赞取前 5（低赞评论 2、V1 评论 7=4 被截掉）；跨视频重复的“求详细教程！”只留点赞更高的 90
  assert.equal(result.comments.length, 9)
  assert.equal(result.comments[0].text, '求详细教程！')
  assert.equal(result.comments[0].videoId, V1)
  assert.equal(result.comments[0].likes, 90)
  assert.ok(!result.comments.some(item => item.text === '低赞评论'))
  assert.ok(!result.comments.some(item => item.text === 'V1 评论 7'))
  assert.ok(result.comments.every((item, index, list) => index === 0 || (list[index - 1].likes ?? -1) >= (item.likes ?? -1)))
  // Key 只随请求发送，不出现在结果里
  assert.ok(urls.some(url => url.includes('commentThreads') && url.includes('key=test-key')))
  assert.ok(!JSON.stringify(result).includes('test-key'))
})

test('超过 5 个视频只取前 5 个并给 warning；单视频评论失败不影响其他视频', async () => {
  const ids = ['aaaaaaaaaa1', 'aaaaaaaaaa2', 'aaaaaaaaaa3', 'aaaaaaaaaa4', 'aaaaaaaaaa5', 'aaaaaaaaaa6']
  const {http} = fakeHttp([
    {match: /\/videos\?/i, body: {items: []}},
    {match: /commentThreads.*videoId=aaaaaaaaaa1/i, status: 404, body: {error: {errors: [{reason: 'videoNotFound'}], message: 'The video could not be found.'}}},
    {match: /commentThreads.*videoId=aaaaaaaaaa2/i, body: {items: [thread('c2', '第二条视频评论', 3)]}},
    {match: /commentThreads/i, body: {items: []}},
  ])
  const result = await fetchYouTubeComments({videos: ids.join(','), limit: 500, http, key: 'test-key'})
  assert.equal(result.limit, 50)
  assert.equal(result.videos.length, 5)
  assert.ok(!result.videos.some(item => item.videoId === 'aaaaaaaaaa6'))
  assert.ok(result.warnings.some(item => /最多采集 5 个/.test(item)))
  assert.ok(result.comments.some(item => item.text === '第二条视频评论'))
})

// 单视频关闭评论：用 403 commentsDisabled 的普通失败，不应吞掉 Key 错误测试。
test('单视频关闭评论只记 warning；Key 无效直接抛中文错误且不泄露 Key', async () => {
  const disabled = fakeHttp([
    {match: /\/videos\?/, body: {items: []}},
    {match: /commentThreads/, status: 403, body: {error: {errors: [{reason: 'commentsDisabled'}], message: 'The video comments are disabled.'}}},
  ])
  const partial = await fetchYouTubeComments({videos: V1, http: disabled.http, key: 'test-key'})
  assert.equal(partial.comments.length, 0)
  assert.ok(partial.warnings.some(item => /评论没采到/.test(item)))
  assert.ok(!JSON.stringify(partial).includes('test-key'))

  const invalid = fakeHttp([
    {match: /\/videos\?/, status: 400, body: {error: {errors: [{reason: 'keyInvalid'}], message: 'API key not valid. Please pass a valid API key.'}}},
  ])
  await assert.rejects(
    () => fetchYouTubeComments({videos: V1, http: invalid.http, key: 'secret-key-123'}),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, /YouTube API Key 无效/)
      assert.ok(!error.message.includes('secret-key-123'))
      return true
    },
  )

  // 评论接口配额用完同样抛错
  const quotaOnComments = fakeHttp([
    {match: /\/videos\?/, body: videoListBody},
    {match: /commentThreads/, status: 403, body: {error: {errors: [{reason: 'quotaExceeded'}], message: 'quota exceeded'}}},
  ])
  await assert.rejects(
    () => fetchYouTubeComments({videos: V1, http: quotaOnComments.http, key: 'test-key'}),
    /配额用完了/,
  )
})
