// Different ways to organise the same work, each from nothing but the goal in words: nobody hands out a split.
// The score comes from hidden cases that real programs answered (see shapes/). The rules are in shapes/README.md.
// usage: node bench/shapes.ts <claude model | simulate> <results.jsonl> [runs] [ways] [tasks] [minutes] [agents]
//        Finished runs are read back from the results file, so it can be stopped and started again.
import { execFileSync, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Executor, Turn } from '../src/runner.ts'

const WAYS = ['single', 'eyes', 'helpers', 'map', 'divide', 'briefed', 'board', 'relay'] as const
type Way = typeof WAYS[number]
const ALONE_WAYS: Way[] = ['single', 'eyes', 'relay']
const [model, file = 'shapes.jsonl', runs = '1', waysArg = 'single,helpers,map,divide', tasksArg = 'python,power,unix,legacy', minutes = '90', agents = '5'] = process.argv.slice(2)
const ways = waysArg.split(',') as Way[], tasks = tasksArg.split(',')
if (!model || ways.some(w => !WAYS.includes(w))) { console.error(`usage: node bench/shapes.ts <claude model | simulate> <results.jsonl> [runs] [${WAYS.join(',')}] [python,power,unix,legacy,sql,route,big] [minutes] [agents]`); process.exit(2) }
const HERE = fileURLToPath(new URL('./shapes/', import.meta.url)), WORKERS = Number(agents)
process.noDeprecation = true
// Without this Claude Code stops helpers that still work ten minutes after their lead has stopped talking.
process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS = '0'
// Agents get a copy of Anest without this folder, so the hidden cases are not next to it.
const app = mkdtempSync(join(tmpdir(), 'anest-app-'))
cpSync(fileURLToPath(new URL('../src/', import.meta.url)), join(app, 'src'), { recursive: true })
cpSync(fileURLToPath(new URL('../package.json', import.meta.url)), join(app, 'package.json'))
cpSync(join(HERE, 'board.mjs'), join(app, 'board.mjs'))
process.env.ANEST_HOME = join(app, 'home')
process.on('exit', () => { try { rmSync(app, { recursive: true, force: true }) } catch {} })
const load = (f: string) => import(pathToFileURL(join(app, 'src', f)).href)
const { Workspace } = await load('workspace.ts') as typeof import('../src/workspace.ts')
const { ClaudeCodeExecutor, UsageLimitError, runFleet } = await load('runner.ts') as typeof import('../src/runner.ts')
const { Board } = await import(pathToFileURL(join(app, 'board.mjs')).href)
const { planGoal } = await load('plan.ts') as typeof import('../src/plan.ts')

interface Result {
  model: string; task: string; way: Way; agents: number; run: number; score: Record<string, unknown>; seconds: number; cost: number; tokens: number
  sessions: number; steps: { name: string; from: number; to: number; cost: number; tokens: number }[]; timedOut: boolean; notes: string[]
  /** What the result was worth on the way, after each step. */
  curve: { after: string; seconds: number; cost: number; score: Record<string, unknown> }[]; void?: string
}

/** What Windows and Node say when no memory is left. It says nothing about the way of working. */
const FULL = /os error 1455|paging file|ENOMEM|out of memory|spawn(Sync)? \S+ UNKNOWN/i
const ALONE = 'Nobody can answer questions. Work until the goal is really met, then stop.'
const single = (goal: string) => `${goal}\n\nYou are in an empty project under Git, with what the goal names. ${ALONE}`
const helpers = (goal: string) => `${goal}\n\nYou are in an empty project under Git, with what the goal names. You lead a team: use the Agent tool to give work to up to ${WORKERS} helpers at the same time. Split the work, hand it out, bring the results together and have mistakes corrected. ${ALONE}`
const seed = (goal: string) => `${goal}

You are in an empty project under Git, with what the goal names. Nobody can answer questions.

You can divide. When you do, up to ${WORKERS} copies of you go on at the same time, each in its own copy of the project. Every copy remembers all you have read, decided and written until then, so nothing has to be explained to it. After that copies don't hear from each other until their work is put together.

Begin alone, and stay alone as long as you are still finding out how things are, as long as decisions hang together, or when what is left is one thing to make better. Copies would then find out the same twice, or decide differently.

Divide for one reason only: there is a lot left to write, and you could already say of each part exactly how it has to be. Then lay what all parts rest on first and make it real: the structure, the shared code and names, one path that works from end to end, a way to test (files that "node --test" finds). As soon as that stands, stop and divide. Make as few parts as keep everybody busy for about the same time, each in files of its own, and don't do a part yourself first that a copy could do. If the whole is only some minutes of work, finish alone.

When you stop, end your answer with one JSON object, in one of these forms:
{"divide": [{"key": "short-name", "work": "what this copy does and which files are its own"}, ...]}
{"done": true}`
const copy = (p: Part, all: Part[]) => `You divided. You are now the copy "${p.key}", in your own copy of the project: the current directory. Only change files here; the old path is no longer yours.

Your part: ${p.work}

The others are doing: ${all.filter(x => x !== p).map(x => `${x.key} (${x.work})`).join('; ')}. Leave that to them. Shared code may be changed only where your part can't do without it, and then as little as possible.

Do your part completely and with care for special cases, with tests in files of their own. When you stop, "node --test" runs on everything put together. End with two sentences about what the others should know. No JSON this time.`
/** The same part for somebody who was not there: what the copies are compared with, to see whether remembering matters. */
const briefed = (goal: string, p: Part, all: Part[]) => `${goal}

Somebody has laid the ground for this in the current directory and split the rest. Read what is there first.

Your part: ${p.work}

Others are doing at the same time: ${all.filter(x => x !== p).map(x => `${x.key} (${x.work})`).join('; ')}. Leave that to them. Shared code may be changed only where your part can't do without it, and then as little as possible.

Do your part completely and with care for special cases, with tests in files of their own. When you stop, "node --test" runs on everything put together.`
const eyes = (goal: string) => `The current directory has a project that is said to be finished. This was its goal:

${goal}

You have never seen it, and that is why you are asked: whoever wrote it no longer sees what is missing. Don't trust the code or its tests. Work out from the goal, and from what you know of the original where it names one, what should happen in many different cases, above all the unusual ones, write them down, then try them. If the first forty unusual ones are all right, stop there. Otherwise correct every difference in the code and add a test for it. Go on until many new cases in a row are right. Don't tidy up or rewrite what works. Nobody can answer questions. At the end say how many differences you found.`

/** Everybody gets the same words. What an agent does follows from the board, not from a role. */
const member = (goal: string, me: string, tool: string) => `${goal}

You are ${me}, one of up to ${WORKERS} equal agents who work on this at the same time. Nobody leads and nobody hands out work. The current directory is your own clone of the project; what is on main is what everybody has. Nobody can answer questions.

You share a board. These commands are all there is to it, so you never need to read how it is made:
  ${tool} look
  ${tool} plan FILE              only for the first
  ${tool} add "TITLE"
  ${tool} take NUMBER            or take "NEW TITLE". It shows tasks that may be the same; add --new only if yours is really something else
  ${tool} share "WHAT CHANGED"   commits, merges the newest main, runs the tests it touches, and puts it on main
  ${tool} share NUMBER "NOTE"    the same, and marks your task done. Do this as soon as it is finished, or somebody else does it again
  ${tool} drop NUMBER "NOTE"
  ${tool} know "TEXT"            something others would otherwise have to find out again
  ${tool} search "WORDS"

Begin with look. If there is nothing yet, you are the first: make the structure real, with the shared code and names, share it. Everything the goal asks for by name must already be there and work from end to end for one simple case, also the way through several parts, so that every part counts as soon as it is shared and none is forgotten between two others. A part must be found by its file alone, for example by reading a folder, so that there is no list of parts that everybody has to change. Then put the whole goal on the board, so that nothing in it is missing: ${WORKERS * 2} to ${WORKERS * 3} tasks of about the same size, each in files of its own, those that others wait for first. Write their titles in .anest/plan.txt, one in each line, and give that file to plan. The others start then, so do this without delay.
Otherwise take the open task that brings the goal furthest. If none is open, find out what is missing or wrong compared with the goal, above all special cases nobody has tried, and take that as a new task. Say in the title exactly which part it is about, so nobody does it twice. Never work on something you have not taken: say so on the board before you begin, not when it is done.
A task you share nothing on for ten minutes is given to somebody else. Write a whole part in one go instead of many small steps, with tests in a file of its own, and share it as soon as it works. Do only what your task says: what belongs to another task is written by whoever has that one. Keep files apart: a part of its own gets a file of its own. Before you change shared code, look who else is changing it.
After about four tasks, or when your memory of the beginning gets thin, stop: a new agent takes your place, and knows only what is on main and on the board. End your last answer with one JSON object:
{"stop": "tired"} when there is more to do, or {"stop": "nothing left"} when you looked for what is missing with many new cases and found nothing worth a task.`

/** What the board is compared with: one agent at a time, and a new one goes on until the time is over or nothing is left. */
const next = (goal: string) => `${goal}

You are in a project under Git, with what the goal names. Others may have worked on it before you; then go on from what is there. Compare it with the goal, find out what is missing or wrong, above all special cases nobody has tried, and do that. ${ALONE}
End your last answer with one JSON object: {"stop": "tired"} when there is more to do, or {"stop": "nothing left"} when you looked for what is missing with many new cases and found nothing worth doing.`

interface Part { key: string; work: string }
interface Next { divide?: Part[]; done?: boolean }
function readNext(text: string): Next {
  for (let i = text.lastIndexOf('}') + 1, from = text.indexOf('{'); from >= 0 && from < i; from = text.indexOf('{', from + 1))
    try { const x = JSON.parse(text.slice(from, i)); if (x.divide || x.done) return x } catch {}
  return {}
}

/** Stands in for a model, to try the experiment: writes the solution in shapes/<task>/sim, or nothing when there is none. */
function simulated(task: string): Executor {
  return { name: 'simulate', route: '', async run(prompt, dir) {
    await new Promise(r => setTimeout(r, 200))
    const plan = /Write the plan as JSON \(UTF-8\) to (\S+),/.exec(prompt)?.[1]
    if (plan) { writeFileSync(join(dir, plan), JSON.stringify({ title: task, gaps: ['one', 'two'].map(key => ({ key, title: key, spec: key, check: `test -s ${key}.txt && node -e 1` })) })); return { text: 'planned', tokens: 1, cost: 0.01, session: 's' } }
    if (prompt.includes('Others may have worked')) { writeFileSync(join(dir, `${Date.now()}.txt`), 'x'); return { text: Math.random() < 0.3 ? '{"stop": "nothing left"}' : '{"stop": "tired"}', tokens: 1, cost: 0.01, session: 's' } }
    if (prompt.includes('You share a board')) {
      const [, tool] = /^  (.+) look$/m.exec(prompt)!, me = /You are (\S+),/.exec(prompt)![1], cli = JSON.parse(`[${/"([^"]+)"/.exec(tool)![0]}]`)[0]
      const b = (...a: string[]) => spawnSync(process.execPath, ['--no-warnings', cli, ...a], { cwd: dir, encoding: 'utf8' }).stdout
      // The first lays the ground, then everybody writes files of their own and one line in a file they share.
      if (/Open: none[\s\S]*Done: 0/.test(b('look'))) { writeFileSync(join(dir, 'shared.txt'), 'start\n'); b('share', 'ground'); writeFileSync(join(dir, '.anest', 'plan.txt'), Array.from({ length: WORKERS * 3 }, (_, i) => `part ${i + 1}`).join('\n')); b('plan', '.anest/plan.txt') }
      for (let i = 0; i < 3; i++) {
        const id = /^  (\d+) part/m.exec(b('look').split('In work:')[0])?.[1]
        if (!id) return { text: '{"stop": "nothing left"}', tokens: 1, cost: 0.01, session: 's' }
        if (!b('take', id).includes('is yours')) continue
        await new Promise(r => setTimeout(r, 200 + Math.random() * 800))
        writeFileSync(join(dir, `part-${id}.txt`), me); b('know', `part ${id} was easy`)
        b('share', id, 'ok')
      }
      return { text: '{"stop": "tired"}', tokens: 1, cost: 0.01, session: 's' }
    }
    const key = /claimed this gap: (\w+)/.exec(prompt)?.[1] ?? /copy "([\w-]+)"/.exec(prompt)?.[1] ?? 'base'
    writeFileSync(join(dir, `${key}.txt`), `${Math.random()}`)
    const sim = join(HERE, task, 'sim'); if (existsSync(sim)) cpSync(sim, dir, { recursive: true })
    const parts = [{ key: 'x1', work: 'x' }, { key: 'x2', work: 'y' }]
    return { text: !prompt.includes('You can divide') ? 'done' : `ok {"a":1}\n${JSON.stringify({ divide: parts })}`, tokens: 1, cost: 0.01, session: 's' }
  } }
}

function score(task: string, dir: string): Record<string, unknown> {
  const r = spawnSync(process.execPath, ['--no-warnings', join(HERE, task, 'score.mjs'), dir], { encoding: 'utf8', timeout: 15 * 60_000, maxBuffer: 1 << 26 })
  try { return JSON.parse(r.stdout.trim().split('\n').at(-1)!) } catch { return { error: (r.stderr || r.stdout || 'no answer').slice(-500) } }
}

/** How often the old system answers in one run, whoever asks. */
const ANSWERS = 300
/** The program that nobody has the source of any more. It only runs while agents work, not while they are scored. */
async function oldSystem(task: string) {
  const { quote, ask = quote } = await import(pathToFileURL(join(HERE, task, 'oracle.mjs')).href)
  let left = ANSWERS
  const server = createServer((q, a) => {
    let body = ''
    q.setEncoding('utf8').on('data', d => { body += d }).on('end', () => {
      let order: unknown
      try { order = JSON.parse(body) } catch {}
      a.setHeader('content-type', 'application/json')
      if (left <= 0) { a.statusCode = 429; a.end(JSON.stringify({ error: 'NO ANSWERS LEFT' })); return }
      a.setHeader('x-answers-left', --left); a.end(JSON.stringify(ask(order)))
    })
  })
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok))
  let open = true
  return { asked: () => ANSWERS - left, url: `http://127.0.0.1:${(server.address() as { port: number }).port}/quote`, close: () => { if (open) { open = false; server.closeAllConnections(); server.close() } } }
}

async function one(task: string, way: Way, run: number): Promise<Result> {
  const old = ['legacy', 'power'].includes(task) ? await oldSystem(task) : null
  const goal = readFileSync(join(HERE, task, 'goal.md'), 'utf8').trim().replaceAll('{ORACLE}', old?.url ?? '').replaceAll('{ANSWERS}', String(ANSWERS))
  const root = mkdtempSync(join(tmpdir(), `anest-shapes-${task}-${way}-`))
  const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=Anest', '-c', 'user.email=anest@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'core.hooksPath=/dev/null', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  const save = (cwd: string, what: string) => { git(cwd, 'add', '-A', '--', '.', ':(exclude,glob)**/node_modules/**'); if (git(cwd, 'status', '--porcelain', '-uno')) git(cwd, 'commit', '-qm', what) }
  cpSync(join(HERE, task, 'start'), root, { recursive: true })
  git(root, 'init', '-q', '-b', 'main'); git(root, 'config', 'core.autocrlf', 'false'); save(root, 'Start')
  const ws = new Workspace(root), stop = new AbortController(), start = Date.now(), since = () => Math.round((Date.now() - start) / 1000)
  const timer = setTimeout(() => stop.abort(), Number(minutes) * 60_000)
  const steps: Result['steps'] = [], notes: string[] = [], marks: { after: string; seconds: number; cost: number; commit: string }[] = []
  const mark = (after: string) => marks.push({ after, seconds: since(), cost: Number(steps.reduce((n, s) => n + s.cost, 0).toFixed(3)), commit: git(root, 'rev-parse', 'HEAD') })
  /** Sessions report all they ever cost, copies also what came before they were copied. Only what is new counts. */
  const spent = new Map<string, number>()
  let limit = ''
  const say = (l: string) => console.log(`    ${since()}s ${l}`)
  /** An agent whose every turn is written down. Only the helpers' way may start agents of its own. */
  const agent = (name: string, o: { fork?: string; own?: boolean } = {}): Executor => {
    const make = (fork: boolean) => model === 'simulate' ? simulated(task) : new ClaudeCodeExecutor(undefined, { model, fork, args: ['--setting-sources', 'project', ...(o.own ? [] : ['--disallowedTools', 'Agent,Task,Workflow'])] })
    const e = make(false), first = make(true)
    return { name: 'claude', route: e.route, async run(prompt, dir, resume, s) {
      const from = since(); say(`${name} starts`)
      let r: Turn | undefined, cost = 0
      try {
        r = resume ? await e.run(prompt, dir, resume, s) : o.fork ? await first.run(prompt, dir, o.fork, s) : await e.run(prompt, dir, undefined, s)
        cost = (r.cost ?? 0) - (spent.get(resume ?? o.fork ?? '') ?? 0)
        if (r.session) spent.set(r.session, r.cost ?? 0)
        return r
      }
      catch (x: any) { if (x instanceof UsageLimitError) { limit ||= x.message; stop.abort() } else if (!stop.signal.aborted) notes.push(`${name}: ${String(x.message).slice(0, 300)}`); throw x }
      finally { steps.push({ name, from, to: since(), cost, tokens: r?.tokens ?? 0 }); say(`${name} ends${cost ? `, $${cost.toFixed(2)}` : ''}`) }
    } }
  }
  const alone = async (name: string, prompt: string, o: { own?: boolean } = {}) => { try { return await agent(name, o).run(prompt, root, undefined, stop.signal) } finally { save(root, name); mark(name) } }
  /** Work side by side, put together by the same careful merging that Anest always does. */
  const together = async (title: string, parts: { key: string; prompt: string; fork?: string }[]) => {
    const goalId = ws.addGoal({ title, gaps: parts.map(p => ({ key: p.key, title: p.key, spec: p.prompt, check: 'node --test' })), strategy: 'hierarchy' })
    ws.map.gaps(goalId).forEach((g, i) => ws.map.assign(goalId, g.key, `agent-${i + 1}`))
    const fleet = parts.map(p => { const e = agent(p.key, { fork: p.fork }); return { ...e, run: (text: string, dir: string, resume?: string, s?: AbortSignal) => e.run(resume ? text : text.includes('did not go through') ? `${p.prompt}\n\n${text.slice(text.indexOf('Your last submission'))}` : p.prompt, dir, resume, s) } as Executor })
    const r = await runFleet(ws, goalId, fleet, { stop: stop.signal, log: l => { if (/conflict|failed|could not/.test(l)) { notes.push(l.slice(0, 200)); say(l) } } })
    if (r.done < r.total) notes.push(`${title}: ${r.done} of ${r.total} parts got through`)
    git(root, 'merge', '-q', '--ff-only', ws.resultBranch(goalId)); mark(title)
  }
  /** Equal agents, each in a clone of its own, around a board. When one stops a new one takes its place, until nobody finds anything left. */
  const around = async () => {
    const outside = mkdtempSync(join(tmpdir(), 'anest-board-')), hub = join(outside, 'main.git'), file = join(outside, 'board.db'), tool = `node --disable-warning=ExperimentalWarning "${join(app, 'board.mjs').replaceAll('\\', '/')}"`
    git(root, 'clone', '-q', '--bare', root, hub)
    const board = new Board(file), pull = () => { git(root, 'fetch', '-q', hub, 'main'); git(root, 'merge', '-q', '--ff-only', 'FETCH_HEAD') }
    peek = () => { git(root, 'fetch', '-q', hub, 'main'); return git(root, 'rev-parse', 'FETCH_HEAD') }
    let count = 0, ready = false, broken = 0
    const seat = async (n: number) => {
      // The others wait until there is a plan, or somebody has put as many tasks on the board one by one. Let in without one, all of them would lay the ground.
      while (n > 1 && !ready && !stop.signal.aborted) { ready = (board.counts().plan ?? 0) > 0 || board.tasks('open').length >= WORKERS; if (!ready) await new Promise(r => setTimeout(r, 1000)) }
      while (!stop.signal.aborted) {
        const me = `agent-${++count}`, dir = join(outside, me)
        git(outside, 'clone', '-q', hub, dir); git(dir, 'config', 'core.autocrlf', 'false')
        appendFileSync(join(dir, '.git', 'info', 'exclude'), '\n.anest/\nnode_modules/\n')
        mkdirSync(join(dir, '.anest')); writeFileSync(join(dir, '.anest', 'board.json'), JSON.stringify({ db: file, me }))
        let left = false
        try { left = /"stop"\s*:\s*"nothing left"/.test((await agent(me).run(member(goal, me, tool), dir, undefined, stop.signal)).text) }
        catch { if (++broken > WORKERS) throw new Error('too many agents failed') }
        finally { board.leave(me); try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) } catch {} }
        if (left) { ready = true; return }
      }
    }
    try { await Promise.all(Array.from({ length: WORKERS }, (_, i) => seat(i + 1))) }
    finally {
      pull(); peek = null; mark('board')
      notes.push(`${count} agents, tasks: ${board.tasks('done').length} done, ${board.tasks('open').length} open`, `board: ${JSON.stringify(board.counts())}`)
      board.close(); try { rmSync(outside, { recursive: true, force: true, maxRetries: 5 }) } catch {}
    }
  }
  /** What there is every five minutes, also of work nobody has committed, so ways can be compared at the same moment. */
  let peek: (() => string) | null = null
  const snap = setInterval(() => {
    try {
      const index = { ...process.env, GIT_INDEX_FILE: join(root, '.git', 'anest-snapshot') }, run = (...a: string[]) => execFileSync('git', ['-c', 'user.name=Anest', '-c', 'user.email=anest@localhost', '-c', 'core.autocrlf=false', ...a], { cwd: root, env: index, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
      let commit: string
      if (peek) commit = peek()
      else { run('add', '-A', '--', '.', ':(exclude,glob)**/node_modules/**'); commit = run('commit-tree', run('write-tree'), '-m', 'Snapshot') }
      git(root, 'branch', '-f', `snapshot-${since()}`, commit)
      marks.push({ after: 'time', seconds: since(), cost: 0, commit })
    } catch { /* A file was being written. The next one is in five minutes. */ }
  }, model === 'simulate' ? 10_000 : 300_000)
  try {
    try {
      if (way === 'board') await around()
      if (way === 'relay') for (let i = 1; !stop.signal.aborted; i++) if (/"stop"\s*:\s*"nothing left"/.test((await alone(`relay ${i}`, next(goal))).text)) break
      if (way === 'single') await alone('single', single(goal))
      if (way === 'helpers') await alone('lead', helpers(goal), { own: true })
      if (way === 'eyes') { await alone('single', single(goal)); for (let i = 1; i <= 3; i++) await alone(`eyes ${i}`, eyes(goal)) }
      if (way === 'map') {
        const { id } = await planGoal(ws, agent('planner'), goal, { dir: root, stop: stop.signal, log: say })
        const r = await runFleet(ws, id, Array.from({ length: WORKERS }, (_, i) => agent(`agent-${i + 1}`)), { stop: stop.signal, log: l => { if (/claimed|conflict|failed|could not/.test(l)) say(l) } })
        notes.push(`${r.done} of ${r.total} pieces done, ${r.human} questions`)
        git(root, 'merge', '-q', '--ff-only', ws.resultBranch(id))
      }
      if (way === 'divide' || way === 'briefed') {
        const r = await alone('seed', seed(goal)), n = readNext(r.text)
        notes.push(`seed: ${n.divide ? `divide into ${n.divide.map(p => p.key).join(', ')}` : n.done ? 'finished alone' : 'gave no answer that could be read'}`); say(notes.at(-1)!)
        const parts = (n.divide ?? []).slice(0, WORKERS)
        if (parts.length) await together('parts', parts.map(p => way === 'divide' ? { key: p.key, prompt: copy(p, parts), fork: r.session } : { key: p.key, prompt: briefed(goal, p, parts) }))
      }
    } catch (e: any) { if (!stop.signal.aborted) notes.push(`ended early: ${String(e.message).slice(0, 500)}`) }
    const seconds = since()
    // An agent that was stopped never said what it cost. It is taken to cost as much a second as those that did.
    const said = steps.filter(s => s.cost > 0), cut = steps.filter(s => !s.cost), time = (l: Result['steps']) => l.reduce((n, s) => n + s.to - s.from, 0)
    if (cut.length && time(said)) {
      const per = (f: 'cost' | 'tokens') => said.reduce((n, s) => n + s[f], 0) / time(said)
      const rate = { cost: per('cost'), tokens: per('tokens') }
      for (const s of cut) { s.cost = (s.to - s.from) * rate.cost; s.tokens = Math.round((s.to - s.from) * rate.tokens) }
      notes.push(`${cut.length} sessions were stopped; their cost, $${cut.reduce((n, s) => n + s.cost, 0).toFixed(2)}, is an estimate`)
    } else if (cut.length) {
      // Nobody finished here, so what agents of this model cost a second in the other runs has to do.
      const other = results.filter(r => r.model === model && !r.void).flatMap(r => r.notes.some(n => n.includes('is an estimate')) ? [] : r.steps).filter(s => s.cost > 0)
      if (time(other)) {
        for (const s of cut) { s.cost = (s.to - s.from) * other.reduce((n, x) => n + x.cost, 0) / time(other); s.tokens = Math.round((s.to - s.from) * other.reduce((n, x) => n + x.tokens, 0) / time(other)) }
        notes.push(`${cut.length} sessions were stopped; their cost, $${cut.reduce((n, s) => n + s.cost, 0).toFixed(2)}, is an estimate from other runs`)
      } else notes.push(`${cut.length} sessions were stopped; what they cost is not known`)
    }
    clearInterval(snap)
    if (old) notes.push(`asked the old system ${old.asked()} times`)
    old?.close()
    save(root, 'End')
    // On a clean copy, so nothing that was left lying around helps.
    const dir = mkdtempSync(join(tmpdir(), 'anest-score-'))
    git(root, 'clone', '-q', root, dir)
    const curve = marks.slice(0, -1).filter((m, i, a) => m.after !== 'time' || m.commit !== a[i - 1]?.commit).map(({ commit, ...m }) => { git(dir, 'checkout', '-q', '--detach', commit); return { ...m, score: score(task, dir) } })
    git(dir, 'checkout', '-q', 'main')
    const s = score(task, dir), keep = join(dirname(resolve(file)), 'work', `${task}-${way}-${WORKERS}-${run}`)
    rmSync(keep, { recursive: true, force: true }); cpSync(dir, keep, { recursive: true, filter: f => !/[\\/]\.git$/.test(f) }); rmSync(dir, { recursive: true, force: true })
    const sum = (f: (s: Result['steps'][number]) => number) => steps.reduce((n, s) => n + f(s), 0)
    return { model, task, way, agents: ALONE_WAYS.includes(way) ? 1 : WORKERS, run, score: s, curve, seconds, cost: Number(sum(s => s.cost).toFixed(3)), tokens: sum(s => s.tokens), sessions: steps.length, steps, timedOut: stop.signal.aborted && !limit, notes, ...(limit ? { void: `usage limit: ${limit}` } : notes.some(n => FULL.test(n)) && { void: 'the computer ran out of memory' }) }
  } finally { clearTimeout(timer); clearInterval(snap); old?.close(); ws.map.close(); try { rmSync(root, { recursive: true, force: true, maxRetries: 5 }) } catch {} }
}

mkdirSync(dirname(resolve(file)), { recursive: true })
const results: Result[] = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []
for (let run = 1; run <= Number(runs); run++) for (const [i, task] of tasks.entries()) for (let k = 0; k < ways.length; k++) {
  const way = ways[(k + i + run) % ways.length]
  if (results.some(r => r.model === model && r.task === task && r.way === way && r.run === run && (r.agents ?? 5) === (ALONE_WAYS.includes(way) ? r.agents ?? 5 : WORKERS) && !r.void)) continue
  console.log(`${task}, ${way}, run ${run}`)
  let r: Result
  try { r = await one(task, way, run) } catch (e: any) { if (!FULL.test(e.message)) throw e; console.error('Stopped: the computer ran out of memory. Start the same command again later.'); process.exit(1) }
  results.push(r); appendFileSync(file, `${JSON.stringify(r)}\n`)
  console.log(`  ${JSON.stringify(r.score)}, ${r.seconds}s, $${r.cost}, ${r.sessions} turns${r.timedOut ? ', out of time' : ''}${r.void ? `, does not count: ${r.void}` : ''}`)
  if (r.void) { console.error('Stopped. Start the same command again later.'); process.exit(1) }
}
