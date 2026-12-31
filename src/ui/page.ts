import type { Item, Result, View } from '../review.ts'
import type { Line } from '../types.ts'

const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!
const key = new URLSearchParams(location.search).get('k') ?? ''
const still = matchMedia('(prefers-reduced-motion: reduce)').matches

const call = async <T>(path: string, data?: unknown): Promise<T> => {
  const r = await fetch(path, { method: data ? 'POST' : 'GET', headers: { 'x-stickout': key }, body: data ? JSON.stringify(data) : undefined })
  if (!r.ok) throw new Error(String(r.status))
  return r.json()
}

/** Text goes in as text. Nothing from the repository is ever read as markup. */
function el(tag: string, props: Record<string, unknown> = {}, ...kids: (Node | string)[]): HTMLElement {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) k === 'class' ? e.className = String(v) : k.startsWith('on') || k === 'checked' || k === 'disabled' ? ((e as any)[k] = v) : e.setAttribute(k, String(v))
  e.append(...kids)
  return e
}

const view = await call<View>('/api/review').catch(() => null)
const main = $('#main'), note = $('#note'), keys = $('#keys'), ball = $('#ball'), canvas = $<HTMLCanvasElement>('canvas'), where = $('#where')
const items = view?.items ?? []
const open = () => items.filter(i => !i.choice)
let now: Item | null = null, last: Item | null = null, busy = false, never = false

/* ---- the comb ---- */

const total = Math.max(1, (view?.lines ?? 0) + items.filter(i => i.at[0]! >= (view?.lines ?? 0)).length)
type Tooth = { h: number; to: number; item?: Item; first?: boolean }
const teeth: Tooth[] = Array.from({ length: total }, () => ({ h: 0, to: 0 }))
for (const i of items) i.at.forEach((at, k) => { const t = teeth[at]; if (t && !t.item) { t.item = i; t.first = k === 0 } })
const FLAT = .075
const level = (t: Tooth) => !t.item || t.item.choice ? FLAT : t.first ? .78 : .34
const noise = (i: number) => { const v = Math.sin(i * 127.1) * 43758.5453; return v - Math.floor(v) }
teeth.forEach((t, i) => { t.h = still ? level(t) : .12 + noise(i) * .5; t.to = level(t) })

let W = 0, H = 0, born = performance.now(), frame = 0, colors = { ink: '', tooth: '', ball: '' }
const FLOOR = 6
const x = (i: number) => (i + .5) * W / total
const ballR = 11

function paint(t: number) {
  frame = 0
  const c = canvas.getContext('2d')!, ratio = Math.max(1, devicePixelRatio)
  c.setTransform(ratio, 0, 0, ratio, 0, 0)
  c.clearRect(0, 0, W, H)
  const pitch = W / total, thin = Math.min(3, Math.max(1, pitch * .5))
  let moving = false
  const top = H - FLOOR
  // When lines outnumber pixels, each pixel shows the tallest of its lines.
  const step = Math.max(1, Math.floor(total / (W * 1.5)))
  for (let i = 0; i < total; i++) {
    const m = teeth[i]!
    const wait = still ? 0 : 260 + (i / total) * 520
    if (t - born > wait || m.item?.choice) { const d = m.to - m.h; if (Math.abs(d) > .002) { m.h += d * .13; moving = true } else m.h = m.to } else moving = true
    if (m.item && !m.item.choice) continue
    if (i % step) continue
    c.fillStyle = colors.tooth
    const h = m.h * top
    c.fillRect(x(i) - thin / 2, top - h, thin, h)
  }
  for (const m of [...items].sort((a, b) => Number(a === now) - Number(b === now))) for (const i of m.at) {
    const s = teeth[i]
    if (!s || s.item !== m || (m.choice && s.h <= FLAT + .01)) continue
    c.fillStyle = m === now ? colors.ball : colors.ink
    const w = s.first ? Math.max(3, thin) : Math.max(1.5, thin), h = s.h * top
    c.fillRect(x(i) - w / 2, top - h, w, h)
  }
  c.fillStyle = colors.tooth
  c.fillRect(0, top, W, 1.5)
  if (moving) again()
  if (now && !flight) rest()
}
const again = () => { frame ||= requestAnimationFrame(paint) }

let bx = 0, by = -40, flight = 0
const put = (px: number, py: number, squash = 1) => { bx = px; by = py; ball.style.transform = `translate(${px}px,${py}px) scale(${2 - squash},${squash})` }
const spot = (i: Item): [number, number] => { const t = teeth[i.at[0]!]!; return [x(i.at[0]!), (H - FLOOR) * (1 - t.h) - ballR] }
const rest = () => { if (now) put(...spot(now)) }

/** The ball hops to a tooth and settles. */
function hop(to: Item | null) {
  cancelAnimationFrame(flight); flight = 0
  if (!to) { ball.style.opacity = '0'; return }
  const first = ball.style.opacity !== '1'
  ball.style.opacity = '1'
  const [tx] = spot(to)
  if (first) put(tx, -30)
  if (still) { rest(); return }
  const x0 = bx, y0 = by, t0 = performance.now(), arc = first ? 0 : 26 + Math.min(50, Math.abs(tx - x0) * .12), ms = first ? 420 : 460
  const fly = (n: number) => {
    const t = Math.max(0, (n - t0) / ms), [ex, ey] = spot(to)
    if (t < 1) put(x0 + (ex - x0) * t, Math.max(-60, y0 + (ey - y0) * t * t - arc * 4 * t * (1 - t)))
    else {
      const u = (n - t0 - ms) / 360
      if (u >= 1) { flight = 0; rest(); return }
      put(ex, ey - Math.abs(Math.sin(u * Math.PI * 2)) * (1 - u) * 13, u < .14 ? .78 : 1)
    }
    flight = requestAnimationFrame(fly)
  }
  flight = requestAnimationFrame(fly)
}

function size() {
  const b = canvas.getBoundingClientRect(), css = getComputedStyle(document.documentElement), ratio = Math.max(1, devicePixelRatio)
  W = b.width; H = b.height
  canvas.width = Math.round(W * ratio); canvas.height = Math.round(H * ratio)
  colors = { ink: css.getPropertyValue('--ink'), tooth: css.getPropertyValue('--tooth'), ball: css.getPropertyValue('--ball') }
  again()
}
new ResizeObserver(size).observe(canvas)
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', size)

const near = (e: MouseEvent) => {
  const px = e.clientX - canvas.getBoundingClientRect().left
  const hit = open().map(i => ({ i, d: Math.min(...i.at.map(a => Math.abs(x(a) - px))) })).sort((a, b) => a.d - b.d)[0]
  return { px, hit: hit && hit.d < 14 ? hit.i : null }
}
canvas.onmousemove = e => {
  const { px, hit } = near(e)
  canvas.style.cursor = hit ? 'pointer' : 'default'
  let n = Math.floor(px / W * total), path = ''
  for (const f of view?.files ?? []) { if (n < f.n) { path = f.path; break } n -= f.n }
  where.textContent = path
  where.style.opacity = path ? '1' : '0'
  where.style.left = `${Math.max(0, Math.min(px, W - where.offsetWidth))}px`
}
canvas.onmouseleave = () => { where.style.opacity = '0' }
canvas.onclick = e => { const { hit } = near(e); if (hit) show(hit) }

/* ---- one thing at a time ---- */

const code = (file: string, lines: Line[]) => {
  if (file === 'command') return el('div', { class: 'code' }, el('p', { class: 'path' }, 'It ran'), el('pre', { class: 'cmd', tabindex: 0 }, el('div', {}, ...lines.map(l => el('span', { class: 'hit' }, l.text)))))
  const cut = file.lastIndexOf('/') + 1
  return el('div', { class: 'code' },
    el('p', { class: 'path' }, file.slice(0, cut), el('b', {}, file.slice(cut))),
    el('pre', { tabindex: 0, 'aria-label': file }, el('div', {}, ...lines.map(l => el('span', { class: `${l.t === '+' ? 'add' : l.t === '-' ? 'gone' : ''}${l.hit ? ' hit' : ''}` }, el('i', { 'aria-hidden': 'true' }, String(l.new ?? l.old ?? '')), `${l.t} ${l.text}`)))))
}

function count() {
  const n = open().length
  $('#count').textContent = !items.length ? '' : n ? `${n} ${n === 1 ? 'thing sticks' : 'things stick'} out` : 'All flat'
  document.title = n ? `${n} · Stickout` : 'Stickout'
}

function show(i: Item) {
  now = i; never = false
  count(); hop(i); again()
  const box = el('input', { type: 'checkbox', onchange: (e: Event) => { never = (e.target as HTMLInputElement).checked } })
  main.replaceChildren(
    el('section', {},
      ...(i.again ? [el('p', { class: 'again' }, 'You sent this back before, and it is still here')] : []),
      el('h1', {}, i.title),
      el('p', { class: 'why' }, i.why),
      el('div', { class: 'acts' },
        el('button', { class: 'main', onclick: () => choose(true) }, i.fix, el('kbd', {}, '1')),
        el('button', { onclick: () => choose(false) }, i.accept, el('kbd', {}, '2'))),
      ...(i.rule ? [el('label', {}, box, el('span', {}, i.rule.label))] : [])),
    el('section', {}, ...i.excerpts.map(e => code(e.file, e.lines))))
  keys.replaceChildren(...(open().length > 1 ? [el('kbd', {}, '← →'), ' look around'] : []), ...(i.rule ? [el('kbd', {}, 'N'), ' make it a rule'] : []), ...(last ? [el('kbd', {}, 'U'), ' undo'] : []))
}

const DONE = { 'put-back': 'Undone.', 'sent-back': 'It goes back to the agent.', accepted: 'Kept.' }

async function choose(fix: boolean) {
  if (!now || busy) return
  busy = true
  const i = now, order = open(), rule = never
  try {
    const r = await call<Result>('/api/choose', { id: i.id, fix, never: rule })
    if (!r.ok) throw new Error()
    i.choice = { did: r.did!, label: r.label! }
    for (const a of i.at) if (teeth[a]?.item === i) teeth[a]!.to = FLAT
    last = i
    say(r.note ?? DONE[r.did!] + (rule ? ' It is a rule now.' : ''), true)
    const next = order[order.indexOf(i) + 1] ?? open()[0]
    if (next) { show(next); main.focus({ preventScroll: true }) } else await end()
  } catch { say('Stickout has stopped. Run it again to carry on.') }
  busy = false
}

async function undo() {
  if (!last || busy) return
  busy = true
  const i = last
  try {
    const r = await call<Result>('/api/undo', { id: i.id })
    if (!r.ok) say(r.note ?? 'That can no longer be undone here.')
    else {
      delete i.choice; last = null
      for (const a of i.at) if (teeth[a]?.item === i) teeth[a]!.to = level(teeth[a]!)
      say(''); show(i)
    }
  } catch { say('Stickout has stopped. Run it again to carry on.') }
  busy = false
}

const say = (text: string, back = false) => note.replaceChildren(text, ...(back ? [el('button', { class: 'link', onclick: undo }, 'Undo')] : []))

function step(by: number) {
  const o = open()
  if (now && o.length > 1) show(o[(o.indexOf(now) + by + o.length) % o.length]!)
}

const copy = (label: string, text: string, first = false) => {
  const b = el('button', { class: first ? 'main' : '', onclick: async () => {
    try { await navigator.clipboard.writeText(text); b.textContent = 'Copied' } catch { b.textContent = 'Your browser blocked copying' }
    setTimeout(() => { b.textContent = label }, 1600)
  } }, label)
  return b
}

const FINE = 'Stickout looks for known patterns. It does not check that the code is correct.'

async function end() {
  now = null; count(); hop(null); again()
  const e = await call<{ message: string; receipt: string; choices: { title: string; label: string; did: string; rule?: string }[] }>('/api/end')
  const v = view!, n = v.lines.toLocaleString('en-US')
  keys.replaceChildren(...(last ? [el('kbd', {}, 'U'), ' undo'] : []))
  main.replaceChildren(el('section', { class: 'end' },
    el('h1', {}, items.length ? (v.more ? 'That’s the worst of it.' : 'That’s everything.') : v.lines ? 'Nothing stuck out.' : 'Nothing has changed.'),
    el('p', { class: 'why' }, !v.lines ? 'Run this again after your agent has done some work.' : e.message ? `Paste the message to ${v.agent === 'your agent' ? v.agent : v.agent} to get the rest fixed.` : items.length ? 'You can close this tab.' : `${n} changed ${v.lines === 1 ? 'line' : 'lines'} in ${v.files.length} ${v.files.length === 1 ? 'file' : 'files'}, and none of them matched anything Stickout looks for.`),
    ...(e.choices.length ? [el('ul', {}, ...e.choices.map(c => el('li', {}, el('span', {}, c.title), el('span', {}, c.label + (c.rule ? ', now a rule' : '')))))] : []),
    ...(v.lines ? [el('div', { class: 'acts' }, ...(e.message ? [copy(`Copy message for ${v.agent}`, e.message, true)] : []), copy('Copy receipt', e.receipt))] : []),
    ...(v.more ? [el('p', { class: 'why more' }, `${v.more} more ${v.more === 1 ? 'was' : 'were'} left out to keep this short. Run stickout again to see ${v.more === 1 ? 'it' : 'them'}.`)] : []),
    ...(v.lines ? [el('p', { class: 'fine' }, FINE)] : [])))
}

addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
  const k = e.key.toLowerCase()
  if (k === 'u') return void undo()
  if (!now) return
  if (k === '1') choose(true)
  else if (k === '2') choose(false)
  else if (k === 'n') main.querySelector<HTMLInputElement>('input')?.click()
  else if ((k === 'arrowright' || k === 'arrowleft') && !(e.target as Element).closest?.('pre')) step(k === 'arrowright' ? 1 : -1)
})

/* ---- time spent looking, and only that ---- */

let seen = performance.now(), active = performance.now(), ms = 0
for (const t of ['mousemove', 'keydown', 'scroll', 'pointerdown', 'focus']) addEventListener(t, () => { active = performance.now() }, { passive: true })
const tick = () => {
  const t = performance.now()
  if (now && document.visibilityState === 'visible' && document.hasFocus() && t - active < 45_000) ms += t - seen
  seen = t
}
const flush = () => { tick(); if (ms > 500) { const n = Math.round(ms); ms = 0; fetch('/api/time', { method: 'POST', headers: { 'x-stickout': key }, body: JSON.stringify({ ms: n }), keepalive: true }).catch(() => {}) } }
setInterval(tick, 1000); setInterval(flush, 5000)
addEventListener('pagehide', flush)
fetch('/api/stay', { headers: { 'x-stickout': key } }).then(r => r.text()).catch(() => {})

if (!view) main.replaceChildren(el('section', { class: 'end' }, el('h1', {}, 'This link has expired.'), el('p', { class: 'why' }, 'Run stickout again to get a new one.')))
else {
  $('#since').textContent = view.lines ? `${view.lines.toLocaleString('en-US')} changed ${view.lines === 1 ? 'line' : 'lines'} ${view.since}` : ''
  count(); size()
  const first = open()[0]
  if (first) setTimeout(() => show(first), still ? 0 : 900)
  else end()
}
