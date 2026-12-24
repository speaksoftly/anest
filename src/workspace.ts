// Git side: every attempt works in its own worktree, and only verified merges reach the shared
// result branch. The owner's own branches and checkout are never touched.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, appendFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { GoalMap, MapError, type Claim } from './map.ts'

export const CHECK_TIMEOUT_MS = 10 * 60_000

export function findRoot(cwd: string): string {
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd, encoding: 'utf8' }).trim()
  return dirname(common)
}

export type SubmitResult =
  | { result: 'accepted'; commit: string }
  | { result: 'conflict'; detail: string }
  | { result: 'failed'; detail: string; submissionsLeft: number }

export class Workspace {
  root: string
  map: GoalMap
  constructor(root: string, map?: GoalMap) {
    this.root = resolve(root)
    const dir = join(this.root, '.anest')
    mkdirSync(join(dir, 'wt'), { recursive: true })
    const exclude = join(this.root, '.git', 'info', 'exclude')
    mkdirSync(dirname(exclude), { recursive: true })
    if (!existsSync(exclude) || !readFileSync(exclude, 'utf8').includes('.anest/')) appendFileSync(exclude, '\n.anest/\n')
    this.map = map ?? new GoalMap(join(dir, 'anest.db'))
  }

  private git(cwd: string, ...args: string[]): string {
    return execFileSync('git', ['-c', 'user.name=Anest', '-c', 'user.email=anest@localhost',
      '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args],
      { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20, windowsHide: true }).trim()
  }

  resultBranch(goalId: string) { return `anest/${goalId}/result` }
  worktree(attemptId: string) { return join(this.root, '.anest', 'wt', attemptId) }
  private branch(attemptId: string) { return `anest/try/${attemptId}` }

  startGoal(goalId: string) { this.git(this.root, 'branch', this.resultBranch(goalId), 'HEAD') }

  /** Claim a gap and prepare an isolated copy of the current shared result for it. */
  next(goalId: string, agent: string, role = '', model = ''): (Claim & { dir: string; previousBranch: string }) | null {
    const claim = this.map.claim(goalId, agent, role, model)
    if (!claim) return null
    const dir = this.worktree(claim.attempt.id)
    try {
      this.git(this.root, 'worktree', 'add', '-q', '-b', this.branch(claim.attempt.id), dir, this.resultBranch(goalId))
    } catch (e) {
      this.map.release(claim.attempt.id, 'Could not create a worktree')
      throw e
    }
    if (claim.previous) this.save(claim.previous.id)
    return { ...claim, dir, previousBranch: claim.previous ? this.branch(claim.previous.id) : '' }
  }

  /** Commit whatever an attempt left behind, so unfinished work reaches the next agent. */
  private save(attemptId: string, message = 'Unfinished work') {
    const dir = this.worktree(attemptId)
    if (!existsSync(dir)) return
    try {
      this.git(dir, 'add', '-A')
      try { this.git(dir, 'diff', '--cached', '--quiet') }
      catch { this.git(dir, 'commit', '-q', '--no-verify', '-m', `${message}\n\nAnest-Attempt: ${attemptId}`) }
    } catch { /* Best effort. Accepted work is never affected. */ }
  }

  async submit(attemptId: string, note = ''): Promise<SubmitResult> {
    const { gap } = this.map.beginVerify(attemptId, CHECK_TIMEOUT_MS + 60_000)
    const goal = this.map.goal(gap.goal_id)
    const dir = this.worktree(attemptId)
    this.git(dir, 'add', '-A')
    try { this.git(dir, 'diff', '--cached', '--quiet') }
    catch { this.git(dir, 'commit', '-q', '--no-verify', '-m', `${gap.title}\n\n${note}\n\nAnest-Attempt: ${attemptId}`) }
    const head = this.git(dir, 'rev-parse', 'HEAD')
    const result = `refs/heads/${this.resultBranch(goal.id)}`

    for (;;) {
      const base = this.git(this.root, 'rev-parse', result)
      const touched = this.git(this.root, 'diff', '--name-only', '--no-renames', `${base}...${head}`).split('\n').filter(Boolean)
      const illegal = touched.filter(f => goal.protect.some(p => f === p || f.startsWith(p.endsWith('/') ? p : `${p}/`)))
      if (illegal.length) return this.failed(attemptId, `These files define what "done" means and can't be changed: ${illegal.join(', ')}. Restore them.`)

      const check = join(this.root, '.anest', 'wt', `check-${attemptId}-${randomBytes(3).toString('hex')}`)
      this.git(this.root, 'worktree', 'add', '-q', '--detach', check, base)
      try {
        try { this.git(check, 'merge', '-q', '--no-ff', '-m', `Merge: ${gap.title}`, head) }
        catch {
          const files = this.git(check, 'diff', '--name-only', '--diff-filter=U')
          return { result: 'conflict', detail: `The shared result moved. In ${dir} run "git merge ${this.resultBranch(goal.id)}", resolve ${files.replaceAll('\n', ', ')}, and submit again.` }
        }
        const merged = this.git(check, 'rev-parse', 'HEAD')
        // Re-run every accepted check too, so finishing one gap can't quietly break another.
        const commands = new Set([gap.check_cmd, ...this.map.gaps(goal.id).filter(g => g.status === 'done').map(g => g.check_cmd)])
        for (const cmd of commands) {
          const r = await runCheck(cmd, check)
          if (!r.ok) return this.failed(attemptId, `Check failed: ${cmd}\n${r.output}`)
        }
        const published = this.map.accept(attemptId, note, () => {
          try { this.git(this.root, 'update-ref', result, merged, base); return true } catch { return false }
        })
        if (published) { this.cleanup(attemptId); return { result: 'accepted', commit: merged } }
      } finally {
        this.removeWorktree(check)
      }
    }
  }

  private failed(attemptId: string, detail: string): SubmitResult {
    const submissionsLeft = this.map.fail(attemptId, detail.slice(0, 4000))
    if (!submissionsLeft) this.cleanup(attemptId)
    return { result: 'failed', detail, submissionsLeft }
  }

  /** Save unfinished work on the attempt's branch, then drop the working copy. */
  cleanup(attemptId: string) { this.save(attemptId); this.removeWorktree(this.worktree(attemptId)) }
  private removeWorktree(dir: string) {
    try { this.git(this.root, 'worktree', 'remove', '--force', dir) } catch { rmSync(dir, { recursive: true, force: true }) }
  }
}

const windows = process.platform === 'win32'

/** Checks are written for a POSIX shell. On Windows, Git for Windows brings one along. */
function shell(): string {
  if (!windows) return '/bin/sh'
  // <Git>/mingw64/libexec/git-core -> <Git>/bin/sh.exe
  const core = execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim()
  const sh = resolve(core, '..', '..', '..', 'bin', 'sh.exe')
  if (!existsSync(sh)) throw new MapError('no_shell', `Checks need the shell from Git for Windows, but ${sh} does not exist`)
  return sh
}

function killTree(pid: number) {
  try {
    if (windows) execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
    else process.kill(-pid, 'SIGKILL')
  } catch {}
}

function runCheck(cmd: string, cwd: string): Promise<{ ok: boolean; output: string }> {
  return new Promise(done => {
    const child = spawn(shell(), ['-c', cmd], { cwd, detached: !windows, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    const add = (d: Buffer) => { output = (output + d).slice(-3000) }
    child.stdout.on('data', add); child.stderr.on('data', add)
    const timer = setTimeout(() => { output += '\n(check timed out)'; killTree(child.pid!) }, CHECK_TIMEOUT_MS)
    child.on('error', e => { clearTimeout(timer); done({ ok: false, output: String(e) }) })
    child.on('close', code => { clearTimeout(timer); done({ ok: code === 0, output }) })
  })
}
export { MapError }
