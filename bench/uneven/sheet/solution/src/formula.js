const TOKEN = /\s*(?:(\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)|"((?:[^"]|"")*)"|(\$?[A-Za-z]{1,3}\$?[1-9]\d*)(?![\w.(])|([A-Za-z][\w.]*)|(<>|<=|>=|[-+*/^&=<>(),:%]))/y
function tokens(text) {
  const out = []
  for (TOKEN.lastIndex = 0; text.slice(TOKEN.lastIndex).trim();) {
    const at = TOKEN.lastIndex, m = TOKEN.exec(text)
    if (!m) throw new Error(`Can't read the formula at ${at}`)
    if (m[1] !== undefined) out.push({ node: { type: 'number', value: Number(m[1]) } })
    else if (m[2] !== undefined) out.push({ node: { type: 'text', value: m[2].replaceAll('""', '"') } })
    else if (m[3]) out.push({ ref: m[3].replaceAll('$', '').toUpperCase() })
    else if (m[4]) out.push({ name: m[4].toUpperCase() })
    else out.push({ op: m[5] })
  }
  return out
}
const LEVELS = [['=', '<>', '<', '<=', '>', '>='], ['&'], ['+', '-'], ['*', '/'], ['^']]
export function parse(text) {
  const ts = tokens(text); let i = 0
  const is = (...ops) => ts[i]?.op !== undefined && ops.includes(ts[i].op), take = (...ops) => is(...ops) ? ts[i++].op : null
  const fail = () => { throw new Error(i < ts.length ? 'Unexpected part in the formula' : 'The formula stops too early') }
  const must = op => take(op) ?? fail()
  function level(n) {
    if (n === LEVELS.length) return unary()
    let left = level(n + 1)
    for (let op; (op = take(...LEVELS[n]));) left = { type: 'binary', op, left, right: level(n + 1) }
    return left
  }
  function unary() {
    const op = take('-', '+')
    if (op) return { type: 'unary', op, arg: unary() }
    let node = atom()
    while (take('%')) node = { type: 'percent', arg: node }
    return node
  }
  function atom() {
    if (take('(')) { const node = level(0); must(')'); return node }
    const t = ts[i++]
    if (t?.node) return t.node
    if (t?.ref) {
      if (!take(':')) return { type: 'ref', ref: t.ref }
      const to = ts[i++]
      return to?.ref ? { type: 'range', from: t.ref, to: to.ref } : (i--, fail())
    }
    if (t?.name && take('(')) {
      const args = []
      if (!take(')')) { do args.push(level(0)); while (take(',')); must(')') }
      return { type: 'call', name: t.name, args }
    }
    if (t?.name === 'TRUE' || t?.name === 'FALSE') return { type: 'bool', value: t.name === 'TRUE' }
    i--; return fail()
  }
  const node = level(0)
  return i < ts.length ? fail() : node
}
export function references(node) {
  const out = new Set()
  const visit = n => {
    if (n.type === 'ref') out.add(n.ref)
    if (n.type === 'range') out.add(`${n.from}:${n.to}`)
    for (const c of [n.left, n.right, n.arg, ...n.args ?? []]) if (c) visit(c)
  }
  visit(node)
  return [...out]
}
