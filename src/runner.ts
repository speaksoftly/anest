// Runs a fleet against one goal. Agents pull work; nothing here decides who does what.
import { spawn } from 'node:child_process'
import { MapError } from './map.ts'
import { Workspace } from './workspace.ts'

export interface Executor {
  name: string
  /** Do the work described in the prompt inside dir. Reject when the agent could not run at all. */
  run(prompt: string, dir: string): Promise<{ text: string; tokens: number }>
}

type Next = NonNullable<ReturnType<Workspace['next']>>

export function brief(c: Next, cli = 'anest'): string {
  const id = c.attempt.id
  return [
    `You are one of several agents working on a shared goal: ${c.goal.title}`,
    `You claimed this gap: ${c.gap.title}`,
    c.gap.spec,
    `Take on whatever role the gap needs. Work only inside ${c.dir}.`,
    `It is done when this passes there: ${c.gap.check_cmd}`,
    c.goal.protect.length ? `Never change: ${c.goal.protect.join(', ')}` : '',
    c.facts.length ? `Known facts:\n${c.facts.map(f => `- ${f}`).join('\n')}` : '',
    c.history.length ? `Earlier attempts and answers. Do not repeat what failed:\n${c.history.map(h => `- ${h}`).join('\n')}` : '',
    c.gap.parallel > 1 ? 'Other agents may be trying this gap in other ways. Pick your own approach.' : '',
    [
      'You can change the shared map while you work:',
      `- ${cli} fact ${id} "<something other agents need to know>"`,
      `- ${cli} decide ${id} <name> "<value>"   settles a shared choice; if somebody settled it first, use theirs`,
      `- ${cli} split ${id} <file.json>   when the gap is too big: [{"key","title","spec","check","needs":[]}]`,
      `- ${cli} ask ${id} "<question>"   only for something the owner alone can decide, or that can't be undone`,
    ].join('\n'),
  ].filter(Boolean).join('\n\n')
}

/** Drives the unmodified Claude Code the owner installed and signed in to. */
export class ClaudeCodeExecutor implements Executor {
  name = 'claude'
  private command: string
  constructor(command = 'claude') { this.command = command }
  run(prompt: string, dir: string) {
    return new Promise<{ text: string; tokens: number }>((ok, bad) => {
      const child = spawn(this.command, ['-p', '--output-format', 'json', '--permission-mode', 'acceptEdits',
        '--allowedTools', 'Bash,Read,Edit,Write,Glob,Grep'], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'] })
      let out = '', err = ''
      child.stdout.on('data', d => out += d); child.stderr.on('data', d => err += d)
      child.on('error', bad)
      child.on('close', () => {
        let r: any
        try { r = JSON.parse(out) } catch { return bad(new Error(err.slice(-500) || 'Claude Code returned no result')) }
        if (r.is_error) return bad(new Error(r.result ?? 'Claude Code failed'))
        const u = r.usage ?? {}
        ok({ text: r.result ?? '', tokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0) })
      })
      child.stdin.on('error', () => {})
      child.stdin.end(prompt)
    })
  }
}

export interface RunOptions { agents: number; idleMs?: number; maxErrors?: number; log?: (line: string) => void }

export async function runFleet(ws: Workspace, goalId: string, executor: Executor, opt: RunOptions) {
  const log = opt.log ?? (() => {})
  const errors: string[] = []
  const worker = async (agent: string) => {
    let failedInARow = 0
    while (failedInARow < (opt.maxErrors ?? 3)) {
      const c = ws.next(goalId, agent)
      if (!c) {
        const s = ws.map.summary(goalId)
        const goal = ws.map.goal(goalId)
        const outOfBudget = goal.token_budget > 0 && goal.tokens_used >= goal.token_budget
        // Only work in progress can open up new gaps, so with none there is nothing to wait for.
        if (!s.working || outOfBudget) return
        await new Promise(r => setTimeout(r, opt.idleMs ?? 1000))
        continue
      }
      const id = c.attempt.id
      log(`${agent} claimed ${c.gap.key}`)
      const heartbeat = setInterval(() => { try { ws.map.renew(id) } catch { clearInterval(heartbeat) } }, 60_000)
      try {
        let prompt = brief(c)
        for (;;) {
          const r = await executor.run(prompt, c.dir)
          ws.map.addTokens(goalId, r.tokens)
          failedInARow = 0
          const s = await ws.submit(id, r.text.slice(0, 1000))
          log(`${agent} ${c.gap.key}: ${s.result}`)
          if (s.result === 'accepted' || (s.result === 'failed' && !s.submissionsLeft)) break
          prompt = `${brief(c)}\n\nYour last submission did not go through:\n${s.detail}`
        }
      } catch (e: any) {
        if (!(e instanceof MapError)) {
          failedInARow++
          errors.push(`${agent}: ${e.message}`)
          log(`${agent} could not work on ${c.gap.key}: ${e.message}`)
          try { ws.map.release(id) } catch {}
        }
        ws.cleanup(id)
      } finally { clearInterval(heartbeat) }
    }
  }
  await Promise.all(Array.from({ length: opt.agents }, (_, i) => worker(`agent-${i + 1}`)))
  return { ...ws.map.summary(goalId), errors }
}
