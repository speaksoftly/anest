const split = t => t === '' ? [] : t.split('\n')
export function diffLines(before, after) {
  const a = split(before), b = split(after), n = a.length, m = b.length
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1])
  const out = []; let dels = [], adds = [], i = 0, j = 0
  const flush = () => { out.push(...dels, ...adds); dels = []; adds = [] }
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { flush(); out.push({ op: ' ', line: a[i] }); i++; j++ }
    else if (j >= m || (i < n && L[i + 1][j] >= L[i][j + 1])) dels.push({ op: '-', line: a[i++] })
    else adds.push({ op: '+', line: b[j++] })
  }
  flush()
  return out
}
export function unified(before, after, { context = 3 } = {}) {
  const d = diffLines(before, after), changed = d.flatMap((x, i) => x.op === ' ' ? [] : [i]), groups = []
  for (const i of changed) { const g = groups.at(-1); if (g && i - g[1] - 1 <= 2 * context) g[1] = i; else groups.push([i, i]) }
  const old = [0], now = [0]
  for (const x of d) { old.push(old.at(-1) + (x.op !== '+')); now.push(now.at(-1) + (x.op !== '-')) }
  return groups.map(([s, e]) => {
    const from = Math.max(0, s - context), to = Math.min(d.length, e + 1 + context), size = c => c[to] - c[from], start = c => size(c) ? c[from] + 1 : c[from]
    return `@@ -${start(old)},${size(old)} +${start(now)},${size(now)} @@\n${d.slice(from, to).map(x => x.op + x.line).join('\n')}`
  }).join('\n')
}
export function applyPatch(before, patch) {
  const a = split(before), out = []; let at = 0
  for (const l of patch === '' ? [] : patch.split('\n')) {
    const h = /^@@ -(\d+),(\d+) \+\d+,\d+ @@$/.exec(l)
    if (h) { const to = +h[1] - (+h[2] ? 1 : 0); while (at < to && at < a.length) out.push(a[at++]); continue }
    if (l[0] === '+') { out.push(l.slice(1)); continue }
    if (a[at] !== l.slice(1)) throw new Error(`Patch does not apply at line ${at + 1}`)
    if (l[0] === ' ') out.push(a[at])
    at++
  }
  return [...out, ...a.slice(at)].join('\n')
}
