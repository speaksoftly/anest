/** Digits of a number written out, without an exponent. */
function plain(n) {
  const [m, e = '0'] = String(n).split('e'), [i, f = ''] = m.split('.'), k = Number(e)
  if (k >= 0) return [i + f.padEnd(k, '0').slice(0, k), f.slice(k)]
  const all = i.padStart(1 - k, '0')
  return [all.slice(0, all.length + k), all.slice(all.length + k) + f]
}
function fixed(n, digits) {
  const [i, f] = plain(n)
  if (f.length <= digits) return [i.replace(/^0+(?=\d)/, ''), f.padEnd(digits, '0')]
  const up = f[digits] >= '5' ? 1n : 0n, all = String(BigInt(i + f.slice(0, digits)) + up).padStart(digits + 1, '0')
  return [all.slice(0, all.length - digits), digits ? all.slice(-digits) : '']
}
function split(pattern) {
  const out = ['']; let quoted = false
  for (const c of pattern) { if (c === '"') quoted = !quoted; if (c === ';' && !quoted) out.push(''); else out[out.length - 1] += c }
  return out
}
export function format(value, pattern = 'General') {
  if (value === null) return ''
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  if (typeof value !== 'number') return typeof value === 'string' ? value : value.error
  if (pattern === 'General') return String(Number(value.toPrecision(12)))
  const [plus, minus, zero] = split(pattern)
  const section = value < 0 && minus !== undefined ? minus : value === 0 && zero !== undefined ? zero : plus
  const parts = section.match(/"[^"]*"|[#0][#0,]*(?:\.[#0]*)?|\.[#0]+|./gs) ?? []
  const at = parts.findIndex(p => /^[#0.]/.test(p) && /[#0]/.test(p)), percent = parts.includes('%')
  const lit = p => p[0] === '"' ? p.slice(1, -1) : p
  if (at < 0) return parts.map(lit).join('')
  const [whole, dec = ''] = parts[at].split('.')
  let n = Math.abs(value)
  if (percent) { const [m, e = '0'] = String(n).split('e'); n = Number(`${m}e${Number(e) + 2}`) }
  let [i, f] = fixed(n, dec.length)
  const least = dec.lastIndexOf('0') + 1
  while (f.length > least && f.endsWith('0')) f = f.slice(0, -1)
  i = i.replace(/^0+/, '').padStart((whole.match(/0/g) ?? []).length, '0')
  if (whole.includes(',')) i = i.replace(/\B(?=(\d{3})+$)/g, ',')
  const sign = value < 0 && minus === undefined && /[1-9]/.test(i + f) ? '-' : ''
  return sign + parts.map((p, k) => k === at ? i + (f ? `.${f}` : '') : lit(p)).join('')
}
