// What Orca's panel can ask for. It runs as its own Node process ("anest panel"), because the
// runtime inside Orca may not have what the map needs. One JSON request and one answer per line.
import { randomBytes } from 'node:crypto'
import { existsSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'
import { always, setAlways } from './always.ts'
import { MapError, type PlanStep } from './map.ts'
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
export interface ProjectView { root: string; name: string; joined: boolean
  /** The folder is the project's main one, not a further worktree. */
  main: boolean; goals: GoalView[]
  /** An agent that is planning, or what went wrong with the last one. */
  planning: { id: string; words: string; problem: string | null; since: number; step: PlanStep } | null
  /** Programs of agents found on this computer. */
  installed: string[]
  /** How much of each vendor's plan is used, in percent, as its agents last said. */
  use: { vendor: string; at: number; all: number; '5h'?: number; week?: number }[]
  /** What the owner wants of every agent in every project. */
  always: string }
/** Where the owner wants agents to stop, as typed in the panel. Empty means no line. */
export interface Limits { fiveHour: string; week: string; minutes: string }
/** What happened to the workspace that shows a result, and how to use what is in it. */
/** Whether a page loads a module of its own, which browsers refuse for a page opened as a file. */
export const needsServer = (html: string) => [...html.replace(/<!--[^]*?-->/g, '').matchAll(/<script\b([^>]*)>([^]*?)<\/script/gi)].some(([, tag, code]) =>
  /\btype\s*=\s*["']?module\b/i.test(tag) && (/\bsrc\s*=\s*["']?(?!https?:|\/\/|data:)[^\s"'>]/i.test(tag) || /\b(?:from|import)\s*\(?\s*["']\.{0,2}\//.test(code)))

export interface Opened { how: 'new' | 'again' | 'updated' | 'beside'; page: string; script: string
  /** The page stays dead when it is opened as a file, because browsers load modules only from a web server. */
  served: boolean }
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
    const main = !statSync(join(path, '.git'), { throwIfNoEntry: false })?.isFile()
    return { root, name: basename(root), joined, main, installed: installedAgents(), always: always(), use: ws?.map.planUse() ?? [], planning: ws?.map.planning() ?? null, goals: (ws?.map.goals() ?? []).reverse().slice(0, GOALS).map(g => {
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
  start({ root, goal, agents, limits }: { root: string; goal: string; agents: string; limits?: Limits }) {
    const ws = this.workspace(root), stop = stopFlags(limits)
    if (goal === 'all') return { title: 'every goal', command: `${CLI} run all "${fleetSpec(root, agents)}"${stop}` }
    return { title: ws.map.goal(goal).title, command: `${CLI} run ${ws.map.goal(goal).id} "${fleetSpec(root, agents)}"${stop}` }
  }
  stop({ root, fleet }: { root: string; fleet: string }) { this.workspace(root).map.stopFleet(fleet); return null }
  /**
   * Before the owner opens a result again: bring the workspace they have for it up to date. One with work of
   * their own is left alone, and the result opens beside it.
   */
  look({ root, goal, path }: { root: string; goal: string; path?: string }): Opened {
    const ws = this.workspace(root), branch = ws.resultBranch(ws.map.goal(goal).id), files = ws.git(root, 'ls-tree', '-r', '--name-only', '-z', branch).split('\0')
    const page = files.filter(f => /(^|\/)index\.html$/i.test(f)).sort((x, y) => x.split('/').length - y.split('/').length)[0] ?? ''
    let script = ''
    if (files.includes('package.json')) try { const { scripts = {} } = JSON.parse(ws.git(root, 'show', `${branch}:package.json`)); script = ['dev', 'start'].find(s => scripts[s]) ?? '' } catch { /* Not for us to judge. */ }
    let how: Opened['how'] = 'new'
    if (path) {
      how = 'beside'
      if (ws.ok(path, 'merge-base', '--is-ancestor', branch, 'HEAD')) how = 'again'
      else if (ws.ok(path, 'merge-base', '--is-ancestor', 'HEAD', branch) && !ws.git(path, 'status', '--porcelain', '-uno') && ws.ok(path, 'merge', '--ff-only', '-q', branch)) how = 'updated'
    }
    return { how, page, script, served: !!page && !script && needsServer(ws.git(root, 'show', `${branch}:${page}`)) }
  }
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
  /** The command that starts on the owner's words when go is set, or else only lets an agent plan them. */
  plan({ root, text, agents, planner = '', goal, go, limits, fromMain }: { root: string; text: string; agents: string; planner?: string; goal?: string; go?: boolean; limits?: Limits; fromMain?: boolean }) {
    if (!text.trim()) throw new MapError('empty', 'Describe the goal first')
    const ws = this.workspace(root)
    if (!ws.ok(root, 'rev-parse', '--verify', '-q', 'HEAD')) throw new MapError('no_commit', 'This project has no commit yet. Make a first commit, then add the goal.')
    const spec = fleetSpec(root, agents), stop = stopFlags(limits)
    const who = planner.trim() ? fleetSpec(root, planner) : spec.split(',')[0].replace(/:\d+$/, '')
    // In a file, because every shell treats quotes and line breaks differently.
    const file = join(root, '.anest', `ask-${randomBytes(4).toString('hex')}.txt`)
    writeFileSync(file, text.trim())
    // Without a planner of the owner's choice nobody plans first: one agent begins, and divides when that is faster.
    const how = go && !planner.trim() ? 'start' : 'plan', whom = how === 'start' ? `"${spec}"` : `"${who}"${go ? ` "${spec}"` : ''}`
    return { command: `${CLI} ${how} --file "${file.replaceAll('\\', '/')}" ${whom}${goal ? ` --goal ${ws.map.goal(goal).id}` : fromMain ? ' --from-main' : ''}${stop}` }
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

function stopFlags(limits?: Limits): string {
  const number = (text = '', most: number) => {
    const t = text.replace(/[\s%％]/g, '')
    if (t && !(/^\d+$/.test(t) && +t >= 1 && +t <= most)) throw new MapError('bad_limit', `"${text}" is not a whole number from 1 to ${most}`)
    return t && String(+t)
  }
  const five = number(limits?.fiveHour, 99), week = number(limits?.week, 99), minutes = number(limits?.minutes, 10_000)
  const at = [five && `5h=${five}`, week && `week=${week}`].filter(Boolean).join(',')
  return `${at && ` --stop-at "${at}"`}${minutes && ` --minutes ${minutes}`}`
}

const METHODS = new Set(['view', 'counts', 'start', 'stop', 'answer', 'recall', 'remember', 'plan', 'archive', 'always', 'look'])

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
