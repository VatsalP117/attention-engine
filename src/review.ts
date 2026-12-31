import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Picked } from './change.ts'
import { detectAll, top } from './detect/index.ts'
import { settle } from './desk.ts'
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
  more: number
}
export type Result = { ok: boolean; did?: Choice['did']; label?: string; note?: string }

export const agentName = (p: Picked) => p.change.session?.tool === 'codex' ? 'Codex' : p.change.session ? 'Claude' : 'your agent'

/** A button says whether it acts now or leaves the work to the agent. */
const ask = (agent: string, label: string) =>
  label === 'Send it back' ? `Ask ${agent} to fix it` : label.startsWith('Ask ') ? label.replace('Ask', `Ask ${agent}`) : `Ask ${agent} to ${label[0]!.toLowerCase()}${label.slice(1)}`

/** A path to write to, unless a link would lead somewhere else. */
function safePath(root: string, path: string): string | null {
  const full = join(root, path)
  if (!inside(root, full)) return null
  try { if (lstatSync(full).isSymbolicLink()) return null } catch { /* not there yet */ }
  let dir = dirname(full)
  while (!existsSync(dir)) dir = dirname(dir)
  return inside(realpathSync(root), realpathSync(dir)) ? full : null
}

function blob(root: string, tree: string, path: string): { data: Buffer; mode: number; link: boolean } | null {
  const row = tryGit(root, ['ls-tree', '-z', tree, '--', `:(top,literal)${path}`]) ?? '', m = /^(\d+) blob (\w+)\t/.exec(row)
  if (!m) return null
  return { data: execFileSync('git', ['cat-file', '--filters', `--path=${path}`, m[2]!], { cwd: root, maxBuffer: 1 << 29 }), mode: m[1] === '100755' ? 0o755 : 0o644, link: m[1] === '120000' }
}

export class Review {
  readonly key: string
  readonly shown: Finding[]
  readonly all: Finding[]
  private readonly undoable = new Map<string, () => boolean>()
  /** Found, but left out to keep the list short. */
  readonly more: number
  readonly picked: Picked

  constructor(picked: Picked, extra: Finding[] = []) {
    this.picked = picked
    const c = picked.change
    this.key = c.session?.id ?? c.base
    this.all = [...detectAll(c), ...extra].sort((a, b) => b.weight - a.weight)
    recordAsked(c, this.all)
    const accepted = load(c.root).choices.filter(x => x.did === 'accepted').flatMap(x => x.marks)
    const settled = settledBy([...accepted, ...readBook(c.root).allowed.flatMap(a => a.marks)])
    this.shown = top(this.all, settled)
    this.more = this.all.filter(f => !settled(f)).length - this.shown.length
    if (!c.exact) for (const f of this.shown) if (f.fix.restore?.some(r => !r.run && c.has.has(r.path) && c.had.has(r.path))) delete f.fix.restore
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
    return { since, agent: agentName(this.picked), lines, files, items, more: this.more }
  }

  /** What was decided in this sitting and earlier ones about the same work. */
  choices = () => load(this.picked.change.root).choices.filter(x => x.key === this.key)

  choose(id: string, fix: boolean, never: boolean): Result {
    const c = this.picked.change, f = this.shown.find(x => x.id === id)
    if (!f || this.undoable.has(id)) return { ok: false }
    const undo: (() => void)[] = []
    let files: (() => boolean) | undefined
    let did: Choice['did'] = fix ? 'sent-back' : 'accepted', note: string | undefined
    if (fix && f.fix.restore) {
      const back = this.restore(f)
      if (back) { files = back; did = 'put-back' }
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
    this.undoable.set(id, () => {
      if (files && !files()) return false
      for (const u of undo.reverse()) u()
      return true
    })
    this.tellDesk()
    return { ok: true, did, label, note }
  }

  private tellDesk() {
    const done = new Set(this.choices().map(x => x.id))
    settle(this.picked.change.root, this.key, this.shown.filter(f => !done.has(f.id)))
  }

  undo(id: string): Result {
    const u = this.undoable.get(id)
    if (!u) return { ok: false }
    if (!u()) return { ok: false, note: 'That file has changed since, so it was left as it is.' }
    this.undoable.delete(id)
    this.tellDesk()
    return { ok: true }
  }

  /**
   * Puts the old text back, and returns a way to take that back again. All of it works or none of it does.
   * Anything unexpected on disk means someone else has been here, so it is left alone.
   */
  private restore(f: Finding): (() => boolean) | null {
    const c = this.picked.change
    const plan = new Map<string, { was: Buffer | null; put: Buffer | null; mode: number }>()
    for (const r of f.fix.restore!) {
      const full = safePath(c.root, r.path)
      if (!full) return null
      const was = plan.get(r.path)?.was ?? (existsSync(full) ? readFileSync(full) : null)
      if (!r.run) {
        // Without a snapshot from the start, the old version may lack edits the person had not committed.
        if (was && !c.exact && c.had.has(r.path)) return null
        const reviewed = blob(c.root, c.now, r.path)
        if (was ? !reviewed?.data.equals(was) : reviewed) return null
        const old = blob(c.root, c.base, r.path)
        if (old?.link) return null
        plan.set(r.path, { was, put: old?.data ?? null, mode: old?.mode ?? 0o644 })
        continue
      }
      const file = c.files.find(x => x.path === r.path), now = plan.get(r.path)?.put ?? was
      if (!file || !now) return null
      const text = now.toString('utf8')
      if (!Buffer.from(text, 'utf8').equals(now)) return null // not text we can write back unharmed
      const next = undoRun(text, file, r.run)
      if (next === null) return null
      plan.set(r.path, { was, put: Buffer.from(next, 'utf8'), mode: 0 })
    }
    const write = (path: string, data: Buffer | null, mode: number) => {
      const full = join(c.root, path)
      if (data === null) return rmSync(full, { force: true })
      const fresh = !existsSync(full)
      mkdirSync(dirname(full), { recursive: true }); writeFileSync(full, data)
      if (fresh && mode) chmodSync(full, mode)
    }
    const same = (path: string, data: Buffer | null) => {
      const full = safePath(c.root, path)
      return !!full && (data ? existsSync(full) && readFileSync(full).equals(data) : !existsSync(full))
    }
    const modes = new Map([...plan].map(([path, x]) => [path, x.was ? statSync(join(c.root, path)).mode & 0o777 : 0o644]))
    const back = () => { for (const [path, x] of plan) write(path, x.was, modes.get(path)!) }
    try { for (const [path, x] of plan) write(path, x.put, x.mode) } catch { back(); return null }
    return () => {
      if (![...plan].every(([path, x]) => same(path, x.put))) return false
      back()
      return true
    }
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
