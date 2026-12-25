import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, setup, fleet } from './project.ts'
import { fakeCli } from './fake.ts'
import { ClaudeCodeExecutor, CodexExecutor, UsageLimitError, codexPlan, windowsFinds, parseFleet, runFleet, type Executor } from '../src/runner.ts'

test('a fleet finishes dependent gaps, retrying with the failure in hand', async () => {
  const { ws, goal } = setup([{ key: 'a', check: 'test -f a' }, { key: 'b', check: 'grep -q ok b', needs: ['a'] }])
  const out = await runFleet(ws, goal, fleet(2, { name: 'fake', route: '', async run(prompt, dir) {
    if (prompt.includes('gap: a')) writeFileSync(join(dir, 'a'), '')
    else writeFileSync(join(dir, 'b'), prompt.includes('did not go through') ? 'ok' : 'no')
    return { text: 'did it', tokens: 10 }
  } }), { idleMs: 5 })
  assert.equal(out.done, 2)
  assert.equal(ws.map.goal(goal).tokens_used, 30)
})
test('an agent that is missing or signed out stops at once, and the gap is not blamed', async () => {
  const { ws, goal } = setup([{ key: 'a', check: 'true' }])
  const { command, say } = fakeCli()
  say({ type: 'result', is_error: true, result: 'Invalid API key · Please run /login' })
  for (const [agent, why] of [['/nonexistent/claude', /can't be started/], [command, /not signed in/]] as const) {
    const out = await runFleet(ws, goal, fleet(2, new ClaudeCodeExecutor(agent)), { idleMs: 5 })
    assert.equal(out.done, 0); assert.equal(out.ready, 1); assert.equal(out.errors.length, 1); assert.match(out.errors[0], why)
  }
  assert.equal(ws.map.gaps(goal)[0].tries, 0); assert.deepEqual(ws.map.results(), [])
})
test('on Windows a missing program is recognised without reading the message of the shell', () => {
  const { dir } = fakeCli(); writeFileSync(join(dir, 'agent.CMD'), '')
  const env = { Path: `C:\\nowhere;"${dir}"`, PATHEXT: '.EXE;.CMD' }
  assert.ok(windowsFinds('agent', '/', env)); assert.ok(windowsFinds(join(dir, 'agent'), '/', env)); assert.ok(windowsFinds(join(dir, 'agent.CMD'), '/', env))
  assert.ok(!windowsFinds('other', '/', env)); assert.ok(!windowsFinds(join(dir, 'other'), '/', env))
})
test('an agent that keeps failing frees its gap and stops instead of looping', async () => {
  const { ws, goal } = setup([{ key: 'a', check: 'true' }])
  const out = await runFleet(ws, goal, fleet(1, { name: 'fake', route: '', async run() { throw new Error('broken') } }), { idleMs: 5 })
  assert.equal(out.done, 0); assert.equal(out.ready, 1); assert.equal(out.errors.length, 3)
})
test('Claude Code output is read for result, usage and errors', async () => {
  const { dir, command, say, args } = fakeCli()
  say({ type: 'result', is_error: false, session_id: 's1', result: 'done', usage: { input_tokens: 2, output_tokens: 3 } })
  assert.deepEqual(await new ClaudeCodeExecutor(command).run('hi', dir), { text: 'done', tokens: 5, session: 's1' })
  assert.match(args(), /--strict-mcp-config/, 'the connected services of the owner stay out of reach')
  say({ type: 'result', is_error: true, result: 'not signed in' })
  await assert.rejects(new ClaudeCodeExecutor(command).run('hi', dir), /not signed in/)
})
test('a usage limit from Claude Code carries its reset time and session', async () => {
  const { dir, command, say } = fakeCli()
  say({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 2000 } },
    { type: 'result', is_error: true, session_id: 's1', result: 'You have hit your session limit' })
  await assert.rejects(new ClaudeCodeExecutor(command).run('hi', dir), (e: any) =>
    e instanceof UsageLimitError && e.resetsAt === 2_000_000 && e.session === 's1')
})
test('hitting the usage limit pauses everyone, keeps the files and resumes', async () => {
  const { ws, goal } = setup([{ key: 'a', check: 'grep -q 12 a' }, { key: 'b', check: 'test -f b', needs: ['a'] }])
  const resumed: any[] = []
  const out = await runFleet(ws, goal, fleet(2, { name: 'fake', route: '', async run(prompt, dir, resume) {
    if (prompt.includes('gap: a')) { writeFileSync(join(dir, 'a'), '1'); throw new UsageLimitError('limit', { session: 's1' }) }
    if (resume) { resumed.push(resume); assert.ok(existsSync(join(dir, 'a'))); writeFileSync(join(dir, 'a'), '12') }
    else writeFileSync(join(dir, 'b'), '')
    return { text: '', tokens: 1 }
  } }), { idleMs: 5, limitWaitMs: 100 })
  assert.equal(out.done, 2); assert.deepEqual(resumed, ['s1']); assert.deepEqual(out.errors, [])
  assert.equal(ws.map.attempts(ws.map.gaps(goal)[0].id).length, 1)
})
test('eight agents finish 24 gaps with shared-file conflicts and lose nothing', async () => {
  const n = 24
  const { ws, goal, show } = setup(Array.from({ length: n }, (_, i) => ({ key: `k${i}`, check: `grep -qx k${i} shared` })))
  let now = 0, peak = 0
  const out = await runFleet(ws, goal, fleet(8, { name: 'fake', route: '', async run(prompt, dir) {
    peak = Math.max(peak, ++now)
    await new Promise(r => setTimeout(r, 200))
    const key = /gap: (k\d+)/.exec(prompt)![1]
    if (prompt.includes('The shared result moved')) {
      const lines = readFileSync(join(dir, 'shared'), 'utf8').split('\n').filter(l => l && !/^[<=>]{7}/.test(l))
      writeFileSync(join(dir, 'shared'), [...new Set(lines)].join('\n') + '\n')
    } else writeFileSync(join(dir, 'shared'), `${readFileSync(join(dir, 'shared'), 'utf8')}${key}\n`)
    now--
    return { text: '', tokens: 1 }
  } }), { idleMs: 20 })
  assert.equal(out.done, n); assert.equal(peak, 8); assert.deepEqual(out.errors, [])
  assert.equal(new Set(show('shared').split('\n')).size, n + 1)
})
test('a note can come from a file, and one that a shell cut into pieces is refused', () => {
  const { ws, goal } = setup([{ key: 'a', check: 'true' }]), c = ws.next(goal, 'x')!
  const cli = (...a: string[]) => execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../src/cli.ts', import.meta.url)), ...a], { cwd: c.dir, encoding: 'utf8', stdio: 'pipe' })
  mkdirSync(join(c.dir, '.anest')); writeFileSync(join(c.dir, '.anest', 'note.txt'), 'say "hi"\nand more\n')
  cli('fact', c.attempt.id, '--file', '.anest/note.txt', '--all')
  assert.throws(() => cli('fact', c.attempt.id, 'say ', 'hi', ''), /pieces/)
  // The same for a shared choice, where a flag taken for the value would mislead everybody.
  for (const wrong of [['nav', '--fil', 'x'], ['nav', 'two', 'words'], ['nav'], ['--file', '.anest/note.txt'], ['nav', 'both', '--file', '.anest/note.txt']]) assert.throws(() => cli('decide', c.attempt.id, ...wrong), /Nothing was settled/)
  cli('decide', c.attempt.id, 'nav', '--file', '.anest/note.txt'); cli('decide', c.attempt.id, 'color', 'red'); cli('decide', c.attempt.id, 'color', 'blue', '--instead-of', 'red')
  assert.deepEqual(ws.map.decided(goal).map(d => d.text), ['color: blue (changed, was: red)', 'nav: say "hi"\nand more'])
  // The value it has now may need a file, too, and a refused change says so instead of looking like one.
  writeFileSync(join(c.dir, '.anest', 'was.txt'), 'say "hi"\r\nand more')
  cli('decide', c.attempt.id, 'nav', 'top', '--instead-of-file', '.anest/was.txt')
  assert.throws(() => cli('decide', c.attempt.id, 'nav', 'left', '--instead-of', 'bottom'), /Nothing was changed[^]*top/)
  assert.match(cli('decide', c.attempt.id, 'nav', 'left'), /nothing was changed[^]*top/, 'also when the same agent settled it')
  for (const wrong of [['nav', 'left', '--instead-of'], ['nav', '--file'], ['nav', '--file', 'missing.txt']])
    assert.throws(() => cli('decide', c.attempt.id, ...wrong), (e: any) => /Nothing was done/.test(e.stderr) && e.stderr.length < 200)
  assert.match(ws.map.decided(goal).find(d => d.text.startsWith('nav'))!.text, /^nav: top /)
  // What Windows PowerShell writes: UTF-16, and a local encoding that can't be told from others.
  const note = join(c.dir, '.anest', 'note.txt')
  writeFileSync(note, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('记忆', 'utf16le')])); cli('deadend', c.attempt.id, '--file', note)
  writeFileSync(note, Buffer.from([0xbc, 0xc7, 0xd2, 0xe4])); assert.throws(() => cli('fact', c.attempt.id, '--file', note), /not UTF-8/)
  assert.deepEqual(ws.map.recall(goal, '').filter(m => m.kind !== 'decision').map(m => m.text), ['记忆', 'say "hi"\nand more'])
  assert.equal(git(c.dir, 'status', '--porcelain'), '')
})
test('another vendor continues from the files and notes an interrupted agent left', async () => {
  const { ws, goal, show } = setup([{ key: 'a', check: 'grep -q "one two" a' }])
  let gaveUp = false
  const first: Executor = { name: 'claude', route: '', async run(prompt, dir) {
    if (gaveUp) return new Promise(() => {})
    gaveUp = true
    writeFileSync(join(dir, 'a'), 'one')
    ws.map.handoff(/fact (try_\w+)/.exec(prompt)![1], 'wrote one, two is next')
    throw new Error('crashed')
  } }
  const c1 = await runFleet(ws, goal, [first], { idleMs: 5, maxErrors: 1 })
  assert.equal(c1.done, 0)
  const second: Executor = { name: 'codex', route: '', async run(prompt, dir) {
    assert.match(prompt, /handoff, from agent-1 \(claude\) on "a": wrote one, two is next/)
    const branch = /on branch (\S+)\. See/.exec(prompt)![1]
    writeFileSync(join(dir, 'a'), `${git(dir, 'show', `${branch}:a`)} two`)
    return { text: '', tokens: 1 }
  } }
  assert.equal((await runFleet(ws, goal, [second], { idleMs: 5 })).done, 1)
  assert.equal(show('a'), 'one two')
})
test('one vendor running out leaves its gap to the others, who do not wait', async () => {
  const { ws, goal } = setup(['a', 'b', 'c'].map(key => ({ key, check: 'true' })))
  let limited = 0
  const out: Executor = { name: 'claude', route: '', async run() { if (!limited++) throw new UsageLimitError('limit'); return { text: '', tokens: 0 } } }
  const fine: Executor = { name: 'codex', route: '', async run() { return { text: '', tokens: 0 } } }
  const order: string[] = []
  const r = await runFleet(ws, goal, [out, fine], { idleMs: 5, limitWaitMs: 60_000, log: l => { const m = /(agent-\d) .*accepted/.exec(l); if (m) order.push(m[1]) } })
  assert.equal(r.done, 3); assert.deepEqual(order, ['agent-2', 'agent-2', 'agent-2'])
})
test('of many idle agents only one keeps asking, and all of them stop at the end', async () => {
  const { ws, goal } = setup([{ key: 'a', check: 'true' }, { key: 'b', check: 'true', needs: ['a'] }, { key: 'c', check: 'true', needs: ['a'] }])
  let asked = 0
  const next = ws.next.bind(ws); ws.next = (...a) => { asked++; return next(...a) }
  const t0 = Date.now(), agents = new Set<string>()
  const out = await runFleet(ws, goal, fleet(300, { name: 'fake', route: '', async run(prompt) {
    if (prompt.includes('gap: a')) await new Promise(r => setTimeout(r, 1000))
    else { agents.add(prompt); await new Promise(r => setTimeout(r, 300)) }
    return { text: '', tokens: 0 }
  } }), { idleMs: 50 })
  assert.equal(out.done, 3); assert.equal(agents.size, 2)
  // Everybody asks once at the start. After that it is one question per wait.
  assert.ok(asked < 300 + 80, `asked ${asked} times`); assert.ok(Date.now() - t0 < 8000)
})
test('agents leave the last part of a plan to the owner, who can change how much', async () => {
  const { ws, goal } = setup(['a', 'b', 'c'].map(key => ({ key, check: 'true' })))
  let turns = 0
  const claude: Executor = { name: 'claude', route: '', async run() { turns++; return { text: '', tokens: 0, plan: { used: 91, resetsAt: Date.now() + 9e6 } } } }
  const codex: Executor = { name: 'codex', route: '', async run() { return { text: '', tokens: 0 } } }
  assert.equal((await runFleet(ws, goal, [claude, codex], { idleMs: 5 })).done, 3); assert.equal(turns, 1)
  ws.map.leaveToOwner('claude', 5); assert.equal(ws.map.pausedUntil(goal, 'claude'), 0)
  const more = ws.plan({ goal, gaps: ['d', 'e'].map(key => ({ key, title: key, check: 'true' })) } as any, { anyway: true } as any)
  await more; await runFleet(ws, goal, [claude], { idleMs: 5 }); assert.equal(turns, 3)
  assert.throws(() => ws.map.leaveToOwner('claude', 101), /0 to 100/)
})
test('how full the plan is comes from the event of Claude Code and the session record of Codex', async () => {
  const { dir, command, say } = fakeCli()
  say({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', utilization: 0.92, resetsAt: 2000 } }, { type: 'result', is_error: false, session_id: 's1', result: '' })
  assert.deepEqual((await new ClaudeCodeExecutor(command).run('x', dir)).plan, { used: 92, resetsAt: 2_000_000, each: {} })
  // Newer versions tell each window apart, and only that.
  const later = Math.round(Date.now() / 1000) + 9000, info = { status: 'allowed', rateLimitType: 'five_hour', resetsAt: later, isUsingOverage: false }
  const event = (five: number, week: number, o = {}) => ({ type: 'rate_limit_event', rate_limit_info: { ...info, ...o, unifiedWindows: { five_hour: { utilization: five, resetsAt: later }, seven_day: { utilization: week, resetsAt: later + 1 }, old: { utilization: 1, resetsAt: 5 } } } })
  const heard: number[] = [], end = { type: 'result', is_error: false, session_id: 's1', result: '' }
  say(event(0.1, 0.3), event(0.11, 0.345), end)
  assert.deepEqual((await new ClaudeCodeExecutor(command).run('x', dir, undefined, undefined, p => heard.push(p.used))).plan, { used: 34.5, resetsAt: (later + 1) * 1000, each: { '5h': 11, week: 34.5 } })
  assert.deepEqual(heard, [30, 34.5])
  say(event(0.1, 0.3, { isUsingOverage: true }), end); assert.equal((await new ClaudeCodeExecutor(command).run('x', dir)).plan!.used, 100)
  const day = join(dir, 'sessions', '2026', '12', '24'); mkdirSync(day, { recursive: true })
  const line = (a: number, b: number) => JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', rate_limits: { primary: { used_percent: a, resets_at: 1, window_minutes: 300 }, secondary: { used_percent: b, resets_at: 2, window_minutes: 10080 } } } })
  writeFileSync(join(day, 'rollout-2026-12-24T01-02-03-t1.jsonl'), `${line(1, 2)}\n${line(20, 93)}\n{"type":"other"}\n`)
  assert.deepEqual(codexPlan('t1', dir), { used: 93, resetsAt: 2000, each: { '5h': 20, week: 93 } }); assert.equal(codexPlan('t2', dir), undefined)
})
test('Codex output is read for result, usage and limits', async () => {
  const { dir, command, say } = fakeCli(), started = { type: 'thread.started', thread_id: 't1' }
  say(started, { type: 'item.completed', item: { type: 'agent_message', text: 'done' } },
    { type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 3 } })
  const codex = new CodexExecutor(command)
  assert.deepEqual(await codex.run('x', dir), { text: 'done', tokens: 9, session: 't1' })
  // Going on in the same session, Codex reports the earlier tokens again.
  say(started, { type: 'turn.completed', usage: { input_tokens: 25, cached_input_tokens: 10, output_tokens: 5 } })
  assert.equal((await codex.run('x', dir, 't1')).tokens, 11)
  say(started, { type: 'turn.failed', error: { message: 'You have hit your usage limit' } })
  await assert.rejects(new CodexExecutor(command).run('x', dir), (e: any) => e instanceof UsageLimitError && e.session === 't1')
})
test('a fleet can mix vendors', () => {
  assert.deepEqual(parseFleet('claude:2,codex').map(e => e.name), ['claude', 'claude', 'codex'])
  assert.deepEqual(parseFleet('openrouter/z/m-1:free:2,mine', { mine: ['x'] }).map(e => e.name), ['openrouter/z/m-1:free', 'openrouter/z/m-1:free', 'mine'])
  assert.deepEqual(parseFleet('3').map(e => e.name), ['claude', 'claude', 'claude'])
  for (const bad of ['gpt:1', 'claude:0', 'claude:x', '']) assert.throws(() => parseFleet(bad))
})

test('at the line the owner drew every agent ends at once, also when the use can not be told', async () => {
  const run = async (o: { say?: number; plan?: number; tells?: boolean; planWaitMs?: number; ends?: boolean }) => {
    const { ws, goal } = setup(['a', 'b', 'c'].map(key => ({ key, check: 'true' })))
    let ended = 0
    const e: Executor = { name: 'claude', route: '', tellsPlan: o.tells ?? true, async run(_p, dir, _r, stop, onPlan) {
      writeFileSync(join(dir, 'half'), '1')
      if (o.say !== undefined) setTimeout(() => onPlan!({ used: o.say! }), 30)
      if (!o.ends) await new Promise<void>(ok => stop!.addEventListener('abort', () => { ended++; ok() }))
      return { text: '', tokens: 0, ...(o.plan !== undefined && { plan: { used: o.plan } }) }
    } }
    const r = await runFleet(ws, goal, fleet(2, e), { idleMs: 5, stopAt: 50, planWaitMs: o.planWaitMs ?? 60_000 })
    return { ...r, ended, claims: ws.map.summary(goal).working }
  }
  const at = await run({ say: 50.4 })
  // The second agent never started: the first one has to find room first.
  assert.deepEqual([at.done, at.ended, at.claims, at.errors.length], [0, 1, 0, 1]); assert.match(at.halted!, /50% of the claude plan is used, and you allowed 50%/)
  assert.match((await run({ planWaitMs: 50 })).halted!, /did not say/)
  assert.match((await run({ ends: true })).halted!, /did not say/)
  assert.match((await run({ ends: true, plan: 60 })).halted!, /60%/)
  const below = await run({ ends: true, plan: 49.9 }); assert.equal(below.done, 3); assert.equal(below.halted, undefined)
  await assert.rejects(run({ tells: false }), /Nothing was started/)
})

test('each limit of a plan can have a line of its own, and one agent looks for room before the others start', async () => {
  const log: string[] = []
  const run = async (each: object, stopAt: object) => {
    const { ws, goal } = setup(['a', 'b', 'c'].map(key => ({ key, check: 'true' })))
    let at = 0, together = 0, before = 0, told = false
    const r = await runFleet(ws, goal, fleet(3, { name: 'claude', route: '', tellsPlan: true, async run(_p, _d, _r, _s, onPlan) {
      if (!told) before++
      together = Math.max(together, ++at)
      await new Promise(ok => setTimeout(ok, 100)); told = true; onPlan!({ used: 54, each }); await new Promise(ok => setTimeout(ok, 700)); at--
      return { text: '', tokens: 0, plan: { used: 54, each } }
    } }), { idleMs: 5, stopAt, log: l => log.push(l) })
    return { ...r, together, before }
  }
  const fine = await run({ '5h': 14, week: 54 }, { '5h': 50, week: 65 })
  assert.deepEqual([fine.done, fine.halted, fine.before, fine.together], [3, undefined, 1, 3])
  assert.deepEqual(log.filter(l => /plan used/.test(l)), ['claude plan used so far: 5-hour 14%, weekly 54%', 'claude plan used: 5-hour 14%, weekly 54% at the start, 5-hour 14%, weekly 54% now'])
  const full = await run({ '5h': 50, week: 54 }, { '5h': 50, week: 65 })
  assert.match(full.halted!, /50% of the 5-hour limit of the claude plan is used, and you allowed 50%/); assert.equal(full.together, 1)
  assert.match((await run({ '5h': 14 }, { '5h': 50, week: 65 })).halted!, /did not say.*5-hour 50%, weekly 65%/)
})
