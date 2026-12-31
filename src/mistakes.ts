import type { Change } from './change.ts'
import { spots, type Spot } from './detect/kit.ts'
import { functions, inString, isComment, isSource, lang, type Lang } from './lang.ts'

/** One small bug, put into one new line. */
export type Mistake = {
  spot: Spot
  /** The new text of that line. */
  put: string
  was: string
  /** What was done to it, to follow "it was". */
  did: string
  title: string
  weight: number
  /** The function it is in, so one gap is not reported many times. */
  home: string
}

const TRIED = /\.(m|c)?(t|j)sx?$|\.py$|\.go$/
/** Setup and declarations have no behaviour a test should pin down. */
const DULL = /\.d\.\w+$|\.(config|stories)\.\w+$|(^|\/)(migrations?|scripts|setup)\/|(^|\/)(setup|conf)\.py$/
const LOGS = /^(await\s+)?(console|log|logger|logging|slog|debug|print|println|fmt|metrics|telemetry|analytics|super|warnings|require|import|panic|exit)\b|\.(log|debug|info|warn|warning|trace|track|print\w*|setLevel)\(/i
const ACCESS = /auth|permission|allowed|forbid|admin|owner|role|token|session|signature|verif|\bcan[A-Z]/i
/** Checks on where the code runs, and plain passing on of errors. Tests seldom cover these and few people mind. */
const ORDINARY = /typeof (window|document|process)|process\.env|import\.meta|__DEV__|TYPE_CHECKING|__name__|\berr(or)?\s*!=\s*nil|^\s*!?(err|error|e)\s*$/

/** Is there anything here at all? Worth a test, but rarely worth a person's time. */
const EMPTY = /^\(?!?[\w.$?()]+\)?\s*(===?|!==?|is|is not|>)\s*(nil|null|undefined|None|""|''|0)$|^not \w+$/
const LEAVES = /^\s*(return|throw|raise|continue|break|panic\(|abort\(|(res|reply|ctx|c)\.)/

/** Where the code on a line stops and a comment starts. */
function codeEnd(line: string, l: Lang): number {
  const re = l === 'py' ? /#/g : /\/\/|\/\*/g
  for (const m of line.matchAll(re)) if (!inString(line, m.index)) return m.index
  return line.length
}

/** The bracket that closes the one at a position, on the same line. */
function closing(line: string, open: number): number {
  let deep = 0
  for (let i = open; i < line.length; i++) {
    if (!/[()]/.test(line[i]!) || inString(line, i)) continue
    deep += line[i] === '(' ? 1 : -1
    if (!deep) return i
  }
  return -1
}

const whole = (code: string) => {
  let deep = 0
  for (let i = 0; i < code.length; i++) {
    if (inString(code, i)) continue
    if (/[([{]/.test(code[i]!)) deep++
    if (/[)\]}]/.test(code[i]!) && --deep < 0) return false
  }
  return !deep && !inString(code, code.length)
}

type Slip = Pick<Mistake, 'put' | 'was' | 'did' | 'title' | 'weight'>

function condition(code: string, l: Lang): { from: number; to: number } | null {
  if (l === 'js') {
    const m = /^\s*(?:\}\s*)?(?:else\s+)?if\s*(?=\()/.exec(code)
    if (!m) return null
    const end = closing(code, m[0].length)
    return end < 0 ? null : { from: m[0].length + 1, to: end }
  }
  const m = (l === 'py' ? /^(\s*(?:el)?if\s+)(.+):\s*$/ : /^(\s*(?:\}\s*else\s+)?if\s+)(.+?)\s*\{\s*$/).exec(code)
  if (!m || !whole(m[2]!)) return null
  const semi = l === 'go' ? m[2]!.lastIndexOf(';') + 1 : 0, from = m[1]!.length + semi
  return { from: from + /^\s*/.exec(code.slice(from))![0].length, to: m[1]!.length + m[2]!.length }
}

/** Every small bug that fits on a line. They are the ones people really make, and all of them still compile. */
export function slips(line: string, l: Lang, before = '', after = ''): Slip[] {
  const code = line.slice(0, codeEnd(line, l)), rest = line.slice(code.length), out: Slip[] = []
  if (!code.trim() || isComment(line, l)) return out
  const swap = (from: number, to: number, text: string, title: string, weight: number, did = '') => {
    const next = code.slice(0, from) + text + code.slice(to)
    out.push({ put: next + rest, was: code.trim(), did: did || `changed to \`${next.trim()}\``, title, weight })
  }
  const cond = condition(code, l)
  if (!cond && LOGS.test(code.trim())) return out
  if (cond) {
    const test = code.slice(cond.from, cond.to)
    if (ORDINARY.test(test)) return out
    const leaves = LEAVES.test(code.slice(cond.to + 1).replace(/^\s*\{?/, '')) || LEAVES.test(after)
    // Handing back what came in is often a shortcut, and then the long way round gives the same answer.
    const same = /\breturn\s+([\w$]+)\s*;?\s*\}?\s*$/.exec(/\breturn\b/.test(code.slice(cond.to)) ? code.slice(cond.to) : after)?.[1]
    if (same && !/^(true|false|null|nil|undefined|None|True|False)$/.test(same) && new RegExp(`(^|[^\\w$.])${same.replace(/\$/g, '\\$')}($|[^\\w$])`).test(test)) return out
    const off = l === 'py' ? 'False and' : 'false &&'
    swap(cond.from, cond.to, `${off} (${test})`, leaves ? 'The tests pass even without this check' : 'The tests pass even if this never happens', ACCESS.test(test) && leaves ? 82 : EMPTY.test(test.trim()) ? 50 : leaves ? 66 : 58, 'switched off, as if it were never true')
  }
  // Only against a fixed limit. Elsewhere, such as finding a maximum, the edge often makes no difference.
  for (const m of code.matchAll(/(?<=[\w)\]] )(<=?|>=?)(?= )/g)) {
    if (inString(code, m.index) || /^\s*(\}\s*)?(for|while|type|interface)\b/.test(code)) continue
    const right = code.slice(m.index + m[0].length).trim(), left = code.slice(0, m.index).trim()
    if (!/^-?(\d[\d_.]*|[A-Z][A-Z\d_]{2,})\b(?!\()/.test(right) && !/(^|[\s(])(\d[\d_.]*|[A-Z][A-Z\d_]{2,})$/.test(left)) continue
    swap(m.index, m.index + m[0].length, m[0].endsWith('=') ? m[0][0]! : m[0] + '=', 'The tests do not notice if this limit is off by one', 56)
  }
  if (l === 'py') {
    for (const m of code.matchAll(/ (and|or) /g)) if (!inString(code, m.index)) swap(m.index + 1, m.index + 1 + m[1]!.length, m[1] === 'and' ? 'or' : 'and', 'The tests do not notice if “and” and “or” are mixed up', 57)
  } else if (cond || /^\s*return\b/.test(code)) {
    for (const m of code.matchAll(/ (&&|\|\|) /g)) if (!inString(code, m.index)) swap(m.index + 1, m.index + 3, m[1] === '&&' ? '||' : '&&', 'The tests do not notice if “and” and “or” are mixed up', 57)
  }
  if (!cond && /^\s*return\b/.test(code)) {
    for (const m of code.matchAll(/ (===?|!==?) /g)) if (!inString(code, m.index)) swap(m.index + 1, m.index + 1 + m[1]!.length, (m[1]![0] === '=' ? '!' : '=') + m[1]!.slice(1), 'The tests pass even if this answer is the wrong way round', 62)
    const yes = /^(\s*return\s+)(true|false)(?=\s*;?\s*$)/i.exec(code)
    if (yes) swap(yes[1]!.length, yes[0].length, { true: 'false', false: 'true', True: 'False', False: 'True' }[yes[2]!] ?? yes[2]!, 'The tests pass even if this answer is the wrong way round', 62)
  }
  // A plus may join text, so only sums that can be nothing else.
  for (const m of code.matchAll(/(?<=[\w)\]] )([-*])(?= [\w(])/g)) {
    if (inString(code, m.index) || /^\s*(import|export \*|from)\b/.test(code) || (l === 'go' && /\bfunc\b|^\s*(var|type)\b/.test(code)) || (l === 'js' && /<\w|\/>/.test(code))) continue
    swap(m.index, m.index + 1, m[0] === '-' ? '+' : '/', 'The tests do not notice if this sum is wrong', 64)
  }
  const call = /^(\s*)((?:await\s+)?([\w$]+(?:\??\.[\w$]+)*)\(.*\));?\s*$/.exec(code)
  if (call && whole(call[2]!) && closing(call[2]!, call[2]!.indexOf('(')) === call[2]!.length - 1 && !/^(if|for|while|switch|return|function|catch|with|assert|not|yield|del|elif|defer|go)$/.test(call[3]!)
    && !/([,([=+\-*/&|?:.<]|=>|\b(return|await|else))\s*$/.test(l === 'py' ? before.replace(/:\s*$/, '') : before) && !/^\s*[.?:&|+)\],]/.test(after)) {
    const now = l === 'py' ? `if False: ${call[2]}` : l === 'go' ? `if false { ${call[2]} }` : `if (false) { ${call[2]} }`
    out.push({ put: call[1] + now + (rest && ` ${rest}`), was: code.trim(), did: 'taken out', title: `The tests pass even if ${call[3]!.length > 40 ? 'this call' : call[3]} is never called`, weight: ACCESS.test(call[3]!) ? 68 : 60 })
  }
  return out
}

/** Bugs to try on the new code, the most telling first and spread over as many functions as possible. */
export function mistakes(c: Change): Mistake[] {
  const code = c.files.filter(f => TRIED.test(f.path) && isSource(f.path) && !DULL.test(f.path))
  // A line that only moved is not new.
  const moved = new Set([...spots(c.files, '-')].map(s => s.line.text.trim()))
  const all: Mistake[] = []
  for (const f of code) {
    const l = lang(f.path), lines = c.after(f.path).split('\n'), blocks = functions(c.after(f.path), l)
    const near = (i: number, by: 1 | -1) => { for (i += by; i >= 0 && i < lines.length; i += by) if (lines[i]!.trim() && !isComment(lines[i]!, l)) return lines[i]!.slice(0, codeEnd(lines[i]!, l)); return '' }
    const long = longText(lines, l)
    for (const spot of spots([f], '+')) {
      const i = spot.line.new! - 1, text = spot.line.text.replace(/\r$/, '')
      if (long.has(i) || moved.has(text.trim())) continue
      const home = blocks.filter(b => b.from <= i && b.to >= i).sort((a, b) => (a.to - a.from) - (b.to - b.from))[0]
      for (const s of slips(text, l, near(i, -1), near(i, 1))) all.push({ ...s, spot, home: `${f.path}:${home ? home.from : 'top'}` })
    }
  }
  all.sort((a, b) => b.weight - a.weight)
  const turn = new Map<string, number>(), rank = new Map(all.map(m => { const n = turn.get(m.home) ?? 0; turn.set(m.home, n + 1); return [m, n] }))
  return all.sort((a, b) => rank.get(a)! - rank.get(b)!)
}

/** Lines inside text or a comment that spans several lines. */
function longText(lines: string[], l: Lang): Set<number> {
  const out = new Set<number>()
  let inside = ''
  lines.forEach((line, i) => {
    if (inside) out.add(i)
    for (const m of line.matchAll(l === 'py' ? /"""|'''/g : l === 'go' ? /`|\/\*|\*\//g : /(?<!\\)`|\/\*|\*\//g)) {
      if (inside) { if (m[0] === inside) inside = '' }
      else if (m[0] !== '*/' && (m[0] !== '/*' || !inString(line, m.index))) inside = m[0] === '/*' ? '*/' : m[0]
    }
  })
  return out
}
