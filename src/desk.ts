import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { write } from './state.ts'

/** Where Stickout keeps its own copy and what the menu bar app reads. */
export const HOME = () => process.env.STICKOUT_HOME ?? join(homedir(), '.stickout')
export const DESK = () => join(HOME(), 'desk')

/** What one agent session wants from the person, for the menu bar. One file each, so sessions never wait for each other. */
export type Note = {
  root: string
  name: string
  session: string
  agent: 'Claude' | 'Codex'
  state: 'working' | 'asking' | 'sticks' | /** Dealt with, and not shown. Kept because a decision can be undone. */ 'done'
  /** The question, or the first thing that sticks out. */
  text: string
  count: number
  at: number
  /** When the person last said something. */
  prompted: number
  /** The app the agent runs in, so a click can lead back to it. */
  app?: string
}

const file = (root: string, session: string) => join(DESK(), `${createHash('sha256').update(`${root}\0${session}`).digest('hex').slice(0, 20)}.json`)

export function readNote(root: string, session: string): Note | null {
  try { return JSON.parse(readFileSync(file(root, session), 'utf8')) } catch { return null }
}

export function notesOn(root: string): Note[] {
  if (!existsSync(DESK())) return []
  return readdirSync(DESK()).filter(f => f.endsWith('.json')).flatMap(f => { try { const n = JSON.parse(readFileSync(join(DESK(), f), 'utf8')); return n.root === root && n.state !== 'done' ? [n as Note] : [] } catch { return [] } })
}

/** Nothing is written unless the app is in use. A menu bar must never get in an agent's way, so problems are ignored. */
export function tell(root: string, session: string, tool: 'claude' | 'codex', next: Partial<Pick<Note, 'state' | 'text' | 'count' | 'prompted'>>) {
  try {
    if (!existsSync(DESK())) return
    const old = readNote(root, session)
    const note: Note = {
      root, session, name: basename(root), agent: tool === 'codex' ? 'Codex' : 'Claude', state: 'working', text: '', count: 0, prompted: old?.prompted ?? 0,
      app: process.env.__CFBundleIdentifier ?? old?.app, ...next, at: Date.now(),
    }
    note.text = note.text.replace(/\s+/g, ' ').trim().slice(0, 200)
    // The review opens the latest session, so an older result here can no longer be reached.
    if (note.state === 'sticks') for (const n of notesOn(root)) if (n.state === 'sticks' && n.session !== session) clear(root, n.session)
    write(file(root, session), JSON.stringify(note))
  } catch { /* the agent matters more */ }
}

export function clear(root: string, session: string) {
  try { rmSync(file(root, session), { force: true }) } catch { /* same */ }
}

/** After a decision on the review page. */
export function settle(root: string, session: string, open: { title: string }[]) {
  const n = readNote(root, session)
  if (n?.state !== 'sticks' && n?.state !== 'done') return
  tell(root, session, n.agent === 'Codex' ? 'codex' : 'claude', open.length ? { state: 'sticks', text: open[0]!.title, count: open.length } : { state: 'done' })
}

export const makeDesk = () => mkdirSync(DESK(), { recursive: true })
