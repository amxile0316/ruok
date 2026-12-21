import test from 'node:test'
import assert from 'node:assert/strict'
import { explainBoardError } from './board-error.ts'

test('explainBoardError：本机运营库读写异常给中文处理建议，并保留原始错误', () => {
  const copy = explainBoardError('disk I/O error')
  assert.equal(copy.title, '本机运营库暂时无法读取')
  assert.match(copy.message, /数据目录可写/)
  assert.equal(copy.detail, 'disk I/O error')
})

test('explainBoardError：服务连接失败指向本机服务', () => {
  const copy = explainBoardError('Failed to fetch')
  assert.equal(copy.title, '连不上本机运营服务')
  assert.match(copy.message, /本机服务已启动/)
  assert.equal(copy.detail, 'Failed to fetch')
})

test('explainBoardError：空错误和未知错误都有可读兜底', () => {
  assert.equal(explainBoardError('   ').detail, null)
  assert.match(explainBoardError('   ').message, /稍后重试/)
  const unknown = explainBoardError('unexpected shape')
  assert.equal(unknown.title, '运营看板暂时无法读取')
  assert.equal(unknown.detail, 'unexpected shape')
})
