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

/** The host stays, so it also runs the checks that were left for later. */
const sweepLater = (ws: Workspace, gapId: string) => void ws.sweep(ws.map.whole(ws.map.gap(gapId).goal_id)).catch(() => {})

/** What a joined computer may call directly. Goals, answers and invitations stay with the host. */
const ALLOWED = new Set(['goal', 'summary', 'pausedUntil', 'pause', 'addTokens', 'renew', 'release', 'notTried',
  'remember', 'handoff', 'decide', 'split', 'setCheck', 'ask', 'recall', 'note'])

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
    case 'keep': {
      const id = own(args[0])
      ws.unpack(body, [ws.branch(id)])
      if (args[1] !== undefined) map.release(id, String(args[1]))
      return frame({ value: null })
    }
    case 'verify': {
      const id = own(args[0])
      ws.unpack(body, [ws.branch(id)])
      const value = await ws.verify(id, ws.sha(ws.branch(id)), String(args[1] ?? ''))
      if (value.result === 'accepted') ws.dropBranch(id)
      sweepLater(ws, map.attempt(id).gap_id)
      return frame({ value })
    }
  }
  if (method === 'note') args[0] = `${computer}/${args[0]}`
  if (!ALLOWED.has(method)) throw new MapError('unknown_method', `A joined computer can't do "${method}"`)
  if (['renew', 'release', 'notTried', 'remember', 'handoff', 'decide', 'split', 'setCheck', 'ask'].includes(method)) own(args[0])
  // Which commit and session the parts start from is only for this computer to say.
  if (method === 'split') args.length = 2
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
      const parts: Buffer[] = [], h = (n: string) => String(req.headers[n] ?? '')
      let size = 0
      // Strangers don't get to fill the memory. What they send is read to its end, or they would not see the refusal.
      const known = !!ws.map.computerKey(h('x-anest-computer'))
      for await (const c of req) { if ((size += c.length) > MAX_PACK) return req.destroy(); if (known) parts.push(c) }
      const reply = known && req.method === 'POST' ? await desk.take(h('x-anest-id'), h('x-anest-computer'), h('x-anest-mac'), Buffer.concat(parts)) : null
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

/** The same message is always the same commit, so sending it again after a dropped connection is not a conflict. */
const STAMP = { GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z' }

/** Passes messages as small commits under refs/anest/, which don't show up as branches. */
export class Mailbox {
  private root: string
  private remote: string
  private there: string
  private here: string
  /** address is the map's id and the repository, as in "3f9a…+https://…". Several maps can share one repository. */
  constructor(root: string, address: string) {
    const m = /^([0-9a-f]{12})\+(.+)$/.exec(address)
    if (!m) throw new MapError('bad_address', 'This address is from an older version of Anest. Ask for a new invitation.')
    this.root = root; this.remote = m[2]; this.there = `refs/anest/${m[1]}`; this.here = `refs/anest-in/${m[1]}`
  }

  private git(args: string[], input?: Buffer, env: Record<string, string> = {}): Promise<Buffer> {
    return new Promise((ok, bad) => {
      const child = execFile('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: this.root, encoding: 'buffer', maxBuffer: MAX_PACK * 2,
        windowsHide: true, timeout: 120_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env } },
        (e, out, err) => e ? bad(new Error(err.toString().trim() || e.message)) : ok(out))
      child.stdin!.on('error', () => {})
      child.stdin!.end(input)
    })
  }
  /**
   * Messages that match, by name, with the local object each one points to. Asking and fetching is one
   * step, because every trip to the repository takes a second or more. One * is allowed in a pattern.
   */
  async list(...patterns: string[]): Promise<Map<string, string>> {
    await this.git(['fetch', '-q', '--no-tags', '--no-write-fetch-head', '--prune', this.remote, ...patterns.map(p => `+${this.there}/${p}:${this.here}/${p}`)])
    const out = (await this.git(['for-each-ref', '--format=%(objectname) %(refname)', this.here])).toString()
    const match = new RegExp(`^(${patterns.map(p => p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace('*', '.*')).join('|')})$`)
    return new Map(out.split('\n').filter(Boolean).map(l => { const [sha, ref] = l.split(' '); return [ref.slice(this.here.length + 1), sha] as const })
      .filter(([name]) => match.test(name)).sort(([x], [y]) => x < y ? -1 : 1))
  }
  /** Put messages in the mailbox and take others out, in one push. */
  async put(messages: Record<string, Buffer>, remove: string[] = []) {
    const specs = remove.map(r => `:${this.there}/${r}`)
    for (const [name, data] of Object.entries(messages)) {
      const blob = (await this.git(['hash-object', '-w', '--stdin'], data)).toString().trim()
      const tree = (await this.git(['mktree'], Buffer.from(`100644 blob ${blob}\tmessage\n`))).toString().trim()
      const commit = (await this.git(['-c', 'user.name=Anest', '-c', 'user.email=anest@localhost', '-c', 'commit.gpgsign=false', 'commit-tree', tree, '-m', 'Anest message'], undefined, STAMP)).toString().trim()
      specs.push(`${commit}:${this.there}/${name}`)
    }
    await this.git(['push', '-q', this.remote, ...specs])
  }
  /** Drop local copies of messages. */
  async forget(names: string[]) { await this.git(['update-ref', '--stdin'], Buffer.from(names.map(n => `delete ${this.here}/${n}\n`).join(''))) }
  read(sha: string): Promise<Buffer> { return this.git(['cat-file', 'blob', `${sha}:message`]) }
}

/**
 * Whether anybody can read this repository. Asked without any sign-in, as a stranger would. null when that
 * can't be found out, such as offline or for an address that is not on the web.
 */
export async function isPublic(remote: string): Promise<boolean | null> {
  const ssh = /^(?:ssh:\/\/)?(?:[\w.-]+@)([\w.-]+)(?::\d+\/|[:/])(.+)$/.exec(remote)
  let url: URL
  try { url = new URL(ssh ? `https://${ssh[1]}/${ssh[2]}` : remote) } catch { return null }
  if (!/^https?:$/.test(url.protocol)) return null
  url.username = url.password = ''
  try {
    const r = await fetch(`${url.href.replace(/\/$/, '')}/info/refs?service=git-upload-pack`, { signal: AbortSignal.timeout(15_000) })
    await r.body?.cancel()
    return r.ok
  } catch { return null }
}

/** Requests that take long. Later ones from the same computer don't wait for them. */
const SLOW = new Set(['verify'])
/** A reply nobody picked up, such as to a note the sender didn't wait for, is removed after this long. */
const UNREAD_MS = 10 * 60_000

/** Answer requests that arrive in a shared Git repository. Outages are waited out. */
export function hostGit(ws: Workspace, remote: string, o: { pollMs?: number; unreadMs?: number; log?: (l: string) => void } = {}) {
  const address = `${ws.map.id()}+${remote}`, box = new Mailbox(ws.root, address), desk = new Desk(ws)
  const busy = new Set<string>(), answered = new Map<string, number>(), turn = new Map<string, Promise<void>>()
  let stopped = false, down = false, last = 0
  const answer = async (name: string, sha: string) => {
    const [, computer, id] = name.split('/')
    // In the order they were sent, so a fact recorded just before a submission is still in time. The
    // place in the queue is taken before anything is awaited.
    const before = turn.get(computer)
    let next = () => {}
    turn.set(computer, new Promise<void>(ok => { next = ok }))
    try {
      await before
      const { head, body } = unframe(await box.read(sha))
      const work = desk.take(id, computer, String(head.mac ?? ''), body)
      try { if (SLOW.has(unframe(body).head.method)) next() } catch {}
      const reply = await work
      next()
      // A request that isn't genuine is only removed.
      await box.put(reply ? { [`reply/${computer}/${id}`]: frame({ mac: reply.mac }, reply.body) } : {}, [name])
      answered.set(name, Date.now())
    } catch (e: any) { o.log?.(`Will try again: ${e.message}`) }
    finally { next(); busy.delete(name) }
  }
  /**
   * Messages are the project's own text, so none stay longer than they are of use. A refusal is kept
   * for the sender, who has to hear about it. A sender that still waits for a removed reply asks again.
   */
  const sweep = async (unreadMs: number) => {
    const old: string[] = []
    for (const [name, sha] of await box.list('reply/*')) {
      const [, computer, id] = name.split('/'), age = Date.now() - Number(id.slice(0, 13))
      if (!ws.map.computerKey(computer)) { old.push(name); continue }
      if (age <= unreadMs) continue
      let refused = false
      try { refused = unframe(unframe(await box.read(sha)).body).head.error !== undefined } catch {}
      if (!refused || age > KEEP_MS) old.push(name)
    }
    if (old.length) { await box.put({}, old); await box.forget(old) }
  }
  const loop = (async () => {
    let swept = 0
    while (!stopped) {
      try {
        const asked = Date.now()
        // The list can be older than an answer that was sent in the meantime.
        for (const [name, at] of answered) if (asked - at > 60_000) answered.delete(name)
        for (const [name, sha] of await box.list('ask/*')) if (!busy.has(name) && !(answered.get(name)! >= asked)) { busy.add(name); last = Date.now(); void answer(name, sha) }
        if (down) o.log?.('Connected again')
        down = false
        if (Date.now() - swept > (o.unreadMs ?? UNREAD_MS)) { await sweep(o.unreadMs ?? UNREAD_MS); swept = Date.now() }
      } catch (e: any) { if (!down) o.log?.(`Can't reach the shared repository, trying again: ${e.message}`); down = true }
      // Look often while the other computer is at work, and seldom when it is quiet.
      await new Promise(r => setTimeout(r, down ? 10_000 : o.pollMs ?? (Date.now() - last < 120_000 ? 500 : 3000)))
    }
  })()
  return { address: `git+${address}`, close: async () => {
    stopped = true; await loop
    while (busy.size) await new Promise(r => setTimeout(r, 20))
    try { await sweep(0) } catch (e: any) { o.log?.(`Some messages are still in the shared repository. They are removed at the next start: ${e.message}`) }
  } }
}

/** Remove everything one computer still has in the mailbox. */
export async function clearMail(root: string, address: string, computer: string) {
  const box = new Mailbox(root, address), left = [...(await box.list(`ask/${computer}/*`, `reply/${computer}/*`)).keys()]
  if (left.length) { await box.put({}, left); await box.forget(left) }
}
