import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { EMPTY_TREE, git, tryGit } from './git.ts'
import { pathIn } from './sessions.ts'
import type { Session } from './types.ts'

const split = (s: string | null) => (s ?? '').split('\0').filter(Boolean)

/** Changed on disk before a moment, and not since. Any later write, move or checkout would have renewed this time. File times lag the clock a little, so it has to be clearly before. */
function olderThan(root: string, path: string, at: number): boolean {
  let p = join(root, path)
  // For a file that is gone, the folder it was in remembers when something last left it.
  while (!existsSync(p) && p !== root) p = dirname(p)
  try { return lstatSync(p).ctimeMs < at - 1000 } catch { return false }
}

/** Files that came in with other people's commits, and that nobody here has touched. */
function fromOthers(root: string, from: string, head: string, now: string): Set<string> {
  const me = new Set([tryGit(root, ['config', 'user.email']), process.env.GIT_AUTHOR_EMAIL, process.env.GIT_COMMITTER_EMAIL].map(x => x?.trim().toLowerCase()).filter(Boolean))
  if (!me.size) return new Set()
  // An agent may commit under its own name, but then the commit was still made here.
  const made = new Set((tryGit(root, ['log', '-g', '--all', '--format=%H %gs']) ?? '').split('\n').filter(l => /^\w+ (commit|cherry-pick|revert|am)\b/.test(l)).map(l => l.split(' ')[0]!))
  const theirs = new Set<string>(), ours = new Set<string>()
  const log = tryGit(root, ['log', '-c', '--no-renames', '--name-only', '-z', '--format=%x01%H%x02%ae%x02%ce%x02', `${from}..${head}`]) ?? ''
  for (const part of log.split('\x01').slice(1)) {
    const [id, author, committer, files = ''] = part.split('\x02')
    const own = made.has(id!) || me.has(author!.toLowerCase()) || me.has(committer!.toLowerCase())
    for (const f of files.split('\0')) { const p = f.replace(/^\n+/, ''); if (p) (own ? ours : theirs).add(p) }
  }
  for (const p of ours) theirs.delete(p)
  for (const p of split(tryGit(root, ['diff', '--no-renames', '--name-only', '-z', head, now]))) theirs.delete(p)
  return theirs
}

/** The same starting point, with some files already as they are now. */
function settle(root: string, base: string, now: string, paths: Set<string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'stickout-')), env = { GIT_INDEX_FILE: join(dir, 'index') }
  try {
    git(root, ['read-tree', base], env)
    const rows = new Map(split(git(root, ['ls-tree', '-r', '-z', now])).map(r => { const [, mode, id, path] = /^(\d+) \w+ (\w+)\t([\s\S]+)$/.exec(r)!; return [path!, `${mode} ${id}\t${path}`] }))
    const none = '0'.repeat(now.length), gone = [...paths].filter(p => !rows.has(p)).map(p => `0 ${none}\t${p}`), kept = [...paths].flatMap(p => rows.get(p) ?? [])
    execFileSync('git', ['update-index', '-z', '--index-info'], { cwd: root, input: [...gone, ...kept].map(r => r + '\0').join(''), stdio: ['pipe', 'ignore', 'ignore'], env: { ...process.env, ...env } })
    return git(root, ['write-tree'], env).trim()
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

export type Known = { base: string; exact: boolean; head?: string }

/**
 * Takes work that was not the agent's out of a change, by moving it into the starting point.
 * Only what is certain is taken out. A file that both worked on stays in.
 */
export function onlyTheirs(root: string, known: Known, now: string, s: Session, head = 'HEAD'): { base: string; left: number } {
  const { base, exact } = known, from = exact ? known.head : base
  try {
    const changed = split(git(root, ['diff', '--no-renames', '--name-only', '-z', base, now]))
    if (!changed.length || base === EMPTY_TREE) return { base, left: 0 }
    const edited = new Set(s.edited.map(p => pathIn(root, resolve(s.cwd || root, p))))
    const others = from ? fromOthers(root, from, head, now) : new Set<string>()
    // When the start was recorded, earlier work is in it already. A past commit cannot be checked against the disk.
    const early = (p: string) => !exact && head === 'HEAD' && s.start > 0 && olderThan(root, p, s.start)
    const out = new Set(changed.filter(p => !edited.has(p) && !p.startsWith('.stickout/') && (others.has(p) || early(p))))
    return out.size ? { base: settle(root, base, now, out), left: out.size } : { base, left: 0 }
  } catch (e) {
    if (process.env.STICKOUT_DEBUG) throw e
    return { base, left: 0 }
  }
}
