const V = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/
export function parse(text) {
  const m = V.exec(text)
  if (!m || m[4]?.split('.').some(p => /^0\d+$/.test(p))) throw new Error(`Bad version "${text}"`)
  return { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] ? m[4].split('.').map(p => /^\d+$/.test(p) ? +p : p) : [] }
}
function cmp(a, b) {
  for (const k of ['major', 'minor', 'patch']) if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1
  if (!a.pre.length || !b.pre.length) return Math.sign(b.pre.length - a.pre.length)
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i], y = b.pre[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    if (x === y) continue
    if (typeof x !== typeof y) return typeof x === 'number' ? -1 : 1
    return x < y ? -1 : 1
  }
  return 0
}
export const compare = (a, b) => cmp(parse(a), parse(b))
const P = /^(\^|~|>=|<=|>|<|=)?(\d+|[xX*])?(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z.-]+))?$/
const at = (major, minor = 0, patch = 0, pre = []) => ({ major, minor, patch, pre })
function part(text) {
  const m = P.exec(text), bad = () => new Error(`Bad range "${text}"`)
  if (!m || !text) throw bad()
  const [a, b, c] = [m[2], m[3], m[4]].map(n => n === undefined || /[xX*]/.test(n) ? null : +n)
  if (m[5] && (a === null || b === null || c === null)) throw bad()
  if (m[2] === undefined) throw bad()
  return { op: m[1] ?? '', a, b, c, pre: m[5] ? parse(`0.0.0-${m[5]}`).pre : [] }
}
const low = p => at(p.a ?? 0, p.b ?? 0, p.c ?? 0, p.pre)
/** The first version after everything a partial version covers. */
const after = p => p.a === null ? null : p.b === null ? at(p.a + 1) : p.c === null ? at(p.a, p.b + 1) : null
const lt = v => ['<', v], ge = v => ['>=', v]
function expand(text) {
  const p = part(text), end = after(p), whole = p.a !== null && !end
  if (p.a === null) return p.op === '<' || p.op === '>' ? [lt(at(0, 0, 0, [0]))] : []
  switch (p.op) {
    case '^': return [ge(low(p)), lt(p.a || p.b === null ? at(p.a + 1) : p.b || p.c === null ? at(0, p.b + 1) : at(0, 0, p.c + 1))]
    case '~': return [ge(low(p)), lt(p.b === null ? at(p.a + 1) : at(p.a, p.b + 1))]
    case '>=': return [ge(low(p))]
    case '<': return [lt(low(p))]
    case '>': return [whole ? ['>', low(p)] : ge(end)]
    case '<=': return [whole ? ['<=', low(p)] : lt(end)]
    default: return whole ? [['=', low(p)]] : [ge(low(p)), lt(end)]
  }
}
function set(text) {
  const h = /^\s*(\S+)\s+-\s+(\S+)\s*$/.exec(text)
  if (h) return [...expand(`>=${h[1]}`), ...expand(`<=${h[2]}`)]
  return text.trim().replace(/(\^|~|>=|<=|>|<|=)\s+/g, '$1').split(/\s+/).filter(Boolean).flatMap(expand)
}
const OPS = { '<': n => n < 0, '<=': n => n <= 0, '>': n => n > 0, '>=': n => n >= 0, '=': n => n === 0 }
export function satisfies(version, range) {
  const v = parse(version)
  return range.split('||').map(set).some(cs => cs.every(([op, w]) => OPS[op](cmp(v, w)))
    && (!v.pre.length || cs.some(([, w]) => w.pre.length && w.major === v.major && w.minor === v.minor && w.patch === v.patch)))
}
