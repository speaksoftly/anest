// node score.mjs <project folder>: the hidden cases of all three programs. Each program counts a third.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const by = {}
for (const task of ['python', 'unix', 'sql']) {
  const r = spawnSync(process.execPath, ['--no-warnings', fileURLToPath(new URL(`../${task}/score.mjs`, import.meta.url)), process.argv[2]], { encoding: 'utf8', timeout: 14 * 60_000, maxBuffer: 1 << 26 })
  const { pass, total } = JSON.parse(r.stdout.trim().split('\n').at(-1))
  by[task] = Number((pass / total * 100).toFixed(2))
}
console.log(JSON.stringify({ pass: Number((Object.values(by).reduce((n, x) => n + x, 0) / 3).toFixed(2)), total: 100, by }))
