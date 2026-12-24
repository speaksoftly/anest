export function csv(text) {
  const rows = []; let row = [], f = '', q = false, line = 1, start = 1, was = false
  const end = () => { row.push(f); if (row.length > 1 || row[0] !== '' || was) rows.push({ row, start }); row = []; f = ''; was = false }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '\n') line++
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++ } else q = false } else f += c }
    else if (c === '"') { q = was = true } else if (c === ',') { row.push(f); f = '' }
    else if (c === '\n') { end(); start = line } else if (c !== '\r') f += c
  }
  if (f || row.length || was) end()
  const [head, ...rest] = rows
  return rest.map(({ row, start }) => { if (row.length !== head.row.length) throw new Error(`Line ${start}: expected ${head.row.length} fields, found ${row.length}`); return Object.fromEntries(head.row.map((k, i) => [k, row[i]])) })
}
