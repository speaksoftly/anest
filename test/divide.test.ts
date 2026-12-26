import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { PanelDesk } from '../src/panel.ts'
import { git, setup, fleet, twoComputers } from './project.ts'
import { fakeCli } from './fake.ts'
import { ClaudeCodeExecutor, brief, runFleet, type Executor } from '../src/runner.ts'

type Call = { prompt: string; resume?: string; fork?: boolean }
const PARTS = ['x', 'y'].map(key => ({ key, title: key, spec: `write ${key}`, check: `test -f ${key} && test -f base` }))
const divide = (dir: string, parts: unknown = PARTS) => { mkdirSync(join(dir, '.anest'), { recursive: true }); writeFileSync(join(dir, '.anest/divide.json'), typeof parts === 'string' ? parts : JSON.stringify(parts)) }
/** Lays the base and divides when it gets the whole, and writes one file when it gets a part. */
function divider(calls: Call[], o: Partial<Executor> & { first?: (dir: string, n: number) => void } = {}): Executor {
  let whole = 0
  return { name: 'fake', route: '', forks: true, async run(prompt, dir, resume, _stop, _plan, fork) {
    calls.push({ prompt, resume, fork })
    const part = /claimed this gap: (x|y)/.exec(prompt)?.[1]
    if (part) writeFileSync(join(dir, part), '')
    else { writeFileSync(join(dir, 'base'), 'laid'); o.first ? o.first(dir, ++whole) : divide(dir) }
    return { text: 'ok', tokens: 1, session: part ? `s-${part}` : 'root' }
  }, ...o }
}
const WHOLE = [{ key: 'all', check: 'test -f x && test -f y && test -f base' }]

test('an agent divides, and copies that remember everything go on from its files', async () => {
  const { ws, goal, show } = setup(WHOLE), calls: Call[] = []
  const out = await runFleet(ws, goal, fleet(3, divider(calls)), { idleMs: 5 })
  assert.deepEqual(out.errors, [])
  assert.equal(out.done, 3)
  assert.equal(show('base'), 'laid')
  assert.equal(git(ws.root, 'branch', '--list', 'anest/try/*'), '')
  // The whole passed its check without an agent.
  assert.equal(calls.length, 3)
  for (const c of calls.slice(1)) assert.deepEqual([c.resume, c.fork], ['root', true])
})

test('an agent that cannot copy itself gets the part and the files, but no session', async () => {
  const { ws, goal } = setup(WHOLE), calls: Call[] = []
  const out = await runFleet(ws, goal, fleet(2, divider(calls, { forks: false })), { idleMs: 5 })
  assert.equal(out.done, 3)
  for (const c of calls.slice(1)) assert.equal(c.resume, undefined)
})

test('a session from another computer is not copied', async () => {
  const { ws, goal } = setup(WHOLE), calls: Call[] = []
  const c = ws.next(goal, 'elsewhere')!
  writeFileSync(join(c.dir, 'base'), 'laid')
  await ws.divide(c.attempt.id, PARTS, { session: 'far', vendor: 'fake', computer: 'some other computer' })
  assert.equal((await runFleet(ws, goal, fleet(1, divider(calls)), { idleMs: 5 })).done, 3)
  assert.equal(calls.length, 2)
  for (const c of calls) assert.equal(c.resume, undefined)
})

test('a session that cannot be copied is replaced by a new agent', async () => {
  const { ws, goal } = setup(WHOLE), calls: Call[] = [], agent = divider(calls), run = agent.run
  agent.run = async (...a) => { if (a[2]) throw new Error('No conversation found'); return run.apply(agent, a) }
  const out = await runFleet(ws, goal, fleet(2, agent), { idleMs: 5 })
  assert.equal(out.done, 3); assert.deepEqual(out.errors, [])
})

test('a division that cannot be read goes back to the agent', async () => {
  const { ws, goal } = setup(WHOLE), calls: Call[] = []
  const bad = ['not json', [{ key: 'x', title: 'x' }]]
  const out = await runFleet(ws, goal, fleet(2, divider(calls, { first: (dir, n) => divide(dir, bad[n - 1] ?? PARTS) })), { idleMs: 5 })
  assert.equal(out.done, 3)
  assert.match(calls[1].prompt, /not divided/i); assert.match(calls[2].prompt, /no check/)
  assert.equal(calls[2].resume, 'root')
})

test('when the parts do not make the whole, a copy of the first agent mends it', async () => {
  const { ws, goal } = setup([{ key: 'all', check: 'test -f x && test -f y && test -f joint' }]), calls: Call[] = []
  const out = await runFleet(ws, goal, fleet(2, divider(calls, { first: (dir, n) => { if (n === 1) divide(dir); else writeFileSync(join(dir, 'joint'), '') } })), { idleMs: 5 })
  assert.equal(out.done, 3)
  assert.equal(calls.length, 4)
  assert.deepEqual([calls[3].resume, calls[3].fork], ['root', true])
  assert.match(calls[3].prompt, /parts are put together/i)
})

test('a copy can divide again', async () => {
  const { ws, goal } = setup(WHOLE), agent = divider([]), run = agent.run, seen: Call[] = []
  let again = true
  agent.run = async (prompt, dir, resume, stop, plan, fork) => {
    seen.push({ prompt, resume, fork })
    if (prompt.includes('claimed this gap: x') && again) {
      again = false; writeFileSync(join(dir, 'x'), '')
      divide(dir, [{ key: 'x1', title: 'x1', check: 'test -f x1 && test -f x && test -f base' }])
      return { text: '', tokens: 1, session: 'second' }
    }
    if (prompt.includes('claimed this gap: x1')) { writeFileSync(join(dir, 'x1'), ''); return { text: '', tokens: 1, session: 'third' } }
    return run.call(agent, prompt, dir, resume, stop, plan, fork)
  }
  assert.equal((await runFleet(ws, goal, fleet(2, agent), { idleMs: 5 })).done, 4)
  assert.equal(seen.find(c => c.prompt.includes('claimed this gap: x1'))!.resume, 'second')
})

test('only a part is told that it is one', async () => {
  const { ws, goal } = setup(WHOLE), c = ws.next(goal, 'a')!
  await ws.divide(c.attempt.id, PARTS)
  for (let i = 0; i < 2; i++) {
    const p = ws.next(goal, 'a')!
    assert.match(brief(p), /one part of a larger one/)
    writeFileSync(join(p.dir, p.gap.key), ''); writeFileSync(join(p.dir, 'base'), '')
    assert.equal((await ws.submit(p.attempt.id)).result, 'accepted')
  }
  const whole = ws.next(goal, 'a')!
  assert.equal(whole.joined, true)
  await ws.giveUp(whole.attempt.id)
  assert.doesNotMatch(brief(ws.next(goal, 'b')!), /one part of a larger one/)
})

test('a joined computer cannot name a commit or session for others', async () => {
  const { ws, goal, far, server } = await twoComputers('http', WHOLE)
  const c = (await far.next(goal, 'there'))!
  await (far.map.split as any)(c.attempt.id, PARTS, { laid: '--upload-pack=x', session: 's', vendor: 'claude', computer: 'c' })
  assert.equal(ws.next(goal, 'here')!.origin, null)
  await server.close()
})

test('one agent alone is not told to divide', async () => {
  const told = async (n: number) => {
    const { ws, goal } = setup([{ key: 'a', check: 'test -f a' }]); let text = ''
    await runFleet(ws, goal, fleet(n, { name: 'fake', route: '', async run(prompt, dir) { text = prompt; writeFileSync(join(dir, 'a'), ''); return { text: '', tokens: 1 } } }), { idleMs: 5 })
    return text.includes('divide.json')
  }
  assert.equal(await told(1), false); assert.equal(await told(2), true)
})

test('a joined computer gets the files a part builds on', async () => {
  const { ws, goal, far, server } = await twoComputers('http', WHOLE)
  const c = ws.next(goal, 'here')!
  writeFileSync(join(c.dir, 'base'), 'laid')
  await ws.divide(c.attempt.id, PARTS)
  const part = (await far.next(goal, 'there'))!
  assert.equal(readFileSync(join(part.dir, 'base'), 'utf8'), 'laid')
  writeFileSync(join(part.dir, part.gap.key), '')
  assert.equal((await far.submit(part.attempt.id)).result, 'accepted')
  await server.close()
})

test('Claude Code continues a copy of the session', async () => {
  const cli = fakeCli(), { root } = setup(WHOLE)
  cli.say({ type: 'result', result: 'ok', session_id: 'new', usage: {} })
  const e = new ClaudeCodeExecutor(cli.command)
  assert.equal(e.forks, true)
  await e.run('go', root, 'old', undefined, undefined, true)
  assert.match(cli.args(), /--resume old --fork-session/)
  await e.run('go', root, 'old')
  assert.doesNotMatch(cli.args(), /fork/)
  assert.ok(existsSync(root))
})

test('an agent works from the owner\'s words and names the check itself', async () => {
  const { ws } = setup(WHOLE), asked: string[] = []
  const goal = await ws.start('Write a file z\nwith nothing in it')
  assert.equal(ws.map.goal(goal).title, 'Write a file z')
  let turn = 0
  const out = await runFleet(ws, goal, fleet(1, { name: 'fake', route: '', async run(prompt, dir) {
    asked.push(prompt); writeFileSync(join(dir, 'z'), '')
    if (++turn === 2) ws.map.setCheck(ws.map.attempts(ws.map.gaps(goal)[0].id)[0].id, 'test -f z')
    return { text: '', tokens: 1, session: 's' }
  } }), { idleMs: 5 })
  assert.equal(out.done, 1)
  assert.match(asked[0], /with nothing in it/); assert.match(asked[0], /cli\.ts" check try_/)
  // Without a check nothing is accepted, and the agent hears why.
  assert.match(asked[1], /check/)
  assert.deepEqual(ws.map.acceptedChecks(goal), ['test -f z'])
})

test('nothing is divided before the whole has a check, and parts may correct theirs', async () => {
  const { ws } = setup(WHOLE), goal = await ws.start('x and y'), c = ws.next(goal, 'a')!
  await assert.rejects(ws.divide(c.attempt.id, PARTS), /check/)
  ws.map.setCheck(c.attempt.id, 'test -f x')
  await ws.divide(c.attempt.id, [{ key: 'x', title: 'x', check: 'false' }])
  const p = ws.next(goal, 'a')!
  assert.match(brief(p), /check itself is wrong/)
  ws.map.setCheck(p.attempt.id, 'test -f x')
  writeFileSync(join(p.dir, 'x'), '')
  assert.equal((await ws.submit(p.attempt.id)).result, 'accepted')
})

test('a check that the owner or a planner set stays', () => {
  const { ws, goal } = setup(WHOLE), c = ws.next(goal, 'a')!
  assert.doesNotMatch(brief(c), /check itself is wrong/)
  assert.throws(() => ws.map.setCheck(c.attempt.id, 'true'), /can't be changed/)
})

test('a long wish gets a title that ends at a word', async () => {
  const { ws } = setup(WHOLE), title = async (t: string) => ws.map.goal(await ws.start(t)).title
  assert.equal(await title('Make a page. ' + 'It has many words. '.repeat(9)), 'Make a page.')
  assert.equal(await title('word '.repeat(40)), 'word '.repeat(15) + 'word…')
  assert.equal(await title('做'.repeat(100)), '做'.repeat(79) + '…')
})

test('more words continue a goal', async () => {
  const { ws, goal } = setup([{ key: 'whole', check: 'test -f tests/t' }])
  const c = ws.next(goal, 'a')!; await ws.submit(c.attempt.id)
  assert.equal(await ws.start('and now z', { goal }), goal)
  assert.equal(ws.next(goal, 'a')!.gap.spec, 'and now z')
})

test('from the command line one agent starts from the words, divides, and the owner sees which checks agents chose', () => {
  const { root } = setup([{ key: 'z', check: 'true' }]), cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url)), script = join(root, '.anest', 'agent.mjs')
  writeFileSync(script, `import { execSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
let p = ''; for await (const d of process.stdin) p += d
const part = /claimed this gap: part (\\w+)/.exec(p)?.[1]
if (part) writeFileSync(part, '')
else {
  execSync(/\\n  (node .* check try_\\w+)/.exec(p)[1] + ' "test -f x && test -f y"')
  mkdirSync('.anest', { recursive: true })
  writeFileSync('.anest/divide.json', JSON.stringify(['x', 'y'].map(key => ({ key, title: 'part ' + key, check: 'test -f ' + key }))))
}`)
  writeFileSync(join(root, '.anest', 'agents.json'), JSON.stringify({ me: [process.execPath, script] }))
  const run = (...a: string[]) => execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', cli, ...a], { cwd: root, encoding: 'utf8', stdio: 'pipe' })
  assert.throws(() => run('start', 'A page', 'nonsense'), /Can't read/)
  const ask = join(root, '.anest', 'ask-0123abcd.txt'); writeFileSync(ask, 'A "page"')
  const out = run('start', '--file', ask, 'me:2')
  assert.match(out, /divided whole into x, y[\s\S]*3 of 3 pieces done. The goal is complete/)
  assert.ok(!existsSync(ask))
  assert.match(run('report', /report (goal_\w+)/.exec(out)![1]), /Checks agents chose themselves[\s\S]*test -f x && test -f y/)
})

test('the panel starts at once, unless the owner chose somebody to plan', () => {
  const { root } = setup(WHOLE), desk = new PanelDesk(), o = { root, text: 'a page', agents: 'claude:3', go: true, limits: { fiveHour: '50', week: '', minutes: '' } }
  assert.match(desk.plan(o as any).command, / start --file "[^"]+" "claude:3" --stop-at "5h=50"$/)
  assert.match(desk.plan({ ...o, planner: 'codex' } as any).command, / plan --file "[^"]+" "codex" "claude:3" /)
  assert.match(desk.plan({ ...o, go: false } as any).command, / plan --file "[^"]+" "claude"/)
})
