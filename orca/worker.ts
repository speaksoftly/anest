// Anest inside Orca: fleets run in Orca's own terminals, questions reach the owner through Orca's
// notifications and status bar, and every agent Orca starts gets the shared memory as tools.
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { OrcaWorkerApi } from 'orca/worker'
import type { Limits } from '../src/panel.ts'
import type { State } from './protocol.ts'
import { CLI_FILE, NoNode, Service } from './service.ts'

const POLL_MS = 2000, MAX_PROJECTS = 30
const NO_LIMITS: Limits = { fiveHour: '', week: '', minutes: '' }
let end = () => {}

/** An agent starts its tools from its own folder, so they need a fixed address to find this copy of Anest. */
async function publishTools() {
  const dir = join(homedir(), '.anest')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'tools.mjs'), `// Written by Anest for Orca. Starts the shared memory tools, in projects that use Anest.
process.argv.splice(1, Infinity, 'anest', 'mcp', '--where-used')
await import(${JSON.stringify(pathToFileURL(CLI_FILE).href)})
`)
}

export default async function activate(orca: OrcaWorkerApi) {
  const service = new Service()
  let timer: ReturnType<typeof setTimeout> | undefined, ended = false
  end = () => { ended = true; clearTimeout(timer); service.close() }
  let shown = '', roots: string[] = [], asked: Set<string> | null = null
  const paths = new Map<string, { path: string; here: boolean; projectId: string | null; branch: string }>()

  const focused = async () => {
    const id = (await orca.host.call('workspace.readContext'))?.workspaceId
    if (!id) return null
    if (!paths.has(id)) {
      paths.clear()
      for (const w of (await orca.host.call('workspace.list')).workspaces)
        paths.set(w.id, { path: w.path, projectId: w.projectId ?? null, branch: w.branch ?? '', here: (w.hostId === null || w.hostId === 'local') && !/^[\\/]{2}wsl/i.test(w.path) })
    }
    const w = paths.get(id)
    return w ? { id, ...w } : null
  }
  /** What the owner used last, by project, so agents and limits chosen for one project are never offered in another. */
  const used = async <T>(key: 'usedAgents' | 'usedLimits') => { const u = await orca.storage.get(key); return (u && typeof u === 'object' && !Array.isArray(u) ? u : {}) as Record<string, T> }
  const remember = async (root: string, agents: string, limits: Limits = NO_LIMITS) => {
    for (const [key, value] of [['usedAgents', agents], ['usedLimits', limits]] as const) {
      const { [root]: _, ...others } = await used<typeof value>(key)
      await orca.storage.set(key, Object.fromEntries([[root, value], ...Object.entries(others)].slice(0, MAX_PROJECTS)))
    }
  }

  /** The workspaces that show results, by goal. */
  const results = async () => { const known = await orca.storage.get('opened'); return (known && typeof known === 'object' && !Array.isArray(known) ? known : {}) as Record<string, string> }

  const state = async (): Promise<State> => {
    const base = { detail: '', project: null, agents: '', limits: NO_LIMITS, place: { is: 'main' as const, branch: '' } }
    const w = await focused()
    if (!w) return { ...base, problem: 'no-project' }
    if (!w.here) return { ...base, problem: 'elsewhere' }
    try {
      const project = await service.call('view', { path: w.path })
      if (project?.goals.length && !roots.includes(project.root)) {
        roots = [project.root, ...roots].slice(0, MAX_PROJECTS)
        await orca.storage.set('projects', roots)
      }
      const agents = project ? (await used<string>('usedAgents'))[project.root] ?? String((await orca.settings.get('agents')) ?? '') : ''
      return { ...base, problem: project ? 'none' : 'no-project', project, agents,
        place: { is: !project || project.main ? 'main' : Object.values(await results()).includes(w.id) ? 'result' : 'other', branch: w.branch }, limits: { ...NO_LIMITS, ...project && (await used<Limits>('usedLimits'))[project.root] } }
    } catch (e: any) {
      if (e instanceof NoNode) return { ...base, problem: 'node', detail: e.message.slice(0, 300) }
      throw e
    }
  }
  const here = async () => {
    const w = await focused(), s = await state()
    if (!w || !s.project) throw new Error(s.problem === 'node' ? `Anest needs Node.js 22.18 or newer. ${s.detail}` : 'Open a Git project first')
    return { place: s.place.is, workspaceId: w.id, projectId: w.projectId, root: s.project.root, goals: s.project.goals }
  }

  const terminal = (workspaceId: string, title: string, command: string) => orca.host.call('terminal.create', { workspaceId, title: `Anest: ${title.replace(/\s+/g, ' ')}`.slice(0, 80), command })

  const refresh = async () => {
    const s = await state(), now = JSON.stringify(s)
    if (now !== shown) { shown = now; orca.panels.post('state', s) }
    if (s.problem === 'node') return
    const { working, questions } = await service.call('counts', { roots })
    const zh = String(await orca.storage.get('locale') ?? '').toLowerCase().startsWith('zh')
    const text = [working ? `${working} ${zh ? '个进行中' : 'working'}` : '', questions.length ? `${questions.length} ${zh ? '个等你决定' : 'for you'}` : ''].filter(Boolean).join(' · ') || 'Anest'
    await orca.host.call('statusBar.update', { id: 'anest', text, tone: questions.length ? 'warning' : 'neutral',
      tooltip: questions[0] ? `${questions[0].project}: ${questions[0].text}`.slice(0, 250) : 'Anest' })
    // What was already waiting when Orca started is in the status bar. Only new questions interrupt.
    for (const q of asked ? questions.filter(q => !asked!.has(q.id)).slice(0, 3) : [])
      await orca.host.call('notifications.show', { title: `${zh ? 'Anest 等你决定' : 'Anest needs you'}: ${q.project}`.slice(0, 100), body: q.text.slice(0, 300) })
    asked = new Set(questions.map(q => q.id))
  }
  let running: Promise<void> | null = null
  const soon = () => running ??= refresh().catch(e => orca.log(`Refresh failed: ${e?.message ?? e}`)).finally(() => { running = null })
  const loop = async () => { await soon(); if (!ended) timer = setTimeout(loop, POLL_MS) }

  /** After a change by the owner the panel should show it at once. */
  const act = <T>(work: (input: T) => Promise<unknown>) => async (input: any) => { await work(input); await running; await soon(); return null }

  orca.panels.handle('state', async ({ locale }) => { await orca.storage.set('locale', locale); return state() })
  orca.panels.handle('start', act(async ({ goal, agents, limits }: { goal: string; agents: string; limits?: Limits }) => {
    const { root, workspaceId } = await here()
    const { title, command } = await service.call('start', { root, goal, agents, limits })
    await terminal(workspaceId, title, command)
    await remember(root, agents, limits)
  }))
  orca.panels.handle('stop', act(async ({ fleet }: { fleet: string }) => service.call('stop', { root: (await here()).root, fleet })))
  // The result opens as a workspace of its own, so the owner reviews and merges it the way they do everything in Orca.
  orca.panels.handle('look', async ({ goal }) => {
    const { goals, projectId, root } = await here(), g = goals.find(g => g.id === goal)
    if (!g || !projectId) throw new Error('This project is not available')
    const opened = await results()
    const old = opened[goal] && (await orca.host.call('workspace.list')).workspaces.find(w => w.id === opened[goal])
    const r = await service.call('look', { root, goal, ...(old && { path: old.path }) })
    if (old && r.how !== 'beside') { await orca.host.call('workspace.open', { workspaceId: old.id }); return r }
    await orca.host.call('workspace.create', { projectId, name: g.title.slice(0, 60), baseBranch: g.branch, open: true })
      .then(async ({ workspaceId }) => {
        const { [goal]: _, ...others } = opened
        await orca.storage.set('opened', Object.fromEntries([[goal, workspaceId], ...Object.entries(others)].slice(0, 100)))
      })
    return r
  })
  orca.panels.handle('answer', act(async ({ id, text }: { id: string; text: string }) => service.call('answer', { root: (await here()).root, id, text })))
  orca.panels.handle('archive', act(async ({ goal }: { goal: string }) => service.call('archive', { root: (await here()).root, goal })))
  orca.panels.handle('remember', act(async ({ text }: { text: string }) => service.call('remember', { root: (await here()).root, text })))
  orca.panels.handle('always', act(async ({ text }: { text: string }) => service.call('always', { text })))
  orca.panels.handle('recall', async ({ words }) => service.call('recall', { root: (await here()).root, words }))
  // Planning runs in Anest's own terminal, not through Orca's agent start, which can't name a model.
  orca.panels.handle('plan', act(async ({ text, agents, goal, go, limits }: { text: string; agents: string; goal?: string; go?: boolean; limits?: Limits }) => {
    const { root, workspaceId, place } = await here()
    const { command } = await service.call('plan', { root, fromMain: place === 'result', text, agents, goal, go, limits, planner: String((await orca.settings.get('planner')) ?? '') })
    await terminal(workspaceId, text, command)
    await remember(root, agents, limits)
    // The new goal should show up in the status bar even if the owner looks at another project by then.
    if (!roots.includes(root)) { roots = [root, ...roots].slice(0, MAX_PROJECTS); await orca.storage.set('projects', roots) }
  }))
  orca.commands.register('anest.next', async () => {
    const { questions } = await service.call('counts', { roots })
    return questions[0] ? `${questions[0].project}: ${questions[0].text}` : 'Nothing needs you right now.'
  })
  orca.events.on('workspace.changed', () => { void soon() })

  const known = await orca.storage.get('projects')
  if (Array.isArray(known)) roots = known.filter((r): r is string => typeof r === 'string')
  await publishTools().catch(e => orca.log(`Shared memory tools are not available: ${e.message}`))
  void loop()
}

export function deactivate() { end() }
