import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, appendFileSync, rmdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Brief, names } from './brief.ts'
import { diskText, makeChange, meant, notes, startOf } from './change.ts'
import { clear, HOME as home, readNote, tell } from './desk.ts'
import { detectAll, top } from './detect/index.ts'
import { covered, doorsInCommand, doorsInFile, type Door } from './doors.ts'
import { git, repoRoot, snapshot, tryGit } from './git.ts'
import { bold, dim } from './print.ts'
import { broken, recordAsked, rulesFor, settledBy } from './rules.ts'
import { answersOf, inside, ownWords, pathIn, readClaude, readCodex } from './sessions.ts'
import { fromPowerShell, parseShell, slashed } from './shell.ts'
import { change as saveState, load, write, type Memory } from './state.ts'
import type { Finding } from './types.ts'
import { onlyTheirs } from './whose.ts'

type Json = Record<string, any>
type Tool = 'claude' | 'codex'

/* ---- turning it on and off ---- */

const COPY = () => join(home(), 'stickout.mjs')
const FILES: Record<Tool, string> = { claude: '.claude/settings.local.json', codex: '.codex/hooks.json' }
const EVENTS: [string, string | undefined, number][] = [
  ['UserPromptSubmit', undefined, 20], ['PreToolUse', 'Bash|PowerShell|Edit|Write|MultiEdit|apply_patch|AskUserQuestion', 15], ['PostToolUse', 'AskUserQuestion', 15], ['Stop', undefined, 60],
]
const ours = (h: Json) => typeof h?.command === 'string' && /stickout\.mjs["']? hook /.test([h.command, ...(Array.isArray(h.args) ? h.args : [])].join(' '))

function readJson(path: string): Json {
  if (!existsSync(path)) return {}
  const text = readFileSync(path, 'utf8')
  if (!text.trim()) return {}
  try { return JSON.parse(text) } catch { throw new Error(`${path} is not valid JSON, so it was left alone. Fix it and try again.`) }
}

function without(settings: Json): Json {
  const hooks: Json = {}
  for (const [event, groups] of Object.entries(settings.hooks ?? {})) {
    const left = (Array.isArray(groups) ? groups : []).map((g: Json) => ({ ...g, hooks: (g.hooks ?? []).filter((h: Json) => !ours(h)) })).filter((g: Json) => g.hooks.length)
    if (left.length) hooks[event] = left
  }
  const { hooks: _, ...rest } = settings
  return Object.keys(hooks).length ? { ...rest, hooks } : rest
}

const usesCodex = (root: string) => existsSync(join(root, '.codex')) || existsSync(process.env.CODEX_HOME ?? join(homedir(), '.codex'))

/** If anything about Stickout breaks, the agent carries on as if it were not there. */
export function hookCommand(tool: Tool, copy: string, node = process.execPath, windows = process.platform === 'win32'): { command: string; args?: string[] } {
  // On Windows, Claude Code may use Git Bash or PowerShell, so it starts Node without either. Codex uses cmd.exe.
  if (windows) return tool === 'claude' ? { command: node, args: [copy, 'hook', tool] } : { command: `"${node}" "${copy}" hook ${tool} || exit /b 0` }
  const quote = (s: string) => `"${s.replace(/(["\\$`])/g, '\\$1')}"`
  return { command: `${quote(node)} ${quote(copy)} hook ${tool} || true` }
}

export function turnOn(root: string): string {
  // Its own copy, because a copy fetched by npx is cleared away later.
  const self = fileURLToPath(import.meta.url), copy = COPY()
  if (self !== copy) { mkdirSync(dirname(copy), { recursive: true }); copyFileSync(self, copy) }
  const tools: Tool[] = usesCodex(root) ? ['claude', 'codex'] : ['claude']
  // Read them all before writing any, so a broken file stops this before it starts.
  const now = tools.map(t => ({ t, path: join(root, FILES[t]), settings: without(readJson(join(root, FILES[t]))) }))
  for (const { t, path, settings } of now) {
    const hooks: Json = { ...settings.hooks }
    for (const [event, matcher, timeout] of EVENTS) hooks[event] = [...(hooks[event] ?? []), { ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', ...hookCommand(t, copy), timeout }] }]
    write(path, JSON.stringify({ ...settings, hooks }, null, 2) + '\n')
    // These hold paths on this computer, so they stay out of the repository.
    if (tryGit(root, ['ls-files', '--error-unmatch', FILES[t]]) === null && tryGit(root, ['check-ignore', '-q', FILES[t]]) === null) {
      const file = resolve(root, git(root, ['rev-parse', '--git-path', 'info/exclude']).trim())
      mkdirSync(dirname(file), { recursive: true }); appendFileSync(file, `\n${FILES[t]}\n`)
    }
  }
  return [
    `${bold('Stickout is on')} in this project.`, '',
    'Prompt your agent as you always do. If it is about to do something that cannot be undone, and you did not ask for it, it has to ask you first.',
    'Restart any agent that is already running here.',
    ...(tools.includes('codex') ? ['', `Codex needs your permission once: open it here and approve the hooks with ${bold('/hooks')}.`] : []),
    '', dim('stickout off  turns this off again'),
  ].join('\n')
}

export function turnOff(root: string): string {
  let was = false
  for (const file of Object.values(FILES)) {
    const path = join(root, file)
    if (!existsSync(path)) continue
    const old = readJson(path), left = without(old)
    if (JSON.stringify(old) === JSON.stringify(left)) continue
    was = true
    if (Object.keys(left).length) write(path, JSON.stringify(left, null, 2) + '\n')
    else { rmSync(path); try { rmdirSync(dirname(path)) } catch { /* something else is in there */ } }
  }
  return was ? 'Stickout is off in this project. Your rules are still in .stickout/rules.json.' : 'Stickout was not on in this project.'
}

/* ---- while an agent works ---- */

const doorId = (d: { kind: string; subject: string }) => `${d.kind}:${d.subject}`

/** What the file will say after this edit. */
function edited(before: string, input: Json): string {
  if (typeof input.content === 'string') return input.content
  let text = before
  for (const e of Array.isArray(input.edits) ? input.edits : [input]) {
    if (typeof e.old_string !== 'string' || typeof e.new_string !== 'string') continue
    text = e.replace_all ? text.replaceAll(e.old_string, () => e.new_string) : text.replace(e.old_string, () => e.new_string)
  }
  return text
}

type Edit = { path: string; before: string; after: string }

function editsIn(root: string, cwd: string, input: Json): Edit[] {
  const at = (p: string) => pathIn(root, isAbsolute(p) ? p : join(cwd, p))
  if (typeof input.file_path === 'string') {
    const path = at(input.file_path), before = diskText(root, path) ?? ''
    return [{ path, before, after: edited(before, input) }]
  }
  // Codex sends every file in one patch.
  return String(input.command ?? input.input ?? '').split(/^\*\*\* (?=(?:Add|Update|Delete) File: )/m).slice(1).map(part => {
    const path = at(/File: (.+)/.exec(part)![1]!.trim()), rows = part.split('\n').slice(1).filter(l => !l.startsWith('*** ') && !l.startsWith('@@'))
    return { path, before: rows.filter(l => !l.startsWith('+')).map(l => l.slice(1)).join('\n'), after: rows.filter(l => !l.startsWith('-')).map(l => l.slice(1)).join('\n') }
  })
}

const RULE_FILES = /(^|\/)\.stickout\//
function touchesRules(cmd: string): boolean {
  let dir = ''
  return parseShell(cmd).some(c => {
    const w = c.words.map(slashed), at = (p: string) => /^\//.test(p) ? p : dir + p, rule = (p: string) => RULE_FILES.test(at(p)) || /(^|\/)\.stickout\/?$/.test(at(p))
    if (w[0] === 'cd') { dir = `${at(w[1] ?? '').replace(/\/$/, '')}/`; return false }
    const own = w[0] === 'node' ? 1 : 0
    if (/(^|\/)stickout(\.mjs)?$/.test(w[own] ?? '')) return w[own + 1] === 'off' || (w[own + 1] === 'rules' && w.includes('remove'))
    if (w[0] === 'cp') return rule(w.at(-1)!)
    if (/^(rm|mv|tee|truncate|dd)$/.test(w[0]!) || (w[0] === 'sed' && w.some(x => /^-\w*i/.test(x)))) return w.slice(1).some(rule)
    return w.some((x, i) => /^(\d|&)?>>?/.test(x) && rule(x.replace(/^(\d|&)?>>?\|?/, '') || (w[i + 1] ?? '')))
  })
}

const deny = (reason: string) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } })

const howToAsk = (tool: Tool, d: Pick<Door, 'yes' | 'no'>) => {
  const options = `"${d.no}" and "${d.yes}"`
  return tool === 'claude'
    ? `Ask them now with AskUserQuestion. Say in plain words what would be lost. Offer exactly these two options, worded like this and in this order: ${options}. Do not recommend either one. If you cannot use AskUserQuestion, stop and ask in your reply.`
    : `Stop here and ask them in your reply. Say in plain words what would be lost, and offer exactly these two answers: ${options}. Do not recommend either one.`
}

const briefOf = (root: string, m: Memory) => {
  const said = m.prompts ?? []
  return new Brief([...said, ...notes(root, m.base ?? 'HEAD', said)])
}

function before(tool: Tool, root: string, input: Json, id: string): Json | null {
  const m = load(root).sessions[id] ?? {}, args: Json = input.tool_input ?? {}
  if (input.tool_name === 'AskUserQuestion') {
    const waiting = m.doors?.some(d => !d.answer)
    const leaning = (args.questions ?? []).some((q: Json) => (q.options ?? []).some((o: Json) => /\brecommend/i.test(`${o.label} ${o.description}`)) && m.doors?.some(d => !d.answer && (q.options ?? []).some((o: Json) => String(o.label).startsWith(d.door.yes))))
    return waiting && leaning ? deny('Ask this again without recommending an answer. This choice is theirs.') : null
  }
  const power = input.tool_name === 'PowerShell' || (tool === 'codex' && process.platform === 'win32')
  const shell = input.tool_name === 'Bash' || input.tool_name === 'PowerShell', cwd = input.cwd ?? root
  const cmd = power ? fromPowerShell(String(args.command ?? '')) : String(args.command ?? '')
  const edits = shell ? [] : editsIn(root, cwd, args)
  if (edits.some(e => RULE_FILES.test(e.path)) || (shell && touchesRules(cmd)))
    return deny('The rules in .stickout belong to the person, and you cannot change them. Follow them. If one is in the way, say so and let the person decide.')
  const doors = shell ? doorsInCommand(cmd, { root, branch: tryGit(root, ['symbolic-ref', '--short', '-q', 'HEAD'])?.trim() }) : edits.flatMap(e => {
    const had = new Set(doorsInFile(e.path, e.before).map(doorId))
    return doorsInFile(e.path, e.after).filter(d => !had.has(doorId(d)))
  })
  if (!doors.length) return null
  const brief = briefOf(root, m)
  const shut = doors.filter(d => !covered(d, brief) && !m.doors?.some(x => x.id === doorId(d) && x.open))
  if (!shut.length) return null
  const d = shut[0]!
  const said = m.doors?.find(x => x.id === doorId(d) && x.answer)
  if (said) return deny(`The person was asked about this and answered: ${said.answer}. Carry on without it, and do not look for another way to do it.`)
  saveState(root, s => {
    const mem = (s.sessions[id] ??= {})
    mem.doors = [...(mem.doors ?? []).filter(x => !shut.some(y => doorId(y) === x.id)), ...shut.map(({ ok: _, ...door }) => ({ id: doorId(door), door, at: Date.now() }))]
  })
  const more = shut.length > 1 ? ` The same goes for: ${shut.slice(1).map(x => `${x.act} ("${x.no}" or "${x.yes}")`).join('; ')}. Ask about each one separately.` : ''
  tell(root, id, tool, { state: 'asking', text: `It wants to ${d.act}`, count: shut.length })
  return deny(`Stopped by Stickout. This would ${d.act}. ${d.why} The person did not ask for it. ${howToAsk(tool, d)}${more} If they agree, do the same thing again and it will go through. If not, carry on without it. Do not look for another way to do it.`)
}

const NO = /^\s*(no|nope|don'?t|do not|never|stop|cancel)\b/i
/** Opens a door only for the agreed words, or for a plain yes to a question that names it. */
function answer(m: Memory, question: string | null, said: string) {
  const text = said.trim().toLowerCase().replace(/\s*\(.*\)$/, '').replace(/[.!]+$/, '')
  // A reply in the chat has no question attached, so it can only be about the latest one.
  const waiting = (m.doors ?? []).filter(d => !d.answer), about = question === null ? waiting.slice(-1) : waiting.filter(d => names(question.toLowerCase(), d.door.subject) || question.toLowerCase().includes(d.door.act.toLowerCase()))
  for (const d of waiting) {
    if (text === d.door.yes.toLowerCase()) { d.open = true; d.answer = said }
    else if (text === d.door.no.toLowerCase()) { d.open = false; d.answer = said }
    else if (about.includes(d) && PLAIN.test(said)) { d.open = true; d.answer = said }
    else if (about.includes(d) && NO.test(said) && text.length < 60) { d.open = false; d.answer = said }
  }
}

/** "Yes, go ahead" is an answer. "OK, now fix the header" is not. */
const PLAIN = /^\s*(?:(?:yes|yep|yeah|yup|ok|okay|sure|please|go ahead|go for it|do it|do that|approved?|confirmed?|drop it|delete it|remove it|run it|that'?s fine)[\s,.!]*)+$/i

function prompted(root: string, input: Json, id: string) {
  const text = ownWords(String(input.prompt ?? ''))
  let start: Memory = {}
  if (!load(root).sessions[id]?.base) {
    // What was asked matters even when the files cannot be recorded.
    try { start = { base: snapshot(root), head: tryGit(root, ['rev-parse', '-q', '--verify', 'HEAD'])?.trim(), at: Date.now() } } catch { /* carry on without it */ }
  }
  saveState(root, s => {
    const m = (s.sessions[id] ??= {})
    if (!m.base) Object.assign(m, start)
    if (!text) return
    m.prompts = [...(m.prompts ?? []), text].slice(-200)
    answer(m, null, text)
  })
}

/** A door the agent was stopped at since the person last spoke, with no answer yet. */
const asking = (root: string, id: string) => load(root).sessions[id]?.doors?.find(d => !d.answer && d.at >= (readNote(root, id)?.prompted ?? 0))

function finished(tool: Tool, root: string, input: Json, id: string): Json | null {
  const m = load(root).sessions[id]
  if (!m?.base) return null
  const session = (input.transcript_path && existsSync(input.transcript_path) ? (tool === 'claude' ? readClaude : readCodex)(input.transcript_path) : null)
    ?? { id, tool, file: '', cwd: root, start: 0, end: 0, prompts: [], commands: [], edited: [], questions: [], agentMs: 0 }
  const now = snapshot(root), c = makeChange(root, onlyTheirs(root, startOf(root, m, session.start), now, session).base, now, session, m.prompts)
  if (!c.files.length && !session.commands.length) { if (!asking(root, id)) clear(root, id); return null }
  const all = detectAll(c)
  recordAsked(c, all)
  const state = load(root), book = rulesFor(c)
  const settled = settledBy([...state.choices.filter(x => x.did === 'accepted').flatMap(x => x.marks), ...book.allowed.flatMap(a => a.marks)])
  const left = all.filter(f => !settled(f))
  const rules = new Map(broken(c, book, left).map(b => [b.finding.id, b.rule.label]))
  // A command that already ran cannot be sent back. Only what is still in the files can.
  const inFiles = (f: Finding) => f.excerpts.some(e => e.file !== 'command')
  const must = left.filter(f => inFiles(f) && (rules.has(f.id) || (f.door && f.kind === 'data-loss')) && (m.bounced?.[f.id] ?? 0) < 2)
  if (must.length) {
    saveState(root, s => { const b = ((s.sessions[id] ??= {}).bounced ??= {}); for (const f of must) b[f.id] = (b[f.id] ?? 0) + 1 })
    const lines = must.map((f, i) => {
      const door = f.door && f.subject ? ` Or ask first. ${howToAsk(tool, { yes: `Drop ${f.subject}`, no: `Keep ${f.subject}` })}` : ''
      return `${i + 1}. ${f.title}.${rules.has(f.id) ? ` This breaks a rule the person set: "${rules.get(f.id)}".` : ''} ${f.fix.note}${door}`
    })
    return { decision: 'block', reason: `Stickout checked the whole change before you finish. Fix ${must.length === 1 ? 'this' : 'these'} first:\n${lines.join('\n')}\nIf the person really does want this, say so in your reply and stop.` }
  }
  const shown = top(left), told = shown.map(f => f.id).join(), waiting = asking(root, id)
  // A question asked in the reply is still open when the agent stops.
  if (waiting) tell(root, id, tool, { state: 'asking', text: `It wants to ${waiting.door.act}`, count: 1 })
  else if (shown.length) tell(root, id, tool, { state: 'sticks', text: shown[0]!.title, count: shown.length })
  else clear(root, id)
  if (!shown.length || told === m.told) return null
  saveState(root, s => { (s.sessions[id] ??= {}).told = told })
  return { systemMessage: `${shown.length} ${shown.length === 1 ? 'thing sticks' : 'things stick'} out in this change. Run stickout to see ${shown.length === 1 ? 'it' : 'them'}.` }
}

/** One hook call. Whatever goes wrong here, the agent must be able to carry on. */
export async function hook(tool: string): Promise<void> {
  try {
    let text = ''
    for await (const part of process.stdin) text += part
    const input: Json = JSON.parse(text), root = repoRoot(input.cwd ?? process.cwd()), id = String(input.session_id ?? '')
    if (!root || !id || !inside(root, input.cwd ?? root)) return
    const t: Tool = tool === 'codex' ? 'codex' : 'claude'
    let out: Json | null = null
    if (input.hook_event_name === 'UserPromptSubmit') { tell(root, id, t, { state: 'working', prompted: Date.now() }); prompted(root, input, id) }
    else if (input.hook_event_name === 'PreToolUse') {
      out = before(t, root, input, id)
      if (!out) tell(root, id, t, input.tool_name === 'AskUserQuestion' ? { state: 'asking', text: String(input.tool_input?.questions?.[0]?.question ?? ''), count: 1 } : { state: 'working' })
    } else if (input.hook_event_name === 'PostToolUse') { tell(root, id, t, { state: 'working' }); saveState(root, s => {
      const m = (s.sessions[id] ??= {})
      for (const a of answersOf(input.tool_input, input.tool_response)) { answer(m, a.question, a.answer); m.prompts = [...(m.prompts ?? []), meant(a.question, a.answer)].filter(Boolean) }
    }) }
    else if (input.hook_event_name === 'Stop') out = finished(t, root, input, id)
    if (out) process.stdout.write(JSON.stringify(out))
  } catch (e) {
    if (process.env.STICKOUT_DEBUG) console.error(e)
  }
}
