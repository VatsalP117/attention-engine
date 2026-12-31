import type { FileDiff, Hunk, Line } from './types.ts'

const unquote = (p: string) => p.replace(/\t$/, '').replace(/^"(.*)"$/, '$1')

export function parseDiff(raw: string): FileDiff[] {
  const files: FileDiff[] = []
  let file: FileDiff | null = null
  let hunk: Hunk | null = null
  let oldLeft = 0, newLeft = 0, oldNo = 0, newNo = 0
  for (const row of raw.split('\n')) {
    if (hunk && (oldLeft > 0 || newLeft > 0)) {
      const t = row[0], text = row.slice(1)
      if (t === '+') { hunk.lines.push({ t, text, new: newNo++ }); newLeft--; file!.added++; continue }
      if (t === '-') { hunk.lines.push({ t, text, old: oldNo++ }); oldLeft--; file!.removed++; continue }
      if (t === ' ' || t === undefined) { hunk.lines.push({ t: ' ', text, old: oldNo++, new: newNo++ }); oldLeft--; newLeft--; continue }
      if (t === '\\') continue
    }
    if (row.startsWith('diff --git ')) {
      const m = /^diff --git "?a\/(.+?)"? "?b\/(.+?)"?$/.exec(row)
      file = { path: m?.[2] ?? '', oldPath: m?.[1] ?? '', status: 'modified', binary: false, hunks: [], added: 0, removed: 0 }
      files.push(file); hunk = null
    } else if (!file) continue
    else if (row.startsWith('new file')) file.status = 'added'
    else if (row.startsWith('deleted file')) file.status = 'deleted'
    else if (row.startsWith('rename from ')) { file.status = 'renamed'; file.oldPath = unquote(row.slice(12)) }
    else if (row.startsWith('rename to ')) file.path = unquote(row.slice(10))
    else if (row.startsWith('Binary files')) file.binary = true
    else if (row.startsWith('--- a/')) file.oldPath = unquote(row.slice(6))
    else if (row.startsWith('+++ b/')) file.path = unquote(row.slice(6))
    else if (row.startsWith('@@')) {
      const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(row)
      if (!m) continue
      oldNo = +m[1]!; newNo = +m[3]!; oldLeft = +(m[2] ?? 1); newLeft = +(m[4] ?? 1)
      hunk = { oldStart: oldNo, newStart: newNo, lines: [] }
      file.hunks.push(hunk)
    }
  }
  return files
}

export type Run = { hunk: number; from: number; to: number; lines: Line[] }

/** Neighbouring changed lines, which read as one edit. */
export function runs(file: FileDiff): Run[] {
  const out: Run[] = []
  file.hunks.forEach((h, hunk) => {
    let from = -1
    for (let i = 0; i <= h.lines.length; i++) {
      const changed = i < h.lines.length && h.lines[i]!.t !== ' '
      if (changed && from < 0) from = i
      if (!changed && from >= 0) { out.push({ hunk, from, to: i, lines: h.lines.slice(from, i) }); from = -1 }
    }
  })
  return out
}

/** Undo one run in the current text of a file. Returns null if the file has moved on and the place cannot be found. */
export function undoRun(text: string, file: FileDiff, at: { hunk: number; from: number; to: number }): string | null {
  // Git may keep a file with plain line ends and write it to disk with Windows ones.
  if (/\r\n/.test(text) && !/(^|[^\r])\n/.test(text) && !file.hunks[at.hunk]?.lines.some(l => l.text.endsWith('\r'))) return undoRun(text.replaceAll('\r\n', '\n'), file, at)?.replaceAll('\n', '\r\n') ?? null
  const h = file.hunks[at.hunk]
  if (!h) return null
  const now = text.split('\n')
  const side = (ls: Line[], drop: '+' | '-') => ls.filter(l => l.t !== drop).map(l => l.text)
  const run = h.lines.slice(at.from, at.to)
  // Someone may have put it back by hand already.
  const gone = side(run, '+')
  if (gone.length > 2 && run.every(l => l.t === '-') && text.includes(gone.join('\n').trim())) return null
  // A neighbouring edit may already be undone, so fall back to less context, but then only in one possible place.
  for (const ctx of [3, 2, 1, 0]) {
    const before = side(h.lines.slice(Math.max(0, at.from - ctx), at.from), '-')
    const after = side(h.lines.slice(at.to, at.to + ctx), '-')
    const want = [...before, ...side(run, '-'), ...after]
    const put = [...before, ...side(run, '+'), ...after]
    const guess = h.newStart - 1 + side(h.lines.slice(0, at.from), '-').length - before.length
    const hits: number[] = []
    if (want.length) for (let i = 0; i + want.length <= now.length; i++) if (want.every((w, k) => now[i + k] === w)) hits.push(i)
    if (!hits.length || (ctx < 3 && hits.length > 1)) continue
    const best = hits.reduce((a, b) => Math.abs(b - guess) < Math.abs(a - guess) ? b : a)
    return [...now.slice(0, best), ...put, ...now.slice(best + want.length)].join('\n')
  }
  return null
}
