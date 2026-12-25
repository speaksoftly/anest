import { readFileSync } from 'node:fs'
import { csv } from './csv.js'
import { entries } from './entries.js'
import { bill } from './bill.js'
const [file, month, ...rest] = process.argv.slice(2), at = rest.indexOf('--tax'), c = n => (n / 100).toFixed(2)
try {
  let text; try { text = readFileSync(file, 'utf8') } catch { throw new Error('Cannot read ' + file) }
  const all = bill(entries(csv(text)), month, at < 0 ? 0 : Number(rest[at + 1]))
  if (!all.length) console.log('Nothing to invoice for ' + month)
  else { for (const b of all) console.log(`${b.client}: ${Math.floor(b.minutes / 60)}:${String(b.minutes % 60).padStart(2, '0')} h, net ${c(b.net)}, tax ${c(b.tax)}, total ${c(b.total)}`); console.log('Total: ' + c(all.reduce((s, b) => s + b.total, 0))) }
} catch (e) { console.error('Error: ' + e.message); process.exit(1) }
