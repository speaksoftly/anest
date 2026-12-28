import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { git, setup } from './project.ts'
import { needsServer } from '../src/panel.ts'
import { Workspace } from '../src/workspace.ts'
import { GoalMap, LIMITS } from '../src/map.ts'
import { serve } from '../src/server.ts'
import { brief } from '../src/runner.ts'

test('passing work is merged to the result branch and the owner branch is untouched', async () => {
  const { root, ws, goal, show } = setup([{ key: 'a', check: 'test -f a' }])
  const before = git(root, 'rev-parse', 'main')
  const c = ws.next(goal, 'x')!
  writeFileSync(join(c.dir, 'a'), 'hi')
  assert.equal((await ws.submit(c.attempt.id)).result, 'accepted')
  assert.equal(show('a'), 'hi')
  assert.equal(git(root, 'rev-parse', 'main'), before)
  assert.equal(git(root, 'status', '--porcelain'), '')
  assert.equal(existsSync(c.dir), false)
})
test('failing work is not merged and can be fixed in place', async () => {
  const { ws, goal } = setup([{ key: 'a', check: 'grep -q good a' }])
  const c = ws.next(goal, 'x')!
  writeFileSync(join(c.dir, 'a'), 'bad')
  const r = await ws.submit(c.attempt.id)
  assert.equal(r.result, 'failed')
  writeFileSync(join(c.dir, 'a'), 'good')
  assert.equal((await ws.submit(c.attempt.id)).result, 'accepted')
})
test('changing the files that define done is refused', async () => {
  const { ws, goal } = setup([{ key: 'a', check: 'true' }])
  const c = ws.next(goal, 'x')!
  writeFileSync(join(c.dir, 'tests/t'), 'weaker')
  const r = await ws.submit(c.attempt.id)
  assert.ok(r.result === 'failed' && /tests\/t/.test(r.detail))
})
test('a conflict asks for a merge without using up a submission', async () => {
  const { ws, goal, show } = setup([{ key: 'a', check: 'true' }, { key: 'b', check: 'true' }])
  const a = ws.next(goal, 'x')!, b = ws.next(goal, 'y')!
  writeFileSync(join(a.dir, 'shared'), 'from a\n'); writeFileSync(join(b.dir, 'shared'), 'from b\n')
  assert.equal((await ws.submit(a.attempt.id)).result, 'accepted')
  const r = await ws.submit(b.attempt.id)
  assert.equal(r.result, 'conflict')
  assert.equal(ws.map.attempt(b.attempt.id).submissions, 0)
  assert.match(readFileSync(join(b.dir, 'shared'), 'utf8'), /<<<<<<<[^]*from a/)
  writeFileSync(join(b.dir, 'shared'), 'from a\nfrom b\n')
  assert.equal((await ws.submit(b.attempt.id)).result, 'accepted')
  assert.equal(show('shared'), 'from a\nfrom b')
})
test('work that breaks an already accepted gap is refused', async () => {
  const { ws, goal } = setup([{ key: 'a', check: 'grep -q base shared', priority: 1 }, { key: 'b', check: 'true' }])
  const a = ws.next(goal, 'x')!
  await ws.submit(a.attempt.id)
  const b = ws.next(goal, 'x')!
  writeFileSync(join(b.dir, 'shared'), 'broken')
  assert.equal((await ws.submit(b.attempt.id)).result, 'failed')
})
test('simultaneous submissions both land', async () => {
  const keys = ['a', 'b', 'c', 'd']
  const { ws, goal, show } = setup(keys.map(key => ({ key, check: `sleep 0.2; test -f ${key}` })))
  const cs = keys.map(k => ws.next(goal, k)!)
  for (const c of cs) writeFileSync(join(c.dir, c.gap.key), c.gap.key)
  const rs = await Promise.all(cs.map(c => ws.submit(c.attempt.id)))
  assert.ok(rs.every(r => r.result === 'accepted'))
  for (const k of keys) assert.equal(show(k), k)
})
test('the page needs its secret, shows questions and takes an answer once', async () => {
  const { ws, goal } = setup([{ key: 'a', check: 'true' }])
  ws.map.ask(ws.next(goal, 'x')!.attempt.id, 'Which name?')
  const s = await serve(ws.map)
  try {
    const headers = { 'x-anest-secret': s.secret }
    assert.equal((await fetch(`${s.origin}/api/goals`)).status, 403)
    const [g] = await (await fetch(`${s.origin}/api/goals`, { headers })).json() as any
    assert.equal(g.questions[0].text, 'Which name?')
    const answer = (h: any) => fetch(`${s.origin}/api/answer`, { method: 'POST', headers: h, body: JSON.stringify({ id: g.questions[0].id, answer: 'Anest' }) })
    assert.equal((await answer({})).status, 403)
    assert.equal((await answer(headers)).status, 200)
    assert.equal((await answer(headers)).status, 409)
    assert.match(ws.next(goal, 'x')!.history.join(), /Anest/)
  } finally { s.close() }
})
test('the command in the brief works from inside a claimed directory', () => {
  const { ws, goal } = setup([{ key: 'a', check: 'true' }])
  const c = ws.next(goal, 'x')!
  const line = brief(c).split('\n').find(l => l.includes(' fact '))!.slice(2).replace(/"<.*>"/, '"hello"')
  execSync(line, { cwd: c.dir })
  for (const l of brief(c).split('\n').filter(l => l.includes('cli.ts"'))) assert.doesNotMatch(l.replace(/"[^"]*"/g, ''), /[<>#|&]/)
  ws.map.release(c.attempt.id)
  assert.deepEqual(ws.next(goal, 'y')!.memory.map(m => m.text), ['hello'])
})
test('files of an agent that vanished without cleanup are still handed on', () => {
  let t = 1; const { root, goal } = setup([{ key: 'a', check: 'true' }])
  const later = new Workspace(root, new GoalMap(join(root, '.anest/anest.db'), () => Date.now() + t))
  const x = later.next(goal, 'x')!
  writeFileSync(join(x.dir, 'a'), 'left behind')
  t = LIMITS.leaseMs * 2
  assert.equal(git(root, 'show', `${later.next(goal, 'y')!.previousBranch}:a`), 'left behind')
})
test('a goal can bring the tests that define done, and agents cannot change them', async () => {
  const { ws, root } = setup([{ key: 'x', check: 'true' }])
  const id = ws.addGoal({ title: 'g2', files: [{ path: 'spec/a.txt', content: 'yes' }], gaps: [{ key: 'a', title: 'a', check: 'cmp a spec/a.txt' }] })
  const c = ws.next(id, 'x')!
  assert.equal(readFileSync(join(c.dir, 'spec/a.txt'), 'utf8'), 'yes'); assert.equal(existsSync(join(root, 'spec')), false)
  writeFileSync(join(c.dir, 'a'), 'no'); writeFileSync(join(c.dir, 'spec/a.txt'), 'no')
  assert.match((await ws.submit(c.attempt.id) as any).detail, /spec\/a\.txt/)
  writeFileSync(join(c.dir, 'a'), 'yes'); writeFileSync(join(c.dir, 'spec/a.txt'), 'yes')
  assert.equal((await ws.submit(c.attempt.id)).result, 'accepted')
  const goals = ws.map.goals().length
  for (const path of ['../a', '/a', 'C:\\a', '.git/hooks/x', 'a/../../b', '', 'a//b'])
    assert.throws(() => ws.addGoal({ title: 'bad', files: [{ path, content: '' }], gaps: [{ key: 'a', title: 'a', check: 'true' }] }), /not a file/)
  assert.equal(ws.map.goals().length, goals)
})
test('results that arrive together are checked together, and only the bad ones are sent back', async () => {
  const n = 12
  const { ws, goal, show } = setup([...Array.from({ length: n }, (_, i) => ({ key: `k${i}`, check: `test "$(cat f${i})" = good` })),
    { key: 'rule', check: 'test ! -f forbidden' }])
  const rule = ws.next(goal, 'rule')!
  // The rule is accepted first, so whoever breaks it is caught although their own check passes.
  const claims = [rule, ...Array.from({ length: n }, (_, i) => ws.next(goal, `a${i}`)!)]
  const by = (key: string) => claims.find(c => c.gap.key === key)!
  assert.equal((await ws.submit(by('rule').attempt.id)).result, 'accepted')
  for (let i = 0; i < n; i++) writeFileSync(join(by(`k${i}`).dir, `f${i}`), i === 3 ? 'bad' : 'good')
  writeFileSync(join(by('k7').dir, 'forbidden'), '')
  writeFileSync(join(by('k8').dir, 'shared'), 'one\n'); writeFileSync(join(by('k9').dir, 'shared'), 'two\n')
  const results = await Promise.all(Array.from({ length: n }, (_, i) => ws.submit(by(`k${i}`).attempt.id)))
  assert.deepEqual(results.map((r, i) => r.result === 'accepted' ? '' : `${i} ${r.result}`).filter(Boolean), ['3 failed', '7 failed', '9 conflict'])
  assert.match((results[7] as any).detail, /forbidden/)
  assert.equal(show('f11'), 'good'); assert.throws(() => show('forbidden')); assert.throws(() => show('f3'))
  assert.equal(ws.map.summary(goal).done, n + 1 - 3)
})
test('many results that finish at once need far fewer checks than one round each', async () => {
  const n = 12
  const { root, ws, goal } = setup(Array.from({ length: n }, (_, i) => ({ key: `k${i}`, check: `echo >> ../../runs; test -f f${i}` })))
  const claims = Array.from({ length: n }, (_, i) => ws.next(goal, `a${i}`)!)
  claims.forEach(c => writeFileSync(join(c.dir, c.gap.key.replace('k', 'f')), ''))
  const results = await Promise.all(claims.map(c => ws.submit(c.attempt.id)))
  assert.ok(results.every(r => r.result === 'accepted'))
  const runs = readFileSync(join(root, '.anest', 'runs'), 'utf8').split('\n').length - 1
  assert.ok(runs <= 2 * n, `${runs} checks`) // one round each would be 78
})
test('two attempts at one gap that arrive together: one wins, the other is told', async () => {
  const { ws, goal } = setup([{ key: 'a', check: 'true', parallel: 2 }])
  const x = ws.next(goal, 'x')!, y = ws.next(goal, 'y')!
  const r = await Promise.allSettled([ws.submit(x.attempt.id), ws.submit(y.attempt.id)])
  assert.deepEqual(r.map(p => p.status === 'fulfilled' ? p.value.result : p.reason.code), ['accepted', 'claim_lost'])
})
test('work that only clashed with a failed result is still accepted', async () => {
  const { ws, goal, show } = setup([{ key: 'first', check: 'sleep 0.3' }, { key: 'bad', check: 'false' }, { key: 'good', check: 'grep -q good shared' }])
  const claims = ['x', 'y', 'z'].map(a => ws.next(goal, a)!), by = (key: string) => claims.find(c => c.gap.key === key)!
  writeFileSync(join(by('bad').dir, 'shared'), 'bad\n'); writeFileSync(join(by('good').dir, 'shared'), 'good\n')
  // While the first is being checked, the other two line up and are then taken together.
  const results = await Promise.all(['first', 'bad', 'good'].map(k => ws.submit(by(k).attempt.id)))
  assert.deepEqual(results.map(r => r.result), ['accepted', 'failed', 'accepted'])
  assert.equal(show('shared'), 'good')
})
test('checks that get in each other\'s way side by side are not blamed on the work', async () => {
  // Both use the same folder, like two tests that share a port.
  const busy = (n: string) => `mkdir lock && sleep 0.2 && rmdir lock && test -f ${n}`
  const { ws, goal } = setup(['a', 'b', 'c'].map(key => ({ key, check: busy(key) })))
  const claims = ['a', 'b', 'c'].map(() => ws.next(goal, 'x')!)
  for (const c of claims) writeFileSync(join(c.dir, c.gap.key), '')
  const r = await Promise.all(claims.map(c => ws.submit(c.attempt.id)))
  assert.deepEqual(r.map(x => x.result), ['accepted', 'accepted', 'accepted'])
})
test('a planned goal is refused when a check already passes or cannot run', async () => {
  const { ws, root } = setup([{ key: 'z', check: 'true' }]), n = ws.map.goals().length
  const plan = (check: string, files: any[] = []) => ws.plan({ title: 'p', files, gaps: [{ key: 'a', title: 'a', check }] })
  await assert.rejects(plan('true'), /already passes/)
  await assert.rejects(plan('no-such-program-here'), /can't run/)
  assert.equal(ws.map.goals().length, n)
  const { id } = await plan('cmp a spec', [{ path: 'spec', content: 'yes' }])
  assert.equal(git(root, 'show', `${ws.resultBranch(id)}:spec`), 'yes')
  assert.equal(git(root, 'worktree', 'list').split('\n').length, 1)
})
test('a goal starts from the branch the owner is looking at, and says when changes are not committed', async () => {
  const { ws, root } = setup([{ key: 'z', check: 'true' }]), side = join(root, '.anest', 'side')
  git(root, 'worktree', 'add', '-q', '-b', 'feature', side)
  writeFileSync(join(side, 'new'), 'x'); git(side, 'add', '-A'); git(side, 'commit', '-qm', 'feature')
  const plan = () => ws.plan({ title: 'p', gaps: [{ key: 'a', title: 'a', check: 'test -f a' }] }, { from: side })
  const one = await plan()
  assert.equal(git(root, 'show', `${ws.resultBranch(one.id)}:new`), 'x'); assert.equal(one.unsaved, false)
  writeFileSync(join(side, 'new'), 'y')
  assert.equal((await plan()).unsaved, true)
})
test('files of an agent that asked the owner reach the one that goes on', () => {
  const { ws, goal } = setup([{ key: 'a', check: 'true' }])
  const one = ws.next(goal, 'x')!
  writeFileSync(join(one.dir, 'half'), '1')
  const q = ws.map.ask(one.attempt.id, 'Red?'); ws.cleanup(one.attempt.id); ws.map.answer(q, 'Yes')
  const two = ws.next(goal, 'y')!
  assert.equal(two.previousBranch, ws.branch(one.attempt.id))
  assert.equal(git(two.dir, 'show', `${two.previousBranch}:half`), '1')
})
test('nothing is left lying around: merged branches go, and folders of crashed agents after a while', async () => {
  const { root, ws, goal } = setup([{ key: 'a', check: 'true', priority: 1 }, { key: 'b', check: 'true' }])
  const done = ws.next(goal, 'x')!, crashed = ws.next(goal, 'y')!
  assert.equal((await ws.submit(done.attempt.id)).result, 'accepted')
  assert.equal(git(root, 'branch', '--list', ws.branch(done.attempt.id)), '')
  writeFileSync(join(crashed.dir, 'half'), '1')
  ws.clearLeftovers(); assert.ok(existsSync(crashed.dir))
  const now = Date.now
  for (const minutes of [16, 32]) { (ws.map as any).now = () => now() + minutes * 60_000; ws.clearLeftovers() }
  assert.ok(!existsSync(crashed.dir)); assert.equal(git(root, 'show', `${ws.branch(crashed.attempt.id)}:half`), '1')
})

test('a page that needs a web server is told apart from one that opens with a double-click', () => {
  for (const html of ['<script type="module" src="app.js"></script>', "<script src='./a.js' type=module></script>", '<script type="module">\nimport { x } from "./x.js"\n</script>', '<SCRIPT TYPE="module">import("../x.js")</SCRIPT>'])
    assert.equal(needsServer(html), true, html)
  for (const html of ['<script src="app.js"></script>', '<script type="module">let x = 1</script>', '<script type="module" src="https://cdn.example/x.js"></script>', '<!-- <script type="module" src="app.js"></script> -->', '<p>type="module"</p>', ''])
    assert.equal(needsServer(html), false, html)
})
