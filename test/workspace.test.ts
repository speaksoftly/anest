import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Workspace } from '../src/workspace.ts'
import { ClaudeCodeExecutor, runFleet } from '../src/runner.ts'

const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' }).trim()
function setup(gaps: any[], extra = {}) {
  const root = mkdtempSync(join(tmpdir(), 'anest-'))
  git(root, 'init', '-q', '-b', 'main')
  mkdirSync(join(root, 'tests')); writeFileSync(join(root, 'tests/t'), 'x'); writeFileSync(join(root, 'shared'), 'base\n')
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'init')
  const ws = new Workspace(root)
  const goal = ws.map.addGoal({ title: 'g', protect: ['tests'], gaps: gaps.map(g => ({ title: g.key, ...g })), ...extra })
  ws.startGoal(goal)
  return { root, ws, goal, show: (f: string) => git(root, 'show', `${ws.resultBranch(goal)}:${f}`) }
}

test('passing work is merged to the result branch and the owner branch is untouched', async () => {
  const { root, ws, goal, show } = setup([{ key: 'a', check: 'test -f a' }])
  const before = git(root, 'rev-parse', 'main')
  const c = ws.next(goal, 'x')!
  writeFileSync(join(c.dir, 'a'), 'hi')
  assert.equal((await ws.submit(c.attempt.id)).result, 'accepted')
  assert.equal(show('a'), 'hi')
  assert.equal(git(root, 'rev-parse', 'main'), before)
  assert.equal(git(root, 'status', '--porcelain'), '')
  assert.equal(existsSync(c.dir), false)
})
test('failing work is not merged and can be fixed in place', async () => {
  const { ws, goal } = setup([{ key: 'a', check: 'grep -q good a' }])
  const c = ws.next(goal, 'x')!
  writeFileSync(join(c.dir, 'a'), 'bad')
  const r = await ws.submit(c.attempt.id)
  assert.equal(r.result, 'failed')
  writeFileSync(join(c.dir, 'a'), 'good')
  assert.equal((await ws.submit(c.attempt.id)).result, 'accepted')
})
test('changing the files that define done is refused', async () => {
  const { ws, goal } = setup([{ key: 'a', check: 'true' }])
  const c = ws.next(goal, 'x')!
  writeFileSync(join(c.dir, 'tests/t'), 'weaker')
  const r = await ws.submit(c.attempt.id)
  assert.ok(r.result === 'failed' && /tests\/t/.test(r.detail))
})
test('a conflict asks for a merge without using up a submission', async () => {
  const { ws, goal, show } = setup([{ key: 'a', check: 'true' }, { key: 'b', check: 'true' }])
  const a = ws.next(goal, 'x')!, b = ws.next(goal, 'y')!
  writeFileSync(join(a.dir, 'shared'), 'from a\n'); writeFileSync(join(b.dir, 'shared'), 'from b\n')
  assert.equal((await ws.submit(a.attempt.id)).result, 'accepted')
  const r = await ws.submit(b.attempt.id)
  assert.equal(r.result, 'conflict')
  assert.equal(ws.map.attempt(b.attempt.id).submissions, 0)
  assert.throws(() => git(b.dir, 'merge', ws.resultBranch(goal)))
  writeFileSync(join(b.dir, 'shared'), 'from a\nfrom b\n')
  git(b.dir, 'add', '-A'); git(b.dir, 'commit', '-qm', 'merge')
  assert.equal((await ws.submit(b.attempt.id)).result, 'accepted')
  assert.equal(show('shared'), 'from a\nfrom b')
})
test('work that breaks an already accepted gap is refused', async () => {
  const { ws, goal } = setup([{ key: 'a', check: 'grep -q base shared', priority: 1 }, { key: 'b', check: 'true' }])
  const a = ws.next(goal, 'x')!
  await ws.submit(a.attempt.id)
  const b = ws.next(goal, 'x')!
  writeFileSync(join(b.dir, 'shared'), 'broken')
  assert.equal((await ws.submit(b.attempt.id)).result, 'failed')
})
test('simultaneous submissions both land', async () => {
  const keys = ['a', 'b', 'c', 'd']
  const { ws, goal, show } = setup(keys.map(key => ({ key, check: `sleep 0.2; test -f ${key}` })))
  const cs = keys.map(k => ws.next(goal, k)!)
  for (const c of cs) writeFileSync(join(c.dir, c.gap.key), c.gap.key)
  const rs = await Promise.all(cs.map(c => ws.submit(c.attempt.id)))
  assert.ok(rs.every(r => r.result === 'accepted'))
  for (const k of keys) assert.equal(show(k), k)
})
test('a fleet finishes dependent gaps, retrying with the failure in hand', async () => {
  const { ws, goal } = setup([{ key: 'a', check: 'test -f a' }, { key: 'b', check: 'grep -q ok b', needs: ['a'] }])
  const out = await runFleet(ws, goal, { name: 'fake', async run(prompt, dir) {
    if (prompt.includes('gap: a')) writeFileSync(join(dir, 'a'), '')
    else writeFileSync(join(dir, 'b'), prompt.includes('did not go through') ? 'ok' : 'no')
    return { text: 'did it', tokens: 10 }
  } }, { agents: 2, idleMs: 5 })
  assert.equal(out.done, 2)
  assert.equal(ws.map.goal(goal).tokens_used, 30)
})
test('an agent that cannot run frees its gap and stops instead of looping', async () => {
  const { ws, goal } = setup([{ key: 'a', check: 'true' }])
  const out = await runFleet(ws, goal, new ClaudeCodeExecutor('/nonexistent/claude'), { agents: 1, idleMs: 5 })
  assert.equal(out.done, 0); assert.equal(out.ready, 1); assert.equal(out.errors.length, 3)
})
test('Claude Code output is read for result, usage and errors', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fake-'))
  const bin = (name: string, body: string) => { const p = join(dir, name); writeFileSync(p, `#!/bin/sh\ncat >/dev/null\n${body}\n`); chmodSync(p, 0o755); return p }
  const good = bin('good', `echo '{"is_error":false,"result":"done","usage":{"input_tokens":2,"output_tokens":3}}'`)
  assert.deepEqual(await new ClaudeCodeExecutor(good).run('hi', dir), { text: 'done', tokens: 5 })
  const bad = bin('bad', `echo '{"is_error":true,"result":"limit reached"}'`)
  await assert.rejects(new ClaudeCodeExecutor(bad).run('hi', dir), /limit reached/)
})
