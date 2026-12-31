import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { stateDir } from './change.ts'
import type { Door } from './doors.ts'
import type { Score } from './trial.ts'
import type { Kind } from './types.ts'

export type Choice = {
  /** The session or starting point this belongs to. */
  key: string
  id: string
  marks: string[]
  kind: Kind
  title: string
  /** What the person chose: undone here, handed back to the agent, or accepted. */
  did: 'put-back' | 'sent-back' | 'accepted'
  label: string
  note?: string
  at: number
  rule?: string
}

/** What Stickout remembers about one agent session. */
export type Memory = {
  /** The files as they were when the session began. */
  base?: string
  /** The commit it started on, and when. */
  head?: string
  at?: number
  prompts?: string[]
  /** Doors the agent was stopped at, and what the person said. */
  doors?: { id: string; door: Omit<Door, 'ok'>; at: number; open?: boolean; answer?: string }[]
  /** How often each finding was sent back by the stop hook. */
  bounced?: Record<string, number>
  /** What the person was last told about, so the same news is not repeated. */
  told?: string
}

export type State = {
  choices: Choice[]
  /** Measured time on the review page, by the change it was spent on. */
  reviewMs: Record<string, number>
  sessions: Record<string, Memory>
  /** How the tests did when small mistakes were put in, by the change they were tried on. */
  scores: Record<string, Score>
}

const file = (root: string) => join(stateDir(root), 'state.json')

export function load(root: string): State {
  try {
    const s = JSON.parse(readFileSync(file(root), 'utf8'))
    return { choices: s.choices ?? [], reviewMs: s.reviewMs ?? {}, sessions: s.sessions ?? {}, scores: s.scores ?? {} }
  } catch { return { choices: [], reviewMs: {}, sessions: {}, scores: {} } }
}

/** Reads, changes and writes in one go. Hooks and the review page may both be running. */
export function change(root: string, edit: (s: State) => void): State {
  const unlock = lock(join(stateDir(root), 'lock'))
  try { return save(root, edit) } finally { unlock() }
}

/** Several agents may run at once. A lock left behind by a crash is ignored after a moment. */
function lock(path: string): () => void {
  mkdirSync(dirname(path), { recursive: true })
  for (let i = 0; i < 60; i++) {
    try { mkdirSync(path); break } catch { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25) }
  }
  return () => rmSync(path, { recursive: true, force: true })
}

function save(root: string, edit: (s: State) => void): State {
  const s = load(root)
  edit(s)
  const ids = Object.keys(s.sessions)
  for (const id of ids.slice(0, Math.max(0, ids.length - 60))) delete s.sessions[id]
  s.choices = s.choices.slice(-500)
  s.scores = Object.fromEntries(Object.entries(s.scores).slice(-60))
  write(file(root), JSON.stringify(s))
  return s
}

export function write(path: string, text: string) {
  if (existsSync(path)) path = realpathSync.native(path) // keep a link a link
  if (!existsSync(dirname(path))) mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, text)
  for (let i = 0; ; i++) {
    // On Windows a file cannot be replaced while another program is reading it.
    try { return renameSync(tmp, path) } catch (e) {
      if (process.platform !== 'win32' || i > 20) { rmSync(tmp, { force: true }); throw e }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25)
    }
  }
}
