import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Review } from '../src/review.ts'
import { pickChange } from '../src/change.ts'
import { receipt } from '../src/receipt.ts'
import { change, put, repo, run, temp } from './repo.ts'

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

const deleted = () => { const root = repo({ 'a.test.ts': TEST, 'b.ts': 'x\n' }); put(root, { 'a.test.ts': null }); return { root, r: new Review(pickChange(root)) } }
test('a file someone wrote since is not overwritten, and later edits survive undo', () => {
  const one = deleted(); put(one.root, { 'a.test.ts': 'mine\n' })
  assert.equal(one.r.choose(one.r.shown[0]!.id, true, false).did, 'sent-back'); assert.equal(text(one.root, 'a.test.ts'), 'mine\n')
  const two = deleted(), id = two.r.shown[0]!.id
  two.r.choose(id, true, false); put(two.root, { 'a.test.ts': TEST + '// mine\n' })
  assert.equal(two.r.undo(id).ok, false); assert.equal(text(two.root, 'a.test.ts'), TEST + '// mine\n')
})
test('links are never written through', () => {
  const out = join(temp('stickout-out-'), 'precious'); writeFileSync(out, 'PRECIOUS')
  const one = deleted(); symlinkSync(out, join(one.root, 'a.test.ts'))
  one.r.choose(one.r.shown[0]!.id, true, false); assert.equal(readFileSync(out, 'utf8'), 'PRECIOUS')
})
test('text that is not UTF-8 is left alone, and a script keeps its mode', () => {
  const root = repo({ 'x.ts': 'x\n' }), old = Buffer.from("// caf\xe9\napp.get('/a', requireAuth, a)\n", 'latin1')
  writeFileSync(join(root, 'r.js'), old); writeFileSync(join(root, 'run.test.js'), TEST, { mode: 0o755 }); run(root, 'add', '-A'); run(root, 'commit', '-qm', 'b')
  const now = Buffer.from("// caf\xe9\napp.get('/a', a)\n", 'latin1'); writeFileSync(join(root, 'r.js'), now); put(root, { 'run.test.js': null })
  const r = new Review(pickChange(root))
  for (const f of r.shown) r.choose(f.id, true, false)
  assert.ok(readFileSync(join(root, 'r.js')).equals(now)); if (process.platform !== 'win32') assert.equal(statSync(join(root, 'run.test.js')).mode & 0o111, 0o111)
})
test('a rules file that cannot be read is never replaced', () => {
  const { root } = deleted(); put(root, { '.stickout/rules.json': '<<<<<<< mine\n' })
  assert.throws(() => new Review(pickChange(root)), /not valid JSON/); assert.equal(text(root, '.stickout/rules.json'), '<<<<<<< mine\n')
})
test('without a snapshot, a whole file with possible edits of your own is not rolled back', () => {
  const c = change({ 'src/auth.ts': 'a\n', 'p.ts': '1\n', 'q.ts': '1\n', 'r.ts': '1\n' }, { 'src/auth.ts': 'b\n', 'p.ts': '2\n', 'q.ts': '2\n', 'r.ts': '2\n' }, 'rename the header on the settings page')
  assert.equal(new Review({ change: c, since: '' }).shown[0]!.fix.restore, undefined)
  assert.equal(new Review({ change: { ...c, exact: true }, since: '' }).shown[0]!.fix.restore!.length, 1)
})
test('what was left out is counted', () => {
  const root = repo({ 'x.ts': 'x\n' }), many: Record<string, string> = {}
  for (let i = 0; i < 9; i++) many[`migrations/${i}.sql`] = `drop table t${i};\n`
  put(root, many); const r = new Review(pickChange(root))
  assert.equal(r.shown.length + r.more, 9); assert.ok(r.more > 0)
  assert.match(receipt(r.picked, r.key, [], r.more), /more stood out/); assert.doesNotMatch(receipt(r.picked, r.key, [], r.more), /Nothing/)
})

test('a file that Git writes with Windows line ends can be undone, and keeps them', () => {
  const root = repo({ 'x.ts': 'x\n' }), win = (s: string) => s.replaceAll('\n', '\r\n')
  run(root, 'config', 'core.autocrlf', 'true')
  const was = "app.get('/a', requireAuth, a)\napp.get('/b', b)\n"
  put(root, { 'r.js': win(was), 'a.test.ts': win(TEST) }); run(root, 'add', '-A'); run(root, 'commit', '-qm', 'b')
  put(root, { 'r.js': win(was.replace('requireAuth, ', '')), 'a.test.ts': null })
  const r = new Review(pickChange(root))
  assert.deepEqual(r.shown.map(f => r.choose(f.id, true, false).did), ['put-back', 'put-back'])
  assert.equal(text(root, 'r.js'), win(was)); assert.equal(text(root, 'a.test.ts'), win(TEST))
})
