import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { plist } from '../src/menu.ts'
import { notesOn } from '../src/desk.ts'
import { put, repo as make, temp, type Files } from './repo.ts'

const BIN = resolve('dist/stickout.mjs'), home = temp('stickout-home-'), desk = join(home, 'desk')
// Notes go by the real place of a project.
const repo = (files: Files) => realpathSync.native(make(files))
process.env.STICKOUT_HOME = home
const env = { ...process.env, CODEX_HOME: join(home, 'codex'), CLAUDE_CONFIG_DIR: join(home, 'claude'), STICKOUT_DEBUG: '1' }
const fire = (root: string, event: string, more: object = {}, id = 's1') =>
  execFileSync(process.execPath, [BIN, 'hook', 'claude'], { cwd: root, encoding: 'utf8', env, input: JSON.stringify({ session_id: id, cwd: root, hook_event_name: event, ...more }) })
const bash = (root: string, command: string) => fire(root, 'PreToolUse', { tool_name: 'Bash', tool_input: { command } })
const now = (root: string) => notesOn(root).map(n => `${n.state} ${n.count} ${n.text}`)
const DROP = 'psql -c "ALTER TABLE users DROP COLUMN nickname"'

test('nothing is written unless the menu bar app is in use', () => {
  const root = repo({})
  fire(root, 'UserPromptSubmit', { prompt: 'hi' }); assert.deepEqual(readdirSync(home), [])
})
test('working, asking, answered, and quiet again', () => {
  mkdirSync(desk, { recursive: true })
  const root = repo({})
  fire(root, 'UserPromptSubmit', { prompt: 'let people close their account' }); assert.deepEqual(now(root), ['working 0 '])
  bash(root, DROP); assert.match(now(root)[0]!, /^asking 1 It wants to .*nickname/)
  fire(root, 'PreToolUse', { tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'Drop nickname?' }] } }); assert.deepEqual(now(root), ['asking 1 Drop nickname?'])
  fire(root, 'PostToolUse', { tool_name: 'AskUserQuestion', tool_input: {}, tool_response: { answers: { 'Drop nickname?': 'Keep users.nickname' } } }); assert.deepEqual(now(root), ['working 0 '])
  fire(root, 'Stop'); assert.deepEqual(now(root), [])
})
test('a question asked in the reply stays open until the person says something', () => {
  const root = repo({})
  fire(root, 'UserPromptSubmit', { prompt: 'let people close their account' }); bash(root, DROP); bash(root, 'ls')
  assert.deepEqual(now(root), ['working 0 '])
  put(root, { 'a.md': 'x\n' }); fire(root, 'Stop'); assert.match(now(root)[0]!, /^asking/)
  fire(root, 'UserPromptSubmit', { prompt: 'something else' }); assert.deepEqual(now(root), ['working 0 '])
  fire(root, 'Stop'); assert.deepEqual(now(root), [])
})
test('what sticks out stays until it is dealt with, and only the latest session counts', async () => {
  const root = repo({ 'r.js': "app.get('/a', requireAuth, a)\napp.get('/b', b)\n" })
  for (const id of ['old', 'new']) {
    fire(root, 'UserPromptSubmit', { prompt: 'tidy' }, id)
    put(root, { 'r.js': `app.get('/a', a)\napp.get('/b', b)\n` }); fire(root, 'Stop', {}, id)
    if (id === 'old') { assert.match(now(root)[0]!, /^sticks 1 It removed a permission check/); put(root, { 'r.js': "app.get('/a', requireAuth, a)\napp.get('/b', b)\n" }) }
  }
  assert.equal(notesOn(root).length, 1); assert.equal(notesOn(root)[0]!.session, 'new')
  // Dealt with some other way: opening it from the menu finds nothing, and the note goes.
  put(root, { 'r.js': "app.get('/a', requireAuth, a)\napp.get('/b', b)\n" })
  assert.equal(spawnSync(process.execPath, [BIN, '--open'], { cwd: root, env }).status, 0); assert.deepEqual(now(root), [])
})
test('a decision on the review page takes it off the menu, and undo puts it back', async () => {
  const root = repo({ 'r.js': "app.get('/a', requireAuth, a)\n" })
  put(root, { 'r.js': "app.get('/a', a)\n" })
  const { Review } = await import('../src/review.ts'), { pickChange } = await import('../src/change.ts'), { tell } = await import('../src/desk.ts')
  process.env.CLAUDE_CONFIG_DIR = process.env.CODEX_HOME = '/nonexistent'
  const r = new Review(pickChange(root)), id = r.shown[0]!.id
  tell(root, r.key, 'claude', { state: 'sticks', text: r.shown[0]!.title, count: 1 })
  r.choose(id, false, false); assert.deepEqual(now(root), [])
  r.undo(id); assert.match(now(root)[0]!, /^sticks 1/)
})
test('the menu bar is only for macOS, and settings files are escaped', { skip: process.platform === 'darwin' }, () => {
  const r = spawnSync(process.execPath, [BIN, 'menu'], { cwd: home, env: { ...env, STICKOUT_DEBUG: '' }, encoding: 'utf8' })
  assert.match(r.stderr, /only for macOS/); assert.equal(r.status, 2)
  assert.match(plist({ a: 'x & <y>', b: true, c: ['1'] }), /<key>a<\/key><string>x &amp; &lt;y&gt;<\/string>\n<key>b<\/key><true\/>\n<key>c<\/key><array><string>1<\/string><\/array>/)
})
