import { makeChange, strictly } from './change.ts'
import { EMPTY_TREE, fallbackBase, snapshot, tryGit } from './git.ts'
import { bold, dim, place, red } from './print.ts'
import { broken, rulesFor } from './rules.ts'

/** For a pipeline: 0 when every rule holds, 1 when one is broken. */
export function check(root: string, ref?: string): number {
  // In a pull request the branch it targets is known. A shallow clone may not contain it.
  const target = ref ?? (process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : undefined)
  if (target && tryGit(root, ['rev-parse', '-q', '--verify', `${target}^{commit}`]) === null) {
    console.error(`Stickout cannot find ${target}. In GitHub Actions, check out the code with fetch-depth: 0.`)
    return 2
  }
  const base = target ? tryGit(root, ['merge-base', target, 'HEAD'])?.trim() : fallbackBase(root)
  if (!base || (base === EMPTY_TREE && tryGit(root, ['rev-parse', '--is-shallow-repository'])?.trim() === 'true')) {
    console.error('This is a shallow clone, so Stickout cannot see what changed. In GitHub Actions, check out the code with fetch-depth: 0.')
    return 2
  }
  const c = strictly(makeChange(root, base, snapshot(root)))
  const book = rulesFor(c)
  if (!book.rules.length) { console.log('No rules to check yet.'); return 0 }
  const bad = broken(c, book)
  if (!bad.length) { console.log(`${book.rules.length === 1 ? 'The one rule holds' : `All ${book.rules.length} rules hold`}.`); return 0 }
  for (const { rule, finding } of bad) console.log(`${red('✗')} ${bold(rule.label)}\n  ${finding.title}${place(finding) ? ` ${dim(place(finding))}` : ''}`)
  console.log(`\nIf this is what you want, run ${bold('stickout')} on your machine, accept it, and commit .stickout/rules.json.`)
  return 1
}
