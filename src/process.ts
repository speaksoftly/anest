// Starting and ending other programs, the same way on every system.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { MapError } from './map.ts'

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

/** End a process and everything it started. On POSIX it must have been started detached. */
export function killTree(pid: number) {
  try {
    if (windows) execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
    else process.kill(-pid, 'SIGKILL')
  } catch {}
}

export function runCheck(cmd: string, cwd: string, timeoutMs: number): Promise<{ ok: boolean; output: string; code: number | null }> {
  return new Promise(done => {
    const child = spawn(shell(), ['-c', cmd], { cwd, detached: !windows, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    const add = (d: Buffer) => { output = (output + d).slice(-3000) }
    child.stdout.on('data', add); child.stderr.on('data', add)
    const timer = setTimeout(() => { output += '\n(check timed out)'; killTree(child.pid!) }, timeoutMs)
    child.on('error', e => { clearTimeout(timer); done({ ok: false, output: String(e), code: null }) })
    child.on('close', code => { clearTimeout(timer); done({ ok: code === 0, output, code }) })
  })
}

/** Windows PowerShell writes UTF-16, or its old local encoding, unless told otherwise. The first is read, the second can't be. */
export function readText(file: string): string {
  let b: Buffer
  try { b = readFileSync(file) }
  catch (e: any) { throw new MapError('file', `Nothing was done: can't read ${file} (${e.code === 'ENOENT' ? 'there is no such file' : e.message})`) }
  if (b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString('utf16le')
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b) }
  catch { throw new MapError('encoding', `Nothing was done: ${file} is not UTF-8. In PowerShell, write it with -Encoding utf8.`) }
}
