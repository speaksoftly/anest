// A computer that joined another one's map. The host decides every claim, runs every check and
// keeps the memory. This side only holds working copies and carries files back and forth.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { request as http } from 'node:http'
import { request as https } from 'node:https'
import { join as path, resolve } from 'node:path'
import { MapError, type GoalMap } from './map.ts'
import { GitSide, type Next, type SubmitResult } from './workspace.ts'
import { Mailbox, frame, hashSecret, newRequestId, sign, signed, unframe } from './hub.ts'

const file = (root: string) => path(root, '.anest', 'host.json')
export const isJoined = (root: string) => existsSync(file(root))
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

interface Link { host: string; computer: string; secret: string }
export interface Patience { waitMs?: number; pollMs?: number }

/** Sends requests to the host, and keeps trying while either side is offline. */
class Host {
  private link: Link
  private key: string
  private box?: Mailbox
  private waitMs: number
  private pollMs: number
  constructor(root: string, link: Link, p: Patience = {}) {
    this.link = link
    this.key = hashSecret(link.secret)
    this.waitMs = p.waitMs ?? 11 * 3600_000 // the host forgets requests older than 12 hours
    this.pollMs = p.pollMs ?? (link.host.startsWith('git+') ? 500 : 2000)
    if (link.host.startsWith('git+')) this.box = new Mailbox(root, link.host.slice(4))
  }

  async call(method: string, args: unknown[], body?: Buffer): Promise<{ value: any; body: Buffer }> {
    const id = newRequestId(), data = frame({ method, args }, body)
    const mac = sign(this.key, id, this.link.computer, data)
    const giveUp = Date.now() + this.waitMs
    const reply = await (this.box ? this.viaGit(id, mac, data, giveUp) : this.viaHttp(id, mac, data, giveUp))
    if (!signed(reply.mac, sign(this.key, 'reply', id, reply.body))) throw new MapError('forbidden', 'The reply did not come from the host')
    const { head, body: rest } = unframe(reply.body)
    if (head.error !== undefined) throw head.code ? new MapError(head.code, head.error) : new Error(head.error)
    return { value: head.value, body: rest }
  }

  private async viaHttp(id: string, mac: string, data: Buffer, giveUp: number) {
    for (;;) {
      try { return await this.once(id, mac, data) }
      catch (e) { if (e instanceof MapError || Date.now() >= giveUp) throw e }
      await sleep(this.pollMs)
    }
  }
  private once(id: string, mac: string, data: Buffer): Promise<{ mac: string; body: Buffer }> {
    return new Promise((ok, bad) => {
      const headers = { 'x-anest-id': id, 'x-anest-computer': this.link.computer, 'x-anest-mac': mac, 'content-length': data.length }
      // No response timeout: the host may be running long checks.
      const req = (this.link.host.startsWith('https:') ? https : http)(this.link.host, { method: 'POST', headers }, res => {
        const parts: Buffer[] = []
        res.on('data', d => parts.push(d)).on('error', bad).on('end', () => {
          if (res.statusCode === 403) bad(new MapError('forbidden', 'The host does not accept this computer. It may have been revoked.'))
          else if (res.statusCode !== 200) bad(new Error(`The host answered ${res.statusCode}`))
          else ok({ mac: String(res.headers['x-anest-mac'] ?? ''), body: Buffer.concat(parts) })
        })
      })
      req.on('error', bad)
      req.end(data)
    })
  }

  /** Send without waiting for the reply. What was sent is safe in the repository, and is carried out in order. */
  async tell(method: string, args: unknown[]): Promise<void> {
    if (!this.box) return void await this.call(method, args)
    const id = newRequestId(), data = frame({ method, args }), giveUp = Date.now() + this.waitMs
    for (;;) {
      try { return await this.box.put({ [`ask/${this.link.computer}/${id}`]: frame({ mac: sign(this.key, id, this.link.computer, data) }, data) }) }
      catch (e) { if (Date.now() >= giveUp) throw e }
      await sleep(this.pollMs)
    }
  }

  private read: string[] = []
  private async viaGit(id: string, mac: string, data: Buffer, giveUp: number) {
    const ask = `ask/${this.link.computer}/${id}`, answer = `reply/${this.link.computer}/${id}`
    let sent = false, gone = 0, last: any
    for (;;) {
      try {
        if (!sent) {
          // Replies read earlier are cleared along the way. The host clears what is left.
          const read = this.read
          await this.box!.put({ [ask]: frame({ mac }, data) }, read)
          this.read = this.read.filter(r => !read.includes(r)); sent = true
        }
        const waiting = await this.box!.list(`*/${this.link.computer}/${id}`)
        const sha = waiting.get(answer)
        if (sha) {
          const { head, body } = unframe(await this.box!.read(sha))
          this.read = [...this.read, answer]
          await this.box!.forget([ask, answer])
          return { mac: String(head.mac ?? ''), body }
        }
        // The request and its reply can both be out of sight for a moment while they are swapped.
        gone = waiting.has(ask) ? 0 : gone + 1
        if (gone >= 5) throw new MapError('forbidden', 'The host does not accept this computer. It may have been revoked.')
      } catch (e) { if (e instanceof MapError) throw e; last = e }
      if (Date.now() >= giveUp) throw last ?? new Error('The host did not answer. Is "anest host" running there?')
      await sleep(this.pollMs)
    }
  }
}

type Remote<T> = { [K in keyof T]: T[K] extends (...a: infer A) => infer R ? (...a: A) => Promise<R> : never }

export class JoinedWorkspace extends GitSide {
  private host: Host
  /** The host's map. Each call is one request. */
  map: Remote<Pick<GoalMap, 'goal' | 'summary' | 'pausedUntil' | 'pause' | 'addTokens' | 'renew' | 'release' | 'remember'
    | 'handoff' | 'decide' | 'split' | 'ask' | 'recall' | 'note'>>

  constructor(root: string, patience?: Patience) {
    super(root)
    this.host = new Host(this.root, JSON.parse(readFileSync(file(this.root), 'utf8')), patience)
    this.map = new Proxy({}, { get: (_, method) => async (...args: unknown[]) => (await this.host.call(String(method), args)).value }) as any
  }

  /** Record something without waiting for the host, so an agent isn't held up by the distance. */
  tell(method: 'remember' | 'handoff', args: unknown[]) { return this.host.tell(method, args) }

  private results() {
    return this.git(this.root, 'for-each-ref', '--format=%(objectname)', 'refs/heads/anest/*/result').split('\n').filter(Boolean)
  }
  private take(branches: Record<string, string>, pack: Buffer) {
    const missing = Object.entries(branches).filter(([, sha]) => !this.has(sha)).map(([b]) => b)
    if (missing.length) this.unpack(pack, missing)
    for (const [b, sha] of Object.entries(branches)) this.git(this.root, 'update-ref', `refs/heads/${b}`, sha)
  }
  private packed(attemptId: string) {
    // A pack can't be empty, so an attempt without changes sends its last commit again.
    const tip = this.sha(this.branch(attemptId)), have = this.results()
    return this.pack([this.branch(attemptId)], have.includes(tip) ? [] : have)
  }

  async next(goalId: string, agent: string, role = '', model = ''): Promise<Next | null> {
    const { value: claim, body } = await this.host.call('claim', [goalId, agent, role, model, this.results()])
    if (!claim) return null
    try {
      this.take(claim.branches, body)
      this.git(this.root, 'config', `anest.${claim.attempt.id.replace('_', '-')}.goal`, goalId)
      return { ...claim, dir: this.open(claim.attempt.id, goalId) }
    } catch (e) {
      await this.map.release(claim.attempt.id)
      throw e
    }
  }

  async submit(attemptId: string, note = ''): Promise<SubmitResult> {
    const left = this.unresolved(attemptId)
    if (left.length) return { result: 'conflict', detail: `Conflict markers are still in: ${left.join(', ')}` }
    this.commit(attemptId, note || 'Work')
    const r: SubmitResult = (await this.host.call('verify', [attemptId, note], this.packed(attemptId))).value
    if (r.result === 'conflict') {
      const goal = this.git(this.root, 'config', `anest.${attemptId.replace('_', '-')}.goal`)
      const { value, body } = await this.host.call('result', [goal, this.results()])
      this.take(value.branches, body)
      return this.mergeShared(attemptId, goal)
    }
    if (r.result === 'accepted' || !r.submissionsLeft) this.removeWorktree(this.worktree(attemptId))
    return r
  }

  /** Give up a claim and hand over its files, in one message. */
  async giveUp(attemptId: string, note = '') {
    this.save(attemptId)
    await this.host.call('keep', [attemptId, note], this.packed(attemptId))
    this.removeWorktree(this.worktree(attemptId))
  }

  /** Send unfinished work to the host, so an agent on any computer can continue it. */
  async cleanup(attemptId: string) {
    if (!existsSync(this.worktree(attemptId))) return
    this.save(attemptId)
    try { await this.host.call('keep', [attemptId], this.packed(attemptId)) } catch { return /* Keep the only copy. */ }
    this.removeWorktree(this.worktree(attemptId))
  }
}

export const invitation = (host: string, computer: string, secret: string) => `${host}#${computer}.${secret}`

/** Set up a folder on this computer that works on another computer's map. */
export async function join(invite: string, folder: string, patience?: Patience): Promise<string> {
  const m = /^((?:https?:|git\+).+)#([\w-]+)\.([\w-]+)$/.exec(invite)
  if (!m) throw new MapError('bad_invitation', 'Paste the full invitation that "anest invite" printed')
  const link: Link = { host: m[1], computer: m[2], secret: m[3] }
  const root = resolve(folder)
  if (existsSync(root)) throw new MapError('exists', `${root} already exists. Choose a new folder.`)
  mkdirSync(path(root, '.anest'), { recursive: true })
  try {
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root })
    await new Host(root, link, { waitMs: 60_000, ...patience }).call('recall', ['', ''])
    writeFileSync(file(root), JSON.stringify(link), { mode: 0o600 })
  } catch (e) { rmSync(root, { recursive: true, force: true }); throw e }
  return root
}
