// How other computers reach the map. A request is a path and some bytes, signed by the computer
// that sends it. It travels either over HTTP, or through a private Git repository both computers
// can already reach, which needs no open port, no extra software and no shared network.
//
// Every request has an id. The host keeps each reply for a while, so a request that is sent again
// after a dropped connection gets the same reply instead of being carried out twice.
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { MapError } from './map.ts'
import type { Workspace } from './workspace.ts'

const MAX_PACK = 256 << 20
const KEEP_MS = 24 * 3600_000
const ID = /^\d{13}-[0-9a-f]{24}$/

export const newRequestId = () => `${Date.now()}-${randomBytes(12).toString('hex')}`
export const hashSecret = (s: string) => createHash('sha256').update(s).digest('hex')
/** key is the hash of the invitation's secret, so the host never stores the secret itself. */
export const sign = (key: string, ...parts: (string | Buffer)[]) => {
  const mac = createHmac('sha256', key)
  for (const p of parts) mac.update(createHash('sha256').update(p).digest())
  return mac.digest('hex')
}
export const signed = (given: string, expected: string) =>
  given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected))

/** A JSON value with bytes behind it. */
export const frame = (head: unknown, body: Buffer = Buffer.alloc(0)) => {
  const h = Buffer.from(JSON.stringify(head)), n = Buffer.alloc(4)
  n.writeUInt32BE(h.length)
  return Buffer.concat([n, h, body])
}
export const unframe = (data: Buffer): { head: any; body: Buffer } => {
  const n = data.length >= 4 ? data.readUInt32BE() : -1
  if (n < 0 || data.length < 4 + n) throw new Error('Incomplete message')
  return { head: JSON.parse(data.subarray(4, 4 + n).toString()), body: data.subarray(4 + n) }
}

/** What a joined computer may call directly. Goals, answers and invitations stay with the host. */
const ALLOWED = new Set(['goal', 'summary', 'pausedUntil', 'pause', 'addTokens', 'renew', 'release',
  'remember', 'handoff', 'decide', 'split', 'ask', 'recall', 'note'])

async function handle(ws: Workspace, computer: string, request: Buffer): Promise<Buffer> {
  const { head: { method, args }, body } = unframe(request)
  const map = ws.map
  if (typeof method !== 'string' || !Array.isArray(args)) throw new MapError('bad_request', 'Bad request')
  const own = (id: string) => {
    const a = map.attempt(String(id))
    if (!a.agent.startsWith(`${computer}/`)) throw new MapError('not_yours', 'That attempt belongs to another computer')
    return a.id
  }
  const branches = (names: string[], have: unknown) => {
    const shas = Object.fromEntries(names.map(b => [b, ws.sha(b)]))
    const known = new Set(Array.isArray(have) ? have.map(String) : [])
    const missing = names.filter(b => !known.has(shas[b]))
    return { shas, pack: missing.length ? ws.pack(missing, [...known]) : undefined }
  }
  switch (method) {
    case 'claim': {
      const [goal, agent, role, model, have] = args
      const claim = ws.claim(String(goal), `${computer}/${agent}`, role, model)
      if (!claim) return frame({ value: null })
      const { shas, pack } = branches([ws.resultBranch(claim.goal.id), claim.previousBranch].filter(Boolean), have)
      return frame({ value: { ...claim, branches: shas } }, pack)
    }
    case 'result': {
      const { shas, pack } = branches([ws.resultBranch(map.goal(String(args[0])).id)], args[1])
      return frame({ value: { branches: shas } }, pack)
    }
    case 'keep':
      ws.unpack(body, [ws.branch(own(args[0]))])
      return frame({ value: null })
    case 'verify': {
      const id = own(args[0])
      ws.unpack(body, [ws.branch(id)])
      return frame({ value: await ws.verify(id, ws.sha(ws.branch(id)), String(args[1] ?? '')) })
    }
  }
  if (method === 'note') args[0] = `${computer}/${args[0]}`
  if (!ALLOWED.has(method)) throw new MapError('unknown_method', `A joined computer can't do "${method}"`)
  if (['renew', 'release', 'remember', 'handoff', 'decide', 'split', 'ask'].includes(method)) own(args[0])
  return frame({ value: (map as any)[method](...args) ?? null })
}

/** Checks a request, carries it out at most once, and signs the reply. */
class Desk {
  private ws: Workspace
  private running = new Map<string, Promise<Buffer>>()
  constructor(ws: Workspace) { this.ws = ws }

  async take(id: string, computer: string, mac: string, body: Buffer): Promise<{ body: Buffer; mac: string } | null> {
    const key = this.ws.map.computerKey(computer)
    if (!key || !ID.test(id) || !signed(mac, sign(key, id, computer, body))) return null
    if (Math.abs(Date.now() - Number(id.slice(0, 13))) > KEEP_MS / 2) return null // too old to know if it was done before
    const full = `${computer}/${id}`
    let reply = this.ws.map.reply(full)
    if (!reply) {
      let work = this.running.get(full)
      if (!work) {
        work = handle(this.ws, computer, body)
          .catch(e => frame({ error: String(e?.message ?? e), code: e instanceof MapError ? e.code : undefined }))
          .then(r => { this.ws.map.keepReply(full, r, KEEP_MS); return r })
          .finally(() => this.running.delete(full))
        this.running.set(full, work)
      }
      reply = await work
    }
    return { body: reply, mac: sign(key, 'reply', id, reply) }
  }
}

export async function hostHttp(ws: Workspace, port = 0, address = '127.0.0.1') {
  const desk = new Desk(ws)
  const server = createServer(async (req, res) => {
    try {
      const parts: Buffer[] = []
      let size = 0
      for await (const c of req) { if ((size += c.length) > MAX_PACK) return req.destroy(); parts.push(c) }
      const h = (n: string) => String(req.headers[n] ?? '')
      const reply = req.method === 'POST' ? await desk.take(h('x-anest-id'), h('x-anest-computer'), h('x-anest-mac'), Buffer.concat(parts)) : null
      if (!reply) { res.writeHead(403); return res.end() }
      res.writeHead(200, { 'x-anest-mac': reply.mac, 'content-type': 'application/octet-stream' })
      res.end(reply.body)
    } catch { res.destroy() }
  })
  await new Promise<void>((ok, bad) => { server.once('error', bad); server.listen(port, address, ok) })
  return {
    address: `http://${address}:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>(done => { server.close(() => done()); server.closeAllConnections() }),
  }
}

/** Passes messages as small commits under refs/anest/, which don't show up as branches. */
export class Mailbox {
  private root: string
  private remote: string
  constructor(root: string, remote: string) { this.root = root; this.remote = remote }

  private git(args: string[], input?: Buffer): Promise<Buffer> {
    return new Promise((ok, bad) => {
      const child = execFile('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: this.root, encoding: 'buffer', maxBuffer: MAX_PACK * 2,
        windowsHide: true, timeout: 120_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
        (e, out, err) => e ? bad(new Error(err.toString().trim() || e.message)) : ok(out))
      child.stdin!.on('error', () => {})
      child.stdin!.end(input)
    })
  }
  /** Refs that are waiting, by name, with the object each one points to. */
  async list(prefix: string): Promise<Map<string, string>> {
    const out = (await this.git(['ls-remote', this.remote, `refs/anest/${prefix}*`])).toString()
    return new Map(out.split('\n').filter(Boolean).map(l => { const [sha, ref] = l.split('\t'); return [ref.slice('refs/anest/'.length), sha] }))
  }
  /** Put messages in the mailbox and take others out, in one push. */
  async put(messages: Record<string, Buffer>, remove: string[] = []) {
    const specs = remove.map(r => `:refs/anest/${r}`)
    for (const [name, data] of Object.entries(messages)) {
      const blob = (await this.git(['hash-object', '-w', '--stdin'], data)).toString().trim()
      const tree = (await this.git(['mktree'], Buffer.from(`100644 blob ${blob}\tmessage\n`))).toString().trim()
      const commit = (await this.git(['-c', 'user.name=Anest', '-c', 'user.email=anest@localhost', '-c', 'commit.gpgsign=false', 'commit-tree', tree, '-m', 'Anest message'])).toString().trim()
      specs.push(`${commit}:refs/anest/${name}`)
    }
    await this.git(['push', '-q', this.remote, ...specs])
  }
  async read(name: string, sha: string): Promise<Buffer> {
    await this.git(['fetch', '-q', '--no-tags', '--no-write-fetch-head', this.remote, `refs/anest/${name}`])
    return this.git(['cat-file', 'blob', `${sha}:message`])
  }
}

/** Answer requests that arrive in a shared Git repository. Outages are waited out. */
export function hostGit(ws: Workspace, remote: string, o: { pollMs?: number; log?: (l: string) => void } = {}) {
  const box = new Mailbox(ws.root, remote), desk = new Desk(ws)
  const busy = new Set<string>()
  let stopped = false, down = false
  const answer = async (name: string, sha: string) => {
    try {
      const [, computer, id] = name.split('/')
      const { head, body } = unframe(await box.read(name, sha))
      const reply = await desk.take(id, computer, String(head.mac ?? ''), body)
      // A request that isn't genuine is only removed.
      await box.put(reply ? { [`reply/${computer}/${id}`]: frame({ mac: reply.mac }, reply.body) } : {}, [name])
    } catch (e: any) { o.log?.(`Will try again: ${e.message}`) }
    finally { busy.delete(name) }
  }
  const loop = (async () => {
    while (!stopped) {
      try {
        for (const [name, sha] of await box.list('ask/')) if (!busy.has(name)) { busy.add(name); void answer(name, sha) }
        if (down) o.log?.('Connected again')
        down = false
      } catch (e: any) { if (!down) o.log?.(`Can't reach the shared repository, trying again: ${e.message}`); down = true }
      await new Promise(r => setTimeout(r, down ? 10_000 : o.pollMs ?? 2000))
    }
  })()
  return { close: async () => { stopped = true; await loop } }
}
