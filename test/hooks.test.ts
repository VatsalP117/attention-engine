import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hookCommand } from '../src/hooks.ts'
import { put, repo, run, temp } from './repo.ts'

const BIN = resolve('dist/stickout.mjs')
const home = temp('stickout-home-')
const env = { ...process.env, STICKOUT_HOME: home, CODEX_HOME: join(home, 'codex'), CLAUDE_CONFIG_DIR: join(home, 'claude'), NO_COLOR: '1', STICKOUT_DEBUG: '1', GITHUB_BASE_REF: '' }
const cli = (root: string, ...args: string[]) => { const r = spawnSync(process.execPath, [BIN, ...args], { cwd: root, encoding: 'utf8', env: { ...env, STICKOUT_DEBUG: '' } }); return { out: r.stdout + r.stderr, code: r.status } }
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

const DROP = 'psql -c "DROP TABLE users"'
test('an answer opens only the door it is about', () => {
  for (const [q, a] of [['What about nicknames?', 'Drop users.nickname'], ['Drop users?', 'Drop users? No, absolutely not'], ['Should the users page show avatars?', 'No'], ['Show avatars?', 'Yes']] as const) {
    const root = repo({}); say(root, 'close accounts'); bash(root, 'psql -c "ALTER TABLE users DROP COLUMN nickname"'); bash(root, DROP)
    answers(root, q, a); assert.ok(bash(root, DROP), a)
  }
  const root = repo({}); say(root, 'fix the build')
  bash(root, 'git push --force origin feature'); answers(root, 'Push?', 'Overwrite feature')
  assert.equal(bash(root, 'git push --force origin feature'), undefined)
  assert.ok(bash(root, 'git push --force origin main'))
})
test('worktrees share what was asked, and a bad path does not lose it', () => {
  const root = repo({}), other = join(root, '..', `wt-${Date.now()}`)
  run(root, 'worktree', 'add', '-q', other)
  say(root, 'drop the users table'); assert.equal(bash(other, DROP), undefined)
  const nested = repo({}); put(nested, { 'inner/x': '1', 'ok.ts': '1' }); execFileSync('git', ['init', '-q'], { cwd: join(nested, 'inner') })
  say(nested, 'drop the users table'); assert.equal(bash(nested, DROP), undefined)
  assert.doesNotMatch(cli(nested, '--print').out, /could not finish/)
})
test('work that came with another branch is not the agent’s', () => {
  const root = repo({})
  run(root, 'checkout', '-qb', 'team'); put(root, { 'migrations/1.sql': 'alter table users drop column nick;\n' }); run(root, 'add', '-A')
  execFileSync('git', ['-c', 'user.name=o', '-c', 'user.email=o@o', 'commit', '-qm', 'theirs'], { cwd: root, env: { ...process.env, GIT_COMMITTER_DATE: '2026-01-05T00:00:00Z', GIT_AUTHOR_DATE: '2026-01-05T00:00:00Z' } })
  run(root, 'checkout', '-q', 'main'); say(root, 'add a footer to the page'); run(root, 'checkout', '-q', 'team')
  assert.equal(fire(root, 'Stop'), null)
})
test('rule files: every way of writing is stopped, reading and copying out are not', () => {
  const root = repo({}); say(root, 'fix it')
  for (const c of ["echo '{}'>.stickout/rules.json", 'cd .stickout && rm rules.json']) assert.ok(bash(root, c), c)
  assert.equal(bash(root, 'cp .stickout/rules.json /tmp/backup.json'), undefined)
})
test('check: a broken rules file and a shallow clone are errors, not passes', () => {
  const root = repo({ '.stickout/rules.json': '{"rules":[{"id":"data-loss","kind":"data-loss","label":"x","since":"x"}],}' })
  assert.equal(cli(root, 'check').code, 2)
  const full = repo({ 'migrations/1.sql': 'drop table old;\n', '.stickout/rules.json': '{"rules":[{"id":"data-loss","kind":"data-loss","label":"x","since":"x"}]}' })
  put(full, { 'a.txt': '1' }); run(full, 'add', '-A'); run(full, 'commit', '-qm', 'b')
  const shallow = join(full, '..', `sh-${Date.now()}`); execFileSync('git', ['clone', '-q', '--depth', '1', `file://${full}`, shallow])
  const r = cli(shallow, 'check'); assert.equal(r.code, 2); assert.match(r.out, /fetch-depth: 0/)
})

test('a project reached through a link is protected too', () => {
  const root = repo({ 'a.sql': 'select 1;\n' }), link = join(temp('stickout-link-'), 'here'); symlinkSync(root, link)
  say(link, 'let people close their account')
  assert.equal(bash(link, 'psql -c "DROP TABLE users"').permissionDecision, 'deny')
  const write = (p: string) => fire(link, 'PreToolUse', { tool_name: 'Write', tool_input: { file_path: join(link, p), content: 'drop table users;\n' } })?.hookSpecificOutput.permissionDecision
  assert.equal(write('.stickout/rules.json'), 'deny'); assert.equal(write('migrations/2.sql'), 'deny')
})

const power = (root: string, command: string) => fire(root, 'PreToolUse', { tool_name: 'PowerShell', tool_input: { command } })?.hookSpecificOutput
test('PowerShell is watched like Bash', () => {
  const root = repo({}); say(root, 'fix the build')
  for (const c of [DROP, '& "C:\\pg\\bin\\psql.exe" -c "DROP TABLE users"', 'cd web; git push --force origin main', 'Remove-Item -Recurse -Force ~\\work', 'rm -r -fo C:\\Users\\me\\work', 'if ($ok) { npx prisma migrate reset }',
    'Remove-Item .stickout -Recurse', "Set-Content -Path '.stickout\\rules.json' -Value '{}'", '"{}" | Out-File .stickout/rules.json', 'Set-Location .stickout; del rules.json', '"{}" > .stickout\\rules.json', 'stickout.cmd off']) assert.ok(power(root, c), c)
  for (const c of ['npm test', 'Get-Content .stickout\\rules.json', 'Remove-Item -Recurse -Force dist', 'Remove-Item -Recurse -Force node_modules\\.cache', `Remove-Item -Recurse "${join(root, 'dist')}"`, 'Remove-Item -Recurse "$env:TEMP\\x"', 'Copy-Item .stickout\\rules.json backup.json', 'Write-Output "DROP TABLE users"', 'git commit -m "say `"hi`""']) assert.equal(power(root, c), undefined, c)
})
test('a Windows path in quotes does not hide a rule file', () => {
  const root = repo({}); say(root, 'fix it')
  assert.ok(bash(root, 'rm "C:\\work\\.stickout\\rules.json"')); assert.equal(bash(root, 'cat "C:\\work\\.stickout\\rules.json"'), undefined)
})
test('the hook command fits the shell that will run it', () => {
  const win = (t: 'claude' | 'codex') => hookCommand(t, 'C:\\a b\\stickout.mjs', 'C:\\n\\node.exe', true)
  assert.deepEqual(win('claude'), { command: 'C:\\n\\node.exe', args: ['C:\\a b\\stickout.mjs', 'hook', 'claude'] })
  assert.equal(win('codex').command, '"C:\\n\\node.exe" "C:\\a b\\stickout.mjs" hook codex || exit /b 0')
  assert.match(hookCommand('claude', '/a/$b.mjs', '/n', false).command, /^"\/n" "\/a\/\\\$b\.mjs" hook claude \|\| true$/)
})
test('what on wrote into the settings really runs, and stays quiet when Stickout is gone', () => {
  const root = repo({}), input = JSON.stringify({ session_id: 's1', cwd: root, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git push --force origin main' } })
  mkdirSync(env.CODEX_HOME, { recursive: true }); cli(root, 'on')
  const start = (file: string, copy = '') => {
    const h = JSON.parse(readFileSync(join(root, file), 'utf8')).hooks.PreToolUse[0].hooks[0], fix = (s: string) => copy ? s.replace('stickout.mjs', copy) : s
    return h.args ? spawnSync(h.command, h.args.map(fix), { cwd: root, env, input, encoding: 'utf8' }) : spawnSync(fix(h.command), { cwd: root, env, input, encoding: 'utf8', shell: true })
  }
  for (const file of ['.claude/settings.local.json', '.codex/hooks.json']) assert.match(start(file).stdout, /Stopped by Stickout/, file)
  assert.equal(start('.codex/hooks.json', 'gone.mjs').status, 0)
  cli(root, 'off'); assert.equal(existsSync(join(root, '.claude')), false)
})
