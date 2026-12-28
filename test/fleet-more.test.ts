import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, execSync } from 'node:child_process'
import { mkdtempSync, realpathSync, existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, setup, fleet } from './project.ts'
import { fakeCli } from './fake.ts'
import { trial } from '../src/trial.ts'
import { PanelDesk } from '../src/panel.ts'
import { sign } from '../src/hub.ts'
import { planGoal, weakChecks } from '../src/plan.ts'
import { ClaudeCodeExecutor, CodexExecutor, OpenCodeExecutor, UsageLimitError, parseFleet, brief, runFleet, type Executor } from '../src/runner.ts'
import { runAll } from '../src/queue.ts'
import { setAlways } from '../src/always.ts'
import { McpSession } from '../src/mcp.ts'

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
test('an agent works in its own folder, also when the shell of the owner says where it is itself', async () => {
  const cli = fakeCli("writeFileSync(at('./where'), JSON.stringify([process.cwd(), process.env.PWD, process.env.GIT_AUTHOR_NAME]))"), dir = mkdtempSync(join(tmpdir(), 'copy-')), before = process.env.PWD
  process.env.PWD = tmpdir()
  try { await new OpenCodeExecutor('v/m', cli.command).run('x', dir).catch(() => {}) } finally { if (before === undefined) delete process.env.PWD; else process.env.PWD = before }
  const [cwd, pwd, author] = JSON.parse(readFileSync(join(cli.dir, 'where'), 'utf8'))
  assert.equal(realpathSync(cwd), realpathSync(dir)); assert.equal(pwd, dir); assert.equal(author, 'Anest')
})
test('a Bash command of an agent that waits for input ends at once, and pipes inside it still work', async () => {
  // Beside Git, as on Windows "bash" may be another one.
  const bash = process.platform === 'win32' ? join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '..', '..', '..', 'bin', 'bash.exe') : 'bash'
  const command = `cat > empty; printf fed | bash -c cat > fed; printf 'cat\\n' > s.sh; printf script | bash s.sh > script; echo \\$OWN > own`
  const cli = fakeCli(`const { spawn } = await import('node:child_process')
const c = spawn(${JSON.stringify(bash)}, ['-c', ${JSON.stringify(command.replaceAll('\\$', '$'))}], { cwd: process.cwd(), stdio: ['pipe', 'inherit', 'inherit'] })
setTimeout(() => c.kill(), 20000).unref()`), dir = mkdtempSync(join(tmpdir(), 'copy-')), own = join(dir, 'own.sh'), before = process.env.BASH_ENV, level = process.env.SHLVL
  writeFileSync(own, 'OWN=kept\n'); process.env.BASH_ENV = own; delete process.env.SHLVL
  const start = Date.now()
  try { await new OpenCodeExecutor('v/m', cli.command).run('x', dir).catch(() => {}) } finally { if (before === undefined) delete process.env.BASH_ENV; else process.env.BASH_ENV = before; if (level !== undefined) process.env.SHLVL = level }
  assert.ok(Date.now() - start < 15_000, 'it waited for input')
  assert.deepEqual(['empty', 'fed', 'script', 'own'].map(f => readFileSync(join(dir, f), 'utf8').trim()), ['', 'fed', 'script', 'kept'])
})
test('OpenCode waiting in silence at a usage limit is ended, and a limit it got past is not', async () => {
  const log = (small: boolean) => `process.stderr.write('timestamp=x level=ERROR message="stream error" small=${small} agent=build error.error="AI_APICallError: Free usage limit reached."\\n')`
  const waits = fakeCli(`${log(false)}; setTimeout(() => {}, 60000)`)
  await assert.rejects(new OpenCodeExecutor('v/m', waits.command, undefined, 50).run('x', waits.dir), (e: any) => e instanceof UsageLimitError && /^The free models of OpenCode are used up/.test(e.message))
  const line = JSON.stringify(JSON.stringify({ type: 'text', sessionID: 's', part: { text: 'fine' } }) + '\n')
  for (const small of [false, true]) {
    const goesOn = fakeCli(`${log(small)}; setTimeout(() => process.stdout.write(${line}), 100); setTimeout(() => {}, 1500)`)
    assert.equal((await new OpenCodeExecutor('v/m', goesOn.command, undefined, 1000).run('x', goesOn.dir)).text, 'fine')
  }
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
  assert.deepEqual(r, { id, reopened: 1, unsaved: false })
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
  const { ws, goal, show } = setup([...keys.map(key => ({ key, check: `test -f ${key} && ! test -f poison${key}` })), { key: 'end', check: 'test -f end', needs: keys }])
  // Fixed times, so that a busy computer doesn't change which checks are put off.
  ws.patienceMs = 100
  ws.map.timings = () => new Map(keys.map(k => [`test -f ${k} && ! test -f poison${k}`, k === 'k0' ? 1e6 : 1]))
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
test('one sentence on the command line becomes a goal and is worked on, and a plan that proves nothing goes back', () => {
  const { root } = setup([{ key: 'z', check: 'true' }])
  const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url)), script = join(root, '.anest', 'agent.mjs')
  // Plans when asked to plan, at first with a check that already passes, and otherwise does the work.
  writeFileSync(script, `import { writeFileSync } from 'node:fs'
let p = ''; for await (const d of process.stdin) p += d
const file = /to (\\.anest\\/plan-\\w+\\.json)/.exec(p)?.[1]
if (file) writeFileSync(file, JSON.stringify({ title: /words:\\n(.*)/.exec(p)[1], gaps: [{ key: 'k' + file.slice(12, 20), title: 'A', check: /The plan was not added/.test(p) ? 'test -f ' + file.slice(12, 20) : 'true' }] }))
else writeFileSync(/test -f (\\w+)/.exec(p)[1], '')`)
  writeFileSync(join(root, '.anest', 'agents.json'), JSON.stringify({ me: [process.execPath, script] }))
  const run = (...a: string[]) => execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', cli, ...a], { cwd: root, encoding: 'utf8', stdio: 'pipe' })
  assert.throws(() => run('plan', 'A page', 'me', 'nonsense'), /Can't read/)
  writeFileSync(join(root, '.anest', 'agents.json'), JSON.stringify({ me: [process.execPath, script], gone: ['no-such-program'] }))
  assert.throws(() => run('plan', 'never', 'gone'), /gone: /)
  assert.ok(new PanelDesk().view({ path: root })!.planning!.problem)
  const out = run('plan', 'A page', 'me', 'me:1')
  assert.match(out, /not good enough yet[\s\S]*A page \(goal_\w+\): 1 gaps[\s\S]*accepted[\s\S]*1 of 1 pieces done. The goal is complete/)
  // The way the panel does it: the words in a file, for a goal that goes on.
  const ask = join(root, '.anest', 'ask-0123abcd.txt'); writeFileSync(ask, 'With "quotes"\nand lines')
  assert.match(run('plan', '--file', ask, 'me', '--goal', /goal_\w+/.exec(out)![0]), /A page \(goal_\w+\): 2 gaps/)
  assert.equal(new PanelDesk().view({ path: root })!.planning, null)
  assert.deepEqual(readdirSync(join(root, '.anest')).filter(f => /^(ask|plan)-/.test(f)), [])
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
test('a fleet that stops because its budget is spent says so', async () => {
  const { ws, goal } = setup(['a', 'b'].map(key => ({ key, check: 'true' })))
  ws.map.setBudget(goal, 10)
  const e: Executor = { name: 'e', route: '', async run() { return { text: '', tokens: 10 } } }
  const r = await runFleet(ws, goal, [e], { idleMs: 5 })
  assert.equal(r.done, 1); assert.match(r.errors[0], /budget of 10 is used up/)
  ws.map.setBudget(goal, 0)
  assert.equal((await runFleet(ws, goal, [e], { idleMs: 5 })).done, 2)
})
test('at a usage limit another vendor goes on with the files, and alone the agent waits', async () => {
  const { ws, goal } = setup([{ key: 'a', check: 'test -f half && test -f rest' }]), log: string[] = []
  let begun = () => {}
  const started = new Promise<void>(ok => { begun = ok })
  const out: Executor = { name: 'claude', route: '', async run(_p, dir) { writeFileSync(join(dir, 'half'), '1'); begun(); throw new UsageLimitError('limit', { session: 's' }) } }
  const other: Executor = { name: 'codex', route: '', async run(prompt, dir) {
    assert.match(prompt, /claude.* worked on this gap before you/)
    execSync(`git checkout ${/on branch (\S+)\./.exec(prompt)![1]} -- half`, { cwd: dir }); writeFileSync(join(dir, 'rest'), '1')
    return { text: '', tokens: 0 }
  } }
  // The first to claim is the one that runs out.
  const next = ws.next.bind(ws); let first = true
  ws.next = (async (g: string, agent: string, role?: string, model?: string) => { if (model === 'codex' && first) { await started; first = false } return next(g, agent, role, model) }) as any
  const r = await runFleet(ws, goal, [out, other], { idleMs: 5, limitWaitMs: 60_000, log: l => log.push(l) })
  assert.equal(r.done, 1); assert.deepEqual(r.errors, []); assert.ok(log.some(l => /leaves a to another model/.test(l)))
})

test('the owner can read what agents decided, left open and changed', async () => {
  const { ws, goal, root } = setup([{ key: 'a', title: 'Prices', check: 'test -f a' }, { key: 'b', title: 'Orders', check: 'test -f b' }])
  await runFleet(ws, goal, [{ name: 'claude', route: '', async run(p, dir) {
    const k = /gap: (\w+)/.exec(p)![1] === 'Prices' ? 'a' : 'b', claim = basename(dir)
    writeFileSync(join(dir, k), '')
    if (k === 'a') { ws.map.decide(claim, 'currency', 'euro'); ws.map.handoff(claim, 'half done'); ws.map.handoff(claim, 'Prices are\nplaceholders') }
    return { text: '', tokens: 1200 }
  } }], { idleMs: 5 })
  assert.deepEqual(ws.map.decided(goal).map(d => [d.text, d.gap]), [['currency: euro', 'Prices']])
  assert.deepEqual(new PanelDesk().view({ path: root })!.goals[0].decided.map(d => d.text), ['currency: euro'])
  const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
  const out = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', cli, 'report', goal], { cwd: root, encoding: 'utf8' })
  assert.match(out, /^# g\n\n2 of 2 pieces done, and every check passes on the result\. 2,400 tokens used/)
  assert.match(out, /## Choices agents made\n\n- currency: euro \(.*for "Prices"\)/)
  assert.match(out, /\*\*Prices\*\* .*: Prices are\n  placeholders/); assert.doesNotMatch(out, /half done|Waiting for you/)
  assert.match(out, /## What changed: 2 files changed/); assert.match(out, new RegExp(`git merge ${ws.resultBranch(goal)}`))
})

test('checks an agent could get past without the work are pointed out, once', async () => {
  const weak = (check: string, o = {}) => weakChecks({ gaps: [{ key: 'k', check }], ...o }, p => p === 'tests/old.test.js').map(w => w.replace(/^"k" /, ''))
  assert.match(weak('test -f index.html && [ -s a.css ]')[0], /^only looks whether/)
  assert.match(weak('node --test ./tests/new.test.js')[0], /^uses tests\/new.test.js, which doesn't exist/)
  assert.match(weak('node --test tests/old.test.js')[0], /^uses tests\/old.test.js, which agents may change/)
  assert.deepEqual(weak('node --test tests/new.test.js', { files: [{ path: './tests/new.test.js', content: '' }] }), [])
  assert.deepEqual(weak('node --test tests/old.test.js', { protect: ['tests'] }), [])
  assert.deepEqual([weak('npm test'), weak('test -f a && node a.js'), weak('grep -q latest index.html'), weakChecks(null, () => true), weakChecks({ gaps: 1 }, () => true)], [[], [], [], [], []])
  // Told once, the planner may insist, also when a goal goes on.
  const { ws, root } = setup([{ key: 'z', check: 'true' }])
  const asked: string[] = []
  const planner = (key: string): Executor => ({ name: 'p', route: '', async run(p, dir) {
    asked.push(p); writeFileSync(join(dir, /\.anest\/plan-\w+\.json/.exec(p)![0]), JSON.stringify({ title: 'T', gaps: [{ key, title: key, check: `test -f ${key}` }] }))
    return { text: 'planned', tokens: 1 }
  } })
  const { id } = await planGoal(ws, planner('one'), 'x', { dir: root })
  assert.equal(asked.length, 2); assert.match(asked[1], /an empty file passes: test -f one/)
  await planGoal(ws, planner('two'), 'y', { dir: root, goal: id })
  assert.equal(asked.length, 4); assert.equal(ws.map.summary(id).total, 2)
})

test('what the owner wants everywhere reaches every agent, planner and project', async () => {
  const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url)), first = setup([{ key: 'a', check: 'test -f a' }]), second = setup([{ key: 'a', check: 'test -f a' }])
  const run = (...a: string[]) => execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', cli, ...a], { cwd: first.root, encoding: 'utf8', stdio: 'pipe' })
  assert.match(run('always'), /^Nothing yet/)
  try {
    run('always', 'Use pnpm'); assert.match(run('always', 'Write in German'), /^Use pnpm\nWrite in German\n\nChange it in /)
    assert.throws(() => run('always', `the key is sk-${'a'.repeat(30)}`), /looks like a password/)
    assert.throws(() => run('always', 'x'.repeat(4000)), /under 4000/)
    assert.equal(new PanelDesk().view({ path: second.root })!.always, 'Use pnpm\nWrite in German')
    const seen: string[] = []
    await runFleet(second.ws, second.goal, [{ name: 'e', route: '', async run(p, dir) { seen.push(p); writeFileSync(join(dir, 'a'), ''); return { text: '', tokens: 0 } } }], { idleMs: 5 })
    await planGoal(second.ws, { name: 'p', route: '', async run(p, dir) { seen.push(p); writeFileSync(join(dir, /\.anest\/plan-\w+\.json/.exec(p)![0]), JSON.stringify({ title: 'T', gaps: [{ key: 'b', title: 'b', check: 'node b.js' }] })); return { text: '', tokens: 0 } } }, 'x', { dir: second.root })
    assert.equal(seen.length, 2); for (const p of seen) assert.match(p, /The owner wants this in every project.*\nUse pnpm\nWrite in German\n/)
    const hello: any = await new McpSession(second.root).handle({ id: 1, method: 'initialize', params: {} }); assert.match(hello.result.instructions, /Use pnpm/)
  } finally { setAlways('') }
  assert.doesNotMatch(brief(second.ws.next(second.goal, 'x') ?? first.ws.next(first.goal, 'x')!), /in every project/)
})

test('one fleet does every goal, does not wait at a question while others can go on, and comes back after the answer', async () => {
  const { ws, goal: first } = setup([{ key: 'ask', title: 'ask', check: 'test -f ask' }])
  const add = (title: string, ...keys: string[]) => { const g = ws.map.addGoal({ title, gaps: keys.map(k => ({ key: k, title: k, check: `test -f ${k}` })) }); ws.startGoal(g); return g }
  const second = add('Second', 'a', 'b'), never = add('Broken', 'never')
  const order: string[] = [], log: string[] = []
  let third = ''
  const e: Executor = { name: 'e', route: '', async run(p, dir) {
    const key = /gap: (\w+)/.exec(p)![1]
    order.push(key)
    if (key === 'never') throw new Error('no luck')
    if (key === 'ask' && !/Blue/.test(p)) { ws.map.ask(basename(dir), 'Which color?'); return { text: '', tokens: 0 } }
    writeFileSync(join(dir, key), '')
    if (key === 'b') third = add('Added later', 'c')
    return { text: '', tokens: 0 }
  } }
  const running = runAll(ws.map, g => runFleet(ws, g, [e], { idleMs: 5, maxErrors: 1 }), { pollMs: 10, log: l => log.push(l) })
  while (!log.some(l => /Waiting for your answer/.test(l))) await new Promise(r => setTimeout(r, 10))
  assert.deepEqual(order, ['ask', 'a', 'b', 'never', 'c'])
  ws.map.answer(ws.map.questions(first)[0].id, 'Blue')
  const r = await running
  assert.equal(order.at(-1), 'ask'); assert.equal(order.length, 6)
  assert.equal(r.done, 3); assert.deepEqual(r.open.map(g => g.title), ['Broken']); assert.match(r.errors.join(), /Broken: .*no luck/)
  for (const g of [first, second, third]) assert.equal(ws.map.summary(g).owed, 0)
  assert.equal(ws.map.summary(never).done, 0)
  const stop = new AbortController(); stop.abort()
  assert.equal((await runAll(ws.map, () => { throw new Error('must not start') }, { stop: stop.signal })).done, 3)
})
test('planning keeps to the line of the owner, too', async () => {
  const { ws, root } = setup([{ key: 'z', check: 'true' }])
  const planner = (o: { early?: number; end?: number }): Executor => ({ name: 'claude', route: '', tellsPlan: true, async run(p, dir, _r, stop, onPlan) {
    if (o.early) { onPlan!({ used: o.early, each: { '5h': o.early, week: 1 } }); if (stop!.aborted) throw new Error('killed') }
    writeFileSync(join(dir, /\.anest\/plan-\w+\.json/.exec(p)![0]), JSON.stringify({ title: 'T', gaps: [{ key: 'b', title: 'b', check: 'grep -q x b' }] }))
    return { text: '', tokens: 0, ...(o.end && { plan: { used: o.end, each: { '5h': o.end, week: 1 } } }) }
  } })
  const uses: number[] = [], run = (o: Parameters<typeof planner>[0]) => planGoal(ws, planner(o), 'x', { dir: root, stopAt: { '5h': 50 }, onUse: (_v, u) => uses.push(u.used) })
  const before = ws.map.goals().length
  await assert.rejects(run({ early: 51 }), /51% of the 5-hour limit.*No goal was added/)
  assert.equal(ws.map.goals().length, before)
  // A plan that is already there costs nothing more, but no agents may start on it.
  assert.match((await run({ early: 20, end: 52 })).halted!, /52%/); assert.equal(ws.map.goals().length, before + 1)
  assert.equal((await run({ early: 20, end: 21 })).halted, undefined); assert.deepEqual(uses, [51, 20, 52, 20, 21])
  await assert.rejects(planGoal(ws, { ...planner({}), tellsPlan: false }, 'x', { dir: root, stopAt: 50 }), /Nothing was started/)
  // An error of the agent is not hidden behind the line.
  await assert.rejects(planGoal(ws, { ...planner({}), async run() { throw new Error('not signed in') } }, 'x', { dir: root, stopAt: 50 }), /not signed in/)
  ws.map.planUsed('claude', { used: 54, each: { '5h': 14, week: 54 } }); ws.map.planUsed('claude', { used: 55, each: { '5h': 15, week: 55 } })
  assert.deepEqual(ws.map.planUse().map(({ at, ...u }) => u), [{ vendor: 'claude', all: 55, '5h': 15, week: 55 }])
})
