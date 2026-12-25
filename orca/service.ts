// The map runs in the owner's own Node, started once and kept. This side only passes messages, so it
// works in whatever runtime Orca gives its plugins.
import { spawn, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { PanelDesk } from '../src/panel.ts'

export const CLI_FILE = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
export class NoNode extends Error {}

type Waiting = { ok: (v: any) => void; bad: (e: Error) => void }

export class Service {
  private child?: ChildProcess
  private ready?: Promise<void>
  private waiting = new Map<number, Waiting>()
  private last = 0

  private start(): Promise<void> {
    return this.ready ??= new Promise<void>((ok, bad) => {
      const child = this.child = spawn('node', ['--disable-warning=ExperimentalWarning', CLI_FILE, 'panel'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
      let rest = '', err = ''
      child.stdin!.on('error', () => {})
      child.stderr!.on('data', d => { err = (err + d).slice(-500) })
      child.stdout!.setEncoding('utf8').on('data', (d: string) => {
        const lines = (rest + d).split('\n')
        rest = lines.pop()!
        for (const line of lines) {
          const m = JSON.parse(line)
          if (m.ready) { ok(); continue }
          const w = this.waiting.get(m.id)
          this.waiting.delete(m.id)
          if (m.error === undefined) w?.ok(m.value); else w?.bad(new Error(m.error))
        }
      })
      const gone = (why: string) => {
        if (this.child !== child) return
        this.child = this.ready = undefined
        const e = new NoNode(why.trim() || 'Node.js stopped')
        bad(e)
        for (const w of this.waiting.values()) w.bad(e)
        this.waiting.clear()
      }
      child.on('error', e => gone(e.message))
      child.on('close', () => gone(err))
    })
  }

  async call<K extends 'view' | 'counts' | 'start' | 'stop' | 'answer' | 'recall' | 'remember' | 'always' | 'plan' | 'archive' | 'look'>(
    method: K, args: Parameters<PanelDesk[K]>[0]): Promise<ReturnType<PanelDesk[K]>> {
    await this.start()
    return new Promise((ok, bad) => {
      const id = ++this.last
      this.waiting.set(id, { ok, bad })
      this.child!.stdin!.write(`${JSON.stringify({ id, method, args })}\n`)
    })
  }
  close() { const child = this.child; this.child = this.ready = undefined; child?.stdin!.end() }
}
