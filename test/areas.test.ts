import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { git, setup, fleet, twoComputers, type Way } from './project.ts'
import { divide } from '../src/areas.ts'
import { runFleet, type Executor } from '../src/runner.ts'
import { Workspace } from '../src/workspace.ts'

const key = (prompt: string) => /gap: (\S+)/.exec(prompt)![1]
/** Does what "test -f <key>" asks for. */
const maker: Executor = { name: 'fake', route: '', async run(prompt, dir) { writeFileSync(join(dir, key(prompt)), key(prompt)); return { text: '', tokens: 1 } } }
const make = (k: string, needs: string[] = [], o = {}) => ({ key: k, check: `test -f ${k}`, needs, ...o })

test('gaps that need each other share a map, and the maps are equally full', () => {
  const chains = Array.from({ length: 8 }, (_, c) => [0, 1, 2].map(i => make(`c${c}-${i}`, i ? [`c${c}-${i - 1}`] : []))).flat() as any[]
  const maps = divide(chains, 4)
  assert.deepEqual(maps.map(m => m.length), [6, 6, 6, 6])
  for (const m of maps) for (const g of m) for (const n of g.needs!) assert.ok(m.some(x => x.key === n))
  // One long chain has to be cut.
  assert.deepEqual(divide(Array.from({ length: 9 }, (_, i) => make(`${i}`, i ? [`${i - 1}`] : [])) as any[], 3).map(m => m.length), [3, 3, 3])
})
test('a goal on three maps is finished like any other, across what the maps need from each other', async () => {
  const gaps = Array.from({ length: 18 }, (_, i) => make(`k${i}`, i > 2 ? [`k${i - 3}`, `k${i - 2}`] : []))
  const { root, ws, goal } = setup(gaps, { maps: 3 })
  assert.equal(ws.map.areas(goal).length, 3); assert.ok(ws.map.areas(goal).some(a => ws.map.outside(a.area_goal).length))
  const order: string[] = []
  const out = await runFleet(ws, goal, fleet(4, { ...maker, async run(prompt, dir) {
    // What a gap builds on is there when it starts, also from another map.
    const i = Number(key(prompt).slice(1)); for (const n of [i - 3, i - 2]) if (i > 2) assert.equal(readFileSync(join(dir, `k${n}`), 'utf8'), `k${n}`)
    order.push(key(prompt)); return maker.run(prompt, dir)
  } }), { idleMs: 5 })
  assert.deepEqual(out.errors, []); assert.equal(out.done, 18); assert.equal(out.owed, 0); assert.equal(order.length, 18)
  assert.equal(git(root, 'ls-tree', '--name-only', ws.resultBranch(goal)).split('\n').filter(f => /^k\d/.test(f)).length, 18)
  assert.equal(ws.map.overview(goal).summary.done, 18); assert.equal(ws.map.results(goal)[0].accepted, 18)
  // Another process sees the same.
  const again = new Workspace(root); assert.equal(again.map.summary(goal).done, 18); assert.equal(again.map.goals().length, 1); again.map.close()
})
test('areas that changed the same place are brought together by an agent, who only edits files', async () => {
  const { ws, goal, show } = setup([make('a', [], { check: 'grep -q A shared', region: 'one' }), make('b', [], { check: 'grep -q B shared', region: 'two' }), make('c', ['a'], { region: 'one' })], { maps: 2 })
  let solved = 0
  const out = await runFleet(ws, goal, fleet(3, { name: 'fake', route: '', async run(prompt, dir) {
    if (/Resolve conflicts with the rest/.test(prompt)) { solved++; assert.match(readFileSync(join(dir, 'shared'), 'utf8'), /<<<<<<<[\s\S]*>>>>>>>/); writeFileSync(join(dir, 'shared'), 'A\nB\n') }
    else if (key(prompt) === 'c') writeFileSync(join(dir, 'c'), '')
    else writeFileSync(join(dir, 'shared'), `${key(prompt).toUpperCase()}\n`)
    return { text: '', tokens: 0 }
  } }), { idleMs: 5, maxErrors: 1 })
  assert.deepEqual(out.errors, []); assert.equal(solved, 1); assert.equal(show('shared'), 'A\nB'); assert.equal(out.done, 4); assert.equal(out.owed, 0)
})
test('areas that pass alone and fail together are repaired before the goal counts as done', async () => {
  const { ws, goal, show } = setup([make('one', [], { region: 'one' }), make('two', [], { check: 'test -f two && ! grep -q bad one two', region: 'two' })], { maps: 2 })
  let told = 0
  const out = await runFleet(ws, goal, fleet(2, { name: 'fake', route: '', async run(prompt, dir) {
    if (/fails when this area and the rest of the goal come together/.test(prompt)) { told++; assert.equal(readFileSync(join(dir, 'one'), 'utf8'), 'bad'); writeFileSync(join(dir, 'one'), 'good') }
    else { writeFileSync(join(dir, key(prompt)), key(prompt) === 'one' ? 'bad' : ''); if (key(prompt) === 'two') writeFileSync(join(dir, 'one'), '') }
    return { text: '', tokens: 0 }
  } }), { idleMs: 5, maxErrors: 1 })
  void told
  assert.deepEqual(out.errors, []); assert.equal(out.owed, 0); assert.equal(out.done, out.total); assert.doesNotMatch(show('one'), /bad/)
})
test('areas share decisions and what matters everywhere, but keep the rest to themselves', () => {
  const { ws, goal } = setup([make('a', [], { region: 'one' }), make('b', [], { region: 'two' })], { maps: 2 })
  const one = ws.next(goal, 'p')!, two = ws.next(goal, 'q')!
  assert.notEqual(one.gap.goal_id, two.gap.goal_id)
  assert.deepEqual(ws.map.decide(one.attempt.id, 'color', 'red'), { value: 'red', mine: true })
  assert.deepEqual(ws.map.decide(two.attempt.id, 'color', 'blue'), { value: 'red', mine: false })
  ws.map.decide(two.attempt.id, 'color', 'green', 'red'); assert.deepEqual(ws.map.decide(one.attempt.id, 'color', 'red', 'green'), { value: 'red', mine: true })
  const id = ws.map.remember(one.attempt.id, 'the port is 80', { everywhere: true }); ws.map.remember(two.attempt.id, 'only here')
  ws.map.remember(two.attempt.id, 'the port is 81', { everywhere: true, replaces: id })
  assert.throws(() => ws.map.remember(two.attempt.id, 'x', { replaces: 999 }), /No current memory/)
  assert.deepEqual(ws.map.recall(two.goal.id, 'port').map(m => m.text), ['the port is 81']); assert.equal(ws.map.recall('', 'only here').length, 1)
  ws.map.handoff(two.attempt.id, 'all there')
  void ws.giveUp(one.attempt.id)
  const next = ws.next(goal, 'p')!; assert.deepEqual(next.memory.map(m => m.text).sort(), ['color: red (changed, was: green)', 'the port is 81'])
  const ask = ws.map.ask(next.attempt.id, 'why?'); assert.equal(ws.map.questions(goal)[0].id, ask); assert.equal(ws.map.overview(goal).summary.human, 1)
  ws.map.answer(ask, 'because'); assert.equal(ws.map.questions(goal).length, 0)
  assert.deepEqual(ws.map.decided(goal).map(d => d.text), ['color: red (changed, was: green)']); assert.equal(ws.map.handedOver(goal).length, 0)
  ws.map.accept(two.attempt.id, '', () => true); assert.deepEqual(ws.map.handedOver(goal).map(h => h.text), ['all there'])
})
test('a goal on several maps can go on after it is done, with changed tests', async () => {
  const { ws, goal, show } = setup([make('a', [], { region: 'one' }), make('b', [], { region: 'two' })], { maps: 2 })
  assert.equal((await runFleet(ws, goal, fleet(2, maker), { idleMs: 5 })).owed, 0)
  const r = await ws.plan({ goal, title: '', files: [{ path: 'tests/new', content: 'n' }], gaps: [{ key: 'c', title: 'c', check: 'test -f tests/new && test -f c && test -f b', needs: ['a', 'b'] }] })
  assert.equal(r.id, goal)
  const out = await runFleet(ws, goal, fleet(2, maker), { idleMs: 5 })
  assert.deepEqual(out.errors, []); assert.equal(out.done, 3); assert.equal(out.owed, 0); assert.equal(show('tests/new'), 'n'); assert.equal(show('c'), 'c')
})
test('a mistake in a large plan adds nothing at all', () => {
  const { ws, root } = setup([make('z')])
  for (const [gaps, why] of [[[make('a', ['b']), make('b', ['a'])], /forever/], [[make('a'), make('a')], /already exists/], [[make('a', ['q']), make('b')], /unknown/], [[make('a'), { key: 'b', check: '' }], /no check/]] as const)
    assert.throws(() => ws.map.addGoal({ title: 'g', maps: 2, gaps: gaps.map(g => ({ title: g.key, ...g })) as any }), why)
  assert.equal(ws.map.goals().length, 1); assert.equal(git(root, 'status', '--porcelain'), '')
})
test('killed at any moment, a goal on several maps still ends complete, with nothing lost or done twice in the result', async () => {
  const gaps = Array.from({ length: 24 }, (_, i) => make(`k${i}`, i > 3 && i % 3 === 0 ? [`k${i - 3}`, `k${i - 1}`] : []))
  const { root, ws, goal } = setup(gaps, { maps: 3 })
  const code = `import { runFleet } from '${new URL('../src/runner.ts', import.meta.url)}'; import { Workspace } from '${new URL('../src/workspace.ts', import.meta.url)}'; import { writeFileSync } from 'node:fs'
    const agent = { name: 'fake', route: '', async run(prompt, dir) { const k = /gap: (\\S+)/.exec(prompt)[1]; writeFileSync(dir + '/' + k, k); return { text: '', tokens: 1 } } }
    await runFleet(new Workspace(process.argv[1]), process.argv[2], [agent, agent], { name: 'p' + process.pid, idleMs: 5 }); process.exit()`
  let kills = 0
  for (let round = 0; round < 40; round++) {
    const all = [0, 1].map(() => spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', code, root, goal], { stdio: 'ignore' }))
    const ends = all.map(p => new Promise<number | null>(ok => p.on('close', ok)))
    const timers = round < 8 ? all.map((p, i) => setTimeout(() => p.kill('SIGKILL'), 250 + round * 70 + i * 130)) : []
    const codes = await Promise.all(ends)
    timers.forEach(clearTimeout); kills += codes.filter(c => c === null).length
    const s = ws.map.summary(goal)
    if (s.done === s.total && !s.owed) break
    // Time passes: what the dead held runs out.
    for (const file of ['anest.db', ...readdirSync(join(root, '.anest/maps')).filter(f => f.endsWith('.db')).map(f => `maps/${f}`)]) {
      const db = new DatabaseSync(join(root, '.anest', file)); db.exec('PRAGMA busy_timeout=5000; UPDATE attempts SET lease_until=0 WHERE status=\'active\'; UPDATE debts SET until=0'); db.close()
    }
  }
  const s = ws.map.summary(goal)
  assert.ok(kills > 3, `only ${kills} killed`); assert.equal(s.done, s.total, JSON.stringify(s)); assert.equal(s.owed, 0)
  for (const { key: k } of gaps) assert.equal(git(root, 'show', `${ws.resultBranch(goal)}:${k}`), k)
})
for (const way of ['http', 'git'] as Way[]) test(`a computer that joined over ${way} finishes a goal on several maps, too`, async () => {
  const gaps = Array.from({ length: 6 }, (_, i) => make(`k${i}`, i > 1 ? [`k${i - 2}`, `k${i - 1}`] : []))
  const { root, ws, goal, far, server } = await twoComputers(way, gaps, { maps: 2 })
  const r = await runFleet(far, goal, fleet(2, maker), { idleMs: 5, name: 'far' })
  assert.deepEqual([r.errors, r.done, r.owed], [[], 6, 0])
  for (const { key: k } of gaps) assert.equal(git(root, 'show', `${ws.resultBranch(goal)}:${k}`), k)
  await server.close()
})
test('what waits for another map is released while others still work, also when nobody asks again', async () => {
  const { ws, goal } = setup([...['a', 'b', 'c', 'd', 'long'].map(k => make(k)), make('last', ['a', 'b', 'c', 'd'])], { maps: 3 })
  const claims = Array.from({ length: 5 }, (_, i) => ws.next(goal, `x${i}`)!)
  // One goes on working. The others hand in, and each asks for a round once, as a computer that hosts does.
  for (const c of claims.filter(c => c.gap.key !== 'long')) {
    writeFileSync(join(c.dir, c.gap.key), ''); assert.equal((await ws.submit(c.attempt.id)).result, 'accepted'); await ws.sweep(goal)
  }
  for (let i = 0; i < 100 && !ws.map.summary(goal).ready; i++) await new Promise(r => setTimeout(r, 50))
  assert.equal(ws.next(goal, 'y')!.gap.key, 'last')
})
