// The goal map: goals, gaps, attempts, facts, decisions and questions.
// Agents never talk to each other or to a manager. They read the map, claim a gap,
// and change the map by submitting evidence.
import { DatabaseSync } from 'node:sqlite'
import { randomBytes } from 'node:crypto'

export type Strategy = 'map' | 'hierarchy'
export type GapStatus = 'open' | 'done' | 'human'
export type AttemptStatus =
  | 'active' | 'accepted' | 'rejected' | 'expired' | 'superseded' | 'released' | 'split'

export interface Gap {
  id: string; goal_id: string; key: string; title: string; spec: string; check_cmd: string
  region: string; status: GapStatus; priority: number; parallel: number; blockers: number
  active: number; failures: number; tries: number; depth: number; assignee: string | null
}
export interface Attempt {
  id: string; gap_id: string; agent: string; role: string; status: AttemptStatus
  lease_until: number; submissions: number; note: string
}
export interface Goal {
  id: string; title: string; strategy: Strategy; protect: string[]; token_budget: number
  tokens_used: number; max_gaps: number; paused_until: number
}
export interface NewGap {
  key: string; title: string; spec?: string; check: string; needs?: string[]
  region?: string; priority?: number; parallel?: number; assignee?: string
}
export interface Claim { attempt: Attempt; gap: Gap; goal: Goal; facts: string[]; history: string[] }

export class MapError extends Error {
  code: string
  constructor(code: string, message: string) { super(message); this.code = code }
}

export const LIMITS = {
  leaseMs: 15 * 60_000,
  submissionsPerAttempt: 3,
  failuresBeforeFork: 2,   // after this many rejected attempts, try several ways at once
  forkWidth: 3,
  failuresBeforeHuman: 5,
  triesBeforeHuman: 12,    // counts crashes and expiries too, so a gap can't burn budget forever
  maxDepth: 6,
  /** One priority point is worth this much waiting, so an avoided gap always reaches the front. */
  msPerPriority: 60_000,
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS goals(
  id TEXT PRIMARY KEY, title TEXT NOT NULL, strategy TEXT NOT NULL, protect TEXT NOT NULL,
  token_budget INTEGER NOT NULL, tokens_used INTEGER NOT NULL DEFAULT 0, max_gaps INTEGER NOT NULL,
  paused_until INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS gaps(
  id TEXT PRIMARY KEY, goal_id TEXT NOT NULL REFERENCES goals(id), key TEXT NOT NULL,
  title TEXT NOT NULL, spec TEXT NOT NULL, check_cmd TEXT NOT NULL, region TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', priority INTEGER NOT NULL, parallel INTEGER NOT NULL,
  blockers INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0,
  depth INTEGER NOT NULL DEFAULT 0, assignee TEXT, rank INTEGER NOT NULL,
  UNIQUE(goal_id, key));
CREATE INDEX IF NOT EXISTS gaps_ready ON gaps(goal_id, rank DESC) WHERE status='open' AND blockers=0;
CREATE TABLE IF NOT EXISTS needs(
  gap_id TEXT NOT NULL REFERENCES gaps(id), needs_id TEXT NOT NULL REFERENCES gaps(id),
  PRIMARY KEY(gap_id, needs_id));
CREATE INDEX IF NOT EXISTS needs_rev ON needs(needs_id);
CREATE TABLE IF NOT EXISTS attempts(
  id TEXT PRIMARY KEY, gap_id TEXT NOT NULL REFERENCES gaps(id), agent TEXT NOT NULL,
  role TEXT NOT NULL, status TEXT NOT NULL, lease_until INTEGER NOT NULL,
  submissions INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', started_at INTEGER NOT NULL,
  ended_at INTEGER);
CREATE INDEX IF NOT EXISTS attempts_lease ON attempts(lease_until) WHERE status='active';
CREATE INDEX IF NOT EXISTS attempts_gap ON attempts(gap_id);
CREATE TABLE IF NOT EXISTS facts(
  id INTEGER PRIMARY KEY, goal_id TEXT NOT NULL, region TEXT NOT NULL, text TEXT NOT NULL,
  attempt_id TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS decisions(
  goal_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, by_attempt TEXT NOT NULL,
  PRIMARY KEY(goal_id, key));
CREATE TABLE IF NOT EXISTS questions(
  id TEXT PRIMARY KEY, goal_id TEXT NOT NULL, gap_id TEXT NOT NULL, text TEXT NOT NULL,
  answer TEXT, asked_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS events(
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, goal_id TEXT, gap_id TEXT, attempt_id TEXT,
  type TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
`

const newId = (prefix: string) => `${prefix}_${randomBytes(6).toString('hex')}`

export class GoalMap {
  private db: DatabaseSync
  private now: () => number

  constructor(path: string, now: () => number = Date.now) {
    this.db = new DatabaseSync(path)
    this.now = now
    this.db.exec('PRAGMA busy_timeout=10000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;')
    this.db.exec(SCHEMA)
  }

  close() { this.db.close() }

  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const out = fn()
      this.db.exec('COMMIT')
      return out
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  private get(sql: string, ...args: any[]): any { return this.db.prepare(sql).get(...args) }
  private all(sql: string, ...args: any[]): any[] { return this.db.prepare(sql).all(...args) }
  private run(sql: string, ...args: any[]) { return this.db.prepare(sql).run(...args) }
  private log(type: string, ids: { goal?: string; gap?: string; attempt?: string }, detail = '') {
    this.run('INSERT INTO events(at,goal_id,gap_id,attempt_id,type,detail) VALUES(?,?,?,?,?,?)',
      this.now(), ids.goal ?? null, ids.gap ?? null, ids.attempt ?? null, type, detail)
  }

  // ---- goals and gaps -------------------------------------------------------------------

  addGoal(g: { title: string; gaps: NewGap[]; strategy?: Strategy; protect?: string[]
    tokenBudget?: number; maxGaps?: number }): string {
    return this.tx(() => {
      const id = newId('goal')
      this.run(`INSERT INTO goals(id,title,strategy,protect,token_budget,max_gaps,created_at)
        VALUES(?,?,?,?,?,?,?)`, id, g.title, g.strategy ?? 'map', JSON.stringify(g.protect ?? []),
        g.tokenBudget ?? 0, g.maxGaps ?? 1000, this.now())
      this.insertGaps(id, g.gaps, 0)
      this.log('goal.added', { goal: id }, g.title)
      return id
    })
  }

  private insertGaps(goalId: string, gaps: NewGap[], depth: number): string[] {
    const goal = this.goal(goalId)
    const count = this.get('SELECT count(*) n FROM gaps WHERE goal_id=?', goalId).n
    if (count + gaps.length > goal.max_gaps)
      throw new MapError('too_many_gaps', `Goal is limited to ${goal.max_gaps} gaps`)
    const ids = new Map<string, string>()
    for (const g of gaps) {
      if (!g.key || !g.title) throw new MapError('bad_gap', 'A gap needs a key and a title')
      if (!g.check?.trim()) throw new MapError('no_check', `Gap "${g.key}" has no check, so nobody could tell when it is done`)
      if (this.get('SELECT 1 FROM gaps WHERE goal_id=? AND key=?', goalId, g.key))
        throw new MapError('duplicate_gap', `Gap "${g.key}" already exists`)
      const id = newId('gap')
      const priority = g.priority ?? 0
      this.run(`INSERT INTO gaps(id,goal_id,key,title,spec,check_cmd,region,priority,parallel,depth,assignee,rank)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, id, goalId, g.key, g.title, g.spec ?? '', g.check,
        g.region ?? 'main', priority, Math.max(1, g.parallel ?? 1), depth, g.assignee ?? null,
        this.rank(priority))
      ids.set(g.key, id)
    }
    for (const g of gaps) for (const need of new Set(g.needs ?? [])) {
      const needId = ids.get(need) ?? this.get('SELECT id FROM gaps WHERE goal_id=? AND key=?', goalId, need)?.id
      if (!needId) throw new MapError('unknown_need', `Gap "${g.key}" needs unknown gap "${need}"`)
      this.link(ids.get(g.key)!, needId)
    }
    return [...ids.values()]
  }

  private rank(priority: number) { return priority * LIMITS.msPerPriority - this.now() }

  private link(gapId: string, needsId: string) {
    const cycle = this.get(`WITH RECURSIVE up(id) AS (SELECT ? UNION SELECT needs_id FROM needs JOIN up ON gap_id=up.id)
      SELECT 1 FROM up WHERE id=?`, needsId, gapId)
    if (cycle) throw new MapError('cycle', 'These gaps would wait for each other forever')
    this.run('INSERT INTO needs(gap_id,needs_id) VALUES(?,?)', gapId, needsId)
    if (this.gap(needsId).status !== 'done') this.run('UPDATE gaps SET blockers=blockers+1 WHERE id=?', gapId)
  }

  goal(id: string): Goal {
    const g = this.get('SELECT * FROM goals WHERE id=?', id)
    if (!g) throw new MapError('not_found', `No goal ${id}`)
    return { ...g, protect: JSON.parse(g.protect) }
  }
  goals(): Goal[] { return this.all('SELECT id FROM goals ORDER BY created_at').map(r => this.goal(r.id)) }
  gap(id: string): Gap {
    const g = this.get('SELECT * FROM gaps WHERE id=?', id)
    if (!g) throw new MapError('not_found', `No gap ${id}`)
    return g
  }
  gaps(goalId: string): Gap[] { return this.all('SELECT * FROM gaps WHERE goal_id=? ORDER BY rowid', goalId) }
  attempt(id: string): Attempt {
    const a = this.get('SELECT * FROM attempts WHERE id=?', id)
    if (!a) throw new MapError('not_found', `No attempt ${id}`)
    return a
  }
  attempts(gapId: string): Attempt[] { return this.all('SELECT * FROM attempts WHERE gap_id=? ORDER BY rowid', gapId) }
  events(goalId: string): any[] { return this.all('SELECT * FROM events WHERE goal_id=? ORDER BY id', goalId) }

  // ---- claiming -------------------------------------------------------------------------

  /** Take the most pressing gap this agent may work on, or null when there is none right now. */
  claim(goalId: string, agent: string, role = ''): Claim | null {
    return this.tx(() => {
      this.reap()
      const goal = this.goal(goalId)
      if (goal.token_budget > 0 && goal.tokens_used >= goal.token_budget) return null
      if (goal.paused_until > this.now()) return null
      const row = this.get(`SELECT * FROM gaps g WHERE goal_id=? AND status='open' AND blockers=0
          AND active<parallel
          AND (?='map' OR assignee=?)
          AND NOT EXISTS(SELECT 1 FROM attempts a WHERE a.gap_id=g.id AND a.agent=? AND a.status='active')
        ORDER BY rank DESC LIMIT 1`, goalId, goal.strategy, agent, agent)
      if (!row) return null
      const id = newId('try')
      this.run(`INSERT INTO attempts(id,gap_id,agent,role,status,lease_until,started_at) VALUES(?,?,?,?,'active',?,?)`,
        id, row.id, agent, role, this.now() + LIMITS.leaseMs, this.now())
      this.run('UPDATE gaps SET active=active+1, tries=tries+1 WHERE id=?', row.id)
      this.log('gap.claimed', { goal: goalId, gap: row.id, attempt: id }, agent)
      return {
        attempt: this.attempt(id), gap: this.gap(row.id), goal,
        facts: this.all('SELECT text FROM facts WHERE goal_id=? AND region IN (?,?) ORDER BY id DESC LIMIT 30',
          goalId, row.region, 'all').map(r => r.text).reverse(),
        history: [
          ...this.all(`SELECT note FROM attempts WHERE gap_id=? AND status IN ('rejected','released','split') AND note<>'' ORDER BY rowid DESC LIMIT 5`, row.id).map(r => r.note),
          ...this.all('SELECT text,answer FROM questions WHERE gap_id=? AND answer IS NOT NULL', row.id)
            .map(r => `Question: ${r.text}\nAnswer from the owner: ${r.answer}`),
        ],
      }
    })
  }

  /** Free every claim whose lease ran out, so a crashed agent never blocks a gap. */
  private reap() {
    for (const a of this.all(`SELECT id FROM attempts WHERE status='active' AND lease_until<=?`, this.now()))
      this.end(a.id, 'expired', '')
  }
  reapExpired() { this.tx(() => this.reap()) }

  private live(attemptId: string): { attempt: Attempt; gap: Gap } {
    const attempt = this.attempt(attemptId)
    if (attempt.status !== 'active')
      throw new MapError('claim_lost', `This claim is ${attempt.status}. Stop and claim another gap.`)
    if (attempt.lease_until <= this.now())
      throw new MapError('claim_lost', 'This claim expired. Stop and claim another gap.')
    return { attempt, gap: this.gap(attempt.gap_id) }
  }

  renew(attemptId: string, ms = LIMITS.leaseMs) {
    this.tx(() => {
      this.live(attemptId)
      this.run('UPDATE attempts SET lease_until=max(lease_until,?) WHERE id=?', this.now() + ms, attemptId)
    })
  }

  private end(attemptId: string, status: AttemptStatus, note: string) {
    const a = this.attempt(attemptId)
    this.run('UPDATE attempts SET status=?, note=?, ended_at=? WHERE id=?', status, note, this.now(), attemptId)
    this.run('UPDATE gaps SET active=active-1, failures=failures+? WHERE id=?', status === 'rejected' ? 1 : 0, a.gap_id)
    const gap = this.gap(a.gap_id)
    this.log(`attempt.${status}`, { goal: gap.goal_id, gap: gap.id, attempt: attemptId }, note)
    if (gap.status !== 'open' || status === 'accepted' || status === 'superseded' || status === 'split') return
    if (gap.failures >= LIMITS.failuresBeforeHuman || (gap.tries >= LIMITS.triesBeforeHuman && gap.active === 0)) {
      this.askHuman(gap, `"${gap.title}" failed ${gap.failures} times in ${gap.tries} attempts. Latest: ${note || status}. How should agents continue?`)
    } else if (gap.failures >= LIMITS.failuresBeforeFork && gap.parallel < LIMITS.forkWidth) {
      this.run('UPDATE gaps SET parallel=? WHERE id=?', LIMITS.forkWidth, gap.id)
      this.log('gap.forked', { goal: gap.goal_id, gap: gap.id }, `now ${LIMITS.forkWidth} ways at once`)
    }
  }

  release(attemptId: string, note = '') { this.tx(() => { this.live(attemptId); this.end(attemptId, 'released', note) }) }

  // ---- results --------------------------------------------------------------------------

  /** Called before checks run. Returns the claim, or throws when it is no longer held. */
  beginVerify(attemptId: string, holdMs: number) {
    this.renew(attemptId, holdMs)
    return this.live(attemptId)
  }

  /**
   * Accept a verified result. publish() must atomically move the shared result forward and
   * return false when somebody else moved it first; it runs inside the same transaction as the
   * claim check, so a lost claim can never publish.
   */
  accept(attemptId: string, note: string, publish: () => boolean): boolean {
    return this.tx(() => {
      const { gap } = this.live(attemptId)
      if (!publish()) return false
      this.run(`UPDATE gaps SET status='done' WHERE id=?`, gap.id)
      this.end(attemptId, 'accepted', note)
      for (const other of this.all(`SELECT id FROM attempts WHERE gap_id=? AND status='active'`, gap.id))
        this.end(other.id, 'superseded', 'Another attempt passed first')
      this.run(`UPDATE gaps SET blockers=blockers-1,
          rank=CASE WHEN blockers=1 THEN priority*${LIMITS.msPerPriority}-? ELSE rank END
        WHERE id IN (SELECT gap_id FROM needs WHERE needs_id=?)`, this.now(), gap.id)
      return true
    })
  }

  /** Record a failed check. Returns how many more submissions this attempt may make. */
  fail(attemptId: string, note: string): number {
    return this.tx(() => {
      const { attempt } = this.live(attemptId)
      const used = attempt.submissions + 1
      this.run('UPDATE attempts SET submissions=? WHERE id=?', used, attemptId)
      if (used >= LIMITS.submissionsPerAttempt) this.end(attemptId, 'rejected', note)
      return LIMITS.submissionsPerAttempt - used
    })
  }

  // ---- how agents reshape the map ----------------------------------------------------------

  /** Replace working on a gap with smaller gaps. The original stays and its own check must still pass. */
  split(attemptId: string, children: NewGap[]): string[] {
    return this.tx(() => {
      const { gap } = this.live(attemptId)
      if (!children.length) throw new MapError('bad_gap', 'Split needs at least one smaller gap')
      if (gap.depth >= LIMITS.maxDepth) throw new MapError('too_deep', 'This gap was already split too many times. Do it directly.')
      const ids = this.insertGaps(gap.goal_id, children.map(c => ({ ...c, region: c.region ?? gap.region })), gap.depth + 1)
      for (const id of ids) this.link(gap.id, id)
      for (const other of this.all(`SELECT id FROM attempts WHERE gap_id=? AND status='active' AND id<>?`, gap.id, attemptId))
        this.end(other.id, 'superseded', 'The gap was split')
      this.end(attemptId, 'split', `Split into: ${children.map(c => c.key).join(', ')}`)
      return ids
    })
  }

  addFact(attemptId: string, text: string, everywhere = false) {
    this.tx(() => {
      const { gap } = this.live(attemptId)
      this.run('INSERT INTO facts(goal_id,region,text,attempt_id,at) VALUES(?,?,?,?,?)',
        gap.goal_id, everywhere ? 'all' : gap.region, text, attemptId, this.now())
      this.log('fact.added', { goal: gap.goal_id, gap: gap.id, attempt: attemptId }, text)
    })
  }

  /** Settle a shared question once. The first answer stands and later callers get that answer. */
  decide(attemptId: string, key: string, value: string): { value: string; mine: boolean } {
    return this.tx(() => {
      const { gap } = this.live(attemptId)
      const r = this.run('INSERT OR IGNORE INTO decisions VALUES(?,?,?,?)', gap.goal_id, key, value, attemptId)
      if (Number(r.changes)) {
        this.run('INSERT INTO facts(goal_id,region,text,attempt_id,at) VALUES(?,?,?,?,?)',
          gap.goal_id, 'all', `Decided ${key}: ${value}`, attemptId, this.now())
        this.log('decision.made', { goal: gap.goal_id, gap: gap.id, attempt: attemptId }, `${key}: ${value}`)
      }
      const d = this.get('SELECT * FROM decisions WHERE goal_id=? AND key=?', gap.goal_id, key)
      return { value: d.value, mine: d.by_attempt === attemptId }
    })
  }

  // ---- the person -------------------------------------------------------------------------

  private askHuman(gap: Gap, text: string): string {
    const id = newId('ask')
    this.run('INSERT INTO questions(id,goal_id,gap_id,text,asked_at) VALUES(?,?,?,?,?)', id, gap.goal_id, gap.id, text, this.now())
    this.run(`UPDATE gaps SET status='human' WHERE id=?`, gap.id)
    this.log('human.asked', { goal: gap.goal_id, gap: gap.id }, text)
    for (const a of this.all(`SELECT id FROM attempts WHERE gap_id=? AND status='active'`, gap.id))
      this.end(a.id, 'superseded', 'Waiting for the owner')
    return id
  }
  ask(attemptId: string, text: string): string {
    return this.tx(() => {
      const { gap } = this.live(attemptId)
      return this.askHuman(gap, text)
    })
  }
  questions(goalId: string): { id: string; gap_id: string; text: string }[] {
    return this.all('SELECT id,gap_id,text FROM questions WHERE goal_id=? AND answer IS NULL ORDER BY asked_at', goalId)
  }
  answer(questionId: string, answer: string) {
    this.tx(() => {
      const q = this.get('SELECT * FROM questions WHERE id=?', questionId)
      if (!q) throw new MapError('not_found', `No question ${questionId}`)
      if (q.answer !== null) throw new MapError('answered', 'This question already has an answer')
      this.run('UPDATE questions SET answer=? WHERE id=?', answer, questionId)
      const gap = this.gap(q.gap_id)
      this.run(`UPDATE gaps SET status='open', failures=0, tries=0, rank=? WHERE id=?`, this.rank(gap.priority + 10), gap.id)
      this.log('human.answered', { goal: q.goal_id, gap: q.gap_id }, answer)
    })
  }

  /** Hierarchy strategy only: a planner hands gaps to named agents. */
  assign(goalId: string, gapKey: string, agent: string) {
    this.tx(() => {
      const r = this.run('UPDATE gaps SET assignee=? WHERE goal_id=? AND key=?', agent, goalId, gapKey)
      if (!Number(r.changes)) throw new MapError('not_found', `No gap "${gapKey}"`)
    })
  }

  addTokens(goalId: string, n: number) { this.run('UPDATE goals SET tokens_used=tokens_used+? WHERE id=?', Math.max(0, Math.round(n)), goalId) }

  /** Hold new claims until a time, for example when the owner's plan limit resets. */
  pause(goalId: string, until: number, why: string) {
    this.tx(() => {
      this.run('UPDATE goals SET paused_until=max(paused_until,?) WHERE id=?', until, goalId)
      this.log('goal.paused', { goal: goalId }, why)
    })
  }

  /** What the owner's page shows. Finished gaps are only counted, so the page stays small. */
  overview(goalId: string, limit = 200) {
    const { id, title, tokens_used, token_budget, paused_until } = this.goal(goalId)
    return {
      id, title, tokens_used, token_budget, paused_until: paused_until > this.now() ? paused_until : 0,
      summary: this.summary(goalId),
      questions: this.all(`SELECT q.id, q.text, g.title gap FROM questions q JOIN gaps g ON g.id=q.gap_id
        WHERE q.goal_id=? AND q.answer IS NULL ORDER BY q.asked_at LIMIT ?`, goalId, limit),
      gaps: this.all(`SELECT key, title, failures, parallel, CASE WHEN status='human' THEN 'human'
          WHEN active>0 THEN 'working' WHEN blockers>0 THEN 'waiting' ELSE 'ready' END state
        FROM gaps WHERE goal_id=? AND status<>'done'
        ORDER BY status='human' DESC, active>0 DESC, blockers=0 DESC, rank DESC LIMIT ?`, goalId, limit),
      recent: this.all(`SELECT e.at, e.type, g.title gap, a.agent FROM events e LEFT JOIN gaps g ON g.id=e.gap_id
        LEFT JOIN attempts a ON a.id=e.attempt_id WHERE e.goal_id=? AND e.type IN
        ('attempt.accepted','attempt.rejected','attempt.expired','gap.forked','human.asked','human.answered','goal.paused')
        ORDER BY e.id DESC LIMIT 12`, goalId),
    }
  }

  summary(goalId: string) {
    const n = this.get(`SELECT count(*) total, sum(status='done') done, sum(status='human') human,
      sum(status='open' AND blockers=0 AND active=0) ready, sum(status='open' AND active>0) working,
      sum(status='open' AND blockers>0) waiting FROM gaps WHERE goal_id=?`, goalId)
    for (const k in n) n[k] = Number(n[k] ?? 0)
    return n as { total: number; done: number; human: number; ready: number; working: number; waiting: number }
  }
}
