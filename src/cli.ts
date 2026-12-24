import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { MapError } from './map.ts'
import { Workspace, findRoot } from './workspace.ts'
import { JoinedWorkspace, invitation, isJoined, join } from './remote.ts'
import { clearMail, hostGit, hostHttp } from './hub.ts'
import { serve } from './server.ts'
import { CLI, brief, parseFleet, runFleet, type Executor } from './runner.ts'
import { trial } from './trial.ts'
import { serveMcp, showMemory } from './mcp.ts'
import { PanelDesk, servePanel } from './panel.ts'

const HELP = `anest - agents working around a shared goal map

For you:
  anest plan "<what you want>" [agent] [fleet]
                                    let an agent write the plan; with a fleet, start on it at once
  anest goal <plan.json>            add a goal: {title, protect:[], files:[{path,content}], tokenBudget, setup, gaps:[{key,title,spec,check,needs}]}
                                    with goal:<id> it continues that goal; checks that already pass are refused unless you add --anyway
  anest results [goal]              how each model did: finished, failed its check, gave up, minutes per piece
  anest budget <goal> <tokens>      stop claiming after this many tokens; 0 for no limit
  anest archive <goal>              put a goal away; its result and memory stay
  anest status [goal]               progress and questions waiting for you
  anest ui [port]                   open a local page with progress and questions
  anest answer <question> <text>    answer a question so agents can continue
  anest run <goal> [fleet]          run agents with your own accounts, e.g. claude:2,codex:1 (default claude:2)
  anest stop <goal>                 stop its running agents; their unfinished files are kept
  anest note <text>                 tell every agent of this project something
  anest assign <goal> <gap> <agent> hierarchy strategy only
  anest block <vendor>              never start agents that use this vendor, model or address
  anest trial <agent> <agent>       check that two agents really share memory, using sample data only

An agent is claude, codex, an OpenCode model such as openrouter/<model>, or a name from .anest/agents.json.
Add @model and +effort if you like: claude@opus+high, codex+low. Codex uses medium effort unless you say otherwise.

Several computers, one map:
  anest host git                    share this map through this project's private Git repository
  anest host [port] [address]       or over your own private network
  anest invite <name> git|<url>     create an invitation for one computer
  anest revoke <name>
  anest join <invitation> <folder>  on the other computer; then use run and the agent commands in that folder

For agents:
  anest next <goal> <agent> [model] claim a gap
  anest renew <claim>
  anest submit <claim> [note]       check the work and merge it if it passes
  anest fact|deadend|handoff|decide|split|ask|release <claim> ...    with --file FILE in place of a long text
  anest recall <goal> [words]       search the shared memory
  anest mcp                         the shared memory and map as tools, for any agent that supports MCP`

let [cmd, ...a] = process.argv.slice(2)
const need = (i: number, what: string) => { if (!a[i]) throw new MapError('usage', `Missing ${what}\n\n${HELP}`); return a[i] }
const print = (x: unknown) => console.log(typeof x === 'string' ? x : JSON.stringify(x, null, 2))

async function main() {
  if (!cmd || cmd === 'help' || cmd === '--help') return print(HELP)
  if (cmd === 'trial') {
    const r = await trial(...pair(need(0, 'first agent'), need(1, 'second agent')), print)
    if (!r.passed) process.exitCode = 1
    return
  }
  if (cmd === 'mcp') return serveMcp(process.cwd(), process.stdin, process.stdout, process.argv.includes('--where-used'))
  if (cmd === 'panel') return servePanel(process.stdin, process.stdout)
  if (cmd === 'join') return print(`Joined. The project is in ${await join(need(0, 'invitation address'), need(1, 'new folder'))}`)
  const root = findRoot(process.cwd())
  if (isJoined(root)) {
    const ws = new JoinedWorkspace(root)
    return worker(ws).finally(() => showRefused(ws))
  }
  const ws = new Workspace(root)
  const map = ws.map
  switch (cmd) {
    case 'goal': {
      let plan: any
      try { plan = JSON.parse(readText(need(0, 'plan file'))) } catch (e: any) { throw new MapError('bad_plan', `Can't read the plan: ${e.message}`) }
      const { id, reopened, unsaved } = await ws.plan(plan, { anyway: a.includes('--anyway'), from: process.cwd() })
      if (unsaved) console.error('Agents start from your last commit. Changes you have not committed are not included.')
      if (reopened) console.error(`${reopened} finished checks no longer pass, so their gaps are open again.`)
      return print(id)
    }
    case 'plan': {
      const custom = customAgents(root), [planner] = parseFleet(a[1] ?? 'claude', custom)
      for (const word of map.blockedVendors()) if (planner.route.toLowerCase().includes(word)) throw new MapError('blocked', `${planner.name} uses "${word}", which you blocked.`)
      if (a[2]) parseFleet(a[2], custom) // A typing error should show before the wait, not after it.
      const { prompt } = new PanelDesk().plan({ root, text: need(0, 'what you want') }), before = new Set(map.goals().map(g => g.id))
      const r = await stoppable(stop => planner.run(prompt, root, undefined, stop.signal))
      const made = map.goals().filter(g => !before.has(g.id))
      print(r.text)
      if (!made.length) throw new MapError('no_plan', 'No goal was added.')
      for (const g of made) print(`${g.title} (${g.id}): ${map.summary(g.id).total} gaps`)
      if (!a[2]) return
      cmd = 'run'; a.splice(0, a.length, made[0].id, a[2])
      return main()
    }
    case 'run': {
      const goal = map.goal(need(0, 'goal')).id, name = randomBytes(2).toString('hex')
      const spec = a[1] ?? 'claude:2', fleet = parseFleet(spec, customAgents(root))
      return print(await stoppable(stop => {
        const beat = () => { try { if (map.fleetSeen(name, goal, spec)) stop.abort() } catch { /* The map was busy. Try again next time. */ } }
        beat()
        ws.clearLeftovers()
        const timer = setInterval(beat, 1000)
        return runFleet(ws, goal, fleet, { log: print, waitForOwner: true, name, stop: stop.signal })
          .then(r => { map.fleetEnded(name, r.errors.at(-1)); return r }, e => { map.fleetEnded(name, String(e.message)); throw e })
          .finally(() => clearInterval(timer))
      }))
    }
    case 'stop': {
      const running = map.fleets(need(0, 'goal'))
      for (const f of running) map.stopFleet(f.name)
      return print(running.length ? 'Stopping. Unfinished files are kept.' : 'No agents are running on that goal.')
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
    case 'host': {
      if (a[0] !== 'git') {
        const h = await hostHttp(ws, Number(a[0] ?? 4871), a[1])
        return print(`Joined computers can reach this map at ${h.address}\nInvite one with: anest invite <name> ${h.address}\nPress Ctrl+C to stop.`)
      }
      const repo = sharedRepo(root, a[1]), h = hostGit(ws, repo, { log: print })
      writeFileSync(resolve(root, '.anest', 'mailbox'), h.address.slice(4), { mode: 0o600 })
      for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(s, () => h.close().finally(() => process.exit()))
      return print('Answering joined computers through the shared repository.\nInvite one with: anest invite <name> git\nKeep this running. Press Ctrl+C to stop.')
    }
    case 'invite': {
      const name = need(0, 'computer name'), where = need(1, 'git or the address of this computer')
      const host = where === 'git' ? `git+${map.id()}+${sharedRepo(root, a[2])}` : where.replace(/\/$/, '')
      return print(`On the other computer, run:\n  anest join "${invitation(host, name, map.invite(name))}" <new folder>\nThis invitation is a password. It is shown only once.`)
    }
    case 'block': map.block(need(0, 'vendor')); return print(`Agents that use "${a[0]}" will not be started.`)
    case 'unblock': map.unblock(need(0, 'vendor')); return print('Unblocked')
    case 'revoke': {
      map.revoke(need(0, 'computer name'))
      print('That computer can no longer use this map.')
      // Only a map that was shared through Git has messages there.
      if (!existsSync(resolve(root, '.anest', 'mailbox'))) return
      try { await clearMail(root, readFileSync(resolve(root, '.anest', 'mailbox'), 'utf8'), a[0]) }
      catch { print('Its messages could not be removed from the shared repository now. "anest host git" removes them at its next start.') }
      return
    }
    case 'results': {
      const list = map.results(a[0] ? map.goal(a[0]).id : '')
      return print(list.map(r => `${r.model}: ${r.accepted} finished${r.minutes ? ` (${r.minutes} minutes each)` : ''}, ${r.rejected} failed their check, ${r.unfinished} gave up`).join('\n') || 'No results yet.')
    }
    case 'budget': {
      const n = Number(need(1, 'number of tokens').replace(/[_,]/g, ''))
      map.setBudget(need(0, 'goal'), n)
      return print(n ? `Agents stop taking new work at ${n} tokens.` : 'No limit.')
    }
    case 'archive': map.archive(need(0, 'goal')); return print('Put away. Its result and memory stay.')
    case 'answer': map.answer(need(0, 'question id'), a.slice(1).join(' ') || need(1, 'answer')); return print('Answered')
    case 'assign': map.assign(need(0, 'goal'), need(1, 'gap key'), need(2, 'agent')); return print('Assigned')
    default: return worker(ws)
  }
}
/** Extra command-line agents on this computer: {"name": ["command", "argument"]}. The task arrives on standard input. */
function customAgents(root: string): Record<string, string[]> {
  const file = resolve(root, '.anest', 'agents.json')
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
}
function pair(x: string, y: string): [Executor, Executor] {
  let custom = {}
  try { custom = customAgents(findRoot(process.cwd())) } catch {}
  return [parseFleet(x, custom)[0], parseFleet(y, custom)[0]]
}
/** The address of the private repository both computers can use, by default this project's own. */
function sharedRepo(root: string, name = 'origin') {
  return execFileSync('git', ['remote', 'get-url', name], { cwd: root, encoding: 'utf8' }).trim()
}

/** Ctrl+C, closing the terminal and "anest stop" all end the agents properly instead of leaving them behind. */
async function stoppable<T>(work: (stop: AbortController) => Promise<T>): Promise<T> {
  const stop = new AbortController()
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(s, () => stop.abort())
  return work(stop)
}

/** Notes are sent without waiting for the host, so a refusal only shows up at a later command. */
function showRefused(ws: JoinedWorkspace) {
  // An agent hears about its own notes. Commands that aren't about one claim report what is left.
  const own = ['next', 'run', 'recall', 'note'].includes(cmd) ? undefined : a[0]
  for (const r of ws.refused(own)) print(`NOT RECORDED, the host refused an earlier note: ${r.why}\n  Its text: ${r.text}`)
}

/** Windows PowerShell writes UTF-16, or its old local encoding, unless told otherwise. The first is read, the second can't be. */
function readText(file: string): string {
  const b = readFileSync(file)
  if (b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString('utf16le')
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b) }
  catch { throw new MapError('encoding', `Nothing was done: ${file} is not UTF-8. In PowerShell, write it with -Encoding utf8.`) }
}

/** The text of a note. Shells differ in what they do to quotes, so a text that arrived in pieces is refused, and a file always works. */
function noteText(what: string): string {
  const at = a.indexOf('--file')
  if (at >= 0) {
    const text = readText(need(at + 1, 'file')).trim()
    if (!text) throw new MapError('empty', 'That file is empty')
    return text
  }
  const text = need(1, what), more = a.slice(2).filter((x, i, rest) => x !== '--all' && x !== '--replaces' && rest[i - 1] !== '--replaces')
  if (more.length) throw new MapError('pieces', 'Nothing was recorded: your shell cut the text into pieces, probably at a quote. Write the text to a file and use --file FILE instead of the text.')
  return text
}

/** Commands that work the same on the host and on a joined computer. */
async function worker(ws: Workspace | JoinedWorkspace) {
  const map = ws.map
  switch (cmd) {
    case 'run': return print(await stoppable(stop => runFleet(ws, need(0, 'goal'), parseFleet(a[1] ?? 'claude:2', customAgents(ws.root)),
      { log: print, waitForOwner: true, stop: stop.signal })))
    case 'note': return print(`Recorded as #${await map.note('owner', a.join(' ') || need(0, 'text'))}`)
    case 'next': {
      const c = await ws.next(need(0, 'goal'), need(1, 'agent name'), '', a[2] ?? '')
      if (c) return print(`Claim: ${c.attempt.id}\n\n${brief(c)}\n\nWhen finished: ${CLI} submit ${c.attempt.id} "<what you did>"`)
      const s = await map.summary(a[0])
      return print(s.owed && !s.working ? 'Every gap is done, and a last full round of checks is running. Try again shortly.' : s.working ? `Nothing to claim right now: ${s.working} being worked on, ${s.waiting} waiting for them. Try again shortly.`
        : s.done === s.total && !s.owed ? 'The goal is complete. Nothing left to claim.'
        : `Nothing to claim, and the goal is not complete: ${s.done}/${s.total} done, ${s.human} waiting for the owner. Stop here.`)
    }
    case 'renew': await map.renew(need(0, 'claim')); return print('Renewed')
    case 'submit': {
      const r = await ws.submit(need(0, 'claim'), a.slice(1).join(' '))
      print(r)
      if (r.result !== 'accepted') process.exitCode = 1
      else if (ws instanceof Workspace) {
        // Nobody may be left to run the checks that were put off, so the last agent does.
        const goal = ws.map.gap(ws.map.attempt(a[0]).gap_id).goal_id, s = ws.map.summary(goal)
        if (s.done === s.total && s.owed && await ws.sweep(goal) && ws.map.summary(goal).done < s.total) print('A full round of checks found finished work that no longer passes. It is open again.')
      }
      return
    }
    case 'fact': case 'deadend': {
      const claim = need(0, 'claim'), text = noteText('text'), at = a.indexOf('--replaces')
      const o = { kind: cmd === 'fact' ? 'fact' as const : 'dead-end' as const, everywhere: a.includes('--all'),
        replaces: at < 0 ? undefined : Number(need(at + 1, 'memory number').replace('#', '')) }
      if (ws instanceof JoinedWorkspace) { await ws.tell('remember', [claim, text, o]); return print('Sent to the shared memory') }
      return print(`Recorded as #${ws.map.remember(claim, text, o)}`)
    }
    case 'handoff': {
      const args = [need(0, 'claim'), noteText('text')] as const
      if (ws instanceof JoinedWorkspace) await ws.tell('handoff', [...args]); else ws.map.handoff(...args)
      return print('Recorded')
    }
    case 'recall': return print(showMemory(await map.recall(a[0] ?? '', a.slice(1).join(' '))) || 'Nothing recorded about that.')
    case 'decide': return print(await map.decide(need(0, 'claim'), need(1, 'name'), need(2, 'value')))
    case 'split': await map.split(need(0, 'claim'), JSON.parse(readText(need(1, 'gaps file')))); await ws.cleanup(a[0]); return print('Split. Claim the next gap.')
    case 'ask': await map.ask(need(0, 'claim'), noteText('question')); await ws.cleanup(a[0]); return print('Asked. Claim the next gap.')
    case 'release': await ws.giveUp(need(0, 'claim'), a.slice(1).join(' ')); return print('Released')
    default: throw new MapError('usage', `Unknown command here: "${cmd}"\n\n${HELP}`)
  }
}
main().catch(e => { console.error(e instanceof MapError ? e.message : e); process.exitCode = 1 })
