import test from 'node:test'
import assert from 'node:assert/strict'
import type {Work} from '../analytics/model.ts'
import {OPERATIONS_STATE_VERSION} from './model.ts'
import {loadOperations,OPERATIONS_STORAGE_KEY,parseOperationsState,saveOperations,type OperationsStorage} from './storage.ts'

const legacyWork: Work = {
  id: 'w-legacy', title: '旧作品', platform: '小红书', publishedAt: '2024/01/02', durationSec: 38,
  style: '教程', hook: '提问', topic: '效率', views: 1200, likes: 40, comments: 3, shares: 4, saves: 5, follows: 6,
  metricsCapturedAt: '2026-11-01T00:00:00.000Z', metricsSource: 'csv',
}

/** 一份 version:1 的旧存储：只有单快照字段，没有 platformWorkId / extra。 */
const legacyRaw = (patch: Record<string, unknown> = {}) =>
  JSON.stringify({version: 1, profiles: [], drafts: [], works: [legacyWork], ...patch})

class MemoryStorage implements OperationsStorage {
  values = new Map<string, string>()
  writes = 0
  constructor(entries: Record<string, string> = {}) { this.values = new Map(Object.entries(entries)) }
  getItem(key: string) { return this.values.get(key) ?? null }
  setItem(key: string, value: string) { this.writes++; this.values.set(key, value) }
}

test('version 1 旧数据在内存里升到 2：作品一条不丢，新增字段为 undefined', () => {
  const parsed = parseOperationsState(legacyRaw())
  assert.ok(parsed.ok)
  assert.equal(OPERATIONS_STATE_VERSION, 2)
  assert.equal(parsed.state.version, 2)
  assert.equal(parsed.state.works.length, 1)
  const [work] = parsed.state.works
  assert.deepEqual({...work}, {...legacyWork})
  assert.equal(work.platformWorkId, undefined)
  assert.equal(work.extra, undefined)
  assert.equal(work.views, 1200)
  assert.equal(work.publishedAt, '2024/01/02')
  assert.equal(work.metricsSource, 'csv')
  assert.deepEqual(parsed.state.profiles, [])
  assert.deepEqual(parsed.state.drafts, [])
})

test('1 → 2 迁移幂等：连续解析结果一致，迁移后写回再读仍是同一份 2', () => {
  const raw = legacyRaw()
  const first = parseOperationsState(raw)
  const second = parseOperationsState(raw)
  assert.ok(first.ok && second.ok)
  assert.deepEqual(second.state, first.state)
  assert.equal(parseOperationsState(JSON.stringify(first.state)).ok, true)

  const storage = new MemoryStorage({[OPERATIONS_STORAGE_KEY]: raw})
  const loaded = loadOperations(storage)
  assert.ok(loaded.ok)
  assert.deepEqual(loaded.state, first.state)
  assert.equal(storage.writes, 0) // 读盘不写，原始字节留在原键里
  assert.equal(storage.getItem(OPERATIONS_STORAGE_KEY), raw)

  assert.deepEqual(saveOperations(storage, first.state), {ok: true})
  const reloaded = loadOperations(storage)
  assert.ok(reloaded.ok)
  assert.deepEqual(reloaded.state, first.state)
})

test('version 2 数据原样通过，平台作品 ID 与额外指标都保留', () => {
  const state = {
    version: 2,
    profiles: [],
    drafts: [],
    works: [{...legacyWork, platformWorkId: 'note-1', extra: {follows: 6}, metricsSource: 'api'}],
  }
  const parsed = parseOperationsState(JSON.stringify(state))
  assert.ok(parsed.ok)
  assert.deepEqual(parsed.state, state)
  assert.equal(parsed.state.works[0].platformWorkId, 'note-1')
  assert.deepEqual(parsed.state.works[0].extra, {follows: 6})

  const badExtra = JSON.stringify({...state, works: [{...state.works[0], extra: {follows: 'NaN'}}]})
  assert.equal(parseOperationsState(badExtra).ok, false)
  const unknownField = JSON.stringify({...state, works: [{...state.works[0], cookies: 'secret'}]})
  assert.equal(parseOperationsState(unknownField).ok, false)
})

test('非法版本仍是 unsupported-version，缺 version 仍是 invalid-state', () => {
  const future = parseOperationsState(JSON.stringify({version: 3, profiles: [], drafts: [], works: []}))
  assert.equal(future.ok, false)
  if (!future.ok) {
    assert.equal(future.error.code, 'unsupported-version')
    assert.match(future.error.message, /不支持的运营存储版本：3/)
  }
  const missing = parseOperationsState(JSON.stringify({profiles: [], drafts: [], works: []}))
  assert.equal(missing.ok, false)
  if (!missing.ok) assert.equal(missing.error.code, 'invalid-state')
  const broken = parseOperationsState('{bad')
  assert.equal(broken.ok, false)
  if (!broken.ok) assert.equal(broken.error.code, 'invalid-json')
})