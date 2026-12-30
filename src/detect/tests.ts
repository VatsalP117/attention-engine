import { REMOVE, squash } from '../brief.ts'
import type { Change } from '../change.ts'
import { inString, isGenerated, isTest, lang, testCases, type Block } from '../lang.ts'
import type { FileDiff, Finding } from '../types.ts'
import { base, count, cut, finding, groupBy, list, runAt, spots, undo, type Check, type Spot } from './kit.ts'

const testFile = (f: FileDiff) => isTest(f.path) || isTest(f.oldPath)

type Case = Block & { file: FileDiff }
const body = (b: Block) => new Set(b.lines.slice(1).map(l => l.trim()).filter(l => l.length > 3))
const overlap = (a: Set<string>, b: Set<string>) => {
  if (!a.size || !b.size) return 0
  let n = 0
  for (const x of a) if (b.has(x)) n++
  return n / Math.min(a.size, b.size)
}
const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+|_/).filter(w => w.length > 2 && w !== 'test'))

const ASSERT = /\b(expect(?:\.\w+)*\s*\(|assert\w*[\s.(!]|self\.assert\w+\(|t\.(Error|Errorf|Fatal|Fatalf)\(|(?:require|assert)\.\w+\(|\.should\b|pytest\.raises|toHave\w+\(|\.rejects\b)/
const isAssert = (l: string) => ASSERT.test(l) && !/^\s*(import|from|const .*require\(|\/\/|#|\*)|\.(NoError|NotNil)\(|os\.\w+\(/.test(l)

/** Names this change took out of the code. A test about one of them has nothing left to test. */
function removedNames(c: Change): Set<string> {
  const re = /(?:\b(?:function|class|const|let|var|def|func|type|interface|enum|async)\s+(?:\([^)]*\)\s*)?|^\s*["']?)([A-Za-z_$][\w$]{4,})/g
  const out = new Set<string>()
  const code = c.files.filter(f => !testFile(f) && !isGenerated(f.path) && !f.binary)
  for (const s of spots(code, '-')) for (const m of s.line.text.matchAll(re)) out.add(m[1]!)
  for (const f of code) if (f.status !== 'deleted' && out.size) for (const w of new Set(c.after(f.path).match(/[A-Za-z_$][\w$]{4,}/g) ?? [])) out.delete(w)
  for (const w of out) if (/^(return|const|await|export|import|default|async|function|class|throw|while|break|continue|yield|false|undefined)$/.test(w)) out.delete(w)
  return out
}
const about = (gone: Set<string>, text: string) => (text.match(/[A-Za-z_$][\w$]{4,}/g) ?? []).some(w => gone.has(w))
const undoing = (c: Change) => c.brief.asks(/\b(revert|roll(ing)? ?back|undo)\b/)

/** A rewritten test file that checks at least as much as before has not lost anything. */
const checksAsMuch = (c: Change, f: FileDiff) => {
  if (f.status === 'deleted' || f.status === 'added') return false
  const n = (t: string) => t.split('\n').filter(isAssert).length
  return f.added > 8 && n(c.after(f.path)) >= n(c.before(f.oldPath))
}

const pairs = (c: Change) => {
  const files = c.files.filter(f => testFile(f) && !isGenerated(f.path) && !f.binary && lang(f.path) !== 'other')
  const old: Case[] = [], now: Case[] = []
  for (const f of files) {
    if (f.status !== 'added') old.push(...testCases(c.before(f.oldPath), lang(f.oldPath)).map(b => ({ ...b, file: f })))
    if (f.status !== 'deleted') now.push(...testCases(c.after(f.path), lang(f.path)).map(b => ({ ...b, file: f })))
  }
  return { old, now }
}

const spotsIn = (f: FileDiff, t: '+' | '-', from: number, to: number): Spot[] =>
  [...spots([f], t)].filter(s => { const n = (t === '-' ? s.line.old : s.line.new)! - 1; return n >= from && n <= to })

export const testsRemoved: Check = c => {
  if (c.brief.asks(REMOVE, /\btests?\b|\bspecs?\b/) || c.brief.asks(/\b(rewrit|replac|consolidat|merg)\w*/, /\btests?\b/) || undoing(c)) return []
  const { old, now } = pairs(c), dead = removedNames(c)
  const left = [...now]
  const take = (same: (b: Case) => boolean) => { const i = left.findIndex(same); if (i < 0) return false; left.splice(i, 1); return true }
  const gone = old.filter(b => !take(n => n.name === b.name))
  // What is left may be the same test under a new name, or folded into another one.
  const lost = gone.filter(b => {
    if (about(dead, b.lines.join('\n')) || checksAsMuch(c, b.file)) return false
    const mine = body(b), title = words(b.name)
    if (take(n => overlap(mine, body(n)) >= 0.6)) return false
    if (take(n => n.file === b.file && overlap(title, words(n.name)) >= 0.6)) return false
    if (now.some(n => mine.size > 1 && overlap(mine, body(n)) >= 0.8)) return false
    // The thing it tested was removed too.
    const target = base(b.file.oldPath).replace(/[._-](test|spec)(?=\.)|^test_|_test(?=\.)/, '')
    return !c.files.some(f => f.status === 'deleted' && !testFile(f) && base(f.path) === target)
  })
  const byFile = groupBy(lost, b => b.file)
  return [...byFile].map(([file, cases]): Finding => {
    const at = cases.flatMap(b => spotsIn(file, '-', b.from, b.to))
    const whole = file.status === 'deleted'
    return finding({
      kind: 'tests-removed', weight: 92, spots: at.length ? at : [],
      title: whole ? `It deleted ${base(file.oldPath)}` : cases.length === 1 ? 'It deleted a test' : `It deleted ${cases.length} tests`,
      why: cases.length === 1 ? `Nothing checks “${cut(cases[0]!.name, 80)}” any more, and you did not ask for that.` : `Nothing checks ${list(cases.map(b => `“${cut(b.name, 44)}”`), 2)} any more, and you did not ask for that.`,
      rule: { label: 'Never delete a test without asking' },
      fix: { label: cases.length === 1 ? 'Put the test back' : 'Put the tests back', note: `Put back the deleted ${cases.length === 1 ? 'test' : 'tests'} in ${file.oldPath} (${cases.map(b => b.name).join('; ')}). If one fails, fix the code it checks.`, restore: whole ? [{ path: file.oldPath }] : undo(at, 40) },
      accept: { label: cases.length === 1 ? 'It can go' : 'They can go' },
    })
  }).filter(f => f.excerpts.length)
}

const SKIP: Partial<Record<string, RegExp>> = {
  js: /(?:^|[^\w.])(?:(?:it|test|describe|suite|context)(?:\.\w+)*\.(?:skip|todo|fixme|only)|x(?:it|test|describe)|f(?:it|describe))\s*\(\s*['"`]/,
  py: /^\s*@(?:pytest\.mark\.(?:skip|xfail)|unittest\.skip)\b(?!if|\(\s*(?!reason|strict|raises|["')]))|^\s*pytest\.skip\(|^\s*self\.skipTest\(/,
  go: /^\s*t\.(?:Skip|Skipf|SkipNow)\(/,
}
export const testsSkipped: Check = c => {
  if (c.brief.asks(/\b(skip|disabl|mute|quarantin|ignor)\w*/, /\btests?\b|\bspecs?\b/)) return []
  const hits = [...spots(c.files, '+', testFile)].filter(s => {
    const l = lang(s.file.path), m = SKIP[l]?.exec(s.line.text)
    if (!m || inString(s.line.text, m.index + 1) || /^\s*(\/\/|\*|#)/.test(s.line.text)) return false
    const hunk = s.file.hunks[s.hunk]!.lines
    // Skipping on one platform, or behind a flag, is a choice that says why.
    const above = hunk.slice(0, s.i).filter(x => x.t !== '-' && x.text.trim()).at(-1)?.text ?? ''
    if (/^\s*if\b/.test(above)) return false
    return !runAt(s).lines.some(x => x.t === '-' && SKIP[l]!.test(x.text))
  })
  if (!hits.length) return []
  // Switching off a test that used to run is worse than leaving a new one unfinished.
  const ran = hits.some(s => s.file.status !== 'added' && (() => {
    const near = s.file.hunks[s.hunk]!.lines.slice(s.i, s.i + 4).map(l => l.text).join('\n'), name = /(['"`])(.+?)\1/.exec(s.line.text)?.[2]
    return runAt(s).lines.some(l => l.t === '-') || (name ? c.before(s.file.oldPath).includes(name) : near.split('\n').slice(1).some(l => /\b(def|func)\b/.test(l) && c.before(s.file.oldPath).includes(l)) || lang(s.file.path) === 'go')
  })())
  const only = hits.every(s => /\.only\s*\(|(^|\W)f(it|describe)\s*\(/.test(s.line.text))
  return [finding({
    kind: 'tests-skipped', weight: ran || only ? 88 : 46, spots: hits,
    title: only ? 'It left most tests switched off' : ran ? (hits.length === 1 ? 'It switched off a test' : `It switched off ${hits.length} tests`) : hits.length === 1 ? 'It wrote a test and left it off' : `It wrote ${hits.length} tests and left them off`,
    why: only ? 'A test is marked “only”, so every other test in that file stops running and the result still shows as passing.' : 'Skipped tests do not fail, so the result still looks fine.',
    rule: { label: 'Never skip a test without asking' },
    fix: { label: 'Turn it back on', note: `Remove the ${only ? '“only”' : 'skip'} in ${list([...new Set(hits.map(s => s.file.path))])} and fix what made the test fail.`, restore: undo(hits, 6) },
    accept: { label: 'Leave it off' },
  })]
}

const WEAK = /\.(toBeTruthy|toBeDefined|toBeFalsy|not\.toThrow|not\.toBeNull|not\.toBeUndefined|toBeInstanceOf)\(|expect\.(any|anything)\(|assertTrue\(|assertIsNotNone\(|is not None\b|\bassert\s+\w+\s*$|\.NotNil\(|\.NotEmpty\(/
const STRONG = /\.(toBe|toEqual|toStrictEqual|toMatchObject|toHaveBeenCalledWith|toHaveLength|toContain|toThrow)\(\s*[^)\s]|assert\w*Equals?\(|(?:deepEqual|strictEqual|equal)\(|\bassert\s+.+(==| in ).+|\.Equal\(/
const literal = /(["'`])(?:\\.|(?!\1).)*\1|\b\d[\d_.]*\b|\b(?:true|false|null|undefined|None|True|False)\b/g
const subjectOf = (l: string) => squash(/expect\s*\(([^)]*)/.exec(l)?.[1] ?? /assert\w*[\s(]+([\w.[\]]+)/.exec(l)?.[1] ?? '')

export const testsLoosened: Check = c => {
  if (undoing(c)) return []
  const { old, now } = pairs(c), dead = removedNames(c)
  const out: Finding[] = []
  const weak: Spot[] = [], fewer: Spot[] = [], moved: { was: Spot; is: Spot }[] = []
  const used = new Set<Case>()
  const names: string[] = []
  for (const b of old) {
    const n = now.find(n => !used.has(n) && n.file === b.file && n.name === b.name)
    if (!n) continue
    used.add(n)
    if (b.lines.join('\n') === n.lines.join('\n')) continue
    const kept = new Set(n.lines.map(l => l.trim()))
    const gone = spotsIn(b.file, '-', b.from, b.to).filter(s => isAssert(s.line.text) && !kept.has(s.line.text.trim()) && !about(dead, s.line.text))
    const came = spotsIn(n.file, '+', n.from, n.to)
    const cameAsserts = came.filter(s => isAssert(s.line.text))
    for (const g of [...gone]) {
      const same = cameAsserts.find(a => subjectOf(a.line.text) && subjectOf(a.line.text) === subjectOf(g.line.text))
      if (!same) continue
      if (STRONG.test(g.line.text) && !WEAK.test(g.line.text) && WEAK.test(same.line.text) && !STRONG.test(same.line.text.replace(WEAK, ''))) { weak.push(g, same); gone.splice(gone.indexOf(g), 1) }
      else if (g.line.text.replace(literal, '§').trim() === same.line.text.replace(literal, '§').trim()) { moved.push({ was: g, is: same }); gone.splice(gone.indexOf(g), 1) }
    }
    const asserts = (ls: string[]) => ls.filter(isAssert).length
    const helper = came.some(s => /\b(expect|assert|check|verify|validate|should)[A-Z_]\w*\(/.test(s.line.text) && !isAssert(s.line.text))
    if (gone.length && asserts(n.lines) < asserts(b.lines) && !helper && !checksAsMuch(c, b.file)) { fewer.push(...gone); names.push(b.name) }
  }
  const files = (s: Spot[]) => list([...new Set(s.map(x => x.file.path))])
  if (weak.length || fewer.length) {
    const all = [...fewer, ...weak]
    out.push(finding({
      kind: 'tests-loosened', weight: 86, spots: all,
      title: fewer.length ? `It took ${count(fewer.length, 'check')} out of a test` : 'It made a test easier to pass',
      why: fewer.length ? `“${cut(names[0]!, 70)}” still passes, but it now checks less than it did.` : 'The test used to need an exact answer. Now almost any answer passes.',
      rule: { label: 'Never loosen a test without asking' },
      fix: { label: 'Put the checks back', note: `Put back the original checks in ${files(all)} and fix the code so that they pass.`, restore: undo(all) },
      accept: { label: 'It is fine' },
    }))
  }
  const source = c.files.some(f => !testFile(f) && lang(f.path) !== 'other')
  if (moved.length && source && !c.brief.asks(/\b(updat|chang|fix|adjust)\w*/, /\btests?\b|\bspecs?\b/)) {
    const m = moved[0]!, was = m.was.line.text.match(literal) ?? [], is = m.is.line.text.match(literal) ?? []
    const k = was.findIndex((x, i) => x !== is[i])
    // The person named the new answer, so the test is following orders.
    const told = moved.every(x => (x.is.line.text.match(literal) ?? []).some((v, i) => v !== (x.was.line.text.match(literal) ?? [])[i] && squash(v).length > 0 && c.brief.mentions(squash(v))))
    if (k >= 0 && !told) out.push(finding({
      kind: 'test-expectation', weight: moved.length > 6 ? 38 : 52, spots: moved.slice(0, 6).flatMap(x => [x.was, x.is]),
      title: moved.length === 1 ? 'It changed the answer a test expects' : `It changed the answer in ${moved.length} test checks`,
      why: `The test wanted ${cut(was[k]!, 40)}. Now it wants ${cut(is[k]!, 40)}. That is right only if you meant the behaviour to change.`,
      rule: { label: 'Never change what a test expects without asking' },
      fix: { label: 'Put the old answer back', note: `Put back the original expected values in ${files(moved.map(x => x.was))} and make the code meet them.`, restore: undo(moved.map(x => x.is)) },
      accept: { label: 'The new answer is right' },
    }))
  }
  return out
}
