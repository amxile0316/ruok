import test from 'node:test'
import assert from 'node:assert/strict'
import {REMIX_PARTS, REMIX_STRATEGIES, exclusiveValue, formulaBank, reissuePlan, titleFormula, titleFromFormula} from './viral-remix.ts'
import {TOPIC_ANGLES, TOPIC_PLATFORMS, generateTopics} from './topic-generator.ts'

test('拆解四件套与两条复刻打法都在，且对应到选题角度', () => {
  assert.deepEqual(REMIX_PARTS.map(part => part.name), ['题', '钩', '构', '情'])
  for (const part of REMIX_PARTS) assert.ok(part.rule.length > 10, `${part.id} 的拆法太短`)
  const ids = REMIX_STRATEGIES.map(item => item.id)
  assert.deepEqual(ids, ['cross-niche', 'repeat-hit', 'value-add'])
  // 两条复刻打法都能在选题角度里直接选到
  const angles = TOPIC_ANGLES.map(angle => angle.id)
  assert.ok(angles.includes('cross-niche'), '选题角度缺少「跨界移植」')
  assert.ok(angles.includes('reissue'), '选题角度缺少「旧母题换壳」')
})

test('标题句式：先命中的规则胜出，空标题落到平铺直述', () => {
  assert.equal(titleFormula('4 条清单，少返工两个月'), '数字清单式')
  assert.equal(titleFormula('30 秒讲清口播录制'), '时间承诺式')
  assert.equal(titleFormula('口播录制最容易翻车的地方，其实不是设备'), '反常识式')
  assert.equal(titleFormula('口播录制到底该先做哪一步？'), '提问式')
  assert.equal(titleFormula('从做准备到执行，我重排了一遍'), '对比反差式')
  assert.equal(titleFormula(''), '平铺直述式')
})

test('句式库：按出现次数排序，给出代表标题并截断超长标题', () => {
  const bank = formulaBank([
    '4 条清单，少返工两个月',
    '5 个动作就够了',
    '口播录制到底要先做什么？',
    '   ',
    'a'.repeat(60),
  ])
  assert.equal(bank[0].label, '数字清单式')
  assert.equal(bank[0].count, 2)
  assert.equal(bank[0].example, '4 条清单，少返工两个月')
  assert.equal(bank.some(item => item.label === '提问式'), true)
  const flat = bank.find(item => item.label === '平铺直述式')
  assert.ok(flat)
  assert.equal([...flat.example].length <= 43, true, '代表标题要截断')
  assert.equal(formulaBank([]).length, 0)
})

test('句式起标题：六种句式都能直接填出标题，没见过的句式给兜底', () => {
  const labels = ['数字清单式', '时间承诺式', '反常识式', '提问式', '对比反差式', '结果前置式']
  const titles = labels.map(label => titleFromFormula(label, '口播录制'))
  assert.equal(new Set(titles).size, labels.length, '每种句式的标题不该重复')
  for (const title of titles) assert.equal(title.includes('口播录制'), true)
  assert.match(titles[0], /4 条/)
  assert.match(titleFromFormula('平铺直述式', '口播录制'), /口播录制/)
  assert.match(titleFromFormula('', '  '), /这个主题/, '空关键词要有兜底')
})

test('旧母题换壳：保留句式、只换三处，按存下的时间判断有没有新观众', () => {
  const now = Date.parse('2026-12-24T00:00:00Z')
  const day = 24 * 60 * 60 * 1000
  const old = reissuePlan({title: '4 条清单，少返工两个月', savedAt: now - 200 * day, now})
  assert.equal(old.formula, '数字清单式')
  assert.equal(old.ageMonths, 6)
  assert.match(old.keep, /已隔 6 个月/)
  assert.deepEqual(old.swaps.map(swap => swap.label), ['新切口', '新案例', '新形式'])
  assert.match(old.checklist, /旧母题换壳清单/)

  const fresh = reissuePlan({title: '口播录制到底先做哪一步？', savedAt: now - 3 * day, now})
  assert.equal(fresh.formula, '提问式')
  assert.equal(fresh.ageMonths, 0)
  assert.match(fresh.keep, /只换血肉/)

  const bare = reissuePlan({title: '   '})
  assert.equal(bare.ageMonths, null)
  assert.match(bare.checklist, /（空标题）/)
})

test('三成独家干货：只有结构算不合格，补上数字与案例才算过', () => {
  const hollow = exclusiveValue('先说结论，再从第一步讲到第三步，结构很完整。')
  assert.equal(hollow.passed, false)
  assert.match(hollow.hint, /还缺/)
  const solid = exclusiveValue('我上次把口播录制重做了 2 遍，返工 3 天，最后只剩 4 个动作。')
  assert.equal(solid.passed, true)
  assert.equal(solid.kinds.some(item => item.name === '数据'), true)
  assert.match(solid.hint, /骨架是自己的/)
})

test('七个角度都能生成带互动设计的选题', () => {
  for (const platform of TOPIC_PLATFORMS) {
    for (const angle of TOPIC_ANGLES) {
      const [topic] = generateTopics('口播录制', platform.id, angle.id, 3)
      assert.ok(topic.engagement, `${platform.id}/${angle.id} 缺少互动设计`)
      assert.equal(topic.engagement.poll.includes('口播录制'), true, '二选一提问要带关键词')
      assert.equal(/[{}]/.test(topic.engagement.gap), false, '讨论缺口不应残留占位符')
      assert.equal(topic.outline.length, 4, `${platform.id}/${angle.id} 的大纲条数变了`)
      assert.equal(topic.engagement.options?.length, 2)
    }
  }
})
