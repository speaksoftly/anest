export function parseCsv(text, { separator = ',', header = false } = {}) {
  const rows = []; let row = [], field = '', quoted = false, was = false, line = 1, opened = 0
  const endField = () => { row.push(field); field = ''; was = false }, endRow = () => { endField(); rows.push(row); row = [] }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '\n') line++
    if (quoted) { if (c !== '"') field += c; else if (text[i + 1] === '"') { field += '"'; i++ } else quoted = false }
    else if (c === '"' && field === '' && !was) { quoted = was = true; opened = line }
    else if (c === separator) endField()
    else if (c === '\r' && text[i + 1] === '\n') continue
    else if (c === '\n') endRow()
    else field += c
  }
  if (quoted) throw new Error(`Unclosed quote at line ${opened}`)
  if (field !== '' || was || row.length) endRow()
  if (!header) return rows
  const [names = [], ...rest] = rows
  return rest.map(r => Object.fromEntries(names.map((n, i) => [n, r[i] ?? ''])))
}
export function toCsv(rows, { separator = ',' } = {}) {
  const cell = v => { const s = v == null ? '' : String(v); return s.includes(separator) || /["\r\n]|^ | $/.test(s) ? `"${s.replaceAll('"', '""')}"` : s }
  return rows.map(r => r.map(cell).join(separator)).join('\n')
}
