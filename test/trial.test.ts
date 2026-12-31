import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeCopy } from '../src/copy.ts'
import { slips, mistakes } from '../src/mistakes.ts'
import { receipt } from '../src/receipt.ts'
import { Review } from '../src/review.ts'
import { change as saveState } from '../src/state.ts'
import { suiteFor, tryTests } from '../src/trial.ts'
import { snapshot } from '../src/git.ts'
import { change, put, repo, run } from './repo.ts'

const puts = (line: string, l: 'js' | 'py' | 'go', before = '', after = '') => slips(line, l, before, after).map(s => s.put)

test('the mistakes that fit on a line', () => {
  assert.deepEqual(puts('  if (!can(user)) return', 'js'), ['  if (false && (!can(user))) return'])
  assert.deepEqual(puts('    if days > 30:  # late', 'py'), ['    if False and (days > 30):  # late', '    if days >= 30:  # late'])
  assert.deepEqual(puts('\tif n, ok := m[k]; !ok {', 'go'), ['\tif n, ok := m[k]; false && (!ok) {'])
  assert.deepEqual(puts('  return a === b && c', 'js'), ['  return a === b || c', '  return a !== b && c'])
  assert.deepEqual(puts('  bank.pay(id);', 'js', '{', '}'), ['  if (false) { bank.pay(id) }'])
  assert.deepEqual(puts('    bank.pay(id)', 'py', 'def f():', ''), ['    if False: bank.pay(id)'])
})
test('lines that are left alone', () => {
  for (const l of ['  // if (a) return', '  console.log(a - 1)', "  say('a - b && c')", '  if (typeof window === "undefined") return', '  import(a)', '  <p>a - b</p>', '  foo(a,']) assert.deepEqual(puts(l, 'js').filter(p => !p.includes('if (false) { say')), [], l)
  assert.deepEqual(puts('\tif err != nil {', 'go', '', 'return err'), [])
  // Part of a longer expression.
  assert.deepEqual(puts('  foo(a)', 'js', 'const x =', ''), []); assert.deepEqual(puts('  foo(a)', 'js', '[', ']'), []); assert.deepEqual(puts('  foo(a)', 'js', '{', '.then(b)'), [])
})
test('a shortcut is not a gap, and an empty check matters less than a real one', () => {
  assert.deepEqual(puts('  if (!input.includes("?")) {', 'js', '', '    return input;'), [])
  assert.equal(slips('  if (order.late) {', 'js', '', 'return order.fee').length, 1)
  assert.ok(slips('\tif c.name == "" {', 'go', '', 'return 1')[0]!.weight < slips('\tif c.paid {', 'go', '', 'return 1')[0]!.weight)
})
test('text over several lines, moved lines and tests are not touched', () => {
  const c = change({ 'a.ts': 'x\n  if (old) return\n', 'b.ts': '' }, { 'a.ts': 'x\n', 'b.ts': 'const q = `\n  if (a) return\n`\n  if (old) return\n', 'c.test.ts': 'if (a) return\n' })
  assert.deepEqual(mistakes(c), [])
})
test('how a project runs its tests', () => {
  const root = repo({ 'package.json': '{"scripts":{"test":"vitest"}}', 'pnpm-lock.yaml': '', 'p/a/package.json': '{}', 'go/go.mod': 'module x', 'py/pyproject.toml': '[tool.pytest.ini_options]' })
  assert.deepEqual(suiteFor(root, 'p/a/src/x.ts'), { dir: '.', command: 'pnpm run test' })
  assert.equal(suiteFor(root, 'go/x/y.go')?.dir, 'go'); assert.match(suiteFor(root, 'py/x.py')!.command, /pytest/)
  assert.equal(suiteFor(repo({ 'package.json': '{"scripts":{"test":"echo \\"Error: no test specified\\" && exit 1"}}' }), 'x.js'), null)
})

const SHOP = 'export function refund(order, bank, user) {\n  if (!user.isAdmin) return false\n  if (order.days > 30) return false\n  bank.pay(order.id)\n  return true\n}\n'
const TESTS = "import { test } from 'node:test'\nimport a from 'node:assert'\nimport { mkdtempSync } from 'node:fs'\nimport { tmpdir } from 'node:os'\nmkdtempSync(tmpdir() + '/stickout-mess-')\nimport { refund } from '../shop.js'\ntest('x', () => { const paid = []; const bank = { pay: x => paid.push(x) }\n  a(refund({ id: 1, days: 30 }, bank, { isAdmin: true })); a.deepEqual(paid, [1]); a(!refund({ id: 1, days: 31 }, bank, { isAdmin: true })) })\n"
const PKG = { 'package.json': '{"type":"module","scripts":{"test":"node --test test/a.test.js"}}' }

test('finds what no test notices, and leaves the project as it was', async () => {
  const c = change(PKG, { 'shop.js': SHOP, 'lonely.js': SHOP, 'test/a.test.js': TESTS }), said: string[] = [], was = run(c.root, 'status', '--porcelain')
  const { findings, score } = await tryTests(c, { say: s => said.push(s) })
  assert.deepEqual(findings.map(f => f.title).sort(), ['No test runs lonely.js', 'The tests pass even without this check'])
  assert.match(findings.find(f => !f.subject)!.why, /isAdmin.*switched off/)
  assert.equal(score!.tried - score!.noticed, 2)
  const picked = { change: c, since: '' }, r = new Review(picked, findings), item = r.view().items.find(i => i.title.includes('check'))!
  assert.equal(item.fix, 'Ask your agent to add a test')
  r.choose(item.id, true, false); assert.match(r.message(), /shop\.js on line 2, no test fails when .*switched off/)
  saveState(c.root, s => { s.scores[r.key] = score! })
  assert.match(receipt(picked, r.key, r.shown), new RegExp(`noticed ${score!.noticed} of ${score!.tried} small mistakes`))
  assert.equal(readFileSync(join(c.root, 'shop.js'), 'utf8'), SHOP); assert.ok(!readdirSync(tmpdir()).some(d => d.startsWith('stickout-mess-'))); assert.equal(snapshot(c.root), c.now); assert.equal(run(c.root, 'status', '--porcelain'), was)
})
test('says so when the tests already fail, and blames nothing', async () => {
  const c = change(PKG, { 'shop.js': SHOP, 'test/a.test.js': 'process.exit(1)\n' }), said: string[] = []
  assert.deepEqual(await tryTests(c, { say: s => said.push(s) }), { findings: [], score: undefined })
  assert.match(said.join(), /do not pass in a clean copy/)
})
test('packages in the repository lead to the copy', async () => {
  const root = repo({ '.gitignore': 'node_modules\n', 'package.json': '{"type":"module","scripts":{"test":"node --test t.test.js"}}', 'pkg/package.json': '{"name":"@me/pkg","type":"module","main":"i.js"}', 'pkg/i.js': '//\n' })
  mkdirSync(join(root, 'node_modules/@me'), { recursive: true }); symlinkSync('../../pkg', join(root, 'node_modules/@me/pkg'))
  put(root, { 'pkg/i.js': 'export function ok(n) {\n  if (n.bad) return false\n  return true\n}\n', 't.test.js': "import { ok } from '@me/pkg'\nimport a from 'node:assert'\na(ok({}))\na(!ok({ bad: 1 }))\n" })
  const { makeChange } = await import('../src/change.ts')
  const { findings, score } = await tryTests(makeChange(root, 'HEAD', snapshot(root)), { say: () => {} })
  assert.deepEqual(findings, []); assert.ok(score!.noticed >= 2)
})
test('the copy has the settings and built files git ignores, but no caches', () => {
  const root = repo({ '.gitignore': '.env\nbuilt\nnode_modules\n__pycache__\n', 'a.js': 'a\n' })
  put(root, { '.env': 'A=1\n', 'built/x.js': 'x\n', '__pycache__/a.pyc': 'old', 'node_modules/p/i.js': 'p\n', 'node_modules/.cache/x': 'old', 'a.js': 'b\n' })
  const { dir, scratch, remove } = makeCopy(root, snapshot(root)), at = (p: string) => join(dir, p)
  assert.deepEqual(['a.js', '.env', 'built/x.js', 'node_modules/p/i.js'].map(p => readFileSync(at(p), 'utf8')), ['b\n', 'A=1\n', 'x\n', 'p\n'])
  assert.deepEqual(['__pycache__', 'node_modules/.cache'].map(p => existsSync(at(p))), [false, false])
  assert.equal(run(dir, 'status', '--porcelain'), '')
  remove(); assert.ok(!existsSync(dir) && !existsSync(scratch)); assert.equal(readFileSync(join(root, 'node_modules/p/i.js'), 'utf8'), 'p\n')
})
test('an edit made in the same instant as a commit is seen', () => {
  for (let i = 0; i < 15; i++) {
    const root = repo({ 'a.ts': 'a\n' }), was = run(root, 'rev-parse', 'HEAD^{tree}').trim()
    writeFileSync(join(root, 'a.ts'), 'b\n')
    assert.notEqual(snapshot(root), was)
  }
})
