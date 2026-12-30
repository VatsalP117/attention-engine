import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { receipt } from './receipt.ts'
import type { Review } from './review.ts'
import css from './ui/page.css'
import funnel from './ui/funnel.woff2'
import html from './ui/page.html'
import mono from './ui/mono.woff2'

const body = (req: IncomingMessage) => new Promise<any>((ok, no) => {
  let text = ''
  req.on('data', d => { text += d; if (text.length > 10_000) { req.destroy(); no(new Error('too long')) } })
  req.on('end', () => { try { ok(JSON.parse(text || '{}')) } catch (e) { no(e) } })
})

/** Serves one review to this computer only, until the page is closed. */
export async function serve(review: Review, port = 0): Promise<{ url: string; done: Promise<void>; close: () => void }> {
  const token = randomBytes(24).toString('base64url'), nonce = randomBytes(12).toString('base64')
  const page = html
    .replace('/*css*/', () => css.replace('@@funnel@@', () => funnel).replace('@@mono@@', () => mono))
    .replace('/*js*/', () => PAGE_JS.replaceAll('</script', '<\\/script')).replaceAll('@@nonce@@', nonce)
  let open = 0, finish = () => {}, leaving: NodeJS.Timeout | undefined
  const done = new Promise<void>(ok => { finish = ok })
  let host = ''
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://x')
    const send = (code: number, type: string, text: string) => {
      res.writeHead(code, {
        'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
        'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; font-src data:; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      })
      res.end(text)
    }
    const json = (x: unknown) => send(200, 'application/json', JSON.stringify(x))
    // Another site cannot reach this, even through a name that points at this computer.
    if (![host, host.replace('127.0.0.1', 'localhost')].includes(req.headers.host ?? '')) return send(403, 'text/plain', 'Not here.')
    if ((url.searchParams.get('k') ?? req.headers['x-stickout']) !== token) return send(403, 'text/plain', 'This link has expired. Run stickout again.')
    const route = `${req.method} ${url.pathname}`
    if (route === 'GET /') { clearTimeout(leaving); return send(200, 'text/html', page) }
    if (route === 'GET /api/review') { clearTimeout(leaving); return json(review.view()) }
    if (route === 'GET /api/end') return json({ message: review.message(), receipt: receipt(review.picked, review.key, review.shown, review.more), choices: review.choices().map(x => ({ title: x.title, label: x.label, did: x.did, rule: x.rule })) })
    // The page keeps this open. When it closes, for whatever reason, so does the review.
    if (route === 'GET /api/stay') {
      clearTimeout(leaving); open++
      res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' }); res.write('.')
      return void res.on('close', () => { if (!--open) leaving = setTimeout(finish, 2000) })
    }
    if (req.method !== 'POST') return send(404, 'text/plain', 'Not here.')
    const b = await body(req)
    if (route === 'POST /api/choose') return json(review.choose(String(b.id), b.fix === true, b.never === true))
    if (route === 'POST /api/undo') return json(review.undo(String(b.id)))
    if (route === 'POST /api/time') { review.spent(Number(b.ms)); return json({}) }
    return send(404, 'text/plain', 'Not here.')
  }
  const server = createServer((req, res) => { handle(req, res).catch(() => { if (!res.headersSent) res.writeHead(400); res.end() }) })
  await new Promise<void>((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', ok) })
  host = `127.0.0.1:${(server.address() as AddressInfo).port}`
  const close = () => { server.close(); server.closeAllConnections() }
  return { url: `http://${host}/?k=${token}`, done: done.then(close), close }
}
