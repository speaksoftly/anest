import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { frame, hashSecret, hostGit, hostHttp, newRequestId, sign } from '../src/hub.ts'
import { JoinedWorkspace, invitation, join as joinHost } from '../src/remote.ts'
import { runFleet, type Executor } from '../src/runner.ts'
import { Workspace } from '../src/workspace.ts'

const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' }).trim()
function setup(gaps: any[], extra = {}) {
  const root = mkdtempSync(join(tmpdir(), 'anest-'))
  git(root, 'init', '-q', '-b', 'main')
  mkdirSync(join(root, 'tests')); writeFileSync(join(root, 'tests/t'), 'x'); writeFileSync(join(root, 'shared'), 'base\n')
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'init')
  const ws = new Workspace(root)
  const goal = ws.map.addGoal({ title: 'g', protect: ['tests'], gaps: gaps.map(g => ({ title: g.key, ...g })), ...extra })
  ws.startGoal(goal)
  return { root, ws, goal, show: (f: string) => git(root, 'show', `${ws.resultBranch(goal)}:${f}`) }
}

const fleet = (n: number, e: Executor) => Array.from({ length: n }, () => e)

type Way = 'http' | 'git'
async function twoComputers(way: Way, gaps: any[]) {
  const host = setup(gaps)
  const bare = mkdtempSync(join(tmpdir(), 'shared-'))
  git(bare, 'init', '-q', '--bare')
  const open = async (port = 0) => way === 'http' ? hostHttp(host.ws, port) : hostGit(host.ws, bare, { pollMs: 30, unreadMs: 2000 })
  const server = await open()
  const quick = { pollMs: 30, waitMs: 20_000 }
  const joinAs = async (name: string) => {
    const invite = invitation(server.address, name, host.ws.map.invite(name))
    return new JoinedWorkspace(await joinHost(invite, join(mkdtempSync(join(tmpdir(), 'joined-')), 'p'), quick), quick)
  }
  return { ...host, server, joinAs, bare, reopen: () => open(way === 'http' ? Number(new URL(server.address).port) : 0), far: await joinAs('desk') }
}
for (const way of ['http', 'git'] as Way[]) test(`two computers work on one map, and conflicts between them are resolved (${way})`, async () => {
  const { ws, goal, show, server, far } = await twoComputers(way, [{ key: 'a', check: 'grep -q A shared' }, { key: 'b', check: 'grep -q B shared' }])
  try {
    const a = ws.next(goal, 'x')!, b = (await far.next(goal, 'x'))!
    assert.notEqual(a.gap.id, b.gap.id)
    assert.equal(b.attempt.agent, 'desk/x')
    ws.map.remember(a.attempt.id, 'from host'); await far.map.remember(b.attempt.id, 'from desk')
    assert.equal((await far.map.recall(goal, 'from')).length, 2)
    writeFileSync(join(a.dir, 'shared'), 'A\n'); writeFileSync(join(b.dir, 'shared'), 'B\n')
    assert.equal((await ws.submit(a.attempt.id)).result, 'accepted')
    assert.equal((await far.submit(b.attempt.id)).result, 'conflict')
    assert.equal((await far.submit(b.attempt.id)).result, 'conflict', 'markers must be resolved first')
    writeFileSync(join(b.dir, 'shared'), 'A\nB\n')
    assert.equal((await far.submit(b.attempt.id)).result, 'accepted')
    assert.equal(show('shared'), 'A\nB')
  } finally { await server.close() }
})
for (const way of ['http', 'git'] as Way[]) test(`unfinished work and its handoff move from one computer to the other, both ways (${way})`, async () => {
  const { ws, goal, server, far } = await twoComputers(way, [{ key: 'a', check: 'true' }])
  try {
    const one = (await far.next(goal, 'x', '', 'codex'))!
    writeFileSync(join(one.dir, 'draft'), 'v1')
    await far.map.handoff(one.attempt.id, 'draft is in draft')
    await far.giveUp(one.attempt.id)
    const two = ws.next(goal, 'y', '', 'claude')!
    assert.equal(git(two.dir, 'show', `${two.previousBranch}:draft`), 'v1')
    assert.match(two.memory[0].source, /^desk\/x \(codex\)$/)
    writeFileSync(join(two.dir, 'draft'), 'v2')
    ws.map.release(two.attempt.id); ws.cleanup(two.attempt.id)
    const three = (await far.next(goal, 'z'))!
    assert.equal(git(three.dir, 'show', `${three.previousBranch}:draft`), 'v2')
    assert.equal((await far.submit(three.attempt.id)).result, 'accepted', 'an attempt without changes is fine')
  } finally { await server.close() }
})
for (const way of ['http', 'git'] as Way[]) test(`a joined computer cannot touch another one, answer for the owner, or stay after being revoked (${way})`, async () => {
  const { ws, goal, server, far, joinAs } = await twoComputers(way, [{ key: 'a', check: 'true' }])
  try {
    const mine = ws.next(goal, 'x')!
    const other = await joinAs('other')
    const call = (m: string, ...args: any[]) => (far.map as any)[m](...args)
    for (const m of ['answer', 'addGoal', 'invite', 'accept', 'close', 'constructor']) await assert.rejects(call(m, goal), /can't do/)
    for (const m of ['release', 'handoff', 'verify', 'keep']) await assert.rejects(call(m, mine.attempt.id, 'x'), /another computer/)
    ws.map.revoke('other')
    await assert.rejects(other.map.goal(goal), /revoked/)
    assert.equal((await far.map.goal(goal)).id, goal)
  } finally { await server.close() }
})
for (const way of ['http', 'git'] as Way[]) test(`fleets on two computers finish one goal together, through a host restart (${way})`, async () => {
  const { ws, goal, server, far, reopen } = await twoComputers(way, Array.from({ length: 8 }, (_, i) => ({ key: `k${i}`, check: `test -f k${i}` })))
  const worker = (ms: number): Executor => ({ name: 'fake', route: '', async run(p, dir) { await new Promise(r => setTimeout(r, ms)); writeFileSync(join(dir, /gap: (k\d)/.exec(p)![1]), ''); return { text: '', tokens: 1 } } })
  const restart = (async () => { await new Promise(r => setTimeout(r, 400)); await server.close(); await new Promise(r => setTimeout(r, 300)); return reopen() })()
  const [, there, again] = await Promise.all([runFleet(ws, goal, fleet(2, worker(1500)), { idleMs: 20 }), runFleet(far, goal, fleet(2, worker(50)), { idleMs: 20 }), restart])
  await again.close()
  assert.deepEqual(there.errors, [])
  assert.equal(there.done, 8)
  assert.ok(ws.map.gaps(goal).flatMap(g => ws.map.attempts(g.id)).some(a => a.status === 'accepted' && a.agent.startsWith('desk/')))
})
test('a repeated or forged request is not carried out', async () => {
  const { ws, goal } = setup([{ key: 'a', check: 'true' }, { key: 'b', check: 'true' }])
  const h = await hostHttp(ws), key = hashSecret(ws.map.invite('desk'))
  const body = frame({ method: 'claim', args: [goal, 'x', '', '', []] }), id = newRequestId()
  const send = (mac: string, b = body) => fetch(h.address, { method: 'POST', body: b, headers: { 'x-anest-id': id, 'x-anest-computer': 'desk', 'x-anest-mac': mac } })
  const mac = sign(key, id, 'desk', body)
  try {
    const [one, two] = await Promise.all([send(mac), send(mac)])
    assert.deepEqual(await one.arrayBuffer(), await two.arrayBuffer())
    assert.equal(ws.map.summary(goal).working, 1)
    assert.equal((await send(mac, frame({ method: 'summary', args: [goal] }))).status, 403)
    assert.equal((await send('0'.repeat(64))).status, 403)
  } finally { await h.close() }
})
test('notes are sent without waiting, arrive before a later submission, and the mailbox empties itself', async () => {
  const { ws, goal, server, far, bare } = await twoComputers('git', [{ key: 'a', check: 'true' }])
  const c = (await far.next(goal, 'x'))!
  await far.tell('remember', [c.attempt.id, 'one']); await far.tell('handoff', [c.attempt.id, 'two'])
  assert.equal((await far.submit(c.attempt.id)).result, 'accepted')
  assert.deepEqual(ws.map.recall(goal, '').map(m => m.text), ['two', 'one'])
  for (let i = 0; i < 200 && git(bare, 'for-each-ref'); i++) await new Promise(r => setTimeout(r, 50))
  assert.equal(git(bare, 'for-each-ref'), ''); await server.close()
  assert.equal(git(far.root, 'for-each-ref', 'refs/anest-in'), '')
})
test('a note for a claim that has ended is reported and never lost quietly', async () => {
  const { ws, goal, server, far } = await twoComputers('git', [{ key: 'a', check: 'true' }])
  try {
    const c = (await far.next(goal, 'x'))!
    ws.map.release(c.attempt.id) // Ended on the host, such as after a lease ran out. This side can't know yet.
    await far.tell('remember', [c.attempt.id, 'precious'])
    await far.map.goal(goal)
    const [r, ...more] = far.refused()
    assert.deepEqual([r.claim, r.text, more.length], [c.attempt.id, 'precious', 0]); assert.ok(r.why)
    assert.deepEqual(far.refused(), [], 'reported once')
    const d = (await far.next(goal, 'x'))!
    await far.giveUp(d.attempt.id)
    await assert.rejects(far.tell('remember', [d.attempt.id, 'late']), /Not recorded/)
  } finally { await server.close() }
})
test('nothing of a stopped host or a revoked computer stays in the mailbox, and a waiting computer still gets its reply', async () => {
  const { ws, goal, server, far, joinAs, bare, reopen } = await twoComputers('git', [{ key: 'a', check: 'true' }])
  const mail = () => git(bare, 'for-each-ref')
  const c = (await far.next(goal, 'x'))!
  await far.tell('remember', [c.attempt.id, 'one'])
  await server.close()
  assert.doesNotMatch(mail(), /reply/)
  // The host answers and clears up while the other computer is away.
  const waiting = far.map.recall(goal, '')
  const other = await reopen()
  assert.equal((await waiting)[0].text, 'one')
  const gone = await joinAs('gone')
  await gone.map.goal(goal)
  assert.match(mail(), /reply\/gone/)
  ws.map.revoke('gone')
  await other.close()
  assert.equal(mail(), '')
})
test('two maps can use one repository without touching each other\'s messages', async () => {
  const one = await twoComputers('git', [{ key: 'a', check: 'true' }]), two = setup([{ key: 'b', check: 'true' }])
  await one.far.map.goal(one.goal)
  const mail = () => git(one.bare, 'for-each-ref')
  assert.match(mail(), /reply\/desk/)
  const other = hostGit(two.ws, one.bare, { pollMs: 30, unreadMs: 1 })
  await other.close()
  assert.match(mail(), /reply\/desk/, 'the reply of the first map is still there')
  assert.equal((await one.far.map.goal(one.goal)).id, one.goal)
  await one.server.close()
  assert.equal(mail(), '')
})
