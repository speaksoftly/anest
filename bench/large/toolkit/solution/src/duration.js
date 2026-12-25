const UNITS = [['w', 604800000], ['d', 86400000], ['h', 3600000], ['m', 60000], ['s', 1000], ['ms', 1]]
const NAMES = { w: 'week', d: 'day', h: 'hour', m: 'minute', s: 'second' }
export function parseDuration(text) {
  const t = text.trim(), bad = () => new Error(`Bad duration "${text}"`)
  const sign = t[0] === '-' ? -1 : 1, rest = sign < 0 ? t.slice(1) : t
  if (!/^(?:\d+(?:\.\d+)?(?:ms|[wdhms])\s*)+$/.test(rest)) throw bad()
  let total = 0, last = -1
  for (const [, n, u] of rest.matchAll(/(\d+(?:\.\d+)?)(ms|[wdhms])/g)) {
    const i = UNITS.findIndex(x => x[0] === u)
    if (i <= last) throw bad()
    last = i; total += n * UNITS[i][1]
  }
  return Math.round(total) * sign || 0
}
export function formatDuration(ms, { parts = 2 } = {}) {
  let left = Math.round(Math.abs(ms))
  if (!left) return '0s'
  const first = UNITS.findIndex(([, n]) => left >= n), last = Math.min(first + parts, UNITS.length) - 1
  left = Math.round(left / UNITS[last][1]) * UNITS[last][1]
  const out = []
  for (const [u, n] of UNITS) { const c = Math.floor(left / n); left -= c * n; if (c) out.push(`${c}${u}`) }
  return (ms < 0 ? '-' : '') + out.slice(0, parts).join(' ')
}
export function relative(from, to) {
  const d = to - from, n = Math.abs(d)
  if (n < 1000) return 'now'
  let i = UNITS.findIndex(([, size]) => n >= size), c = Math.round(n / UNITS[i][1])
  if (i > 0 && c * UNITS[i][1] >= UNITS[i - 1][1]) { i--; c = 1 }
  const words = `${c} ${NAMES[UNITS[i][0]]}${c === 1 ? '' : 's'}`
  return d > 0 ? `in ${words}` : `${words} ago`
}
