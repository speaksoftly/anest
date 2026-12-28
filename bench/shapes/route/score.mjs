// node score.mjs <project folder>: what the plans for the hidden problems cost. null is a plan that is wrong or too late.
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { solve } from './start/problems/cost.js'
const costs = Array.from({ length: 10 }, (_, i) => solve(resolve(process.argv[2], 'src/solve.js'), fileURLToPath(new URL(`hidden/${i + 1}.json`, import.meta.url))).cost ?? null)
console.log(JSON.stringify({ costs }))
