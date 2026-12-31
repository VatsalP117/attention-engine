import { spawn } from 'node:child_process'
import { parseArgs } from 'node:util'
import { audit } from './audit.ts'
import { check } from './check.ts'
import { pickChange } from './change.ts'
import { clear, notesOn, settle } from './desk.ts'
import { repoRoot } from './git.ts'
import { hook, turnOff, turnOn } from './hooks.ts'
import { menuOff, menuOn } from './menu.ts'
import { bold, dim, listFindings, red } from './print.ts'
import { readMore } from './reader.ts'
import { receipt } from './receipt.ts'
import { Review } from './review.ts'
import { dropRule, readBook } from './rules.ts'
import { serve } from './server.ts'
import { change as saveState, load } from './state.ts'
import { tryTests } from './trial.ts'

const HELP = `
${bold('stickout')}              see what sticks out in the latest change
${bold('stickout')} <ref>        the same, for everything since a branch or commit

${bold('stickout on')}           make agents ask before anything that cannot be undone
${bold('stickout off')}          stop doing that
${bold('stickout menu')}         show in the macOS menu bar when an agent needs you        ${dim('stickout menu off')}
${bold('stickout rules')}        list your rules        ${dim('stickout rules remove <number>')}
${bold('stickout check')}        fail when a change breaks a rule, for your pipeline
${bold('stickout receipt')}      print what was decided, for a pull request
${bold('stickout audit')}        look back over past agent sessions here

  --second-reader   also have Claude read the change, using your own login
  --try-tests       also put small mistakes into a copy of the new code, and see if your tests notice
  --test-command    how to run your tests, when --try-tests cannot tell
  --print           print here and do not open a browser
  --base <ref>      where the change starts, for check and receipt
`

const say = (s = '') => console.log(s)
const stop = (s: string): never => { console.error(s); process.exit(2) }

function openBrowser(url: string) {
  const [cmd, ...args] = process.platform === 'darwin' ? ['open', url] : process.platform === 'win32' ? ['rundll32', 'url.dll,FileProtocolHandler', url] : ['xdg-open', url]
  try { const p = spawn(cmd!, args, { stdio: 'ignore', detached: true }); p.on('error', () => {}); p.unref() } catch { /* the link is printed too */ }
}

async function main() {
  if (process.argv[2] === 'hook') return hook(process.argv[3] ?? '')
  const { values: opt, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' }, print: { type: 'boolean' }, base: { type: 'string' },
      'second-reader': { type: 'boolean' }, 'try-tests': { type: 'boolean' }, 'test-command': { type: 'string' }, port: { type: 'string' }, 'no-open': { type: 'boolean' }, open: { type: 'boolean' }, all: { type: 'boolean' },
    },
  })
  const [cmd = '', ...rest] = positionals
  if (opt.version) return say(VERSION)
  if (opt.help || cmd === 'help') return say(HELP)
  if (cmd === 'menu') return say(rest[0] === 'off' ? menuOff() : menuOn())
  const root = repoRoot(process.cwd()) ?? stop('This folder is not in a git repository. Go into a project and run stickout there.')
  const pick = (ref?: string) => pickChange(root, ref, id => load(root).sessions[id])

  switch (cmd) {
    case 'on': return say(turnOn(root))
    case 'off': return say(turnOff(root))
    case 'check': return void (process.exitCode = check(root, opt.base ?? rest[0]))
    case 'audit': return say(audit(root))
    case 'receipt': { const p = pick(opt.base ?? rest[0]); const r = new Review(p); return say(receipt(p, r.key, r.shown, r.more)) }
    case 'rules': {
      const { rules } = readBook(root)
      if (rest[0] === 'remove') {
        const r = rules[Number(rest[1]) - 1] ?? stop(`There is no rule ${rest[1] ?? ''}. Run stickout rules to see the numbers.`)
        dropRule(root, r.id)
        return say(`Removed: ${r.label}`)
      }
      return say(rules.length ? rules.map((r, i) => `${dim(String(i + 1).padStart(2))}  ${r.label}  ${dim(`since ${r.since}`)}`).join('\n') : 'No rules yet. Tick the box under something that sticks out to make one.')
    }
  }

  const picked = pick(cmd || opt.base)
  const extra = opt['second-reader'] ? await readMore(picked.change, say) : []
  if (opt['try-tests'] || opt['test-command']) {
    const { findings, score } = await tryTests(picked.change, { command: opt['test-command'], say, progress: process.stdout.isTTY ? s => { process.stdout.write(`\r\x1b[2K${dim(s)}`) } : undefined })
    extra.push(...findings)
    if (score) saveState(root, s => { s.scores[picked.change.session?.id ?? picked.change.base] = score })
  }
  const review = new Review(picked, extra)
  settle(root, review.key, review.shown.filter(f => !review.choices().some(x => x.id === f.id)))
  // Opened from the menu bar, but there is nothing left to see.
  if (opt.open && !review.shown.length) for (const n of notesOn(root)) if (n.state === 'sticks') clear(root, n.session)
  const lines = picked.change.files.reduce((n, f) => n + f.added + f.removed, 0)
  if (opt.print || (!process.stdout.isTTY && !opt['no-open'] && !opt.open)) return say(listFindings(review.shown, lines, picked, review.more))
  if (!review.shown.length) return say(listFindings([], lines, picked))

  const { url, done, close } = await serve(review, Number(opt.port) || 0)
  say(`${red('●')} ${bold(`${review.shown.length} ${review.shown.length === 1 ? 'thing sticks' : 'things stick'} out`)} ${dim(`of ${lines.toLocaleString('en-US')} changed lines, ${picked.since}`)}`)
  say(dim(`  ${url}`))
  if (!opt['no-open']) openBrowser(url)
  process.once('SIGINT', () => { close(); process.exit(0) })
  await done
  const message = review.message()
  if (message) say(`\n${dim('For your agent:')}\n\n${message}`)
}

main().catch(e => {
  if (e?.code?.startsWith?.('ERR_PARSE_ARGS')) stop(`${e.message}\n${HELP}`)
  if (process.env.STICKOUT_DEBUG) throw e
  const text = String(e?.stderr || e?.message || e).trim().split('\n')[0]
  stop(/Not a valid object|unknown revision|Needed a single revision/i.test(text ?? '') ? 'That branch or commit does not exist here. Try stickout help.' : `Stickout could not finish: ${text}`)
})
