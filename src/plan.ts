// Turns the owner's sentence into a goal. An agent of their choice writes the plan as a file. Anest
// adds it, and sends it back when a check proves nothing, so the agent never touches the map itself.
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { standing } from './always.ts'
import { MapError, type PlanStep } from './map.ts'
import { ALL_USED, CLI, UsageLimitError, watchPlans, type Executor, type RunOptions, type Turn } from './runner.ts'
import { readText } from './process.ts'
import type { Workspace } from './workspace.ts'

const ROUNDS = 4

/**
 * What an agent could get past without doing the work, as far as that shows in the plan itself: checks that
 * only look whether a file is there, and tests that the working agent would write or could change itself.
 */
export function weakChecks(plan: any, exists: (path: string) => boolean): string[] {
  const list = (x: any) => Array.isArray(x) ? x : [], path = (p: string) => p.replaceAll('\\', '/').replace(/^\.\//, '')
  const given = list(plan?.files).map(f => path(String(f?.path))), safe = [...given, ...list(plan?.protect).map(p => path(String(p)))]
  const kept = (p: string) => safe.some(s => p === s || p.startsWith(s.endsWith('/') ? s : `${s}/`))
  return list(plan?.gaps).flatMap(g => {
    const check = String(g?.check ?? '').trim()
    const parts = check.split(/\s*(?:&&|;)\s*/).filter(Boolean)
    if (parts.length && parts.every(p => /^(test|\[)\s+-[a-zA-Z]\s+[^\s|&]+(\s+\])?$/.test(p))) return [`"${g.key}" only looks whether something is there, so an empty file passes: ${check}`]
    const tests = [...check.matchAll(/(?<![\w./-])[\w./-]+\.\w+/g)].map(m => path(m[0])).filter(p => /(^|[/._-])(tests?|specs?|__tests__)([/._-]|$)/i.test(p) && !kept(p))
    return tests.map(p => exists(p) ? `"${g.key}" uses ${p}, which agents may change. Add it to "protect".`
      : `"${g.key}" uses ${p}, which doesn't exist, so the agent that does the work would write its own test. Put it in "files".`)
  })
}

/** dir is the checkout the owner is looking at. goal is one to continue. halted says that the owner's line was reached, though the plan was already there. */
export async function planGoal(ws: Workspace, planner: Executor, text: string, o: { dir: string; goal?: string; onStep?: (step: PlanStep) => void } & Pick<RunOptions, 'stop' | 'stopAt' | 'planWaitMs' | 'onUse' | 'log'>): Promise<{ id: string; said: string; tokens: number; unsaved: boolean; reopened: number; halted?: string }> {
  if (!text.trim()) throw new MapError('empty', 'Describe the goal first')
  for (const word of ws.map.blockedVendors()) if (planner.route.toLowerCase().includes(word)) throw new MapError('blocked', `${planner.name} uses "${word}", which you blocked. Nothing was started.`)
  if (o.goal) ws.map.goal(o.goal)
  let halted = ''
  const halt = new AbortController(), stop = AbortSignal.any([halt.signal, ...(o.stop ? [o.stop] : [])])
  const plans = watchPlans([planner], { ...o, log: l => o.log?.(l), end: why => { if (!stop.aborted) { halted = why; halt.abort() } } })
  const ask = async (prompt: string, session?: string) => {
    const watch = plans.watch(planner.name)
    try { const r = await planner.run(prompt, o.dir, session, stop, watch.heard); watch.done(r.plan); return r }
    catch (e) { if (o.stopAt !== undefined && e instanceof UsageLimitError) watch.done(ALL_USED); else watch.off(); throw e }
  }
  const name = `.anest/plan-${randomBytes(4).toString('hex')}.json`, file = join(o.dir, name)
  mkdirSync(join(o.dir, '.anest'), { recursive: true })
  const task = PLAN(text.trim(), name, o.goal ? CONTINUES(ws, o.goal) : '')
  let news = '', session: string | undefined, tokens = 0, hinted = false
  try {
    for (let round = 1; ; round++) {
      let r: Turn | null = null
      if (session) try { r = await ask(news, session) } catch (e) { if (stop.aborted) throw e /* Otherwise start over with the whole task. */ }
      r ??= await ask(news ? `${task}\n\n${news}` : task)
      if (o.stop?.aborted) throw new MapError('stopped', 'Stopped. No goal was added.')
      session = r.session; tokens += r.tokens
      try {
        if (!existsSync(file)) throw new MapError('no_plan', `There is no file ${name}`)
        let plan: any
        try { plan = JSON.parse(readText(file)) } catch (e: any) { throw new MapError('bad_plan', `The plan is not valid JSON: ${e.message}`) }
        // Said once. The planner may have a reason.
        const weak = hinted ? [] : o.goal
          ? weakChecks({ ...plan, protect: [...ws.map.goal(o.goal).protect, ...Array.isArray(plan?.protect) ? plan.protect : []] }, p => ws.ok(ws.root, 'cat-file', '-e', `${ws.resultBranch(o.goal!)}:${p}`))
          : weakChecks(plan, p => existsSync(join(o.dir, p)))
        if (weak.length) { hinted = true; throw new MapError('weak_check', `Some checks can pass without the work being done:\n${weak.map(w => `- ${w}`).join('\n')}\nMake them stronger. If one really can't be, leave it as it is, and it will be accepted.`) }
        o.log?.('Trying every check of the plan'); o.onStep?.('checking')
        const { id, unsaved, reopened } = await ws.plan({ ...plan, goal: o.goal }, { from: o.dir })
        ws.map.addTokens(id, tokens)
        return { id, said: r.text, tokens, unsaved, reopened, ...(halted && { halted }) }
      } catch (e) {
        // What the agent can't correct is for the owner.
        if (halted || !(e instanceof MapError) || round === ROUNDS || ['no_commit', 'not_found', 'moved'].includes(e.code)) throw e
        o.log?.(`The plan is not good enough yet: ${e.message.split('\n')[0]}`); o.onStep?.('correcting')
        news = `The plan was not added:\n${e.message}\n\nCorrect ${name}. It is tried again when you stop.`
      }
    }
  } catch (e) { throw halted ? new MapError('line', `${halted} No goal was added.`) : e } finally { rmSync(file, { force: true }); plans.sum() }
}

const CONTINUES = (ws: Workspace, goal: string) => `
This continues the goal "${ws.map.goal(goal).title}". What it has so far is on the branch ${ws.resultBranch(goal)}: read it there, for example with git show. Leave out the title. Use new keys. Where the owner wants something finished to change, give the new version of its test in "files": its gap opens again by itself.
`
const PLAN = (text: string, file: string, more: string) => `Plan this goal for a fleet of agents that work at the same time. Don't do the work yourself.

The goal, in the owner's words:
${text}
${more}${standing() && `\n${standing()}\n`}
1. Look at the project first, and search its shared memory: ${CLI} recall "" "<words>"
2. Decide how many gaps the goal needs. Every extra gap costs an agent that has to read into the project and a round of checks, so one agent does a small goal sooner and with far fewer tokens. If a single agent could finish it in a few minutes, plan exactly one gap. Otherwise split it into pieces that are each several minutes of real work and can mostly be done side by side in different files. Don't make gaps for small steps: put them in the gap they belong to. Each gap needs a check: a shell command that fails now and passes only when the gap is really done. Prefer real tests over looking for text or for files that are there.
3. Write the tests yourself, as "files" of the plan. Agents get them but can't change them. Name tests the project already has under "protect".
4. Write the plan as JSON (UTF-8) to ${file}, which Git ignores: {"title", "files":[{"path","content"}], "protect":["paths agents must not change"], "gaps":[{"key","title","spec","check","needs":["keys that must be done first"],"size":how much work it is next to the others, from 1 to 9}]}. Checks run in a POSIX shell, in fresh copies of the project. Dependencies named in a lock file are installed there; for anything else add "setup":"the command that installs them". A spec must be clear to an agent that never saw this conversation. The owner opens a page by double-clicking its index.html, and then browsers load no <script type="module"> from a file and fetch no files: plan a page without those, or give package.json a "start" script that serves it. This goes for the specs and for the tests.

Change nothing else in the project. When you stop, every check is tried. If one already passes or can't run, you get the plan back to correct it.

Nobody can answer questions now. If the goal can be read in different ways, take the most likely one and name it. End with two sentences in the owner's language: what you planned, and how you read the goal.`
