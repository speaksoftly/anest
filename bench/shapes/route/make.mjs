// Makes the example and the hidden problems. Run once; the results are kept.
import { writeFileSync } from 'node:fs'
function rng(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 } }
function make(seed, n, clustered, corner, perRoute) {
  const r = rng(seed), at = () => Math.round(r() * 1000)
  const mids = Array.from({ length: 3 + Math.floor(r() * 6) }, () => [at(), at()])
  const gauss = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r())
  const clip = x => Math.max(0, Math.min(1000, Math.round(x)))
  const stops = Array.from({ length: n }, (_, i) => {
    const m = mids[Math.floor(r() * mids.length)], c = clustered === 1 || (clustered === 2 && i % 2)
    return [...(c ? [clip(m[0] + gauss() * 60), clip(m[1] + gauss() * 60)] : [at(), at()]), 1 + Math.floor(r() * 100)]
  })
  const total = stops.reduce((s, x) => s + x[2], 0)
  return { capacity: Math.max(100, Math.round(total / n * perRoute)), depot: corner ? [0, 0] : [500, 500], stops }
}
const kinds = [[100, 0, 0, 8], [150, 1, 1, 12], [200, 2, 0, 20], [250, 0, 1, 6], [300, 1, 0, 15], [400, 2, 1, 10]]
kinds.forEach((k, i) => writeFileSync(new URL(`start/problems/${i + 1}.json`, import.meta.url), JSON.stringify(make(100 + i, ...k))))
const hidden = [[100, 1, 0, 15], [120, 0, 1, 10], [160, 2, 0, 5], [200, 0, 0, 25], [220, 1, 1, 8], [260, 2, 1, 14], [300, 0, 0, 9], [340, 1, 0, 6], [370, 2, 0, 18], [400, 0, 1, 12]]
hidden.forEach((k, i) => writeFileSync(new URL(`hidden/${i + 1}.json`, import.meta.url), JSON.stringify(make(900 + i, ...k))))
