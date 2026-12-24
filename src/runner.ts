// Runs a fleet against one goal. Agents pull work; nothing here decides who does what.
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { MapError } from './map.ts'
import { Workspace } from './workspace.ts'

export interface Executor {
  name: string
  /**
   * Do the work described in the prompt inside dir. Reject when the agent could not run at all,
   * with a UsageLimitError when it only has to wait. resume continues an interrupted session.
   */
  run(prompt: string, dir: string, resume?: string): Promise<{ text: string; tokens: number }>
}

/** The owner's plan is used up for now. resetsAt is in milliseconds, when it is known. */
export class UsageLimitError extends Error {
  resetsAt?: number
  session?: string
  tokens: number
  constructor(message: string, o: { resetsAt?: number; session?: string; tokens?: number } = {}) {
    super(message); this.resetsAt = o.resetsAt; this.session = o.session; this.tokens = o.tokens ?? 0
  }
}

type Next = NonNullable<ReturnType<Workspace['next']>>

// Agents get the full command, so nothing has to be on their PATH.
export const CLI = `node --disable-warning=ExperimentalWarning "${fileURLToPath(new URL('./cli.ts', import.meta.url)).replaceAll('\\', '/')}"`

export function brief(c: Next, cli = CLI): string {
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
  run(prompt: string, dir: string, resume?: string) {
    return new Promise<{ text: string; tokens: number }>((ok, bad) => {
      const args = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits',
        '--allowedTools', 'Bash,Read,Edit,Write,Glob,Grep', ...(resume ? ['--resume', resume] : [])]
      // An npm install of Claude Code on Windows is a .cmd file, which only starts through a shell.
      // The arguments are fixed words, apart from the session id, which is checked here.
      if (resume && !/^[\w-]+$/.test(resume)) return bad(new Error('Unexpected session id'))
      const child = spawn(this.command, args, { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: process.platform === 'win32' })
      let rest = '', err = '', result: any, resetsAt: number | undefined
      const read = (line: string) => {
        let m: any
        try { m = JSON.parse(line) } catch { return }
        if (m.type === 'result') result = m
        const limit = m.type === 'rate_limit_event' && m.rate_limit_info
        if (limit?.status === 'rejected' && limit.resetsAt) resetsAt = limit.resetsAt * 1000
      }
      child.stdout.setEncoding('utf8').on('data', (d: string) => {
        const lines = (rest + d).split('\n')
        rest = lines.pop()!
        lines.forEach(read)
      })
      child.stderr.on('data', d => err = (err + d).slice(-2000))
      child.on('error', bad)
      child.on('close', () => {
        read(rest)
        if (!result) return bad(new Error(err.trim() || 'Claude Code returned no result'))
        const u = result.usage ?? {}
        const tokens = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0)
        const text = String(result.result ?? '')
        if (!result.is_error) return ok({ text, tokens })
        if (result.api_error_status === 429 || /hit your .*limit|usage limit reached/i.test(text))
          return bad(new UsageLimitError(text, { resetsAt, session: result.session_id, tokens }))
        bad(new Error(text || 'Claude Code failed'))
      })
      child.stdin.on('error', () => {})
      child.stdin.end(prompt)
    })
  }
}

export interface RunOptions { agents: number; idleMs?: number; maxErrors?: number; limitWaitMs?: number; log?: (line: string) => void }

export async function runFleet(ws: Workspace, goalId: string, executor: Executor, opt: RunOptions) {
  const log = opt.log ?? (() => {})
  const errors: string[] = []
  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

  /** Run the agent. When the plan limit is reached, keep the claim and its files, wait, and go on. */
  const work = async (prompt: string, dir: string) => {
    let session: string | undefined
    for (;;) {
      // Another agent may have hit the limit already; don't spend a request finding that out again.
      const wait = ws.map.goal(goalId).paused_until - Date.now()
      if (wait > 0) await sleep(Math.min(wait, 2 ** 31 - 1))
      try {
        return await executor.run(session ? 'You were interrupted by a usage limit. Continue where you stopped.' : prompt, dir, session)
      } catch (e) {
        if (!(e instanceof UsageLimitError)) throw e
        ws.map.addTokens(goalId, e.tokens)
        session = e.session ?? session
        // Never retry in a tight loop, even if the reported reset time has already passed.
        const until = Math.max(e.resetsAt ?? 0, Date.now() + (opt.limitWaitMs ?? (e.resetsAt ? 60_000 : 15 * 60_000)))
        ws.map.pause(goalId, until, e.message)
        log(`Usage limit reached. Waiting until ${new Date(until).toLocaleString()}`)
      }
    }
  }

  const worker = async (agent: string) => {
    let failedInARow = 0
    while (failedInARow < (opt.maxErrors ?? 3)) {
      const c = ws.next(goalId, agent)
      if (!c) {
        const s = ws.map.summary(goalId)
        const goal = ws.map.goal(goalId)
        const outOfBudget = goal.token_budget > 0 && goal.tokens_used >= goal.token_budget
        // Only work in progress can open up new gaps, so with none there is nothing to wait for.
        const paused = goal.paused_until > Date.now()
        if (outOfBudget || (!s.working && !(paused && s.ready))) return
        await sleep(opt.idleMs ?? 1000)
        continue
      }
      const id = c.attempt.id
      log(`${agent} claimed ${c.gap.key}`)
      const heartbeat = setInterval(() => { try { ws.map.renew(id) } catch { clearInterval(heartbeat) } }, 60_000)
      try {
        let prompt = brief(c)
        for (;;) {
          const r = await work(prompt, c.dir)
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
