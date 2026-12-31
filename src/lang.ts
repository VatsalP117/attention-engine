export type Lang = 'js' | 'py' | 'go' | 'sql' | 'other'

export const lang = (p: string): Lang =>
  /\.(m|c)?(t|j)sx?$|\.(vue|svelte|astro)$/.test(p) ? 'js' : /\.pyi?$/.test(p) ? 'py' : /\.go$/.test(p) ? 'go' : /\.sql$/.test(p) ? 'sql' : 'other'

export const isTest = (p: string) =>
  /(^|\/)(__tests__|__mocks__|tests?|spec|specs|e2e|cypress|fixtures?|testdata|__snapshots__|playwright)\//i.test(p) ||
  /[._-](test|spec|cy|e2e)\.\w+$/i.test(p) || /(^|\/)(test_[^/]*|conftest)\.py$/.test(p) || /_test\.(go|py)$/.test(p)

/** Files a tool writes. Nobody reviews these line by line. */
export const isGenerated = (p: string) =>
  /(^|\/)(node_modules|dist|build|out|vendor|third_party|\.next|generated|__generated__|coverage|\.yarn|target|site-packages)\//.test(p) ||
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|poetry\.lock|uv\.lock|Pipfile\.lock|Cargo\.lock|go\.sum|composer\.lock|Gemfile\.lock)$/.test(p) ||
  /\.(min\.(js|css)|map|snap|pb\.go|lock)$|_pb2(_grpc)?\.pyi?$|\.gen(erated)?\.\w+$/.test(p)

export const isDoc = (p: string) => /\.(md|mdx|txt|rst|adoc|html?)$/i.test(p) || /(^|\/)(docs?|examples?|samples?)\//i.test(p)

/** Code that ships: worth reading for risky changes. */
export const isSource = (p: string) => lang(p) !== 'other' && !isTest(p) && !isGenerated(p) && !isDoc(p)

const comment = { js: /^\s*(\/\/|\/\*|\*)/, py: /^\s*#/, go: /^\s*(\/\/|\/\*|\*)/, sql: /^\s*--/, other: /^\s*(#|\/\/)/ }
export const isComment = (line: string, l: Lang) => comment[l].test(line)

/** Whether a position falls inside a quoted string or a regular expression on its line. */
export function inString(line: string, at: number): boolean {
  let q = ''
  for (let i = 0; i < at; i++) {
    const c = line[i]!
    if (c === '\\') { i++; continue }
    if (q) { if (c === q) q = '' }
    else if (c === "'" || c === '"' || c === '`') q = c
    else if (c === '/' && line[i + 1] !== '/' && line[i + 1] !== '*' && line[i - 1] !== '*' && /(^|[=(,:!&|?[{;>]|return)\s*$/.test(line.slice(0, i))) q = '/'
  }
  return q !== ''
}

export const lead = (l: string) => /^\s*/.exec(l)![0].replaceAll('\t', '    ').length

/** Last line of the indented block that starts at a line. Good enough for code a formatter has touched. */
export function blockEnd(lines: string[], from: number): number {
  const base = lead(lines[from]!)
  let end = from
  for (let i = from + 1; i < lines.length; i++) {
    const l = lines[i]!
    if (!l.trim()) continue
    if (lead(l) > base) { end = i; continue }
    if (lead(l) === base && /^\s*[)\]}]/.test(l)) {
      end = i
      if (/[{:]\s*$|=>\s*$/.test(l)) continue // the end of a long list of arguments
      return end
    }
    return end
  }
  return end
}

export type Block = { name: string; from: number; to: number; lines: string[] }

const FN: Partial<Record<Lang, RegExp[]>> = {
  js: [
    /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)/,
    /^\s*(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|(?:\([^)]*\)|[\w$]+)\s*(?::[^=]+)?=>|\($)/,
    /^\s+(?:public |private |protected |static |async |override |readonly )*(?!if\b|for\b|while\b|switch\b|catch\b|return\b|function\b)([\w$#]+)\s*\([^)]*\)\s*(?::[^{]+)?\{\s*$/,
  ],
  py: [/^\s*(?:async\s+)?def\s+(\w+)/],
  go: [/^func\s+(?:\([^)]*\)\s*)?(\w+)/],
}

export function functions(text: string, l: Lang): Block[] {
  const res = FN[l]
  if (!res) return []
  const lines = text.split('\n'), out: Block[] = []
  lines.forEach((line, from) => {
    for (const re of res) {
      const m = re.exec(line)
      if (m) { const to = blockEnd(lines, from); out.push({ name: m[1]!, from, to, lines: lines.slice(from, to + 1) }); return }
    }
  })
  return out
}

const CASE: Partial<Record<Lang, RegExp>> = {
  js: /^\s*(?:it|test|specify)(?:\.\w+)*(?:\([^)]*\))?\s*\(\s*(['"`])(.+?)\1/,
  py: /^\s*(?:async\s+)?def\s+()(test_?\w*)/,
  go: /^func\s+()((?:Test|Fuzz)\w+)\s*\(/,
}

export function testCases(text: string, l: Lang): Block[] {
  const re = CASE[l]
  if (!re) return []
  const lines = text.split('\n')
  return lines.flatMap((line, from) => {
    const m = re.exec(line)
    if (!m) return []
    const to = blockEnd(lines, from)
    return [{ name: m[2]!, from, to, lines: lines.slice(from, to + 1) }]
  })
}
