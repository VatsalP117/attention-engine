export type Line = { t: '+' | '-' | ' '; text: string; old?: number; new?: number; hit?: boolean }
export type Hunk = { oldStart: number; newStart: number; lines: Line[] }
export type FileDiff = {
  path: string
  oldPath: string
  status: 'added' | 'deleted' | 'modified' | 'renamed'
  binary: boolean
  hunks: Hunk[]
  added: number
  removed: number
}

export type Question = { question: string; answer: string; ms: number; at: number }
export type Session = {
  id: string
  tool: 'claude' | 'codex'
  file: string
  cwd: string
  start: number
  end: number
  prompts: { text: string; at: number }[]
  commands: { cmd: string; at: number; failed?: boolean }[]
  edited: string[]
  questions: Question[]
  agentMs: number
}

/** What a finding is about. A rule names one of these, and may narrow it to a subject. */
export type Kind =
  | 'tests-removed' | 'tests-skipped' | 'tests-loosened' | 'test-expectation'
  | 'types-silenced' | 'lint-silenced' | 'errors-swallowed' | 'ci-softened' | 'hooks-skipped'
  | 'data-loss' | 'hard-delete' | 'history-rewrite' | 'command'
  | 'dependency' | 'guard-removed' | 'opened-up' | 'secret'
  | 'broken-import' | 'duplicate' | 'area' | 'files-deleted' | 'guess' | 'untested'

export type Rule = { id: string; kind: Kind; subject?: string; label: string; since: string }

export type Excerpt = { file: string; lines: Line[] }
export type Finding = {
  id: string
  /** One per line it is about, so an answer still counts after other lines move or change. */
  marks: string[]
  kind: Kind
  /** Narrower target within the kind: a package, a table, an area. */
  subject?: string
  weight: number
  title: string
  why: string
  excerpts: Excerpt[]
  /** True when shipping it cannot be undone. */
  door?: boolean
  /** Label and rule offered as "never again". */
  rule?: { label: string; subject?: string }
  fix: { label: string; note: string; restore?: Restore[] }
  accept: { label: string }
}
/** Something the page can put back by itself: a whole file, or one run of changed lines. */
export type Restore = { path: string; run?: { hunk: number; from: number; to: number } }
