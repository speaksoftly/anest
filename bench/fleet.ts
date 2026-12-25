// Simulated agents against the real map: how many can one computer schedule? No models, no Git.
// Each agent claims, renews, records, then submits, with random crashes and failed checks.
// usage: node bench/fleet.ts [agents] [gaps] [seconds of simulated work per gap]
// MAPS=4 splits agents and gaps over four maps, each with its own process, as separate goals would be.
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GoalMap } from '../src/map.ts'

const [agents, gaps, work] = [process.argv[2] ?? 10_000, process.argv[3] ?? 30_000, process.argv[4] ?? 600].map(Number)
const maps = Number(process.env.MAPS ?? 1)
if (maps > 1) {
  const outs = await Promise.all(Array.from({ length: maps }, () => new Promise<string>((ok, bad) => {
    let out = ''
    spawn(process.execPath, [fileURLToPath(import.meta.url), ...[agents / maps, gaps / maps].map(n => String(Math.ceil(n))), String(work)],
      { env: { ...process.env, MAPS: '1' }, stdio: ['ignore', 'pipe', 'inherit'] })
      .on('close', code => code ? bad(new Error(out)) : ok(out)).stdout.on('data', d => { out += d })
  })))
  const sum = (what: RegExp) => outs.reduce((n, o) => n + Number(what.exec(o)![1]), 0)
  console.log(outs[0])
  console.log(`${maps} maps together: ${sum(/(\d+) done/)} done, peak ${sum(/peak (\d+)/)} working, ${sum(/(\d+) operations/)} operations/s`)
  process.exit()
}
const dir = mkdtempSync(join(tmpdir(), 'anest-bench-'))
let clock = 1_700_000_000_000 // simulated time, so a run doesn't wait for the work itself
const map = new GoalMap(join(dir, 'map.db'), () => clock)
let seed = 42
const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31

const layers = 6, per = Math.ceil(gaps / layers)
const plan = Array.from({ length: gaps }, (_, i) => ({ key: `g${i}`, title: `Gap ${i}`, check: 'true', region: `r${i % 100}`,
  needs: i >= per && random() < 0.5 ? [`g${i - per}`] : [] }))
const t0 = performance.now()
const goal = map.addGoal({ title: 'Bench', gaps: plan, maxGaps: gaps * 2 })
const loaded = performance.now() - t0

const times: Record<string, number[]> = {}
const timed = <T>(name: string, fn: () => T): T => { const t = performance.now(); try { return fn() } finally { (times[name] ??= []).push(performance.now() - t) } }

// A heap of what each agent does next, in simulated time.
type Job = { at: number; agent: number; claim?: string; step: number; first?: boolean }
const idle: number[] = []
let looking = false
const heap: Job[] = []
const push = (j: Job) => { heap.push(j); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p].at <= heap[i].at) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p } }
const pop = () => { const top = heap[0], last = heap.pop()!; if (heap.length) { heap[0] = last; for (let i = 0;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1].at < heap[c].at) c++; if (heap[i].at <= heap[c].at) break; [heap[c], heap[i]] = [heap[i], heap[c]]; i = c } } return top }
for (let i = 0; i < agents; i++) push({ at: clock + random() * 1000, agent: i, step: 0 })

let peak = 0, active = 0, crashes = 0, lost = 0, done = 0, wall = performance.now()
const start = clock, limit = Number(process.env.BENCH_SECONDS ?? 90) * 1000
while (heap.length && done < gaps && performance.now() - wall < limit) {
  const j = pop(); clock = Math.max(clock, j.at)
  const later = (s: number) => clock + s * 1000 * (0.5 + random())
  if (!j.claim) {
    const c = timed('claim', () => map.claim(goal, `a${j.agent}`, '', 'sim'))
    // As in a real fleet, idle agents stand in line and only the first looks again.
    if (!c) { idle.push(j.agent); if (j.first) looking = false; if (!looking) { looking = true; push({ at: clock + 1000, agent: idle.pop()!, step: 0, first: true }) } continue }
    if (j.first) { looking = idle.length > 0; if (looking) push({ at: clock, agent: idle.pop()!, step: 0, first: true }) }
    peak = Math.max(peak, ++active)
    push({ at: later(work / 2), agent: j.agent, claim: c.attempt.id, step: 1 })
  } else if (j.step === 1) {
    if (random() < 0.02) { crashes++; active--; push({ at: later(60), agent: j.agent, step: 0 }); continue }
    try {
      timed('renew', () => map.renew(j.claim!))
      if (random() < 0.3) timed('remember', () => map.remember(j.claim!, `Fact from ${j.agent}`))
      push({ ...j, at: later(work / 2), step: 2 })
    } catch { lost++; active--; push({ at: later(1), agent: j.agent, step: 0 }) }
  } else {
    try {
      if (random() < 0.1) { timed('fail', () => map.fail(j.claim!, 'red')); push({ ...j, at: later(work / 4) }); continue }
      timed('accept', () => map.accept(j.claim!, '', () => true)); done++
    } catch { lost++ }
    active--; push({ at: later(1), agent: j.agent, step: 0 })
  }
}
wall = performance.now() - wall
const p = (a: number[], q: number) => a.sort((x, y) => x - y)[Math.floor(a.length * q)] ?? 0
const ops = Object.values(times).reduce((n, a) => n + a.length, 0)
const s = map.summary(goal)
console.log(`${agents} agents, ${gaps} gaps, loaded in ${(loaded / 1000).toFixed(1)}s`)
console.log(`${s.done} done, ${s.human} for the owner, peak ${peak} working, ${crashes} crashes, ${lost} lost claims`)
console.log(`simulated ${((clock - start) / 60_000).toFixed(1)} minutes in ${(wall / 1000).toFixed(1)}s, ${Math.round(ops / wall * 1000)} operations/s`)
for (const [k, a] of Object.entries(times)) console.log(`  ${k.padEnd(9)} ${String(a.length).padStart(7)}x  median ${p(a, 0.5).toFixed(2)}ms  p99 ${p(a, 0.99).toFixed(2)}ms  max ${p(a, 0.9999).toFixed(1)}ms`)
const doubled = map.gaps(goal).filter(g => map.attempts(g.id).filter(a => a.status === 'accepted').length > 1 || g.active < 0).length
console.log(`gaps accepted twice or miscounted: ${doubled}`)
map.close(); rmSync(dir, { recursive: true, force: true })
if (doubled) process.exitCode = 1
