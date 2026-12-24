export function order(graph) {
  const left = new Map(), users = new Map()
  for (const [name, needs] of graph) {
    const own = new Set([...needs].filter(n => graph.has(n)))
    left.set(name, own.size)
    for (const n of own) { if (!users.has(n)) users.set(n, []); users.get(n).push(name) }
  }
  const out = [...graph.keys()].filter(n => left.get(n) === 0)
  for (let i = 0; i < out.length; i++) for (const u of users.get(out[i]) ?? []) { left.set(u, left.get(u) - 1); if (left.get(u) === 0) out.push(u) }
  const done = new Set(out)
  return { order: out, stuck: [...graph.keys()].filter(n => !done.has(n)) }
}
