/** One simple command: its words, what was fed to it, and the command piped into it. */
export type Cmd = { words: string[]; stdin: string; piped?: Cmd }

/** C:\\a and C:/a, the way Git Bash writes them: /c/a. */
export const slashed = (path: string) => path.replaceAll('\\', '/').replace(/^([A-Za-z]):(?=\/|$)/, (_, d) => `/${d.toLowerCase()}`)

const PS: [RegExp, string][] = [[/remove-item|ri|rd|rmdir|del|erase/, 'rm'], [/set-location|sl|chdir|push-location|pushd/, 'cd'], [/copy-item|copy|cpi/, 'cp'], [/move-item|move|mi|rename-item|ren|rni/, 'mv'], [/set-content|sc|add-content|ac|clear-content|clc|out-file|new-item|ni|set-item|tee-object/, 'tee'], [/write-output|write/, 'echo'], [/get-content|gc|type/, 'cat']]
/** PowerShell put the way parseShell reads it. Only good enough to see what a command does, never to run it. */
export function fromPowerShell(cmd: string): string {
  let s = cmd.replace(/`\r?\n/g, ' ').replace(/\\(?!["'])/g, '/').replace(/`([^\n])/g, '\\$1').replace(/@(['"])\r?\n([\s\S]*?)\r?\n\1@/g, (_, _q, t) => `'${t.replaceAll("'", '')}'`)
  s = s.replace(/\$env:(\w+)/gi, '$$$1').replace(/(^|[\s"'=(>])([A-Za-z]):\//g, (_, a, d) => `${a}/${d.toLowerCase()}/`).replace(/\.(exe|cmd|bat)(?=["'\s]|$)/gi, '')
  for (const [from, to] of PS) s = s.replace(new RegExp(`(^|[|;&\\n({]\\s*)(?:${from.source})(?=\\s|$)`, 'gi'), `$1${to}`)
  // Its flags are whole words, and can be cut short.
  return s.replace(/(\s)-(?:literalpath|lp|path|filepath|destination)(?=\s)/gi, '$1').replace(/(\s)-rec\w*/gi, '$1-r').replace(/(\s)-fo(?:r|rc|rce)?(?=\s|$)/gi, '$1-f')
}

const LEAD = new Set(['then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', '{', '(', 'sudo', 'time', 'nohup', 'command', 'exec', 'env', 'npx', 'bunx', 'pnpx', '-y', '--yes', '-E'])

/** A fresh temporary folder is the agent's own. */
const held = (sub: string) => /^\s*mktemp\b/.test(sub) ? '/tmp/scratch' : '$()'

const RUNS = /^(prisma|supabase|wrangler|sst|cdk|rails|rake|psql|stickout|turso|python3?|manage\.py)$/
/** Takes off everything that only starts another command. */
function unwrap(w: string[]): string[] {
  for (let n = 0; n < 8 && w.length; n++) {
    const bin = w[0]!.split('/').pop()!
    const skip = (withValue: RegExp) => { let i = 1; while (i < w.length && w[i]!.startsWith('-')) i += withValue.test(w[i]!) ? 2 : 1; return i }
    if (LEAD.has(w[0]!) && bin !== 'sudo' && bin !== 'env' || /^\w+=/.test(w[0]!)) w = w.slice(1)
    else if (bin === 'sudo') w = w.slice(skip(/^-[ugpCDhRT]$|^--(user|group)$/))
    else if (bin === 'env') w = w.slice(skip(/^-[uCS]$/))
    else if (bin === 'timeout' || bin === 'nice' || bin === 'ionice') { const i = skip(/^-[skncp]$/); w = w.slice(bin === 'timeout' ? i + 1 : i) }
    else if (bin === 'npx' || bin === 'bunx' || bin === 'pnpx') w = w.slice(skip(/^(-p|--package)$/))
    else if (/^(pnpm|yarn|bun|npm)$/.test(bin) && (/^(dlx|exec|x)$/.test(w[1] ?? ''))) w = w.slice(w[2] === '--' ? 3 : 2)
    else if (/^(pnpm|yarn|bun)$/.test(bin) && RUNS.test(w[1] ?? '')) w = w.slice(1)
    else if ((bin === 'bundle' && w[1] === 'exec') || (/^(poetry|uv|pipenv|rye|heroku)$/.test(bin) && w[1] === 'run')) w = w.slice(2)
    else if (/^(docker|podman)$/.test(bin) || bin === 'docker-compose') {
      const at = w.findIndex((x, i) => i > 0 && (x === 'exec' || x === 'run'))
      if (at < 0 || (w[1] !== 'compose' && at !== 1 && bin !== 'docker-compose')) return w
      let i = at + 1; while (i < w.length && w[i]!.startsWith('-')) i += /^(-[euwv]|--(env|user|workdir|volume|name|network|entrypoint))$/.test(w[i]!) ? 2 : 1
      w = w.slice(i + 1)
    } else return w
  }
  return w
}

/** Splits a shell line well enough to tell what runs from what is only quoted text. */
export function parseShell(src: string, depth = 0): Cmd[] {
  if (depth > 4) return []
  const out: Cmd[] = [], inner: string[] = []
  let words: string[] = [], word = '', open = false, piped: Cmd | undefined
  let heredocs: { end: string; cmd: Cmd }[] = []
  let cur: Cmd = { words, stdin: '' }
  const endWord = () => { if (open) words.push(word); word = ''; open = false }
  const endCmd = (pipe = false) => {
    endWord()
    if (words.length) { if (piped) cur.piped = piped; out.push(cur); piped = pipe ? cur : undefined }
    else if (!pipe) piped = undefined
    words = []; cur = { words, stdin: '' }
  }
  const closing = (i: number) => { // from just after "$(" to its ")"
    let deep = 1, q = ''
    for (; i < src.length; i++) {
      const c = src[i]!
      if (c === '\\') { i++; continue }
      if (q) { if (c === q) q = '' } else if (c === "'" || c === '"') q = c
      else if (c === '(') deep++
      else if (c === ')' && !--deep) return i
    }
    return src.length
  }
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!, next = src[i + 1]
    if (c === '\\') { if (next !== '\n') { word += next ?? ''; open = true } i++; continue }
    if (c === "'") { const e = src.indexOf("'", i + 1), end = e < 0 ? src.length : e; word += src.slice(i + 1, end); open = true; i = end; continue }
    if (c === '"') {
      open = true
      for (i++; i < src.length && src[i] !== '"'; i++) {
        if (src[i] === '\\') { const to = src[++i] ?? ''; word += /[$`"\\]/.test(to) ? to : to === '\n' ? '' : '\\' + to }
        else if (src[i] === '$' && src[i + 1] === '(') { const e = closing(i + 2), sub = src.slice(i + 2, e); inner.push(sub); word += held(sub); i = e }
        else word += src[i]
      }
      continue
    }
    if (c === '$' && next === '(') { const e = closing(i + 2), sub = src.slice(i + 2, e); inner.push(sub); word += held(sub); open = true; i = e; continue }
    if (c === '`') { const e = src.indexOf('`', i + 1), end = e < 0 ? src.length : e; inner.push(src.slice(i + 1, end)); word += '$()'; open = true; i = end; continue }
    if (c === '#' && !open) { const e = src.indexOf('\n', i); i = (e < 0 ? src.length : e) - 1; continue }
    if (c === '<' && next === '<' && src[i + 2] !== '<') {
      const m = /^<<-?\s*(['"]?)([\w.-]+)\1/.exec(src.slice(i))
      if (m) { endWord(); heredocs.push({ end: m[2]!, cmd: cur }); i += m[0].length - 1; continue }
    }
    if (c === '\n') {
      endCmd()
      for (const h of heredocs) {
        const lines = src.slice(i + 1).split('\n'), at = lines.findIndex(l => l.trim() === h.end)
        const body = lines.slice(0, at < 0 ? lines.length : at)
        h.cmd.stdin += body.join('\n')
        i += lines.slice(0, at < 0 ? lines.length : at + 1).join('\n').length + 1
      }
      heredocs = []
      continue
    }
    if (c === ' ' || c === '\t' || c === '\r') { endWord(); continue }
    if (c === '|') { if (next === '|') i++; endCmd(next !== '|'); continue }
    if (c === '&') {
      if (next === '>' || (open && word.endsWith('>'))) { word += c; open = true; continue }
      if (next === '&') i++
      endCmd(); continue
    }
    if (c === ';' || c === '(' || c === ')') { endCmd(); continue }
    if (c === '>' && open && !/^(\d|&|>|\d>)$/.test(word)) endWord()
    word += c; open = true
  }
  endCmd()
  const vars = new Map<string, string>()
  const fill = (w: string) => w.replace(/\$(?:\{(\w+)\}|(\w+))/g, (all, a, b) => vars.get(a ?? b) ?? all)
  for (const cmd of out) {
    cmd.words = cmd.words.map(fill); cmd.stdin = fill(cmd.stdin)
    for (const w of cmd.words[0] === 'export' ? cmd.words.slice(1) : cmd.words) { const m = /^(\w+)=(.*)$/s.exec(w); if (!m) break; if (!m[2]!.includes('$')) vars.set(m[1]!, m[2]!) }
    cmd.words = unwrap(cmd.words)
    if (/^(ba|z|da)?sh$/.test(cmd.words[0] ?? '')) {
      const at = cmd.words.findIndex(w => /^-\w*c$/.test(w))
      if (at > 0 && cmd.words[at + 1]) inner.push(cmd.words[at + 1]!)
      else if (cmd.stdin) inner.push(cmd.stdin)
    }
    if (cmd.words[0] === 'ssh' && cmd.words.length > 2) inner.push(cmd.words.slice(2).join(' '))
    if (cmd.words[0] === 'xargs') { const at = cmd.words.findIndex((w, i) => i && !/^-|^\d+$|^\{\}$/.test(w)); if (at > 0) inner.push(cmd.words.slice(at).join(' ')) }
  }
  return [...out.filter(c => c.words.length), ...inner.flatMap(s => parseShell(fill(s), depth + 1))]
}
