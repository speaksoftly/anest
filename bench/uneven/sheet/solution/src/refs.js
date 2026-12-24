const bad = t => new Error(`Bad reference "${t}"`)
export function parseRef(text) {
  const m = /^(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d*)$/.exec(text)
  if (!m) throw bad(text)
  let col = 0
  for (const c of m[2].toUpperCase()) col = col * 26 + c.charCodeAt(0) - 64
  return { col: col - 1, row: Number(m[4]) - 1 }
}
export function formatRef({ col, row }) {
  let name = ''
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name
  return name + (row + 1)
}
export function expandRange(text) {
  const ends = text.split(':')
  if (ends.length !== 2) throw bad(text)
  const [a, b] = ends.map(parseRef), out = []
  for (let row = Math.min(a.row, b.row); row <= Math.max(a.row, b.row); row++)
    for (let col = Math.min(a.col, b.col); col <= Math.max(a.col, b.col); col++) out.push(formatRef({ col, row }))
  return out
}
