// node score.mjs <project folder>: how many hidden calls give what Python gives, by module.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
const [dir, only, show] = process.argv.slice(2), all = JSON.parse(readFileSync(new URL('hidden.json', import.meta.url), 'utf8'))
const same = (a, b) => typeof a === 'number' && typeof b === 'number' ? a === b || Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b))
  : Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => same(x, b[i]))
  : a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b) ? Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => k in b && same(a[k], b[k])) : a === b
if (only) {
  const { call } = await import(pathToFileURL(resolve(dir, 'src/py.js')).href)
  for (const [i, c] of all[only].entries()) {
    let ok = false, got
    try { got = await call(c.name, structuredClone(c.args), structuredClone(c.kwargs)); ok = !c.error && same(got ?? null, c.result) } catch (e) { got = e?.name; ok = !!c.error && e?.name === c.error }
    console.log(`#${i} ${ok ? 1 : 0}`); if (show && !ok) console.log(JSON.stringify({ got, ...c }))
  }
  process.exit()
}
const by = {}
let pass = 0, total = 0
for (const k in all) {
  const r = spawnSync(process.execPath, ['--no-warnings', fileURLToPath(import.meta.url), dir, k], { encoding: 'utf8', timeout: 60_000, maxBuffer: 1 << 26 })
  const n = [...(r.stdout ?? '').matchAll(/^#\d+ 1$/gm)].length
  by[k] = `${n}/${all[k].length}`; pass += n; total += all[k].length
}
console.log(JSON.stringify({ pass, total, by }))
