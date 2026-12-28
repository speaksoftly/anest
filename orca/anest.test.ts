import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mount, mountWorker, test } from 'orca/testing'
import * as panel from './panel'
import * as worker from './worker'

const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' }).trim()
const cli = (cwd: string, ...a: string[]) => execFileSync('node', ['--disable-warning=ExperimentalWarning', new URL('../src/cli.ts', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'), ...a], { cwd, encoding: 'utf8' }).trim()
function project() {
  const root = join(mkdtempSync(join(tmpdir(), 'anest-orca-')), 'p'); mkdirSync(root)
  git(root, 'init', '-q', '-b', 'main'); writeFileSync(join(root, 'f'), ''); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'init')
  return root
}
/** The workspace the owner looks at. */
const at = { id: 'w1' }
function host(path: string, hostId = 'local', storage = {}, more: any[] = []) {
  return mockHost({
    storage,
    settings: { agents: '', planner: '' },
    results: {
      'workspace.readContext': () => ({ workspaceId: at.id, branch: 'main', displayName: 'x', terminals: [] }),
      'workspace.list': () => ({ workspaces: [{ id: 'w1', kind: 'worktree', name: 'x', path, branch: 'main', hostId, projectId: 'p1' }, ...more], truncated: false }),
      'workspace.create': { workspaceId: 'w2' }, 'workspace.open': { opened: true }, 'terminal.create': { terminalId: 't1' }, 'statusBar.update': { ok: true }, 'notifications.show': { delivered: true },
    },
  })
}
const until = async (what: () => unknown) => { for (let i = 0; i < 200; i++) { if (await what()) return; await new Promise(r => setTimeout(r, 50)) } assert.fail('Nothing happened in time') }

test('from a sentence to a running fleet, a question and an answer', async () => {
  const root = project(), more: any[] = [], h = host(root, 'local', {}, more), w = await mountWorker(worker, { host: h })
  try {
    assert.deepEqual((await w.request('state', { locale: 'zh-CN' }) as any).project.goals, [])
    assert.equal((await w.request('state', { locale: 'zh-CN' }) as any).agents, '', 'nothing is spent before the owner chose')
    const terminals = () => h.callsOf('terminal.create') as any[]
    await assert.rejects(w.request('plan', { text: 'x', agents: ' ' }))
    await w.request('plan', { text: 'A "landing" page', agents: 'v/m:2，codex+low' })
    const [, file, rest] = /plan --file "([^"]+)" (.*)/.exec(terminals()[0].command)!
    assert.equal(readFileSync(file, 'utf8'), 'A "landing" page'); assert.equal(rest, '"v/m"')

    writeFileSync(join(root, '../plan.json'), JSON.stringify({ title: 'Page', gaps: [{ key: 'a', title: 'A', check: 'test -f a' }] }))
    const goal = cli(root, 'goal', join(root, '../plan.json'))
    await until(() => w.posts.some((p: any) => JSON.stringify(p).includes(goal)))
    await assert.rejects(w.request('start', { goal, agents: 'nonsense' }))
    await w.request('start', { goal, agents: 'claude:3' })
    assert.match(terminals()[1].command, new RegExp(`run ${goal} "claude:3"`))
    assert.equal((await w.request('state', { locale: 'zh-CN' }) as any).agents, 'claude:3')

    const claim = /Claim: (\S+)/.exec(cli(root, 'next', goal, 'x'))![1]
    cli(root, 'ask', claim, 'Red or blue?')
    await until(() => h.callsOf('notifications.show').length)
    assert.equal(h.callsOf('notifications.show').length, 1)
    assert.match(JSON.stringify(h.callsOf('statusBar.update').at(-1)), /1 个等你决定/)
    const q = (await w.request('state', { locale: 'zh-CN' }) as any).project.goals[0].questions[0]
    await w.request('answer', { id: q.id, text: 'Blue' })
    assert.match(cli(root, 'next', goal, 'y'), /Blue/)

    await w.request('look', { goal })
    assert.deepEqual(h.callsOf('workspace.create'), [{ projectId: 'p1', name: 'Page', baseBranch: `anest/${goal}/result`, open: true }])
    await w.request('remember', { text: 'We ship on Tuesday' })
    // The same result again, a newer one, and one beside work of the owner.
    const copy = join(root, '../copy'), look = async () => (await w.request('look', { goal }) as any).how, commit = (cwd: string, f: string) => { writeFileSync(join(cwd, f), f); git(cwd, 'add', '-A'); git(cwd, 'commit', '-qm', f) }
    git(root, 'worktree', 'add', '-q', '-b', 'mine', copy, `anest/${goal}/result`)
    more.push({ id: 'w2', kind: 'worktree', name: 'Page', path: copy, branch: 'mine', hostId: 'local', projectId: 'p1' })
    assert.equal(await look(), 'again')
    const next = join(root, '../next'); git(root, 'worktree', 'add', '-q', next, `anest/${goal}/result`); commit(next, 'index.html')
    assert.deepEqual(await w.request('look', { goal }), { how: 'updated', page: 'index.html', script: '', served: false }); assert.ok(existsSync(join(copy, 'index.html')))
    assert.equal(h.callsOf('workspace.create').length, 1); assert.equal(h.callsOf('workspace.open').length, 2)
    commit(next, 'more'); writeFileSync(join(copy, 'index.html'), 'my own words')
    // A new goal doesn't start from the result the owner looks at. Elsewhere it starts where they are.
    at.id = 'w2'; assert.equal((await w.request('state', { locale: 'en' }) as any).place.is, 'result')
    await w.request('plan', { text: 'Something else', agents: 'claude' }); assert.match(terminals().at(-1).command, / --from-main$/)
    more.push({ ...more[0], id: 'w3' }); at.id = 'w3'; assert.deepEqual((await w.request('state', { locale: 'en' }) as any).place, { is: 'other', branch: 'mine' })
    await w.request('plan', { text: 'Something else', agents: 'claude' }); assert.ok(!terminals().at(-1).command.includes('--from-main')); at.id = 'w1'
    assert.equal(await look(), 'beside'); assert.equal(readFileSync(join(copy, 'index.html'), 'utf8'), 'my own words'); assert.equal(h.callsOf('workspace.create').length, 2)
    assert.equal((await w.request('recall', { words: 'tuesday' }) as any)[0].source, 'owner')
    assert.deepEqual(w.refusals, [])
  } finally { await w.deactivate() }
})
test('agents that Orca starts reach the memory of the folder they are in', async () => {
  const root = project(), w = await mountWorker(worker, { host: host(root) })
  try {
    assert.ok(existsSync(join(homedir(), '.anest', 'tools.mjs')))
    const { command, args } = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')).contributes.mcpServers[0]
    const list = () => JSON.parse(execFileSync(command, args, { cwd: root, encoding: 'utf8', input: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n' })).result.tools.length
    assert.equal(list(), 0); assert.ok(!existsSync(join(root, '.anest')))
    const call = (id: number, name: string, a: object) => JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: a } })
    const out = execFileSync(command, args, { cwd: root, encoding: 'utf8', input: `${call(1, 'remember', { text: 'from Orca' })}\n` })
    assert.match(out, /Recorded as #1/); assert.ok(list() > 5)
    assert.equal((await w.request('recall', { words: '' }) as any)[0].text, 'from Orca')
  } finally { await w.deactivate() }
})
test('a workspace on another machine is left alone', async () => {
  const w = await mountWorker(worker, { host: host(project(), 'ssh:box') })
  try { assert.equal((await w.request('state', { locale: 'en' }) as any).problem, 'elsewhere') } finally { await w.deactivate() }
})
test('the panel plans, starts, and answers', async () => {
  const goal = { id: 'g', title: 'Page', tokens: 0, branch: 'b', problem: '', decided: [], recent: [], results: [], fleets: [], paused: [], questions: [{ id: 'q', gap: 'A', text: 'Red or blue?' }], gaps: [], summary: { total: 1, done: 0, human: 1, ready: 0, working: 0, waiting: 0, owed: 0 } }
  const sent: any[] = [], note = (name: string) => (input: any) => { sent.push([name, input]); return null }
  const view = await mount(panel, { locale: 'zh-CN', host: mockHost({ requests: {
    state: { problem: 'none', detail: '', agents: 'claude:2', limits: { fiveHour: '', week: '', minutes: '' }, place: { is: 'main' as const, branch: '' }, project: { root: '/p', name: 'site', joined: false, main: true, installed: ['claude'], always: '', use: [], planning: null, goals: [goal] } },
    plan: note('plan'), start: note('start'), answer: note('answer') } as any }) })
  await view.type({ label: '新目标' }, '做一个网站'); await view.toggle({ label: '停止条件' }); await view.type({ label: '每周额度用到（%）' }, '65'); await view.press({ role: 'button', text: '开始规划' })
  await view.type({ label: '你的回答' }, '蓝色'); await view.press({ role: 'button', text: '发送' })
  // For a moment Orca sees no project, as when a result opens. What was typed must stay.
  const seen = { problem: 'none' as const, detail: '', agents: 'claude:2', limits: { fiveHour: '', week: '90', minutes: '20' }, place: { is: 'main' as const, branch: '' }, project: { root: '/p', name: 'site', joined: false, main: true, installed: ['claude'], always: '', use: [], planning: null, goals: [goal] } }
  await view.post('state', { ...seen, problem: 'no-project', project: null }); await view.post('state', seen)
  await view.press({ role: 'button', text: '启动' })
  const limits = { fiveHour: '', week: '65', minutes: '' }
  assert.deepEqual(sent, [['plan', { text: '做一个网站', agents: 'claude:2', limits, go: false }], ['answer', { id: 'q', text: '蓝色' }], ['start', { goal: 'g', agents: 'claude:2', limits }]])
  assert.deepEqual(view.errors, []); assert.deepEqual(view.warnings, [])
  await view.unmount()
})
test('a first user picks a found agent, and reads what is wrong in their language', async () => {
  const root = mkdtempSync(join(tmpdir(), 'anest-orca-')); git(root, 'init', '-q')
  const w = await mountWorker(worker, { host: host(root) })
  const view = await mount(panel, { locale: 'zh-CN', host: mockHost({ requests: {
    state: { problem: 'none', detail: '', agents: '', limits: { fiveHour: '', week: '', minutes: '' }, place: { is: 'main' as const, branch: '' }, project: { root, name: 'site', joined: false, main: true, installed: ['claude', 'opencode'], always: '', use: [], planning: null, goals: [] } },
    plan: (input: any) => w.request('plan', input) } as any }) })
  try {
    await view.type({ label: '新目标' }, '做一个网站'); await view.press({ role: 'button', text: 'claude:2' })
    assert.equal(view.valueOf({ label: '智能体' }), 'claude:2')
    await view.press({ role: 'button', text: '开始规划' }); await until(() => view.find({ text: /这个项目还没有提交/ }))
    await view.type({ label: '智能体' }, 'foo', { replace: true }); writeFileSync(join(root, 'f'), ''); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'x')
    await view.press({ role: 'button', text: '开始规划' }); await until(() => view.find({ text: /看不懂“foo”/ }))
  } finally { await view.unmount(); await w.deactivate() }
})
test('planning can go on into work, with the planner of the settings, and continue a goal', async () => {
  const root = project(), h = host(root), w = await mountWorker(worker, { host: h })
  try {
    writeFileSync(join(root, '../p2.json'), JSON.stringify({ title: 'G', gaps: [{ key: 'a', title: 'A', check: 'test -f a' }] }))
    const goal = cli(root, 'goal', join(root, '../p2.json'))
    await w.request('plan', { text: 'y', agents: 'claude:2', go: true, goal })
    assert.match((h.callsOf('terminal.create') as any[])[0].command, new RegExp(`start --file "[^"]+txt" "claude:2" --goal ${goal}$`))
    const limits = { fiveHour: '50%', week: '65', minutes: '30' }
    await w.request('plan', { text: 'y', agents: 'claude:2', go: true, limits }); await w.request('start', { goal, agents: 'claude:2', limits }); await w.request('start', { goal: 'all', agents: 'claude:2', limits: { ...limits, week: '', minutes: '' } })
    const commands = (h.callsOf('terminal.create') as any[]).slice(1).map(c => c.command)
    assert.match(commands[0], /"claude:2" --stop-at "5h=50,week=65" --minutes 30$/); assert.match(commands[1], /"claude:2" --stop-at "5h=50,week=65" --minutes 30$/); assert.match(commands[2], /run all "claude:2" --stop-at "5h=50"$/)
    assert.equal((await w.request('state', { locale: 'en' }) as any).limits.fiveHour, '50%')
    await assert.rejects(w.request('start', { goal, agents: 'claude:2', limits: { ...limits, week: '0' } }), /"0" is not a whole number from 1 to 99/)
  } finally { await w.deactivate() }
})
test('what the owner wrote stays until the plan is there', async () => {
  const goal = (id: string) => ({ id, title: id, tokens: 0, branch: 'b', problem: '', decided: [], recent: [], results: [], fleets: [], paused: [], questions: [], gaps: [], summary: { total: 1, done: 0, human: 0, ready: 1, working: 0, waiting: 0, owed: 0 } })
  const state = (...goals: string[]) => ({ problem: 'none' as const, detail: '', agents: 'claude:2', limits: { fiveHour: '', week: '', minutes: '' }, place: { is: 'main' as const, branch: '' }, project: { root: '/p', name: 'site', joined: false, main: true, installed: ['claude'], always: '', use: [], planning: null, goals: goals.map(goal) } })
  const view = await mount(panel, { locale: 'zh-CN', host: mockHost({ requests: { state: state('one'), plan: () => null } as any }) })
  await view.type({ label: '新目标' }, '做一个网站'); await view.press({ role: 'button', text: '开始规划' })
  assert.equal(view.valueOf({ label: '新目标' }), '做一个网站')
  const failed = state('one'); (failed.project as any).planning = { id: 'p1', words: '做', problem: '检查不合格', since: 0, step: 'checking' }
  await view.post('state', failed)
  assert.ok(view.find({ text: /规划没有成功/ })); assert.equal(view.valueOf({ label: '新目标' }), '做一个网站')
  await view.press({ role: 'button', text: '开始规划' })
  assert.ok(view.find({ text: /正在新终端里规划/ })); assert.ok(!view.find({ text: /规划没有成功/ }))
  await view.post('state', state('one', 'two'))
  assert.equal(view.valueOf({ label: '新目标' }), '')
  await view.unmount()
})
test('each project remembers its own agents', async () => {
  const one = project(), two = project(), storage = { usedAgents: { [one]: 'claude:3' } }
  for (const [root, agents] of [[one, 'claude:3'], [two, '']]) {
    const w = await mountWorker(worker, { host: host(root, 'local', storage) })
    try { assert.equal((await w.request('state', { locale: 'en' }) as any).agents, agents) } finally { await w.deactivate() }
  }
})
