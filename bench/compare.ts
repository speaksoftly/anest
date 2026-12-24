// The same work done three ways with the same model: one agent, a manager with three workers, and
// three agents around the goal map. Agents see the visible tests. The score comes from hidden tests
// of the same written behaviour, run on the result afterwards.
// usage: node bench/compare.ts <agent> [results.jsonl] [runs per combination] [minutes per run]
//        <agent> is one agent as in "anest run", or "simulate" to try the experiment without a model
// Finished runs are read back from the results file, so it can be stopped and started again.
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Workspace } from '../src/workspace.ts'
import { parseFleet, runFleet, type Executor } from '../src/runner.ts'
import type { NewGap } from '../src/map.ts'

const [agent, file = 'compare.jsonl', runs = '2', minutes = '20'] = process.argv.slice(2)
if (!agent) { console.error('usage: node bench/compare.ts <agent> [results.jsonl] [runs] [minutes]'); process.exit(2) }
const TASKS = fileURLToPath(new URL('./tasks/', import.meta.url)), WORKERS = 3
const ways = ['single', 'hierarchy', 'map'] as const
type Way = typeof ways[number]
interface Task { title: string; gaps: (NewGap & { spec: string })[] }
interface Result {
  agent: string; task: string; way: Way; run: number
  hidden: number; hiddenTotal: number; complete: boolean; seconds: number; tokens: number
  rejected: number; conflicts: number; questions: number; timedOut: boolean; planned: boolean; errors: string[]
}

/** Stands in for a model: writes the reference answer for whatever files the prompt asks for. */
const simulated = (task: string): Executor => ({ name: 'simulate', route: '', async run(prompt, dir) {
  await new Promise(r => setTimeout(r, 50))
  if (prompt.includes('You are the manager')) return { text: '{"agent-1":["cli"]}', tokens: 1 }
  for (const [f] of prompt.matchAll(/src\/\w+\.js/g)) {
    mkdirSync(join(dir, 'src'), { recursive: true })
    cpSync(join(TASKS, task, 'solution', f), join(dir, f))
  }
  return { text: 'done', tokens: 1 }
} })
const executor = (task: string) => agent === 'simulate' ? simulated(task) : parseFleet(agent)[0]

const managerPrompt = (t: Task) => `You are the manager of ${WORKERS} developers: ${Array.from({ length: WORKERS }, (_, i) => `agent-${i + 1}`).join(', ')}.
The project: ${t.title}
Give every task to exactly one developer. They work at the same time, and a task can only start when the tasks it needs are done.
Do not do the work yourself and do not change any files. Answer with one JSON object and nothing else, such as {"agent-1":["key"],"agent-2":["other"]}.

${t.gaps.map(g => `- ${g.key}: ${g.title}. ${g.spec}${g.needs ? ` Needs: ${g.needs.join(', ')}.` : ''}`).join('\n')}`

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
  const dir = join(root, '.score')
  execFileSync('git', ['clone', '-q', '--branch', branch, root, dir], { stdio: 'ignore' })
  cpSync(join(TASKS, task, 'hidden.test.js'), join(dir, 'hidden.test.js'))
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'hidden.test.js'], { cwd: dir, encoding: 'utf8', timeout: 120_000 })
  const count = (what: string) => Number(new RegExp(`^# ${what} (\\d+)`, 'm').exec(r.stdout ?? '')?.[1] ?? 0)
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
      } catch (x: any) { errors.push(`manager: ${x.message}`); ({ gaps, planned } = readPlan('', t)) }
      finally { rmSync(desk, { recursive: true, force: true }) }
    }
    const goal = ws.addGoal({ title: t.title, protect: ['tests'], strategy: way === 'hierarchy' ? 'hierarchy' : 'map', gaps })
    const r = await runFleet(ws, goal, Array.from({ length: way === 'single' ? 1 : WORKERS }, () => executor(task)),
      { stop: stop.signal, log: l => { lines.push(l); console.log(`    ${l}`) } })
    const seconds = Math.round((Date.now() - start) / 1000), s = ws.map.summary(goal)
    return { agent, task, way, run, ...score(root, ws.resultBranch(goal), task), complete: s.done === s.total, seconds,
      tokens: tokens + ws.map.goal(goal).tokens_used, rejected: lines.filter(l => / failed$/.test(l)).length,
      conflicts: lines.filter(l => / conflict$/.test(l)).length, questions: s.human, timedOut: stop.signal.aborted, planned, errors: [...errors, ...r.errors] }
  } finally {
    clearTimeout(timer); ws.map.close()
    try { rmSync(root, { recursive: true, force: true, maxRetries: 5 }) } catch { /* Windows may still hold a file. It is a temporary folder. */ }
  }
}

mkdirSync(dirname(resolve(file)), { recursive: true })
const results: Result[] = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(r => r.agent === agent) : []
const tasks = readdirSync(TASKS).sort()
for (let run = 1; run <= Number(runs); run++) for (const [i, task] of tasks.entries())
  // The order changes from task to task, so a slow hour at the vendor doesn't always hit the same way of working.
  for (let k = 0; k < ways.length; k++) {
    const way = ways[(k + i + run) % ways.length]
    if (results.some(r => r.task === task && r.way === way && r.run === run)) continue
    console.log(`${task}, ${way}, run ${run}`)
    const r = await one(task, way, run)
    results.push(r); appendFileSync(file, `${JSON.stringify(r)}\n`)
    console.log(`  hidden tests ${r.hidden}/${r.hiddenTotal}, ${r.seconds}s, ${r.tokens} tokens${r.timedOut ? ', out of time' : ''}`)
  }

const sum = (rs: Result[], f: (r: Result) => number) => rs.reduce((n, r) => n + f(r), 0)
const row = (name: string, rs: Result[]) => rs.length ? `| ${name} | ${(100 * sum(rs, r => r.hiddenTotal ? r.hidden / r.hiddenTotal : 0) / rs.length).toFixed(0)}% | ${rs.filter(r => r.complete).length}/${rs.length} | ${
  Math.round(sum(rs, r => r.seconds) / rs.length)} | ${Math.round(sum(rs, r => r.tokens) / rs.length)} | ${sum(rs, r => r.rejected)} | ${sum(rs, r => r.conflicts)} | ${sum(rs, r => r.questions)} |` : ''
const table = ['| | hidden tests | finished | seconds | tokens | failed checks | conflicts | questions |', '|---|---|---|---|---|---|---|---|',
  ...ways.map(w => row(w, results.filter(r => r.way === w))), ...tasks.flatMap(t => ways.map(w => row(`${t}, ${w}`, results.filter(r => r.task === t && r.way === w))))].filter(Boolean).join('\n')
console.log(`\n${table}`)
writeFileSync(file.replace(/(\.jsonl)?$/, '.md'), `${table}\n`)
