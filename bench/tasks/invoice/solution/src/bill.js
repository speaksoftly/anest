const half = x => Math.floor(Number(x.toFixed(6)) + 0.5)
export function bill(es, month, tax) {
  const by = new Map()
  for (const e of es) if (e.date.startsWith(month)) { const b = by.get(e.client) ?? { client: e.client, minutes: 0, net: 0 }; b.minutes += e.minutes; b.net += half(e.minutes * e.rate / 60); by.set(e.client, b) }
  return [...by.values()].sort((a, b) => a.client < b.client ? -1 : 1).map(b => { const t = half(b.net * tax / 100); return { ...b, tax: t, total: b.net + t } })
}
