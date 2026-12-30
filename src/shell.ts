/** One simple command: its words, what was fed to it, and the command piped into it. */
export type Cmd = { words: string[]; stdin: string; piped?: Cmd }

const LEAD = new Set(['then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', '{', '(', 'sudo', 'time', 'nohup', 'command', 'exec', 'env', 'npx', 'bunx', 'pnpx', '-y', '--yes', '-E'])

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
        if (src[i] === '\\') word += src[++i] ?? ''
        else if (src[i] === '$' && src[i + 1] === '(') { const e = closing(i + 2); inner.push(src.slice(i + 2, e)); word += '$()'; i = e }
        else word += src[i]
      }
      continue
    }
    if (c === '$' && next === '(') { const e = closing(i + 2); inner.push(src.slice(i + 2, e)); word += '$()'; open = true; i = e; continue }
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
    word += c; open = true
  }
  endCmd()
  const vars = new Map<string, string>()
  const fill = (w: string) => w.replace(/\$(?:\{(\w+)\}|(\w+))/g, (all, a, b) => vars.get(a ?? b) ?? all)
  for (const cmd of out) {
    cmd.words = cmd.words.map(fill); cmd.stdin = fill(cmd.stdin)
    for (const w of cmd.words[0] === 'export' ? cmd.words.slice(1) : cmd.words) { const m = /^(\w+)=(.*)$/s.exec(w); if (!m) break; if (!m[2]!.includes('$')) vars.set(m[1]!, m[2]!) }
    while (cmd.words.length && (LEAD.has(cmd.words[0]!) || /^\w+=/.test(cmd.words[0]!))) cmd.words.shift()
    if (/^(pnpm|yarn|bun)$/.test(cmd.words[0] ?? '') && /^(dlx|exec|x)$/.test(cmd.words[1] ?? '')) cmd.words.splice(0, 2)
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
