import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Workspace } from '../src/workspace.ts'
import { hostGit, hostHttp } from '../src/hub.ts'
import { JoinedWorkspace, invitation, join as joinHost } from '../src/remote.ts'
import { type Executor } from '../src/runner.ts'

// Tests never read what the owner of this computer wrote for their agents.
process.env.ANEST_HOME = mkdtempSync(join(tmpdir(), 'anest-home-'))

/** A small project with a goal, for tests. */
export const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' }).trim()
export function setup(gaps: any[], extra = {}) {
  const root = mkdtempSync(join(tmpdir(), 'anest-'))
  git(root, 'init', '-q', '-b', 'main')
  mkdirSync(join(root, 'tests')); writeFileSync(join(root, 'tests/t'), 'x'); writeFileSync(join(root, 'shared'), 'base\n')
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'init')
  const ws = new Workspace(root)
  const goal = ws.map.addGoal({ title: 'g', protect: ['tests'], gaps: gaps.map(g => ({ title: g.key, ...g })), ...extra })
  ws.startGoal(goal)
  return { root, ws, goal, show: (f: string) => git(root, 'show', `${ws.resultBranch(goal)}:${f}`) }
}

export const fleet = (n: number, e: Executor) => Array.from({ length: n }, () => e)

export type Way = 'http' | 'git'
export async function twoComputers(way: Way, gaps: any[], extra = {}) {
  const host = setup(gaps, extra)
  const bare = mkdtempSync(join(tmpdir(), 'shared-'))
  git(bare, 'init', '-q', '--bare')
  const open = async (port = 0) => way === 'http' ? hostHttp(host.ws, port) : hostGit(host.ws, bare, { pollMs: 30, unreadMs: 2000 })
  const server = await open()
  const quick = { pollMs: 30, waitMs: 20_000 }
  const joinAs = async (name: string) => {
    const invite = invitation(server.address, name, host.ws.map.invite(name))
    return new JoinedWorkspace(await joinHost(invite, join(mkdtempSync(join(tmpdir(), 'joined-')), 'p'), quick), quick)
  }
  return { ...host, server, joinAs, bare, reopen: () => open(way === 'http' ? Number(new URL(server.address).port) : 0), far: await joinAs('desk') }
}
