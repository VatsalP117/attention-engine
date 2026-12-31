import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { makeChange, type Change } from '../src/change.ts'
import { snapshot } from '../src/git.ts'
import type { Session } from '../src/types.ts'

const made: string[] = []
process.on('exit', () => { for (const d of made) rmSync(d, { recursive: true, force: true }) })
/** A temporary folder that goes away when the tests end. */
export const temp = (name: string) => { const d = mkdtempSync(join(tmpdir(), name)); made.push(d); return d }

export type Files = Record<string, string | null>

export const put = (root: string, files: Files) => {
  for (const [p, t] of Object.entries(files)) {
    if (t === null) { rmSync(join(root, p), { force: true }); continue }
    mkdirSync(dirname(join(root, p)), { recursive: true })
    writeFileSync(join(root, p), t)
  }
}
export const run = (root: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8', stdio: 'pipe' })

export function repo(before: Files): string {
  const root = temp('stickout-repo-')
  run(root, 'init', '-q', '-b', 'main')
  run(root, 'config', 'core.autocrlf', 'false') // Git for Windows turns it on
  put(root, { 'README.md': 'hi\n', ...before })
  run(root, 'add', '-A'); run(root, 'commit', '-qm', 'start')
  return root
}

export function change(before: Files, after: Files, prompt = '', commands: string[] = []): Change {
  const root = repo(before)
  put(root, after)
  const session: Session | undefined = prompt || commands.length ? {
    id: 's', tool: 'claude', file: '', cwd: root, start: 1, end: 2, prompts: [{ text: prompt, at: 1 }], commands: commands.map(cmd => ({ cmd, at: 1 })), edited: [], questions: [], agentMs: 0,
  } : undefined
  return makeChange(root, run(root, 'rev-parse', 'HEAD').trim(), snapshot(root), session)
}
