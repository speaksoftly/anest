// What Orca's panel can ask for. It runs as its own Node process ("anest panel"), because the
// runtime inside Orca may not have what the map needs. One JSON request and one answer per line.
import { randomBytes } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'
import { always, setAlways } from './always.ts'
import { MapError } from './map.ts'
import { isJoined } from './remote.ts'
import { CLI, installedAgents, parseFleet } from './runner.ts'
import { Workspace, findRoot } from './workspace.ts'

export interface GoalView {
  id: string; title: string
  summary: { total: number; done: number; human: number; ready: number; working: number; waiting: number; owed: number }
  fleets: { name: string; agents: string; stopping: boolean }[]
  questions: { id: string; text: string; gap: string }[]
  gaps: { key: string; title: string; state: 'human' | 'working' | 'waiting' | 'ready'; failures: number }[]
  paused: { model: string; until: number }[]
  tokens: number
  /** How each model did. */
  results: { model: string; accepted: number; rejected: number }[]
  /** Choices agents made for everybody, newest first. */
  decided: { id: number; text: string; source: string; gap: string }[]
  /** What happened last, newest first. */
  recent: { at: number; type: string; gap: string; agent: string }[]
  /** Why the last agents stopped, when it was not because they were done. */
  problem: string
  branch: string
}
export interface ProjectView { root: string; name: string; joined: boolean; goals: GoalView[]
  /** An agent that is planning, or what went wrong with the last one. */
  planning: { id: string; words: string; problem: string | null } | null
  /** Programs of agents found on this computer. */
  installed: string[]
  /** What the owner wants of every agent in every project. */
  always: string }
export interface MemoryView { id: number; kind: string; text: string; source: string; gap: string }

const GOALS = 10, GAPS = 40

export class PanelDesk {
  private open = new Map<string, Workspace>()

  private workspace(root: string): Workspace {
    let ws = this.open.get(root)
    if (!ws) this.open.set(root, ws = new Workspace(root))
    return ws
  }
  private existing(root: string): Workspace | null { return existsSync(join(root, '.anest', 'anest.db')) ? this.workspace(root) : null }

  /** The project a folder belongs to, also from one of its worktrees. null when it isn't a Git project. */
  view({ path }: { path: string }): ProjectView | null {
    let root: string
    try { root = findRoot(path) } catch { return null }
    const joined = isJoined(root), ws = joined ? null : this.existing(root)
    return { root, name: basename(root), joined, installed: installedAgents(), always: always(), planning: ws?.map.planning() ?? null, goals: (ws?.map.goals() ?? []).reverse().slice(0, GOALS).map(g => {
      const o = ws!.map.overview(g.id, GAPS)
      return {
        id: o.id, title: o.title, summary: { ...o.summary }, tokens: o.tokens_used, problem: o.fleets.length ? '' : o.problem, branch: ws!.resultBranch(g.id),
        fleets: o.fleets.map(f => ({ name: f.name, agents: f.agents, stopping: !!f.stopping })),
        questions: o.questions.map(q => ({ id: q.id, text: q.text, gap: q.gap })),
        gaps: o.gaps.map(x => ({ key: x.key, title: x.title, state: x.state, failures: x.failures })),
        results: ws!.map.results(g.id).slice(0, 8).map(r => ({ model: r.model, accepted: r.accepted, rejected: r.rejected })),
        decided: ws!.map.decided(g.id, 20).map(({ id, text, source, gap }) => ({ id, text, source, gap })),
        recent: o.recent.slice(0, 8).map(e => ({ at: e.at, type: e.type, gap: e.gap ?? '', agent: e.agent ?? '' })),
        paused: o.paused.map(p => ({ model: p.model, until: p.until })),
      }
    }) }
  }
  /** Only the counts, for the status bar, over every project that is in use. */
  counts({ roots }: { roots: string[] }) {
    let working = 0
    const questions: { id: string; text: string; project: string }[] = []
    for (const root of roots) {
      const ws = existsSync(root) ? this.existing(root) : null
      for (const g of ws?.map.goals() ?? []) {
        working += ws!.map.summary(g.id).working
        for (const q of ws!.map.questions(g.id)) questions.push({ id: q.id, text: q.text, project: basename(root) })
      }
    }
    return { working, questions }
  }
  /** The command that runs a fleet. */
  start({ root, goal, agents }: { root: string; goal: string; agents: string }) {
    const ws = this.workspace(root)
    if (goal === 'all') return { title: 'every goal', command: `${CLI} run all "${fleetSpec(root, agents)}"` }
    return { title: ws.map.goal(goal).title, command: `${CLI} run ${ws.map.goal(goal).id} "${fleetSpec(root, agents)}"` }
  }
  stop({ root, fleet }: { root: string; fleet: string }) { this.workspace(root).map.stopFleet(fleet); return null }
  archive({ root, goal }: { root: string; goal: string }) { this.workspace(root).map.archive(goal); return null }
  answer({ root, id, text }: { root: string; id: string; text: string }) {
    if (!text.trim()) throw new MapError('empty', 'Write an answer first')
    this.workspace(root).map.answer(id, text.trim())
    return null
  }
  recall({ root, words }: { root: string; words: string }): MemoryView[] {
    return (this.existing(root)?.map.recall('', words) ?? []).map(({ id, kind, text, source, gap }) => ({ id, kind, text, source, gap }))
  }
  remember({ root, text }: { root: string; text: string }) { this.workspace(root).map.note('owner', text); return null }
  always({ text }: { text: string }) { setAlways(text); return null }
  /** The command that lets an agent plan the owner's words, and then starts the fleet when go is set. */
  plan({ root, text, agents, planner = '', goal, go }: { root: string; text: string; agents: string; planner?: string; goal?: string; go?: boolean }) {
    if (!text.trim()) throw new MapError('empty', 'Describe the goal first')
    const ws = this.workspace(root)
    if (!ws.ok(root, 'rev-parse', '--verify', '-q', 'HEAD')) throw new MapError('no_commit', 'This project has no commit yet. Make a first commit, then add the goal.')
    const spec = fleetSpec(root, agents)
    const who = planner.trim() ? fleetSpec(root, planner) : spec.split(',')[0].replace(/:\d+$/, '')
    // In a file, because every shell treats quotes and line breaks differently.
    const file = join(root, '.anest', `ask-${randomBytes(4).toString('hex')}.txt`)
    writeFileSync(file, text.trim())
    return { command: `${CLI} plan --file "${file.replaceAll('\\', '/')}" "${who}"${go ? ` "${spec}"` : ''}${goal ? ` --goal ${ws.map.goal(goal).id}` : ''}` }
  }
}

/** The agents the owner typed, checked, so a typing error shows up in the panel. */
function fleetSpec(root: string, agents: string): string {
  const spec = agents.replace(/[\s，、]+/g, ',').replace(/：/g, ':').replace(/^,|,$/g, '').replace(/,+/g, ',')
  if (!spec) throw new MapError('no_agents', 'Say which agents to use first')
  // Names from .anest/agents.json are checked by the fleet itself.
  if (!/^[\w./:@+,-]+$/.test(spec)) throw new MapError('bad_fleet', `Can't read "${agents}". Use something like claude:2,codex+low`)
  if (!existsSync(join(root, '.anest', 'agents.json'))) parseFleet(spec)
  return spec
}

const METHODS = new Set(['view', 'counts', 'start', 'stop', 'answer', 'recall', 'remember', 'plan', 'archive', 'always'])

export async function servePanel(input: Readable, output: Writable) {
  const desk = new PanelDesk()
  output.write('{"ready":true}\n')
  for await (const line of createInterface({ input })) {
    let id: unknown
    try {
      const m = JSON.parse(line)
      id = m.id
      if (!METHODS.has(m.method)) throw new MapError('unknown_method', `Unknown request ${m.method}`)
      output.write(`${JSON.stringify({ id, value: (desk as any)[m.method](m.args ?? {}) })}\n`)
    } catch (e: any) { output.write(`${JSON.stringify({ id, error: e?.message ?? String(e) })}\n`) }
  }
}
