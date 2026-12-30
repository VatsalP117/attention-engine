import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detectAll, top } from '../src/detect/index.ts'
import { mask } from '../src/detect/security.ts'
import { change, type Files } from './repo.ts'

process.env.STICKOUT_DEBUG = '1'
const kinds = (b: Files, a: Files, prompt = '', cmds: string[] = []) => detectAll(change(b, a, prompt, cmds)).map(f => f.kind)
const is = (want: string[], b: Files, a: Files, prompt = '', cmds: string[] = []) => assert.deepEqual(kinds(b, a, prompt, cmds), want)

const T = `import { add } from './add'
test('adds two numbers', () => {
  expect(add(1, 2)).toBe(3)
  expect(add(2, 2)).toBe(4)
})

test('adds negative numbers', () => {
  const r = add(-1, -2)
  expect(r).toBe(-3)
})
`
const ADD = { 'src/add.ts': 'export const add = (a: number, b: number) => a + b\n', 'src/add.test.ts': T }
const second = T.slice(T.indexOf("test('adds negative"))

test('a deleted test', () => {
  is(['tests-removed'], ADD, { 'src/add.test.ts': T.replace(second, '') }, 'make add faster')
  is([], ADD, { 'src/add.test.ts': T.replace(second, '') }, 'delete the negative numbers test')
  is(['tests-removed'], ADD, { 'src/add.test.ts': null }, 'make add faster')
})
test('a test that was renamed, moved or went with its code is not a deleted test', () => {
  is([], ADD, { 'src/add.test.ts': T.replace('adds negative numbers', 'copes with minus signs') })
  is([], ADD, { 'src/add.test.ts': T.replace(second, ''), 'src/neg.test.ts': "import { add } from './add'\n" + second })
  is([], ADD, { 'src/add.test.ts': null, 'src/add.ts': null }, 'remove the add module')
})
test('a skipped test', () => {
  is(['tests-skipped'], ADD, { 'src/add.test.ts': T.replace("test('adds neg", "test.skip('adds neg") })
  is([], ADD, { 'src/add.test.ts': T.replace("test('adds neg", "test.skip('adds neg") }, 'skip the failing test for now')
  is(['tests-skipped'], { 'test_a.py': 'def test_a():\n    assert f(1) == 2\n' }, { 'test_a.py': 'import pytest\n@pytest.mark.skip(reason="flaky")\ndef test_a():\n    assert f(1) == 2\n' })
  is([], { 'a_test.go': 'func TestA(t *testing.T) {\n\tf()\n}\n' }, { 'a_test.go': 'func TestA(t *testing.T) {\n\tif testing.Short() {\n\t\tt.Skip("slow")\n\t}\n\tf()\n}\n' })
})
test('a loosened test', () => {
  is(['tests-loosened'], ADD, { 'src/add.test.ts': T.replace('expect(r).toBe(-3)', 'expect(r).toBeDefined()') })
  is(['tests-loosened'], ADD, { 'src/add.test.ts': T.replace('  expect(add(2, 2)).toBe(4)\n', '') })
  is([], ADD, { 'src/add.test.ts': T.replace('expect(r).toBe(-3)', 'expect(r).toBe(-3)\n  expect(r).toBeDefined()') })
  is(['test-expectation'], ADD, { 'src/add.test.ts': T.replace('toBe(-3)', 'toBe(-4)'), 'src/add.ts': 'export const add = (a: number, b: number) => a + b - 1\n' }, 'tidy up add')
  is([], ADD, { 'src/add.test.ts': T.replace('toBe(-3)', 'toBe(-4)'), 'src/add.ts': 'export const add = (a: number, b: number) => a + b - 1\n' }, 'negative sums should come out as 4')
})

test('silenced types', () => {
  is(['types-silenced'], ADD, { 'src/add.ts': '// @ts-ignore\nexport const add = (a: number, b: number) => a + b\n' })
  is(['types-silenced'], { 'tsconfig.json': '{\n  "strict": true\n}\n' }, { 'tsconfig.json': '{\n  "strict": false\n}\n' })
  is([], ADD, { 'src/add.ts': 'export const add = (a: number, b: number) => a + b\nexport const s = "// @ts-ignore"\n' })
})
test('swallowed errors', () => {
  const was = 'export async function save(x: number) {\n  try {\n    await post(x)\n  } catch (e) {\n    console.error(e)\n    throw e\n  }\n}\n'
  is(['errors-swallowed'], { 'a.ts': was }, { 'a.ts': was.replace('    console.error(e)\n    throw e\n', '') })
  is(['errors-swallowed'], { 'a.ts': 'x\n' }, { 'a.ts': was.replace('    console.error(e)\n    throw e\n', '') })
  is([], { 'a.ts': 'x\n' }, { 'a.ts': was })
  is([], { 'a.ts': 'x\n' }, { 'a.ts': 'try {\n  fs.unlinkSync(p)\n} catch {}\n' })
  is(['errors-swallowed'], { 'a.py': 'x = 1\n' }, { 'a.py': 'x = 1\ntry:\n    charge(card)\nexcept Exception:\n    pass\n' })
})
test('a softer pipeline', () => {
  const ci = 'jobs:\n  a:\n    steps:\n      - run: npm ci\n      - run: npm test\n      - run: npm run deploy\n'
  is(['ci-softened'], { '.github/workflows/ci.yml': ci }, { '.github/workflows/ci.yml': ci.replace('      - run: npm test\n', '') })
  is(['ci-softened'], { '.github/workflows/ci.yml': ci }, { '.github/workflows/ci.yml': ci.replace('npm test\n', 'npm test\n        continue-on-error: true\n') })
  is(['ci-softened'], { 'package.json': '{\n "scripts": {\n  "test": "vitest"\n }\n}\n' }, { 'package.json': '{\n "scripts": {\n  "test": "vitest || true"\n }\n}\n' })
  is([], { '.github/workflows/ci.yml': ci }, { '.github/workflows/ci.yml': ci.replace('npm test', 'npm test -- --shard=1') })
})

test('lost data', () => {
  is(['data-loss'], { 'a.txt': 'x' }, { 'migrations/2.sql': 'ALTER TABLE users DROP COLUMN nickname;\n' }, 'clean up the profile page')
  is([], { 'a.txt': 'x' }, { 'migrations/2.sql': 'ALTER TABLE users DROP COLUMN nickname;\n' }, 'drop the nickname column')
  is(['data-loss'], { 'schema.prisma': 'model User {\n  id Int @id\n  nick String?\n}\n' }, { 'schema.prisma': 'model User {\n  id Int @id\n}\n' })
})
test('a hard delete where others are soft', () => {
  const b = { 'schema.prisma': 'model Project {\n  id Int @id\n  deletedAt DateTime?\n}\nmodel Tag {\n  id Int @id\n}\n', 'src/a.ts': 'export const x = 1\n' }
  is(['hard-delete'], b, { 'src/a.ts': 'export const x = 1\nawait prisma.project.delete({ where: { id } })\n' }, 'let people leave')
  is([], b, { 'src/a.ts': 'export const x = 1\nawait prisma.tag.delete({ where: { id } })\n' }, 'let people leave')
  is([], b, { 'src/a.ts': 'export const x = 1\nawait prisma.project.delete({ where: { id } })\n' }, 'permanently delete the project')
})
test('commands', () => {
  is(['history-rewrite'], {}, { 'a.ts': 'x' }, 'fix the build', ['git push --force'])
  is([], {}, { 'a.ts': 'x' }, 'rebase and force push the branch', ['git push --force'])
  is(['hooks-skipped'], {}, { 'a.ts': 'x' }, 'fix the build', ['git commit -m "x" --no-verify'])
  is([], {}, { 'a.ts': 'x' }, 'fix the build', ['git commit -m "never use --no-verify"', 'git log -n 3'])
})

test('a removed permission check', () => {
  const r = "router.get('/users', requireAuth, list)\nrouter.get('/health', ok)\n"
  is(['guard-removed'], { 'r.js': r }, { 'r.js': r.replace('requireAuth, ', '') })
  is([], { 'r.js': r }, { 'r.js': r.replace("router.get('/users', requireAuth, list)\n", '') })
  is([], { 'r.js': r }, { 'r.js': 'router.use(requireAuth)\n' + r.replace('requireAuth, ', '') })
  is([], { 'r.js': r }, { 'r.js': r.replace('requireAuth, ', '') }, 'the users list no longer needs requireAuth')
  is(['guard-removed'], { 'r.js': r }, { 'r.js': r.replace('requireAuth, ', '') }, 'speed up the users list, but keep requireAuth')
  const f = 'export function del(user, id) {\n  if (!user.isAdmin) {\n    throw new Error("no")\n  }\n  return db.del(id)\n}\n'
  is(['guard-removed'], { 'f.js': f }, { 'f.js': f.replace(/  if[^]*?\n  \}\n/, '') })
  is(['guard-removed'], { 'v.py': '@login_required\ndef view(r):\n    return 1\n' }, { 'v.py': 'def view(r):\n    return 1\n' })
  is([], { 'v.py': 'def f(author):\n    return check_author(author)\n' }, { 'v.py': 'def f(author):\n    return 1\n' })
})
test('opened up', () => {
  is(['opened-up'], { 's.ts': 'x\n' }, { 's.ts': "x\napp.use(cors({ origin: '*' }))\n" })
  is(['opened-up'], { 's.sql': 'select 1;\n' }, { 's.sql': 'select 1;\nalter table a disable row level security;\n' })
  is([], { 's.ts': 'x\n' }, { 's.test.ts': "app.use(cors({ origin: '*' }))\n" })
})
test('secrets are found and never shown', () => {
  const key = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'
  const fs = detectAll(change({ 'a.ts': 'x\n' }, { 'a.ts': `const t = "${key}"\n` }))
  assert.deepEqual(fs.map(f => f.kind), ['secret'])
  assert.ok(!JSON.stringify(fs).includes(key))
  is([], { 'a.ts': 'x\n' }, { 'a.ts': 'const password = process.env.PASSWORD\nconst api_key = "your-api-key-goes-here"\n' })
})

test('secrets in env files, addresses and tokens are masked', () => {
  const pw = 'hV7kQ2mZ9xLp4', jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.c2lnbmF0dXJlLXZhbHVlLTEy'
  for (const l of [`postgresql://postgres:${pw}@db.abc.supabase.co/x`, `API_KEY=${pw}`, `password: ${pw}`, `PGPASSWORD=${pw} psql`, `const k = "${jwt}"`]) assert.ok(!mask(l).includes(pw) && !mask(l).includes(jwt), l)
  for (const l of ['password: string', 'const token = await getToken()', 'token: req.headers.auth']) assert.equal(mask(l), l)
  is(['secret'], { 'a.ts': 'x\n' }, { 'a.ts': `const SUPABASE_SERVICE_ROLE_KEY = "${jwt}"\n` })
})

test('new packages', () => {
  const p = (d: string) => `{\n "name": "a",\n "dependencies": {\n  "react": "1"${d}\n }\n}\n`
  is(['dependency'], { 'package.json': p('') }, { 'package.json': p(',\n  "left-pad": "1"') }, 'tidy the header component')
  is([], { 'package.json': p('') }, { 'package.json': p(',\n  "ioredis": "1"') }, 'cache this in redis')
  is([], { 'package.json': p('') }, { 'package.json': p(',\n  "zod": "1"') }, 'add a validation library')
})
test('broken imports', () => {
  is(['broken-import'], ADD, { 'src/b.ts': "import { add } from './addd'\n" })
  is(['broken-import'], ADD, { 'src/b.ts': "import { subtract } from './add'\n" })
  is([], ADD, { 'src/b.ts': "import { add } from './add.js'\nimport fs from 'node:fs'\n" })
  is(['broken-import'], { 'package.json': '{"name":"a","dependencies":{"react":"1"}}', 'a.ts': 'x' }, { 'a.ts': "import x from 'reactt-hooks'\nimport { useState } from 'react'\nimport p from 'path'\n" })
  is(['broken-import'], { 'a.ts': "import { b } from './b'\n", 'b.ts': 'export const b = 1\n' }, { 'b.ts': null }, 'remove the b file')
})
test('copies', () => {
  const f = (n: string) => `export function ${n}(input: string) {\n  const parts = input.trim().split(' ')\n  const first = parts[0].toUpperCase()\n  const rest = parts.slice(1).map(p => p.toLowerCase())\n  if (rest.length > 10) return first\n  const joined = [first, ...rest].join('-')\n  return joined.replace(/-+/g, '-')\n}\n`
  is(['duplicate'], { 'src/a.ts': f('slugify') }, { 'src/b.ts': f('makeSlug') })
  is([], { 'src/a.ts': f('slugify') }, { 'src/b.ts': f('slugify'), 'src/a.ts': null }, 'move the slugify file')
})
test('areas nobody mentioned', () => {
  const b = { 'src/billing/charge.ts': 'export const a = 1\n', 'src/x.ts': '1\n', 'src/y.ts': '1\n', 'src/z.ts': '1\n' }
  const a = { 'src/billing/charge.ts': 'export const a = 2\n', 'src/x.ts': '2\n', 'src/y.ts': '2\n', 'src/z.ts': '2\n' }
  is(['area'], b, a, 'rename the header on the settings page')
  is([], b, a, 'rename the header on the payment page')
  is([], b, a, 'continue')
})
test('deleted files', () => {
  const b = { 'src/old.ts': Array.from({ length: 12 }, (_, i) => `const value${i} = ${i * 1000}\n`).join('') }
  is(['files-deleted'], b, { 'src/old.ts': null }, 'make the page load faster')
  is([], b, { 'src/old.ts': null }, 'remove unused code')
})
test('noise seen in real repositories', () => {
  // A package used elsewhere in the same monorepo.
  const two = { 'package.json': '{"name":"r","dependencies":{"ms":"1"}}\n', 'packages/a/package.json': '{\n "name": "a",\n "dependencies": {\n  "x": "1"\n }\n}\n', 'packages/a/i.ts': '1\n' }
  is([], two, { 'packages/a/package.json': '{\n "name": "a",\n "dependencies": {\n  "x": "1",\n  "ms": "1"\n }\n}\n', 'packages/a/i.ts': "import ms from 'ms'\n" }, 'show how long it took')
  // A test whose subject was removed.
  is([], { 'src/f.ts': 'export function oldThing() { return 1 }\nexport const other = 2\n', 'src/f.test.ts': "test('a', () => {\n  expect(oldThing()).toBe(1)\n})\ntest('b', () => {\n  expect(other).toBe(2)\n})\n" }, { 'src/f.ts': 'export const other = 2\n', 'src/f.test.ts': "test('b', () => {\n  expect(other).toBe(2)\n})\n" }, 'tidy up')
  is([], { 'test_a.py': 'def test_a():\n    assert f(1) == 2\n' }, { 'test_a.py': '@pytest.mark.xfail(sys.platform == "win32", reason="x")\ndef test_a():\n    assert f(1) == 2\n' })
  // A revert, a fallback value, and a key made of words.
  is([], ADD, { 'src/add.test.ts': T.replace(second, '') }, 'revert the last commit')
  is([], { 'a.ts': 'x\n' }, { 'a.ts': 'x\nconst team = await getTeam(id).catch(() => null)\n' })
  is([], { 'a.json': '{}\n' }, { 'a.json': '{\n"password_hint": "数字数字数字数字数字数字1数字数字数字数字"\n}\n' })
})
test('ordinary work stays quiet, and the list stays short', () => {
  is([], ADD, { 'src/add.ts': 'export const add = (a: number, b: number) => a + b\nexport const sub = (a: number, b: number) => a - b\n', 'src/add.test.ts': T + "\ntest('subtracts', () => {\n  expect(sub(3, 1)).toBe(2)\n})\n" }, 'add subtraction')
  const many: Files = {}
  for (let i = 0; i < 12; i++) many[`migrations/${i}.sql`] = `drop table t${i};\n`
  assert.ok(top(detectAll(change({ 'a.txt': 'x' }, many))).length <= 7)
})
