import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { git, tryGit } from './git.ts'
import { inside, real as realPath } from './sessions.ts'

/** Made again by the tools that own them. An old copy of one could hide a change. */
const CACHES = /^(__pycache__|\.next|\.nuxt|\.turbo|\.cache|\.vite|\.vite-temp|\.vitest|\.parcel-cache|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.tox|\.nox|\.nyc_output|coverage|target|\.git|\.DS_Store)$/
const BIGGEST = 50_000_000

function sizeOf(path: string, left: number): number {
  const s = lstatSync(path)
  if (!s.isDirectory()) return s.size
  let n = 0
  for (const e of readdirSync(path)) if ((n += sizeOf(join(path, e), left - n)) > left) break
  return n
}

function link(from: string, to: string) {
  try { symlinkSync(from, to, statSync(from).isDirectory() ? 'junction' : 'file') } catch { try { cpSync(from, to, { recursive: true }) } catch { /* the tests will say if they need it */ } }
}

/** Installed packages are linked, not copied. Packages that live in this repository must lead to the copy. */
function packages(root: string, copy: string, from: string, to: string) {
  mkdirSync(to, { recursive: true })
  for (const name of readdirSync(from)) {
    if (CACHES.test(name)) continue
    const a = join(from, name), b = join(to, name)
    if (name.startsWith('@')) { packages(root, copy, a, b); continue }
    let real: string
    try { real = realpathSync.native(a) } catch { continue }
    const path = relative(root, real)
    link(inside(root, real) && !/(^|[\\/])node_modules([\\/]|$)/.test(path) ? join(copy, path) : a, b)
  }
}

/**
 * A copy of the project in a temporary place, with its own git repository, so tests can be run on
 * altered code without the person's files or history ever being touched.
 */
export function makeCopy(given: string, tree: string): { dir: string; scratch: string; remove: () => void } {
  const root = realPath(given), dir = realPath(mkdtempSync(join(tmpdir(), 'stickout-copy-')))
  // Where the tests put their temporary files. Not inside the copy, or they would seem to be part of it.
  const scratch = realPath(mkdtempSync(join(tmpdir(), 'stickout-tmp-')))
  const remove = () => { for (const d of [dir, scratch]) try { rmSync(d, { recursive: true, force: true, maxRetries: 3 }) } catch { /* the system clears it later */ } }
  try {
    const format = tryGit(root, ['rev-parse', '--show-object-format'])?.trim()
    git(dir, ['init', '-q', '--template=', ...(format ? [`--object-format=${format}`] : [])])
    // Line endings must come out the way they are in the project.
    for (const key of ['core.autocrlf', 'core.eol']) { const v = tryGit(root, ['config', key])?.trim(); if (v) git(dir, ['config', key, v]) }
    // Borrow the files already stored in the real repository instead of copying them.
    const objects = resolve(root, git(root, ['rev-parse', '--git-path', 'objects']).trim())
    mkdirSync(join(dir, '.git/objects/info'), { recursive: true })
    writeFileSync(join(dir, '.git/objects/info/alternates'), objects + '\n')
    git(dir, ['read-tree', tree])
    const who = ['-c', 'user.name=stickout', '-c', 'user.email=stickout@localhost', '-c', 'commit.gpgsign=false']
    git(dir, ['update-ref', 'HEAD', git(dir, [...who, 'commit-tree', tree, '-m', 'copy']).trim()])
    git(dir, ['checkout-index', '-a', '-f'])
    // Things git ignores, such as packages, settings and built files, may be needed to run anything.
    const ignored = (tryGit(root, ['ls-files', '-o', '-i', '--exclude-standard', '--directory', '-z']) ?? '').split('\0').filter(Boolean)
    for (const path of ignored) {
      const from = join(root, path), to = join(dir, path), name = basename(from)
      if (CACHES.test(name) || /\.pyc$/.test(name) || !existsSync(from) || existsSync(to) || existsSync(join(from, 'pyvenv.cfg'))) continue
      try {
        if (name === 'node_modules') packages(root, dir, from, to)
        else if (sizeOf(from, BIGGEST) <= BIGGEST) { mkdirSync(dirname(to), { recursive: true }); cpSync(from, to, { recursive: true, verbatimSymlinks: true, filter: p => !CACHES.test(basename(p)) }) }
      } catch { /* the tests will say if they need it */ }
    }
    return { dir, scratch, remove }
  } catch (e) { remove(); throw e }
}

/** Tests may leave files behind. Run many times over, that could fill a disk. */
export function sweep(dir: string) {
  for (const e of readdirSync(dir)) try { rmSync(join(dir, e), { recursive: true, force: true }) } catch { /* still in use */ }
}

export const readCopy = (dir: string, path: string) => { try { return readFileSync(join(dir, path), 'utf8') } catch { return null } }
