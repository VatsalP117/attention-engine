import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Picked } from './change.ts'
import { detectAll, top } from './detect/index.ts'
import { undoRun } from './diff.ts'
import { tryGit } from './git.ts'
import { addRule, allow, disallow, dropRule, makeRule, readBook, recordAsked, settledBy } from './rules.ts'
import { inside } from './sessions.ts'
import { change as saveState, load, type Choice } from './state.ts'
import type { Finding } from './types.ts'

export type Item = Omit<Finding, 'marks' | 'fix' | 'accept' | 'weight'> & {
  fix: string
  accept: string
  /** Where it stands in the row of changed lines. Commands have no line, so they stand after the last one. */
  at: number[]
  again: boolean
  choice?: { did: Choice['did']; label: string }
}
export type View = {
  since: string
  agent: string
  lines: number
  files: { path: string; n: number }[]
  items: Item[]
}
export type Result = { ok: boolean; did?: Choice['did']; label?: string; note?: string }

export const agentName = (p: Picked) => p.change.session?.tool === 'codex' ? 'Codex' : p.change.session ? 'Claude' : 'your agent'

/** A button says whether it acts now or leaves the work to the agent. */
const ask = (agent: string, label: string) =>
  label === 'Send it back' ? `Ask ${agent} to fix it` : label.startsWith('Ask ') ? label.replace('Ask', `Ask ${agent}`) : `Ask ${agent} to ${label[0]!.toLowerCase()}${label.slice(1)}`

export class Review {
  readonly key: string
  readonly shown: Finding[]
  readonly all: Finding[]
  private readonly undoable = new Map<string, () => void>()
  readonly picked: Picked

  constructor(picked: Picked, extra: Finding[] = []) {
    this.picked = picked
    const c = picked.change
    this.key = c.session?.id ?? c.base
    this.all = [...detectAll(c), ...extra].sort((a, b) => b.weight - a.weight)
    recordAsked(c, this.all)
    const accepted = load(c.root).choices.filter(x => x.did === 'accepted').flatMap(x => x.marks)
    this.shown = top(this.all, settledBy([...accepted, ...readBook(c.root).allowed.flatMap(a => a.marks)]))
  }

  view(): View {
    const { change: c, since } = this.picked
    const files = c.files.map(f => ({ path: f.path, n: f.added + f.removed })).filter(f => f.n)
    const start = new Map<string, number>()
    let lines = 0
    for (const f of files) { start.set(f.path, lines); lines += f.n }
    // Position of every changed line, in reading order.
    const at = new Map<string, number>()
    for (const f of c.files) {
      let i = start.get(f.path) ?? 0
      for (const h of f.hunks) for (const l of h.lines) if (l.t !== ' ') at.set(`${f.path}${l.t}${l.t === '+' ? l.new : l.old}`, i++)
    }
    const choices = this.choices(), before = load(c.root).choices
    let extra = lines
    const items = this.shown.map(({ marks, fix, accept, weight: _, ...f }): Item => {
      const spots = f.excerpts.flatMap(e => e.lines.filter(l => l.hit).flatMap(l => at.get(`${e.file}${l.t}${l.t === '+' ? l.new : l.old}`) ?? []))
      const choice = choices.find(x => x.id === f.id)
      return {
        ...f, fix: fix.restore ? fix.label : ask(agentName(this.picked), fix.label), accept: accept.label, at: spots.length ? spots : [extra++],
        again: !choice && before.some(x => x.did === 'sent-back' && x.marks.some(m => marks.includes(m))),
        choice: choice && { did: choice.did, label: choice.label },
      }
    })
    return { since, agent: agentName(this.picked), lines, files, items }
  }

  /** What was decided in this sitting and earlier ones about the same work. */
  choices = () => load(this.picked.change.root).choices.filter(x => x.key === this.key)

  choose(id: string, fix: boolean, never: boolean): Result {
    const c = this.picked.change, f = this.shown.find(x => x.id === id)
    if (!f || this.undoable.has(id)) return { ok: false }
    const undo: (() => void)[] = []
    let did: Choice['did'] = fix ? 'sent-back' : 'accepted', note: string | undefined
    if (fix && f.fix.restore) {
      const back = this.restore(f)
      if (back) { undo.push(back); did = 'put-back' }
      else note = 'That part of the file has changed since, so this goes back to the agent instead.'
    }
    let rule: string | undefined
    if (never && f.rule) {
      const r = makeRule(c, f)
      if (!r) note = 'Saved, but this one could not be turned into a rule. A test run of the rule did not catch it.'
      else {
        rule = r.label
        if (!readBook(c.root).rules.some(x => x.id === r.id)) { addRule(c.root, r); undo.push(() => dropRule(c.root, r.id)) }
      }
    }
    if (did === 'accepted') { allow(c.root, f); undo.push(() => disallow(c.root, f)) }
    const label = did === 'accepted' ? f.accept.label : did === 'put-back' ? 'Undone' : 'Sent back'
    const choice: Choice = { key: this.key, id, marks: f.marks, kind: f.kind, title: f.title, did, label, note: did === 'sent-back' ? f.fix.note : undefined, at: Date.now(), rule }
    saveState(c.root, s => { s.choices = [...s.choices.filter(x => !(x.key === this.key && x.id === id)), choice] })
    undo.push(() => saveState(c.root, s => { s.choices = s.choices.filter(x => !(x.key === this.key && x.id === id)) }))
    this.undoable.set(id, () => { for (const u of undo.reverse()) u() })
    return { ok: true, did, label, note }
  }

  undo(id: string): Result {
    const u = this.undoable.get(id)
    if (!u) return { ok: false }
    this.undoable.delete(id)
    u()
    return { ok: true }
  }

  /** Puts the old text back, and returns a way to take that back again. All of it works or none of it does. */
  private restore(f: Finding): (() => void) | null {
    const c = this.picked.change, saved = new Map<string, Buffer | null>()
    const write = (path: string, data: Buffer | string | null) => {
      const full = join(c.root, path)
      if (!inside(c.root, full)) throw new Error('outside the repository')
      if (!saved.has(path)) saved.set(path, existsSync(full) ? readFileSync(full) : null)
      if (data === null) rmSync(full, { force: true })
      else { mkdirSync(dirname(full), { recursive: true }); writeFileSync(full, data) }
    }
    const back = () => { for (const [p, data] of saved) write(p, data) }
    try {
      for (const r of f.fix.restore!) {
        const file = c.files.find(x => x.path === r.path || x.oldPath === r.path)
        if (!r.run) {
          const had = tryGit(c.root, ['cat-file', '-e', `${c.base}:${r.path}`]) !== null
          write(r.path, had ? execFileSync('git', ['cat-file', 'blob', `${c.base}:${r.path}`], { cwd: c.root, maxBuffer: 1 << 29 }) : null)
          continue
        }
        const full = join(c.root, r.path), text = file && existsSync(full) ? undoRun(readFileSync(full, 'utf8'), file, r.run) : null
        if (text === null) { back(); return null }
        write(r.path, text)
      }
      return back
    } catch { back(); return null }
  }

  spent(ms: number) {
    if (ms > 0 && ms < 120_000) saveState(this.picked.change.root, s => { s.reviewMs[this.key] = (s.reviewMs[this.key] ?? 0) + ms })
  }

  /** What to tell the agent, if anything was sent back. */
  message(): string {
    const back = this.choices().filter(x => x.did === 'sent-back' && x.note)
    if (!back.length) return ''
    return `I reviewed your change and ${back.length === 1 ? 'one thing needs' : `${back.length} things need`} to be fixed:\n\n${back.map((x, i) => `${i + 1}. ${x.note}`).join('\n')}\n\nLeave everything else as it is.`
  }
}
