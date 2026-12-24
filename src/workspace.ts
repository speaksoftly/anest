// Git side: every attempt works in its own worktree, and only verified merges reach the shared
// result branch. The owner's own branches and checkout are never touched.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, appendFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { GoalMap, MapError, type Claim, type NewGoal } from './map.ts'
import { runCheck } from './process.ts'

export const CHECK_TIMEOUT_MS = 10 * 60_000

export function findRoot(cwd: string): string {
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd, encoding: 'utf8' }).trim()
  return dirname(common)
}

/** A file that defines what done means, such as a test. Agents start with it and can't change it. */
export interface GoalFile { path: string; content: string }

export type Next = Claim & { dir: string; previousBranch: string }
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

  protected open(attemptId: string, goalId: string): string {
    const dir = this.worktree(attemptId)
    this.git(this.root, 'worktree', 'add', '-q', '-b', this.branch(attemptId), dir, this.resultBranch(goalId))
    return dir
  }

  /** Commit everything in an attempt's directory and return the commit. */
  protected commit(attemptId: string, message: string): string {
    const dir = this.worktree(attemptId)
    this.git(dir, 'add', '-A')
    const merging = this.ok(dir, 'rev-parse', '--verify', '-q', 'MERGE_HEAD')
    if (merging || !this.ok(dir, 'diff', '--cached', '--quiet'))
      this.git(dir, 'commit', '-q', '--no-verify', '-m', `${message}\n\nAnest-Attempt: ${attemptId}`)
    return this.git(dir, 'rev-parse', 'HEAD')
  }

  /** Files that still contain conflict markers from an earlier merge. */
  protected unresolved(attemptId: string): string[] {
    const dir = this.worktree(attemptId)
    if (!this.ok(dir, 'rev-parse', '--verify', '-q', 'MERGE_HEAD')) return []
    this.git(dir, 'add', '-A')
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
    if (!this.ok(this.root, 'worktree', 'remove', '--force', dir)) try { rmSync(dir, { recursive: true, force: true }) } catch {}
  }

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

/** The host: holds the map, runs every check and publishes results. */
export class Workspace extends GitSide {
  map: GoalMap
  constructor(root: string, map?: GoalMap) {
    super(root)
    this.map = map ?? new GoalMap(join(this.root, '.anest', 'anest.db'))
  }

  /** Add a goal and the branch its results go to. The owner's current commit is where agents start. */
  addGoal({ files = [], ...goal }: NewGoal & { files?: GoalFile[] }): string {
    if (!this.ok(this.root, 'rev-parse', '--verify', '-q', 'HEAD')) throw new MapError('no_commit', 'This project has no commit yet. Make a first commit, then add the goal.')
    for (const f of files) {
      const p = typeof f?.path === 'string' && typeof f.content === 'string' ? f.path.replaceAll('\\', '/') : ''
      if (!p || /^\/|^[a-z]:|(^|\/)\.{0,2}(\/|$)|(^|\/)\.git(\/|$)/i.test(p)) throw new MapError('bad_file', `"${f?.path}" is not a file inside the project`)
    }
    const id = this.map.addGoal({ ...goal, protect: [...new Set([...goal.protect ?? [], ...files.map(f => f.path.replaceAll('\\', '/'))])] })
    this.startGoal(id, files)
    return id
  }

  startGoal(goalId: string, files: GoalFile[] = []) {
    if (!files.length) return void this.git(this.root, 'branch', this.resultBranch(goalId), 'HEAD')
    const dir = join(this.root, '.anest', 'wt', `start-${goalId}`)
    this.git(this.root, 'worktree', 'add', '-q', '-b', this.resultBranch(goalId), dir, 'HEAD')
    try {
      for (const f of files) {
        mkdirSync(dirname(join(dir, f.path)), { recursive: true })
        writeFileSync(join(dir, f.path), f.content)
      }
      this.git(dir, 'add', '-f', '--', ...files.map(f => f.path))
      if (!this.ok(dir, 'diff', '--cached', '--quiet')) this.git(dir, 'commit', '-q', '--no-verify', '-m', 'What this goal must pass')
    } finally { this.removeWorktree(dir) }
  }

  /** Claim a gap and prepare an isolated copy of the current shared result for it. */
  next(goalId: string, agent: string, role = '', model = ''): Next | null {
    const claim = this.claim(goalId, agent, role, model)
    if (!claim) return null
    try { return { ...claim, dir: this.open(claim.attempt.id, goalId) } }
    catch (e) { this.map.release(claim.attempt.id); throw e }
  }

  /** Claim without a local directory, for an agent on another computer. */
  claim(goalId: string, agent: string, role = '', model = ''): (Claim & { previousBranch: string }) | null {
    const claim = this.map.claim(goalId, agent, role, model)
    if (!claim) return null
    if (claim.previous) this.save(claim.previous.id)
    const branch = claim.previous ? this.branch(claim.previous.id) : ''
    return { ...claim, previousBranch: branch && this.ok(this.root, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`) ? branch : '' }
  }

  async submit(attemptId: string, note = ''): Promise<SubmitResult> {
    const { gap } = this.map.beginVerify(attemptId, CHECK_TIMEOUT_MS + 60_000)
    const left = this.unresolved(attemptId)
    if (left.length) return { result: 'conflict', detail: CONFLICT(left) }
    const r = await this.verify(attemptId, this.commit(attemptId, `${gap.title}\n\n${note}`), note)
    if (r.result === 'conflict') return this.mergeShared(attemptId, gap.goal_id)
    if (r.result === 'accepted' || !r.submissionsLeft) this.cleanup(attemptId)
    return r
  }

  /** Check a commit merged with the current shared result, and publish it when everything passes. */
  async verify(attemptId: string, head: string, note: string): Promise<SubmitResult> {
    const { gap } = this.map.beginVerify(attemptId, CHECK_TIMEOUT_MS + 60_000)
    const goal = this.map.goal(gap.goal_id)
    const result = `refs/heads/${this.resultBranch(goal.id)}`
    for (;;) {
      const base = this.git(this.root, 'rev-parse', result)
      const touched = this.git(this.root, 'diff', '--name-only', '--no-renames', `${base}...${head}`).split('\n').filter(Boolean)
      const illegal = touched.filter(f => goal.protect.some(p => f === p || f.startsWith(p.endsWith('/') ? p : `${p}/`)))
      if (illegal.length) return this.failed(attemptId, `These files define what "done" means and can't be changed: ${illegal.join(', ')}. Restore them.`)

      const check = join(this.root, '.anest', 'wt', `check-${attemptId}-${randomBytes(3).toString('hex')}`)
      this.git(this.root, 'worktree', 'add', '-q', '--detach', check, base)
      try {
        if (!this.ok(check, 'merge', '-q', '--no-ff', '-m', `Merge: ${gap.title}`, head)) return { result: 'conflict', detail: '' }
        const merged = this.git(check, 'rev-parse', 'HEAD')
        // Re-run every accepted check too, so finishing one gap can't quietly break another.
        const commands = new Set([gap.check_cmd, ...this.map.gaps(goal.id).filter(g => g.status === 'done').map(g => g.check_cmd)])
        for (const cmd of commands) {
          const r = await runCheck(cmd, check, CHECK_TIMEOUT_MS)
          if (!r.ok) return this.failed(attemptId, `Check failed: ${cmd}\n${r.output}`)
        }
        if (this.map.accept(attemptId, note, () => this.ok(this.root, 'update-ref', result, merged, base)))
          return { result: 'accepted', commit: merged }
      } finally {
        this.removeWorktree(check)
      }
    }
  }

  private failed(attemptId: string, detail: string): SubmitResult {
    return { result: 'failed', detail, submissionsLeft: this.map.fail(attemptId, detail.slice(0, 4000)) }
  }
}
