import { readFileSync } from 'node:fs'
import { read, write } from './csv.js'
import { format } from './numfmt.js'
import { toMarkdown } from './markdown.js'
import { expandRange, formatRef, parseRef } from './refs.js'
import { Sheet } from './sheet.js'
const USAGE = 'Usage: calcsheet <file.csv> [--set <cell>=<input>]... [--format <range>=<pattern>]... [--markdown]'
const [file, ...rest] = process.argv.slice(2), sets = [], formats = new Map()
let markdown = false
const usage = () => { console.error(USAGE); process.exit(2) }
if (!file || file.startsWith('--')) usage()
try {
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--markdown') { markdown = true; continue }
    const m = /^([^=]+)=(.*)$/s.exec(rest[i + 1] ?? '')
    if (!m || !['--set', '--format'].includes(rest[i])) usage()
    if (rest[i++] === '--set') sets.push([m[1], m[2]])
    else for (const r of m[1].includes(':') ? expandRange(m[1]) : [formatRef(parseRef(m[1]))]) formats.set(r, m[2])
  }
  let text
  try { text = readFileSync(file, 'utf8') } catch { throw new Error(`Can't read ${file}`) }
  const s = new Sheet()
  s.setAll([...read(text).flatMap((r, row) => r.map((v, col) => [formatRef({ col, row }), v])), ...sets])
  const used = s.refs().map(parseRef), rows = Math.max(0, ...used.map(r => r.row + 1)), cols = Math.max(0, ...used.map(r => r.col + 1))
  const out = Array.from({ length: rows }, (_, row) => Array.from({ length: cols }, (_, col) => { const r = formatRef({ col, row }); return format(s.get(r), formats.get(r)) }))
  process.stdout.write(markdown ? (out.length ? toMarkdown(out) + '\n' : '') : write(out))
} catch (e) { console.error(`Error: ${e.message}`); process.exit(1) }
