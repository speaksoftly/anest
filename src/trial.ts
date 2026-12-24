// One test for every vendor: can work and knowledge pass between two agents through the map alone?
// The first agent is told a random code that appears nowhere in the project. It writes half the work
// and hands off. The second must finish using the map, and the check fails without the code.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Workspace } from './workspace.ts'
import { brief, type Executor } from './runner.ts'

export interface TrialResult { passed: boolean; steps: { from: string; to: string; ok: boolean; why: string; tokens: number; seconds: number }[] }

const CHECK = `// Prints OK when the badge is complete.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const b = JSON.parse(readFileSync('badge.json', 'utf8'))
const code = createHash('sha256').update(String(b.code)).digest('hex')
if (b.name !== 'Sample Conference') throw new Error('badge.json: name is wrong')
if (code !== readFileSync('check/code.sha256', 'utf8').trim()) throw new Error('badge.json: code is wrong')
if (!Array.isArray(b.colors) || b.colors.length !== 3) throw new Error('badge.json: colors must list three colors')
console.log('OK')
`

async function pass(from: Executor, to: Executor): Promise<TrialResult['steps'][number]> {
  const root = mkdtempSync(join(tmpdir(), 'anest-trial-'))
  const code = `K-${randomBytes(6).toString('hex')}`
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=Anest', '-c', 'user.email=anest@localhost', '-c', 'commit.gpgsign=false', ...a], { cwd: root, stdio: 'ignore' })
  const start = Date.now()
  let tokens = 0
  let ws: Workspace | undefined
  const done = (ok: boolean, why: string) => ({ from: from.name, to: to.name, ok, why, tokens, seconds: Math.round((Date.now() - start) / 1000) })
  try {
    git('init', '-q', '-b', 'main')
    mkdirSync(join(root, 'check'))
    writeFileSync(join(root, 'check/badge.mjs'), CHECK)
    writeFileSync(join(root, 'check/code.sha256'), createHash('sha256').update(code).digest('hex'))
    git('add', '-A'); git('commit', '-qm', 'Sample')
    ws = new Workspace(root)
    const goal = ws.map.addGoal({ title: 'Make a sample badge', protect: ['check'], gaps: [{ key: 'badge', title: 'Complete badge.json',
      spec: 'badge.json is an object with name ("Sample Conference"), code (the badge code, which an earlier agent was told) and colors (any three color names).',
      check: 'node check/badge.mjs' }] })
    ws.startGoal(goal)

    const one = ws.next(goal, 'first', '', from.name)!
    tokens += (await from.run(`${brief(one)}\n\nYou were told the badge code: ${code}\nThis is a handoff exercise. Create badge.json with only the name. Do not put the code in any file. Record the code as a fact, record a handoff that says what is done and what is next, then stop.`, one.dir)).tokens
    ws.map.release(one.attempt.id); ws.cleanup(one.attempt.id)
    const memory = ws.map.recall(goal, '')
    if (!memory.some(m => m.text.includes(code))) return done(false, `${from.name} did not write the code to the shared memory`)
    if (!memory.some(m => m.kind === 'handoff')) return done(false, `${from.name} did not leave a handoff`)

    const two = ws.next(goal, 'second', '', to.name)!
    tokens += (await to.run(brief(two), two.dir)).tokens
    const r = await ws.submit(two.attempt.id)
    return r.result === 'accepted' ? done(true, 'finished from the map alone') : done(false, `${to.name} did not finish: ${r.detail.trim().slice(0, 300)}`)
  } catch (e: any) { return done(false, String(e.message).slice(0, 300)) }
  finally {
    ws?.map.close()
    try { rmSync(root, { recursive: true, force: true }) } catch {}
  }
}

/** Runs both directions, so each agent has to write memory that the other can use. */
export async function trial(a: Executor, b: Executor, log: (l: string) => void = () => {}): Promise<TrialResult> {
  const steps = []
  for (const [x, y] of [[a, b], [b, a]]) {
    const s = await pass(x, y)
    log(`${s.ok ? 'PASS' : 'FAIL'}  ${s.from} -> ${s.to}: ${s.why} (${s.seconds}s, ${s.tokens} tokens)`)
    steps.push(s)
  }
  return { passed: steps.every(s => s.ok), steps }
}
