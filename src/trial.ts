import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import type { Change } from './change.ts'
import { makeCopy, readCopy, sweep } from './copy.ts'
import { base, cut, finding, groupBy } from './detect/kit.ts'
import { mask } from './detect/security.ts'
import { lang } from './lang.ts'
import { mistakes, type Mistake } from './mistakes.ts'
import type { Finding } from './types.ts'

const MOST = 30
const SHOWN = 4
const BUDGET = 5 * 60_000
const FIRST_RUN = 10 * 60_000

export type Score = { tried: number; noticed: number; of: string }
export type Trial = { findings: Finding[]; score?: Score }

/** The change a score belongs to. It says nothing about any other. */
export const nameOf = (c: Change) => createHash('sha256').update(JSON.stringify(c.files)).digest('hex').slice(0, 16)

type Suite = { dir: string; command: string }

const read = (root: string, path: string) => { try { return readFileSync(join(root, path), 'utf8') } catch { return '' } }

/** How the project nearest to a file runs its tests. */
export function suiteFor(root: string, path: string): Suite | null {
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    const at = (f: string) => join(root, dir, f), has = (f: string) => existsSync(at(f)), l = lang(path)
    if (l === 'js' && has('package.json')) {
      let script = ''
      try { script = JSON.parse(readFileSync(at('package.json'), 'utf8')).scripts?.test ?? '' } catch { /* not one we can read */ }
      if (script && !/no test specified/.test(script)) {
        const locked = (f: string) => has(f) || existsSync(join(root, f))
        const tool = locked('pnpm-lock.yaml') ? 'pnpm' : locked('yarn.lock') ? 'yarn' : locked('bun.lock') || locked('bun.lockb') ? 'bun' : 'npm'
        return { dir, command: `${tool} run test` }
      }
    }
    if (l === 'go' && has('go.mod')) return { dir, command: 'go test ./...' }
    if (l === 'py' && (['pytest.ini', 'tox.ini', 'conftest.py'].some(has) || /pytest/.test(['pyproject.toml', 'setup.cfg', 'requirements.txt', 'requirements-dev.txt'].map(f => read(root, join(dir, f))).join()) || (dir === '.' && has('tests')))) {
      return { dir, command: `${process.platform === 'win32' ? 'python' : 'python3'} -m pytest -q -x -p no:cacheprovider` }
    }
    if (dir === '.' || dir === '/' || dir === dirname(dir)) return null
  }
}

function surroundings(root: string, copy: string, dir: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, CI: 'true', PYTHONDONTWRITEBYTECODE: '1' }
  // Left over from whatever started this, and they would point the tests at the wrong place.
  for (const k of Object.keys(env)) if (/^(GIT_(DIR|WORK_TREE|INDEX_FILE|PREFIX|OBJECT_DIRECTORY|COMMON_DIR)|NODE_TEST_CONTEXT|INIT_CWD|npm_.*)$/.test(k)) delete env[k]
  const places = [join(root, dir), root].flatMap(d => ['.venv', 'venv'].flatMap(v => ['bin', 'Scripts'].map(b => join(d, v, b)))).filter(existsSync)
  const key = Object.keys(env).find(k => k.toUpperCase() === 'PATH') ?? 'PATH'
  env[key] = [...places, env[key]].join(delimiter)
  // A package installed in editable mode leads to the real files unless the copy comes first.
  env.PYTHONPATH = [join(copy, dir), join(copy, dir, 'src'), env.PYTHONPATH].filter(Boolean).join(delimiter)
  return env
}

type Run = { ok: boolean; late: boolean; text: string; ms: number }
let stopRunning: (() => void) | undefined

function run(command: string, cwd: string, env: NodeJS.ProcessEnv, limit: number): Promise<Run> {
  return new Promise(ok => {
    const from = Date.now(), win = process.platform === 'win32'
    // Its own group, so that everything the tests started can be stopped with them.
    const p = spawn(command, { cwd, env, shell: true, detached: !win, stdio: ['ignore', 'pipe', 'pipe'] })
    let text = '', late = false, over = false
    const kill = () => { try { win ? spawnSync('taskkill', ['/pid', String(p.pid), '/t', '/f']) : process.kill(-p.pid!, 'SIGKILL') } catch { /* already gone */ } }
    stopRunning = kill
    const timer = setTimeout(() => { late = true; kill() }, limit)
    const hear = (d: Buffer) => { text = (text + d).slice(-40_000) }
    p.stdout.on('data', hear); p.stderr.on('data', hear)
    const end = (code: number | null) => { if (over) return; over = true; clearTimeout(timer); stopRunning = undefined; kill(); ok({ ok: code === 0 && !late, late, text, ms: Date.now() - from }) }
    p.on('error', () => end(1)); p.on('exit', code => setTimeout(() => end(code), 50))
  })
}

/** The code did not even build, or a linter objected to how the mistake is written. That says nothing about the tests. */
const NOT_RUN = /SyntaxError|IndentationError|Transform failed|error TS\d+|\[build failed\]|\[setup failed\]|no-constant-|noConstantCondition/

const BREAK = { js: ';throw new Error("stickout");', py: 'raise RuntimeError("stickout")', go: 'func init() { panic("stickout") }' } as Record<string, string>

function gap(m: Mistake): Finding {
  const { file, line } = m.spot, was = cut(m.was, 110)
  const f = finding({
    kind: 'untested', weight: m.weight, spots: [m.spot], title: mask(m.title),
    why: mask(`In a copy, \`${was}\` was ${m.did}. Every test still passed, so a real mistake here would go unnoticed.`),
    fix: { label: 'Add a test', note: mask(`In ${file.path} on line ${line.new}, no test fails when \`${m.was}\` is ${m.did}. Add a test that passes now and fails with that change. Do not change the code itself. If the two really behave the same, tell me why instead.`) },
    accept: { label: 'It does not need a test' },
  })
  for (const e of f.excerpts) for (const l of e.lines) l.text = mask(l.text)
  return f
}

function unread(m: Mistake): Finding {
  const { path } = m.spot.file
  const f = finding({
    kind: 'untested', subject: path, weight: 59, spots: [m.spot], title: `No test runs ${base(path)}`,
    why: 'In a copy, this file was made to crash as soon as it is loaded. Every test still passed.',
    fix: { label: 'Add tests', note: `No test loads ${path}: when it is made to crash on load, every test still passes. Add tests for what I asked for in it. Do not change the code itself.` },
    accept: { label: 'It does not need tests' },
  })
  for (const e of f.excerpts) for (const l of e.lines) l.text = mask(l.text)
  return f
}

export type Options = { command?: string; budget?: number; say: (s: string) => void; progress?: (s: string) => void }

/** Puts small mistakes into the new code, one at a time and only in a copy, and reports the ones no test notices. */
export async function tryTests(c: Change, { command, budget = BUDGET, say: tell, progress = () => {} }: Options): Promise<Trial> {
  const say = (s: string) => { progress(''); tell(s) }
  const all = mistakes(c)
  if (!all.length) { say('There is no new code here that a small mistake could be put into, so the tests were not tried.'); return { findings: [] } }
  const suites = new Map<string, Suite | null>()
  const suite = (m: Mistake) => {
    const p = m.spot.file.path
    if (!suites.has(p)) suites.set(p, command ? { dir: '.', command } : suiteFor(c.root, p))
    return suites.get(p)!
  }
  const groups = groupBy(all.filter(suite), m => `${suite(m)!.dir}\0${suite(m)!.command}`)
  if (!groups.size) { say('Stickout could not find how this project runs its tests. Tell it with --test-command "…".'); return { findings: [] } }

  const { dir: copy, scratch, remove } = makeCopy(c.root, c.now)
  const leave = () => { stopRunning?.(); remove(); process.exit(130) }
  process.once('SIGINT', leave); process.once('SIGTERM', leave)
  const findings: Finding[] = []
  let tried = 0, noticed = 0, cut = 0, unusable = 0, turn = 0
  try {
    for (const [, list] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
      const { dir, command } = suite(list[0]!)!, cwd = join(copy, dir), env = { ...surroundings(c.root, copy, dir), TMPDIR: scratch, TMP: scratch, TEMP: scratch }
      const where = dir === '.' ? '' : ` in ${dir}`
      progress(`Running ${command}${where} once as it is…`)
      const first = await run(command, cwd, env, FIRST_RUN)
      if (!first.ok) {
        say(`${first.late ? 'The tests took more than ten minutes' : 'The tests do not pass'} in a clean copy${where}, so they could not be tried. This is what ${command} said last:\n${mask(first.text.trim().split('\n').slice(-8).map(l => `  ${l}`).join('\n'))}`)
        continue
      }
      const limit = first.ms * 3 + 10_000, until = Date.now() + budget / groups.size, most = Math.ceil(MOST / groups.size)
      const loaded = new Set<string>(), unloaded = new Set<string>(), told = new Set<string>()
      const attempt = async (path: string, text: string, was: string) => {
        writeFileSync(join(copy, path), text)
        try { return await run(command, cwd, env, limit) } finally { writeFileSync(join(copy, path), was); sweep(scratch) }
      }
      let here = 0
      for (const m of list) {
        const { path } = m.spot.file
        if (unloaded.has(path)) continue
        if (here >= most || Date.now() > until) { cut++; continue }
        const was = readCopy(copy, path), lines = was?.split('\n'), at = m.spot.line.new! - 1
        if (!was || !lines || lines[at]?.replace(/\r$/, '') !== m.spot.line.text.replace(/\r$/, '')) continue
        here++
        progress(`Mistake ${++turn}, in ${base(path)}…`)
        lines[at] = m.put + (lines[at]!.endsWith('\r') ? '\r' : '')
        const r = await attempt(path, lines.join('\n'), was)
        if (!r.ok && !r.late && NOT_RUN.test(r.text) && !NOT_RUN.test(first.text)) { unusable++; continue }
        if (!r.ok) { tried++; noticed++; loaded.add(path); continue }
        // Before blaming the tests for missing it, make sure they load this file at all.
        if (!loaded.has(path)) {
          const crash = await attempt(path, `${was}\n${BREAK[lang(path)]}\n`, was)
          if (crash.ok) { unloaded.add(path); tried++; findings.push(unread(m)); continue }
          loaded.add(path)
        }
        tried++
        // One gap in a function is enough to make the point.
        if (!told.has(m.home)) { told.add(m.home); findings.push(gap(m)) }
      }
    }
  } finally {
    process.off('SIGINT', leave); process.off('SIGTERM', leave)
    progress(''); remove()
  }
  if (tried) say(`Stickout put ${tried === 1 ? 'one small mistake' : `${tried} small mistakes`} into a copy of the new code. The tests noticed ${noticed === tried ? (tried === 1 ? 'it' : 'all of them') : noticed || 'none'}.`)
  else if (unusable) say('None of the small mistakes could be built, so this says nothing about the tests.')
  if (cut) say(`There were ${cut} more to try, but this stops after ${MOST} or five minutes.`)
  // The score tells the rest. A long list of missing tests is not worth reading.
  return { findings: findings.sort((a, b) => b.weight - a.weight).slice(0, SHOWN), score: tried ? { tried, noticed, of: nameOf(c) } : undefined }
}
