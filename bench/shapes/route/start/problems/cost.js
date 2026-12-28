// Runs src/solve.js on every problem here and prints what its plans cost.
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export function cost(problem, plan) {
  const { capacity, depot, stops } = problem, seen = new Set()
  let sum = 0
  for (const route of plan.routes) {
    let load = 0, at = depot
    for (const i of route) {
      if (!Number.isInteger(i) || !stops[i] || seen.has(i)) throw new Error(`Stop ${i} is wrong or there twice`)
      seen.add(i); load += stops[i][2]; sum += Math.hypot(stops[i][0] - at[0], stops[i][1] - at[1]); at = stops[i]
    }
    if (load > capacity) throw new Error('A route is too full')
    sum += Math.hypot(depot[0] - at[0], depot[1] - at[1])
  }
  if (seen.size !== stops.length) throw new Error('Stops are missing')
  return sum
}
export function solve(solver, file) {
  const text = readFileSync(file, 'utf8'), start = performance.now()
  const r = spawnSync(process.execPath, [solver], { input: text, encoding: 'utf8', timeout: 12_000, maxBuffer: 1 << 26 })
  const seconds = (performance.now() - start) / 1000
  try { if (seconds > 8.5) throw new Error('Too late'); return { cost: cost(JSON.parse(text), JSON.parse(r.stdout)), seconds } }
  catch (e) { return { error: `${e.message} ${(r.stderr ?? '').slice(0, 300)}`, seconds } }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const here = fileURLToPath(new URL('.', import.meta.url))
  let sum = 0
  for (const f of readdirSync(here).filter(f => f.endsWith('.json')).sort()) {
    const r = solve(fileURLToPath(new URL('../src/solve.js', import.meta.url)), here + f)
    sum += r.cost ?? NaN
    console.log(`${f}: ${r.error ?? r.cost.toFixed(1)} in ${r.seconds.toFixed(1)}s`)
  }
  console.log(`sum: ${sum.toFixed(1)}`)
}
