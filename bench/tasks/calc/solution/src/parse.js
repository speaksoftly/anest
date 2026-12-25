export function parse(ts) {
  let i = 0
  const is = v => ts[i]?.type === 'op' && ts[i].value === v, no = () => { throw new Error(ts[i] ? `Unexpected "${ts[i].value}"` : 'Unexpected end') }
  const eat = v => { if (!is(v)) no(); i++ }
  const sum = () => { let l = mul(); while (is('+') || is('-')) l = { op: ts[i++].value, left: l, right: mul() }; return l }
  const mul = () => { let l = neg(); while (is('*') || is('/')) l = { op: ts[i++].value, left: l, right: neg() }; return l }
  const neg = () => { if (is('-')) { i++; return { neg: neg() } } return pow() }
  const pow = () => { const l = atom(); if (is('^')) { i++; return { op: '^', left: l, right: neg() } } return l }
  const atom = () => {
    const t = ts[i]
    if (t?.type === 'number') { i++; return { num: t.value } }
    if (t?.type === 'name') { i++; if (!is('(')) return { name: t.value }; i++; const args = []; if (!is(')')) { args.push(sum()); while (is(',')) { i++; args.push(sum()) } } eat(')'); return { call: t.value, args } }
    if (is('(')) { i++; const n = sum(); eat(')'); return n }
    no()
  }
  const n = sum(); if (i < ts.length) no(); return n
}
