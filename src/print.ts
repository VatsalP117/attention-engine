import type { Picked } from './change.ts'
import type { Finding } from './types.ts'

const color = process.stdout.isTTY && !process.env.NO_COLOR
const wrap = (a: number, b: number) => (s: string) => color ? `\x1b[${a}m${s}\x1b[${b}m` : s
export const bold = wrap(1, 22), dim = wrap(2, 22), red = wrap(91, 39), green = wrap(32, 39)

export const place = (f: Finding) => {
  const e = f.excerpts[0]
  if (!e || e.file === 'command') return ''
  const l = e.lines.find(l => l.hit) ?? e.lines[0]
  return e.file + (l?.new ?? l?.old ? `:${l.new ?? l.old}` : '')
}

export function listFindings(fs: Finding[], lines: number, p: Picked, more = 0): string {
  if (!lines && !fs.length) return 'Nothing has changed. Run this again after your agent has done some work.'
  const size = `${lines.toLocaleString('en-US')} changed ${lines === 1 ? 'line' : 'lines'} ${p.since}`
  if (!fs.length) return `${bold('Nothing stuck out')} ${dim(`in ${size}.`)}\n${dim('Stickout looks for known patterns. It does not check that the code is correct.')}`
  return [`${bold(`${fs.length} ${fs.length === 1 ? 'thing sticks' : 'things stick'} out`)} ${dim(`in ${size}`)}`, ...fs.map((f, i) => {
    const e = f.excerpts[0], hits = e?.lines.filter(l => l.hit).slice(0, 3) ?? []
    return `\n${red(`${i + 1}.`)} ${bold(f.title)}\n   ${f.why}${place(f) ? `\n   ${dim(place(f))}` : ''}${hits.map(l => `\n   ${dim('│')} ${l.t === '-' ? red(`- ${l.text}`) : l.t === '+' ? green(`+ ${l.text}`) : l.text}`).join('')}`
  }), ...(more ? [dim(`\n${more} more ${more === 1 ? 'was' : 'were'} left out to keep this short. Deal with these first, then run stickout again.`)] : [])].join('\n')
}
