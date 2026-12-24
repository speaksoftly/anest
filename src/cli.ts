import { readFileSync } from 'node:fs'
import { MapError } from './map.ts'
import { Workspace, findRoot } from './workspace.ts'
import { serve } from './server.ts'
import { CLI, brief, parseFleet, runFleet } from './runner.ts'

const HELP = `anest - agents working around a shared goal map

For you:
  anest goal <plan.json>            add a goal: {title, protect:[], strategy, tokenBudget, gaps:[{key,title,spec,check,needs}]}
  anest status [goal]               progress and questions waiting for you
  anest ui [port]                   open a local page with progress and questions
  anest answer <question> <text>    answer a question so agents can continue
  anest run <goal> [fleet]          run agents with your own accounts, e.g. claude:2,codex:1 (default claude:2)
  anest assign <goal> <gap> <agent> hierarchy strategy only

For agents:
  anest next <goal> <agent> [model] claim a gap
  anest renew <claim>
  anest submit <claim> [note]       check the work and merge it if it passes
  anest fact|deadend|handoff|decide|split|ask|release <claim> ...
  anest recall <goal> [words]       search the shared memory`

const [cmd, ...a] = process.argv.slice(2)
const need = (i: number, what: string) => { if (!a[i]) throw new MapError('usage', `Missing ${what}\n\n${HELP}`); return a[i] }
const print = (x: unknown) => console.log(typeof x === 'string' ? x : JSON.stringify(x, null, 2))

async function main() {
  if (!cmd || cmd === 'help' || cmd === '--help') return print(HELP)
  const ws = new Workspace(findRoot(process.cwd()))
  const map = ws.map
  switch (cmd) {
    case 'goal': {
      const id = map.addGoal(JSON.parse(readFileSync(need(0, 'plan file'), 'utf8')))
      ws.startGoal(id)
      return print(id)
    }
    case 'status': {
      for (const g of a[0] ? [map.goal(a[0])] : map.goals()) {
        const s = map.summary(g.id)
        print(`${g.title} (${g.id})\n  ${s.done}/${s.total} done, ${s.working} being worked on, ${s.ready} ready, ${s.waiting} waiting, ${s.human} need you`)
        for (const gap of map.gaps(g.id)) print(`  [${gap.status === 'open' ? (gap.active ? 'working' : gap.blockers ? 'waiting' : 'ready') : gap.status}] ${gap.key}: ${gap.title}`)
        for (const q of map.questions(g.id)) print(`  ? ${q.id}: ${q.text}`)
        print(`  Result branch: ${ws.resultBranch(g.id)}`)
      }
      return
    }
    case 'ui': return print(`Open ${(await serve(map, Number(a[0] ?? 4870))).url}\nPress Ctrl+C to stop.`)
    case 'answer': map.answer(need(0, 'question id'), a.slice(1).join(' ') || need(1, 'answer')); return print('Answered')
    case 'assign': map.assign(need(0, 'goal'), need(1, 'gap key'), need(2, 'agent')); return print('Assigned')
    case 'run': return print(await runFleet(ws, need(0, 'goal'), parseFleet(a[1] ?? 'claude:2'), { log: print }))
    case 'next': {
      const c = ws.next(need(0, 'goal'), need(1, 'agent name'), '', a[2] ?? '')
      if (c) return print(`Claim: ${c.attempt.id}\n\n${brief(c)}\n\nWhen finished: ${CLI} submit ${c.attempt.id} "<what you did>"`)
      const s = map.summary(a[0])
      return print(s.working ? `Nothing to claim right now: ${s.working} being worked on, ${s.waiting} waiting for them. Try again shortly.`
        : s.done === s.total ? 'The goal is complete. Nothing left to claim.'
        : `Nothing to claim, and the goal is not complete: ${s.done}/${s.total} done, ${s.human} waiting for the owner. Stop here.`)
    }
    case 'renew': map.renew(need(0, 'claim')); return print('Renewed')
    case 'submit': {
      const r = await ws.submit(need(0, 'claim'), a.slice(1).join(' '))
      print(r)
      if (r.result !== 'accepted') process.exitCode = 1
      return
    }
    case 'fact': case 'deadend': {
      const claim = need(0, 'claim'), text = need(1, 'text'), at = a.indexOf('--replaces')
      const id = map.remember(claim, text, { kind: cmd === 'fact' ? 'fact' : 'dead-end', everywhere: a.includes('--all'),
        replaces: at < 0 ? undefined : Number(need(at + 1, 'memory number').replace('#', '')) })
      return print(`Recorded as #${id}`)
    }
    case 'handoff': map.handoff(need(0, 'claim'), need(1, 'text')); return print('Recorded')
    case 'recall': return print(map.recall(need(0, 'goal'), a.slice(1).join(' ')).map(m => `#${m.id} ${m.kind}, from ${m.source} on "${m.gap}": ${m.text}`).join('\n') || 'Nothing recorded about that.')
    case 'decide': return print(map.decide(need(0, 'claim'), need(1, 'name'), need(2, 'value')))
    case 'split': map.split(need(0, 'claim'), JSON.parse(readFileSync(need(1, 'gaps file'), 'utf8'))); ws.cleanup(a[0]); return print('Split. Claim the next gap.')
    case 'ask': map.ask(need(0, 'claim'), need(1, 'question')); ws.cleanup(a[0]); return print('Asked. Claim the next gap.')
    case 'release': map.release(need(0, 'claim'), a.slice(1).join(' ')); ws.cleanup(a[0]); return print('Released')
    default: throw new MapError('usage', `Unknown command "${cmd}"\n\n${HELP}`)
  }
}
main().catch(e => { console.error(e instanceof MapError ? e.message : e); process.exitCode = 1 })
