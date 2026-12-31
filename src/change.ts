import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Brief } from './brief.ts'
import { parseDiff } from './diff.ts'
import { commitBefore, EMPTY_TREE, fallbackBase, fileAt, git, rawDiff, snapshot, tryGit } from './git.ts'
import { sessions } from './sessions.ts'
import type { FileDiff, Session } from './types.ts'
import { onlyTheirs, type Known } from './whose.ts'

/** Everything a check may look at. */
export type Change = {
  root: string
  base: string
  now: string
  files: FileDiff[]
  brief: Brief
  session?: Session
  /** The starting point was recorded as the session began, so everything after it is the agent's. */
  exact?: boolean
  /** Judge the change alone, as a pipeline must: nothing is excused by a prompt. */
  strict?: boolean
  before(path: string): string
  after(path: string): string
  /** Paths in the repository before and after. */
  had: Set<string>
  has: Set<string>
}

const list = (root: string, tree: string) => new Set((tryGit(root, ['ls-tree', '-r', '--name-only', '-z', tree]) ?? '').split('\0').filter(Boolean))

/** An answer speaks for itself. A bare yes only means something next to its question. */
export const YES = /^\s*(yes|yep|yeah|yup|ok(ay)?|sure|go ahead|go for it|do it|do that|approved?|confirmed?|correct|please do|fine)\b(?!.*\b(but|not|don'?t|keep|except)\b)/i
export const meant = (question: string, answer: string) => YES.test(answer) ? `${answer.replace(/[.!]+$/, '')}, ${question.replace(/^(should|can|may|shall) (i|we) /i, '').replace(/[?.!]+/g, '')}` : /^\s*(no|nope)\b|\b(absolutely not|do not|don'?t)\b/i.test(answer) ? '' : answer

/** Notes a prompt points at count as part of what was asked. */
export function notes(root: string, base: string, prompts: string[]): string[] {
  const seen = new Set<string>()
  for (const p of prompts) for (const m of p.matchAll(/(?:^|[\s"'`(@])((?:[\w.-]+\/)*[\w.-]+\.(?:md|txt|mdx))\b/g)) seen.add(m[1]!.replace(/^\.\//, ''))
  return [...seen].slice(0, 8).map(p => fileAt(root, base, p) ?? '').filter(t => t && t.length < 100_000)
}

export function makeChange(root: string, base: string, now: string, session?: Session, extra: string[] = []): Change {
  const files = parseDiff(rawDiff(root, base, now)).filter(f => !f.path.startsWith('.stickout/'))
  const old = new Map<string, string>(), cur = new Map<string, string>()
  const read = (cache: Map<string, string>, tree: string) => (path: string) => {
    if (!cache.has(path)) cache.set(path, fileAt(root, tree, path) ?? '')
    return cache.get(path)!
  }
  const said = [...(session?.prompts.map(p => p.text) ?? []), ...(session?.questions.map(q => meant(q.question, q.answer)) ?? []), ...extra]
  return {
    root, base, now, files, session,
    brief: new Brief([...said, ...notes(root, base, said)]),
    before: read(old, base), after: read(cur, now),
    had: list(root, base), has: list(root, now),
  }
}

export const strictly = (c: Change): Change => ({ ...c, brief: new Brief([]), strict: true })

/** Many files from one tree in a single git call. */
export function readMany(root: string, tree: string, paths: string[], limit = 24_000_000): Map<string, string> {
  const out = new Map<string, string>()
  if (!paths.length) return out
  let buf: Buffer
  try {
    buf = execFileSync('git', ['cat-file', '--batch'], { cwd: root, input: paths.map(p => `${tree}:${p}`).join('\n') + '\n', maxBuffer: 1 << 29, stdio: ['pipe', 'pipe', 'ignore'] })
  } catch { return out }
  let at = 0, total = 0
  for (const p of paths) {
    const nl = buf.indexOf(10, at)
    if (nl < 0) break
    const size = Number(/ blob (\d+)$/.exec(buf.toString('utf8', at, nl))?.[1] ?? NaN)
    at = nl + 1
    if (Number.isNaN(size)) continue
    if (size < 400_000 && (total += size) < limit) out.set(p, buf.toString('utf8', at, at + size))
    at += size + 1
  }
  return out
}

/** Kept inside .git so nothing shows up in the repository. Shared by its worktrees, since one agent may use several. */
export const stateDir = (root: string) => resolve(root, git(root, ['rev-parse', '--git-common-dir']).trim(), 'stickout')

export type Start = { base?: string; head?: string; at?: number }

/** Where a session's own work begins. After a pull or a switch of branch, older commits by others are not its work. */
export function startOf(root: string, m: Start | undefined, began: number): Known {
  const older = commitBefore(root, m?.at ?? began) ?? EMPTY_TREE
  if (!m?.base || tryGit(root, ['cat-file', '-e', m.base]) === null) return { base: older, exact: false }
  const moved = m.head && older !== EMPTY_TREE && tryGit(root, ['merge-base', '--is-ancestor', older, m.head]) === null
  return moved ? { base: older, exact: false } : { base: m.base, exact: true, head: m.head }
}

export type Picked = { change: Change; since: string }

const ago = (ms: number) => {
  const m = Math.round((Date.now() - ms) / 60000)
  return m < 2 ? 'just now' : m < 60 ? `${m} minutes ago` : m < 48 * 60 ? `${Math.round(m / 60)} hour${Math.round(m / 60) === 1 ? '' : 's'} ago` : `${Math.round(m / 1440)} days ago`
}

/** The change worth looking at: the latest agent session that left a mark here, or the work in progress. */
export function pickChange(root: string, ref?: string, recorded?: (id: string) => Start | undefined): Picked {
  const now = snapshot(root)
  if (ref) {
    const base = tryGit(root, ['merge-base', ref, 'HEAD'])?.trim() || git(root, ['rev-parse', '--verify', `${ref}^{tree}`]).trim()
    const session = newest(root, base)
    return { change: makeChange(root, base, now, session), since: `since ${ref}` }
  }
  let tried = 0
  for (const s of sessions(root)) {
    if (++tried > 6) break
    const known = startOf(root, recorded?.(s.id), s.start), { base, left } = onlyTheirs(root, known, now, s)
    if (tryGit(root, ['diff', '--quiet', base, now]) !== null) continue
    if (!s.edited.length && !s.commands.length) continue
    return { change: { ...makeChange(root, base, now, s), exact: known.exact }, since: `since you asked ${s.tool === 'claude' ? 'Claude' : 'Codex'}, ${ago(s.start)}${left ? `, leaving out ${left === 1 ? 'one file' : `${left} files`} it did not change` : ''}` }
  }
  const base = fallbackBase(root)
  return { change: makeChange(root, base, now), since: base === EMPTY_TREE ? 'in this repository' : `since ${git(root, ['log', '-1', '--format=%h', base]).trim()}` }
}

/** The session behind a change someone named by hand, if it began after that point. */
function newest(root: string, base: string): Session | undefined {
  const at = Number(tryGit(root, ['log', '-1', '--format=%ct', base])) * 1000 || 0
  for (const s of sessions(root)) return s.start > at ? s : undefined
  return undefined
}

export const onDisk = (root: string, path: string) => existsSync(join(root, path))
export const diskText = (root: string, path: string): string | null => {
  try { return statSync(join(root, path)).isFile() ? readFileSync(join(root, path), 'utf8') : null } catch { return null }
}
