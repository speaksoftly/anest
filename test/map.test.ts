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
test('what others wait for is taken first, the longest chain before the rest', () => {
  const { map, goal } = setup([{ key: 'alone' }, { key: 'mid', needs: ['base'] }, { key: 'side' }, { key: 'last', needs: ['mid', 'side'] }, { key: 'base' }])
  const order = Array.from({ length: 5 }, () => { const c = map.claim(goal, 'x')!; map.accept(c.attempt.id, '', yes); return c.gap.key })
  assert.equal(order[0], 'base'); assert.ok(order.indexOf('alone') > order.indexOf('side') && order.indexOf('alone') > order.indexOf('mid'))
})
test('the longest way to the end by size is started first', () => {
  const { map, goal } = setup([{ key: 'big', size: 4 }, { key: 'small' }, { key: 'short', needs: [], size: 1 }, { key: 'long', size: 5 }, { key: 'end', needs: ['short', 'long'], size: 3 }])
  assert.deepEqual(['a', 'b', 'c', 'd'].map(x => map.claim(goal, x)!.gap.key).slice(0, 3), ['long', 'big', 'short'])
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
  // Only who names the value it has now can change it, and the old one is no longer shown.
  assert.throws(() => map.decide(y.attempt.id, 'db', 'postgres', 'mysql'), code('not_changed'))
  assert.deepEqual(map.decide(y.attempt.id, 'db', 'postgres', 'sqlite'), { value: 'postgres', mine: true })
  assert.throws(() => map.decide(x.attempt.id, 'db', 'duckdb', 'sqlite'), /Nothing was changed[^]*postgres/)
  assert.deepEqual(map.decide(x.attempt.id, 'db', 'postgres', 'sqlite'), { value: 'postgres', mine: false }, 'somebody else made the same change')
  assert.deepEqual(map.decided(goal).map(d => d.text), ['db: postgres (changed, was: sqlite)'])
  assert.deepEqual(map.decide(x.attempt.id, 'db', 'sqlite', 'postgres'), { value: 'sqlite', mine: true })
  assert.deepEqual(map.decided(goal).map(d => d.text), ['db: sqlite (changed, was: postgres)'])
  assert.throws(() => map.decide(x.attempt.id, 'empty', ' '), code('empty'))
})
const texts = (c: any) => c.memory.map((m: any) => m.text)
test('facts stay in their region unless shared, but search finds them all', () => {
  const { map, goal } = setup([{ key: 'a', region: 'ui' }, { key: 'b', region: 'api' }])
  const x = map.claim(goal, 'x')!
  map.remember(x.attempt.id, 'Local detail'); map.remember(x.attempt.id, 'global', { everywhere: true })
  assert.deepEqual(texts(map.claim(goal, 'y')), ['global'])
  assert.equal(map.recall(goal, 'DETAIL local')[0].text, 'Local detail')
  assert.equal(map.recall(goal, '100% _').length, 0)
})
test('a gap sees what was recorded on the gaps it builds on, even across regions', () => {
  const { map, goal } = setup([{ key: 'a', region: 'api' }, { key: 'b', region: 'ui', needs: ['a'] }])
  const x = map.claim(goal, 'x', '', 'claude')!
  map.remember(x.attempt.id, 'dates are UTC'); map.accept(x.attempt.id, '', yes)
  const [m] = map.claim(goal, 'y', '', 'codex')!.memory
  assert.equal(m.text, 'dates are UTC'); assert.equal(m.source, 'x (claude)')
})
test('the latest handoff and dead ends reach the next agent on the gap', () => {
  const { map, goal, tick } = setup([{ key: 'a' }])
  const x = map.claim(goal, 'x', '', 'claude')!
  map.handoff(x.attempt.id, 'old'); map.handoff(x.attempt.id, 'half done'); map.remember(x.attempt.id, 'regex fails', { kind: 'dead-end' })
  tick(LIMITS.leaseMs + 1)
  const y = map.claim(goal, 'y', '', 'codex')!
  assert.deepEqual(y.previous, { id: x.attempt.id, source: 'x (claude)' })
  assert.deepEqual(texts(y), ['half done', 'regex fails'])
  assert.throws(() => map.handoff(x.attempt.id, 'late'), code('claim_lost'))
})
test('a wrong fact can be corrected, a decision cannot be overwritten', () => {
  const { map, goal } = setup([{ key: 'a' }, { key: 'b' }])
  const x = map.claim(goal, 'x')!
  const id = map.remember(x.attempt.id, 'port 80'); map.remember(x.attempt.id, 'port 81', { replaces: id })
  map.decide(x.attempt.id, 'db', 'sqlite')
  assert.deepEqual(texts(map.claim(goal, 'y')), ['port 81', 'db: sqlite'])
  assert.throws(() => map.remember(x.attempt.id, 'z', { replaces: id }), code('not_found'))
  assert.throws(() => map.remember(x.attempt.id, 'z', { replaces: map.recall(goal, 'sqlite')[0].id }), code('decided'))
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
test('project notes reach every goal without a claim, and only notes can replace them', () => {
  const { map, goal } = setup([{ key: 'a' }, { key: 'b', region: 'far' }])
  const id = map.note('codex', 'the port is 8080')
  map.note('codex', 'half done, tests next', { kind: 'handoff' })
  const a = map.claim(goal, 'x')!, b = map.claim(goal, 'y')!
  for (const c of [a, b]) assert.deepEqual(c.memory.map(m => [m.source, m.gap, m.text]), [['codex', 'the project', 'the port is 8080']])
  const own = map.remember(a.attempt.id, 'from a goal')
  assert.throws(() => map.note('codex', 'x', { replaces: own }), code('not_found'))
  map.note('claude', 'the port is 9090', { replaces: id })
  assert.deepEqual(map.recall(goal, 'port').map(m => m.text), ['the port is 9090'])
  assert.equal(map.recall('', '').length, 3); assert.equal(map.recall('', 'codex').length, 1)
})
test('a fleet counts as running until it ends or goes silent', () => {
  const { map, goal, tick } = setup([{ key: 'a' }])
  assert.equal(map.fleetSeen('f', goal, 'claude:2'), false)
  assert.equal(map.fleets(goal).length, 1)
  map.stopFleet('f')
  assert.equal(map.fleetSeen('f', goal, 'claude:2'), true)
  tick(LIMITS.fleetSilentMs + 1); assert.equal(map.fleets(goal).length, 0)
  map.fleetSeen('f', goal, 'claude:2'); assert.equal(map.fleets(goal).length, 1)
  map.fleetEnded('f', 'not signed in'); assert.equal(map.fleets(goal).length, 0)
  assert.equal(map.overview(goal).problem, 'not signed in')
  assert.throws(() => map.stopFleet('f'), code('not_found'))
})
test('a search without a full match returns what fits best, also in Chinese', () => {
  const { map, goal } = setup([{ key: 'a' }])
  map.note('x', '登录接口超时是因为连接池太小'); map.note('x', 'The login page uses cookies'); map.note('x', '价格页已完成')
  assert.equal(map.recall(goal, '登录 cookies 超时时间')[0].text, '登录接口超时是因为连接池太小')
  assert.deepEqual(map.recall(goal, 'login cookies').map(m => m.text), ['The login page uses cookies'])
  assert.deepEqual(map.recall(goal, '数据库'), [])
})
test('an agent gets the memory that fits its gap, not only the newest, and never too much', () => {
  const { map, goal } = setup([{ key: 'a' }, { key: 'pay', title: '支付回调', spec: '处理微信支付回调的签名验证' }])
  map.note('x', '微信支付回调的签名验证要用原始请求体')
  for (let i = 0; i < 80; i++) map.note('x', `无关的记录 ${i} ${'.'.repeat(800)}`)
  map.claim(goal, 'one')
  const { memory } = map.claim(goal, 'two')!
  assert.ok(memory.some(m => /原始请求体/.test(m.text)))
  assert.ok(memory.reduce((n, m) => n + m.text.length, 0) <= LIMITS.briefChars)
})
test('what one model could not do goes to another when there is a choice', () => {
  const { map, goal } = setup([{ key: 'hard', priority: 5 }, { key: 'easy' }, { key: 'easy2' }])
  const c = map.claim(goal, 'x', '', 'one')!
  for (let i = 0; i < LIMITS.submissionsPerAttempt; i++) map.fail(c.attempt.id, 'red')
  assert.equal(map.claim(goal, 'x', '', 'one')!.gap.key, 'easy')
  assert.equal(map.claim(goal, 'y', '', 'two')!.gap.key, 'hard')
  assert.deepEqual(map.results(goal).map(r => [r.model, r.rejected]), [['one', 1]])
})
test('keys are kept out of the shared memory', () => {
  const { map, goal } = setup([{ key: 'a' }]), c = map.claim(goal, 'x')!
  for (const text of [`token ghp_${'a'.repeat(36)}`, `use sk-${'b1'.repeat(12)}`, '-----BEGIN RSA PRIVATE KEY-----']) {
    assert.throws(() => map.remember(c.attempt.id, text), code('secret')); assert.throws(() => map.handoff(c.attempt.id, text), code('secret')); assert.throws(() => map.note('x', text), code('secret'))
  }
  map.remember(c.attempt.id, 'The key is in SK_KEY, see task-sk-list for sk-1')
  assert.equal(map.recall(goal, '').length, 1)
})
