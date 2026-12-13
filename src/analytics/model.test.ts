import test from 'node:test'
import assert from 'node:assert/strict'
import {parseCsv,PLATFORM_ID_BY_NAME,PLATFORM_IDS,PLATFORM_NAME_BY_ID,PLATFORMS} from './model.ts'

test('平台映射表双向一致，B站 也归一到 bilibili', () => {
  for (const id of PLATFORM_IDS) {
    const name = PLATFORM_NAME_BY_ID[id]
    assert.equal(typeof name, 'string', `${id} 缺少中文名`)
    assert.equal(PLATFORM_ID_BY_NAME[name], id, `${name} 没有映回 ${id}`)
  }
  for (const [name, id] of Object.entries(PLATFORM_ID_BY_NAME)) {
    assert.equal(typeof PLATFORM_NAME_BY_ID[id], 'string', `${name} 指向了不存在的平台 ${id}`)
  }
  assert.equal(PLATFORM_ID_BY_NAME['B站'], 'bilibili')
  assert.equal(PLATFORM_NAME_BY_ID.bilibili, 'B 站')
  // 显式表：不靠去空格或字符串包含猜平台名
  assert.equal(PLATFORM_ID_BY_NAME['B  站'], undefined)
  assert.equal(PLATFORM_ID_BY_NAME['快手'], undefined)
  assert.deepEqual([...PLATFORMS], PLATFORM_IDS.map(id => PLATFORM_NAME_BY_ID[id]))
})

test('CSV 回落解析：认中文表头、引号与「万」，缺标题的行跳过', () => {
  const csv = [
    '标题,平台,发布日期,时长,风格,钩子,题材,播放,点赞,评论,转发,收藏,涨粉',
    '"一条,带逗号",B 站,2026/12/1,38,教程,提问,效率,1.2万,300,20,10,40,6',
    ',抖音,2026-12-02,30,,,,100,,,,,',
  ].join('\n')
  const {works, skipped} = parseCsv(csv)
  assert.equal(skipped, 1)
  assert.equal(works.length, 1)
  const [work] = works
  assert.equal(work.title, '一条,带逗号')
  assert.equal(work.platform, 'B 站')
  assert.equal(work.publishedAt, '2026-12-01')
  assert.equal(work.durationSec, 38)
  assert.equal(work.views, 12000)
  assert.equal(work.likes, 300)
  assert.equal(work.follows, 6)
  assert.equal(work.metricsSource, 'csv')
  assert.equal(work.platformWorkId, undefined)
  assert.deepEqual(parseCsv('').works, [])
})