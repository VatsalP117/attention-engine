const plain = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'")
export const squash = (s: string) => plain(s).replace(/[^a-z0-9]/g, '')
const NOT = /\b(don'?t|do not|never|without|not|avoid|no|keep|leave|instead of|rather than)\b/
export const REMOVE = /\b(drop|delet|remov|destroy|eras|purg|wip|truncat|get(ting)? rid|clean(ing)? up|prun|strip)\w*/

export const singular = (w: string) => w.replace(/ies$/, 'y').replace(/(ss)$|s$/, '$1')

/** What the person asked for: their prompts, their answers, and any notes a prompt pointed at. */
export class Brief {
  readonly sentences: string[]
  readonly texts: string[]
  constructor(texts: string[]) {
    this.texts = texts
    this.sentences = texts.flatMap(t => plain(t).split(/(?<=[.!?;])\s+|\n+|,? but /)).filter(s => s.trim())
  }
  get empty() { return !this.sentences.length }
  /** Prompts like "continue" say nothing about what is in scope. */
  get says() { return this.sentences.reduce((n, s) => n + s.split(/\s+/).length, 0) >= 5 }

  /** Asked for in one sentence, and not as something to avoid. */
  asks(verb: RegExp, thing?: RegExp | string[], unless?: RegExp): boolean {
    return this.sentences.some(s => {
      const m = verb.exec(s)
      if (!m) return false
      const before = s.slice(Math.max(0, m.index - 40), m.index)
      if (NOT.test(before) || unless?.test(s)) return false
      return !thing || (thing instanceof RegExp ? thing.test(s) : thing.some(t => names(s, t)))
    })
  }
  /** Mentioned at all, unless the only mention is to leave it alone. */
  mentions(thing: RegExp | string): boolean {
    return this.sentences.some(s => (thing instanceof RegExp ? thing.test(s) : names(s, thing)) && !/\b(don'?t|do not|never|avoid) (touch|change|edit|modify)/.test(s))
  }
}

/** Finds a code name in prose: "display name" counts for display_name, and "user" for users. */
export function names(sentence: string, name: string): boolean {
  const n = squash(name)
  if (!n) return false
  if (n.length < 5) return new RegExp(`(^|[^a-z0-9])${singular(n)}(s|es)?($|[^a-z0-9])`).test(sentence)
  return squash(sentence).includes(singular(n))
}
