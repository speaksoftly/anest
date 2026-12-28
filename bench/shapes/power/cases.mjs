// Makes the hidden bills, always the same ones: node cases.mjs
import { writeFileSync } from 'node:fs'
import { ask } from './oracle.mjs'
let a = 4242
const r = n => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) % n }
const of = l => l[r(l.length)], maybe = (n, f) => r(n) ? {} : f()
const meter = () => { const d = Array.from({ length: 5 }, () => r(10)); return of([...'NSWEH']) + d.join('') + d.reduce((n, x, i) => n + x * (i + 2), 0) % 10 }
const use = () => of([100, 249, 250, 400, 401, 800, 1500, 1600, 2500, 2600, 6000, 6100, 9000, r(3000), r(800) + 0.5])
const simple = () => ({ meter: meter(), quarter: 1 + r(4), day: use() + 1 })
const full = (n = 2) => ({ ...simple(), ...maybe(n, () => ({ night: use() })), ...maybe(n, () => ({ plan: of(['basic', 'green', 'night', 'night', 'flex', 'flex', 'social', 'Green']) })), ...maybe(n, () => ({ people: 1 + r(8) })), ...maybe(n * 2, () => ({ pension: true })), ...maybe(n, () => ({ years: r(14) })), ...maybe(n * 2, () => ({ solar: of([100, 900, 4000, r(3000)]) })), ...maybe(n * 2, () => ({ peak: of([5, 11, 11.5, 14, 22]) })), ...maybe(n * 2, () => ({ car: true })), ...maybe(n * 2, () => ({ late: of([1, 6, 7, 13, 14, 30, 90]) })), ...maybe(n, () => ({ pay: of(['debit', 'cash', 'transfer']) })) })
const spoil = b => { of([() => b.meter = of(['X123450', 'N12345', 'N123456', '', 'N123451']), () => b.quarter = of([0, 5, '1', undefined]), () => b.plan = 'gold', () => b.people = of([0, 13, 2.5]), () => { b.plan = 'social'; b.people = 1; delete b.pension }, () => b.day = of([-1, '5']), () => { b.day = 0; b.night = 0 }, () => b.night = 40001, () => b.pay = 'gold', () => b.peak = -1])(); return b }
const make = (n, f) => Array.from({ length: n }, f), groups = { simple: make(80, simple), some: make(180, () => full(3)), many: make(180, () => full(1)), small: make(40, () => ({ ...full(2), day: 1 + r(60), night: r(20) })), wrong: make(80, () => spoil(full(2))) }
const out = {}
for (const k in groups) out[k] = groups[k].map(b => { const q = JSON.parse(JSON.stringify(b)); return { order: q, answer: ask(q) } })
writeFileSync(new URL('hidden.json', import.meta.url), JSON.stringify(out))
for (const k in out) console.log(k, out[k].length, 'refused:', out[k].filter(c => c.answer.refused).length)
console.log(out.many.slice(0, 2).map(x => JSON.stringify(x)).join('\n'), ask({ meter: 'N123450', quarter: 2, day: 900 }))
