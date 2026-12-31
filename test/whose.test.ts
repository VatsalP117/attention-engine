import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pickChange } from '../src/change.ts'
import { put, repo, run, temp } from './repo.ts'

const wait = (ms: number) => new Promise(ok => setTimeout(ok, ms))
/** A Claude session in this repository that began at a moment. */
function session(root: string, at: number, edited: string[]) {
  const home = temp('stickout-claude-'), dir = join(home, 'projects', root.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(dir, { recursive: true })
  const row = (type: string, content: unknown, t: number) => JSON.stringify({ type, sessionId: 's', cwd: root, timestamp: new Date(t).toISOString(), message: { content } })
  writeFileSync(join(dir, 's.jsonl'), [row('user', 'Please tidy the page', at), ...edited.map(p => row('assistant', [{ type: 'tool_use', id: p, name: 'Edit', input: { file_path: join(root, p) } }], at + 1))].join('\n') + '\n')
  process.env.CLAUDE_CONFIG_DIR = home; process.env.CODEX_HOME = '/nonexistent'
}
const paths = (root: string) => pickChange(root).change.files.map(f => f.path).sort()
const past = (root: string) => { run(root, 'config', 'user.email', 't@t'); run(root, 'commit', '--amend', '-q', '--no-edit', '--date=2020-01-01T00:00:00Z'); process.env.GIT_COMMITTER_DATE = '2020-01-01T00:00:00Z'; run(root, 'commit', '--amend', '-q', '--no-edit'); delete process.env.GIT_COMMITTER_DATE }

test('work that was there before the session is not the agent’s', async () => {
  const root = repo({ 'mine.ts': 'a\n', 'both.ts': 'a\n', 'gone/x.ts': 'a\n', 'gone/y.ts': 'a\n', 'late/x.ts': 'a\n', 'late/y.ts': 'a\n' }); past(root)
  put(root, { 'mine.ts': 'b\n', 'both.ts': 'b\n', 'new.ts': 'n\n', 'gone/x.ts': null })
  await wait(1100); const at = Date.now(); await wait(1100)
  put(root, { 'both.ts': 'c\n', 'agent.ts': 'x\n', 'late/x.ts': null })
  session(root, at, ['both.ts'])
  assert.deepEqual(paths(root), ['agent.ts', 'both.ts', 'late/x.ts'])
  assert.match(pickChange(root).since, /leaving out 3 files/)
  // Committing it all together does not make it the agent's either.
  run(root, 'add', '-A'); run(root, 'commit', '-qm', 'all')
  assert.deepEqual(paths(root), ['agent.ts', 'both.ts', 'late/x.ts'])
})

test('commits pulled in from others are not the agent’s, but its own and shared files are', async () => {
  const root = repo({ 'a.ts': 'a\n', 'shared.ts': 'a\n', 'dirty.ts': 'a\n' }); past(root)
  const other = temp('stickout-other-'); rmSync(other, { recursive: true }); run(root, 'clone', '-q', root, other)
  await wait(1100); const at = Date.now(); await wait(1100)
  put(root, { 'a.ts': 'mine\n', 'shared.ts': 'mine\n' }); run(root, 'commit', '-qam', 'agent')
  const as = (who: string) => ['-c', `user.name=${who}`, '-c', `user.email=${who}@x`]
  put(other, { 'theirs.ts': 'x\n', 'dirty.ts': 'x\n' }); run(other, 'add', '-A'); run(other, ...as('ann'), 'commit', '-qm', 'ann')
  run(root, 'pull', '-q', '--no-rebase', '--no-edit', other, 'main')
  put(root, { 'shared.ts': 'theirs\n' }); run(root, ...as('claude'), 'commit', '-qam', 'made here under another name')
  put(root, { 'dirty.ts': 'y\n' })
  session(root, at, ['a.ts'])
  assert.deepEqual(paths(root), ['a.ts', 'dirty.ts', 'shared.ts'])
})
