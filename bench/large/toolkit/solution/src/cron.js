const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' '), DAYS = 'sun mon tue wed thu fri sat'.split(' ')
const FIELDS = [[0, 59], [0, 23], [1, 31], [1, 12, MONTHS, 1], [0, 7, DAYS, 0]]
function field(text, [min, max, names, base]) {
  const bad = () => new Error(`Bad cron field "${text}"`), out = new Set()
  const number = s => { const i = names?.indexOf(s.toLowerCase()) ?? -1, n = i >= 0 ? i + base : /^\d+$/.test(s) ? +s : NaN; if (!(n >= min && n <= max)) throw bad(); return n }
  for (const piece of text.split(',')) {
    const [range, step, extra] = piece.split('/')
    if (extra !== undefined || (step !== undefined && !/^[1-9]\d*$/.test(step))) throw bad()
    let from, to
    if (range === '*') { from = min; to = max === 7 ? 6 : max }
    else { const ends = range.split('-'); if (ends.length > 2) throw bad(); from = number(ends[0]); to = ends.length > 1 ? number(ends[1]) : step ? (max === 7 ? 6 : max) : from }
    if (from > to) throw bad()
    for (let n = from; n <= to; n += Number(step ?? 1)) out.add(max === 7 ? n % 7 : n)
  }
  return out
}
export function next(expression, from) {
  const texts = expression.trim().split(/\s+/)
  if (texts.length !== 5) throw new Error('A cron expression has 5 fields')
  const [minute, hour, day, month, weekday] = texts.map((t, i) => field(t, FIELDS[i]))
  const free = i => texts[i] === '*', end = Date.UTC(from.getUTCFullYear() + 10, from.getUTCMonth(), from.getUTCDate())
  const t = new Date(Math.floor(from.getTime() / 60000) * 60000 + 60000)
  while (t.getTime() <= end) {
    const d = day.has(t.getUTCDate()), w = weekday.has(t.getUTCDay())
    if (!month.has(t.getUTCMonth() + 1)) { t.setUTCMonth(t.getUTCMonth() + 1, 1); t.setUTCHours(0, 0); continue }
    if (!(free(2) || free(4) ? d && w : d || w)) { t.setUTCDate(t.getUTCDate() + 1); t.setUTCHours(0, 0); continue }
    if (!hour.has(t.getUTCHours())) { t.setUTCHours(t.getUTCHours() + 1, 0); continue }
    if (!minute.has(t.getUTCMinutes())) { t.setUTCMinutes(t.getUTCMinutes() + 1); continue }
    return t
  }
  return null
}
