import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, execSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Workspace } from '../src/workspace.ts'
import { GoalMap, LIMITS } from '../src/map.ts'
import { fakeCli } from './fake.ts'
import { trial } from '../src/trial.ts'
import { serve } from '../src/server.ts'
import { ClaudeCodeExecutor, CodexExecutor, OpenCodeExecutor, UsageLimitError, brief, parseFleet, runFleet, type Executor } from '../src/runner.ts'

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
test('an agent that cannot run frees its gap and stops instead of looping', async () => {
  const { ws, goal } = setup([{ key: 'a', check: 'true' }])
  const out = await runFleet(ws, goal, [new ClaudeCodeExecutor('/nonexistent/claude')], { idleMs: 5 })
  assert.equal(out.done, 0); assert.equal(out.ready, 1); assert.equal(out.errors.length, 3)
})
test('Claude Code output is read for result, usage and errors', async () => {
  const { dir, command, say } = fakeCli()
  say({ type: 'result', is_error: false, session_id: 's1', result: 'done', usage: { input_tokens: 2, output_tokens: 3 } })
  assert.deepEqual(await new ClaudeCodeExecutor(command).run('hi', dir), { text: 'done', tokens: 5, session: 's1' })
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
test('a note can come from a file, and one that a shell cut into pieces is refused', () => {
  const { ws, goal } = setup([{ key: 'a', check: 'true' }]), c = ws.next(goal, 'x')!
  const cli = (...a: string[]) => execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../src/cli.ts', import.meta.url)), ...a], { cwd: c.dir, encoding: 'utf8', stdio: 'pipe' })
  mkdirSync(join(c.dir, '.anest')); writeFileSync(join(c.dir, '.anest', 'note.txt'), 'say "hi"\nand more\n')
  cli('fact', c.attempt.id, '--file', '.anest/note.txt', '--all')
  assert.throws(() => cli('fact', c.attempt.id, 'say ', 'hi', ''), /pieces/)
  // What Windows PowerShell writes: UTF-16, and a local encoding that can't be told from others.
  const note = join(c.dir, '.anest', 'note.txt')
  writeFileSync(note, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('记忆', 'utf16le')])); cli('deadend', c.attempt.id, '--file', note)
  writeFileSync(note, Buffer.from([0xbc, 0xc7, 0xd2, 0xe4])); assert.throws(() => cli('fact', c.attempt.id, '--file', note), /not UTF-8/)
  assert.deepEqual(ws.map.recall(goal, '').map(m => m.text), ['记忆', 'say "hi"\nand more'])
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
test('files of an agent that vanished without cleanup are still handed on', () => {
  let t = 1; const { root, goal } = setup([{ key: 'a', check: 'true' }])
  const later = new Workspace(root, new GoalMap(join(root, '.anest/anest.db'), () => Date.now() + t))
  const x = later.next(goal, 'x')!
  writeFileSync(join(x.dir, 'a'), 'left behind')
  t = LIMITS.leaseMs * 2
  assert.equal(git(root, 'show', `${later.next(goal, 'y')!.previousBranch}:a`), 'left behind')
})
test('one vendor running out does not stop the others', async () => {
  const { ws, goal } = setup(['a', 'b', 'c'].map(key => ({ key, check: 'true' })))
  let limited = 0
  const out: Executor = { name: 'claude', route: '', async run() { if (!limited++) throw new UsageLimitError('limit'); return { text: '', tokens: 0 } } }
  const fine: Executor = { name: 'codex', route: '', async run() { return { text: '', tokens: 0 } } }
  const order: string[] = []
  // Git is several times slower on Windows. What counts is that codex finishes while claude still waits.
  const r = await runFleet(ws, goal, [out, fine], { idleMs: 5, limitWaitMs: process.platform === 'win32' ? 15_000 : 3000, log: l => { const m = /(agent-\d) .*accepted/.exec(l); if (m) order.push(m[1]) } })
  assert.equal(r.done, 3); assert.deepEqual(order, ['agent-2', 'agent-2', 'agent-1'])
})
test('Codex output is read for result, usage and limits', async () => {
  const { dir, command, say } = fakeCli(), started = { type: 'thread.started', thread_id: 't1' }
  say(started, { type: 'item.completed', item: { type: 'agent_message', text: 'done' } },
    { type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 3 } })
  assert.deepEqual(await new CodexExecutor(command).run('x', dir), { text: 'done', tokens: 9, session: 't1' })
  say(started, { type: 'turn.failed', error: { message: 'You have hit your usage limit' } })
  await assert.rejects(new CodexExecutor(command).run('x', dir), (e: any) => e instanceof UsageLimitError && e.session === 't1')
})
test('a fleet can mix vendors', () => {
  assert.deepEqual(parseFleet('claude:2,codex').map(e => e.name), ['claude', 'claude', 'codex'])
  assert.deepEqual(parseFleet('openrouter/z/m-1:free:2,mine', { mine: ['x'] }).map(e => e.name), ['openrouter/z/m-1:free', 'openrouter/z/m-1:free', 'mine'])
  assert.deepEqual(parseFleet('3').map(e => e.name), ['claude', 'claude', 'claude'])
  for (const bad of ['gpt:1', 'claude:0', 'claude:x', '']) assert.throws(() => parseFleet(bad))
})
test('model and effort can be chosen, and Codex never falls back to this computer\'s effort', async () => {
  const cli = fakeCli(), p = cli.command
  const args = async (e: Executor) => { await e.run('x', cli.dir).catch(() => {}); return cli.args() }
  assert.match(await args(new CodexExecutor(p)), /--effort medium/)
  assert.match(await args(new CodexExecutor(p, { model: 'm.1', effort: 'low' })), /--effort low --model m\.1/)
  assert.match(await args(new ClaudeCodeExecutor(p, { model: 'opus', effort: 'high' })), /--model opus --effort high/)
  assert.deepEqual(parseFleet('claude@opus+high:2,codex+low,v/m+max').map(e => e.name), ['claude', 'claude', 'codex', 'v/m'])
})
test('a blocked vendor is refused before anything is claimed', async () => {
  const { ws, goal } = setup([{ key: 'a', check: 'true' }])
  ws.map.block('Alibaba')
  await assert.rejects(runFleet(ws, goal, parseFleet('claude,alibaba-cn/some-model')), /blocked/)
  assert.equal(ws.map.attempts(ws.map.gaps(goal)[0].id).length, 0)
})
test('OpenCode output is read for result, usage and limits, always with a named model', async () => {
  const { dir, command, say, args } = fakeCli(), sessionID = 's1'
  say({ type: 'text', sessionID, part: { text: 'done' } }, { type: 'step_finish', sessionID, part: { tokens: { input: 5, output: 2, reasoning: 1 } } })
  assert.deepEqual(await new OpenCodeExecutor('v/m', command).run('x', dir), { text: 'done', tokens: 8, session: 's1' })
  assert.match(args(), /--model v\/m/)
  say({ type: 'error', sessionID, error: { name: 'APIError', data: { message: 'Rate limit exceeded' } } })
  await assert.rejects(new OpenCodeExecutor('v/m', command).run('x', dir), (e: any) => e instanceof UsageLimitError && e.session === 's1')
})
test('the shared trial passes good agents and catches one that keeps knowledge to itself', async () => {
  const agent = (name: string, silent = false): Executor => ({ name, route: '', async run(prompt, dir) {
    const cli = (kind: string, text: string) => execSync(`${/^  (node .* fact \w+)/m.exec(prompt)![1].replace(' fact ', ` ${kind} `)} "${text}"`, { cwd: dir })
    const told = /told the badge code: (\S+)/.exec(prompt)
    if (told) {
      writeFileSync(join(dir, 'badge.json'), '{"name":"Sample Conference"}')
      if (!silent) cli('fact', `the code is ${told[1]}`)
      cli('handoff', 'name done, code and colors next')
    } else writeFileSync(join(dir, 'badge.json'), JSON.stringify({ name: 'Sample Conference', code: /K-\w+/.exec(prompt)?.[0], colors: ['a', 'b', 'c'] }))
    return { text: '', tokens: 1 }
  } })
  assert.equal((await trial(agent('a'), agent('b'))).passed, true)
  const r = await trial(agent('a'), agent('b', true))
  assert.deepEqual(r.steps.map(s => s.ok), [true, false]); assert.match(r.steps[1].why, /b did not write the code/)
})
test('stopping a fleet ends its agents at once, keeps their files and frees the gaps', async () => {
  const { ws, goal } = setup([{ key: 'a', check: 'test -f a' }, { key: 'b', check: 'test -f b' }])
  // Stands for an agent that started a helper of its own and would work for a long time.
  const slow = fakeCli(`import { spawn } from 'node:child_process'
const helper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' })
writeFileSync('half', 'done'); writeFileSync(at('./pid-' + helper.pid), '')
setTimeout(() => {}, 60000)`)
  const stop = new AbortController(), start = Date.now()
  const running = runFleet(ws, goal, fleet(2, new ClaudeCodeExecutor(slow.command)), { stop: stop.signal, name: 'f1' })
  const pids = () => readdirSync(slow.dir).filter(f => f.startsWith('pid-')).map(f => Number(f.slice(4)))
  while (pids().length < 2) await new Promise(r => setTimeout(r, 20))
  stop.abort()
  const out = await running
  assert.ok(Date.now() - start < 20_000); assert.deepEqual(out.errors, []); assert.equal(out.ready, 2)
  const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
  for (let i = 0; i < 100 && pids().some(alive); i++) await new Promise(r => setTimeout(r, 50))
  assert.deepEqual(pids().filter(alive), [])
  const next = ws.next(goal, 'later')!
  assert.equal(git(ws.root, 'show', `${next.previousBranch}:half`), 'done')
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
test('a fleet waits for the owner and goes on by itself after the answer', async () => {
  const { ws, goal } = setup([{ key: 'a', check: 'true' }])
  const log: string[] = []
  const running = runFleet(ws, goal, [{ name: 'x', route: '', async run(prompt) {
    if (!prompt.includes('Blue')) ws.map.ask(/fact (try_\w+)/.exec(prompt)![1], 'Red or blue?')
    return { text: '', tokens: 0 }
  } }], { idleMs: 5, waitForOwner: true, log: l => log.push(l) })
  while (!log.some(l => /Waiting for your answer/.test(l))) await new Promise(r => setTimeout(r, 5))
  ws.map.answer(ws.map.questions(goal)[0].id, 'Blue')
  assert.equal((await running).done, 1)
  assert.equal(log.filter(l => /Waiting/.test(l)).length, 1)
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
test('a goal can go on after it is done, and finished work opens again when its test changes', async () => {
  const { ws, root } = setup([{ key: 'z', check: 'true' }])
  const { id } = await ws.plan({ title: 'p', files: [{ path: 'spec', content: 'one' }], gaps: [{ key: 'a', title: 'a', check: 'cmp a spec' }, { key: 'b', title: 'b', check: 'test -f b' }] })
  const writer: Executor = { name: 'w', route: '', async run(p, dir) {
    if (/gap: a/.test(p)) writeFileSync(join(dir, 'a'), readFileSync(join(dir, 'spec'))); else writeFileSync(join(dir, /gap: (\w)/.exec(p)![1]), '')
    return { text: '', tokens: 1 }
  } }
  assert.equal((await runFleet(ws, id, [writer], { idleMs: 5 })).done, 2)
  ws.map.archive(id)
  const r = await ws.plan({ goal: id, title: '', files: [{ path: 'spec', content: 'two' }], gaps: [{ key: 'c', title: 'c', check: 'test -f c', needs: ['a'] }] })
  assert.deepEqual(r, { id, reopened: 1 })
  assert.ok(ws.map.goals().some(g => g.id === id), 'it is back on the list')
  const s = ws.map.summary(id)
  assert.deepEqual([s.total, s.done, s.ready, s.waiting], [3, 1, 1, 1])
  assert.equal((await runFleet(ws, id, [writer], { idleMs: 5 })).done, 3)
  assert.equal(git(root, 'show', `${ws.resultBranch(id)}:a`), 'two')
  await assert.rejects(ws.plan({ goal: id, title: '', gaps: [] }), /Nothing to add/)
})
test('with many slow checks only the likely ones hold up a result, and the full round still finds what broke', async () => {
  const keys = Array.from({ length: 6 }, (_, i) => `k${i}`)
  // The last gap breaks the first one without touching its files.
  const { ws, goal, show } = setup([...keys.map(key => ({ key, check: `sleep 0.1; test -f ${key} && ! test -f poison${key}` })), { key: 'end', check: 'test -f end', needs: keys }])
  ws.patienceMs = 100
  const e: Executor = { name: 'e', route: '', async run(p, dir) {
    const key = /gap: (\w+)/.exec(p)![1]
    writeFileSync(join(dir, key), '')
    if (key === 'end') writeFileSync(join(dir, 'poisonk0'), '')
    if (/later work broke it/.test(p)) execSync('git rm -q -f poisonk0', { cwd: dir })
    return { text: '', tokens: 1 }
  } }
  const r = await runFleet(ws, goal, fleet(2, e), { idleMs: 5 })
  assert.deepEqual([r.done, r.owed, r.errors.length], [7, 0, 0])
  assert.throws(() => show('poisonk0')); assert.equal(show('end'), '')
  assert.ok(ws.map.events(goal).some(x => x.type === 'gap.reopened'))
})
test('one sentence on the command line becomes a goal and is worked on', () => {
  const { root } = setup([{ key: 'z', check: 'true' }])
  const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url)), script = join(root, '.anest', 'agent.mjs')
  // Plans when asked to plan, and otherwise does the work.
  writeFileSync(script, `import { writeFileSync, mkdirSync } from 'node:fs'; import { execFileSync } from 'node:child_process'
let p = ''; for await (const d of process.stdin) p += d
if (/^Plan this goal/.test(p)) { mkdirSync('.anest', { recursive: true }); writeFileSync('.anest/plan.json', JSON.stringify({ title: /words:\\n(.*)/.exec(p)[1], gaps: [{ key: 'a', title: 'A', check: 'test -f a' }] })); execFileSync(process.execPath, [${JSON.stringify(cli)}, 'goal', '.anest/plan.json']) }
else writeFileSync('a', '')`)
  writeFileSync(join(root, '.anest', 'agents.json'), JSON.stringify({ me: [process.execPath, script] }))
  const run = (...a: string[]) => execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', cli, ...a], { cwd: root, encoding: 'utf8', stdio: 'pipe' })
  assert.throws(() => run('plan', 'A page', 'me', 'nonsense'), /Can't read/)
  assert.match(run('plan', 'A page', 'me', 'me:1'), /A page \(goal_\w+\): 1 gaps[\s\S]*accepted[\s\S]*"done": 1/)
})
test('dependencies that Git does not know are installed for agents and checks, once', async () => {
  const { ws, goal, root, show } = setup(['a', 'b', 'c'].map(key => ({ key, check: `test -f node_modules/dep && test ! -e built${key} && touch built${key} && test -f ${key}` })),
    { setup: 'echo x >> ../installs; mkdir -p node_modules && touch node_modules/dep' })
  writeFileSync(join(root, '.git/info/exclude'), 'built*\n.anest/\n')
  const seen: string[] = []
  const e: Executor = { name: 'e', route: '', async run(p, dir) { seen.push(String(existsSync(join(dir, 'node_modules/dep')) && /dependencies are installed/.test(p))); writeFileSync(join(dir, /gap: (\w)/.exec(p)![1]), ''); return { text: '', tokens: 1 } } }
  const r = await runFleet(ws, goal, [e], { idleMs: 5 })
  assert.throws(() => show('node_modules/dep'), 'installed files are not part of the result')
  assert.equal(r.done, 3); assert.deepEqual(seen, ['true', 'true', 'true'])
  const n = readFileSync(join(root, '.anest/wt/installs'), 'utf8').trim().split('\n').length
  assert.ok(n <= 3 + 2, `installed ${n} times for 3 agents and their checks`)
})
test('after a failed check the same session goes on, and one that is gone starts over', async () => {
  const { ws, goal } = setup([{ key: 'a', check: 'grep -q 3 a' }])
  const asked: string[] = []
  const e: Executor = { name: 'e', route: '', async run(p, dir, resume) {
    asked.push(`${resume ?? 'new'}:${/You claimed this gap/.test(p) ? 'task' : ''}${/did not go through/.test(p) ? 'news' : ''}`)
    if (resume === 's2') throw new Error('No such session')
    writeFileSync(join(dir, 'a'), String(asked.length - (asked.length > 3 ? 1 : 0)))
    return { text: '', tokens: 1, session: `s${asked.length}` }
  } }
  const r = await runFleet(ws, goal, [e], { idleMs: 5 })
  assert.deepEqual(asked, ['new:task', 's1:news', 's2:news', 'new:tasknews']); assert.equal(r.done, 1); assert.deepEqual(r.errors, [])
})
test('an agent that hangs is ended', async () => {
  const cli = fakeCli('setInterval(() => {}, 1000)')
  const code = `import { ClaudeCodeExecutor } from ${JSON.stringify(new URL('../src/runner.ts', import.meta.url).href)}
await new ClaudeCodeExecutor(${JSON.stringify(cli.command)}).run('x', ${JSON.stringify(cli.dir)}).catch(e => console.log(e.message))`
  assert.match(execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 20_000, env: { ...process.env, ANEST_SILENT_MINUTES: '0.01' } }), /No sign of life/)
})
