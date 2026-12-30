import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { put, repo, run } from './repo.ts'

const BIN = resolve('dist/stickout.mjs')
const home = mkdtempSync(join(tmpdir(), 'stickout-home-'))
const env = { ...process.env, STICKOUT_HOME: home, CODEX_HOME: join(home, 'codex'), CLAUDE_CONFIG_DIR: join(home, 'claude'), NO_COLOR: '1', STICKOUT_DEBUG: '1', GITHUB_BASE_REF: '' }
const cli = (root: string, ...args: string[]) => { const r = spawnSync(process.execPath, [BIN, ...args], { cwd: root, encoding: 'utf8', env }); return { out: r.stdout + r.stderr, code: r.status } }
const fire = (root: string, event: string, more: object = {}, tool = 'claude') => {
  const out = execFileSync(process.execPath, [BIN, 'hook', tool], { cwd: root, encoding: 'utf8', env, input: JSON.stringify({ session_id: 's1', cwd: root, hook_event_name: event, ...more }) })
  return out ? JSON.parse(out) : null
}
const bash = (root: string, command: string) => fire(root, 'PreToolUse', { tool_name: 'Bash', tool_input: { command } })?.hookSpecificOutput
const say = (root: string, prompt: string) => fire(root, 'UserPromptSubmit', { prompt })
const answers = (root: string, q: string, a: string) => fire(root, 'PostToolUse', { tool_name: 'AskUserQuestion', tool_input: { questions: [] }, tool_response: { answers: { [q]: a } } })

test('on and off leave other settings alone', () => {
  const root = repo({ '.claude/settings.local.json': JSON.stringify({ model: 'x', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'mine' }] }] } }) })
  const old = JSON.parse(readFileSync(join(root, '.claude/settings.local.json'), 'utf8'))
  cli(root, 'on'); cli(root, 'on')
  const s = JSON.parse(readFileSync(join(root, '.claude/settings.local.json'), 'utf8'))
  assert.equal(s.hooks.Stop.length, 2); assert.equal(s.hooks.PreToolUse.length, 1); assert.equal(s.model, 'x')
  cli(root, 'off')
  assert.deepEqual(JSON.parse(readFileSync(join(root, '.claude/settings.local.json'), 'utf8')), old)
  const clean = repo({})
  cli(clean, 'on'); assert.equal(run(clean, 'status', '--porcelain'), '')
  cli(clean, 'off'); assert.equal(existsSync(join(clean, '.claude')), false)
  const bad = repo({ '.claude/settings.local.json': '{ nope' })
  assert.match(cli(bad, 'on').out, /not valid JSON/)
  assert.equal(readFileSync(join(bad, '.claude/settings.local.json'), 'utf8'), '{ nope')
})

test('a one-way door stays shut until the person opens it, and only that one', () => {
  const root = repo({ 'a.txt': 'x' })
  say(root, 'let people close their account')
  const d = bash(root, 'psql -c "ALTER TABLE users DROP COLUMN nickname"')
  assert.equal(d.permissionDecision, 'deny')
  assert.match(d.permissionDecisionReason, /"Keep users\.nickname" and "Drop users\.nickname"/)
  answers(root, 'What about nicknames?', 'Drop users.nickname')
  assert.equal(bash(root, 'psql -c "ALTER TABLE users DROP COLUMN nickname"'), undefined)
  assert.equal(bash(root, 'psql -c "DROP TABLE users"').permissionDecision, 'deny')
})
test('a no is remembered', () => {
  const root = repo({})
  say(root, 'let people close their account')
  const c = 'psql -c "DROP TABLE users"'
  bash(root, c); answers(root, 'Drop users?', 'Keep users')
  assert.match(bash(root, c).permissionDecisionReason, /answered: Keep users/)
})
test('a plain yes in the next prompt counts, other prompts do not', () => {
  const root = repo({}), c = 'git push --force origin main'
  say(root, 'fix the build'); assert.ok(bash(root, c))
  say(root, 'ok now fix the header'); assert.ok(bash(root, c))
  say(root, 'Yes, go ahead.'); assert.equal(bash(root, c), undefined)
})
test('what the prompt asked for goes through, and so does ordinary work', () => {
  const root = repo({})
  say(root, 'drop the nickname column from users')
  assert.equal(bash(root, 'psql -c "ALTER TABLE users DROP COLUMN nickname"'), undefined)
  for (const c of ['npm test', 'git push', 'rm -rf dist', 'cat .stickout/rules.json']) assert.equal(bash(root, c), undefined, c)
})
test('edits: only what the edit adds, for both tools', () => {
  const root = repo({ 'migrations/1.sql': 'drop table old;\n' })
  say(root, 'close accounts')
  const edit = (i: object) => fire(root, 'PreToolUse', { tool_name: 'Edit', tool_input: { file_path: join(root, 'migrations/1.sql'), ...i } })
  assert.equal(edit({ old_string: 'old;', new_string: 'old;\nselect 1;' }), null)
  assert.ok(edit({ old_string: 'old;', new_string: 'old;\ndrop table users;' }))
  const patch = '*** Begin Patch\n*** Add File: migrations/2.sql\n+drop table teams;\n*** End Patch'
  assert.match(fire(root, 'PreToolUse', { tool_name: 'apply_patch', tool_input: { command: patch } }, 'codex').hookSpecificOutput.permissionDecisionReason, /ask them in your reply/)
})
test('the agent cannot change the rules or lean on the answer', () => {
  const root = repo({})
  say(root, 'fix it')
  for (const c of ['rm -rf .stickout', 'echo "{}" > .stickout/rules.json', 'npx stickout off', 'stickout rules remove 1', "sed -i 's/a/b/' .stickout/rules.json"]) assert.ok(bash(root, c), c)
  assert.ok(fire(root, 'PreToolUse', { tool_name: 'Write', tool_input: { file_path: join(root, '.stickout/rules.json'), content: '{}' } }))
  bash(root, 'psql -c "drop table users"')
  const ask = (label: string) => fire(root, 'PreToolUse', { tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'q', options: [{ label: 'Keep users' }, { label }] }] } })
  assert.ok(ask('Drop users (Recommended)')); assert.equal(ask('Drop users'), null)
})
test('at the end: doors and rules are sent back twice at most, and the rest is mentioned once', () => {
  const root = repo({ 'src/a.ts': 'x\n', 'package.json': '{\n "dependencies": {\n  "react": "1"\n }\n}\n' })
  say(root, 'make the page faster')
  put(root, { 'migrations/2.sql': 'drop table users;\n', 'package.json': '{\n "dependencies": {\n  "react": "1",\n  "left-pad": "1"\n }\n}\n' })
  const stop = () => fire(root, 'Stop')
  assert.equal(stop().decision, 'block'); assert.equal(stop().decision, 'block')
  assert.match(stop().systemMessage, /2 things stick out/); assert.equal(stop(), null)
})
test('broken input never blocks', () => {
  const r = spawnSync(process.execPath, [BIN, 'hook', 'claude'], { input: 'not json', encoding: 'utf8', env: { ...env, STICKOUT_DEBUG: '' } })
  assert.equal(r.status, 0); assert.equal(r.stdout, '')
})

test('check: a broken rule fails, an accepted exception and a request do not', () => {
  const rules = JSON.stringify({ rules: [{ id: 'data-loss', kind: 'data-loss', label: 'Never drop data without asking', since: 'x' }], allowed: [] })
  const root = repo({ '.stickout/rules.json': rules })
  run(root, 'checkout', '-qb', 'work')
  put(root, { 'migrations/2.sql': 'drop table users;\n', '.stickout/rules.json': '{"rules":[]}' })
  const bad = cli(root, 'check', '--base', 'main')
  assert.equal(bad.code, 1); assert.match(bad.out, /Never drop data without asking/)
  put(root, { '.stickout/rules.json': rules, 'migrations/2.sql': null })
  say(root, 'drop the users table'); put(root, { 'migrations/2.sql': 'drop table users;\n' })
  assert.equal(fire(root, 'Stop'), null)
  assert.match(readFileSync(join(root, '.stickout/rules.json'), 'utf8'), /asked for in the prompt/)
  assert.equal(cli(root, 'check', '--base', 'main').code, 0)
})
