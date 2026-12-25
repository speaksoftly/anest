// Different ways to organise the same work, each from nothing but the goal in words: nobody hands out a split.
// The score comes from hidden cases that real programs answered (see shapes/). The rules are in shapes/README.md.
// usage: node bench/shapes.ts <claude model | simulate> <results.jsonl> [runs] [ways] [tasks] [minutes]
//        Finished runs are read back from the results file, so it can be stopped and started again.
import { execFileSync, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Executor, Turn } from '../src/runner.ts'

const WAYS = ['single', 'eyes', 'helpers', 'map', 'divide', 'briefed'] as const
type Way = typeof WAYS[number]
const [model, file = 'shapes.jsonl', runs = '1', waysArg = 'single,eyes,helpers,map,divide', tasksArg = 'legacy,unix,route,sql', minutes = '90'] = process.argv.slice(2)
const ways = waysArg.split(',') as Way[], tasks = tasksArg.split(',')
if (!model || ways.some(w => !WAYS.includes(w))) { console.error(`usage: node bench/shapes.ts <claude model | simulate> <results.jsonl> [runs] [${WAYS.join(',')}] [legacy,unix,route,sql] [minutes]`); process.exit(2) }
const HERE = fileURLToPath(new URL('./shapes/', import.meta.url)), WORKERS = 5, EYES = 4
process.noDeprecation = true
// Agents get a copy of Anest without this folder, so the hidden cases are not next to it.
const app = mkdtempSync(join(tmpdir(), 'anest-app-'))
cpSync(fileURLToPath(new URL('../src/', import.meta.url)), join(app, 'src'), { recursive: true })
cpSync(fileURLToPath(new URL('../package.json', import.meta.url)), join(app, 'package.json'))
process.env.ANEST_HOME = join(app, 'home')
process.on('exit', () => { try { rmSync(app, { recursive: true, force: true }) } catch {} })
const load = (f: string) => import(pathToFileURL(join(app, 'src', f)).href)
const { Workspace } = await load('workspace.ts') as typeof import('../src/workspace.ts')
const { ClaudeCodeExecutor, UsageLimitError, runFleet } = await load('runner.ts') as typeof import('../src/runner.ts')
const { planGoal } = await load('plan.ts') as typeof import('../src/plan.ts')

interface Result {
  model: string; task: string; way: Way; run: number; score: Record<string, unknown>; seconds: number; cost: number; tokens: number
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

Begin alone. Settle what everything else will rest on, and make it real: the structure, the shared code and names, one path that works from end to end, a way to test (files that "node --test" finds). As soon as what is left falls into parts that can be done side by side, mostly in different files, and are each several minutes of work, stop and divide. Don't divide work that hangs together, and don't do a part yourself first that a copy could do. If the goal is a number that different ideas could improve, get one simple version working and measured, then divide into copies that each follow a different idea; the best one is kept. If dividing never pays, finish alone.

When you stop, end your answer with one JSON object, in one of these forms:
{"divide": [{"key": "short-name", "work": "what this copy does and which files are its own"}, ...], "areas": [...]}
{"race": [{"key": "short-name", "work": "the idea this copy follows"}, ...], "measure": "a command that prints the number last", "better": "lower" or "higher", "areas": [...]}
{"done": true, "areas": [...]}
"areas" are ${EYES} different sides of the goal, together all of it, one sentence each. Later somebody who has never seen your work checks each of them.`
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
const rival = (p: Part, all: Part[], news: string) => `You divided. You are now the copy "${p.key}", in your own copy of the project: the current directory. Only change files here; the old path is no longer yours.
${news}
The idea you follow: ${p.work}

Other copies follow other ideas: ${all.filter(x => x !== p).map(x => `${x.key} (${x.work})`).join('; ')}. Afterwards all are measured one after another and only the best is kept. Other copies use this computer at the same time, so times you measure now are longer than they will be. Everything the goal asks must stay true. End with what you learned: what helped by how much, what didn't. No JSON this time.`
const eyes = (goal: string, area: string) => `The current directory has a project that is said to be finished. This was its goal:

${goal}

You have never seen it, and that is why you are asked: whoever wrote it no longer sees what is missing. Don't trust the code or its tests. ${area ? `Look at this side of the goal; others look at the rest: ${area}\n\nW` : 'W'}ork out from the goal, and from what you know of the original where it names one, what should happen in many different cases, above all the unusual ones, write them down, then try them. If the first forty unusual ones are all right, stop there. Otherwise correct every difference in the code and add a test for it. Go on until many new cases in a row are right. Don't tidy up or rewrite what works. Nobody can answer questions. At the end say how many differences you found.`

interface Part { key: string; work: string }
interface Next { divide?: Part[]; race?: Part[]; measure?: string; better?: string; areas?: string[]; done?: boolean }
function readNext(text: string): Next {
  for (let i = text.lastIndexOf('}') + 1, from = text.indexOf('{'); from >= 0 && from < i; from = text.indexOf('{', from + 1))
    try { const x = JSON.parse(text.slice(from, i)); if (x.divide || x.race || x.done) return x } catch {}
  return {}
}

/** Stands in for a model, to try the experiment: writes the solution in shapes/<task>/sim, or nothing when there is none. */
function simulated(task: string): Executor {
  return { name: 'simulate', route: '', async run(prompt, dir) {
    await new Promise(r => setTimeout(r, 200))
    const plan = /Write the plan as JSON \(UTF-8\) to (\S+),/.exec(prompt)?.[1]
    if (plan) { writeFileSync(join(dir, plan), JSON.stringify({ title: task, gaps: ['one', 'two'].map(key => ({ key, title: key, spec: key, check: `test -s ${key}.txt && node -e 1` })) })); return { text: 'planned', tokens: 1, cost: 0.01, session: 's' } }
    const key = /claimed this gap: (\w+)/.exec(prompt)?.[1] ?? /copy "([\w-]+)"/.exec(prompt)?.[1] ?? 'base'
    writeFileSync(join(dir, `${key}.txt`), `${Math.random()}`)
    const sim = join(HERE, task, 'sim'); if (existsSync(sim)) cpSync(sim, dir, { recursive: true })
    const parts = [{ key: 'x1', work: 'x' }, { key: 'x2', work: 'y' }], areas = ['a', 'b']
    return { text: !prompt.includes('You can divide') ? 'done' : `ok {"a":1}\n${JSON.stringify(task === 'route' ? { race: parts, measure: 'node -e "console.log(Math.random())"', better: 'lower', areas } : { divide: parts, areas })}`, tokens: 1, cost: 0.01, session: 's' }
  } }
}

function score(task: string, dir: string): Record<string, unknown> {
  const r = spawnSync(process.execPath, ['--no-warnings', join(HERE, task, 'score.mjs'), dir], { encoding: 'utf8', timeout: 15 * 60_000, maxBuffer: 1 << 26 })
  try { return JSON.parse(r.stdout.trim().split('\n').at(-1)!) } catch { return { error: (r.stderr || r.stdout || 'no answer').slice(-500) } }
}

/** How often the old system answers in one run, whoever asks. */
const ANSWERS = 300
/** The program that nobody has the source of any more. It only runs while agents work, not while they are scored. */
async function oldSystem() {
  const { quote } = await import(pathToFileURL(join(HERE, 'legacy', 'oracle.mjs')).href)
  let left = ANSWERS
  const server = createServer((q, a) => {
    let body = ''
    q.setEncoding('utf8').on('data', d => { body += d }).on('end', () => {
      let order: unknown
      try { order = JSON.parse(body) } catch {}
      a.setHeader('content-type', 'application/json')
      if (left <= 0) { a.statusCode = 429; a.end(JSON.stringify({ error: 'NO ANSWERS LEFT' })); return }
      a.setHeader('x-answers-left', --left); a.end(JSON.stringify(quote(order)))
    })
  })
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok))
  let open = true
  return { asked: () => ANSWERS - left, url: `http://127.0.0.1:${(server.address() as { port: number }).port}/quote`, close: () => { if (open) { open = false; server.closeAllConnections(); server.close() } } }
}

async function one(task: string, way: Way, run: number): Promise<Result> {
  const old = task === 'legacy' ? await oldSystem() : null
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
  const measure = (dir: string, cmd: string) => { const r = spawnSync(cmd, { cwd: dir, shell: true, encoding: 'utf8', timeout: 10 * 60_000, windowsHide: true }); return Number(/(-?\d+(?:\.\d+)?)\D*$/.exec(r.stdout ?? '')?.[1] ?? NaN) }
  const race = async (n: Next, session: string) => {
    let news = '', base = session
    for (let round = 1; round <= 2 && !stop.signal.aborted; round++) {
      const parts = n.race!.slice(0, WORKERS), done = await Promise.all(parts.map(async (p, i) => {
        const dir = join(root, '.anest', 'wt', `race-${round}-${i}`), branch = `race/${round}/${i}`
        git(root, 'worktree', 'add', '-q', '-b', branch, dir)
        let r: Turn | undefined
        try { r = await agent(`${p.key} (round ${round})`, { fork: base }).run(rival(p, parts, news), dir, undefined, stop.signal) } catch {}
        save(dir, p.key)
        return { p, dir, branch, r, value: NaN }
      }))
      const sign = n.better === 'higher' ? -1 : 1, before = measure(root, n.measure!)
      for (const d of done) d.value = measure(d.dir, n.measure!)
      const ranked = done.filter(d => Number.isFinite(d.value)).sort((a, b) => sign * (a.value - b.value)), best = ranked[0]
      notes.push(`round ${round}: ${before} before, then ${done.map(d => `${d.p.key} ${d.value}`).join(', ')}`); say(notes.at(-1)!)
      for (const d of done) git(root, 'worktree', 'remove', '--force', d.dir)
      if (!best || sign * (best.value - before) >= 0 && Number.isFinite(before)) break
      git(root, 'merge', '-q', '--ff-only', best.branch); mark(`round ${round}`)
      base = best.r?.session ?? base
      news = `\nThis is the next round. The project now holds the best version so far, "${best.p.key}" with ${best.value} (before: ${before}), and you remember making it. What the others found:\n${ranked.slice(1).map(d => `- ${d.p.key}, ${d.value}: ${(d.r?.text ?? '').slice(-1500)}`).join('\n')}\nBuild on the best version. Take from the others what helped and fits the idea you follow now, and go further than the last round.\n`
    }
  }
  try {
    try {
      if (way === 'single') await alone('single', single(goal))
      if (way === 'helpers') await alone('lead', helpers(goal), { own: true })
      if (way === 'eyes') { await alone('single', single(goal)); for (let i = 1; i <= 3; i++) await alone(`eyes ${i}`, eyes(goal, '')) }
      if (way === 'map') {
        const { id } = await planGoal(ws, agent('planner'), goal, { dir: root, stop: stop.signal, log: say })
        const r = await runFleet(ws, id, Array.from({ length: WORKERS }, (_, i) => agent(`agent-${i + 1}`)), { stop: stop.signal, log: l => { if (/claimed|conflict|failed|could not/.test(l)) say(l) } })
        notes.push(`${r.done} of ${r.total} pieces done, ${r.human} questions`)
        git(root, 'merge', '-q', '--ff-only', ws.resultBranch(id))
      }
      if (way === 'divide' || way === 'briefed') {
        const r = await alone('seed', seed(goal)), n = readNext(r.text)
        notes.push(`seed: ${n.divide ? `divide into ${n.divide.map(p => p.key).join(', ')}` : n.race ? `race of ${n.race.map(p => p.key).join(', ')}` : n.done ? 'finished alone' : 'gave no answer that could be read'}`); say(notes.at(-1)!)
        const parts = (n.divide ?? []).slice(0, WORKERS)
        if (parts.length) await together('parts', parts.map(p => way === 'divide' ? { key: p.key, prompt: copy(p, parts), fork: r.session } : { key: p.key, prompt: briefed(goal, p, parts) }))
        if (n.race?.length && n.measure) await race(n, r.session!)
        const areas = (Array.isArray(n.areas) ? n.areas : ['']).slice(0, EYES).map(String)
        if (!stop.signal.aborted) await together('eyes', (n.race ? [''] : areas).map((a, i) => ({ key: `eyes-${i + 1}`, prompt: eyes(goal, a) })))
      }
    } catch (e: any) { if (!stop.signal.aborted) notes.push(`ended early: ${String(e.message).slice(0, 500)}`) }
    const seconds = since()
    if (old) notes.push(`asked the old system ${old.asked()} times`)
    old?.close()
    save(root, 'End')
    // On a clean copy, so nothing that was left lying around helps.
    const dir = mkdtempSync(join(tmpdir(), 'anest-score-'))
    git(root, 'clone', '-q', root, dir)
    const curve = marks.slice(0, -1).map(({ commit, ...m }) => { git(dir, 'checkout', '-q', '--detach', commit); return { ...m, score: score(task, dir) } })
    git(dir, 'checkout', '-q', 'main')
    const s = score(task, dir), keep = join(dirname(resolve(file)), 'work', `${task}-${way}-${run}`)
    rmSync(keep, { recursive: true, force: true }); cpSync(dir, keep, { recursive: true, filter: f => !/[\\/]\.git$/.test(f) }); rmSync(dir, { recursive: true, force: true })
    const sum = (f: (s: Result['steps'][number]) => number) => steps.reduce((n, s) => n + f(s), 0)
    return { model, task, way, run, score: s, curve, seconds, cost: Number(sum(s => s.cost).toFixed(3)), tokens: sum(s => s.tokens), sessions: steps.length, steps, timedOut: stop.signal.aborted && !limit, notes, ...(limit ? { void: `usage limit: ${limit}` } : notes.some(n => FULL.test(n)) && { void: 'the computer ran out of memory' }) }
  } finally { clearTimeout(timer); old?.close(); ws.map.close(); try { rmSync(root, { recursive: true, force: true, maxRetries: 5 }) } catch {} }
}

mkdirSync(dirname(resolve(file)), { recursive: true })
const results: Result[] = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []
for (let run = 1; run <= Number(runs); run++) for (const [i, task] of tasks.entries()) for (let k = 0; k < ways.length; k++) {
  const way = ways[(k + i + run) % ways.length]
  if (results.some(r => r.model === model && r.task === task && r.way === way && r.run === run && !r.void)) continue
  console.log(`${task}, ${way}, run ${run}`)
  let r: Result
  try { r = await one(task, way, run) } catch (e: any) { if (!FULL.test(e.message)) throw e; console.error('Stopped: the computer ran out of memory. Start the same command again later.'); process.exit(1) }
  results.push(r); appendFileSync(file, `${JSON.stringify(r)}\n`)
  console.log(`  ${JSON.stringify(r.score)}, ${r.seconds}s, $${r.cost}, ${r.sessions} turns${r.timedOut ? ', out of time' : ''}${r.void ? `, does not count: ${r.void}` : ''}`)
  if (r.void) { console.error('Stopped. Start the same command again later.'); process.exit(1) }
}
