const C = { pi: Math.PI, e: Math.E }, F = { sqrt: Math.sqrt, abs: Math.abs, min: Math.min, max: Math.max, round: (x, d = 0) => Math.round(x * 10 ** d) / 10 ** d }
export function evaluate(n, vars = {}) {
  const go = x => evaluate(x, vars)
  if ('num' in n) return n.num
  if ('name' in n) { for (const s of [vars, C]) if (Object.hasOwn(s, n.name)) return s[n.name]; throw new Error(`Unknown name "${n.name}"`) }
  if ('neg' in n) return -go(n.neg)
  if ('call' in n) { if (!Object.hasOwn(F, n.call)) throw new Error(`Unknown function "${n.call}"`); return F[n.call](...n.args.map(go)) }
  const a = go(n.left), b = go(n.right)
  if (n.op === '/' && b === 0) throw new Error('Division by zero')
  return n.op === '+' ? a + b : n.op === '-' ? a - b : n.op === '*' ? a * b : n.op === '/' ? a / b : a ** b
}
