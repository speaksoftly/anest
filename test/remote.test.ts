import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { git, setup, twoComputers } from './project.ts'
import { frame, hashSecret, hostGit, hostHttp, isPublic, newRequestId, sign } from '../src/hub.ts'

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
    assert.equal((await fetch(h.address, { method: 'POST', body: Buffer.alloc(5 << 20), headers: { 'x-anest-id': id, 'x-anest-computer': 'nobody', 'x-anest-mac': mac } })).status, 403)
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
  // Messages of a third map whose host is not running, so nobody else can be the one that removes them.
  const old = `${Date.now() - 3600_000}-${'a'.repeat(24)}`, message = git(one.root, 'rev-parse', 'HEAD')
  git(one.root, 'push', '-q', one.bare, ...['ask', 'reply'].map(k => `${message}:refs/anest/${'c'.repeat(12)}/${k}/desk/${old}`))
  const mail = () => git(one.bare, 'for-each-ref', `refs/anest/${'c'.repeat(12)}`)
  const before = mail()
  const other = hostGit(two.ws, one.bare, { pollMs: 30, unreadMs: 1 })
  await other.close()
  assert.equal(mail(), before); assert.equal(before.split('\n').length, 2)
  assert.equal((await one.far.map.goal(one.goal)).id, one.goal)
  await one.server.close()
  assert.equal(git(one.bare, 'for-each-ref'), before)
})
test('a repository that anybody can read is recognised, however its address is written', async () => {
  const asked: string[] = []
  const web = createServer((q, r) => { asked.push(`${q.url} ${q.headers.authorization ?? 'stranger'}`); r.writeHead(q.url!.startsWith('/open') ? 200 : 401); r.end() })
  await new Promise<void>(ok => web.listen(0, '127.0.0.1', ok))
  const at = `127.0.0.1:${(web.address() as any).port}`
  try {
    assert.equal(await isPublic(`http://me:token@${at}/open/x.git`), true)
    assert.equal(await isPublic(`http://${at}/closed/x.git`), false)
    assert.deepEqual(asked.map(a => a.split(' ')[1]), ['stranger', 'stranger'])
    assert.equal(await isPublic('/some/folder'), null); assert.equal(await isPublic('C:\\some\\folder'), null)
  } finally { web.close() }
  const seen: string[] = [], real = globalThis.fetch
  globalThis.fetch = (async (u: any) => { seen.push(String(u)); return new Response('') }) as any
  try { for (const a of ['git@github.com:o/r.git', 'ssh://git@github.com/o/r.git', 'ssh://git@github.com:22/o/r.git']) assert.equal(await isPublic(a), true) } finally { globalThis.fetch = real }
  assert.deepEqual(new Set(seen), new Set(['https://github.com/o/r.git/info/refs?service=git-upload-pack']))
})
