import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, relative, isAbsolute } from 'node:path'
import * as zlib from 'node:zlib'
import { fromPowerShell } from './shell.ts'
import type { Question, Session } from './types.ts'

const CLAUDE = () => join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'projects')
const CODEX = () => ['sessions', 'archived_sessions'].map(d => join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), d))

/** Codex compresses old sessions. Older Node versions cannot open those, so they are skipped. */
function readText(file: string): string {
  if (!file.endsWith('.zst')) return readFileSync(file, 'utf8')
  const open = (zlib as { zstdDecompressSync?: (b: Buffer) => Buffer }).zstdDecompressSync
  return open ? open(readFileSync(file)).toString('utf8') : ''
}

type Json = Record<string, any>

function* rows(file: string, keep: (line: string) => boolean): Generator<Json> {
  let text: string
  try { text = readText(file) } catch { return }
  for (const line of text.split('\n')) {
    if (!line || !keep(line)) continue
    try { yield JSON.parse(line) } catch { /* a line still being written */ }
  }
}

/** The person's own words, without anything a harness wrapped around them. */
export function ownWords(text: string): string {
  if (/^\s*<(command-name|local-command|task-notification|bash-)/.test(text)) return ''
  if (/^\s*(Caveat: The messages below|\[Request interrupted|This session is being continued)/.test(text)) return ''
  return text
    .replace(/<(system-reminder|system_instruction|environment_context|user_instructions|command-message|command-args|ide_\w+)\b[\s\S]*?<\/\1>/g, '')
    .replace(/<pasted_content[^>]*>|<\/pasted_content[^>]*>/g, '')
    .trim()
}

const textOf = (content: unknown): string =>
  typeof content === 'string' ? content
    : Array.isArray(content) ? content.filter(c => c?.type === 'text' || c?.type === 'input_text').map(c => c.text).join('\n') : ''

const blank = (tool: Session['tool'], file: string): Session =>
  ({ id: '', tool, file, cwd: '', start: 0, end: 0, prompts: [], commands: [], edited: [], questions: [], agentMs: 0 })

/** Adds up the time between each prompt and the last thing the agent did before the next one. */
class Clock {
  ms = 0; private from = 0; private last = 0
  prompt(at: number) { this.stop(); this.from = this.last = at }
  work(at: number) { if (this.from) this.last = Math.max(this.last, at) }
  wait(ms: number) { this.ms -= ms }
  stop() { this.ms += this.last - this.from; this.from = this.last = 0 }
}

export function answersOf(input: Json, response: unknown): { question: string; answer: string }[] {
  const answers: Json = (response as Json)?.answers ?? input?.answers ?? {}
  return Object.entries(answers).map(([question, answer]) => ({ question, answer: Array.isArray(answer) ? answer.join(', ') : String(answer) }))
}

export function readClaude(file: string): Session | null {
  const s = blank('claude', file)
  const clock = new Clock()
  const asked = new Map<string, { at: number; input: Json }>()
  const ran = new Map<string, Session['commands'][number]>()
  const read = (path: string, main: boolean) => {
    for (const d of rows(path, l => l.includes('"type":"user"') || l.includes('"type":"assistant"'))) {
      if (d.type !== 'user' && d.type !== 'assistant') continue
      const at = Date.parse(d.timestamp)
      if (!at) continue
      if (main) {
        s.id ||= d.sessionId; s.cwd ||= d.cwd ?? ''
        s.start ||= at; s.end = Math.max(s.end, at)
      }
      const content = d.message?.content
      if (d.type === 'user') {
        const results = Array.isArray(content) ? content.filter((c: Json) => c?.type === 'tool_result') : []
        for (const r of results) {
          const c = ran.get(r.tool_use_id)
          if (c && r.is_error) c.failed = true
          const q = asked.get(r.tool_use_id)
          if (!q) continue
          const ms = at - q.at
          clock.wait(ms)
          for (const a of answersOf(q.input, d.toolUseResult)) s.questions.push({ ...a, ms, at } satisfies Question)
        }
        if (results.length) { if (main) clock.work(at); continue }
        if (!main || d.isMeta || d.isSidechain || d.isCompactSummary) continue
        const text = ownWords(textOf(content))
        if (text) { s.prompts.push({ text, at }); clock.prompt(at) }
      } else {
        if (main) clock.work(at)
        for (const c of Array.isArray(content) ? content : []) {
          if (c?.type !== 'tool_use') continue
          if ((c.name === 'Bash' || c.name === 'PowerShell') && c.input?.command) {
            const command = { cmd: c.name === 'Bash' ? String(c.input.command) : fromPowerShell(String(c.input.command)), at }
            s.commands.push(command); ran.set(c.id, command)
          }
          else if (c.input?.file_path && /^(Edit|Write|MultiEdit)$/.test(c.name)) s.edited.push(c.input.file_path)
          else if (c.name === 'AskUserQuestion') asked.set(c.id, { at, input: c.input })
        }
      }
    }
  }
  read(file, true)
  const helpers = join(file.replace(/\.jsonl$/, ''), 'subagents')
  if (existsSync(helpers)) for (const f of readdirSync(helpers)) if (f.endsWith('.jsonl')) read(join(helpers, f), false)
  clock.stop()
  s.agentMs = Math.max(0, clock.ms)
  return s.id && s.prompts.length ? s : null
}

/** What one Codex tool call ran and edited. Newer versions wrap both in a short script. */
function codexCall(p: Json): { commands: string[]; edited: string[] } {
  const raw = String(p.arguments ?? p.input ?? '')
  const commands: string[] = []
  if (p.type === 'function_call') {
    try {
      const input = JSON.parse(raw), c = input.cmd ?? input.command
      if (c) commands.push(Array.isArray(c) ? String(c.at(-1)) : String(c))
    } catch { /* free-form tool */ }
  } else if (p.name !== 'apply_patch') {
    for (const m of raw.matchAll(/exec_command\(\s*\{[^]*?\bcmd["']?\s*:\s*("(?:[^"\\]|\\.)*")/g)) {
      try { commands.push(JSON.parse(m[1]!)) } catch { /* not a plain string */ }
    }
  }
  const edited = [...raw.replaceAll('\\n', '\n').matchAll(/^.*?\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map(m => m[1]!.trim())
  return { commands, edited }
}

export function readCodex(file: string): Session | null {
  const s = blank('codex', file)
  const clock = new Clock()
  const ran = new Map<string, Session['commands'][number][]>()
  const prompt = (raw: string, at: number) => {
    const text = ownWords(raw), last = s.prompts.at(-1)
    // Some versions write each prompt twice, once in the old shape and once in the new one.
    if (!text || (last && last.text === text && at - last.at < 5000)) return
    s.prompts.push({ text, at }); clock.prompt(at)
  }
  for (const d of rows(file, () => true)) {
    const at = Date.parse(d.timestamp), p: Json = d.payload ?? {}
    if (!at) continue
    s.start ||= at; s.end = Math.max(s.end, at)
    if (d.type === 'session_meta') { s.id ||= p.id ?? p.session_id ?? ''; s.cwd ||= p.cwd ?? '' }
    else if (d.type === 'event_msg' && p.type === 'user_message') prompt(String(p.message ?? ''), at)
    else if (d.type === 'event_msg' && p.type === 'item_completed' && p.item?.type === 'UserMessage') prompt(textOf(p.item.content), at)
    else if (d.type === 'response_item') {
      if (p.type !== 'message' || p.role === 'assistant') clock.work(at)
      if (p.type === 'function_call' || p.type === 'custom_tool_call') {
        const call = codexCall(p), commands = call.commands.map(cmd => ({ cmd: process.platform === 'win32' ? fromPowerShell(cmd) : cmd, at }))
        s.commands.push(...commands); s.edited.push(...call.edited)
        ran.set(p.call_id, commands)
      } else if (/_output$/.test(p.type ?? '')) {
        const text = typeof p.output === 'string' ? p.output : JSON.stringify(p.output ?? '')
        if (/exited with code [1-9]|exit code:? [1-9]|blocked by .{0,30}hook/i.test(text.slice(0, 600))) for (const c of ran.get(p.call_id) ?? []) c.failed = true
      }
    }
  }
  clock.stop()
  s.agentMs = Math.max(0, clock.ms)
  return s.id && s.prompts.length ? s : null
}

/** Windows does not tell capitals apart, and tools there spell the drive letter both ways. */
const same = (s: string) => process.platform === 'win32' ? s.toLowerCase() : s

type Found = { file: string; tool: Session['tool']; at: number }

function claudeFiles(root?: string): Found[] {
  const base = CLAUDE()
  if (!existsSync(base)) return []
  const slug = root && same(root.replace(/[^a-zA-Z0-9]/g, '-'))
  return readdirSync(base).filter(d => !slug || same(d) === slug || same(d).startsWith(slug + '-')).flatMap(d => {
    try {
      return readdirSync(join(base, d)).filter(f => f.endsWith('.jsonl')).map(f => {
        const file = join(base, d, f)
        return { file, tool: 'claude' as const, at: statSync(file).mtimeMs }
      })
    } catch { return [] }
  })
}

const firstBytes = (file: string) => {
  if (file.endsWith('.zst')) return readText(file).slice(0, 16384)
  const fd = openSync(file, 'r'), buf = Buffer.alloc(16384)
  try { return buf.toString('utf8', 0, readSync(fd, buf, 0, buf.length, 0)) } finally { closeSync(fd) }
}

function codexFiles(root?: string): Found[] {
  return CODEX().filter(existsSync).flatMap(base =>
    (readdirSync(base, { recursive: true }) as string[]).filter(f => /\.jsonl(\.zst)?$/.test(f)).flatMap(f => {
      const file = join(base, f)
      try {
        if (root && !same(firstBytes(file)).includes(same(`"cwd":${JSON.stringify(root).slice(0, -1)}`))) return []
        return [{ file, tool: 'codex' as const, at: statSync(file).mtimeMs }]
      } catch { return [] }
    }))
}

/** Where a folder really is, even when part of the way there does not exist yet. */
export function real(path: string): string {
  // The native one also spells out the short names Windows has for folders, such as RUNNER~1.
  try { return realpathSync.native(path) } catch { const up = dirname(path); return up === path ? path : join(real(up), basename(path)) }
}
/** A file's path in the repository. Git knows a project by its real place, but people and agents may reach it through a link. The file itself may be a link, and stays one. */
export const pathIn = (root: string, path: string) => relative(real(root), join(real(dirname(path)), basename(path))).replaceAll('\\', '/')

export const inside = (root: string, path: string) => {
  const r = relative(real(root), real(path))
  return !r.startsWith('..') && !isAbsolute(r)
}

/** Newest first. With a root, only sessions that ran in that repository. */
export function* sessions(root?: string): Generator<Session> {
  const found = [...claudeFiles(root), ...codexFiles(root)].sort((a, b) => b.at - a.at)
  for (const f of found) {
    const s = f.tool === 'claude' ? readClaude(f.file) : readCodex(f.file)
    if (s && (!root || inside(root, s.cwd))) yield s
  }
}
