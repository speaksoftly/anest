// Applies the rules in README.md to the published results: node bench/shapes/judge.mjs [results.jsonl]
import { readFileSync } from 'node:fs'

const file = process.argv[2] ?? new URL('../results/shapes-claude-sonnet.jsonl', import.meta.url)
const rows = readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(r => r.total && !r.void)
const mean = a => a.reduce((n, x) => n + x, 0) / a.length
const variance = a => a.length > 1 ? a.reduce((n, x) => n + (x - mean(a)) ** 2, 0) / (a.length - 1) : Infinity

/** One line for each way on a task, and the way that wins there. */
function judge(task, ways) {
  const list = ways.map(way => {
    const runs = rows.filter(r => r.task === task && r.way === way), scores = runs.map(r => r.score / r.total * 100)
    return { way, runs: runs.length, scores, score: mean(scores), seconds: mean(runs.map(r => r.seconds)), cost: mean(runs.map(r => r.cost)) }
  }).filter(w => w.runs)
  const better = (a, b) => a.score - b.score >= 2 && a.score - b.score > 2 * Math.sqrt(variance(a.scores) / a.runs + variance(b.scores) / b.runs)
  const equal = list.filter(w => !list.some(o => better(o, w)))
  const least = (what, from) => from.reduce((a, b) => b[what] < a[what] ? b : a)
  const cheapest = least('cost', equal), fast = equal.filter(w => w.seconds <= cheapest.seconds * 0.8 && w.cost <= cheapest.cost * 2)
  return { list, wins: fast.length ? least('seconds', fast) : cheapest }
}

const show = (task, ways) => {
  const { list, wins } = judge(task, ways)
  console.log(`\n${task}: ${wins.way} wins`)
  for (const w of list) console.log(`  ${w.way.padEnd(8)} ${w.score.toFixed(1).padStart(5)}%  (${w.scores.map(s => s.toFixed(1)).join(', ')})  ${Math.round(w.seconds)} s  $${w.cost.toFixed(2)}`)
}
for (const task of ['python', 'power', 'unix', 'legacy']) show(task, ['single', 'helpers', 'map', 'divide'])
console.log('\nDoes remembering matter?')
for (const task of ['python', 'unix']) show(task, ['divide', 'briefed'])
