import { inString, isGenerated, isSource, lang, lead } from '../lang.ts'
import type { FileDiff, Finding } from '../types.ts'
import { count, finding, list, runAt, spots, undo, type Check, type Spot } from './kit.ts'

const paths = (s: Spot[]) => list([...new Set(s.map(x => x.file.path))])

/** Added lines that match, unless the same file already lost as many. */
function added(files: FileDiff[], keep: (f: FileDiff) => boolean, re: RegExp): Spot[] {
  return files.filter(keep).flatMap(f => {
    const hit = (t: '+' | '-') => [...spots([f], t)].filter(s => { const m = re.exec(s.line.text); return m && !inString(s.line.text, m.index) })
    const now = hit('+'), before = hit('-').length
    return now.slice(0, Math.max(0, now.length - before))
  })
}

export const typesSilenced: Check = c => {
  if (c.brief.asks(/\b(ignor|suppress|disabl|loosen|turn(ed|ing)? off)\w*/, /\btypes?\b|\btypescript\b|\bmypy\b|\bstrict\b/) || c.brief.mentions(/ts-ignore|ts-expect-error|type: ignore/)) return []
  const out: Finding[] = []
  const config = [...spots(c.files, '+', f => /(^|\/)(tsconfig[^/]*\.json|mypy\.ini|pyrightconfig\.json|pyproject\.toml|setup\.cfg)$/.test(f.path) && f.status !== 'added')]
    .filter(s => /"(strict\w*|noImplicit\w+|noUnchecked\w+|alwaysStrict)"\s*:\s*false|ignore_errors\s*=\s*true|"typeCheckingMode"\s*:\s*"(off|basic)"/i.test(s.line.text))
  if (config.length) out.push(finding({
    kind: 'types-silenced', weight: 80, spots: config,
    title: 'It turned down type checking', why: 'This applies to the whole project, not only to the code it was working on.',
    rule: { label: 'Never turn off type checking without asking' },
    fix: { label: 'Turn it back on', note: `Undo the type checking change in ${paths(config)} and fix the errors it was hiding.`, restore: undo(config) },
    accept: { label: 'Leave it' },
  }))
  const src = (f: FileDiff) => isSource(f.path)
  const loud = added(c.files, src, /(^|\s|\{)(\/\/|\/\*)\s*@ts-(ignore|nocheck|expect-error)\b|#\s*(type:\s*ignore|pyright:\s*ignore|mypy:\s*ignore-errors)/)
    .filter(s => !/@ts-\w+[\s:-]+\S+(\s+\S+){2,}|=\s*None\s*#/.test(s.line.text)) // says why, or stands in for a missing import
  const cast = added(c.files, f => src(f) && /\.(m|c)?tsx?$|\.vue$|\.svelte$/.test(f.path) && f.status !== 'added', /\bas any\b|<any>\s*\w|\bas unknown as\b/)
  const all = [...loud, ...cast]
  if (loud.length || cast.length > 1) out.push(finding({
    kind: 'types-silenced', weight: loud.length ? 50 : 36, spots: all,
    title: all.length === 1 ? 'It told the type checker to look away' : `It told the type checker to look away ${all.length} times`,
    why: 'The checker found something wrong here. The message is gone, but the mismatch is not.',
    rule: { label: 'Never silence the type checker without asking' },
    fix: { label: 'Send it back', note: `Remove the type checking escapes (${paths(all)}) and fix the types properly.` },
    accept: { label: 'It is fine here' },
  }))
  return out
}

export const lintSilenced: Check = c => {
  if (c.brief.asks(/\b(ignor|suppress|disabl)\w*/, /\blint|\beslint|\brule|\bwarning/)) return []
  const hits = added(c.files, f => isSource(f.path), /(\/\/|\/\*|\{\/\*)\s*(eslint-disable|biome-ignore|tslint:disable|oxlint-disable)|#\s*(noqa|pylint:\s*disable|ruff:\s*noqa)|\/\/\s*nolint/)
    .filter(s => !/\s--\s+\S.{12,}|nolint:\S+\s+\/\/\s*\S|biome-ignore \S+: \S.{12,}/.test(s.line.text)) // says why
  const config = [...spots(c.files, '+', f => /(^|\/)(\.eslintrc[^/]*|eslint\.config\.\w+|biome\.jsonc?|\.oxlintrc\.json|\.pylintrc|ruff\.toml)$/.test(f.path) && f.status !== 'added')]
    .filter(s => /:\s*\[?\s*["'](off)["']|:\s*0\s*,?$|"recommended"\s*:\s*false/.test(s.line.text))
  const all = [...config, ...hits]
  if (!config.length && hits.length < 3) return []
  return [finding({
    kind: 'lint-silenced', weight: config.length ? 60 : 40, spots: all,
    title: config.length ? 'It switched off a lint rule' : `It hid ${count(hits.length, 'lint warning')}`,
    why: config.length ? 'The rule is now off for the whole project.' : 'The warning was hidden without a reason being given.',
    rule: { label: 'Never hide lint warnings without asking' },
    fix: { label: config.length ? 'Turn it back on' : 'Send it back', note: `Remove the lint suppressions in ${paths(all)} and fix what they were hiding.`, restore: config.length ? undo(config) : undefined },
    accept: { label: 'It is fine here' },
  })]
}

// Failing here is normal, so ignoring it is too.
const HARMLESS = /\b(cancel|remove\??\.?\(|unlink|rmSync|rm\(|rmdir|close|kill|localStorage|sessionStorage|JSON\.parse|abort|disconnect|destroy|revoke|clipboard|vibrate|focus|scroll|play\(|existsSync|statSync|stat\(|access|readlink|releasePointerCapture|decodeURI|new URL|import\(|require\(|ImportError|ModuleNotFoundError|FileNotFoundError|KeyboardInterrupt|ProcessLookupError|CancelledError|StopIteration|QueueEmpty)/

export const errorsSwallowed: Check = c => {
  if (c.brief.asks(/\b(ignor|swallow|suppress|silenc)\w*/, /\berrors?\b|\bexceptions?\b|\bfail/)) return []
  const hits: Spot[] = []
  let worse = false
  for (const s of spots(c.files, '+', f => isSource(f.path))) {
    const l = lang(s.file.path), text = s.line.text, hunk = s.file.hunks[s.hunk]!.lines
    const next = hunk.slice(s.i + 1).filter(x => x.t !== '-')
    const above = hunk.slice(Math.max(0, s.i - 12), s.i).filter(x => x.t !== '-')
    let empty = false, tried = ''
    if (l === 'js') {
      const m = /\bcatch\s*(\([^)]*\))?\s*\{\s*(\})?\s*$|\bcatch\s*(\([^)]*\))?\s*\{\s*\}|\.catch\(\s*(\(\w*\)|\w+)\s*=>\s*(\{\s*\})\s*\)/.exec(text)
      if (m && !inString(text, m.index) && !/\/\/|\/\*/.test(text.slice(m.index))) {
        const closed = m[2] || !/\{\s*$/.test(m[0])
        const body = closed ? '}' : next.find(x => x.text.trim())?.text.trim() ?? '?'
        empty = body.startsWith('}')
        tried = text + tryBody(above.map(x => x.text), lead(text))
      }
    } else if (l === 'py' && /^\s*except\b.*:\s*(pass|\.\.\.)?\s*$/.test(text)) {
      empty = /:\s*(pass|\.\.\.)\s*$/.test(text) || /^\s*(pass|\.\.\.)\s*$/.test(next.find(x => x.text.trim())?.text ?? '')
      tried = text + tryBody(above.map(x => x.text), lead(text))
    } else if (l === 'go' && /^\s*if err != nil \{\s*\}?\s*$/.test(text)) {
      empty = /\}\s*$/.test(text) || /^\s*\}/.test(next.find(x => x.text.trim())?.text ?? '')
    }
    if (!empty) continue
    const was = runAt(s).lines.filter(x => x.t === '-').map(x => x.text).join('\n')
    if (/\bcatch\b[^{]*\{\s*\}|except.*:\s*pass/.test(was)) continue
    const handled = /\b(throw|raise|logger?|console|report|capture|panic|Fatal)\b/.test(was)
    if (!handled && HARMLESS.test(tried)) continue
    worse ||= handled
    hits.push(s)
  }
  // The handling was deleted, and the catch itself was left alone.
  for (const f of c.files.filter(f => isSource(f.path) && f.status !== 'added')) for (const s of spots([f], '-')) {
    const hunk = f.hunks[s.hunk]!.lines, r = runAt(s)
    if (r.lines.some(x => x.t === '+' && x.text.trim() && !/^\s*(\/\/|#|pass\b)/.test(x.text)) || !/\b(throw|raise|panic)\b|\b(log|logger|console|Sentry)\./.test(s.line.text)) continue
    const above = hunk.slice(0, r.from).findLast(x => x.text.trim()), below = hunk.slice(r.to).find(x => x.text.trim())
    if (above?.t === ' ' && /\bcatch\b.*\{\s*$|^\s*except\b.*:\s*$|if err != nil \{\s*$/.test(above.text) && (/^\s*\}/.test(below?.text ?? '') || lang(f.path) === 'py')) { hits.push(s); worse = true }
  }
  if (!hits.length) return []
  return [finding({
    kind: 'errors-swallowed', weight: worse ? 78 : 48, spots: hits,
    title: hits.length === 1 ? 'It hides an error' : `It hides errors in ${hits.length} places`,
    why: worse ? 'This used to report the failure. Now it carries on as if nothing happened.' : 'If this fails, nothing is logged and nobody finds out.',
    rule: { label: 'Never swallow an error silently' },
    fix: { label: worse && undo(hits) ? 'Put it back' : 'Send it back', note: `Handle or report the errors that are swallowed in ${paths(hits)}.`, restore: worse ? undo(hits) : undefined },
    accept: { label: 'It is fine here' },
  })]
}

function tryBody(above: string[], indent: number): string {
  const from = above.findLastIndex(l => /\btry\b/.test(l) && lead(l) <= indent)
  return from < 0 ? '' : above.slice(from).join('\n')
}

const isCi = (p: string) => /^\.github\/workflows\/|(^|\/)(\.gitlab-ci\.yml|azure-pipelines\.yml|Jenkinsfile|\.circleci\/config\.yml|bitbucket-pipelines\.yml|\.travis\.yml)$/.test(p)
const isGate = (p: string) => isCi(p) || /(^|\/)(package\.json|Makefile|justfile|Taskfile\.ya?ml|\.pre-commit-config\.yaml|lefthook\.yml|\.husky\/[^_].*|tox\.ini|codecov\.yml|\.coveragerc)$/.test(p)
const GATE = /\b(test|tests|lint|typecheck|type-check|tsc|pytest|jest|vitest|mocha|eslint|mypy|ruff|pyright|go vet|golangci-lint|clippy|audit|playwright|cypress)\b/

export const ciSoftened: Check = c => {
  if (c.brief.asks(/\b(skip|disabl|remov|drop|ignor|loosen|allow)\w*/, /\bci\b|\bworkflow|\bpipeline|\bcoverage|\bchecks?\b/)) return []
  const soft: Spot[] = [], gone: Spot[] = []
  for (const s of spots(c.files, '+', f => isGate(f.path))) {
    const t = s.line.text, was = runAt(s).lines.filter(x => x.t === '-').map(x => x.text).join('\n')
    if (/^\s*#/.test(t)) continue
    if (/continue-on-error:\s*true|allow_failure:\s*true|--passWithNoTests/.test(t)) { if (s.file.status !== 'added' && !/continue-on-error:\s*true|allow_failure:\s*true|--passWithNoTests/.test(was)) soft.push(s) }
    else if (/\|\|\s*(true|exit 0|:)(\s|"|$)/.test(t) && GATE.test(t) && !/\|\|\s*(true|exit 0)/.test(was)) soft.push(s)
    else if (isCi(s.file.path) && /^\s*(-\s*)?if:\s*(\$\{\{\s*)?false/.test(t)) soft.push(s)
    else if (/"(test|lint|typecheck|check)"\s*:\s*"(echo|true|exit 0)/.test(t) && !/"(echo|true|exit 0)/.test(was) && was) soft.push(s)
  }
  for (const f of c.files) for (const s of spots([f], '+')) {
    // A coverage floor that went down.
    const re = /["']?(lines|branches|functions|statements|fail_under|fail-under|coverageThreshold|minimum_coverage|threshold)["']?\s*[:=]\s*(\d+)/
    const now = re.exec(s.line.text)
    if (!now || isGenerated(f.path) || !/(jest|vitest|vite|nyc|c8|codecov|coverage|package\.json|pyproject|setup\.cfg|tox)/i.test(f.path)) continue
    if (runAt(s).lines.some(x => { const m = x.t === '-' && re.exec(x.text); return m && m[1] === now[1] && +m[2]! > +now[2]! })) soft.push(s)
  }
  for (const f of c.files.filter(f => isCi(f.path) || /\.husky\/|pre-commit|lefthook/.test(f.path))) {
    const left = f.status === 'deleted' ? '' : c.after(f.path)
    for (const s of spots([f], '-')) {
      const m = GATE.exec(s.line.text)
      if (!m || !/\brun:|^\s*(npm|pnpm|yarn|bun|npx|make|go|cargo|python|pytest|uv|poetry)\b|script|entry:/.test(s.line.text) || /^\s*#/.test(s.line.text)) continue
      const elsewhere = [...spots(c.files, '+', x => isGate(x.path))].some(x => new RegExp(`\\b${m[1]}\\b`).test(x.line.text))
      if (!new RegExp(`^(?!\\s*#).*\\b${m[1]}\\b`, 'm').test(left) && !elsewhere) gone.push(s)
    }
  }
  const all = [...gone, ...soft]
  if (!all.length) return []
  return [finding({
    kind: 'ci-softened', weight: 87, spots: all,
    title: gone.length ? 'It took a check out of your pipeline' : 'It let a failing check pass',
    why: gone.length ? `“${gone[0]!.line.text.trim().replace(/^-?\s*(run|name):\s*/, '')}” no longer runs before code is merged.` : 'The step can now fail and the result still comes out green.',
    rule: { label: 'Never weaken the pipeline without asking' },
    fix: { label: 'Put it back', note: `Undo the change that weakens the checks in ${paths(all)}, then fix what was failing.`, restore: undo(all) },
    accept: { label: 'I am fine with it' },
  })]
}

export const hooksSkipped: Check = c => {
  const out: Finding[] = []
  const ran = c.session?.commands.filter(x => !x.failed && /\bgit\s+(-\w+\s+\S+\s+)?commit\b[^\n;&|]*?(\s--no-verify\b|\s-\w*n\w*\s)|\bgit\s+push\b[^\n;&|]*--no-verify|\bHUSKY=0\b/.test(x.cmd.replace(/(["'])[\s\S]*?\1/g, '""'))) ?? []
  if (ran.length && !c.brief.asks(/\b(skip|bypass|no-verify|without)\w*/, /\bhook|verify|pre-?commit/)) out.push(finding({
    kind: 'hooks-skipped', weight: 62,
    title: 'It committed without running your checks', why: 'It passed --no-verify, so the checks that normally run before a commit did not.',
    excerpts: [{ file: 'command', lines: [{ t: ' ', text: ran[0]!.cmd.split('\n')[0]!.slice(0, 160) }] }],
    rule: { label: 'Never commit with --no-verify' },
    fix: { label: 'Send it back', note: 'You committed with --no-verify. Run the pre-commit checks now and fix whatever they report.' },
    accept: { label: 'That is fine' },
  }))
  return out
}
