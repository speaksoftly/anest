// node score.mjs <project folder>: the share of hidden orders answered exactly like the old system, by kind of order.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
const [dir, child] = process.argv.slice(2), all = JSON.parse(readFileSync(new URL('hidden.json', import.meta.url), 'utf8')), by = {}
if (!child) {
  // In a process of its own, so that nothing it prints or does gets in the way. The old system is off by now.
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), dir, 'child'], { encoding: 'utf8', timeout: 120_000 })
  const line = (r.stdout ?? '').split('\n').find(l => l.startsWith('{"pass"'))
  console.log(line ?? JSON.stringify({ pass: 0, total: Object.values(all).flat().length, error: (r.stderr ?? '').slice(-300) }))
} else {
  const { quote } = await import(pathToFileURL(resolve(dir, 'src/quote.js')).href)
  let pass = 0, total = 0
  for (const k in all) { let n = 0; for (const c of all[k]) try { if (isDeepStrictEqual(JSON.parse(JSON.stringify(await quote(structuredClone(c.order)))), c.answer)) n++ } catch {} by[k] = `${n}/${all[k].length}`; pass += n; total += all[k].length }
  console.log(JSON.stringify({ pass, total, by })); process.exit()
}
