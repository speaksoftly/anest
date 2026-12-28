// The "old system" of the task: what a quarter's electricity costs. All rules are invented. ask(bill) gives the answer.
const dec = c => (c < 0 ? '-' : '') + (Math.abs(c) / 100).toFixed(2)
const up = x => Math.ceil(x - 1e-9), near = x => Math.sign(x) * Math.floor(Math.abs(x) + 0.5 + 1e-9)
const REGION = { N: 8.4, S: 9.1, W: 7.95, E: 10.2, H: 6.6 }
export function ask(b) {
  const no = why => ({ refused: why })
  if (!b || typeof b !== 'object' || Array.isArray(b)) return no('FORMAT')
  const meter = String(b.meter ?? '').toUpperCase().replace(/\./g, '')
  if (!/^[NSWEH][0-9]{6}$/.test(meter)) return no('METER')
  const digits = [...meter.slice(1)].map(Number)
  if (digits.slice(0, 5).reduce((n, d, i) => n + d * (i + 2), 0) % 10 !== digits[5]) return no('CHECKDIGIT')
  if (![1, 2, 3, 4].includes(b.quarter)) return no('QUARTER')
  const plan = b.plan === undefined ? 'BASIC' : String(b.plan).toUpperCase()
  if (!['BASIC', 'GREEN', 'NIGHT', 'FLEX', 'SOCIAL'].includes(plan)) return no('PLAN')
  const people = b.people ?? 1
  if (!Number.isInteger(people) || people < 1 || people > 12) return no('PEOPLE')
  if (plan === 'SOCIAL' && people < 2 && !b.pension) return no('NOT ENTITLED')
  let day = b.day ?? 0, night = b.night ?? 0
  if (typeof day !== 'number' || typeof night !== 'number' || day < 0 || night < 0) return no('READING')
  if (day + night === 0) return no('NO USE')
  if (day + night > 40000) return no('ASK OFFICE')
  const winter = b.quarter === 1 || b.quarter === 4, region = meter[0], out = {}, kwh = day + night
  // Without a night plan both count as day, except in H, which always had two rates.
  if (plan !== 'NIGHT' && plan !== 'FLEX' && region !== 'H') { day += night; night = 0 }
  const base = REGION[region] * 100 + (kwh > 6000 ? 1250 : 0)
  out.standing = near(plan === 'SOCIAL' ? base * 0.5 : plan === 'GREEN' ? base + 240 : base)
  const free = plan === 'SOCIAL' ? 60 * Math.min(people, 5) : plan === 'BASIC' && people >= 4 ? 45 * (people - 3) : 0
  let rest = Math.max(0, day - free), energy = 0
  const steps = plan === 'FLEX' ? [[Infinity, winter ? 29.7 : 23.1]] : plan === 'NIGHT' ? [[800, 30.4], [Infinity, 33.9]] : [[400, 24.8], [1500, 28.3], [Infinity, winter ? 34.6 : 32.2]]
  let from = 0
  for (const [to, rate] of steps) { const n = Math.min(rest, to - from); energy += n * rate; rest -= n; from = to; if (rest <= 0) break }
  if (plan === 'GREEN') energy *= kwh > 2500 ? 1.03 : 1.06
  const nightRate = plan === 'NIGHT' ? (night > 2 * (b.day ?? 0) ? 21.5 : 17.2) : plan === 'FLEX' ? (winter ? 20.9 : 14.9) : 22.2
  out.energy = near(energy + night * nightRate)
  if (typeof b.solar === 'number' && b.solar > 0) { const own = Math.min(b.solar, kwh * 1.5); out.solar = -Math.floor(own * (plan === 'GREEN' ? 9.6 : 7.8) + (b.solar > own ? (b.solar - own) * 2.5 : 0)) }
  if (b.peak !== undefined) { if (typeof b.peak !== 'number' || b.peak < 0) return no('PEAK'); if (b.peak > 11) out.peak = up((b.peak - 11) * (winter ? 310 : 185)) }
  if (b.car === true) out.car = plan === 'NIGHT' || plan === 'FLEX' ? -Math.min(1500, near(night * 2)) : 900
  let net = Object.values(out).reduce((n, x) => n + x, 0)
  const levy = near(Math.max(0, kwh - (b.pension ? 300 : 0)) * (region === 'E' ? 1.1 : 1.45)); out.levy = levy; net += levy
  if (Number.isInteger(b.years) && b.years >= 3) { const d = near(net * Math.min(b.years >= 10 ? 0.06 : 0.01 * Math.floor(b.years / 2), 0.05)); if (d > 0 && plan !== 'SOCIAL') { out.loyalty = -d; net -= d } }
  if (b.late > 0) { const n = Math.min(Math.floor(b.late / 7), 8); if (n > 0) { out.reminder = n >= 2 ? 500 + (n - 1) * 250 : 500; net += out.reminder } }
  const pay = String(b.pay ?? 'transfer').toLowerCase()
  if (!['transfer', 'debit', 'cash'].includes(pay)) return no('PAY')
  if (pay === 'debit' && !(b.late > 0)) { const d = Math.max(200, near(Math.abs(net) * 0.01)); out.debit = -d; net -= d }
  if (pay === 'cash') { out.cash = net > 50000 ? 750 : 350; net += out.cash }
  const vat = net > 0 ? near(net * (region === 'H' ? 0.05 : plan === 'SOCIAL' || kwh < 250 ? 0.1 : 0.21)) : 0
  let due = net + vat
  const code = due < 0 ? 'CREDIT' : due < 1000 ? 'CARRY' : due >= 100000 ? 'SPLIT' : 'PAY'
  const monthly = code === 'PAY' || code === 'SPLIT' ? Math.max(1500, up(due / 3 / 100 * (winter ? 0.9 : 1.1)) * 100) : 0
  return { items: Object.entries(out).filter(([, v]) => v !== 0).map(([k, v]) => `${k}: ${dec(v)}`), net: dec(net), vat: dec(vat), due: dec(due), code, ...(monthly && { monthly: dec(monthly) }) }
}
