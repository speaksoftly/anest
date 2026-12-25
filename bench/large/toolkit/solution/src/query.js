const WORDS = new Set('select as where and or not order by asc desc limit is null true false like in'.split(' '))
function tokens(text) {
  const out = [], re = /\s*(?:('(?:[^']|'')*')|(-?\d+(?:\.\d+)?)|([A-Za-z_]\w*(?:\.\w+)*)|(<=|>=|!=|[<>=(),*]))/y
  let at = 0
  while (text.slice(at).trim()) {
    re.lastIndex = at
    const m = re.exec(text)
    if (!m) throw new Error(`Unexpected "${text.slice(at).trim()[0]}"`)
    at = re.lastIndex
    const low = m[3]?.toLowerCase()
    out.push(m[1] ? { value: m[1].slice(1, -1).replaceAll("''", "'"), text: m[1] } : m[2] ? { value: +m[2], text: m[2] } : m[3] ? WORDS.has(low) ? { word: low, text: m[3] } : { field: m[3], text: m[3] } : { word: m[4], text: m[4] })
  }
  return out
}
const get = (r, path) => { let v = r; for (const k of path.split('.')) v = v !== null && typeof v === 'object' && Object.hasOwn(v, k) ? v[k] : null; return v ?? null }
const rank = v => v === null ? 0 : typeof v === 'number' ? 1 : typeof v === 'string' ? 2 : 3
const order = (a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0)
export function query(records, text) {
  const ts = tokens(text); let i = 0
  const peek = (...w) => ts[i]?.word !== undefined && w.includes(ts[i].word), take = (...w) => peek(...w) ? ts[i++].word : null
  const stop = () => { throw new Error(ts[i] ? `Unexpected "${ts[i].text}"` : 'Unexpected end') }
  const must = w => take(w) ?? stop(), field = () => ts[i]?.field !== undefined ? ts[i++].field : stop()
  const literal = () => { if (ts[i]?.value !== undefined) return ts[i++].value; if (take('true')) return true; if (take('false')) return false; if (take('null')) return null; return stop() }
  const either = () => { let l = both(); while (take('or')) { const a = l, b = both(); l = r => a(r) || b(r) } return l }
  const both = () => { let l = not(); while (take('and')) { const a = l, b = not(); l = r => a(r) && b(r) } return l }
  const not = () => { if (take('not')) { const x = not(); return r => !x(r) } if (take('(')) { const x = either(); must(')'); return x } return compare() }
  function compare() {
    const f = field()
    if (take('is')) { const no = take('not'); must('null'); return r => (get(r, f) === null) !== !!no }
    if (take('in')) { must('('); const all = [literal()]; while (take(',')) all.push(literal()); must(')'); return r => all.includes(get(r, f)) }
    if (take('like')) {
      const p = literal(); const re = new RegExp(`^${String(p).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll('%', '.*').replaceAll('_', '.')}$`, 'isu')
      return r => { const v = get(r, f); return typeof v === 'string' && re.test(v) }
    }
    const op = take('=', '!=', '<', '<=', '>', '>=')
    if (!op) return r => { const v = get(r, f); return !!v }
    const w = literal()
    return r => { const v = get(r, f); if (op === '=') return v === w; if (op === '!=') return v !== w; if (v === null || typeof v !== typeof w) return false
      return op === '<' ? v < w : op === '<=' ? v <= w : op === '>' ? v > w : v >= w }
  }
  must('select')
  let columns = null
  if (!take('*')) { columns = []; do { const f = field(); columns.push([f, take('as') ? field() : f]) } while (take(',')) }
  const keep = take('where') ? either() : () => true, by = []
  if (take('order')) { must('by'); do { const f = field(); by.push([f, take('asc', 'desc') === 'desc' ? -1 : 1]) } while (take(',')) }
  let limit = Infinity
  if (take('limit')) { const n = ts[i]?.value; if (!Number.isInteger(n) || n < 0) stop(); limit = n; i++ }
  if (i < ts.length) stop()
  return records.filter(keep).sort((a, b) => { for (const [f, d] of by) { const c = order(get(a, f), get(b, f)); if (c) return c * d } return 0 }).slice(0, limit)
    .map(r => columns ? Object.fromEntries(columns.map(([f, n]) => [n, get(r, f)])) : r)
}
