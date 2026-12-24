import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { McpSession } from '../src/mcp.ts'
import { PanelDesk } from '../src/panel.ts'

const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' }).trim()
function project() {
  const root = mkdtempSync(join(tmpdir(), 'anest-'))
  git(root, 'init', '-q', '-b', 'main'); writeFileSync(join(root, 'f'), ''); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'init')
  return root
}
async function agent(cwd: string, name: string, wait?: number) {
  const s = new McpSession(cwd, wait)
  await s.handle({ id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', clientInfo: { name } } })
  const call = async (tool: string, args = {}) => {
    const r: any = await s.handle({ id: 1, method: 'tools/call', params: { name: tool, arguments: args } })
    return { text: r.result.content[0].text as string, failed: !!r.result.isError }
  }
  return { call, close: () => s.close() }
}

test('agents of two vendors share memory from different worktrees of one project', async () => {
  const root = project(), tree = join(mkdtempSync(join(tmpdir(), 'tree-')), 't')
  git(root, 'worktree', 'add', '-q', '-b', 'other', tree)
  const claude = await agent(root, 'claude-code'), codex = await agent(tree, 'codex')
  assert.match((await codex.call('recall')).text, /Nothing/)
  assert.equal(existsSync(join(root, '.anest')), false, 'looking leaves no files behind')
  await claude.call('remember', { text: 'login done, tests next', kind: 'handoff' })
  assert.match((await codex.call('recall', { words: 'login' })).text, /handoff, from claude-code .*tests next/)
  assert.equal(git(root, 'status', '--porcelain'), '')
})
test('an agent can plan a goal, and another one can finish it', async () => {
  const root = project(), planner = await agent(root, 'claude-code'), worker = await agent(root, 'codex')
  const goal = /goal_\w+/.exec((await planner.call('add_goal', { title: 'G', files: [{ path: 't/a', content: 'yes' }], gaps: [{ key: 'a', title: 'A', check: 'cmp a t/a' }] })).text)![0]
  const task = (await worker.call('claim_gap', { goal })).text
  const claim = /Claim: (\S+)/.exec(task)![1], dir = /only inside (.+)\.\n/.exec(task)![1]
  writeFileSync(join(dir, 'a'), 'no')
  assert.match((await worker.call('submit', { claim })).text, /Not accepted.*2 left/s)
  writeFileSync(join(dir, 'a'), 'yes')
  assert.match((await worker.call('submit', { claim })).text, /Accepted/)
  assert.match((await planner.call('goals')).text, /1\/1 done/)
  assert.equal(git(root, 'show', `anest/${goal}/result:a`), 'yes')
})
test('a slow check is answered in time and its result can be fetched', async () => {
  const a = await agent(project(), 'x', 50)
  const add = (check: string) => a.call('add_goal', { title: 'G', gaps: [{ key: 'a', title: 'A', check }] })
  const goals = async (want: RegExp) => { let r = await a.call('goals'); for (let i = 0; i < 100 && !want.test(r.text); i++) { await new Promise(r => setTimeout(r, 50)); r = await a.call('goals') } return r.text }
  assert.match((await add('sleep 0.6')).text, /Still trying/)
  assert.match(await goals(/already passes/), /Nothing was added/)
  assert.match((await add('sleep 0.6; test -f a')).text, /Still trying/)
  const goal = /goal_\w+/.exec(await goals(/goal_/))![0]
  const c = (await a.call('claim_gap', { goal })).text, claim = /Claim: (\S+)/.exec(c)![1]
  writeFileSync(join(/Work only inside (.+)\.$/m.exec(c)![1], 'a'), '')
  let r = await a.call('submit', { claim }); assert.match(r.text, /Still checking/)
  for (let i = 0; i < 100 && /Still/.test(r.text); i++) r = await a.call('submit', { claim })
  assert.match(r.text, /Accepted/)
})
test('an agent that disconnects gives its gap back, and mistakes are explained', async () => {
  const root = project(), a = await agent(root, 'x'), b = await agent(root, 'y')
  const goal = /goal_\w+/.exec((await a.call('add_goal', { title: 'G', gaps: [{ key: 'a', title: 'A', check: 'test -f a' }] })).text)![0]
  await a.call('claim_gap', { goal })
  assert.match((await b.call('claim_gap', { goal })).text, /Nothing to claim/)
  await a.close()
  assert.match((await b.call('claim_gap', { goal })).text, /Claim:/)
  for (const [tool, args, why] of [['remember', {}, /Missing text/], ['nope', {}, /no tool/], ['submit', { claim: 'try_0' }, /No attempt/], ['remember', { text: 'x', kind: 'decision' }, /kind/]] as const) {
    const r = await b.call(tool, args); assert.ok(r.failed); assert.match(r.text, why)
  }
  const outside = await (await agent(mkdtempSync(join(tmpdir(), 'none-')), 'x')).call('recall')
  assert.ok(outside.failed); assert.match(outside.text, /not in a Git project/)
})
test('the tool server speaks one JSON message per line', async () => {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/cli.ts', import.meta.url)), 'mcp'], { cwd: project(), stdio: ['pipe', 'pipe', 'ignore'] })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const send = (m: any) => child.stdin.write(typeof m === 'string' ? m : `${JSON.stringify(m)}\n`)
  const get = async () => JSON.parse((await lines.next()).value!)
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', clientInfo: { name: 'x', version: '1' } } })
  assert.equal((await get()).result.serverInfo.name, 'anest')
  send({ jsonrpc: '2.0', method: 'notifications/initialized' }); send('nonsense\n')
  assert.equal((await get()).error.code, -32700)
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
  const { tools } = (await get()).result
  assert.ok(tools.some((t: any) => t.name === 'recall' && t.inputSchema.type === 'object'))
  child.stdin.end()
  assert.equal(await new Promise(r => child.on('close', r)), 0)
})
test('the panel sees a goal from any worktree, and answers, stops and checks what it is given', async () => {
  const root = project(), desk = new PanelDesk(), a = await agent(root, 'x')
  assert.deepEqual(desk.view({ path: root })!.goals, [])
  assert.equal(desk.view({ path: tmpdir() }), null)
  const goal = /goal_\w+/.exec((await a.call('add_goal', { title: 'G', gaps: [{ key: 'a', title: 'A', check: 'test -f a' }] })).text)![0]
  const claim = /Claim: (\S+)/.exec((await a.call('claim_gap', { goal })).text)![1]
  await a.call('ask_owner', { claim, question: 'red or blue?' })
  const [q] = desk.view({ path: root })!.goals[0].questions
  assert.deepEqual(desk.counts({ roots: [root, '/gone'] }).questions.map(x => x.text), ['red or blue?'])
  assert.throws(() => desk.answer({ root, id: q.id, text: ' ' }), /Write an answer/)
  desk.answer({ root, id: q.id, text: 'blue' })
  assert.match((await a.call('claim_gap', { goal })).text, /blue/)
  assert.match(desk.start({ root, goal, agents: 'claude：2， codex+low' }).command, new RegExp(`cli\\.ts" run ${goal} "claude:2,codex\\+low"$`))
  for (const agents of ['', 'gpt', 'claude:1; rm -rf /', '$(x)/y', 'claude&calc']) assert.throws(() => desk.start({ root, goal, agents }), /Can't read|which agents/)
  assert.throws(() => desk.stop({ root, fleet: 'none' }), /not running/)
})
