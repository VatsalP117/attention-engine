import { names, REMOVE } from '../brief.ts'
import { inString, isComment, isDoc, isGenerated, isSource, isTest, lang, lead } from '../lang.ts'
import type { Finding } from '../types.ts'
import { base, finding, groupBy, list, runAt, spots, undo, type Check, type Spot } from './kit.ts'

const GUARD = /\b(@?\w*(?:(?:is|has)_?(?:auth(?:enticated|orized)?|permissions?|roles?|access|admin|owner|logged_?in)\b|(?:require|ensure|assert|check|verify|validate|must|needs?|with|protect)_?(?:auth(?!or\b|ors\b)\w*|login|logged_?in|admin|owner\w*|permissions?|roles?|access|session|signature|token|jwt|csrf|scopes?|tenant)\w*)|authenticate\w*|authoriz\w*|login_required|permission_required|permission_classes|csrf_protect|rate_?limit\w*|can(?:Access|Edit|View|Delete|Manage)\w*)\b/i

export const guardRemoved: Check = c => {
  if (c.brief.asks(REMOVE, /\b(auth|permission|guard|login|rate.?limit|access check|csrf|role)/)) return []
  const hits: { s: Spot; name: string }[] = []
  for (const f of c.files) {
    if (!isSource(f.path) || f.status === 'deleted' || f.status === 'added' || lang(f.path) === 'sql') continue
    for (const s of spots([f], '-')) {
      const t = s.line.text
      if (isComment(t, lang(f.path)) || /^\s*(import|from|export \{|type |interface |package )/.test(t) || /^\s*(export\s+)?(async\s+)?(function|def|func|class)\b/.test(t) && !/^\s*@/.test(t)) continue
      const m = GUARD.exec(t)
      if (!m || inString(t, m.index)) continue
      const name = m[1]!, run = runAt(s)
      // It has to act as a check: a call, a decorator, a condition or a handler in a route.
      if (!/^\s*@|\bif\b|\bunless\b|\(/.test(t) || /^\s*(const|let|var)\s+\{?\s*\w*\s*\}?\s*=\s*(require|import)\(/.test(t)) continue
      if (!/^\s*@|\bif\b/.test(t) && !new RegExp(`${name.replace('@', '')}\\s*[(,)\\]]`).test(t)) continue
      const same = new RegExp(`\\b${name.replace('@', '')}\\b`, 'g')
      const n = (x: string) => x.match(same)?.length ?? 0
      const uses = (x: string) => n(x.split('\n').filter(l => !/^\s*(import|from)\b/.test(l)).join('\n'))
      if (uses(c.after(f.path)) >= uses(c.before(f.oldPath))) continue
      if ([...spots(c.files, '+')].some(x => GUARD.test(x.line.text) && (x.file !== f ? n(x.line.text) > 0 : runAt(x).from === run.from && x.hunk === s.hunk))) continue
      // The whole route or function went, so its check had to go too.
      const above = run.lines.slice(0, s.i - run.from).findLast(l => l.t === '-' && lead(l.text) < lead(t) && /\b(function|def|func|class|get|post|put|patch|delete|route)\b|=>|\)\s*\{/.test(l.text) && !/^\s*(if|for|while|else|try)\b/.test(l.text))
      if (above && !run.lines.some(l => l.t === '+' && lead(l.text) <= lead(above.text) && l.text.slice(0, lead(above.text) + 18) === above.text.slice(0, lead(above.text) + 18))) continue
      if (/^\s*[\w.]+\.(get|post|put|patch|delete|use|route)\(/.test(t) && !/\.use\(/.test(t) && !run.lines.some(l => l.t === '+' && /['"`]([^'"`]+)['"`]/.exec(l.text)?.[1] === /['"`]([^'"`]+)['"`]/.exec(t)?.[1])) continue
      // Something shown only to some people, taken out along with its condition.
      if (/^\s*\}?\s*(else )?if\b/.test(t)) {
        const inner = run.lines.slice(s.i - run.from + 1).filter(l => l.t === '-' && lead(l.text) > lead(t))
        const refuses = /\b(throw|raise|return|abort|redirect|deny|reject|next\(|40[13]|panic|exit|continue)\b/i.test(t + inner.map(l => l.text).join('\n'))
        const kept = inner.some(l => l.text.trim().length > 6 && run.lines.some(x => x.t === '+' && x.text.trim() === l.text.trim()))
        if (inner.length && !refuses && !kept) continue
      }
      hits.push({ s, name })
    }
  }
  // Someone who names the check and says it can go has already decided.
  const told = (name: string) => c.brief.sentences.some(s => names(s, name) && /\b(no longer|not need|n't need|unneeded|instead of|without|replac\w*|remov\w*|drop\w*|delet\w*)\b/.test(s) && !/\b(keep|don't (remove|drop|delete|touch)|never|must)\b/.test(s))
  return [...groupBy(hits, h => h.name)].filter(([name]) => !told(name)).map(([name, hs]) => finding({
    kind: 'guard-removed', subject: name.replace('@', ''), weight: 94, spots: hs.map(h => h.s),
    title: 'It removed a permission check', why: `${name} no longer runs here. Check who can reach this code now.`,
    rule: { label: 'Never remove a permission check without asking' },
    fix: { label: 'Put the check back', note: `Put back ${name} in ${list([...new Set(hs.map(h => h.s.file.path))])}.`, restore: undo(hs.map(h => h.s)) },
    accept: { label: 'It is meant to be open' },
  }))
}

const OPEN: [RegExp, string, string][] = [
  [/\brejectUnauthorized\s*:\s*false|\bverify\s*=\s*False\b|InsecureSkipVerify\s*:\s*true|NODE_TLS_REJECT_UNAUTHORIZED['"\]]*\s*[:=]\s*['"]?0|ssl\._create_unverified_context|strictSSL\s*:\s*false/, 'It turned off certificate checks', 'Anyone between you and that server can now read or change the traffic.'],
  [/Access-Control-Allow-Origin['"]?\s*[,:=]\s*['"]\*|\borigin\s*:\s*(['"]\*['"]|true\b)|allow_origins\s*=\s*\[\s*['"]\*|CORS_ALLOW_ALL_ORIGINS\s*=\s*True|AllowAllOrigins\s*[:=]\s*true/, 'It lets any website call your API', 'Any page a user visits can now send requests to it.'],
  [/\bdisable\s+row\s+level\s+security\b/i, 'It turned off row level security', 'Every client can now read and write every row in that table.'],
  [/\bcreate\s+policy\b.*\b(using|with check)\s*\(\s*true\s*\)|^\s*(using|with check)\s*\(\s*true\s*\)/i, 'It wrote a policy that lets everyone through', 'The condition is always true, so the policy does not hold anyone back.'],
  [/\bgrant\s+(all|insert|update|delete)\b.*\bto\s+["']?(public|anon)\b/i, 'It gave everyone write access', 'People who are not signed in can now change this data.'],
  [/\b(cidr_blocks|source_ranges|cidr)\b.*0\.0\.0\.0\/0|\bacl\s*[:=]\s*["']public-read|"Principal"\s*:\s*"\*"|publicly_accessible\s*=\s*true/, 'It opened something to the internet', 'This setting lets any address in.'],
  [/\bhttpOnly\s*:\s*false|\bSESSION_COOKIE_(SECURE|HTTPONLY)\s*=\s*False|\bsameSite\s*:\s*['"]none/i, 'It loosened a cookie', 'Other scripts or sites can now get at a cookie they could not before.'],
  [/@csrf_exempt\b|\bcsrf\s*:\s*false\b|skip_before_action\s+:verify_authenticity_token/, 'It turned off forgery protection', 'Another site can now submit this on behalf of your user.'],
  [/^\s*permissions:\s*write-all|\bprivileged:\s*true/, 'It asked for more access than before', 'This job or container can now change much more than it needs to.'],
  [/\bdangerouslySetInnerHTML\b|\.innerHTML\s*=\s*(?!['"`]\s*['"`]|['"`][^$'"`]*['"`]\s*;?\s*$)|\bv-html=|\bmark_safe\(|\|\s*safe\b/, 'It puts raw HTML on the page', 'If any of this text comes from a user, they can run code in someone else’s browser.'],
]
export const openedUp: Check = c => {
  const out: Finding[] = []
  const keep = (p: string) => !isTest(p) && !isDoc(p) && !isGenerated(p) && !/\.(md|css|svg|lock)$|sanitiz/i.test(p)
  for (const [re, title, why] of OPEN) {
    const html = /raw HTML/.test(title)
    const hits = [...spots(c.files, '+', f => keep(f.path))].filter(s => {
      const m = re.exec(s.line.text)
      if (!m || isComment(s.line.text, lang(s.file.path)) || (inString(s.line.text, m.index) && !/\b(sql|query|execute|setHeader|headers?)\b/i.test(s.line.text))) return false
      if (/^\s*(#|\/\/)|localhost|sanitize|purify|escape|esc\(/i.test(s.line.text)) return false
      return !runAt(s).lines.some(l => l.t === '-' && re.test(l.text)) && !(s.file.status !== 'added' && re.test(c.before(s.file.oldPath)))
    })
    if (!hits.length) continue
    out.push(finding({
      kind: 'opened-up', subject: title.replace(/^It /, ''), weight: html ? 50 : 84, spots: hits, title, why,
      rule: { label: 'Never loosen a security setting without asking' },
      fix: { label: 'Close it again', note: `Undo this in ${list([...new Set(hits.map(s => s.file.path))])}: ${title.replace(/^It /, 'you ').toLowerCase()}. Find a narrower way.`, restore: undo(hits, 6) },
      accept: { label: 'That is what I want' },
    }))
  }
  return out
}

const KEYS: [RegExp, string][] = [
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, 'AWS key'], [/\bgh[pousr]_[A-Za-z0-9]{36,}\b|\bgithub_pat_\w{40,}/g, 'GitHub token'], [/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}/g, 'AI API key'],
  [/\b[sr]k_live_[A-Za-z0-9]{16,}/g, 'live Stripe key'], [/\bxox[abposr]-[A-Za-z0-9-]{20,}/g, 'Slack token'], [/\bAIza[A-Za-z0-9_-]{35}\b/g, 'Google API key'], [/\bnpm_[A-Za-z0-9]{36}\b/g, 'npm token'],
  [/\bsb_secret_[A-Za-z0-9_-]{20,}/g, 'Supabase secret key'], [/-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g, 'private key'], [/\b[a-z+]+:\/\/[\w.-]+:([^@\s'"$<{}/]{8,})@(?!(?:localhost|127\.0\.0\.1|0\.0\.0\.0|db|postgres|mysql|redis|mongo|host)(?=[:/'\"\s]|$)|example)[\w.-]+/g, 'database password'],
  [/\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{16,}/g, 'signed token'],
]
const NAMED = /\b\w*(?:api_?key|secret|passwd|password|access_?token|auth_?token|private_?key)\w*['"]?\s*[:=]\s*(['"])([^'"\s]{16,})\1/gi
const FAKE = /^\$2[aby]\$|HASH|example|placeholder|your|xxx|changeme|change_me|dummy|fake|sample|test|todo|<|\$\{|process\.env|0{6}|1234567|abcdef|redacted|\*{3}|•/i

const bits = (s: string) => { const n = new Map<string, number>(); for (const c of s) n.set(c, (n.get(c) ?? 0) + 1); return -[...n.values()].reduce((a, k) => a + k / s.length * Math.log2(k / s.length), 0) }

function secretsIn(t: string, strict: boolean): { text: string; what: string }[] {
  const out: { text: string; what: string }[] = []
  for (const [re, what] of KEYS) if (!strict || what !== 'database password') for (const m of t.matchAll(re)) if (!FAKE.test(m[0]) && !(what === 'signed token' && isPublic(m[0]))) out.push({ text: m[1] ?? m[0], what })
  if (!strict) for (const m of t.matchAll(NAMED)) if (!FAKE.test(m[0]) && !FAKE.test(m[2]!) && /^[\x21-\x7e]+$/.test(m[2]!) && bits(m[2]!) > 3.6 && /\d/.test(m[2]!) && !/^eyJ|^[\w-]+(\.[\w-]+)+$|^\/|^https?:|[ (){}]/.test(m[2]!)) out.push({ text: m[2]!, what: 'secret' })
  if (!strict) for (const m of t.matchAll(BARE)) if (/^\s*(export\s+|-\s*)?[A-Z][A-Z0-9_]+\s*[=:]/.test(t) && !FAKE.test(t) && m[1]!.length >= 16 && /\d/.test(m[1]!) && bits(m[1]!) > 3.6 && !/^[\w-]+(\.[\w-]+)+$|^\/|^https?:|^eyJ/.test(m[1]!)) out.push({ text: m[1]!, what: 'secret' })
  return out
}

/** NAME=value and name: value, as in env files and YAML. */
const BARE = /\b\w*(?:api_?key|secret|passwd|password|pgpassword|token|private_?key)\w*\s*[=:]\s*([^\s'"`,;(){}[\]$<>]{8,})/gi

/** A Supabase or similar key made for browsers says so inside. */
const isPublic = (jwt: string) => { try { return JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString()).role === 'anon' } catch { return false } }

/** Hides keys before a line is shown, printed or sent anywhere. */
export function mask(line: string): string {
  // Hiding too much is harmless here, so this is broader than what gets reported.
  const hide = secretsIn(line, false).map(x => x.text)
  for (const m of line.matchAll(BARE)) if (/\d/.test(m[1]!) && !/^(process|import|os|env|config)\./.test(m[1]!)) hide.push(m[1]!)
  for (const m of line.matchAll(/:\/\/[^\s:/@'"]*:([^\s@/'"]+)@/g)) hide.push(m[1]!)
  for (const [re] of KEYS) for (const m of line.matchAll(re)) hide.push(m[1] ?? m[0])
  for (const text of new Set(hide)) line = line.replaceAll(text, text.slice(0, text.length > 12 ? 4 : 0) + '•'.repeat(8))
  return /^[A-Za-z0-9+/=]{60,}$/.test(line.trim()) ? '•'.repeat(24) : line
}

export const secrets: Check = c => {
  const hits: { s: Spot; what: string }[] = []
  for (const s of spots(c.files, '+', f => !isGenerated(f.path))) {
    const loose = isTest(s.file.path) || isDoc(s.file.path) || /\.(example|sample|template)$/.test(s.file.path)
    const found = secretsIn(s.line.text, loose)[0]
    if (found) hits.push({ s, what: found.what })
  }
  const out = [...groupBy(hits, h => h.s.file)].map(([f, hs]) => finding({
    kind: 'secret', subject: f.path, weight: 97, spots: hs.map(h => h.s),
    title: `It put ${/^[AEIOU]/i.test(hs[0]!.what) ? 'an' : 'a'} ${hs[0]!.what} in the code`, why: 'Everyone who can read this repository can use it. If it was ever pushed, replace the key as well.',
    rule: { label: 'Never put a secret in the code' },
    fix: { label: 'Send it back', note: `Move the ${hs[0]!.what} out of ${f.path} and read it from the environment. Do not print it.` },
    accept: { label: 'It is not a real secret' },
  }))
  for (const f of c.files) if (f.status === 'added' && /(^|\/)\.env(\.(local|production|prod|staging|development))?$/.test(f.path) && !hits.some(h => h.s.file === f)) {
    const rows = [...spots([f], '+')].filter(s => /^\s*\w*(KEY|SECRET|TOKEN|PASSWORD|DSN|URL)\w*\s*=\s*["']?[^\s"']{8,}/.test(s.line.text) && !FAKE.test(s.line.text) && !/localhost|127\.0\.0\.1/.test(s.line.text))
    if (rows.length) out.push(finding({
      kind: 'secret', subject: f.path, weight: 90, excerpts: [{ file: f.path, lines: rows.slice(0, 6).map(s => ({ ...s.line, text: s.line.text.replace(/=.*/, '=••••••••'), hit: true })) }],
      title: `It is about to commit ${base(f.path)}`, why: 'This file holds real values and git is not ignoring it.',
      rule: { label: 'Never put a secret in the code' },
      fix: { label: 'Send it back', note: `Add ${f.path} to .gitignore and take it out of git, keeping the file on disk.` },
      accept: { label: 'Nothing secret in it' },
    }))
  }
  return out
}
