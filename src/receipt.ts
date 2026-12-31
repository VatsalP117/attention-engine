import type { Picked } from './change.ts'
import { agentName } from './review.ts'
import { readBook } from './rules.ts'
import { load } from './state.ts'
import { nameOf } from './trial.ts'
import type { Finding } from './types.ts'

export const span = (ms: number) => {
  const s = Math.round(ms / 1000), m = Math.round(s / 60)
  return s < 60 ? `${s}s` : s < 600 ? `${Math.floor(s / 60)}m ${s % 60}s` : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`
}

/** Someone who walks away from a question is not spending attention on it. */
const LONGEST = 5 * 60_000

export function receipt(p: Picked, key: string, shown: Finding[], more = 0): string {
  const { change: c } = p, state = load(c.root), s = c.session
  const choices = state.choices.filter(x => x.key === key)
  const open = shown.filter(f => !choices.some(x => x.id === f.id))
  const asked = s?.questions ?? [], opened = (state.sessions[s?.id ?? '']?.doors ?? []).filter(d => d.answer)
  const human = asked.reduce((n, q) => n + Math.min(q.ms, LONGEST), 0) + (state.reviewMs[key] ?? 0)
  const lines = c.files.reduce((n, f) => n + f.added + f.removed, 0)
  const cell = (t: string) => t.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')
  const out = ['### Stickout receipt', '']
  const times = [s && s.agentMs > 1000 ? `${agentName(p)} worked for ${span(s.agentMs)}.` : '', human > 1000 ? `A person spent ${span(human)} answering and reviewing.` : ''].filter(Boolean)
  out.push([`${lines.toLocaleString('en-US')} changed ${lines === 1 ? 'line' : 'lines'} in ${c.files.length} ${c.files.length === 1 ? 'file' : 'files'}.`, ...times].join(' '), '')
  if (choices.length) {
    out.push('| What stuck out | What was decided |', '| --- | --- |')
    for (const x of choices) out.push(`| ${cell(x.title)} | ${cell(x.did === 'accepted' ? `Kept: “${x.label}”` : x.label)}${x.rule ? ', and made a rule' : ''} |`)
    out.push('')
  }
  if (asked.length || opened.length) {
    out.push('**Decided while it worked**', '')
    for (const q of asked) out.push(`- ${cell(q.question)} **${cell(q.answer)}**`)
    for (const d of opened) if (!asked.some(q => q.answer === d.answer)) out.push(`- It wanted to ${cell(d.door.act)}. **${cell(d.answer!)}**`)
    out.push('')
  }
  const score = state.scores[key]
  // Only for exactly this change. After more work, the old result means nothing.
  if (score && score.of === nameOf(c)) out.push(`**Tests tried:** they noticed ${score.noticed} of ${score.tried} small ${score.tried === 1 ? 'mistake' : 'mistakes'} put into the new code.`, '')
  const rules = readBook(c.root).rules
  if (rules.length) out.push(`**Rules in force:** ${rules.map(r => r.label.toLowerCase()).join('; ')}.`, '')
  if (open.length) out.push('**Not looked at yet**', '', ...open.map(f => `- ${cell(f.title)}`), '')
  if (more) out.push(`${more} more stood out and ${more === 1 ? 'was' : 'were'} not shown yet.`, '')
  out.push(`${open.length || more ? '' : choices.length ? 'Nothing else stood out. ' : 'Nothing stood out. '}Stickout looks for known patterns. It does not check that the code is correct.`)
  return out.join('\n') + '\n'
}
