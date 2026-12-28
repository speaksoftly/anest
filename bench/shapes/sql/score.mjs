// node score.mjs <project folder>: how many of the hidden queries it answers as SQLite does, by subject.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'
const [dir, only] = process.argv.slice(2), all = JSON.parse(readFileSync(new URL('hidden.json', import.meta.url), 'utf8'))
const near = (a, b) => Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => near(x, b[i]))
  : typeof a === 'number' && typeof b === 'number' ? a === b || Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b)) : a === b
if (only) {
  const { Database } = await import(pathToFileURL(resolve(dir, 'src/db.js')).href)
  for (const [i, c] of all[only].entries()) {
    let ok = false
    try { const db = new Database(); if (c.setup) db.exec(c.setup); try { const rows = db.exec(c.q); ok = !c.error && near(rows, c.rows) } catch (e) { ok = !!c.error && e instanceof Error } } catch {}
    console.log(`#${i} ${ok ? 1 : 0}`)
  }
} else {
  const by = {}
  let pass = 0, total = 0
  for (const k in all) {
    const r = spawnSync(process.execPath, ['--no-warnings', fileURLToPath(import.meta.url), dir, k], { encoding: 'utf8', timeout: 60_000 })
    const n = [...(r.stdout ?? '').matchAll(/^#\d+ 1$/gm)].length
    by[k] = `${n}/${all[k].length}`; pass += n; total += all[k].length
  }
  console.log(JSON.stringify({ pass, total, by }))
}
