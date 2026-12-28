import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { basename, resolve } from 'node:path'
import { always, alwaysFile, setAlways } from './always.ts'
import { MapError, plain } from './map.ts'
import { runAll } from './queue.ts'
import { Workspace, findRoot } from './workspace.ts'
import { JoinedWorkspace, invitation, isJoined, join } from './remote.ts'
import { clearMail, hostGit, hostHttp, isPublic } from './hub.ts'
import { serve } from './server.ts'
import { CLI, brief, parseFleet, runFleet, type Executor, type PlanUse, type Uses } from './runner.ts'
import { readText } from './process.ts'
import { trial } from './trial.ts'
import { serveMcp, showMemory } from './mcp.ts'
import { servePanel } from './panel.ts'
import { planGoal } from './plan.ts'

const HELP = `anest - agents working around a shared goal map

For you:
  anest plan "<what you want>" [agent] [fleet]
                                    let an agent write the plan; with a fleet, start on it at once
                                    --file FILE in place of a long text, --goal <id> to continue a goal,
                                    --from-main to start from the project's main folder and not the worktree you are in
  anest start "<what you want>" [fleet]
                                    start at once, without a plan: one agent begins alone and divides into up to
                                    as many as the fleet has when that is faster (default claude:5).
                                    Takes --file, --goal, --from-main, --stop-at and --minutes as below
  anest goal <plan.json>            add a goal: {title, protect:[], files:[{path,content}], tokenBudget, setup, gaps:[{key,title,spec,check,needs}]}
                                    with goal:<id> it continues that goal; checks that already pass are refused unless you add --anyway
  anest results [goal]              how each model did: finished, failed its check, gave up, minutes per piece
  anest report <goal>               what you should know: choices agents made, open ends, what changed
  anest budget <goal> <tokens>      stop claiming after this many tokens; 0 for no limit
  anest archive <goal>              put a goal away; its result and memory stay
  anest status [goal]               progress and questions waiting for you
  anest ui [port]                   open a local page with progress and questions
  anest answer <question> <text>    answer a question so agents can continue
  anest run <goal> [fleet]          run agents with your own accounts, e.g. claude:2,codex:1 (default claude:2)
                                    with "all" as the goal they do every goal, one after the other
                                    --stop-at 50 ends them when 50% of any limit of your plan is used, --minutes 60 after an hour.
                                    --stop-at "5h=50,week=65" draws a line for each limit; one that is not named does not count.
                                    plan takes both, too, and a fleet it starts shares them
  anest stop <goal>                 stop its running agents; their unfinished files are kept
  anest note <text>                 tell every agent of this project something
  anest always [text]               what you want of every agent in every project; without a text, show it
  anest assign <goal> <gap> <agent> hierarchy strategy only
  anest keep <claude|codex> <percent>
                                    leave this share of your plan to yourself (default 10); agents wait or hand over
  anest block <vendor>              never start agents that use this vendor, model or address
  anest trial <agent> <agent>       check that two agents really share memory, using sample data only

An agent is claude, codex, an OpenCode model such as openrouter/<model>, or a name from .anest/agents.json.
Add @model and +effort if you like: claude@opus+high, codex+low. Codex uses medium effort unless you say otherwise.

Several computers, one map:
  anest host git [address]          share this map through a private Git repository, by default this project's own
  anest host [port] [address]       or over your own private network
  anest invite <name> git|<url> [address]
                                    create an invitation for one computer
  anest revoke <name>
  anest join <invitation> <folder>  on the other computer; then use run and the agent commands in that folder

For agents:
  anest next <goal> <agent> [model] claim a gap
  anest renew <claim>
  anest submit <claim> [note]       check the work and merge it if it passes
  anest fact|deadend|handoff|decide|split|ask|release <claim> ...    with --file FILE in place of a long text
  anest check <claim> "<command>"   say what shows that the work is done, where nobody else has
  anest recall <goal> [words]       search the shared memory
  anest mcp                         the shared memory and map as tools, for any agent that supports MCP`

// Node's advice to programmers would only worry the owner.
process.noDeprecation = true
let [cmd, ...a] = process.argv.slice(2)
const need = (i: number, what: string) => { if (!a[i]) throw new MapError('usage', `Missing ${what}. All commands: ${CLI} help`); return a[i] }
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
  const onUse = (vendor: string, use: PlanUse) => { try { map.planUsed(vendor, use) } catch { /* The map was busy. The next word about it will do. */ } }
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
      const { stopAt, minutes } = lines(), { text, goal, dir } = wanted(root)
      const custom = customAgents(root), [who = 'claude', spec] = a, [planner] = parseFleet(who, custom)
      if (spec) parseFleet(spec, custom) // A typing error should show before the wait, not after it.
      entitle(text)
      print(`${planner.name} is planning. This can take some minutes.`)
      const id = randomBytes(4).toString('hex'), beat = () => { try { map.planSeen(id, text) } catch { /* The map was busy. Try again next time. */ } }
      beat()
      const timer = setInterval(beat, 5000)
      const r = await stoppable(stop => planGoal(ws, planner, text, { dir, goal, stop: stop.signal, stopAt, onUse, log: print,
        onStep: step => { try { map.planStep(id, step) } catch { /* Only for show. */ } } }), minutes)
        .then(r => { map.planEnded(id); return r }, e => { if (over) e = new MapError('over', `${over} No goal was added.`); map.planEnded(id, String(e.message)); throw e instanceof MapError ? e : new MapError('planner', `${planner.name}: ${e.message}`) }).finally(() => clearInterval(timer))
      print(`${r.said}\n\n${map.goal(r.id).title} (${r.id}): ${map.summary(r.id).total} gaps`)
      if (r.unsaved) print('Agents start from your last commit. Changes you have not committed are not included.')
      if (r.reopened) print(`${r.reopened} finished checks no longer pass, so their gaps are open again.`)
      if (r.halted) {
        print(r.halted)
        // The panel shows it beside the goal, where the owner expects agents at work.
        if (spec) { const name = randomBytes(2).toString('hex'); map.fleetSeen(name, r.id, spec); map.fleetEnded(name, r.halted) }
        return
      }
      if (!spec) return
      cmd = 'run'; a = [r.id, spec]
      return main()
    }
    case 'start': {
      lines()
      const { text, goal, dir } = wanted(root), spec = a[0] ?? 'claude:5'
      parseFleet(spec, customAgents(root))
      const id = await ws.start(text, { goal, from: dir })
      cmd = 'run'; a = [id, spec]
      return main()
    }
    case 'run': {
      const { stopAt, minutes } = lines()
      const spec = a[1] ?? 'claude:2', fleet = parseFleet(spec, customAgents(root)), size = `${fleet.length} ${fleet.length === 1 ? 'agent' : 'agents'} on: `
      ws.clearLeftovers()
      const work = (goal: string, stop: AbortController, waitForOwner: boolean) => {
        const name = randomBytes(2).toString('hex')
        const beat = () => { try { if (map.fleetSeen(name, goal, spec)) stop.abort() } catch { /* The map was busy. Try again next time. */ } }
        beat()
        const timer = setInterval(beat, 1000)
        return runFleet(ws, goal, fleet, { log: print, waitForOwner, name, stop: stop.signal, stopAt, onUse })
          .then(r => { map.fleetEnded(name, r.halted || over || r.errors.at(-1)); if (r.halted) stop.abort(); return r }, e => { map.fleetEnded(name, String(e.message)); throw e })
          .finally(() => clearInterval(timer))
      }
      if (need(0, 'goal') === 'all') {
        entitle('every goal')
        print(`${size}every goal, one after the other`)
        const r = await stoppable(stop => runAll(map, goal => work(goal, stop, false), { log: print, stop: stop.signal }), minutes)
        print(`\n${r.done} goals are complete.${r.open.map(g => `\n${g.title}: ${g.done} of ${g.total} pieces done${g.human ? `, ${g.human} need your answer` : ''}`).join('')}`)
        for (const e of new Set(r.errors)) print(`Problem: ${e}`)
        if (r.open.length && r.errors.length) process.exitCode = 1
        return
      }
      const { id, title } = map.goal(a[0])
      entitle(title)
      print(size + title)
      return report(await stoppable(stop => work(id, stop, true), minutes), id)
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
      const repo = await sharedRepo(root, a[1]), h = hostGit(ws, repo, { log: print })
      writeFileSync(resolve(root, '.anest', 'mailbox'), h.address.slice(4), { mode: 0o600 })
      for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(s, () => h.close().finally(() => process.exit()))
      return print('Answering joined computers through the shared repository.\nInvite one with: anest invite <name> git\nKeep this running. Press Ctrl+C to stop.')
    }
    case 'invite': {
      const name = need(0, 'computer name'), where = need(1, 'git or the address of this computer')
      const host = where === 'git' ? `git+${map.id()}+${await sharedRepo(root, a[2])}` : where.replace(/\/$/, '')
      return print(`On the other computer, run:\n  anest join "${invitation(host, name, map.invite(name))}" <new folder>\nThis invitation is a password. It is shown only once.`)
    }
    case 'keep': {
      const n = Number(need(1, 'percent').replace('%', ''))
      map.leaveToOwner(need(0, 'claude or codex'), n)
      return print(n ? `Agents stop when ${100 - n}% of your ${a[0]} plan is used.` : `Agents may use all of your ${a[0]} plan.`)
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
    case 'report': return print(briefing(ws, map.goal(need(0, 'goal')).id))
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
/** The address of the private repository both computers can use: a remote of this project, by default origin, or an address. */
async function sharedRepo(root: string, name = 'origin') {
  const at = /[:/\\]/.test(name) ? name : execFileSync('git', ['remote', 'get-url', name], { cwd: root, encoding: 'utf8' }).trim()
  const open = await isPublic(at)
  if (open) throw new MapError('public', 'Nothing was shared: anybody can read that repository, and the shared memory and unfinished work would pass through it. Create a private one and give its address: anest host git <address>')
  if (open === null) print('Could not find out whether that repository is private. Make sure it is: the shared memory and unfinished work pass through it.')
  return at
}

/** Take an option and its value out of the command. */
const take = (flag: string) => {
  const i = a.indexOf(flag)
  if (i >= 0 && (!a[i + 1] || a[i + 1].startsWith('--'))) throw new MapError('usage', `Nothing was done: ${flag} needs a value after it`)
  return i < 0 ? undefined : a.splice(i, 2)[1]
}
/** What the owner asks for, the goal it continues, and the folder it starts from. The agents are left in the command. */
function wanted(root: string) {
  const file = take('--file'), goal = take('--goal'), text = file ? readText(file) : need(0, 'what you want')
  // The panel's way of passing the owner's words on.
  if (file && /^ask-[0-9a-f]{8}\.txt$/.test(basename(file))) rmSync(file, { force: true })
  if (!file) a.shift()
  const flag = a.indexOf('--from-main')
  if (flag >= 0) a.splice(flag, 1)
  return { text, goal, dir: flag < 0 ? checkout() : root }
}
/** Where the owner wants a run to end, whatever is left to do. */
let limits: { stopAt?: number | Uses; minutes?: number } | undefined, ends = 0, over = ''
/** Read once: when a fleet starts right after its plan, both share the same line and the same minutes. */
function lines() {
  if (limits) return limits
  const number = (flag: string, most: number) => {
    const text = take(flag), n = Number(text?.replace('%', ''))
    if (text !== undefined && !(n > 0 && n <= most)) throw new MapError('usage', `${flag} needs a number from 1 to ${most}`)
    return text === undefined ? undefined : n
  }
  // One line for every limit of the plan, or one for each: 5h=50,week=65
  // PowerShell takes the comma for a list and passes two arguments.
  const flag = a.indexOf('--stop-at')
  while (flag >= 0 && /^(5h|week)=/.test(a[flag + 1] ?? '') && /^(5h|week)=/.test(a[flag + 2] ?? '')) a.splice(flag + 1, 2, `${a[flag + 1]},${a[flag + 2]}`)
  const at = a[a.indexOf('--stop-at') + 1], named = a.includes('--stop-at') && at?.includes('=')
  if (named && !/^(5h|week)=[1-9]\d?%?(,(5h|week)=[1-9]\d?%?)?$/.test(at)) throw new MapError('usage', '--stop-at needs a percentage such as 50, or 5h=50,week=65')
  const stopAt = named ? Object.fromEntries(take('--stop-at')!.split(',').map(x => x.split('=')).map(([k, n]) => [k, parseInt(n)])) as Uses : number('--stop-at', 100)
  limits = { stopAt, minutes: number('--minutes', 10_000) }
  if (limits.minutes) ends = Date.now() + limits.minutes * 60_000
  return limits
}

/** Ctrl+C, closing the terminal and "anest stop" all end the agents properly instead of leaving them behind. */
async function stoppable<T>(work: (stop: AbortController) => Promise<T>, minutes = 0): Promise<T> {
  const stop = new AbortController()
  const timer = minutes ? setTimeout(() => { over = `Stopped: your ${minutes} minutes are over.`; print(over); stop.abort() }, Math.max(0, ends - Date.now())).unref() : undefined
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(s, () => stop.abort())
  try { return await work(stop) } finally { clearTimeout(timer) }
}

/** Notes are sent without waiting for the host, so a refusal only shows up at a later command. */
function showRefused(ws: JoinedWorkspace) {
  // An agent hears about its own notes. Commands that aren't about one claim report what is left.
  const own = ['next', 'run', 'recall', 'note'].includes(cmd) ? undefined : a[0]
  for (const r of ws.refused(own)) print(`NOT RECORDED, the host refused an earlier note: ${r.why}\n  Its text: ${r.text}`)
}

/** What the owner should know about a goal, as Markdown. Taken from the map, so no model can leave something out. */
function briefing(ws: Workspace, id: string): string {
  const { map } = ws, goal = map.goal(id), s = map.summary(id), branch = ws.resultBranch(id)
  const list = (title: string, items: string[], more = '') => items.length ? `\n## ${title}\n\n${items.map(x => `- ${x.trim().replace(/\n+/g, '\n  ')}`).join('\n')}${more}\n` : ''
  const base = ws.git(ws.root, 'merge-base', 'HEAD', branch), files = ws.git(ws.root, 'diff', '--stat=100', base, branch).split('\n').filter(Boolean).map(l => l.trim())
  const total = files.pop() ?? 'nothing yet'
  return `# ${goal.title}\n\n${s.done} of ${s.total} pieces done${s.done === s.total ? s.owed ? ', a last full round of checks is due' : ', and every check passes on the result' : ''}.${goal.tokens_used ? ` ${goal.tokens_used.toLocaleString('en')} tokens used.` : ''}\n`
    + list('Waiting for you', map.questions(id).map(q => `${q.text}\nAnswer: ${CLI} answer ${q.id} "<text>"`))
    + list('Choices agents made', map.decided(id).map(d => `${d.text} (${d.source}, for "${d.gap}")`))
    + list('Checks agents chose themselves', map.chosenChecks(id).map(c => `${c.check} (for "${c.gap}")`))
    + list('Notes left with finished pieces', map.handedOver(id, 30).map(h => `**${h.gap}** (${h.source}): ${h.text}`))
    + list('Who did it', map.results(id).map(r => `${r.model}: ${r.accepted} finished, ${r.rejected} failed their check, ${r.unfinished} gave up`))
    + list(`What changed: ${total}`, files.slice(0, 40), files.length > 40 ? `\n- and ${files.length - 40} more files` : '')
    + `\nSee everything: git diff ${base.slice(0, 12)} ${branch}\nTake it over: git merge ${branch}`
}

/** How a run ended, in words. */
function report(r: Awaited<ReturnType<typeof runFleet>>, goal = '') {
  print(`\n${r.done} of ${r.total} pieces done.${r.done === r.total && !r.owed ? ` The goal is complete.${goal && ` What you should know: ${CLI} report ${goal}`}` : ''}${r.human ? ` ${r.human} need your answer.` : ''}`)
  for (const e of new Set(r.errors)) print(`Problem: ${e}`)
  if (r.done < r.total && r.errors.length) process.exitCode = 1
  if (r.done < r.total && !r.human) print('Start the agents again to go on. Unfinished files are kept.')
}
/** Names the terminal, which a shell may have named after itself. */
const entitle = (what: string) => { if (process.stdout.isTTY) process.stdout.write(`\x1b]0;Anest: ${what.replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ').slice(0, 60)}\x07`) }
const checkout = () => execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()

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
    case 'run': {
      const { stopAt, minutes } = lines()
      return report(await stoppable(stop => runFleet(ws, need(0, 'goal'), parseFleet(a[1] ?? 'claude:2', customAgents(ws.root)),
        { log: print, waitForOwner: true, stop: stop.signal, stopAt }), minutes))
    }
    case 'always': {
      if (a.length) setAlways([always(), a[0] === '--file' ? readText(need(1, 'file')) : a.join(' ')].filter(Boolean).join('\n'))
      return print(`${always() || 'Nothing yet. Add something with: anest always "<text>"'}\n\nChange it in ${alwaysFile()}`)
    }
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
        const goal = ws.map.whole(ws.map.gap(ws.map.attempt(a[0]).gap_id).goal_id), s = ws.map.summary(goal)
        if ((s.done === s.total || !s.working) && s.owed && await ws.sweep(goal) && ws.map.summary(goal).done < s.total) print('A full round of checks found finished work that no longer passes. It is open again.')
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
    case 'decide': {
      const claim = need(0, 'claim'), was = take('--instead-of-file'), instead = was ? readText(was) : take('--instead-of'), file = take('--file'), [, name, value = file && readText(file).trim(), ...more] = a
      // A wrong value would mislead every agent, so nothing that looks like a mistake is settled.
      if (!name || !value || more.length || (file && a[2]) || [name, value].some(x => x.startsWith('--')))
        throw new MapError('usage', `Nothing was settled. Use: ${CLI} decide ${claim} NAME "<value>", or --file FILE in place of the value. To change a choice, add --instead-of "<value now>" or --instead-of-file FILE. Quotes that your shell cuts up need a file.`)
      const { value: now } = await map.decide(claim, name, value, instead)
      return print(now === plain(value) ? 'Settled.' : `Already settled, nothing was changed. Use: ${now}`)
    }
    case 'split': await map.split(need(0, 'claim'), JSON.parse(readText(need(1, 'gaps file')))); await ws.cleanup(a[0]); return print('Split. Claim the next gap.')
    case 'check': await map.setCheck(need(0, 'claim'), noteText('command')); return print('Set.')
    case 'ask': await map.ask(need(0, 'claim'), noteText('question')); await ws.cleanup(a[0]); return print('Asked. Claim the next gap.')
    case 'release': await ws.giveUp(need(0, 'claim'), a.slice(1).join(' ')); return print('Released')
    default: throw new MapError('usage', `Unknown command here: "${cmd}"\n\n${HELP}`)
  }
}
main().catch(e => { console.error(e instanceof MapError ? e.message : e); process.exitCode = 1 })
