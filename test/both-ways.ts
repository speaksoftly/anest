import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { git, fleet, twoComputers } from './project.ts'
import { runFleet, type Executor } from '../src/runner.ts'

import type { Way } from './project.ts'

/** What must work the same over HTTP and through a Git repository. */
export function bothWays(way: Way) {
  test(`two computers work on one map, and conflicts between them are resolved (${way})`, async () => {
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
  test(`unfinished work and its handoff move from one computer to the other, both ways (${way})`, async () => {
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
  test(`a joined computer cannot touch another one, answer for the owner, or stay after being revoked (${way})`, async () => {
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
  test(`fleets on two computers finish one goal together, through a host restart (${way})`, async () => {
    const { ws, goal, server, far, reopen } = await twoComputers(way, Array.from({ length: 8 }, (_, i) => ({ key: `k${i}`, check: `test -f k${i}` })))
    const attempts = () => ws.map.gaps(goal).flatMap(g => ws.map.attempts(g.id)), isFar = (a: { agent: string }) => a.agent.startsWith('desk/')
    const farHasOne = async () => { for (const end = Date.now() + 60_000; Date.now() < end && !attempts().some(isFar);) await new Promise(r => setTimeout(r, 50)) }
    const worker = (ready: () => Promise<unknown>): Executor => ({ name: 'fake', route: '', async run(p, dir) { await ready(); writeFileSync(join(dir, /gap: (k\d)/.exec(p)![1]), ''); return { text: '', tokens: 1 } } })
    const restart = (async () => { await new Promise(r => setTimeout(r, 400)); await server.close(); await new Promise(r => setTimeout(r, 300)); return reopen() })()
    // The host holds on to its first pieces until the other computer has one, however slow that computer is.
    const [, there, again] = await Promise.all([runFleet(ws, goal, fleet(2, worker(farHasOne)), { idleMs: 20 }), runFleet(far, goal, fleet(2, worker(() => new Promise(r => setTimeout(r, 50)))), { idleMs: 20 }), restart])
    await again.close()
    assert.deepEqual(there.errors, [])
    assert.equal(there.done, 8)
    assert.ok(attempts().some(a => a.status === 'accepted' && isFar(a)))
  })
}
