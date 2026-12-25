// One goal on one or several maps, with real Git and real checks but simulated agents: how many pieces
// a second can one computer check and merge?
// usage: node bench/areas.ts [maps] [processes] [agents] [gaps] [seconds of work per gap] [lines per file of 500 files]
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runFleet, type Executor } from '../src/runner.ts'
import { Workspace } from '../src/workspace.ts'

if (process.argv[2] === 'fleet') {
  const [root, goal, name, agents, work] = process.argv.slice(3), ws = new Workspace(root)
  const agent: Executor = { name: 'sim', route: '', async run(prompt, dir) {
    await new Promise(r => setTimeout(r, Number(work) * 1000 * (0.5 + Math.random())))
    writeFileSync(join(dir, /^It is done when this passes there: test -f (\S+)/m.exec(prompt)![1]), '')
    return { text: '', tokens: 1 }
  } }
  const r = await runFleet(ws, goal, Array.from({ length: Number(agents) }, () => agent), { name, idleMs: 300 })
  if (r.errors.length) console.log([...new Set(r.errors)].slice(0, 3))
  process.exit()
}
const [maps, processes, agents, gaps, work] = [process.argv[2] ?? 4, process.argv[3] ?? 4, process.argv[4] ?? 100, process.argv[5] ?? 400, process.argv[6] ?? 5].map(Number)
const root = mkdtempSync(join(tmpdir(), 'anest-areas-'))
const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: root, encoding: 'utf8' }).trim()
git('init', '-q', '-b', 'main')
for (let i = 0; i < 500; i++) writeFileSync(join(root, `f${i}.txt`), 'x\n'.repeat(50))
git('add', '-A'); git('commit', '-qm', 'start')
const ws = new Workspace(root)
// Every fifth gap builds on another one, which may be on another map.
const goal = ws.addGoal({ title: 'Bench', maps, gaps: Array.from({ length: gaps }, (_, i) => ({ key: `g${i}`, title: `g${i}`, check: `test -f out${i}`, needs: i % 5 === 4 ? [`g${(i * 7) % (i - 3)}`] : [] })) })
const start = performance.now(), marks: string[] = []
const watch = setInterval(() => marks.push(`${Math.round((performance.now() - start) / 1000)}s: ${ws.map.summary(goal).done}`), 5000)
await Promise.all(Array.from({ length: processes }, (_, i) => new Promise(done => spawn(process.execPath,
  ['--disable-warning=ExperimentalWarning', fileURLToPath(import.meta.url), 'fleet', root, goal, `p${i}`, String(Math.ceil(agents / processes)), String(work)], { stdio: 'inherit' }).on('close', done))))
clearInterval(watch)
const seconds = (performance.now() - start) / 1000, s = ws.map.summary(goal)
const there = git('ls-tree', '--name-only', ws.resultBranch(goal)).split('\n').filter(f => f.startsWith('out')).length
console.log(`${maps} maps, ${processes} processes, ${agents} agents: ${s.done}/${s.total} done, ${there} in the result, owed ${s.owed}, ${seconds.toFixed(1)}s, ${(s.done / seconds).toFixed(1)} a second (${marks.join(', ')})`)
ws.map.close(); rmSync(root, { recursive: true, force: true })
if (there !== gaps || s.owed) process.exitCode = 1
