const err = error => ({ error }), VALUE = err('#VALUE!'), isErr = v => v !== null && typeof v === 'object' && !Array.isArray(v)
export function toNumber(v) {
  if (typeof v === 'number') return v
  if (typeof v === 'boolean') return Number(v)
  if (v === null) return 0
  if (typeof v === 'string' && /^\s*[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?\s*$/i.test(v)) return Number(v)
  return VALUE
}
export const toText = v => v === null ? '' : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v)
const flat = args => args.flat()
/** Numbers of the arguments: a range gives only its numbers, a single value is converted. */
function numbers(args) {
  const out = []
  for (const a of args) {
    if (Array.isArray(a)) { out.push(...a.filter(v => typeof v === 'number')); continue }
    const n = toNumber(a)
    if (isErr(n)) return n
    out.push(n)
  }
  return out
}
const overNumbers = f => (...args) => { const n = numbers(args); return isErr(n) ? n : f(n) }
const sum = ns => ns.reduce((a, b) => a + b, 0)
/** One value per argument, converted by the letters in kinds: n number, t text. */
const single = (kinds, least, f) => {
  const g = (...args) => {
    const out = []
    for (const [i, a] of args.entries()) { if (Array.isArray(a)) return VALUE; const v = kinds[i] === 'n' ? toNumber(a) : toText(a); if (isErr(v)) return v; out.push(v) }
    return f(...out)
  }
  return Object.assign(g, { least, most: kinds.length })
}
export function roundTo(x, digits) {
  if (!Number.isFinite(x)) return x
  const shift = (n, d) => { const [m, e = '0'] = String(n).split('e'); return Number(`${m}e${Number(e) + d}`) }
  return Math.sign(x) * shift(Math.round(shift(Math.abs(x), digits)), -digits) || 0
}
const logic = f => (...args) => {
  const out = []
  for (const a of args) {
    if (Array.isArray(a)) { out.push(...a.filter(v => typeof v === 'number' || typeof v === 'boolean').map(Boolean)); continue }
    if (typeof a === 'string') return VALUE
    if (a !== null) out.push(Boolean(a))
  }
  return out.length ? f(out) : VALUE
}
function matcher(criterion) {
  const [, op, rest] = typeof criterion === 'string' ? /^(<>|<=|>=|<|>|=)?(.*)$/s.exec(criterion) : [null, undefined, criterion]
  const n = typeof rest === 'string' && rest.trim() === '' ? VALUE : toNumber(typeof rest === 'string' ? rest : rest), num = typeof rest !== 'boolean' && !isErr(n)
  const same = v => num ? v === n : typeof rest === 'boolean' ? v === rest : typeof v === 'string' ? v.toLowerCase() === toText(rest).toLowerCase() : v === null && rest === ''
  if (!op || op === '=') return same
  if (op === '<>') return v => !same(v)
  const cmp = { '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b }[op]
  return v => num ? typeof v === 'number' && cmp(v, n) : typeof v === 'string' && cmp(v.toLowerCase(), rest.toLowerCase())
}
const list = v => Array.isArray(v) ? v : [v], sized = (least, most, f) => Object.assign(f, { least, most })
const ALL = {
  SUM: overNumbers(sum), AVERAGE: overNumbers(n => n.length ? sum(n) / n.length : err('#DIV/0!')),
  MIN: overNumbers(n => n.length ? n.reduce((a, b) => Math.min(a, b)) : 0), MAX: overNumbers(n => n.length ? n.reduce((a, b) => Math.max(a, b)) : 0),
  COUNT: (...a) => flat(a).filter(v => typeof v === 'number').length, COUNTA: (...a) => flat(a).filter(v => v !== null).length,
  ROUND: single('nn', 1, (x, d = 0) => roundTo(x, Math.trunc(d))), ABS: single('n', 1, Math.abs),
  MOD: single('nn', 2, (a, b) => b === 0 ? err('#DIV/0!') : a - b * Math.floor(a / b)),
  LEN: single('t', 1, t => t.length), UPPER: single('t', 1, t => t.toUpperCase()), LOWER: single('t', 1, t => t.toLowerCase()),
  TRIM: single('t', 1, t => t.replace(/ +/g, ' ').replace(/^ | $/g, '')),
  LEFT: single('tn', 1, (t, n = 1) => n < 0 ? VALUE : t.slice(0, n)), RIGHT: single('tn', 1, (t, n = 1) => n < 0 ? VALUE : t.slice(Math.max(0, t.length - Math.trunc(n)))),
  MID: single('tnn', 3, (t, s, n) => s < 1 || n < 0 ? VALUE : t.slice(Math.trunc(s) - 1, Math.trunc(s) - 1 + Math.trunc(n))),
  CONCAT: (...a) => flat(a).map(toText).join(''),
  AND: logic(v => v.every(Boolean)), OR: logic(v => v.some(Boolean)),
  NOT: sized(1, 1, v => { const n = Array.isArray(v) || typeof v === 'string' ? VALUE : toNumber(v); return isErr(n) ? n : !n }),
  COUNTIF: sized(2, 2, (r, c) => list(r).filter(matcher(c)).length),
  SUMIF: sized(2, 3, (r, c, s = r) => { const fits = matcher(c), t = list(s); return sum(list(r).map((v, i) => fits(v) && typeof t[i] === 'number' ? t[i] : 0)) }),
}
export function call(name, args) {
  const f = Object.hasOwn(ALL, name) && ALL[name]
  if (!f) return err('#NAME?')
  const first = flat(args).find(isErr)
  if (first) return first
  if (args.length < (f.least ?? 1) || args.length > (f.most ?? Infinity)) return VALUE
  return f(...args)
}
