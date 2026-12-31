import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, rmSync, statSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

export function git(cwd: string, args: string[], env: Record<string, string> = {}): string {
  return execFileSync('git', ['-c', 'core.quotepath=off', ...args], {
    cwd, encoding: 'utf8', maxBuffer: 1 << 29, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', ...env },
  })
}

export function tryGit(cwd: string, args: string[]): string | null {
  try { return git(cwd, args) } catch { return null }
}

/** Git writes C:/a on Windows, where everything else writes C:\\a. */
export const repoRoot = (cwd: string) => { const at = tryGit(cwd, ['rev-parse', '--show-toplevel'])?.trim(); return at ? resolve(at) : null }

/** Everything on disk right now, as a tree. Uses its own index, so the person's staging area is untouched. */
export function snapshot(root: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'stickout-'))
  const index = join(dir, 'index')
  try {
    const real = resolve(root, git(root, ['rev-parse', '--git-path', 'index']).trim())
    if (existsSync(real)) {
      copyFileSync(real, index)
      // Git looks again at files as new as its index. A copy that seems newer would hide an edit made in the same instant.
      const at = Math.floor(statSync(real).mtimeMs / 1000)
      utimesSync(index, at, at)
    }
    try { git(root, ['add', '-A', '--ignore-errors', '.'], { GIT_INDEX_FILE: index }) } catch {
      // One path git cannot read, such as an empty repository inside this one, must not spoil the rest.
      const env = { GIT_INDEX_FILE: index }, paths = git(root, ['ls-files', '-o', '--exclude-standard', '-z'], env).split('\0').filter(p => p && !p.endsWith('/'))
      try { git(root, ['add', '-u', '--ignore-errors', '.'], env) } catch { /* what could be read is in */ }
      if (paths.length) try { execFileSync('git', ['add', '--ignore-errors', '--pathspec-from-file=-', '--pathspec-file-nul'], { cwd: root, input: paths.map(p => `:(literal)${p}`).join('\0'), stdio: ['pipe', 'ignore', 'ignore'], env: { ...process.env, ...env } }) } catch { /* same */ }
    }
    return git(root, ['write-tree'], { GIT_INDEX_FILE: index }).trim()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function rawDiff(root: string, from: string, to: string): string {
  return git(root, ['-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false', 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '-M', '-U3', from, to])
}

export const fileAt = (root: string, tree: string, path: string) => tryGit(root, ['show', `${tree}:${path}`])

/** Lines in a tree that match an extended regular expression, in any case. Git on macOS does not know \s, and has no word for \b or \w either. */
export function grepTree(root: string, tree: string, pattern: string, paths: string[] = []): { path: string; line: number; text: string }[] {
  const out = tryGit(root, ['grep', '-nIiE', '--no-color', '-e', pattern.replaceAll('\\s', '[[:space:]]'), tree, '--', ...paths])
  if (!out) return []
  return out.split('\n').filter(Boolean).slice(0, 400).flatMap(row => {
    const m = /^[^:]+:(.+?):(\d+):(.*)$/.exec(row)
    return m ? [{ path: m[1]!, line: +m[2]!, text: m[3]! }] : []
  })
}

export function commitBefore(root: string, ms: number): string | null {
  return tryGit(root, ['rev-list', '-1', `--before=${new Date(ms).toISOString()}`, 'HEAD'])?.trim() || null
}

/** Where to start when there is no agent session to go by. */
export function fallbackBase(root: string): string {
  const head = tryGit(root, ['rev-parse', '--verify', '-q', 'HEAD'])?.trim()
  if (!head) return EMPTY_TREE
  for (const main of ['origin/HEAD', 'main', 'master']) {
    const base = tryGit(root, ['merge-base', 'HEAD', main])?.trim()
    if (base && base !== head) return base
  }
  if (tryGit(root, ['status', '--porcelain'])?.trim()) return head
  return tryGit(root, ['rev-parse', '--verify', '-q', 'HEAD~1'])?.trim() || EMPTY_TREE
}
