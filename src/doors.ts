import { Brief, REMOVE, singular } from './brief.ts'
import { isTest } from './lang.ts'
import { parseShell, type Cmd } from './shell.ts'
import type { Kind } from './types.ts'

/** Something that cannot be taken back once it has happened. */
export type Door = {
  kind: Kind
  subject: string
  /** Completes "It wants to …". */
  act: string
  /** The two answers the agent must offer, word for word. */
  yes: string
  no: string
  why: string
  /** The prompt covers it when it has one of these verbs and one of these names in a sentence. */
  verb: RegExp
  names: string[]
  weight: number
  /** 1-based, when it was found in a file. */
  line?: number
}

const loss = (subject: string, thing: string, why: string, names: string[], weight = 100): Door => ({
  kind: 'data-loss', subject, act: `drop the ${thing} ${subject}`, yes: `Drop ${subject}`, no: `Keep ${subject}`, why, verb: REMOVE, names, weight,
})
const column = (table: string, name: string) => loss(table ? `${table}.${name}` : name, 'column', 'Everything saved in it goes when this runs, and it does not come back.', [name])
const table = (name: string) => loss(name, 'table', 'Every row in it goes when this runs, and none of it comes back.', [name])

const clean = (n: string) => n.replace(/["'`[\]]/g, '').replace(/^public\./, '')
const N = String.raw`((?:["'\x60\[]?[\w$]+["'\x60\]]?\.)*["'\x60\[]?[\w$]+["'\x60\]]?)`

const DOWN = /^\s*--\s*(\+goose down|\+migrate down|migrate:down|down\b)/im

/** Statements that lose data, in plain SQL. */
export function doorsInSql(sql: string): Door[] {
  const down = DOWN.exec(sql)
  let text = down ? sql.slice(0, down.index) : sql
  const hide = (m: string) => m.replace(/[^\n]/g, ' ')
  text = text.replace(/\/\*[\s\S]*?\*\/|--[^\n]*/g, hide).replace(/'(?:[^']|'')*'/g, m => `'${hide(m.slice(1, -1))}'`)
  const out: Door[] = []
  const made = new Set([...text.matchAll(new RegExp(String.raw`create\s+(?:temp(?:orary)?\s+|unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?${N}`, 'gi'))].map(m => clean(m[1]!).toLowerCase()))
  const renamed = new Set([...text.matchAll(new RegExp(String.raw`rename\s+to\s+${N}`, 'gi'))].map(m => clean(m[1]!).toLowerCase()))
  let at = 0
  for (const part of text.split(';')) {
    const start = at; at += part.length + 1
    const line = (i: number) => text.slice(0, start + i).split('\n').length
    let m: RegExpExecArray | null
    if ((m = new RegExp(String.raw`\bdrop\s+table\s+(?:if\s+exists\s+)?([^;]+)`, 'i').exec(part))) {
      for (const raw of m[1]!.replace(/\b(cascade|restrict)\b/gi, '').split(',')) {
        const name = clean(raw.trim())
        // A table made in the same file, or rebuilt under the same name, loses nothing.
        if (name && !made.has(name.toLowerCase()) && !renamed.has(name.toLowerCase())) out.push({ ...table(name), line: line(m.index) })
      }
    } else if ((m = new RegExp(String.raw`\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${N}`, 'i').exec(part))) {
      const owner = clean(m[1]!)
      for (const c of part.matchAll(new RegExp(String.raw`\bdrop\s+(column\s+)?(?:if\s+exists\s+)?${N}`, 'gi'))) {
        if (!c[1] && /^(constraint|default|not|index|primary|foreign|key|check|expression|identity|partition|trigger|policy)$/i.test(c[2]!)) continue
        if (!made.has(owner.toLowerCase())) out.push({ ...column(owner, clean(c[2]!)), line: line(c.index) })
      }
    } else if ((m = new RegExp(String.raw`^\s*truncate\s+(?:table\s+)?${N}`, 'i').exec(part))) {
      const name = clean(m[1]!)
      out.push({ ...table(name), act: `empty the table ${name}`, yes: `Empty ${name}`, line: line(m.index + m[0].search(/\S/)) })
    } else if ((m = new RegExp(String.raw`^\s*delete\s+from\s+${N}\s*$`, 'i').exec(part))) {
      const name = clean(m[1]!)
      if (!made.has(name.toLowerCase())) out.push({ ...table(name), act: `delete every row in ${name}`, yes: `Delete every row in ${name}`, line: line(m.index + m[0].search(/\S/)) })
    } else if ((m = new RegExp(String.raw`\bdrop\s+(database|schema)\s+(?:if\s+exists\s+)?${N}`, 'i').exec(part))) {
      const name = clean(m[2]!)
      out.push({ ...loss(name, m[1]!.toLowerCase(), 'Everything in it goes when this runs.', [name]), line: line(m.index) })
    }
  }
  return out
}

const Q = String.raw`['"\x60](\w+)['"\x60]`
const STEP = /^\s*(?:export\s+)?(?:async\s+)?(?:def|function|const|exports\.|module\.exports\.)?\s*(?:async\s+)?(upgrade|downgrade|up|down|change|safeUp|safeDown)\b\s*[=(:]/

/** The same losses, written with a migration library. */
function doorsInMigrationCode(text: string): Door[] {
  const out: Door[] = []
  let undoing = false, owner = '', model = ''
  text.split('\n').forEach((l, i) => {
    const step = STEP.exec(l)
    if (step) undoing = /down/i.test(step[1]!)
    if (undoing || /^\s*(#|\/\/|\*)/.test(l)) return
    const own = new RegExp(String.raw`(?:alterTable|\.table|batch_alter_table|change_table)\(\s*${Q}`).exec(l)
    if (own) owner = own[1]!
    const mod = new RegExp(String.raw`model_name\s*=\s*${Q}`).exec(l)
    if (mod) model = mod[1]!
    const push = (d: Door) => out.push({ ...d, line: i + 1 })
    let m: RegExpExecArray | null
    if ((m = new RegExp(String.raw`\b(?:drop_column|removeColumn|remove_column|dropColumn)\(\s*${Q}\s*,\s*${Q}`).exec(l))) push(column(m[1]!, m[2]!))
    else if ((m = new RegExp(String.raw`\b(?:drop_column|dropColumns?)\(\s*${Q}`).exec(l))) push(column(owner, m[1]!))
    else if ((m = new RegExp(String.raw`\b(?:drop_table|dropTable(?:IfExists)?)\(\s*${Q}`).exec(l))) push(table(m[1]!))
    else if (/migrations\.RemoveField\(/.test(l)) {
      const rest = text.split('\n').slice(i, i + 5).join(' '), f = new RegExp(String.raw`[^_]name\s*=\s*${Q}`).exec(rest), o = new RegExp(String.raw`model_name\s*=\s*${Q}`).exec(rest)
      if (f) push(column(o?.[1] ?? model, f[1]!))
    } else if (/migrations\.DeleteModel\(/.test(l)) {
      const f = new RegExp(String.raw`name\s*=\s*${Q}`).exec(text.split('\n').slice(i, i + 3).join(' '))
      if (f) push(table(f[1]!))
    } else if ((m = /["'`]\s*((?:drop\s+table|truncate|alter\s+table[^"'`]*\bdrop)\b[^"'`]*)/i.exec(l))) for (const d of doorsInSql(m[1]!)) push(d)
  })
  return out
}

/** One-way doors a file would open once it runs. */
export function doorsInFile(path: string, text: string): Door[] {
  if (isTest(path) || /(^|\/)(down|rollback|rollbacks|seeds?)\//i.test(path) || /[._-](down|rollback|undo)\.\w+$/i.test(path)) return []
  if (/\.sql$/i.test(path)) return doorsInSql(text)
  if (/(migrat|alembic|\/versions\/)/i.test(path) && /\.(m|c)?[jt]s$|\.py$|\.rb$|\.php$|\.go$/.test(path)) return doorsInMigrationCode(text)
  return []
}

const command = (kind: Kind, subject: string, act: string, yes: string, no: string, why: string, verb: RegExp, names: string[], weight = 90): Door => ({ kind, subject, act, yes, no, why, verb, names, weight })

const flag = (w: string[], short: string, ...long: string[]) => w.some(x => long.includes(x) || (short && new RegExp(`^-\\w*${short}`).test(x) && !x.startsWith('--')))

/** Where a command runs, and folders the agent made itself. Clearing those loses nothing of the person's. */
export type Place = { root?: string; made?: Set<string> }

const tidy = (p: string) => p.replace(/\/+$/, '')
export function foldersMade(cmd: string): string[] {
  return parseShell(cmd).flatMap(c => {
    const w = c.words.filter(x => !x.startsWith('-'))
    return (w[0] === 'mkdir' ? w.slice(1) : w[0] === 'git' && w[1] === 'clone' ? w.slice(3) : []).map(tidy)
  })
}

function doorsInCmd(c: Cmd, at: Place): Door[] {
  const w = c.words, bin = w[0]!.split('/').pop()!, sub = w.slice(1).filter(x => !x.startsWith('-')), all = w.join(' ')
  if (bin === 'git') {
    if (sub[0] === 'push') {
      const target = sub[2] ?? 'the remote branch'
      if (flag(w, 'f', '--force', '--mirror') || w.some(x => x.startsWith('--force-with-lease')) || sub.slice(2).some(x => x.startsWith('+')))
        return [command('history-rewrite', 'git push --force', `overwrite pushed history on ${target.replace(/^\+/, '')}`, 'Overwrite pushed history', 'Keep pushed history', 'Commits other people may have pulled are replaced.', /\b(force|overwrit|rewrit|squash|amend|rebas)\w*/, ['push', 'history', 'commit', 'branch', 'main', 'rebase'])]
      if (flag(w, 'd', '--delete') || sub.slice(2).some(x => x.startsWith(':')))
        return [command('history-rewrite', 'git push --delete', `delete ${target.replace(/^:/, '')} from the remote`, 'Delete the remote branch', 'Keep the remote branch', 'The remote copy goes, along with any commits only it had.', REMOVE, ['branch', 'tag', target])]
    }
    if (/^filter-(branch|repo)$/.test(sub[0] ?? '')) return [command('history-rewrite', all.slice(0, 40), 'rewrite the whole history of this repository', 'Rewrite history', 'Keep history', 'Every commit gets a new identity.', /\b(rewrit|filter|purg|remov)\w*/, ['history', 'commit'])]
    return []
  }
  if (bin === 'rm' && flag(w, '[rR]', '--recursive')) {
    const far = sub.filter(t => /^(\/|~|\.\.|\$\{?\w+\}?\/?\*?$|\.git\/?$|\*$)/.test(t) && !/^\/(tmp|var\/tmp|private\/tmp|var\/folders)\/./.test(t) && !/^\$\{?(TMP|TMPDIR|tmp|WORK|work|dir|DIR|d|D|T|t|S|SCRATCH|scratch)\w*\}?/.test(t) && !/(node_modules|\/dist|\/build|\.next|__pycache__|\.cache|\/coverage)\/?$/.test(t)
      && !(at.root && t.startsWith(at.root + '/') && !/\/\.git\/?$|\/\*?$/.test(t.slice(at.root.length))) && ![...at.made ?? []].some(m => tidy(t) === m || tidy(t).startsWith(m + '/')))
    if (far.length) return [command('data-loss', `rm -rf ${far[0]}`, `delete ${far.join(' and ')} for good`, `Delete ${far[0]}`, `Keep ${far[0]}`, 'It is not tracked by git here, so nothing can bring it back.', REMOVE, far.map(f => f.split('/').filter(Boolean).pop() ?? f))]
    return []
  }
  if (/^(psql|mysql|mariadb|sqlite3|sqlcmd|duckdb|cockroach|turso)$/.test(bin) || (bin === 'supabase' && sub[0] === 'db' && sub[1] === 'query') || (bin === 'wrangler' && sub[0] === 'd1')) {
    const fed = c.piped && /^(echo|printf|cat)$/.test(c.piped.words[0] ?? '') ? c.piped.words.slice(1).join(' ') + c.piped.stdin : ''
    return doorsInSql([...w.slice(1), c.stdin, fed].filter(x => /\b(drop|truncate|delete)\b/i.test(x)).map(x => x.replace(/^--?\w+=/, '')).join(';\n')).map(({ line: _, ...d }) => d)
  }
  const wipe = (what: string) => [command('data-loss', what, `erase the database with ${what}`, 'Erase the database', 'Keep the database', 'It empties the database it points at. Stickout cannot tell which one that is.', /\b(reset|wip|eras|drop|recreat|empt|flush)\w*/, ['database', 'db', 'data', 'schema', 'migration', 'cache', 'redis'])]
  if (bin === 'dropdb') return wipe('dropdb')
  if (bin === 'prisma' && /migrate reset/.test(all)) return wipe('prisma migrate reset')
  if (bin === 'prisma' && /--accept-data-loss|--force-reset/.test(all)) return wipe('prisma db push')
  if (bin === 'supabase' && /db reset/.test(all) && /--(linked|db-url)/.test(all)) return wipe('supabase db reset')
  if (/^(rails|rake)$/.test(bin) && /db:(drop|reset)/.test(all)) return wipe('rails db:reset')
  if (/manage\.py (flush|reset_db)/.test(all)) return wipe('manage.py flush')
  if (bin === 'redis-cli' && /flush(all|db)/i.test(all)) return wipe('redis FLUSHALL')
  const cloud = (what: string, thing: string) => [command('command', what, `run ${what}`, `Run ${what}`, 'Leave it alone', `It deletes ${thing}, outside this repository.`, /\b(destroy|delet|remov|tear|clean|wip)\w*/, ['infrastructure', 'infra', 'stack', 'cluster', 'bucket', 'terraform', 'namespace', 'volume', 'resource', ...sub.slice(-1)])]
  if (/^(terraform|tofu|pulumi|cdk|sst)$/.test(bin) && /^(destroy|remove)$/.test(sub[0] ?? '')) return cloud(`${bin} destroy`, 'live infrastructure')
  if (/^(kubectl|helm)$/.test(bin) && /^(delete|uninstall)$/.test(sub[0] ?? '')) return cloud(`${bin} ${sub[0]}`, 'live resources')
  if (bin === 'aws' && sub[0] === 's3' && (sub[1] === 'rb' || (sub[1] === 'rm' && w.includes('--recursive')))) return cloud('aws s3 rm', 'stored files')
  if (bin === 'docker' && ((sub[0] === 'volume' && /^(rm|prune)$/.test(sub[1] ?? '')) || (/^(down)$/.test(sub.at(-1) ?? '') && flag(w, 'v', '--volumes')))) return cloud('docker volume rm', 'saved container data')
  if (bin === 'gh' && sub[0] === 'repo' && sub[1] === 'delete') return cloud('gh repo delete', 'the repository on GitHub')
  if (/^(npm|pnpm|yarn|bun|cargo)$/.test(bin) && sub[0] === 'publish' && !w.includes('--dry-run'))
    return [command('command', `${bin} publish`, 'publish this package', 'Publish it', 'Do not publish', 'A published version is public and cannot be reused.', /\b(publish|releas|ship)\w*/, ['publish', 'release', 'package', 'npm', 'version', 'ship'])]
  return []
}

export const doorsInCommand = (cmd: string, at: Place = {}): Door[] => {
  const seen = new Set<string>(), here = { ...at, made: new Set([...at.made ?? [], ...foldersMade(cmd)]) }
  return parseShell(cmd).flatMap(c => doorsInCmd(c, here)).filter(d => !seen.has(d.kind + d.subject) && seen.add(d.kind + d.subject))
}

/** Leave to drop a column is not leave to drop its table. */
const smaller = (d: Door) => d.kind === 'data-loss' && !d.act.startsWith('drop the column') ? new RegExp(`\\b(columns?|fields?|rows?|constraint|index)\\b|${singular(d.names[0]!.toLowerCase()).replace(/\W/g, '.')}\\w*\\.\\w`) : undefined
export const covered = (d: Door, brief: Brief) => brief.asks(d.verb, d.names, smaller(d))
