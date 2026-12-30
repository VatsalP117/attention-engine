import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { Review } from '../src/review.ts'
import { pickChange } from '../src/change.ts'
import { receipt } from '../src/receipt.ts'
import { put, repo } from './repo.ts'

process.env.CLAUDE_CONFIG_DIR = process.env.CODEX_HOME = '/nonexistent'
const TEST = "test('adds', () => {\n  expect(1).toBe(1)\n})\ntest('subtracts', () => {\n  expect(2).toBe(2)\n})\n"
const setup = () => {
  const root = repo({ 'a.test.ts': TEST, 'r.js': "app.get('/a', requireAuth, a)\napp.get('/b', b)\n", 'x.ts': 'x\n' })
  put(root, { 'a.test.ts': TEST.slice(0, TEST.indexOf("test('subtracts")), 'r.js': "app.get('/a', a)\napp.get('/b', b)\n", 'm/2.sql': 'select 1;\ndrop table t;\nselect 2;\n' })
  return { root, r: new Review(pickChange(root)) }
}
const text = (root: string, p: string) => readFileSync(join(root, p), 'utf8')

test('put back, undo, keep, and make a rule', () => {
  const { root, r } = setup()
  const id = (k: string) => r.shown.find(f => f.kind === k)!.id
  assert.equal(r.view().items.length, 3)
  assert.equal(r.choose(id('tests-removed'), true, true).did, 'put-back')
  assert.equal(text(root, 'a.test.ts'), TEST)
  assert.match(text(root, '.stickout/rules.json'), /tests-removed/)
  r.undo(id('tests-removed'))
  assert.notEqual(text(root, 'a.test.ts'), TEST)
  assert.doesNotMatch(text(root, '.stickout/rules.json'), /tests-removed/)
  r.choose(id('data-loss'), true, false)
  assert.equal(text(root, 'm/2.sql'), 'select 1;\nselect 2;\n')
  r.choose(id('guard-removed'), false, false)
  assert.ok(!new Review(pickChange(root)).shown.some(f => f.kind === 'guard-removed'))
  assert.match(receipt(r.picked, r.key, r.shown), /It removed a permission check \| Kept/)
})
test('a file that moved on is sent back, not damaged', () => {
  const { root, r } = setup()
  put(root, { 'r.js': 'something else\n' })
  const res = r.choose(r.shown.find(f => f.kind === 'guard-removed')!.id, true, false)
  assert.equal(res.did, 'sent-back'); assert.equal(text(root, 'r.js'), 'something else\n')
  assert.match(r.message(), /requireAuth/)
})
test('a deleted file comes back whole', () => {
  const root = repo({ 'a.test.ts': TEST, 'b.ts': 'x\n' })
  put(root, { 'a.test.ts': null })
  const r = new Review(pickChange(root))
  r.choose(r.shown[0]!.id, true, false)
  assert.equal(text(root, 'a.test.ts'), TEST)
  r.undo(r.shown[0]!.id); assert.equal(existsSync(join(root, 'a.test.ts')), false)
})
