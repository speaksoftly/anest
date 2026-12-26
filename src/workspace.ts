// Git side: every attempt works in its own worktree, and only verified merges reach the shared
// result branch. The owner's own branches and checkout are never touched.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, appendFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { availableParallelism } from 'node:os'
import { joinAreas, spread } from './areas.ts'
import { GoalMap, MapError, UNSET, type Claim, type Gap, type Goal, type NewGap, type NewGoal } from './map.ts'
import { always } from './always.ts'
import { runCheck } from './process.ts'

export const CHECK_TIMEOUT_MS = 10 * 60_000

export function findRoot(cwd: string): string {
  try { return dirname(execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()) }
  catch (e: any) {
    if (e.code === 'ENOENT') throw new MapError('no_git', 'Git was not found. Install it, or check that it is on your PATH.')
    if (/not a git repository/i.test(e.stderr ?? '')) throw new MapError('no_project', 'This folder is not a Git project. Go to your project, or make one here: git init, then a first commit.')
    throw new MapError('git', String(e.stderr || e.message).trim())
  }
}

/** A file that defines what done means, such as a test. Agents start with it and can't change it. */
export interface GoalFile { path: string; content: string }

export type Next = Claim & { dir: string; previousBranch: string; setup: string }

const INSTALLS: [string, string][] = [['pnpm-lock.yaml', 'pnpm install --frozen-lockfile'], ['yarn.lock', 'yarn install --frozen-lockfile'], ['bun.lock', 'bun install --frozen-lockfile'],
  ['bun.lockb', 'bun install --frozen-lockfile'], ['package-lock.json', 'npm ci'], ['uv.lock', 'uv sync'], ['poetry.lock', 'poetry install']]
/** What installs the dependencies of the project in dir, because a fresh copy has only what Git knows. Empty when there is nothing to install. */
export function setupCommand(goal: Goal, dir: string): string {
  if (goal.setup !== null) return goal.setup
  for (const [file, cmd] of INSTALLS) if (existsSync(join(dir, file))) return cmd
  try {
    const p = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    if (Object.keys({ ...p.dependencies, ...p.devDependencies }).length) return 'npm install --no-package-lock'
  } catch {}
  return ''
}
/** Folders that installing fills. They stay between checks, everything else starts clean. */
const INSTALLED = ['node_modules', '.venv']
/** A new project often has no .gitignore yet. Installed packages are never part of the work. */
const NOT_WORK = INSTALLED.map(f => `:(exclude,glob)**/${f}/**`)
/** The first line, or what fits of it: a whole sentence, or else whole words. */
function titleOf(text: string): string {
  const line = text.split('\n')[0].trim()
  if (line.length <= 80) return line
  const start = line.slice(0, 79)
  return /^.+?[.!?。！？](?=\s|$|[^\x00-\x7f])/.exec(start)?.[0] ?? `${/^.{40,79}(?=\s)/.exec(line)?.[0] ?? start}…`
}
const NO_CHECK = 'The whole has no check yet, so nobody could tell when it is done. Name the command that checks it, as you were told at the start.'
export type SubmitResult =
  | { result: 'accepted'; commit: string }
  | { result: 'conflict'; detail: string }
  | { result: 'failed'; detail: string; submissionsLeft: number }

/** The Git work that is the same on the host and on a computer that joined it. */
export class GitSide {
  root: string
  constructor(root: string) {
    this.root = resolve(root)
    mkdirSync(join(this.root, '.anest', 'wt'), { recursive: true })
    const exclude = join(this.root, '.git', 'info', 'exclude')
    mkdirSync(dirname(exclude), { recursive: true })
    if (!existsSync(exclude) || !readFileSync(exclude, 'utf8').includes('.anest/')) appendFileSync(exclude, '\n.anest/\n')
  }

  git(cwd: string, ...args: string[]): string {
    return execFileSync('git', ['-c', 'user.name=Anest', '-c', 'user.email=anest@localhost', '-c', 'core.hooksPath=/dev/null',
      '-c', 'commit.gpgsign=false', '-c', 'fetch.fsckObjects=true', ...args],
      { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20, windowsHide: true }).trim()
  }
  ok(cwd: string, ...args: string[]) { try { this.git(cwd, ...args); return true } catch { return false } }

  resultBranch(goalId: string) { return `anest/${goalId}/result` }
  worktree(attemptId: string) { return join(this.root, '.anest', 'wt', attemptId) }
  branch(attemptId: string) { return `anest/try/${attemptId}` }
  sha(branch: string) { return this.git(this.root, 'rev-parse', '--verify', `refs/heads/${branch}`) }
  has(commit: string) { return this.ok(this.root, 'cat-file', '-e', `${commit}^{commit}`) }

  /** Read straight from a worktree's files, because starting Git just to ask is slow, above all on Windows. */
  private meta(dir: string, file: string): string | null {
    try { return readFileSync(resolve(dir, readFileSync(join(dir, '.git'), 'utf8').replace('gitdir:', '').trim(), file), 'utf8').trim() } catch { return null }
  }
  protected merging(dir: string) { return this.meta(dir, 'MERGE_HEAD') !== null }
  protected head(dir: string) {
    const head = this.meta(dir, 'HEAD') ?? ''
    return /^[0-9a-f]{40,64}$/.test(head) ? head : this.git(dir, 'rev-parse', 'HEAD')
  }

  /** With what an agent laid before it divided, when the part builds on that. A clash is left for the agent to edit. */
  protected open(attemptId: string, goalId: string, laid = ''): string {
    const dir = this.worktree(attemptId)
    this.git(this.root, 'worktree', 'add', '-q', '-b', this.branch(attemptId), dir, this.resultBranch(goalId))
    if (laid) this.ok(dir, 'merge', '-q', '--no-edit', laid)
    return dir
  }

  /** Commit everything in an attempt's directory and return the commit. */
  protected commit(attemptId: string, message: string): string {
    const dir = this.worktree(attemptId)
    this.git(dir, 'add', '-A', '--', '.', ...NOT_WORK)
    try { this.git(dir, 'commit', '-q', '--no-verify', '-m', `${message}\n\nAnest-Attempt: ${attemptId}`) }
    catch (e) { if (this.merging(dir) || !this.ok(dir, 'diff', '--cached', '--quiet')) throw e /* Otherwise nothing changed. */ }
    return this.head(dir)
  }

  /** Files that still contain conflict markers from an earlier merge. */
  protected unresolved(attemptId: string): string[] {
    const dir = this.worktree(attemptId)
    if (!this.merging(dir)) return []
    this.git(dir, 'add', '-A', '--', '.', ...NOT_WORK)
    try { this.git(dir, 'diff', '--cached', '--check'); return [] }
    catch (e: any) {
      return [...new Set<string>([...String(e.stdout).matchAll(/^(.+?):\d+: leftover conflict marker/gm)].map(m => m[1]))]
    }
  }

  /** Bring the newer shared result into an attempt, so its agent only has to edit files. */
  protected mergeShared(attemptId: string, goalId: string): SubmitResult {
    const dir = this.worktree(attemptId)
    this.ok(dir, 'merge', '-q', '--no-commit', '--no-ff', this.resultBranch(goalId))
    const files = this.git(dir, 'diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean)
    return { result: 'conflict', detail: CONFLICT(files) }
  }

  /** Save unfinished work on the attempt's branch, so it reaches whoever continues. */
  protected save(attemptId: string) {
    if (!existsSync(this.worktree(attemptId))) return
    try { this.commit(attemptId, 'Unfinished work') } catch { /* Best effort. Accepted work is never affected. */ }
  }

  cleanup(attemptId: string): void | Promise<void> { this.save(attemptId); this.removeWorktree(this.worktree(attemptId)) }
  protected removeWorktree(dir: string) {
    // An agent often gives up its claim from inside its directory, which can't be removed under its feet.
    if (`${resolve(process.cwd())}${sep}`.startsWith(`${dir}${sep}`)) return
    if (!this.ok(this.root, 'worktree', 'remove', '--force', dir)) try { rmSync(dir, { recursive: true, force: true }) } catch {}
  }

  /** Its work is in the shared result. */
  dropBranch(attemptId: string) { this.ok(this.root, 'branch', '-q', '-D', this.branch(attemptId)) }

  /** Pack branches for another computer, leaving out history it already has. */
  pack(branches: string[], have: string[]): Buffer {
    const known = have.filter(c => /^[0-9a-f]{40,64}$/.test(c) && this.has(c)).map(c => `^${c}`)
    const file = join(this.root, '.anest', `pack-${randomBytes(6).toString('hex')}`)
    try {
      this.git(this.root, 'bundle', 'create', '-q', file, ...branches.map(b => `refs/heads/${b}`), ...known)
      return readFileSync(file)
    } finally { rmSync(file, { force: true }) }
  }
  /** Read a pack. Only the named branches are taken from it. */
  unpack(data: Buffer, branches: string[]) {
    const file = join(this.root, '.anest', `pack-${randomBytes(6).toString('hex')}`)
    try {
      writeFileSync(file, data)
      this.git(this.root, 'fetch', '-q', '--no-tags', file, ...branches.map(b => `+refs/heads/${b}:refs/heads/${b}`))
    } finally { rmSync(file, { force: true }) }
  }
}

const CONFLICT = (files: string[]) => `The shared result moved while you worked. It was merged into your directory. Resolve the conflict markers in: ${files.join(', ')}. You don't need any git commands.`

/** The check of a gap that brings the rest of the goal into an area. */
const JOINS = /^git merge-base --is-ancestor ([0-9a-f]{40,64}) HEAD$/

/** Long enough to see that a check fails before any work. One that still runs by then has not passed. */
const PROVE_TIMEOUT_MS = 60_000
/** How many results are checked together at most. */
const BATCH = 32
/** How many checks run side by side. The agents need the rest of the computer. */
const SIDE_BY_SIDE = Math.min(8, Math.max(1, Math.floor(availableParallelism() / 2)))
/** Work through a list side by side. Starts nothing more once a piece of work returns true, and returns what is left. */
async function sideBySide<T>(items: T[], work: (item: T) => Promise<boolean | void>): Promise<T[]> {
  const left = [...items]
  let stop = false
  await Promise.all(Array.from({ length: Math.min(SIDE_BY_SIDE, items.length) }, async () => {
    while (left.length && !stop) if (await work(left.shift()!)) stop = true
  }))
  return left
}
/**
 * Runs checks side by side and returns one that fails, if any. Checks may get in each other's way, by
 * a shared file or port, so one only counts as failed when it also fails with nothing next to it.
 */
export async function firstFailure(cmds: string[], dir: string, took: (cmd: string, ms: number) => void = () => {}): Promise<{ cmd: string; output: string } | null> {
  const suspects: { cmd: string; output: string }[] = []
  const left = await sideBySide(cmds, async cmd => {
    const start = Date.now(), r = await runCheck(cmd, dir, CHECK_TIMEOUT_MS)
    took(cmd, Date.now() - start)
    if (!r.ok) suspects.push({ cmd, output: r.output })
    return !r.ok
  })
  for (const { cmd, output } of suspects) {
    const r = cmds.length > 1 && SIDE_BY_SIDE > 1 ? await runCheck(cmd, dir, CHECK_TIMEOUT_MS) : { ok: false, output }
    if (!r.ok) return { cmd, output: r.output }
  }
  return left.length ? firstFailure(left, dir, took) : null
}
function takeLock(file: string): boolean {
  try { writeFileSync(file, String(process.pid), { flag: 'wx' }); return true }
  catch (e: any) { if (e.code !== 'EEXIST') throw e; return false }
}
/** Whether the process that wrote this lock is gone. */
function abandoned(lock: string): boolean {
  try { process.kill(Number(readFileSync(lock, 'utf8')) || -1, 0); return false }
  catch (e: any) { return e.code === 'ESRCH' }
}
interface Entry { attemptId: string; head: string; note: string; gap: Gap; touched: string[]; ok: (r: SubmitResult) => void; bad: (e: unknown) => void }

/** The host: holds the map, runs every check and publishes results. */
export class Workspace extends GitSide {
  map: GoalMap
  constructor(root: string, map?: GoalMap) {
    super(root)
    this.map = map ?? spread(new GoalMap(join(this.root, '.anest', 'anest.db')), join(this.root, '.anest', 'maps'))
  }

  /** Add a goal and the branch its results go to. The owner's current commit is where agents start. */
  addGoal({ files = [], ...goal }: NewGoal & { files?: GoalFile[] }): string {
    const paths = this.planFiles(files)
    const id = this.map.addGoal({ ...goal, protect: [...new Set([...goal.protect ?? [], ...paths])] })
    this.startGoal(id, files)
    return id
  }
  startGoal(goalId: string, files: GoalFile[] = []) {
    const dir = join(this.root, '.anest', 'wt', `start-${goalId}`)
    if (files.length) this.git(this.root, 'worktree', 'add', '-q', '--detach', dir, 'HEAD')
    try { this.addFiles(dir, files); this.branches(goalId, files.length ? this.head(dir) : this.git(this.root, 'rev-parse', 'HEAD')) }
    finally { if (files.length) this.removeWorktree(dir) }
  }

  /** The branch for the result, and one for each map the goal is spread over. */
  private branches(goalId: string, commit: string) {
    for (const id of [goalId, ...this.map.areas(goalId).map(a => a.area_goal)]) this.git(this.root, 'branch', this.resultBranch(id), commit)
  }

  /**
   * Add a goal written by a planner, or continue the one it names, after trying every check. A check
   * that passes before any work, or can't run at all, would tell nobody when the gap is done.
   * A new goal starts at the commit checked out in from, which can be another worktree of the project.
   */
  async plan({ files = [], goal: existing, ...plan }: NewGoal & { files?: GoalFile[]; goal?: string }, o: { anyway?: boolean; from?: string } = {}): Promise<{ id: string; reopened: number; unsaved: boolean }> {
    const paths = this.planFiles(files), gaps = Array.isArray(plan.gaps) ? plan.gaps : []
    const base = existing ? this.sha(this.resultBranch(this.map.goal(existing).id)) : this.git(o.from ?? this.root, 'rev-parse', 'HEAD')
    const unsaved = !existing && !!this.git(o.from ?? this.root, 'status', '--porcelain')
    const goalSetup = { setup: existing ? this.map.goal(existing).setup : typeof plan.setup === 'string' ? plan.setup.trim() : null } as Goal
    const made = await this.copy(existing || 'plan', base, async dir => {
      this.addFiles(dir, files)
      const commit = this.head(dir), failed = await this.install(goalSetup, dir)
      if (failed) throw new MapError('bad_setup', `The project's dependencies can't be installed, so no check could be trusted. Nothing was added.\n${failed.cmd}\n${failed.output.trim().slice(-1500)}`)
      if (!o.anyway) {
        const bad: string[] = []
        await sideBySide(gaps.filter(g => g?.check), async g => {
          const r = await runCheck(g.check, dir, PROVE_TIMEOUT_MS)
          if (r.ok) bad.push(`"${g.key}" already passes before any work: ${g.check}`)
          else if (r.code === 126 || r.code === 127) bad.push(`"${g.key}" can't run: ${g.check}\n${r.output.trim().slice(-300)}`)
        })
        if (bad.length) throw new MapError('bad_check', `A check must fail now and pass only when its gap is done. Nothing was added.\n${bad.map(b => `- ${b}`).join('\n')}`)
      }
      if (!existing) {
        const id = this.map.addGoal({ ...plan, protect: [...new Set([...plan.protect ?? [], ...paths])] })
        this.branches(id, commit)
        return { id, reopened: 0 }
      }
      // A changed test can mean that finished work has to change too.
      const broken: string[] = []
      await sideBySide(this.map.acceptedChecks(existing), async cmd => { if (!(await runCheck(cmd, dir, CHECK_TIMEOUT_MS)).ok) broken.push(cmd) })
      for (const cmd of [...broken]) if ((await runCheck(cmd, dir, CHECK_TIMEOUT_MS)).ok) broken.splice(broken.indexOf(cmd), 1)
      this.map.extend(existing, gaps, [...plan.protect ?? [], ...paths], broken, () => this.ok(this.root, 'update-ref', `refs/heads/${this.resultBranch(existing)}`, commit, base))
      return { id: existing, reopened: broken.length }
    })
    this.tidy('plan')
    return { ...made, unsaved }
  }

  /** Add a goal, or go on with one, without a plan: one agent begins with the owner's words, and divides when that helps. */
  async start(words: string, o: { goal?: string; from?: string } = {}): Promise<string> {
    const text = words.trim(), title = titleOf(text)
    if (!text) throw new MapError('empty', 'Describe the goal first')
    const n = o.goal ? this.map.gaps(this.map.goal(o.goal).id).length + 1 : 1
    return (await this.plan({ title, goal: o.goal, gaps: [{ key: n > 1 ? `whole-${n}` : 'whole', title, spec: text, check: UNSET }] }, { from: o.from })).id
  }

  private planFiles(files: GoalFile[]): string[] {
    if (!this.ok(this.root, 'rev-parse', '--verify', '-q', 'HEAD')) throw new MapError('no_commit', 'This project has no commit yet. Make a first commit, then add the goal.')
    return files.map(f => {
      const p = typeof f?.path === 'string' && typeof f.content === 'string' ? f.path.replaceAll('\\', '/') : ''
      if (!p || /^\/|^[a-z]:|(^|\/)\.{0,2}(\/|$)|(^|\/)\.git(\/|$)/i.test(p)) throw new MapError('bad_file', `"${f?.path}" is not a file inside the project`)
      return p
    })
  }
  private addFiles(dir: string, files: GoalFile[]) {
    if (!files.length) return
    for (const f of files) {
      mkdirSync(dirname(join(dir, f.path)), { recursive: true })
      writeFileSync(join(dir, f.path), f.content)
    }
    this.git(dir, 'add', '-f', '--', ...files.map(f => f.path))
    if (!this.ok(dir, 'diff', '--cached', '--quiet')) this.git(dir, 'commit', '-q', '--no-verify', '-m', 'What this goal must pass')
  }

  /**
   * Work in a clean copy of a commit. Copies are kept and used again, because installing dependencies
   * for every check would take longer than the checks. A lock file keeps other processes out of one.
   */
  async copy<T>(goalId: string, commit: string, work: (dir: string) => Promise<T>): Promise<T> {
    let dir = '', lock = ''
    for (let n = 1; !dir; n++) {
      const at = join(this.root, '.anest', 'wt', `check-${goalId}-${n}`)
      lock = `${at}.lock`
      // A lock left by a crash is not taken over, because two processes could do that at once. tidy removes it.
      if (takeLock(lock)) dir = at
    }
    try {
      const again = existsSync(dir) && this.ok(dir, 'reset', '-q', '--hard') && this.ok(dir, 'checkout', '-q', '--detach', commit)
        && this.ok(dir, 'clean', '-ffdxq', ...INSTALLED.flatMap(f => ['-e', f]))
      if (!again) {
        this.removeWorktree(dir)
        this.git(this.root, 'worktree', 'prune')
        this.git(this.root, 'worktree', 'add', '-q', '--detach', dir, commit)
      }
      return await work(dir)
    } finally { rmSync(lock, { force: true }) }
  }
  /** Remove the copies nobody is using. */
  tidy(goalId: string) {
    const wt = join(this.root, '.anest', 'wt')
    for (const f of readdirSync(wt)) {
      if (!new RegExp(`^check-${goalId}-\\d+$`).test(f)) continue
      const lock = join(wt, `${f}.lock`)
      if (!takeLock(lock) && !abandoned(lock)) continue
      this.removeWorktree(join(wt, f))
      for (const end of ['installed', 'lock']) rmSync(join(wt, `${f}.${end}`), { force: true })
    }
  }

  /** Agents that crashed leave their folders behind. Their files are saved on their branches, and the folders go. */
  clearLeftovers() {
    for (const id of this.map.longOver(readdirSync(join(this.root, '.anest', 'wt')).filter(f => f.startsWith('try_')))) this.cleanup(id)
  }

  /** Install dependencies in a copy, unless the same ones are there already. Returns what went wrong. */
  async install(goal: Goal, dir: string): Promise<{ cmd: string; output: string } | null> {
    const cmd = setupCommand(goal, dir)
    if (!cmd) return null
    const lists = this.git(dir, 'ls-files', '-s', '--', '*package.json', '*lock*', '*requirements*.txt', '*pyproject.toml', '*go.sum', '.npmrc', '.yarnrc.yml')
    const mark = `${dir}.installed`, key = createHash('sha256').update(`${cmd}\n${lists}`).digest('hex')
    if (existsSync(mark) && readFileSync(mark, 'utf8') === key && INSTALLED.some(f => existsSync(join(dir, f)))) return null
    rmSync(mark, { force: true })
    const r = await runCheck(cmd, dir, CHECK_TIMEOUT_MS)
    if (!r.ok) return { cmd, output: r.output }
    writeFileSync(mark, key)
    return null
  }

  /** Claim a gap and prepare an isolated copy of the current shared result for it. */
  next(goalId: string, agent: string, role = '', model = ''): Next | null {
    const claim = this.claim(goalId, agent, role, model)
    if (!claim) return null
    try {
      const dir = this.open(claim.attempt.id, claim.gap.goal_id, claim.origin?.laid), rest = JOINS.exec(claim.gap.check_cmd)
      // The agent only has to edit files.
      if (rest) this.ok(dir, 'merge', '-q', '--no-commit', '--no-ff', rest[1])
      return { ...claim, dir, setup: setupCommand(claim.goal, dir) }
    } catch (e) { this.map.release(claim.attempt.id); throw e }
  }

  /** Claim without a local directory, for an agent on another computer. */
  claim(goalId: string, agent: string, role = '', model = ''): (Claim & { previousBranch: string }) | null {
    const claim = this.map.claim(goalId, agent, role, model)
    if (!claim) return null
    if (claim.previous) this.save(claim.previous.id)
    const from = claim.previous?.id ?? claim.origin?.attempt, branch = from ? this.branch(from) : ''
    return { ...claim, always: always(), previousBranch: branch && this.ok(this.root, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`) ? branch : '' }
  }

  /**
   * Divide a gap: its files so far become the ground every part starts on, and its session, when there is
   * one, is what the agents that take the parts remember. The ground is published with the first part that passes.
   */
  async divide(attemptId: string, parts: NewGap[], from: { session?: string; vendor?: string; computer?: string } = {}) {
    this.map.beginVerify(attemptId, 60_000)
    const left = this.unresolved(attemptId)
    if (left.length) throw new MapError('conflict', CONFLICT(left))
    if (this.map.gap(this.map.attempt(attemptId).gap_id).check_cmd === UNSET) throw new MapError('no_check', NO_CHECK)
    const laid = this.commit(attemptId, 'What the parts build on')
    this.map.split(attemptId, parts, { laid, session: from.session ?? '', vendor: from.vendor ?? '', computer: from.computer ?? '' })
    this.removeWorktree(this.worktree(attemptId))
  }

  /** Give up a claim. Its files stay for whoever continues. */
  async giveUp(attemptId: string, note = '') { this.map.release(attemptId, note); this.cleanup(attemptId) }

  async submit(attemptId: string, note = ''): Promise<SubmitResult> {
    const { gap } = this.map.beginVerify(attemptId, CHECK_TIMEOUT_MS + 60_000)
    const left = this.unresolved(attemptId)
    if (left.length) return { result: 'conflict', detail: CONFLICT(left) }
    const r = await this.verify(attemptId, this.commit(attemptId, `${gap.title}\n\n${note}`), note)
    if (r.result === 'conflict') return this.mergeShared(attemptId, gap.goal_id)
    if (r.result === 'accepted') { // Everything in it is already merged.
      this.removeWorktree(this.worktree(attemptId))
      this.dropBranch(attemptId)
    }
    else if (!r.submissionsLeft) this.cleanup(attemptId)
    return r
  }

  /**
   * Check a commit merged with the current shared result, and publish it when everything passes.
   * Results that arrive while others are being checked are taken together, so many agents finishing
   * at once share one round of checks instead of queueing for one each.
   */
  async verify(attemptId: string, head: string, note: string): Promise<SubmitResult> {
    const { gap } = this.map.beginVerify(attemptId, CHECK_TIMEOUT_MS + 60_000)
    if (gap.check_cmd === UNSET) return { result: 'failed', detail: NO_CHECK, submissionsLeft: 1 }
    const goal = this.map.goal(gap.goal_id), joins = JOINS.exec(gap.check_cmd)
    const touched = this.git(this.root, 'diff', '--name-only', '--no-renames', `${this.resultBranch(goal.id)}...${head}`).split('\n').filter(Boolean)
    const illegal = touched.filter(f => goal.protect.some(p => f === p || f.startsWith(p.endsWith('/') ? p : `${p}/`))
      // Bringing in the other areas also brings changes the owner made to these files.
      && !(joins && this.ok(this.root, 'diff', '--quiet', joins[1], head, '--', f)))
    if (illegal.length) return this.failed(attemptId, `These files define what "done" means and can't be changed: ${illegal.join(', ')}. Restore them.`)
    return new Promise((ok, bad) => {
      const line = this.waiting.get(goal.id)
      const entry = { attemptId, head, note, gap, touched, ok, bad }
      if (line) line.push(entry)
      else {
        const mine = [entry]
        this.waiting.set(goal.id, mine)
        void this.drain(goal.id, mine)
      }
    })
  }
  private waiting = new Map<string, Entry[]>()

  private async drain(goalId: string, line: Entry[]) {
    while (line.length) {
      const batch = line.splice(0, BATCH)
      try { await this.together(goalId, batch) } catch (e) { for (const x of batch) x.bad(e) }
    }
    this.waiting.delete(goalId)
  }

  /** Merge and check these results as one. When that fails, find out which of them is to blame. */
  private async together(goalId: string, batch: Entry[]): Promise<void> {
    const result = `refs/heads/${this.resultBranch(goalId)}`
    batch = batch.filter(x => { try { this.map.beginVerify(x.attemptId, CHECK_TIMEOUT_MS + 60_000); return true } catch (e) { x.bad(e); return false } })
    if (!batch.length) return
    const base = this.git(this.root, 'rev-parse', result)
    const taken: (Entry & { commit: string })[] = [], later: Entry[] = [], clashing: Entry[] = []
    let split: Entry[][] = [], published = false
    await this.copy(goalId, base, async check => {
      for (const x of batch) {
        // Two attempts at one gap never go together: the first to pass wins.
        if (taken.some(t => t.gap.id === x.gap.id)) { later.push(x); continue }
        if (this.ok(check, 'merge', '-q', '--no-ff', '-m', `Merge: ${x.gap.title}`, x.head)) {
          taken.push({ ...x, commit: this.head(check) })
          continue
        }
        this.ok(check, 'merge', '--abort')
        if (taken.length) clashing.push(x)
        else x.ok({ result: 'conflict', detail: '' })
      }
      if (taken.length) ({ again: split, published } = await this.settle(goalId, result, base, check, taken))
    })
    if (published) { const s = this.map.summary(goalId); if (s.done === s.total && !s.owed) this.tidy(goalId) }
    // What clashed with work that is now published has to be resolved. If some of that work failed, it may fit after all.
    if (!published) later.push(...clashing)
    else for (const x of clashing) x.ok({ result: 'conflict', detail: '' })
    for (const part of [...split, ...(later.length ? [later] : [])]) await this.together(goalId, part)
  }

  /** Run the checks and publish. Says whether they were published, and which groups to try again separately. */
  private async settle(goalId: string, result: string, base: string, check: string, taken: (Entry & { commit: string })[]): Promise<{ published: boolean; again: Entry[][] }> {
    const half = Math.ceil(taken.length / 2), halves = () => [taken.slice(0, half), taken.slice(half)]
    const own = new Set(taken.map(x => x.gap.check_cmd))
    // Every accepted check runs again too, so finishing one gap can't quietly break another.
    // When that would take long, the likely ones run now, and the full round follows beside the work.
    const { now, all } = this.earlier(goalId, own, taken), took = (cmd: string, ms: number) => this.map.took(goalId, cmd, ms)
    const r = await this.install(this.map.goal(goalId), check) ?? await firstFailure([...own], check, took) ?? await firstFailure(now, check, took)
    if (r) {
      const cmd = r.cmd
      if (taken.length === 1) {
        try { taken[0].ok(this.failed(taken[0].attemptId, `Check failed: ${cmd}\n${r.output}`)) } catch (e) { taken[0].bad(e) }
        return { published: false, again: [] }
      }
      const suspects = taken.filter(x => x.gap.check_cmd === cmd), rest = taken.filter(x => x.gap.check_cmd !== cmd)
      return { published: false, again: suspects.length && rest.length ? [rest, suspects] : halves() }
    }
    const done = this.map.acceptAll(taken, () => this.ok(this.root, 'update-ref', result, taken.at(-1)!.commit, base), all ? '' : base)
    if (!done.length) return { published: false, again: [taken] } // Another process published first, or a claim was lost. Look again.
    // The ground its parts were built on is in the result with them.
    for (const x of taken) for (const t of this.map.attempts(x.gap.id)) if (t.status === 'split') this.dropBranch(t.id)
    for (const x of taken) x.ok({ result: 'accepted', commit: x.commit })
    return { published: true, again: [] }
  }

  /** Which earlier checks to run before publishing, and whether those are all of them. */
  private earlier(goalId: string, own: Set<string>, taken: Entry[]): { now: string[]; all: boolean } {
    const others = this.map.acceptedChecks(goalId).filter(c => !own.has(c)), times = this.map.timings(goalId)
    const ms = (c: string) => (times.get(c) ?? 0) / SIDE_BY_SIDE
    if (others.reduce((n, c) => n + ms(c), 0) <= this.patienceMs) return { now: others, all: true }
    let left = this.patienceMs
    const near = this.map.checksNear(goalId, taken.map(x => x.gap.id), taken.flatMap(x => x.touched)).filter(c => !own.has(c))
    return { now: near.sort((a, b) => ms(a) - ms(b)).filter(c => (left -= ms(c)) >= 0), all: false }
  }
  /** Earlier checks run before every publication while a round of them takes no longer than this. */
  patienceMs = 30_000

  /**
   * Run every finished check on the newest result, if some were left out when it was published. Returns
   * false when there is nothing to do or another process is at it.
   */
  async sweep(goalId: string): Promise<boolean> {
    if (this.map.areas(goalId).length) return joinAreas(this, goalId)
    const holder = `${process.pid}-${randomBytes(4).toString('hex')}`, hold = () => this.map.takeDebt(goalId, holder, 60_000)
    if (!hold()) return false
    const keep = setInterval(() => { try { hold() } catch {} }, 20_000)
    try {
      const result = `refs/heads/${this.resultBranch(goalId)}`, tip = this.git(this.root, 'rev-parse', result)
      const broken = await this.copy(goalId, tip, async dir => {
        const failed = await this.install(this.map.goal(goalId), dir)
        if (failed) throw new Error(`${failed.cmd}: ${failed.output.trim().slice(-500)}`)
        const out: { cmd: string; output: string }[] = []
        for (let left = this.map.acceptedChecks(goalId); left.length;) {
          const r = await firstFailure(left, dir, (cmd, ms) => this.map.took(goalId, cmd, ms))
          if (!r) break
          out.push(r); left = left.filter(c => c !== r.cmd)
        }
        return out
      })
      this.map.settleDebt(goalId, holder, tip, () => this.git(this.root, 'rev-parse', result) === tip, broken)
      const s = this.map.summary(goalId)
      if (s.done === s.total && !s.owed) this.tidy(goalId)
      return true
    } finally { clearInterval(keep) }
  }

  private failed(attemptId: string, detail: string): SubmitResult {
    return { result: 'failed', detail, submissionsLeft: this.map.fail(attemptId, detail.slice(0, 4000)) }
  }
}
