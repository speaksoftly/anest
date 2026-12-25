const wide = c => { const p = c.codePointAt(0); return (p >= 0x1100 && p <= 0x115f) || (p >= 0x2e80 && p <= 0xa4cf) || (p >= 0xac00 && p <= 0xd7a3) || (p >= 0xf900 && p <= 0xfaff) || (p >= 0xfe30 && p <= 0xfe6f) || (p >= 0xff00 && p <= 0xff60) || (p >= 0xffe0 && p <= 0xffe6) || (p >= 0x1f300 && p <= 0x1faff) }
export const width = text => [...text].reduce((n, c) => n + (wide(c) ? 2 : 1), 0)
function cut(text, max) {
  if (width(text) <= max) return text
  let out = '', n = 0
  for (const c of text) { const w = width(c); if (n + w > max - 1) break; out += c; n += w }
  return `${out}…`
}
export function table(rows, { columns, maxWidth = Infinity } = {}) {
  const names = columns ?? [...new Set(rows.flatMap(r => Object.keys(r)))]
  if (!names.length) return ''
  const cell = v => cut((v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)).replace(/\r?\n/g, ' '), maxWidth)
  const body = rows.map(r => names.map(n => cell(r[n]))), head = names.map(n => cut(n, maxWidth))
  const right = names.map(n => { const vs = rows.map(r => r[n]).filter(v => v !== null && v !== undefined); return vs.length > 0 && vs.every(v => typeof v === 'number') })
  const sizes = names.map((_, i) => Math.max(...[head, ...body].map(r => width(r[i]))))
  const line = r => r.map((c, i) => { const pad = ' '.repeat(sizes[i] - width(c)); return right[i] ? pad + c : c + pad }).join('  ').trimEnd()
  return [line(head), sizes.map(n => '-'.repeat(n)).join('  '), ...body.map(line)].join('\n')
}
