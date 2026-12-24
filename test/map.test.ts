import { test } from 'node:test'
import assert from 'node:assert/strict'
import { GoalMap, LIMITS } from '../src/map.ts'

const setup = (gaps: any[], extra = {}) => {
  let t = 1_000_000
  const map = new GoalMap(':memory:', () => t)
  const goal = map.addGoal({ title: 'g', gaps: gaps.map(g => ({ title: g.key, check: 'true', ...g })), ...extra })
  return { map, goal, tick: (ms: number) => { t += ms } }
}
const yes = () => true
const code = (c: string) => (e: any) => e.code === c
const reject = (map: GoalMap, id: string) => { for (let i = 0; i < LIMITS.submissionsPerAttempt; i++) map.fail(id, 'red') }

test('two agents never hold the same gap', () => {
  const { map, goal } = setup([{ key: 'a' }, { key: 'b' }])
  const x = map.claim(goal, 'x')!, y = map.claim(goal, 'y')!
  assert.notEqual(x.gap.id, y.gap.id)
  assert.equal(map.claim(goal, 'z'), null)
})
test('a gap opens only after everything it needs is accepted', () => {
  const { map, goal } = setup([{ key: 'b', needs: ['a'] }, { key: 'a' }])
  const a = map.claim(goal, 'x')!
  assert.equal(a.gap.key, 'a')
  assert.equal(map.claim(goal, 'y'), null)
  map.accept(a.attempt.id, '', yes)
  assert.equal(map.claim(goal, 'y')!.gap.key, 'b')
})
test('an expired claim is freed and its old holder cannot publish', () => {
  const { map, goal, tick } = setup([{ key: 'a' }])
  const old = map.claim(goal, 'x')!
  tick(LIMITS.leaseMs + 1)
  let published = false
  assert.throws(() => map.accept(old.attempt.id, '', () => published = true), code('claim_lost'))
  assert.equal(published, false)
  assert.ok(map.claim(goal, 'y'))
})
test('renewing keeps a claim alive', () => {
  const { map, goal, tick } = setup([{ key: 'a' }])
  const c = map.claim(goal, 'x')!
  tick(LIMITS.leaseMs - 1); map.renew(c.attempt.id); tick(LIMITS.leaseMs - 1)
  assert.equal(map.claim(goal, 'y'), null)
})
test('an avoided low priority gap overtakes newer important ones', () => {
  const { map, goal, tick } = setup([{ key: 'hard' }, { key: 'first', priority: 5 }])
  const f = map.claim(goal, 'x')!
  assert.equal(f.gap.key, 'first')
  tick(6 * LIMITS.msPerPriority)
  map.split(f.attempt.id, [{ key: 'shiny', title: 's', check: 'true', priority: 5 }])
  assert.equal(map.claim(goal, 'x')!.gap.key, 'hard')
})
test('repeated failure forks the gap, first pass wins and the rest stop', () => {
  const { map, goal } = setup([{ key: 'a' }])
  for (let i = 0; i < LIMITS.failuresBeforeFork; i++) reject(map, map.claim(goal, 'x')!.attempt.id)
  const x = map.claim(goal, 'x')!, y = map.claim(goal, 'y')!
  assert.equal(x.gap.id, y.gap.id)
  assert.ok(y.history.includes('red'))
  assert.equal(map.claim(goal, 'x'), null, 'one agent does not race itself')
  map.accept(y.attempt.id, '', yes)
  assert.equal(map.attempt(x.attempt.id).status, 'superseded')
  assert.equal(map.gap(x.gap.id).active, 0)
})
test('a gap that keeps failing goes to the owner, and the answer reopens it', () => {
  const { map, goal } = setup([{ key: 'a' }])
  for (let i = 0; i < LIMITS.failuresBeforeHuman; i++) reject(map, map.claim(goal, 'x')!.attempt.id)
  assert.equal(map.claim(goal, 'x'), null)
  const [q] = map.questions(goal)
  map.answer(q.id, 'use sqlite')
  assert.match(map.claim(goal, 'x')!.history.join(), /use sqlite/)
  assert.throws(() => map.answer(q.id, 'again'), code('answered'))
})
test('endless crashes also reach the owner', () => {
  const { map, goal, tick } = setup([{ key: 'a' }])
  for (let i = 0; i < LIMITS.triesBeforeHuman; i++) { assert.ok(map.claim(goal, 'x')); tick(LIMITS.leaseMs + 1) }
  assert.equal(map.claim(goal, 'x'), null)
  assert.equal(map.questions(goal).length, 1)
})
test('split keeps the original gap and its check until the parts are done', () => {
  const { map, goal } = setup([{ key: 'big' }])
  const c = map.claim(goal, 'x')!
  map.split(c.attempt.id, [{ key: 'p1', title: 'p1', check: 'true' }, { key: 'p2', title: 'p2', check: 'true', needs: ['p1'] }])
  for (const k of ['p1', 'p2', 'big']) {
    const n = map.claim(goal, 'x')!
    assert.equal(n.gap.key, k)
    map.accept(n.attempt.id, '', yes)
  }
  assert.equal(map.summary(goal).done, 3)
})
test('gaps without a check, cycles and runaway growth are refused whole', () => {
  assert.throws(() => setup([{ key: 'a', check: ' ' }]), code('no_check'))
  assert.throws(() => setup([{ key: 'a', needs: ['b'] }, { key: 'b', needs: ['a'] }]), code('cycle'))
  const { map, goal } = setup([{ key: 'a' }], { maxGaps: 2 })
  const c = map.claim(goal, 'x')!
  assert.throws(() => map.split(c.attempt.id, ['b', 'c'].map(key => ({ key, title: key, check: 'true' }))), code('too_many_gaps'))
  assert.equal(map.summary(goal).total, 1)
  assert.equal(map.attempt(c.attempt.id).status, 'active')
})
test('a shared choice is settled once', () => {
  const { map, goal } = setup([{ key: 'a' }, { key: 'b' }])
  const x = map.claim(goal, 'x')!, y = map.claim(goal, 'y')!
  assert.deepEqual(map.decide(x.attempt.id, 'db', 'sqlite'), { value: 'sqlite', mine: true })
  assert.deepEqual(map.decide(y.attempt.id, 'db', 'postgres'), { value: 'sqlite', mine: false })
})
test('facts stay in their region unless shared with everyone', () => {
  const { map, goal } = setup([{ key: 'a', region: 'ui' }, { key: 'b', region: 'api' }])
  const x = map.claim(goal, 'x')!
  map.addFact(x.attempt.id, 'local'); map.addFact(x.attempt.id, 'global', true)
  assert.deepEqual(map.claim(goal, 'y')!.facts, ['global'])
})
test('a spent budget stops new claims', () => {
  const { map, goal } = setup([{ key: 'a' }], { tokenBudget: 100 })
  map.addTokens(goal, 100)
  assert.equal(map.claim(goal, 'x'), null)
})
test('hierarchy uses the same map but only hands out assigned gaps', () => {
  const { map, goal } = setup([{ key: 'a' }], { strategy: 'hierarchy' })
  assert.equal(map.claim(goal, 'x'), null)
  map.assign(goal, 'a', 'x')
  assert.equal(map.claim(goal, 'y'), null)
  assert.ok(map.claim(goal, 'x'))
})
