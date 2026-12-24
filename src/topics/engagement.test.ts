import test from 'node:test'
import assert from 'node:assert/strict'
import {DISCUSSION_GAP_RATIO, engagementPlan, firstHourActions, seedComment} from './engagement.ts'
import {TOPIC_ANGLES} from './topic-generator.ts'

test('讨论缺口留两成：每个角度都给出不写满的具体建议', () => {
  assert.equal(DISCUSSION_GAP_RATIO, 0.2)
  for (const angle of TOPIC_ANGLES) {
    const plan = engagementPlan({keyword: '口播录制', angle: angle.id, step: '定方向', step2: '做准备'})
    assert.ok(plan.gap.length > 10, `${angle.id} 的讨论缺口太短`)
    assert.equal(/[{}]/.test(plan.gap), false, `${angle.id} 的讨论缺口残留占位符`)
    assert.equal(plan.gap.includes('定方向') || plan.gap.includes('做准备'), true, `${angle.id} 应该点到具体步骤`)
  }
})

test('二选一提问：带关键词、给 A / B 两个短选项', () => {
  const plan = engagementPlan({keyword: '口播录制', angle: 'checklist', step: '定方向', step2: '做准备'})
  assert.match(plan.poll, /口播录制/)
  assert.match(plan.poll, /A/)
  assert.match(plan.poll, /B/)
  assert.deepEqual(plan.options, ['A · 先 定方向', 'B · 先 做准备'])
  // 没给步骤时用兜底步骤，不能出现空字符串
  const fallback = engagementPlan({keyword: '  ', angle: 'review'})
  assert.equal(fallback.poll.includes('这个主题'), true)
  assert.ok(fallback.options?.every(item => item.trim().length > 3))
})

test('首小时动作：置顶、固定二选一、接梗回复、追问变选题，按时间推进', () => {
  const actions = firstHourActions()
  assert.equal(actions.length, 4)
  assert.deepEqual(actions.map(item => item.at), ['发布后 5 分钟', '发布后 10 分钟', '前 60 分钟', '当天收尾'])
  const text = actions.map(item => item.action).join(' ')
  for (const word of ['置顶', '二选一', '回复', '追问']) {
    assert.equal(text.includes(word), true, `首小时动作缺少「${word}」`)
  }
})

test('置顶评论：每个角度都有可复制的神评，风格不重样且带关键词', () => {
  const styles = new Set<string>()
  for (const angle of TOPIC_ANGLES) {
    const seed = seedComment({keyword: '口播录制', angle: angle.id, step: '定方向', step2: '做准备'})
    assert.ok(seed.text.length > 15, `${angle.id} 的置顶评论太短`)
    assert.equal(seed.text.includes('口播录制'), true, `${angle.id} 的置顶评论要带关键词`)
    assert.equal(/[{}]/.test(seed.text), false, `${angle.id} 的置顶评论残留占位符`)
    styles.add(seed.style)
    assert.equal(engagementPlan({keyword: '口播录制', angle: angle.id}).seedComment, seedComment({keyword: '口播录制', angle: angle.id}).text)
  }
  assert.equal(styles.size, TOPIC_ANGLES.length, '每个角度的置顶写法应各自不同')
})
