import { makeChange, startOf } from './change.ts'
import { commitBefore, tryGit } from './git.ts'
import { detectAll, top } from './detect/index.ts'
import { bold, dim, red } from './print.ts'
import { span } from './receipt.ts'
import { sessions } from './sessions.ts'
import { load } from './state.ts'
import { onlyTheirs } from './whose.ts'

const MOST = 12

/** Looks back over past sessions here. Only work that was committed can be seen again. */
export function audit(root: string): string {
  const rows: string[] = [], state = load(root)
  let seen = 0, asked = 0, prompts = 0, agent = 0, found = 0, unseen = 0
  for (const s of sessions(root)) {
    if (seen >= MOST) break
    seen++; asked += s.questions.length; prompts += s.prompts.length; agent += s.agentMs
    const known = startOf(root, state.sessions[s.id], s.start)
    // Commits made up to a few minutes after the last message still belong to it.
    const end = commitBefore(root, s.end + 5 * 60_000) ?? known.base
    const { base } = onlyTheirs(root, known, end, s, end)
    const c = makeChange(root, base, end, s)
    if (s.edited.length && (tryGit(root, ['diff', '--quiet', base, end]) !== null)) unseen++
    const fs = top(detectAll(c))
    if (!fs.length) continue
    found += fs.length
    const title = s.prompts[0]!.text.replace(/\s+/g, ' ')
    rows.push(`\n${bold(title.length > 72 ? title.slice(0, 71) + '…' : title)}\n${dim(`${new Date(s.start).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${s.tool === 'codex' ? 'Codex' : 'Claude'}`)}\n${fs.map(f => `  ${red('•')} ${f.title}`).join('\n')}`)
  }
  if (!seen) return 'No Claude Code or Codex sessions were found for this project.'
  const n = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`
  const out = [
    `${bold(found ? `${n(found, 'thing')} stuck out` : 'Nothing stuck out')} in your last ${n(seen, 'session')} here.`,
    dim(`${n(prompts, 'prompt')}, ${span(agent)} of agent work, and ${asked ? `${n(asked, 'question')} to you` : 'not one question to you'}.`),
    ...rows,
  ]
  if (unseen) out.push('', dim(`${n(unseen, 'session')} left nothing committed, so only the commands could be checked.`))
  return out.join('\n')
}
