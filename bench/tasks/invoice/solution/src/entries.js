export const entries = rows => rows.map((r, i) => {
  const bad = f => { throw new Error(`Row ${i + 1}: bad ${f}`) }
  const d = new Date(r.date + 'T00:00:00Z'); if (!/^\d{4}-\d\d-\d\d$/.test(r.date) || isNaN(d) || d.toISOString().slice(0, 10) !== r.date) bad('date')
  const client = r.client.trim(); if (!client) bad('client')
  const h = r.hours.trim(), m = /^(\d+):([0-5]\d)$/.exec(h), minutes = m ? m[1] * 60 + +m[2] : /^\d*\.?\d+$/.test(h) ? Math.round(h * 60) : 0; if (!minutes) bad('hours')
  const rate = r.rate.trim(); if (!/^\d*\.?\d+$/.test(rate)) bad('rate')
  return { date: r.date, client, minutes, rate: Math.round(rate * 100) }
})
