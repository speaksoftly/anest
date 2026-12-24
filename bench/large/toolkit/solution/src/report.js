import { readFileSync } from 'node:fs'
import { parseCsv, toCsv } from './csv.js'
import { query } from './query.js'
import { table } from './table.js'
import { render } from './template.js'
const USAGE = 'Usage: report <file.csv> [--query "<text>"] [--format table|csv|json] [--template <file>]'
const [file, ...rest] = process.argv.slice(2), o = {}
const usage = () => { console.error(USAGE); process.exit(2) }
if (!file || file.startsWith('--') || rest.length % 2) usage()
for (let i = 0; i < rest.length; i += 2) { if (!['--query', '--format', '--template'].includes(rest[i])) usage(); o[rest[i].slice(2)] = rest[i + 1] }
if (o.format && !['table', 'csv', 'json'].includes(o.format)) usage()
if (o.format && o.template) usage()
try {
  const typed = v => v === '' ? null : /^-?(0|[1-9]\d*)(\.\d+)?$/.test(v) ? Number(v) : v === 'true' ? true : v === 'false' ? false : v
  const read = f => { try { return readFileSync(f, 'utf8') } catch { throw new Error(`Can't read ${f}`) } }
  const records = parseCsv(read(file), { header: true }).map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typed(v)])))
  const rows = query(records, o.query ?? 'select *')
  if (o.template) process.stdout.write(render(read(o.template), { rows, count: rows.length }))
  else if (o.format === 'json') console.log(JSON.stringify(rows, null, 2))
  else if (o.format === 'csv') { const names = Object.keys(rows[0] ?? {}); console.log(toCsv([names, ...rows.map(r => names.map(n => r[n]))])) }
  else console.log(rows.length ? table(rows) : 'No rows')
} catch (e) { console.error(`Error: ${e.message}`); process.exit(1) }
