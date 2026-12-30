import { createHash } from 'node:crypto'
import type { Change } from '../change.ts'
import { runs, type Run } from '../diff.ts'
import type { Excerpt, FileDiff, Finding, Line, Restore } from '../types.ts'

export type Spot = { file: FileDiff; hunk: number; i: number; line: Line }

export function* spots(files: FileDiff[], t: '+' | '-', keep: (f: FileDiff) => boolean = () => true): Generator<Spot> {
  for (const file of files) {
    if (file.binary || !keep(file)) continue
    for (let hunk = 0; hunk < file.hunks.length; hunk++) {
      const lines = file.hunks[hunk]!.lines
      for (let i = 0; i < lines.length; i++) if (lines[i]!.t === t) yield { file, hunk, i, line: lines[i]! }
    }
  }
}

export const runAt = (s: Spot): Run => runs(s.file).find(r => r.hunk === s.hunk && s.i >= r.from && s.i < r.to)!

/** The lines that matter with a little around them. Spots close together share one excerpt. */
export function excerpts(list: Spot[], around = 2, most = 3, tall = 14): Excerpt[] {
  const groups: { file: FileDiff; hunk: number; from: number; to: number; hits: Set<number> }[] = []
  for (const s of list) {
    const g = groups.find(g => g.file === s.file && g.hunk === s.hunk && s.i >= g.from - around * 2 && s.i <= g.to + around * 2)
    if (g) { g.from = Math.min(g.from, s.i); g.to = Math.max(g.to, s.i); g.hits.add(s.i) }
    else groups.push({ file: s.file, hunk: s.hunk, from: s.i, to: s.i, hits: new Set([s.i]) })
  }
  return groups.slice(0, most).map(g => {
    const lines = g.file.hunks[g.hunk]!.lines
    const from = Math.max(0, g.from - around), to = Math.min(lines.length, g.to + around + 1, from + tall)
    return { file: g.file.path, lines: lines.slice(from, to).map((l, k) => g.hits.has(from + k) ? { ...l, hit: true } : { ...l }) }
  })
}

/** Undo the edits around some spots, but only when each one is small enough to be about that spot. */
export function undo(list: Spot[], most = 14): Restore[] | undefined {
  const out = new Map<string, Restore>()
  for (const s of list) {
    if (s.file.status === 'added') return undefined
    const r = runAt(s)
    if (r.to - r.from > most && r.lines.some(l => l.t === '+')) return undefined
    out.set(`${s.file.path}:${r.hunk}:${r.from}`, { path: s.file.path, run: { hunk: r.hunk, from: r.from, to: r.to } })
  }
  return out.size ? [...out.values()] : undefined
}

type Draft = Omit<Finding, 'id' | 'marks' | 'excerpts'> & { spots?: Spot[]; excerpts?: Excerpt[]; /** Judge whole files, not lines. */ files?: string[] }

const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 12)

export function finding(d: Draft): Finding {
  const { spots: list = [], excerpts: given, files, ...rest } = d
  const shown = given ?? excerpts(list)
  const about = files ?? (list.length ? list.map(s => s.file.path + s.line.t + s.line.text.trim()) : shown.flatMap(e => e.lines.filter(l => l.hit).map(l => e.file + l.t + l.text.trim())))
  const marks = [...new Set((about.length ? about : [d.title]).map(x => hash(`${d.kind} ${x}`)))]
  return { ...rest, id: hash(marks.join() + (d.subject ?? '')), marks, excerpts: shown }
}

export const count = (n: number, one: string, many = one + 's') => `${n === 1 ? (/^[aeiou]/.test(one) ? 'an' : 'a') : n} ${n === 1 ? one : many}`
export const list = (xs: string[], most = 3) => {
  const shown = xs.slice(0, most), rest = xs.length - shown.length
  if (rest) shown.push(`${rest} more`)
  return shown.length < 2 ? shown.join('') : shown.slice(0, -1).join(', ') + ' and ' + shown.at(-1)
}
export const base = (p: string) => p.split('/').pop()!
export const cut = (s: string, n = 60) => s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s

export type Check = (c: Change) => Finding[]

export function groupBy<T, K>(xs: T[], by: (x: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>()
  for (const x of xs) { const k = by(x), g = out.get(k); if (g) g.push(x); else out.set(k, [x]) }
  return out
}
