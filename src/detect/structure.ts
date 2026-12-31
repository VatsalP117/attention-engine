import { builtinModules } from 'node:module'
import { dirname, join, normalize } from 'node:path/posix'
import { REMOVE, squash } from '../brief.ts'
import { onDisk, readMany, type Change } from '../change.ts'
import { grepTree, tryGit } from '../git.ts'
import { functions, isDoc, isGenerated, isSource, isTest, lang, type Block } from '../lang.ts'
import type { Finding, Restore } from '../types.ts'
import { base, count, finding, groupBy, list, spots, type Check, type Spot } from './kit.ts'

type Dep = { name: string; dev: boolean; file: string; spot?: Spot }

/** Every package named anywhere in the repository. In a monorepo, a package used next door is not new. */
function known(c: Change, tree: string): Set<string> {
  const paths = [...(tree === c.base ? c.had : c.has)].filter(p => !isGenerated(p) && /(^|\/)(package\.json|requirements[^/]*\.(txt|in)|requirements\/[^/]+|pyproject\.toml|go\.mod|pnpm-workspace\.yaml)$/.test(p))
  const out = new Set<string>()
  for (const [p, t] of readMany(c.root, tree, paths.slice(0, 400))) {
    if (p.endsWith('.json')) {
      const j = json(t)
      if (j) for (const w of Object.values(j.scripts ?? {}).join(' ').match(/[@\w][\w./-]*/g) ?? []) out.add(w)
      if (j) for (const n of [j.name, ...Object.keys({ ...j.dependencies, ...j.devDependencies, ...j.peerDependencies, ...j.optionalDependencies })]) if (n) out.add(n)
    } else for (const m of t.matchAll(/[A-Za-z@][\w./-]*/g)) out.add(m[0].toLowerCase())
  }
  return out
}

const json = (t: string): any => { try { return JSON.parse(t) } catch { return null } }

function newDeps(c: Change): Dep[] {
  const out: Dep[] = []
  for (const f of c.files) {
    if (f.status !== 'modified' || isGenerated(f.path)) continue
    const plus = [...spots([f], '+')], push = (name: string, dev: boolean) => {
      const spot = plus.find(s => s.line.text.includes(name))
      if (spot && !out.some(d => d.name === name)) out.push({ name, dev, file: f.path, spot })
    }
    if (base(f.path) === 'package.json') {
      const a = json(c.before(f.path)), b = json(c.after(f.path))
      if (!a || !b) continue
      const all = (p: any) => ({ ...p.dependencies, ...p.devDependencies, ...p.optionalDependencies, ...p.peerDependencies })
      // Scaffolding a project from nothing is expected to bring packages.
      const had = all(a)
      if (!Object.keys(had).length) continue
      for (const [name, v] of Object.entries(all(b))) if (!(name in had) && !name.startsWith('@types/') && !/^(workspace|file|link):/.test(String(v))) push(name, !b.dependencies?.[name])
    } else if (/(^|\/)requirements[\w.-]*\.txt$/.test(f.path)) {
      const names = (t: string) => new Set(t.split('\n').flatMap(l => /^\s*([A-Za-z][\w.-]*)/.exec(l)?.[1]?.toLowerCase() ?? []))
      const had = names(c.before(f.path))
      for (const n of had.size ? names(c.after(f.path)) : []) if (!had.has(n)) push(n, /dev|test/.test(f.path))
    } else if (base(f.path) === 'pyproject.toml') {
      const names = (t: string) => new Set([...t.matchAll(/^\s*["']([A-Za-z][\w.-]*)(?:\[[^\]]*\])?\s*(?:[<>=~!;@ ][^"']*)?["'],?\s*$/gm)].map(m => m[1]!))
      const had = names(c.before(f.path))
      for (const n of had.size ? names(c.after(f.path)) : []) if (!had.has(n)) push(n, false)
    } else if (base(f.path) === 'go.mod') {
      const names = (t: string) => new Set([...t.matchAll(/^\s*(?:require\s+)?([\w.-]+\.\w+\/\S+)\s+v\S+(?!.*\/\/ indirect)/gm)].filter(m => !/\/\/ indirect/.test(m.input.slice(m.index, m.input.indexOf('\n', m.index + 1)))).map(m => m[1]!))
      const had = names(c.before(f.path))
      for (const n of names(c.after(f.path))) if (!had.has(n)) push(n, false)
    }
  }
  return out
}

export const dependencies: Check = c => {
  if (c.brief.asks(/\b(install|add|updat|bump|use|pull in|bring in|adopt|switch to|migrate to|set ?up|upgrade)(e|ing)?\b/, /\b(package|librar|dependenc|npm|pip)\w*/)) return []
  const told = (n: string) => {
    const parts = n.replace(/^@/, '').split(/[/.-]/).filter(p => p.length > 2 && !/^(com|org|github|core|react|node|js|types|cli|plugin|the|client|sdk|py|python)$/.test(p))
    // "redis" in a prompt covers ioredis.
    const inside = c.brief.sentences.some(s => (s.match(/[a-z][a-z0-9]{3,}/g) ?? []).some(w => !/^(react|node|type|core|test|tool|util|load|file|data|code|page|form|date|this|that|with)s?$/.test(w) && squash(n).includes(w)))
    return inside || c.brief.mentions(n) || parts.some(p => c.brief.mentions(p))
  }
  const had = known(c, c.base), deps = newDeps(c).filter(d => !had.has(d.name) && !had.has(d.name.toLowerCase()) && !/^py\d/.test(d.name) && !told(d.name))
  if (!deps.length) return []
  const live = deps.filter(d => !d.dev)
  return [finding({
    kind: 'dependency', weight: live.length ? 58 : 38, spots: deps.map(d => d.spot!),
    title: deps.length === 1 ? `It added a package: ${deps[0]!.name}` : `It added ${deps.length} packages`,
    why: deps.length === 1 ? `${live.length ? 'It ships with your product' : 'It is used while developing'}, and you did not ask for it.` : `${list(deps.map(d => d.name), 4)}. You did not ask for ${deps.length === 2 ? 'either' : 'any'} of them.`,
    rule: { label: 'No new packages without asking' },
    fix: { label: 'Do without it', note: `Remove ${list(deps.map(d => d.name), 8)} and do the same thing with what the project already has.` },
    accept: { label: deps.length === 1 ? 'Keep it' : 'Keep them' },
  })]
}

const JS_IMPORT = /(?:^\s*(?:import|export)\b[^'"`;]*?\bfrom\s*|^\s*import\s*|^\s*\}\s*from\s*|\b(?:require|import)\(\s*)(['"])([^'"]+)\1/
const EXT = ['', '.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.json', '.vue', '.svelte', '/index.ts', '/index.tsx', '/index.js', '/index.jsx', '/index.mjs', '/index.d.ts']

function resolveJs(from: string, to: string, has: (p: string) => boolean): string | null {
  const p = normalize(join(dirname(from), to.replace(/[?#].*$/, '')))
  for (const e of EXT) if (has(p + e)) return p + e
  const bare = p.replace(/\.(m|c)?jsx?$/, '')
  if (bare !== p) for (const e of ['.ts', '.tsx', '.mts', '.cts', '.d.ts']) if (has(bare + e)) return bare + e
  return null
}

export const brokenImports: Check = c => {
  const bad: { s: Spot; to: string; what: 'file' | 'package' | 'name' }[] = []
  const has = (p: string) => c.has.has(p) || onDisk(c.root, p) && !c.had.has(p)
  let all: Set<string> | undefined
  const aliases = [...c.has].filter(p => /(^|\/)((ts|js)config[^/]*\.json|vite\.config\.\w+|webpack\.config\.\w+|babel\.config\.\w+|deno\.jsonc?|import_map\.json)$/.test(p)).map(p => c.after(p)).join('\n')
  for (const s of spots(c.files, '+', f => lang(f.path) === 'js' && !isGenerated(f.path) && !/fixture|testdata|__mocks__|template/i.test(f.path))) {
    const t = s.line.text, m = JS_IMPORT.exec(t)
    if (!m || /^\s*(\/\/|\*)/.test(t) || /^\s*['"`]/.test(t)) continue
    if (/\b(require|import)\($/.test(t.slice(0, m.index + m[0].indexOf(m[1]!)).trimEnd()) && (t.slice(0, m.index).match(/["'`]/g)?.length ?? 0) % 2) continue
    const to = m[2]!
    if (/^\.{1,2}(\/|$)/.test(to)) {
      if (/\$types|\+types|generated|\/dist\/|\/build\/|\.(css|scss|svg|png|jpe?g|webp|woff2?|wasm|graphql|gql|html|md|txt|sql)(\?|$)/.test(to)) continue
      const file = resolveJs(s.file.path, to, has)
      if (!file) { if (!ignored(c, normalize(join(dirname(s.file.path), to)))) bad.push({ s, to, what: 'file' }); continue }
      const names = /import\s+(?:type\s+)?(?:\w+\s*,\s*)?\{([^}]+)\}/.exec(t)?.[1]?.split(',').map(x => x.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]!).filter(Boolean) ?? []
      if (!names.length || !c.has.has(file) || lang(file) !== 'js' || /\.(vue|svelte)$/.test(file)) continue
      const text = c.after(file)
      if (/export\s*\*|module\.exports|exports\./.test(text)) continue
      for (const n of names) if (n !== 'default' && !new RegExp(`(^|[^\\w$])${n.replace(/\$/g, '\\$')}([^\\w$]|$)`).test(text)) bad.push({ s, to: `${n} from ${to}`, what: 'name' })
    } else if (/^(@[\w-]+\/)?[a-z][\w.-]*(\/|$)/.test(to) && !to.startsWith('node:')) {
      const pkg = to.startsWith('@') ? to.split('/').slice(0, 2).join('/') : to.split('/')[0]!
      all ??= known(c, c.now)
      if (![...c.has].some(p => base(p) === 'package.json') || all.has(pkg) || all.has('@types/' + pkg.replace(/^@/, '').replace('/', '__'))) continue
      if (builtinModules.includes(pkg) || /^(virtual|astro|bun|cloudflare|vscode|electron|server-only|client-only|deno)$/.test(pkg)) continue
      if (aliases.includes(`"${pkg}`) || aliases.includes(`'${pkg}`) || aliases.includes(`"${pkg.split('/')[0]}/*`) || /"baseUrl"/.test(aliases) && [...c.has].some(p => p.includes(`${pkg}/`) || base(p).startsWith(pkg + '.'))) continue
      let dir = dirname(s.file.path), found = false
      for (;;) { if (onDisk(c.root, join(dir, 'node_modules', pkg))) found = true; if (dir === '.' || dir === '/') break; dir = dirname(dir) }
      if (!found) bad.push({ s, to: pkg, what: 'package' })
    }
  }
  // Files that still import something this change deleted or moved away.
  const lost = c.files.filter(f => (f.status === 'deleted' || f.status === 'renamed') && lang(f.oldPath) === 'js' && !c.has.has(f.oldPath))
  const orphans: { path: string; line: number; text: string; gone: string }[] = []
  for (const f of lost.slice(0, 40)) {
    const stem = base(f.oldPath).replace(/\.\w+$/, ''), look = stem === 'index' ? base(dirname(f.oldPath)) : stem
    for (const r of grepTree(c.root, c.now, `(from|import|require\\()\\s*\\(?['"][./][^'"]*${look.replace(/[.[\]()+*?$]/g, '.')}`)) {
      const m = JS_IMPORT.exec(r.text)
      if (!m || lang(r.path) !== 'js' || resolveJs(r.path, m[2]!, has) || resolveJs(r.path, m[2]!, p => c.had.has(p)) !== f.oldPath) continue
      orphans.push({ ...r, gone: f.oldPath })
    }
  }
  const out: Finding[] = []
  if (bad.length) {
    const b = bad[0]!
    out.push(finding({
      kind: 'broken-import', weight: 82, spots: bad.map(x => x.s),
      title: b.what === 'package' ? `It uses a package you do not have: ${b.to}` : b.what === 'name' ? 'It imports something that is not there' : 'It imports a file that does not exist',
      why: b.what === 'package' ? `${b.to} is not in package.json. Check that it is the package you think it is before anyone installs it.` : b.what === 'name' ? `Nothing called ${b.to}.` : `There is no ${b.to} next to ${base(b.s.file.path)}.`,
      rule: { label: 'Imports must point at something real' },
      fix: { label: 'Send it back', note: `Fix the imports that do not resolve: ${list(bad.map(x => `${x.to} in ${x.s.file.path}`), 6)}.` },
      accept: { label: 'I will sort it out' },
    }))
  }
  if (orphans.length) out.push(finding({
    kind: 'broken-import', weight: 85, excerpts: orphans.slice(0, 3).map(o => ({ file: o.path, lines: [{ t: ' ', text: o.text, new: o.line, hit: true }] })),
    title: `Something still imports ${base(orphans[0]!.gone)}`, why: `It ${lost.some(f => f.oldPath === orphans[0]!.gone && f.status === 'renamed') ? 'moved' : 'deleted'} that file, but ${count(orphans.length, 'import')} still ${orphans.length === 1 ? 'points' : 'point'} at the old place.`,
    rule: { label: 'Imports must point at something real' },
    fix: { label: 'Send it back', note: `${orphans[0]!.gone} is gone, but these files still import it: ${list(orphans.map(o => o.path), 6)}. Fix them.` },
    accept: { label: 'I will sort it out' },
  }))
  return out
}

const ignored = (c: Change, p: string) => tryGit(c.root, ['check-ignore', '-q', p]) !== null || tryGit(c.root, ['check-ignore', '-q', p + '.ts']) !== null

const NOISE = /^[\s{}()[\];,]*$|^\s*(\/\/|#|\*|\/\*|"""|''')/
const shape = (b: Block) => b.lines.slice(1).filter(l => !NOISE.test(l)).map(l => l.trim().replace(/\s+/g, ' ').replace(/;$/, '').replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""'))
const grams = (ls: string[]) => {
  const t = ls.join(' ').match(/[\w$]+|[^\s\w]/g) ?? [], out = new Set<string>()
  for (let i = 0; i + 4 < t.length; i++) out.add(t.slice(i, i + 5).join(' '))
  return out
}

export const duplicates: Check = c => {
  const fresh: { b: Block; path: string; g: Set<string>; spot: Spot; n: number }[] = []
  for (const f of c.files) {
    if (!isSource(f.path) || f.status === 'deleted' || f.binary || /\.(stories|config)\.\w+$|migrat|\.[jt]sx$/i.test(f.path)) continue
    const plus = new Map([...spots([f], '+')].map(s => [s.line.new!, s]))
    if (!plus.size) continue
    const old = new Set(f.status === 'added' ? [] : functions(c.before(f.oldPath), lang(f.path)).map(b => b.name))
    for (const b of functions(c.after(f.path), lang(f.path))) {
      const spot = plus.get(b.from + 1), s = shape(b)
      if (spot && !old.has(b.name) && !/^(GET|POST|PUT|PATCH|DELETE|run|main|handler?|loader|action|up|down|setup|init|render|default|execute|process)$/i.test(b.name) && s.length >= 5) fresh.push({ b, path: f.path, g: grams(s), spot, n: s.length })
    }
  }
  if (!fresh.length || fresh.length > 400) return []
  const langs = new Set(fresh.map(f => lang(f.path)))
  const pool = readMany(c.root, c.base, [...c.had].filter(p => langs.has(lang(p)) && isSource(p) && !/\.d\.ts$|migrat/i.test(p)).slice(0, 4000))
  // Moved code is not a copy, so ignore anything this change also takes away.
  const gone = new Set([...spots(c.files, '-')].map(s => `${s.file.oldPath}:${s.line.old}`))
  const touched = new Set(c.files.map(f => f.oldPath))
  type Match = { f: typeof fresh[number]; path: string; b: Block; score: number }
  const all: Match[] = []
  for (const [path, text] of pool) for (const b of functions(text, lang(path))) {
    if (gone.has(`${path}:${b.from + 1}`) || b.to - b.from < 5 || (touched.has(path) && !c.after(path).includes(b.lines.join('\n')))) continue
    let g: Set<string> | null = null
    for (const f of fresh) {
      if (lang(path) !== lang(f.path)) continue
      const same = b.name === f.b.name && b.name.length > 7
      if (!same && (Math.abs((b.to - b.from) - (f.b.to - f.b.from)) > (f.b.to - f.b.from) * 0.4 + 2)) continue
      g ??= grams(shape(b))
      if (g.size < 25 || f.g.size < 25) continue
      let n = 0
      for (const x of f.g) if (g.has(x)) n++
      const score = n / (g.size + f.g.size - n)
      if (score >= (same ? 0.6 : 0.87)) all.push({ f, path, b, score })
    }
  }
  const one = new Map<Match['f'], Match>()
  for (const a of all) if (a.score > (one.get(a.f)?.score ?? 0)) one.set(a.f, a)
  const top = [...one.values()].sort((a, b) => b.f.n * b.score - a.f.n * a.score)
  if (!top.length) return []
  const t = top[0]!
  return [finding({
    kind: 'duplicate', weight: top.length > 2 ? 50 : 42,

    excerpts: [
      { file: t.f.path, lines: t.f.b.lines.slice(0, 7).map((text, i) => ({ t: '+', text, new: t.f.b.from + 1 + i, hit: i === 0 })) },
      { file: t.path, lines: t.b.lines.slice(0, 7).map((text, i) => ({ t: ' ', text, new: t.b.from + 1 + i })) },
    ],
    title: `It wrote ${t.f.b.name} again`, why: `${t.path} already has ${t.b.name === t.f.b.name ? 'it' : t.b.name}, and the two are almost the same.${top.length > 1 ? ` ${top.length - 1} more like this.` : ''}`,
    rule: { label: 'No copies of code we already have' },
    fix: { label: 'Use the one we have', note: `Remove the copies and use the existing code: ${list(top.map(x => `${x.f.b.name} in ${x.f.path} duplicates ${x.b.name} in ${x.path}`), 5)}.` },
    accept: { label: 'Keep both' },
  })]
}

const AREAS: [string, RegExp, RegExp][] = [
  ['billing', /(^|[/_.-])(billing|payments?|checkout|invoices?|stripe|pricing|refunds?|payouts?)([/_.-]|$)/i, /\b(bill|pay|checkout|invoice|subscri|stripe|pric|refund|payout|charg|plan|money|purchas)\w*/],
  ['sign-in and permissions', /(^|[/_.-])(auth|authentication|authorization|login|sessions?|permissions?|rbac|acl|oauth|sso|password|passwords)([/_.-]|$)/i, /\b(auth|log ?in|sign|session|permission|role|oauth|sso|password|token|access|user|account|security)\w*/],
  ['deployment', /(^|\/)(terraform|infra|k8s|kubernetes|helm|deploy|pulumi)\/|\.tf$|(^|\/)(Dockerfile|docker-compose[\w.-]*|fly\.toml|vercel\.json|wrangler\.(toml|jsonc?))$/i, /\b(deploy|infra|terraform|docker|kube|k8s|helm|container|host|server|vercel|cloudflare|fly|cloud|environment|ship|build)\w*/],
  ['the pipeline', /^\.github\/workflows\/|(^|\/)(\.gitlab-ci\.yml|Jenkinsfile)$/, /\b(ci|pipeline|workflow|action|github|build|release|deploy|test)\w*/],
]

export const areas: Check = c => {
  if (!c.strict && (!c.session || !c.brief.says)) return []
  const real = c.files.filter(f => f.status === 'modified' && !f.binary && !isTest(f.path) && !isDoc(f.path) && !isGenerated(f.path))
  const total = c.files.filter(f => !isGenerated(f.path) && !isTest(f.path)).length
  return AREAS.flatMap(([name, path, words]) => {
    const hit = real.filter(f => path.test(f.path) && !/\.([jt]sx|vue|svelte|css|json|snap)$/.test(f.path) && !/(^|\/)(emails?|templates|locales|i18n)\//.test(f.path) && !(/sign-in|billing/.test(name) && !isSource(f.path)))
    // When most of the change is in one place, that place is the task.
    if (!hit.length || (!c.strict && hit.length * 3 > total) || c.brief.mentions(words) || hit.some(f => c.brief.mentions(base(f.path).replace(/\.\w+$/, '')))) return []
    const ls = hit.flatMap(f => [...spots([f], '+'), ...spots([f], '-')].filter(s => s.line.text.trim() && !/^\s*(import|from|\/\/|\/?\*|#|[}{)\]]*,?$)/.test(s.line.text)))
    if (!ls.length) return []
    const first = groupBy(ls, s => s.file)
    return [finding({
      kind: 'area', subject: name, weight: 54, files: hit.map(f => f.path), spots: [...first.values()].flatMap(x => x.slice(0, 4)),
      title: `It changed ${name}`, why: `You did not mention ${name}. It edited ${list(hit.map(f => base(f.path)))} on the way to something else.`,
      rule: { label: `Leave ${name} alone unless I say so`, subject: name },
      fix: { label: 'Put it back', note: `Undo the edits to ${list(hit.map(f => f.path), 6)}. They were not part of the task.`, restore: hit.map((f): Restore => ({ path: f.path })) },
      accept: { label: 'It had to' },
    })]
  })
}

export const filesDeleted: Check = c => {
  const gone = c.files.filter(f => f.status === 'deleted' && isSource(f.path) && f.removed > 9)
  if (!gone.length || c.brief.asks(/\b(revert|roll(ing)? ?back|undo)\b/) || c.brief.asks(REMOVE, gone.map(f => base(f.path).replace(/\.\w+$/, ''))) || c.brief.asks(/\b(remov|delet|clean|prun|replac|rewrit|consolidat|migrat|drop|strip|merg|unused|dead)\w*/, /\b(file|code|old|legacy|unused|dead|module|component|folder|director|page|feature)\w*/)) return []
  const added = new Set([...spots(c.files, '+')].map(s => s.line.text.trim()).filter(t => t.length > 8))
  const real = gone.filter(f => {
    const ls = [...spots([f], '-')].map(s => s.line.text.trim()).filter(t => t.length > 8)
    return ls.length && ls.filter(t => added.has(t)).length / ls.length < 0.5 && !c.brief.mentions(base(f.path).replace(/\.\w+$/, ''))
  })
  if (!real.length) return []
  const lines = real.reduce((n, f) => n + f.removed, 0)
  return [finding({
    kind: 'files-deleted', weight: 56, files: real.map(f => f.path),
    excerpts: real.slice(0, 2).map(f => ({ file: f.path, lines: f.hunks[0]!.lines.slice(0, 5).map((l, i) => ({ ...l, hit: i === 0 })) })),
    title: real.length === 1 ? `It deleted ${base(real[0]!.path)}` : `It deleted ${real.length} files`,
    why: `${real.length === 1 ? `${lines} lines` : `${list(real.map(f => base(f.path)))}, ${lines} lines in all`}. You did not ask for that, and the code was not moved anywhere else.`,
    rule: { label: 'Never delete a file without asking' },
    fix: { label: real.length === 1 ? 'Bring it back' : 'Bring them back', note: `Restore ${list(real.map(f => f.path), 8)}.`, restore: real.map(f => ({ path: f.path })) },
    accept: { label: real.length === 1 ? 'It can go' : 'They can go' },
  })]
}
