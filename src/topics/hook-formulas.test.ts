import test from 'node:test'
import assert from 'node:assert/strict'
import {HOOK_FORMULAS, HOOK_RACE_SIZE, checkHook, hookCaption, hookVariantLabel} from './hook-formulas.ts'
import {TOPIC_ANGLES, TOPIC_PLATFORMS, generateTopics} from './topic-generator.ts'

test('五大钩子心法各自带名称、一句话与规则', () => {
  assert.equal(HOOK_FORMULAS.length, 5)
  for (const formula of HOOK_FORMULAS) {
    assert.ok(formula.name.length > 0, `${formula.id} 缺少名称`)
    assert.ok(formula.line.length > 0, `${formula.id} 缺少一句话`)
    assert.ok(formula.rule.length > 10, `${formula.id} 的规则太短`)
  }
  assert.equal(HOOK_RACE_SIZE, 5)
})

test('钩子自检拦住自我介绍与三秒没交代主题', () => {
  const intro = checkHook('大家好，我是小明，今天给大家分享口播录制。')
  assert.equal(intro.items.find(item => item.id === 'no-self-intro')?.passed, false)
  assert.equal(intro.passed < intro.total, true)
  assert.match(intro.verdict, /待改/)

  const long = checkHook('如果你也想知道到底怎么才能把口播录制这件看起来简单但实际很难的事情一次做完并且不出错还要保证效果稳定')
  assert.equal(long.items.find(item => item.id === 'topic-in-time')?.passed, false)

  const good = checkHook('先别急着上手「口播录制」：这 5 个检查项没做，后面很容易返工。')
  assert.equal(good.passed, good.total)
  assert.equal(good.verdict, '可以直接开拍')
})

test('首帧大字压到 12 字以内并去掉书名号', () => {
  assert.equal(hookCaption('口播录制'), '口播录制')
  const long = hookCaption('「口播录制」最容易翻车的三个细节')
  assert.equal([...long].length <= 13, true)
  assert.equal(long.includes('「'), false)
  assert.equal(long.endsWith('…'), true)
  // 冒号前是引子：首帧大字取冒号后的结论，而不是把引子截断成「做这个主题前先看这…」。
  assert.equal(hookCaption('做这个主题前先看这篇：4 条清单，少返工两个月'), '4 条清单，少返工两个月')
  assert.equal(hookCaption('返工：为什么'), '返工：为什么')
})

test('赛马开头标签：有心法用名称，没有就按顺序编号', () => {
  assert.equal(hookVariantLabel('curiosity-gap', 0), '好奇缺口')
  assert.equal(hookVariantLabel(undefined, 2), '赛马 3')
})

test('规则生成的每条选题都带 5 条不同心法的开头赛马', () => {
  for (const platform of TOPIC_PLATFORMS) {
    for (const angle of TOPIC_ANGLES) {
      const [topic] = generateTopics('口播录制', platform.id, angle.id, 3)
      const variants = topic.hookVariants ?? []
      assert.equal(variants.length, HOOK_RACE_SIZE, `${platform.id}/${angle.id} 的赛马条数不足`)
      assert.equal(variants[0].text, topic.hook, `${platform.id}/${angle.id} 的第一条应与主钩子一致`)
      assert.equal(new Set(variants.map(variant => variant.text)).size, HOOK_RACE_SIZE)
      for (const variant of variants) {
        assert.ok(variant.formula, `${platform.id}/${angle.id} 的赛马缺少心法标签`)
        assert.equal(variant.text.includes('{'), false, '赛马开头不应残留占位符')
        assert.equal(variant.text.includes('口播录制'), true, '赛马开头应带有关键词')
      }
    }
  }
})

test('规则生成的钩子至少满足三条自检项', () => {
  for (const platform of TOPIC_PLATFORMS) {
    for (const angle of TOPIC_ANGLES) {
      const topics = generateTopics('口播录制', platform.id, angle.id, 5)
      for (const topic of topics) {
        for (const hook of [topic.hook, ...(topic.hookVariants ?? []).map(variant => variant.text)]) {
          const check = checkHook(hook)
          assert.equal(check.passed >= 3, true, `${platform.id}/${angle.id} 的钩子自检只有 ${check.passed}/${check.total}：${hook}`)
        }
      }
    }
  }
})
