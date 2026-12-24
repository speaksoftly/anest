// The same work done three ways with the same model: one agent, a manager with workers, and as many
// agents around the goal map. Agents see the visible tests. The score comes from hidden tests
// of the same written behaviour, run on the result afterwards.
// usage: node bench/compare.ts <agent> [results.jsonl] [runs per combination] [minutes per run] [tasks] [workers] [seconds]
//        <agent> is one agent as in "anest run", or "simulate" to try the experiment without a model
//        [tasks] is "tasks" (small, the default) "large" or "uneven", [workers] is 3 unless given
//        [seconds]: this long after the start, agent-2 is cut off in the middle of its work and never comes back.
//        The manager is asked again who does its work. One agent alone is cut off once and goes on.
// Finished runs are read back from the results file, so it can be stopped and started again.
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Executor } from '../src/runner.ts'
import type { NewGap } from '../src/map.ts'

const [agent, file = 'compare.jsonl', runs = '2', minutes = '20', set = 'tasks', workers = '3', cut = ''] = process.argv.slice(2)
if (!agent || !['tasks', 'large', 'uneven'].includes(set) || (cut && !(Number(cut) > 0)) || !(Number(workers) > 0)) { console.error('usage: node bench/compare.ts <agent> [results.jsonl] [runs] [minutes] [tasks|large|uneven] [workers] [seconds until one is cut off]'); process.exit(2) }
const TASKS = fileURLToPath(new URL(`./${set}/`, import.meta.url)), WORKERS = Number(workers)
// Windows needs a shell for some agents, and Node warns about that on every start.
process.noDeprecation = true
// Agents are told where Anest is. They get a copy without this folder, so the hidden tests are not next to it.
const app = mkdtempSync(join(tmpdir(), 'anest-app-'))
cpSync(fileURLToPath(new URL('../src/', import.meta.url)), join(app, 'src'), { recursive: true })
cpSync(fileURLToPath(new URL('../package.json', import.meta.url)), join(app, 'package.json'))
// The owner's own wishes for every project would make the results hard to repeat.
process.env.ANEST_HOME = join(app, 'home')
process.on('exit', () => { try { rmSync(app, { recursive: true, force: true }) } catch {} })
const load = (f: string) => import(pathToFileURL(join(app, 'src', f)).href)
const { Workspace } = await load('workspace.ts') as typeof import('../src/workspace.ts')
const { parseFleet, runFleet, Unavailable, UsageLimitError } = await load('runner.ts') as typeof import('../src/runner.ts')

const ways = ['single', 'hierarchy', 'map'] as const
type Way = typeof ways[number]
interface Task { title: string; gaps: (NewGap & { spec: string })[] }
interface Result {
  agent: string; task: string; way: Way; run: number
  hidden: number; hiddenTotal: number; complete: boolean; seconds: number; tokens: number
  rejected: number; conflicts: number; questions: number; timedOut: boolean; planned: boolean; errors: string[]
  /** Seconds after which one agent was cut off. */
  cut?: number
  /** Why this run says nothing about the way of working, when the vendor stood in its way. It is run again. */
  void?: string
}

/** Stands in for a model: writes the reference answer for whatever files the prompt asks for. */
const simulated = (task: string): Executor => ({ name: 'simulate', route: '', async run(prompt, dir, _resume, stop) {
  await new Promise(r => setTimeout(r, cut ? 600 : 50))
  if (stop?.aborted) throw new Error('Stopped')
  if (prompt.includes('You are the manager')) return { text: '{"agent-1":["cli"]}', tokens: 1 }
  for (const [f] of prompt.matchAll(/src\/\w+\.js/g)) {
    mkdirSync(join(dir, 'src'), { recursive: true })
    cpSync(join(TASKS, task, 'solution', f), join(dir, f))
  }
  return { text: 'done', tokens: 1 }
} })
const executor = (task: string) => agent === 'simulate' ? simulated(task) : parseFleet(agent)[0]

const GONE = 'agent-2 is gone'
/** The same agent, until it is cut off. One that comes back only loses what it was doing. */
function cutOff(e: Executor, off: AbortSignal, back: boolean): Executor {
  let told = false
  return { ...e, name: back ? e.name : `${e.name} (2)`, route: e.route, tellsPlan: e.tellsPlan, async run(prompt, dir, resume, stop, onPlan) {
    if (off.aborted && (told || !back)) { if (back) return e.run(prompt, dir, resume, stop, onPlan); throw new Unavailable(GONE) }
    try { return await e.run(prompt, dir, resume, off.aborted ? stop : AbortSignal.any([off, ...(stop ? [stop] : [])]), onPlan) }
    catch (x) { if (!off.aborted || stop?.aborted) throw x; told = true; throw back ? new Error('The agent was cut off') : new Unavailable(GONE) }
  } }
}

const line = (g: Task['gaps'][number]) => `- ${g.key}: ${g.title}. ${g.spec}${g.size ? ` Size: ${g.size} of 9.` : ''}${g.needs ? ` Needs: ${g.needs.join(', ')}.` : ''}`
const againPrompt = (t: Task, left: Map<string, string>) => `You are the manager of ${WORKERS} developers. The project: ${t.title}
agent-2 is gone and will not come back. Give each of its tasks to one of the others: ${Array.from({ length: WORKERS }, (_, i) => `agent-${i + 1}`).filter(n => n !== 'agent-2').join(', ')}.
Do not do the work yourself and do not change any files. Answer with one JSON object and nothing else, such as {"agent-1":["key"],"agent-3":["other"]}.

Its tasks:
${t.gaps.filter(g => left.get(g.key) === 'agent-2').map(line).join('\n')}

What the others still have to finish:
${t.gaps.filter(g => left.has(g.key) && left.get(g.key) !== 'agent-2').map(g => `- ${g.key}: ${left.get(g.key)}${g.size ? `, size ${g.size} of 9` : ''}`).join('\n') || '- nothing'}`

const managerPrompt = (t: Task) => `You are the manager of ${WORKERS} developers: ${Array.from({ length: WORKERS }, (_, i) => `agent-${i + 1}`).join(', ')}.
The project: ${t.title}
Give every task to exactly one developer. They work at the same time, and a task can only start when the tasks it needs are done.
Do not do the work yourself and do not change any files. Answer with one JSON object and nothing else, such as {"agent-1":["key"],"agent-2":["other"]}.

${t.gaps.map(line).join('\n')}`

/** Who the manager gave each task to. What it leaves out goes round, so a bad plan costs time and not the run. */
function readPlan(text: string, t: Task) {
  let plan: Record<string, unknown> = {}
  try { plan = JSON.parse(/\{[\s\S]*\}/.exec(text)?.[0] ?? '{}') } catch {}
  const names = Array.from({ length: WORKERS }, (_, i) => `agent-${i + 1}`)
  let planned = true
  const gaps = t.gaps.map((g, i) => {
    const who = names.find(n => Array.isArray(plan[n]) && (plan[n] as unknown[]).includes(g.key))
    if (!who) planned = false
    return { ...g, assignee: who ?? names[i % WORKERS] }
  })
  return { gaps, planned }
}

/** Runs the hidden tests on a fresh copy of the result, which no agent ever had access to. */
function score(root: string, branch: string, task: string) {
  const dir = mkdtempSync(join(tmpdir(), 'anest-score-'))
  execFileSync('git', ['clone', '-q', '--branch', branch, root, dir], { stdio: 'ignore' })
  cpSync(join(TASKS, task, 'hidden.test.js'), join(dir, 'hidden.test.js'))
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'hidden.test.js'], { cwd: dir, encoding: 'utf8', timeout: 120_000 })
  const count = (what: string) => Number(new RegExp(`^# ${what} (\\d+)`, 'm').exec(r.stdout ?? '')?.[1] ?? 0)
  try { rmSync(dir, { recursive: true, force: true }) } catch {}
  return { hidden: count('pass'), hiddenTotal: count('tests') }
}

async function one(task: string, way: Way, run: number): Promise<Result> {
  const t = JSON.parse(readFileSync(join(TASKS, task, 'task.json'), 'utf8')) as Task
  const root = mkdtempSync(join(tmpdir(), 'anest-compare-'))
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=Anest', '-c', 'user.email=anest@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { cwd: root, stdio: 'ignore' })
  cpSync(join(TASKS, task, 'start'), root, { recursive: true })
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'Start')
  const ws = new Workspace(root), stop = new AbortController(), e = executor(task)
  const start = Date.now(), timer = setTimeout(() => stop.abort(), Number(minutes) * 60_000)
  const lines: string[] = []
  let limit = ''
  const limited = (why: string) => { limit ||= `usage limit: ${why}`; stop.abort() }
  try {
    let gaps: NewGap[] = t.gaps, planned = true, tokens = 0
    const errors: string[] = []
    if (way === 'single') gaps = [{ key: 'all', title: t.title, spec: t.gaps.map(g => `${g.title}: ${g.spec}`).join('\n\n'),
      check: `node --test ${t.gaps.map(g => `tests/${g.key}.test.js`).join(' ')}` }]
    if (way === 'hierarchy') {
      const desk = mkdtempSync(join(tmpdir(), 'anest-manager-'))
      try {
        const r = await e.run(managerPrompt(t), desk, undefined, stop.signal)
        tokens += r.tokens; ({ gaps, planned } = readPlan(r.text, t))
      } catch (x: any) { if (x instanceof UsageLimitError) limited(x.message); errors.push(`manager: ${x.message}`); ({ gaps, planned } = readPlan('', t)) }
      finally { rmSync(desk, { recursive: true, force: true }) }
    }
    const goal = ws.addGoal({ title: t.title, protect: ['tests'], strategy: way === 'hierarchy' ? 'hierarchy' : 'map', gaps })
    const off = new AbortController(), alone = way === 'single'
    const fleet = Array.from({ length: alone ? 1 : WORKERS }, (_, i) => cut && i === (alone ? 0 : 1) ? cutOff(executor(task), off.signal, alone) : executor(task))
    /** A manager hears at once that somebody is gone, and says who takes over. */
    const again = async () => {
      const open = new Map(ws.map.gaps(goal).filter(g => g.status !== 'done').map(g => [g.key, g.assignee ?? '']))
      if (way !== 'hierarchy' || ![...open.values()].includes('agent-2')) return
      const desk = mkdtempSync(join(tmpdir(), 'anest-manager-'))
      let text = ''
      try { const r = await e.run(againPrompt(t, open), desk, undefined, stop.signal); tokens += r.tokens; text = r.text }
      catch (x: any) { if (x instanceof UsageLimitError) limited(x.message); errors.push(`manager: ${x.message}`) }
      finally { rmSync(desk, { recursive: true, force: true }) }
      const plan = readPlan(text, t).gaps, others = Array.from({ length: WORKERS }, (_, i) => `agent-${i + 1}`).filter(n => n !== 'agent-2')
      for (const [i, key] of [...open].filter(([, who]) => who === 'agent-2').map(([k]) => k).entries()) {
        const who = plan.find(g => g.key === key)!.assignee
        ws.map.assign(goal, key, who === 'agent-2' ? others[i % others.length] : who)
      }
    }
    // Somebody who is gone doesn't look for work any more.
    if (cut && !alone) { const next = ws.next.bind(ws); ws.next = (...a: Parameters<typeof next>) => a[1] === 'agent-2' && off.signal.aborted ? null : next(...a) }
    let replanned: Promise<void> | undefined
    const cutter = cut ? setTimeout(() => { console.log(`    ${alone ? 'the agent is cut off' : GONE}`); off.abort(); replanned = again() }, start + Number(cut) * 1000 - Date.now()) : undefined
    const go = () => runFleet(ws, goal, fleet,
      { stop: stop.signal, log: l => { lines.push(l); if (/reached its usage limit|the rest is left for you/.test(l)) limited(l); console.log(`    ${l}`) } })
    let r = await go()
    // The others may have run out of work while the manager was thinking.
    if (replanned) { await replanned; if (!stop.signal.aborted && ws.map.summary(goal).ready) r = await go() }
    clearTimeout(cutter)
    const seconds = Math.round((Date.now() - start) / 1000), s = ws.map.summary(goal)
    const complete = s.done === s.total, all = [...errors, ...r.errors].filter(x => !x.includes(GONE) && !/was cut off/.test(x))
    let points = score(root, ws.resultBranch(goal), task)
    // One agent has a single big piece that is only merged when all of it works. What it had counts too.
    const last = way === 'single' && !complete && ws.map.attempts(ws.map.gaps(goal)[0].id).at(-1)
    if (last) { const p = score(root, ws.branch(last.id), task); if (p.hidden > points.hidden) points = p }
    const broken = limit || (!complete && !stop.signal.aborted && !s.human && all.length ? `agents could not run: ${all.at(-1)}` : '')
    return { agent, task, way, run, ...points, complete, seconds, ...(cut ? { cut: Number(cut) } : {}), ...(broken ? { void: broken } : {}),
      tokens: tokens + ws.map.goal(goal).tokens_used, rejected: lines.filter(l => / failed$/.test(l)).length,
      conflicts: lines.filter(l => / conflict$/.test(l)).length, questions: s.human, timedOut: stop.signal.aborted && !limit, planned, errors: all }
  } finally {
    clearTimeout(timer); ws.map.close()
    try { rmSync(root, { recursive: true, force: true, maxRetries: 5 }) } catch { /* Windows may still hold a file. It is a temporary folder. */ }
  }
}

mkdirSync(dirname(resolve(file)), { recursive: true })
const results: Result[] = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(r => r.agent === agent) : []
const LIMIT_WAIT = 20 * 60_000
let voids = 0
const tasks = readdirSync(TASKS).sort()
for (let run = 1; run <= Number(runs); run++) for (const [i, task] of tasks.entries())
  // The order changes from task to task, so a slow hour at the vendor doesn't always hit the same way of working.
  for (let k = 0; k < ways.length; k++) {
    const way = ways[(k + i + run) % ways.length]
    if (results.some(r => r.task === task && r.way === way && r.run === run && !r.void)) continue
    console.log(`${task}, ${way}, run ${run}`)
    const r = await one(task, way, run)
    results.push(r); appendFileSync(file, `${JSON.stringify(r)}\n`)
    console.log(`  hidden tests ${r.hidden}/${r.hiddenTotal}, ${r.seconds}s, ${r.tokens} tokens${r.timedOut ? ', out of time' : ''}${r.void ? `, does not count: ${r.void}` : ''}`)
    if (!r.void) { voids = 0; continue }
    if (++voids === 3) { console.error('The vendor stood in the way three times in a row. Start the same command again later.'); process.exit(1) }
    if (r.void.startsWith('usage limit')) { console.log(`  waiting ${LIMIT_WAIT / 60_000} minutes`); await new Promise(ok => setTimeout(ok, LIMIT_WAIT)) }
    k--
  }

const sum = (rs: Result[], f: (r: Result) => number) => rs.reduce((n, r) => n + f(r), 0)
const row = (name: string, rs: Result[]) => rs.length ? `| ${name} | ${(100 * sum(rs, r => r.hiddenTotal ? r.hidden / r.hiddenTotal : 0) / rs.length).toFixed(0)}% | ${rs.filter(r => r.complete).length}/${rs.length} | ${
  Math.round(sum(rs, r => r.seconds) / rs.length)} | ${Math.round(sum(rs, r => r.tokens) / rs.length)} | ${sum(rs, r => r.rejected)} | ${sum(rs, r => r.conflicts)} | ${sum(rs, r => r.questions)} |` : ''
const counted = results.filter(r => !r.void)
const table = ['| | hidden tests | finished | seconds | tokens | failed checks | conflicts | questions |', '|---|---|---|---|---|---|---|---|',
  ...ways.map(w => row(w, counted.filter(r => r.way === w))), ...tasks.flatMap(t => ways.map(w => row(`${t}, ${w}`, counted.filter(r => r.task === t && r.way === w))))].filter(Boolean).join('\n')
console.log(`\n${table}`)
writeFileSync(file.replace(/(\.jsonl)?$/, '.md'), `${table}\n\n${results.length - counted.length} runs did not count because the vendor stood in the way.\n`)
