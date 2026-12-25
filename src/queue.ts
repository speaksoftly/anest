// One fleet for every goal of a project: when one is finished it takes the next, so the owner can line
// up work and leave. A goal that only waits for the owner holds up no other.
import type { GoalMap } from './map.ts'
import type { runFleet } from './runner.ts'

type Run = Awaited<ReturnType<typeof runFleet>>

/** run lets the fleet work on one goal until there is nothing left to do there for now. */
export async function runAll(map: GoalMap, run: (goal: string) => Promise<Run>, o: { stop?: AbortSignal; log?: (l: string) => void; pollMs?: number } = {}) {
  const errors: string[] = [], given = new Map<string, string>(), stopped = () => !!o.stop?.aborted
  let told = false
  const look = () => map.goals().map(g => ({ id: g.id, title: g.title, s: map.summary(g.id) })).filter(g => g.s.done < g.s.total || g.s.owed)
  const how = (s: object) => JSON.stringify(s)
  while (!stopped()) {
    const open = look()
    // Where the fleet got nowhere it doesn't go back until something changed, such as an answer.
    const next = open.find(g => (g.s.ready || g.s.owed) && given.get(g.id) !== how(g.s))
    if (next) {
      told = false
      o.log?.(`\n== ${next.title}`)
      const r = await run(next.id), after = map.summary(next.id)
      for (const e of r.errors) errors.push(`${next.title}: ${e}`)
      if (r.errors.length || how(after) === how(next.s)) given.set(next.id, how(after))
    } else if (open.some(g => g.s.human || g.s.working)) {
      if (!told) { told = true; o.log?.(open.some(g => g.s.human) ? 'Everything else is done. Waiting for your answer.' : 'Waiting for other agents.') }
      await new Promise(done => setTimeout(done, o.pollMs ?? 3000))
    } else break
  }
  const left = look()
  return { done: map.goals().length - left.length, open: left.map(g => ({ title: g.title, ...g.s })), errors }
}
