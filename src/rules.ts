import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { strictly, type Change } from './change.ts'
import { detectAll } from './detect/index.ts'
import { fileAt } from './git.ts'
import { write } from './state.ts'
import type { Finding, Rule } from './types.ts'

export type Book = {
  rules: Rule[]
  /** Exceptions a person agreed to, by the lines they are about. */
  allowed: { label: string; since: string; marks: string[] }[]
}

export const RULES = '.stickout/rules.json'

const parse = (text: string | null): Book => {
  try {
    const b = JSON.parse(text ?? '{}')
    return { rules: Array.isArray(b.rules) ? b.rules.filter((r: Rule) => r?.id && r?.kind) : [], allowed: Array.isArray(b.allowed) ? b.allowed : [] }
  } catch { return { rules: [], allowed: [] } }
}

export function readBook(root: string): Book {
  const text = existsSync(join(root, RULES)) ? readFileSync(join(root, RULES), 'utf8') : ''
  if (text.trim()) try { JSON.parse(text) } catch { throw new Error(`${RULES} is not valid JSON, so no rule can be checked. Fix the file and try again.`) }
  return parse(text || null)
}
export const bookAt = (root: string, tree: string): Book => parse(fileAt(root, tree, RULES))
export const saveBook = (root: string, b: Book) => write(join(root, RULES), JSON.stringify(b, null, 2) + '\n')

/** Rules from before the change still hold during it, so a change cannot switch off the rule it breaks. */
export function rulesFor(c: Change): Book {
  const old = bookAt(c.root, c.base), now = readBook(c.root)
  const rules = [...now.rules, ...old.rules.filter(r => !now.rules.some(n => n.id === r.id))]
  return { rules, allowed: [...old.allowed, ...now.allowed] }
}

export const breaks = (rule: Rule, f: Finding) => rule.kind === f.kind && (!rule.subject || rule.subject === f.subject)

export const settledBy = (marks: Iterable<string>) => {
  const ok = new Set(marks)
  return (f: Finding) => f.marks.every(m => ok.has(m))
}

/** What breaks a rule in this change. */
export function broken(c: Change, book: Book, all = detectAll(c)): { rule: Rule; finding: Finding }[] {
  if (!book.rules.length) return []
  const ok = settledBy(book.allowed.flatMap(a => a.marks))
  return all.filter(f => !ok(f)).flatMap(finding => {
    const rule = book.rules.find(r => breaks(r, finding))
    return rule ? [{ rule, finding }] : []
  })
}

const today = () => new Date().toISOString().slice(0, 10)

/** Turns a finding into a rule, and proves it catches that finding before keeping it. */
export function makeRule(c: Change, f: Finding): Rule | null {
  if (!f.rule) return null
  const rule: Rule = { id: f.kind + (f.rule.subject ? `:${f.rule.subject}` : ''), kind: f.kind, subject: f.rule.subject, label: f.rule.label, since: today() }
  const caught = broken(strictly(c), { rules: [rule], allowed: [] })
  return caught.some(b => f.marks.some(m => b.finding.marks.includes(m))) ? rule : null
}

/** A pipeline never sees the prompt, so what the prompt asked for is written down as an exception. */
export function recordAsked(c: Change, all: Finding[]) {
  const book = rulesFor(c)
  if (!book.rules.length || !c.session) return
  const found = new Set(all.flatMap(f => f.marks))
  for (const { finding } of broken(strictly(c), book)) if (!finding.marks.some(m => found.has(m))) allow(c.root, finding, 'asked for in the prompt')
}

export function addRule(root: string, rule: Rule) {
  const b = readBook(root)
  if (!b.rules.some(r => r.id === rule.id)) saveBook(root, { ...b, rules: [...b.rules, rule] })
}
export function dropRule(root: string, id: string) {
  const b = readBook(root)
  saveBook(root, { ...b, rules: b.rules.filter(r => r.id !== id) })
}
export function allow(root: string, f: Finding, why = '') {
  const b = readBook(root)
  if (!b.rules.some(r => breaks(r, f)) || settledBy(b.allowed.flatMap(a => a.marks))(f)) return
  saveBook(root, { ...b, allowed: [...b.allowed, { label: why ? `${f.title} (${why})` : f.title, since: today(), marks: f.marks }] })
}
export function disallow(root: string, f: Finding) {
  const b = readBook(root), key = f.marks.join()
  if (b.allowed.some(a => a.marks.join() === key)) saveBook(root, { ...b, allowed: b.allowed.filter(a => a.marks.join() !== key) })
}
