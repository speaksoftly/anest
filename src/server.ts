// The owner's page. It listens on this computer only. Other websites open in the same browser can
// also reach localhost, so every data request needs the secret from the printed address.
import { createServer, type IncomingMessage } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { GoalMap, MapError } from './map.ts'

async function read(req: IncomingMessage, limit: number): Promise<Buffer> {
  const parts: Buffer[] = []
  let size = 0
  for await (const c of req) {
    if ((size += c.length) > limit) throw new MapError('too_large', 'That is too large')
    parts.push(c)
  }
  return Buffer.concat(parts)
}

export async function serve(map: GoalMap, port = 0) {
  const secret = randomBytes(18).toString('base64url')
  const page = readFileSync(new URL('./page.html', import.meta.url))
  const allowed = (given: unknown) => {
    const a = Buffer.from(String(given ?? '')), b = Buffer.from(secret)
    return a.length === b.length && timingSafeEqual(a, b)
  }
  const server = createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    try {
      if (req.method === 'GET' && req.url === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'DENY',
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'" })
        return res.end(page)
      }
      if (!allowed(req.headers['x-anest-secret'])) return send(403, { error: 'forbidden' })
      if (req.method === 'GET' && req.url === '/api/goals') return send(200, map.goals().reverse().map(g => map.overview(g.id)))
      if (req.method === 'POST' && req.url === '/api/answer') {
        const body = (await read(req, 100_000)).toString()
        let q: any
        try { q = JSON.parse(body) } catch { return send(400, { error: 'bad request' }) }
        if (typeof q?.id !== 'string' || typeof q.answer !== 'string' || !q.answer.trim()) return send(400, { error: 'bad request' })
        map.answer(q.id, q.answer.trim())
        return send(200, { ok: true })
      }
      send(404, { error: 'not found' })
    } catch (e: any) {
      if (!res.headersSent) send(e instanceof MapError ? 409 : 500, { error: e.message, code: e.code })
      else res.destroy()
    }
  })
  await new Promise<void>((ok, bad) => { server.once('error', bad); server.listen(port, '127.0.0.1', ok) })
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { origin, secret, url: `${origin}/#${secret}`, close: () => server.close() }
}
