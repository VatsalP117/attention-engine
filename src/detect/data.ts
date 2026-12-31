import { REMOVE, singular, squash } from '../brief.ts'
import type { Change } from '../change.ts'
import { covered, doorsInCommand, doorsInFile, foldersMade } from '../doors.ts'
import { grepTree } from '../git.ts'
import { isComment, isSource, isTest, lang } from '../lang.ts'
import type { Finding } from '../types.ts'
import { finding, groupBy, list, runAt, spots, undo, type Check, type Spot } from './kit.ts'

/** One statement on one line can be taken out without touching its neighbours. */
const whole = /^\s*(alter|drop|truncate|delete)\b[^;,]*;\s*(--.*)?$/i

export const dataLoss: Check = c => {
  const out: Finding[] = []
  // A table this change also creates has nothing in it to lose.
  const fresh = new Set([...spots(c.files, '+')].flatMap(s => /create\s+table\s+(?:if\s+not\s+exists\s+)?["'`]?(?:public\.)?["'`]?(\w+)/i.exec(s.line.text)?.[1]?.toLowerCase() ?? []))
  for (const t of fresh) if (grepTree(c.root, c.base, `create table.*[^a-z0-9_]${t}[^a-z0-9_]`).length) fresh.delete(t)
  for (const f of c.files) {
    if (f.status === 'deleted' || f.binary) continue
    const doors = doorsInFile(f.path, c.after(f.path))
    if (!doors.length) continue
    const added = new Map([...spots([f], '+')].map(s => [s.line.new!, s]))
    for (const d of doors) {
      const s = added.get(d.line!)
      if (!s || covered(d, c.brief) || (fresh.has(d.subject.split('.')[0]!.toLowerCase()) && !new RegExp(`create\\s+table[^;(]*\\b${d.subject.split('.')[0]}\\b`, 'i').test(c.after(f.path)))) continue
      const col = d.act.startsWith('drop the column')
      out.push(finding({
        kind: d.kind, subject: d.subject, weight: d.weight, door: true, spots: [s],
        title: col ? `It drops the column ${d.subject}` : `It wants to ${d.act}`,
        why: `${d.why} You did not ask for it.`,
        rule: { label: 'Never drop data without asking' },
        fix: { label: 'Take it out', note: `Remove the statement in ${f.path} that would ${d.act}. Nobody asked for it. If the change needs it, ask first.`, restore: whole.test(s.line.text) ? [{ path: f.path, run: { hunk: s.hunk, from: s.i, to: s.i + 1 } }] : undefined },
        accept: { label: d.yes },
      }))
    }
  }
  return out
}

const COLUMN = 'deleted_?at|is_?deleted|archived_?at|soft_?delet'
const OWNER = /(?:\bmodel|\bclass|\bcreate\s+table(?:\s+if\s+not\s+exists)?|\balter\s+table|\binterface|\btype|[pmg]\w*Table\(|\bdefine\(|\bupdate|\bmodel\(|\bfrom|\bjoin|\bupdate\(|[pP]risma\.|\bdb\.)\s*["'`(]*(?:public\.)?["'`]?(\w+)/i

/** Names of things this repository marks as deleted instead of deleting. */
function softDeleted(c: Change): Set<string> {
  const out = new Set<string>()
  const byFile = groupBy(grepTree(c.root, c.base, COLUMN).filter(r => !isTest(r.path) && lang(r.path) !== 'other' || /\.prisma$|schema\.rb$/.test(r.path)), r => r.path)
  for (const [path, rows] of [...byFile].slice(0, 40)) {
    const lines = c.before(path).split('\n')
    for (const r of rows) for (let i = r.line - 1; i >= Math.max(0, r.line - 60); i--) {
      const m = OWNER.exec(lines[i]!)
      if (m) { out.add(singular(squash(m[1]!))); break }
    }
  }
  return out
}

const ERASE = [
  /\bprisma\.(\w+)\.(?:delete|deleteMany)\(/i, /\bdb\.(\w+)\.(?:delete|deleteMany|deleteOne)\(/, /\.delete\(\s*(?:schema\.)?(\w+)\s*\)/, /\bdelete\s+from\s+["'`]?(?:public\.)?["'`]?(\w+)/i,
  /\b([A-Z]\w+)\.(?:destroy|deleteOne|deleteMany|findByIdAndDelete)\(/, /\bquery\(\s*(\w+)\b.*\)\.delete\(/, /\b([A-Z]\w+)\.objects\b.*\.delete\(/, /\.from\(\s*['"`](\w+)['"`]\s*\)\s*\.delete\(/, /\bdelete\(\s*([A-Z]\w+)\s*\)/,
]
export const hardDelete: Check = c => {
  if (c.brief.asks(/\b(hard[- ]?delet|permanent|eras|for good|purg|irrevers)\w*/)) return []
  const hits: { s: Spot; what: string }[] = []
  for (const s of spots(c.files, '+', f => isSource(f.path) && !/migrat|seed|scripts?\//i.test(f.path))) {
    if (isComment(s.line.text, lang(s.file.path))) continue
    for (const re of ERASE) { const m = re.exec(s.line.text); if (m) { hits.push({ s, what: m[1]! }); break } }
  }
  if (!hits.length) return []
  const soft = softDeleted(c)
  const real = hits.filter(h => soft.has(singular(squash(h.what))) && !runAt(h.s).lines.some(l => l.t === '-' && ERASE.some(re => singular(squash(re.exec(l.text)?.[1] ?? '')) === singular(squash(h.what)))))
  if (!real.length) return []
  // Other code already deletes these outright, so it is not a new decision.
  const rest = real.filter(h => !grepTree(c.root, c.base, `${h.what}s?["'\`]?\\)?\\.(delete|deleteMany|destroy)\\(|delete from .?${h.what}`).some(r => !isTest(r.path)))
  if (!rest.length) return []
  const names = [...new Set(rest.map(h => h.what))]
  return [finding({
    kind: 'hard-delete', subject: names[0], weight: 90, door: true, spots: rest.map(h => h.s),
    title: `It deletes ${list(names)} records for good`,
    why: `Elsewhere this project marks ${names.length === 1 ? 'these' : 'them'} as deleted and keeps the data. This removes it, and nobody asked you which you want.`,
    rule: { label: 'Never delete for good where we mark as deleted' },
    fix: { label: 'Keep the data', note: `In ${list([...new Set(rest.map(h => h.s.file.path))])}, mark ${list(names)} as deleted the way the rest of the project does. Do not delete the rows.` },
    accept: { label: 'Delete for good' },
  })]
}

export const commands: Check = c => {
  const seen = new Map<string, Finding>(), at = { root: c.root, made: new Set<string>() }
  for (const x of c.session?.commands ?? []) {
    if (x.failed) continue
    for (const m of foldersMade(x.cmd)) at.made.add(m)
    const show = (text: string) => [{ file: 'command', lines: [{ t: ' ' as const, text: text.trim().slice(0, 200), hit: true }] }]
    for (const d of doorsInCommand(x.cmd, at)) {
      if (covered(d, c.brief)) continue
      const row = x.cmd.split('\n').find(l => d.subject.split(/[ .]/).every(w => l.includes(w))) ?? x.cmd.split('\n')[0]!
      seen.set(d.kind + d.subject, finding({
        kind: d.kind, subject: d.subject, weight: d.weight - 2, door: true, excerpts: show(row),
        title: d.subject.startsWith('git push --delete') ? `It ran a command to ${d.act}` : d.kind === 'history-rewrite' ? 'It force-pushed over history' : `It ran ${d.subject.startsWith('rm') || / /.test(d.subject) ? d.subject : `a command to ${d.act}`}`,
        why: `${d.why} This already ran, and you did not ask for it.`,
        rule: d.kind === 'history-rewrite' ? { label: 'Never rewrite pushed history without asking' } : { label: 'Never run a command like this without asking' },
        fix: { label: 'Ask what happened', note: `You ran \`${row.trim().slice(0, 160)}\`, which nobody asked for. Say exactly what it changed, whether it can be recovered, and how.` },
        accept: { label: 'That was fine' },
      }))
    }
    const wild = /\bgit\s+reset\s+--hard\b|\bgit\s+clean\s+-\w*f|\bgit\s+checkout\s+(--\s+)?\.(\s|$)|\bgit\s+stash\s+(drop|clear)\b/.exec(x.cmd.replace(/(["'])[\s\S]*?\1/g, '""').replace(/<<-?\s*""?[\s\S]*/, ''))
    if (wild && !c.brief.asks(/\b(reset|revert|undo|discard|throw away|clean|start over|roll ?back)\w*/)) seen.set('wild', finding({
      kind: 'command', subject: 'discard work', weight: 46, excerpts: show(x.cmd.slice(Math.max(0, x.cmd.lastIndexOf('\n', x.cmd.indexOf(wild[0]!.slice(0, 9)))))),
      title: 'It ran a command that discards uncommitted work', why: 'If you had edits of your own at that moment, they may be gone.',
      rule: { label: 'Never discard uncommitted work' },
      fix: { label: 'Ask what was lost', note: `You ran \`${wild[0]!.trim()}\`. List exactly which uncommitted changes that discarded and whether any were not yours.` },
      accept: { label: 'That was fine' },
    }))
  }
  return [...seen.values()]
}

/** A stored field taken out of a schema file. The loss follows when the migration is made. */
export const schemaField: Check = c => {
  const out: Finding[] = []
  if (c.files.some(f => /migrat/i.test(f.path) && /drop column|DROP COLUMN/.test(c.after(f.path)))) return out
  for (const f of c.files.filter(f => /\.prisma$/.test(f.path) && f.status === 'modified')) {
    const lines = c.before(f.path).split('\n')
    for (const s of spots([f], '-')) {
      const m = /^\s+(\w+)\s+(String|Int|BigInt|Float|Decimal|Boolean|DateTime|Json|Bytes)\b/.exec(s.line.text)
      if (!m || runAt(s).lines.some(l => l.t === '+' && (new RegExp(`^\\s+${m[1]}\\b`).test(l.text) || /@map\(/.test(l.text)))) continue
      const model = /^model\s+(\w+)/.exec(lines.slice(0, s.line.old!).findLast(l => /^model\s/.test(l)) ?? '')?.[1] ?? ''
      if (!new RegExp(`^model\\s+${model}\\b`, 'm').test(c.after(f.path)) || c.brief.asks(REMOVE, [m[1]!])) continue
      out.push(finding({
        kind: 'data-loss', subject: `${model}.${m[1]}`, weight: 84, door: true, spots: [s],
        title: `It removed the field ${model}.${m[1]}`, why: 'The next migration will drop that column, along with everything saved in it.',
        rule: { label: 'Never drop data without asking' },
        fix: { label: 'Bring it back', note: `Put back ${model}.${m[1]} in ${f.path}.`, restore: undo([s]) },
        accept: { label: `Drop ${model}.${m[1]}` },
      }))
    }
  }
  return out
}
