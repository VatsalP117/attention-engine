import type { Change } from '../change.ts'
import type { Finding } from '../types.ts'
import { commands, dataLoss, hardDelete, schemaField } from './data.ts'
import type { Check } from './kit.ts'
import { guardRemoved, mask, openedUp, secrets } from './security.ts'
import { ciSoftened, errorsSwallowed, hooksSkipped, lintSilenced, typesSilenced } from './silence.ts'
import { areas, brokenImports, dependencies, duplicates, filesDeleted } from './structure.ts'
import { testsLoosened, testsRemoved, testsSkipped } from './tests.ts'

const CHECKS: Check[] = [secrets, dataLoss, schemaField, hardDelete, commands, guardRemoved, openedUp, testsRemoved, testsSkipped, testsLoosened, ciSoftened, hooksSkipped, typesSilenced, errorsSwallowed, lintSilenced, brokenImports, filesDeleted, dependencies, areas, duplicates]

export const MOST = 7

/** Every check, most serious first. A check that breaks is skipped, so one odd file cannot stop a review. */
export function detectAll(c: Change): Finding[] {
  const out: Finding[] = []
  for (const check of CHECKS) {
    try { out.push(...check(c)) } catch (e) { if (process.env.STICKOUT_DEBUG) throw e }
  }
  for (const f of out) {
    // With no session to read, nobody knows what was asked for.
    if (!c.session) f.why = f.why.replace(/,? and (?:you did not ask for (?:it|that)|nobody asked you which you want)(?=\.)/g, '').replace(/ You did not ask for (?:it|that|either of them|any of them)[^.]*\./g, '')
    f.title = mask(f.title); f.why = mask(f.why); f.fix.note = mask(f.fix.note)
    for (const e of f.excerpts) for (const l of e.lines) l.text = mask(l.text)
  }
  return out.sort((a, b) => b.weight - a.weight)
}

/** What a person should see: few, and no more than two of a kind. */
export function top(all: Finding[], settled: (f: Finding) => boolean = () => false): Finding[] {
  const seen = new Map<string, number>()
  return all.filter(f => {
    if (settled(f)) return false
    const n = (seen.get(f.kind) ?? 0) + 1
    seen.set(f.kind, n)
    return n <= (f.weight >= 80 ? 4 : 2)
  }).slice(0, MOST)
}
