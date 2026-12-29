// Applies the rules for teams in README.md: node bench/shapes/judge-teams.mjs [results.jsonl]
import { readFileSync } from 'node:fs'

const rows = readFileSync(process.argv[2] ?? new URL('../results/teams-claude-haiku.jsonl', import.meta.url), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(r => !r.void && r.task === 'big')
const mean = a => a.reduce((n, x) => n + x, 0) / a.length
const variance = a => a.length > 1 ? a.reduce((n, x) => n + (x - mean(a)) ** 2, 0) / (a.length - 1) : Infinity
// The published results keep only the score of each moment.
const at = (r, minutes) => { const c = [...r.curve].reverse().find(c => c.seconds <= minutes * 60 + 30); return c?.pass ?? c?.score?.pass ?? 0 }
const team = (way, agents) => {
  const runs = rows.filter(r => r.way === way && r.agents === agents), scores = runs.map(r => r.score.pass ?? 0)
  return { name: `${way} ${agents}`, runs: runs.length, scores, score: mean(scores), half: mean(runs.map(r => at(r, 15))), cost: mean(runs.map(r => r.cost)) }
}
const better = (a, b) => a.score - b.score >= 3 && a.score - b.score > 2 * Math.sqrt(variance(a.scores) / a.runs + variance(b.scores) / b.runs)
const [relay, divide, eight, many] = [team('relay', 1), team('divide', 8), team('board', 8), team('board', 32)]
for (const t of [relay, divide, eight, many]) console.log(`${t.name.padEnd(10)} ${t.runs} runs  ${t.score.toFixed(1).padStart(5)}  (${t.scores.map(s => s.toFixed(1)).join(', ')})  after 15 min ${t.half.toFixed(1)}  $${t.cost.toFixed(2)}`)
if ([relay, divide, eight, many].some(t => t.runs < 3)) console.log('\nNot enough runs yet: three of each are needed.')
else {
  console.log(`\n8 agents around a board ${better(eight, relay) && better(eight, divide) ? 'are better than both others: they go into Anest for large work' : 'are not better than both others: they stay out'}`)
  console.log(`32 agents ${better(many, eight) ? 'are better than 8' : better(eight, many) ? 'are worse than 8' : 'are not better than 8'}`)
}
