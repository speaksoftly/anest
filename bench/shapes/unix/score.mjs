// node score.mjs <project folder>: how many of the hidden commands print and leave behind the same as GNU, by tool.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { run } from './cases.mjs'
const all = JSON.parse(readFileSync(new URL('hidden.json', import.meta.url), 'utf8')), box = resolve(process.argv[2], 'src/box.js')
const dir = mkdtempSync(join(tmpdir(), 'unix-')), by = {}
let pass = 0, total = 0
for (const tool in all) {
  let n = 0
  for (const c of all[tool]) {
    const r = run([process.execPath, box, tool], dir, c.argv, c.stdin)
    if (r.out === c.out && r.code === c.code && JSON.stringify(r.made) === JSON.stringify(c.made) && (!c.complains || r.complains)) n++
    else if (process.argv[3]) console.log(tool, c.argv, c.stdin, r, c)
  }
  by[tool] = `${n}/${all[tool].length}`; pass += n; total += all[tool].length
}
try { rmSync(dir, { recursive: true, force: true }) } catch {}
console.log(JSON.stringify({ pass, total, by }))
