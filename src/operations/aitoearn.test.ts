import test from 'node:test'
import assert from 'node:assert/strict'
import {
  addContentDraft,
  confirmPublication,
  createContentDraft,
  createOperationsState,
  recordAiToEarnSubmission,
  transitionContentDraft,
} from './model.ts'
import {parseOperationsState} from './storage.ts'

test('AiToEarn 提交快照可持久化，发布成功回写平台作品 ID 与来源并进入运营分析', () => {
  let state = createOperationsState()
  const draft = createContentDraft({
    source: 'manual', platform: 'xiaohongshu', title: 'AiToEarn 测试', body: '正文', tags: ['测试'], hook: '钩子',
  }, {id: 'draft-1', now: '2026-12-20T00:00:00.000Z'})
  state = addContentDraft(state, draft)
  state = transitionContentDraft(state, 'draft-1', 'in_review', {now: '2026-12-20T00:01:00.000Z'})
  state = transitionContentDraft(state, 'draft-1', 'approved', {now: '2026-12-20T00:02:00.000Z'})
  state = recordAiToEarnSubmission(state, 'draft-1', {
    flowId: 'ruok-flow-1',
    status: 0,
    statusLabel: '等待发布',
    tasks: [{id: 'rec-1', platform: 'xhs', accountId: 'acc-1', status: 0}],
    submittedAt: '2026-12-20T00:03:00.000Z',
  }, {now: '2026-12-20T00:03:00.000Z'})

  assert.equal(state.drafts[0]?.aitoearn?.flowId, 'ruok-flow-1')
  assert.equal(state.drafts[0]?.status, 'approved')

  const parsedPending = parseOperationsState(JSON.stringify(state))
  assert.ok(parsedPending.ok)
  assert.equal(parsedPending.state.drafts[0]?.aitoearn?.statusLabel, '等待发布')

  const confirmed = confirmPublication(state, 'draft-1', {
    confirmed: true,
    publishedAt: '2026-12-20T01:00:00.000Z',
    externalUrl: 'https://www.xiaohongshu.com/explore/abc',
    platformWorkId: 'work-1',
    source: 'aitoearn',
  }, {workId: 'w-1', now: '2026-12-20T01:00:00.000Z'})
  assert.equal(confirmed.work.platformWorkId, 'work-1')
  assert.equal(confirmed.work.publicationSource, 'aitoearn')
  assert.equal(confirmed.state.drafts[0]?.status, 'published')
  assert.equal(confirmed.state.drafts[0]?.aitoearn?.flowId, 'ruok-flow-1')

  const parsedPublished = parseOperationsState(JSON.stringify(confirmed.state))
  assert.ok(parsedPublished.ok)
  assert.equal(parsedPublished.state.works[0]?.publicationSource, 'aitoearn')
  assert.equal(parsedPublished.state.works[0]?.platformWorkId, 'work-1')

  const locked = recordAiToEarnSubmission(confirmed.state, 'draft-1', {
    flowId: 'ruok-flow-2', status: 0, statusLabel: '等待发布', submittedAt: '2026-12-20T02:00:00.000Z',
  })
  assert.equal(locked, confirmed.state)
})
