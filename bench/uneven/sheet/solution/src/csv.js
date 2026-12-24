function separatorOf(text) {
  const n = { ',': 0, ';': 0, '\t': 0 }; let quoted = false
  for (const c of text) { if (c === '"') quoted = !quoted; else if (!quoted && c === '\n') break; else if (!quoted && c in n) n[c]++ }
  return Object.keys(n).reduce((a, b) => n[b] > n[a] ? b : a)
}
export function read(text) {
  text = text.replace(/^\uFEFF/, '')
  const sep = separatorOf(text), rows = []; let row = [], field = '', quoted = false, started = false
  const end = () => { row.push(field); field = ''; started = false }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) { if (c !== '"') field += c; else if (text[i + 1] === '"') { field += '"'; i++ } else quoted = false }
    else if (c === '"' && !started) quoted = started = true
    else if (c === sep) end()
    else if (c === '\r' && text[i + 1] === '\n') continue
    else if (c === '\n') { end(); rows.push(row); row = [] }
    else { field += c; started = true }
  }
  if (started || row.length) { end(); rows.push(row) }
  return rows
}
export const write = rows => rows.map(r => r.map(v => /[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v).join(',') + '\n').join('')
