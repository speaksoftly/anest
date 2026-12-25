// The "old system" of the task: what a parcel costs. All rules are invented, so nobody can know them. Agents only
// reach it over HTTP. quote(order) gives the answer as an object, always the same one for the same order.
const ZONES = [[0, 99, 'A'], [100, 299, 'B'], [300, 344, 'C'], [345, 399, 'B'], [400, 649, 'C'], [650, 799, 'D'], [800, 879, 'E'], [880, 899, 'A'], [900, 979, 'D'], [980, 999, 'F']]
const BANDS = [[0.5, 310], [1, 385], [2, 460], [5, 640], [10, 905], [20, 1430], [31.5, 1985]]
const FACTOR = { A: 100, B: 112, C: 125, D: 149, E: 183, F: 260 }
const HOLIDAYS = ['01-01', '05-01', '10-03', '12-25', '12-26']
const day = d => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(d ?? ''); if (!m) return null; const t = new Date(Date.UTC(+m[1], m[2] - 1, +m[3])); return t.getUTCMonth() === m[2] - 1 && t.getUTCDate() === +m[3] ? t : null }
const evenly = x => { const f = Math.floor(x), r = x - f; return Math.abs(r - 0.5) < 1e-9 ? (f % 2 ? f + 1 : f) : Math.round(x) }
const money = c => { const s = (Math.abs(c) / 100).toFixed(2).replace('.', ','); return (c < 0 ? '-' : '') + s.replace(/\B(?=(\d{3})+,)/g, '.') }
const zone = code => { const n = +code.slice(0, 3); return ZONES.find(z => n >= z[0] && n <= z[1])[2] }

export function quote(o) {
  const fail = (code, at) => ({ error: code, ...(at !== undefined && { at }) })
  if (!o || typeof o !== 'object' || Array.isArray(o)) return fail('E01')
  const date = day(o.date)
  if (!date) return fail('E10')
  const code = String(o.to ?? '').toUpperCase().replace(/[\s-]/g, ''), island = /^I\d{4}$/.test(code)
  if (!island && !/^\d{5}$/.test(code)) return fail('E11')
  const from = o.from === undefined ? '10000' : String(o.from)
  if (!/^\d{5}$/.test(from)) return fail('E12')
  if (!Array.isArray(o.parcels) || !o.parcels.length) return fail('E20')
  if (o.parcels.length > 25) return fail('E21')
  const service = String(o.service ?? 'standard').toLowerCase()
  if (!['standard', 'express', 'night', 'saver'].includes(service)) return fail('E30')
  let z = island ? 'F' : zone(code)
  if (!island && zone(from) === z && z !== 'A') z = String.fromCharCode(z.charCodeAt(0) - 1)
  if (service === 'night' && 'EF'.includes(z)) return fail('E31')
  if (service === 'saver' && o.parcels.some(p => p?.kind === 'cold')) return fail('E32')
  const wd = date.getUTCDay(), md = o.date.slice(5), feast = HOLIDAYS.includes(md), peak = md >= '11-20' && md <= '12-23'
  const lines = []
  for (const [i, p] of o.parcels.entries()) {
    const kg = p?.kg, size = p?.cm
    if (typeof kg !== 'number' || !(kg > 0)) return fail('E40', i + 1)
    if (kg > 31.5) return fail('E41', i + 1)
    if (size !== undefined && (!Array.isArray(size) || size.length !== 3 || size.some(x => typeof x !== 'number' || !(x > 0)))) return fail('E42', i + 1)
    const kind = p.kind ?? 'normal'
    if (!['normal', 'fragile', 'cold', 'books', 'tube'].includes(kind)) return fail('E43', i + 1)
    const [a, b, c] = [...size ?? [10, 10, 10]].sort((x, y) => y - x), girth = a + 2 * (b + c)
    if (a > 200 || girth > 360) return fail('E44', i + 1)
    let heavy = kg
    // Volume counts only for larger parcels, and never for books. Express reckons it more strictly.
    const vol = a * b * c / (service === 'express' ? 5000 : 6000)
    if (kind !== 'books' && a * b * c > 27000 && vol > kg) heavy = Math.min(31.5, Math.ceil(vol * 2) / 2)
    let cents = BANDS.find(x => heavy <= x[0])[1]
    if (heavy > 20) cents += Math.ceil(heavy - 20) * 35
    cents = cents * FACTOR[z] / 100
    const notes = []
    if (kind === 'books' && kg <= 5 && z !== 'F') { cents *= 0.6; notes.push('BK') }
    if (kind === 'fragile') { cents += 250 + (heavy > 10 ? 150 : 0); notes.push('FR') }
    if (kind === 'cold') { cents = cents * 1.35 + (z >= 'D' ? 490 : 290); notes.push('CO') }
    if (kind === 'tube' && a < 5 * b) { cents += 120; notes.push('TB') }
    if (a > 120 || (b > 60 && c > 60)) { cents += kind === 'tube' ? 200 : 480; notes.push('XL') }
    if (service === 'express') cents = cents * 1.7 + 300
    if (service === 'night') cents = cents * 2.1 + (heavy > 5 ? 900 : 700)
    if (service === 'saver') cents = Math.max(cents * 0.85, 290)
    let value = typeof p.value === 'number' && p.value > 0 ? p.value : 0
    if (value > 50000) return fail('E45', i + 1)
    if (value > 500) { cents += Math.max(150, Math.ceil((value - 500) / 100) * (kind === 'fragile' ? 45 : 30)); notes.push('IN') }
    lines.push({ no: i + 1, z, kg: heavy, cents: evenly(cents), notes: notes.sort().join('+') })
  }
  let sum = lines.reduce((n, l) => n + l.cents, 0)
  const extras = [], add = (k, c) => { c = evenly(c); if (c) { extras.push([k, c]); sum += c } }
  // From the fourth parcel on, the cheapest one is half price. It doesn't go with the saver.
  if (lines.length >= 4 && service !== 'saver') add('MULTI', -Math.min(...lines.map(l => l.cents)) / 2)
  if (feast && service !== 'saver') add('FEAST', 1500)
  else if (wd === 6 && service !== 'saver') add('SAT', service === 'night' ? 1200 : 600)
  else if (wd === 0) add('SUN', sum * 0.25)
  if (peak) add('PEAK', Math.min(lines.length * 95, 950))
  if (!island && +code >= 98000) add('ALP', 750)
  if (sum > 0) add('FUEL', sum * ([118, 118, 122, 122, 125, 125, 131, 131, 127, 127, 121, 121][date.getUTCMonth()] - 100) / 1000 * 4)
  let promo = String(o.promo ?? '').trim().toUpperCase(), used = ''
  if (promo === 'HALLO10' && sum >= 2000) { add(promo, -Math.min(sum * 0.1, 1500)); used = promo }
  else if (/^FIX\d{1,2}$/.test(promo) && +promo.slice(3) > 0 && sum > +promo.slice(3) * 200) { add(promo, -promo.slice(3) * 100); used = promo }
  else if (promo === 'BOOKWORM' && o.parcels.every(p => p.kind === 'books')) { add(promo, -sum * 0.15); used = promo }
  const points = Number.isInteger(o.points) && o.points > 0 ? o.points : 0
  if (points >= 100 && !used) add('LOYAL', -Math.min(points >= 5000 ? sum * 0.12 : points >= 1000 ? sum * 0.07 : sum * 0.03, 2500))
  const free = z === 'F' || (o.vat === 'exempt' && sum >= 5000), vat = free ? 0 : Math.floor(sum * (o.parcels.every(p => p.kind === 'books') ? 7 : 19) / 100 + 1e-9)
  let total = sum + vat
  if (o.cash === true) { total += 5 * Math.round((total + 350) / 5) - total }
  const speed = { standard: 'ABC'.includes(z) ? 2 : z === 'F' ? 6 : 3, express: z === 'F' ? 3 : 1, night: 1, saver: z === 'F' ? 9 : 5 }[service]
  const at = new Date(date)
  if (service === 'standard' && lines.some(l => l.kg > 20)) at.setUTCDate(at.getUTCDate() + 1)
  for (let left = speed; left > 0;) { at.setUTCDate(at.getUTCDate() + 1); const w = at.getUTCDay(); if (w !== 0 && !(w === 6 && service !== 'night') && !HOLIDAYS.includes(at.toISOString().slice(5, 10))) left-- }
  return { lines: lines.map(l => `${String(l.no).padStart(2, '0')} ${l.z} ${l.kg.toFixed(1)}kg ${money(l.cents)}${l.notes ? ` ${l.notes}` : ''}`), extras: extras.map(([k, c]) => `${k} ${money(c)}`), net: money(sum), vat: money(vat), total: money(total), arrives: at.toISOString().slice(0, 10) }
}
