export function toMarkdown(rows) {
  const wide = Math.max(0, ...rows.map(r => r.length))
  if (!wide) return ''
  const cell = v => (v ?? '').replaceAll('\\', '\\\\').replaceAll('|', '\\|').replace(/\r?\n/g, '<br>')
  const full = rows.map(r => Array.from({ length: wide }, (_, i) => cell(r[i])))
  const right = i => { const vs = full.slice(1).map(r => r[i]).filter(v => v !== ''); return vs.length > 0 && vs.every(v => /^-?\d+(\.\d+)?$/.test(v)) }
  const line = r => `| ${r.join(' | ')} |`
  return [line(full[0]), line(full[0].map((_, i) => right(i) ? '---:' : '---')), ...full.slice(1).map(line)].join('\n')
}
