import { tokens } from './tokens.js'
import { parse } from './parse.js'
import { evaluate } from './evaluate.js'
const [x, ...v] = process.argv.slice(2)
if (!x) { console.error('Usage: calc <expression> [name=value ...]'); process.exit(2) }
try { console.log(String(Number(evaluate(parse(tokens(x)), Object.fromEntries(v.map(p => { const [k, w] = p.split('='); return [k, Number(w)] }))).toPrecision(10)) + 0)) } catch (e) { console.error('Error: ' + e.message); process.exit(1) }
