import test from 'node:test'
import assert from 'node:assert/strict'
import { checkPropagation, propagationIssueLines } from './propagation.ts'

const strongCopy = {
  title: '剪辑总返工？4 条清单少走两个月弯路',
  hook: '别再按感觉剪了，先看这 4 条检查清单。',
  body: [
    '我之前每条视频都要返工两遍，问题不在剪辑软件，而在动手前没定判断标准。',
    '',
    '先做这 3 件事：',
    '· 写清这条给谁看、看完做什么；',
    '· 开头 3 秒先给结论，再讲步骤；',
    '· 结尾留一个二选一问题：你会先改结构还是先换封面？',
    '',
    '收藏这份清单，下次开剪前对照一遍，能少改很多次。',
  ].join('\n'),
  tags: ['剪辑', '短视频', '效率'],
}

const weakCopy = {
  title: '如何做好月度工作汇报的 5 个通用结构模板与注意事项',
  hook: '大家好，今天给大家分享一些关于月度工作汇报的通用方法、模板和注意事项，真的很希望能对正在准备汇报的你有所帮助。',
  body: '月度工作汇报需要把数据整理清楚并且把结论写在前面同时还要补充细节这样就能让汇报看起来更加完整和专业也能让听众更容易理解我们想表达的重点内容并且留下比较好的印象。',
  tags: [],
}

test('四级传播体检：结构完整的文案四级都通过，总分 100', () => {
  const report = checkPropagation(strongCopy, 'xiaohongshu')
  assert.equal(report.overall, 100)
  assert.equal(report.ready, true)
  assert.equal(report.issues.length, 0)
  assert.deepEqual(report.levels.map(level => level.id), ['capture', 'retention', 'diffusion', 'adaptation'])
  assert.deepEqual(report.levels.map(level => level.score), [100, 100, 100, 100])
  assert.equal(report.levels[0].name, '拦截')
  assert.equal(report.levels[0].fullName, '注意力拦截')
})

test('四级传播体检：目录式标题、寒暄钩子和一坨正文能定位到具体短板', () => {
  const report = checkPropagation(weakCopy, 'xiaohongshu')
  assert.ok(report.overall < 50, `总分应偏低，实际 ${report.overall}`)
  assert.equal(report.ready, false)
  const codes = new Set(report.issues.map(issue => issue.code))
  for (const expected of ['title-pain', 'hook-value', 'hook-short', 'body-structure', 'body-sentence', 'comment-seat', 'social-value', 'specific-cta', 'tags-ready', 'title-limit', 'hook-limit', 'platform-tone']) {
    assert.ok(codes.has(expected), `缺少问题：${expected}`)
  }
  const capture = report.levels[0]
  assert.equal(capture.score, 25)
  assert.match(capture.issues.find(issue => issue.code === 'title-pain')?.fix ?? '', /卡在哪/)
  assert.ok(report.issues.every(issue => issue.levelName && issue.label && issue.fix))
})

test('四级传播体检：不同平台按各自字数口径判断适配层', () => {
  const xhs = checkPropagation({ ...weakCopy, title: '如何做好月度工作汇报的 5 个通用结构模板与注意事项' }, 'xiaohongshu')
  const youtube = checkPropagation({ ...weakCopy, title: '如何做好月度工作汇报的 5 个通用结构模板与注意事项' }, 'youtube')
  assert.ok(xhs.levels[3].issues.some(issue => issue.code === 'title-limit'))
  assert.ok(!youtube.levels[3].issues.some(issue => issue.code === 'title-limit'))
  const tooLongX = checkPropagation({ ...strongCopy, body: '这是一段很长的正文。'.repeat(40) }, 'x')
  assert.ok(tooLongX.levels[3].issues.some(issue => issue.code === 'body-limit'))
})

test('四级传播体检：高摩擦评论引导会被单独点名，改写清单带层级和改法', () => {
  const report = checkPropagation({
    ...strongCopy,
    body: `${strongCopy.body}\n\n欢迎在评论区聊聊你对内容增长的完整看法。`,
  }, 'xiaohongshu')
  const issue = report.issues.find(item => item.code === 'comment-seat')
  assert.ok(issue)
  assert.match(issue.detail, /高摩擦/)
  assert.match(issue.fix, /二选一|立场/)
  const lines = propagationIssueLines(report)
  assert.ok(lines.length >= 1)
  assert.match(lines[0], /^1\. \[/)
})
