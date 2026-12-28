// The goal map: goals, gaps, attempts, facts, decisions and questions.
// Agents never talk to each other or to a manager. They read the map, claim a gap,
// and change the map by submitting evidence.
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { createHash, randomBytes } from 'node:crypto'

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
  id: string; gap_id: string; agent: string; role: string; model: string; status: AttemptStatus
  lease_until: number; submissions: number; note: string
}
export interface Goal {
  id: string; title: string; strategy: Strategy; protect: string[]; token_budget: number
  /** What installs the project's dependencies in a fresh copy. null: look at the project. */
  setup: string | null
  tokens_used: number; max_gaps: number; blocked: string[]
  /** The share of each plan that agents leave to the owner, in percent, where the owner chose one. */
  kept: Record<string, number>
}
export interface NewGap {
  key: string; title: string; spec?: string; check: string; needs?: string[]
  region?: string; priority?: number; parallel?: number; assignee?: string
  /** Roughly how much work this is, from 1 to 9, next to the other gaps. Big ones and what leads up to them start first. */
  size?: number
}
export interface NewGoal {
  title: string; gaps: NewGap[]; strategy?: Strategy; protect?: string[]; tokenBudget?: number; maxGaps?: number; setup?: string
  /** Spread the goal over this many maps. Large goals are spread without asking. */
  maps?: number
}
/**
 * Shared memory. Agents of any vendor read and write the same plain records, so work moves between
 * models without copying a conversation: a fact, a dead end, a settled decision, or a handoff.
 */
export type MemoryKind = 'fact' | 'dead-end' | 'decision' | 'handoff'
export interface Memory { id: number; kind: MemoryKind; text: string; source: string; attempt_id: string; gap: string }
export interface Claim {
  attempt: Attempt; gap: Gap; goal: Goal; memory: Memory[]; history: string[]
  /** The newest unfinished attempt at this gap, whose files and handoff the next agent can build on. */
  previous: { id: string; source: string } | null
  /** What an agent left when it divided its gap, for its parts and for putting them together. */
  origin: Origin | null
  /** The gap was divided and its parts are done, so it may pass its check as it is. */
  joined: boolean
  /** Its agent names the check, or may correct it. */
  ownCheck: boolean
  /** What the owner wants of every agent in every project, from the computer that holds the map. */
  always?: string
}

/**
 * Where a part comes from: the attempt that divided, the commit with everything it had laid by then, and its
 * session. An agent that can continue a copy of that session remembers all of it. Sessions stay on the computer they ran on.
 */
export interface Origin { attempt: string; laid: string; session: string; vendor: string; computer: string
  /** 1 for a part, 0 for the gap that was divided. */
  part: number }

/** A running group of agents, on the host. */
export interface Fleet { name: string; goal_id: string; agents: string; stopping: number }

export interface Summary { total: number; done: number; human: number; ready: number; working: number; waiting: number
  /** 1 while results were published that still have to pass every earlier check. The goal is not complete before that. */
  owed: number }

/** The check of a gap whose agent finds out itself what shows that the work is done. It fails until then. */
export const UNSET = 'false # The agent that does the work names the check.'

/** One of the maps a goal is spread over: its name in ids, its own goal there, and what of it is in the whole. */
export interface Area { tag: string; goal_id: string; area_goal: string; first_memory: number; joined: number }
/** What a planning agent is at: writing the plan, waiting while every check is tried, or correcting it. */
export type PlanStep = 'planning' | 'checking' | 'correcting'

/** Spaces around a text and Windows line endings depend on how it was handed over, not on what it says. */
export const plain = (text: string) => text.replaceAll('\r\n', '\n').trim()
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
  /** Characters of shared memory an agent gets with its task. */
  briefChars: 16_000,
  /** A fleet that hasn't been heard from for this long is gone, even if it never said so. */
  fleetSilentMs: 30_000,
  /** One priority point is worth this much waiting, so an avoided gap always reaches the front. */
  msPerPriority: 60_000,
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS goals(
  id TEXT PRIMARY KEY, title TEXT NOT NULL, strategy TEXT NOT NULL, protect TEXT NOT NULL,
  token_budget INTEGER NOT NULL, tokens_used INTEGER NOT NULL DEFAULT 0, max_gaps INTEGER NOT NULL,
  created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS gaps(
  id TEXT PRIMARY KEY, goal_id TEXT NOT NULL REFERENCES goals(id), key TEXT NOT NULL,
  title TEXT NOT NULL, spec TEXT NOT NULL, check_cmd TEXT NOT NULL, region TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', priority INTEGER NOT NULL, parallel INTEGER NOT NULL,
  blockers INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0,
  depth INTEGER NOT NULL DEFAULT 0, assignee TEXT, rank INTEGER NOT NULL,
  UNIQUE(goal_id, key));
CREATE INDEX IF NOT EXISTS gaps_free ON gaps(goal_id, rank DESC) WHERE status='open' AND blockers=0 AND active<parallel;
CREATE TABLE IF NOT EXISTS needs(
  gap_id TEXT NOT NULL REFERENCES gaps(id), needs_id TEXT NOT NULL REFERENCES gaps(id),
  PRIMARY KEY(gap_id, needs_id));
CREATE INDEX IF NOT EXISTS needs_rev ON needs(needs_id);
CREATE TABLE IF NOT EXISTS attempts(
  id TEXT PRIMARY KEY, gap_id TEXT NOT NULL REFERENCES gaps(id), agent TEXT NOT NULL,
  role TEXT NOT NULL, model TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, lease_until INTEGER NOT NULL,
  submissions INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', started_at INTEGER NOT NULL,
  ended_at INTEGER);
CREATE INDEX IF NOT EXISTS attempts_lease ON attempts(lease_until) WHERE status='active';
CREATE INDEX IF NOT EXISTS attempts_gap ON attempts(gap_id);
CREATE TABLE IF NOT EXISTS memory(
  id INTEGER PRIMARY KEY, goal_id TEXT NOT NULL, region TEXT NOT NULL, gap_id TEXT NOT NULL,
  kind TEXT NOT NULL, text TEXT NOT NULL, attempt_id TEXT NOT NULL, source TEXT NOT NULL,
  replaced_by INTEGER, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS memory_region ON memory(goal_id, region, id) WHERE replaced_by IS NULL;
CREATE INDEX IF NOT EXISTS memory_gap ON memory(gap_id, id);
CREATE INDEX IF NOT EXISTS memory_decided ON memory(goal_id, id) WHERE kind='decision' AND replaced_by IS NULL;
CREATE TABLE IF NOT EXISTS decisions(
  goal_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, by_attempt TEXT NOT NULL,
  PRIMARY KEY(goal_id, key));
CREATE TABLE IF NOT EXISTS pauses(
  goal_id TEXT NOT NULL, model TEXT NOT NULL, until INTEGER NOT NULL, PRIMARY KEY(goal_id, model));
CREATE TABLE IF NOT EXISTS replies(id TEXT PRIMARY KEY, body BLOB NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS blocked(word TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS kept(vendor TEXT PRIMARY KEY, percent INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS areas(
  tag TEXT PRIMARY KEY, goal_id TEXT NOT NULL, area_goal TEXT NOT NULL, first_memory INTEGER NOT NULL, joined INTEGER NOT NULL DEFAULT 0, helpers INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS areas_goal ON areas(goal_id);
CREATE TABLE IF NOT EXISTS wholes(goal_id TEXT PRIMARY KEY, checked TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS outside(gap_id TEXT NOT NULL, tag TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY(gap_id, tag, key));
CREATE TABLE IF NOT EXISTS mends(gap_id TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS setups(goal_id TEXT PRIMARY KEY, cmd TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS own_checks(gap_id TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS origins(gap_id TEXT PRIMARY KEY, attempt TEXT NOT NULL, laid TEXT NOT NULL, session TEXT NOT NULL, vendor TEXT NOT NULL, computer TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sizes(gap_id TEXT PRIMARY KEY, size INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS timings(goal_id TEXT NOT NULL, cmd TEXT NOT NULL, ms INTEGER NOT NULL, PRIMARY KEY(goal_id, cmd));
CREATE TABLE IF NOT EXISTS touches(goal_id TEXT NOT NULL, path TEXT NOT NULL, gap_id TEXT NOT NULL, PRIMARY KEY(goal_id, path, gap_id));
CREATE TABLE IF NOT EXISTS debts(goal_id TEXT PRIMARY KEY, checked TEXT NOT NULL, holder TEXT NOT NULL DEFAULT '', until INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS archived(goal_id TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS plans(id TEXT PRIMARY KEY, words TEXT NOT NULL, seen_at INTEGER NOT NULL, ended INTEGER NOT NULL DEFAULT 0, problem TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS plan_use(vendor TEXT PRIMARY KEY, used TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS plan_steps(id TEXT PRIMARY KEY, started INTEGER NOT NULL, step TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS about(id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS computers(name TEXT PRIMARY KEY, secret_hash TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS questions(
  id TEXT PRIMARY KEY, goal_id TEXT NOT NULL, gap_id TEXT NOT NULL, text TEXT NOT NULL,
  answer TEXT, asked_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS fleets(
  name TEXT PRIMARY KEY, goal_id TEXT NOT NULL, agents TEXT NOT NULL, seen_at INTEGER NOT NULL,
  stopping INTEGER NOT NULL DEFAULT 0, ended_at INTEGER);
CREATE TABLE IF NOT EXISTS events(
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, goal_id TEXT, gap_id TEXT, attempt_id TEXT,
  type TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS events_type ON events(goal_id, type, id);
`

const hash = (s: string) => createHash('sha256').update(s).digest('hex')

/** Words of a text for comparing. Chinese, Japanese and Korean have no spaces, so pairs of characters stand in for words. */
function terms(text: string): Set<string> {
  const out = new Set(text.toLowerCase().match(/[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\d_]{3,}/gu) ?? [])
  for (const run of text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]{2,}/gu) ?? [])
    for (let i = 0; i + 1 < run.length; i++) out.add(run.slice(i, i + 2))
  return out
}
const ASKED = 'Waiting for the owner'
/** Keys that are easy to tell by their shape. */
const SECRET = /-----BEGIN [A-Z ]*PRIVATE KEY|\b(sk-[\w-]{20,}|gh[pousr]_\w{30,}|github_pat_\w{30,}|xox[abprs]-[\w-]{10,}|AKIA[0-9A-Z]{16}|AIza[\w-]{35})/
export const looksSecret = (text: string) => SECRET.test(text)
const overlap = (a: Set<string>, b: Set<string>) => { let n = 0; for (const t of a) if (b.has(t)) n++; return n }

export class GoalMap {
  private db: DatabaseSync
  private now: () => number

  private area?: { tag: string; first_memory: number }

  /** area: this map holds a part of a goal, and its ids say which. */
  constructor(path: string, now: () => number = Date.now, area?: { tag: string; first_memory: number }) {
    this.db = new DatabaseSync(path)
    this.now = now
    this.area = area
    this.db.exec('PRAGMA busy_timeout=10000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA cache_size=-65536;')
    this.db.exec(SCHEMA)
  }

  close() { this.db.close() }
  private newId(prefix: string) { return `${prefix}_${this.area ? `${this.area.tag}_` : ''}${randomBytes(6).toString('hex')}` }

  private synced = true
  /**
   * lazy: don't wait for the disk. A power cut may then undo it, but only together with everything after it,
   * and never harms the file. Good enough for claims and leases, which agents simply take again.
   */
  private tx<T>(fn: () => T, lazy = false): T {
    if (this.synced === lazy) { this.db.exec(`PRAGMA synchronous=${lazy ? 'NORMAL' : 'FULL'}`); this.synced = !lazy }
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
  /** Parsing takes longer than most of these statements run, so each is prepared once. Node 22.18 can't bind numbered parameters such as ?1. */
  private statements = new Map<string, StatementSync>()
  private sql(text: string): StatementSync {
    let s = this.statements.get(text)
    if (!s) this.statements.set(text, s = this.db.prepare(text))
    return s
  }
  private get(sql: string, ...args: any[]): any { return this.sql(sql).get(...args) }
  private all(sql: string, ...args: any[]): any[] { return this.sql(sql).all(...args) }
  private run(sql: string, ...args: any[]) { return this.sql(sql).run(...args) }
  private log(type: string, ids: { goal?: string; gap?: string; attempt?: string }, detail = '') {
    this.run('INSERT INTO events(at,goal_id,gap_id,attempt_id,type,detail) VALUES(?,?,?,?,?,?)',
      this.now(), ids.goal ?? null, ids.gap ?? null, ids.attempt ?? null, type, detail)
  }

  // ---- goals and gaps -------------------------------------------------------------------

  addGoal(g: NewGoal): string {
    if (!g.title?.trim() || !Array.isArray(g.gaps) || !g.gaps.length) throw new MapError('bad_goal', 'A goal needs a title and at least one gap')
    return this.tx(() => {
      const id = this.newId('goal')
      this.run(`INSERT INTO goals(id,title,strategy,protect,token_budget,max_gaps,created_at)
        VALUES(?,?,?,?,?,?,?)`, id, g.title, g.strategy ?? 'map', JSON.stringify(g.protect ?? []),
        g.tokenBudget ?? 0, g.maxGaps ?? Math.max(1000, 4 * g.gaps.length), this.now())
      if (typeof g.setup === 'string') this.run('INSERT INTO setups VALUES(?,?)', id, g.setup.trim())
      this.insertGaps(id, g.gaps, 0)
      this.log('goal.added', { goal: id }, g.title)
      return id
    })
  }

  /**
   * Continue a goal: add gaps, and open finished ones again whose check no longer passes. publish puts
   * the files that go with them on the result, and nothing changes when it returns false.
   */
  extend(goalId: string, gaps: NewGap[], protect: string[], broken: string[], publish: () => boolean) {
    if (!Array.isArray(gaps) || (!gaps.length && !broken.length)) throw new MapError('bad_goal', 'Nothing to add: there are no new gaps, and every finished check still passes')
    return this.tx(() => {
      const goal = this.goal(goalId)
      this.run('DELETE FROM archived WHERE goal_id=?', goalId)
      this.run('UPDATE goals SET protect=? WHERE id=?', JSON.stringify([...new Set([...goal.protect, ...protect])]), goalId)
      for (const cmd of broken) for (const id of this.reopen(goalId, cmd)) this.run('UPDATE gaps SET failures=0, tries=0 WHERE id=?', id)
      this.insertGaps(goalId, gaps, 0)
      if (!publish()) throw new MapError('moved', 'The shared result just moved')
      this.log('goal.extended', { goal: goalId })
    })
  }
  /** Finished gaps with this check need work again. What waits for them waits again. */
  private reopen(goalId: string, cmd: string): string[] {
    const ids = this.all(`SELECT id FROM gaps WHERE goal_id=? AND check_cmd=? AND status='done'`, goalId, cmd).map(r => r.id as string)
    for (const id of ids) {
      this.run(`UPDATE gaps SET status='open', rank=? WHERE id=?`, this.rank(10), id)
      this.run(`UPDATE gaps SET blockers=blockers+1 WHERE id IN (SELECT gap_id FROM needs WHERE needs_id=?)`, id)
      this.log('gap.reopened', { goal: goalId, gap: id })
    }
    return ids
  }

  setBudget(goalId: string, tokens: number) {
    this.goal(goalId)
    if (!Number.isSafeInteger(tokens) || tokens < 0) throw new MapError('bad_budget', 'Give a whole number of tokens')
    this.run('UPDATE goals SET token_budget=? WHERE id=?', tokens, goalId)
  }
  /** Put a goal away. Its result and memory stay. */
  archive(goalId: string) {
    this.goal(goalId)
    if (this.fleets(goalId).length) throw new MapError('running', 'Stop its agents first')
    this.run('INSERT OR IGNORE INTO archived VALUES(?)', goalId)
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
      const id = this.newId('gap')
      const size = Math.min(9, Math.max(1, Math.round(Number(g.size)) || 1)), priority = (g.priority ?? 0) + size - 1
      this.run(`INSERT INTO gaps(id,goal_id,key,title,spec,check_cmd,region,priority,parallel,depth,assignee,rank)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, id, goalId, g.key, g.title, g.spec ?? '', g.check,
        g.region ?? 'main', priority, Math.max(1, g.parallel ?? 1), depth, g.assignee ?? null,
        this.rank(priority))
      if (size > 1) this.run('INSERT INTO sizes VALUES(?,?)', id, size)
      if (g.check === UNSET) this.run('INSERT INTO own_checks VALUES(?)', id)
      ids.set(g.key, id)
    }
    // Last first: a plan names what is built on before what builds on it, so each gap is raised once.
    for (const g of [...gaps].reverse()) for (const need of new Set(g.needs ?? [])) {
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
    this.raise(needsId, this.gap(gapId).priority)
  }
  /** What others wait for comes before them, by its own size, so that the longest way to the end is started first and not last. */
  private raise(gapId: string, above: number) {
    for (const todo = [{ id: gapId, above }]; todo.length;) {
      const { id, above } = todo.pop()!, priority = above + (this.get('SELECT size FROM sizes WHERE gap_id=?', id)?.size ?? 1)
      const up = this.run(`UPDATE gaps SET rank=rank+(?-priority)*${LIMITS.msPerPriority}, priority=? WHERE id=? AND priority<? AND status<>'done'`, priority, priority, id, priority)
      if (Number(up.changes)) for (const n of this.all('SELECT needs_id FROM needs WHERE gap_id=?', id)) todo.push({ id: n.needs_id, above: priority })
    }
  }

  goal(id: string): Goal {
    const g = this.get('SELECT * FROM goals WHERE id=?', id)
    if (!g) throw new MapError('not_found', `No goal ${id}`)
    return { ...g, protect: JSON.parse(g.protect), blocked: this.blockedVendors(),
      kept: Object.fromEntries(this.all('SELECT vendor, percent FROM kept').map(r => [r.vendor, r.percent])), setup: this.get('SELECT cmd FROM setups WHERE goal_id=?', id)?.cmd ?? null }
  }
  blockedVendors(): string[] { return this.all('SELECT word FROM blocked').map(r => r.word) }
  /** Every goal the owner has not put away. */
  goals(): Goal[] { return this.all('SELECT id FROM goals WHERE id NOT IN (SELECT goal_id FROM archived) ORDER BY created_at').map(r => this.goal(r.id)) }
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
  claim(goalId: string, agent: string, role = '', model = ''): Claim | null {
    return this.tx(() => {
      this.reap()
      const goal = this.goal(goalId)
      if (goal.token_budget > 0 && goal.tokens_used >= goal.token_budget) return null
      if (this.pausedUntil(goalId, model)) return null
      const rows = (limit: number) => this.all(`SELECT * FROM gaps g WHERE goal_id=? AND status='open' AND blockers=0
          AND active<parallel
          AND (?='map' OR assignee=?)
          AND NOT EXISTS(SELECT 1 FROM attempts a WHERE a.gap_id=g.id AND a.agent=? AND a.status='active')
        ORDER BY rank DESC LIMIT ?`, goalId, goal.strategy, agent, agent, limit)
      let [row] = rows(1)
      if (!row) return null
      // What one model could not solve goes to another when there is a choice. A second look by the same one often fails the same way.
      const failedHere = (gap: Gap) => gap.failures > 0 && this.get(`SELECT model FROM attempts WHERE gap_id=? AND status='rejected' ORDER BY rowid DESC LIMIT 1`, gap.id)?.model === model
      if (model && failedHere(row)) row = rows(20).find(g => !failedHere(g)) ?? row
      const id = this.newId('try')
      this.run(`INSERT INTO attempts(id,gap_id,agent,role,model,status,lease_until,started_at) VALUES(?,?,?,?,?,'active',?,?)`,
        id, row.id, agent, role, model, this.now() + LIMITS.leaseMs, this.now())
      this.run('UPDATE gaps SET active=active+1, tries=tries+1 WHERE id=?', row.id)
      this.log('gap.claimed', { goal: goalId, gap: row.id, attempt: id }, agent)
      return {
        attempt: this.attempt(id), gap: this.gap(row.id), goal,
        memory: this.relevant(goalId, row),
        previous: this.previous(row.id),
        origin: (this.get('SELECT o.attempt,laid,session,vendor,computer, a.gap_id<>o.gap_id part FROM origins o JOIN attempts a ON a.id=o.attempt WHERE o.gap_id=?', row.id) as Origin | undefined) ?? null,
        joined: this.get('SELECT status FROM attempts WHERE gap_id=? AND id<>? ORDER BY rowid DESC LIMIT 1', row.id, id)?.status === 'split',
        ownCheck: this.ownCheck(row.id),
        history: [
          ...this.all(`SELECT note FROM attempts WHERE gap_id=? AND status IN ('rejected','released','split') AND note<>'' ORDER BY rowid DESC LIMIT 5`, row.id).map(r => r.note),
          ...this.all('SELECT text,answer FROM questions WHERE gap_id=? AND answer IS NOT NULL', row.id)
            .map(r => `Question: ${r.text}\nAnswer from the owner: ${r.answer}`),
        ],
      }
    }, true)
  }

  private static MEMORY = `SELECT m.id, m.kind, m.text, m.source, m.attempt_id, coalesce(g.title,'the project') gap
    FROM memory m LEFT JOIN gaps g ON g.id=m.gap_id`

  /**
   * Everything recorded on this gap and on what it builds on, then shared decisions, then what fits the
   * gap best or is newest in its region. Kept short enough to read: the rest can be searched.
   */
  private relevant(goalId: string, gap: Gap): Memory[] {
    // Each part is read newest first from its own index and stops at the limit, so a long history costs nothing.
    const near = this.all(`${GoalMap.MEMORY} WHERE m.id IN (SELECT id FROM memory WHERE replaced_by IS NULL AND
      (gap_id=? OR gap_id IN (SELECT needs_id FROM needs WHERE gap_id=?)) ORDER BY id DESC LIMIT 30) ORDER BY m.gap_id=? DESC, m.id DESC`, gap.id, gap.id, gap.id)
    const decided = this.all(`${GoalMap.MEMORY} WHERE m.goal_id=? AND m.replaced_by IS NULL AND m.kind='decision' ORDER BY m.id DESC LIMIT 30`, goalId)
    const region = [[goalId, gap.region], [goalId, 'all'], ['', 'all']].flatMap(([goal, region]) => this.all(`${GoalMap.MEMORY}
      WHERE m.goal_id=? AND m.region=? AND m.replaced_by IS NULL AND m.kind<>'handoff' ORDER BY m.id DESC LIMIT 100`, goal, region))
      .sort((a, b) => b.id - a.id)
    const wanted = terms(`${gap.key} ${gap.title} ${gap.spec}`)
    const fitting = region.map(m => ({ m, fit: overlap(wanted, terms(`${m.gap} ${m.text}`)) })).filter(x => x.fit > 1)
      .sort((a, b) => b.fit - a.fit).slice(0, 20).map(x => x.m)
    let room = LIMITS.briefChars
    return [...new Map([...near, ...decided, ...region.slice(0, 10), ...fitting].map(m => [m.id, m])).values()]
      .filter(m => (room -= m.text.length + 60) >= 0).sort((a, b) => a.id - b.id)
  }

  private previous(gapId: string) {
    const a = this.get(`SELECT id, agent, model FROM attempts WHERE gap_id=? AND (status IN ('released','expired','rejected') OR note=?)
      ORDER BY ended_at DESC, rowid DESC LIMIT 1`, gapId, ASKED)
    return a ? { id: a.id as string, source: GoalMap.source(a) } : null
  }
  private static source(a: { agent: string; model: string }) { return a.model ? `${a.agent} (${a.model})` : a.agent }

  private write(attempt: Attempt, gap: Gap, kind: MemoryKind, text: string, region: string): number {
    this.log('memory.added', { goal: gap.goal_id, gap: gap.id, attempt: attempt.id }, `${kind}: ${text}`)
    return this.keep(gap.goal_id, region, gap.id, kind, text, attempt.id, GoalMap.source(attempt))
  }
  private keep(goal: string, region: string, gap: string, kind: MemoryKind, text: string, attempt: string, source: string): number {
    if (!text.trim()) throw new MapError('empty', 'There is nothing to remember')
    if (SECRET.test(text)) throw new MapError('secret', 'Not recorded: this looks like a password or key. Every agent and every joined computer can read the memory. Say where it is kept instead.')
    if (text.length > 4000) throw new MapError('too_long', 'Keep a memory under 4000 characters, and point to files for the rest')
    return Number(this.run('INSERT INTO memory(id,goal_id,region,gap_id,kind,text,attempt_id,source,at) VALUES((SELECT coalesce(max(id),?)+1 FROM memory),?,?,?,?,?,?,?,?)',
      this.area?.first_memory ?? 0, goal, region, gap, kind, text, attempt, source, this.now()).lastInsertRowid)
  }

  /**
   * Remember something about the project without holding a claim, such as from an agent the owner
   * talks to directly. Agents working on any goal of this project see it too.
   */
  note(source: string, text: string, o: { kind?: 'fact' | 'dead-end' | 'handoff'; replaces?: number } = {}): number {
    return this.tx(() => {
      if (!source.trim()) throw new MapError('empty', 'Say who is recording this')
      if (o.replaces !== undefined && !this.get(`SELECT 1 FROM memory WHERE id=? AND goal_id='' AND replaced_by IS NULL`, o.replaces))
        throw new MapError('not_found', `No current project note ${o.replaces}`)
      const id = this.keep('', 'all', '', o.kind ?? 'fact', text, '', source.slice(0, 100))
      if (o.replaces !== undefined) this.run('UPDATE memory SET replaced_by=? WHERE id=?', id, o.replaces)
      return id
    })
  }

  /**
   * Find memories from any region or gap, and project notes. Those with all words come first. When none
   * has them all, the best partial matches are returned. Without a goal, search them all.
   */
  recall(goalId: string, query: string, limit = 20): Memory[] {
    const words = query.toLowerCase().split(/[\s,.;:!?，。；：！？、]+/).filter(Boolean).slice(0, 12), where = goalId ? `AND m.goal_id IN (?,'')` : ''
    const find = (list: string[], how: string) => this.all(`${GoalMap.MEMORY} WHERE m.replaced_by IS NULL ${where}
      ${list.length ? `AND (${list.map(() => `instr(lower(m.text||' '||m.source||' '||coalesce(g.title,'')), ?)>0`).join(how)})` : ''} ORDER BY m.id DESC LIMIT ?`,
      ...(goalId ? [goalId] : []), ...list, how === ' OR ' ? 500 : limit) as Memory[]
    const all = find(words, ' AND ')
    if (all.length || !words.length) return all
    const wanted = terms(query), parts = [...wanted].slice(0, 40)
    if (!parts.length) return []
    return find(parts, ' OR ').map(m => ({ m, fit: overlap(wanted, terms(`${m.text} ${m.source} ${m.gap}`)) }))
      .sort((a, b) => b.fit - a.fit || b.m.id - a.m.id).slice(0, limit).map(x => x.m)
  }

  /** Free every claim whose lease ran out, so a crashed agent never blocks a gap. */
  private reap() {
    for (const a of this.all(`SELECT id FROM attempts WHERE status='active' AND lease_until<=?`, this.now()))
      this.end(a.id, 'expired', '')
  }
  reapExpired() { this.tx(() => this.reap(), true) }

  private live(attemptId: string): { attempt: Attempt; gap: Gap } {
    const attempt = this.attempt(attemptId)
    if (attempt.status !== 'active')
      throw new MapError('claim_lost', `This claim is ${attempt.status}. Stop and claim another gap.`)
    if (attempt.lease_until <= this.now())
      throw new MapError('claim_lost', 'This claim expired. Stop and claim another gap.')
    return { attempt, gap: this.gap(attempt.gap_id) }
  }

  /** Also revives a claim that ran out while nobody else took it, such as when the host was offline. */
  renew(attemptId: string, ms = LIMITS.leaseMs) {
    this.tx(() => {
      const { status } = this.attempt(attemptId)
      if (status !== 'active') throw new MapError('claim_lost', `This claim is ${status}. Stop and claim another gap.`)
      this.run('UPDATE attempts SET lease_until=max(lease_until,?) WHERE id=?', this.now() + ms, attemptId)
    }, true)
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

  /** The agent was cut off by something that says nothing about the gap. started: it had worked on it. */
  notTried(attemptId: string, started: boolean) {
    this.tx(() => {
      const { gap } = this.live(attemptId)
      this.run('UPDATE gaps SET tries=max(tries-1,0) WHERE id=?', gap.id)
      if (!started) this.run(`UPDATE attempts SET model='' WHERE id=?`, attemptId)
    })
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
    this.live(attemptId)
    return this.acceptAll([{ attemptId, note }], publish).length === 1
  }

  /**
   * Accept several results that were checked together, all or none. Returns the accepted attempts: none
   * when the shared result moved, or when a claim among them was lost, because its work is in there too.
   */
  acceptAll(items: { attemptId: string; note: string; touched?: string[] }[], publish: () => boolean, owedSince = ''): string[] {
    return this.tx(() => {
      const gaps = items.map(({ attemptId }) => { try { return this.live(attemptId).gap } catch { return null } })
      if (gaps.includes(null) || !publish()) return []
      items.forEach(({ attemptId, note, touched = [] }, i) => {
        this.finish(attemptId, gaps[i]!, note)
        for (const path of touched) this.run('INSERT OR IGNORE INTO touches VALUES(?,?,?)', gaps[i]!.goal_id, path, gaps[i]!.id)
      })
      if (owedSince) this.run('INSERT OR IGNORE INTO debts(goal_id,checked) VALUES(?,?)', gaps[0]!.goal_id, owedSince)
      return items.map(x => x.attemptId)
    })
  }
  private finish(attemptId: string, gap: Gap, note: string) {
    this.run(`UPDATE gaps SET status='done' WHERE id=?`, gap.id)
    this.end(attemptId, 'accepted', note)
    for (const other of this.all(`SELECT id FROM attempts WHERE gap_id=? AND status='active'`, gap.id))
      this.end(other.id, 'superseded', 'Another attempt passed first')
    this.run(`UPDATE gaps SET blockers=blockers-1,
        rank=CASE WHEN blockers=1 THEN priority*${LIMITS.msPerPriority}-? ELSE rank END
      WHERE id IN (SELECT gap_id FROM needs WHERE needs_id=?)`, this.now(), gap.id)
  }
  /** The checks of everything finished so far. */
  acceptedChecks(goalId: string): string[] {
    return this.all(`SELECT DISTINCT check_cmd FROM gaps WHERE goal_id=? AND status='done'`, goalId).map(r => r.check_cmd)
  }

  /** How long each check took last time, in milliseconds. */
  timings(goalId: string): Map<string, number> { return new Map(this.all('SELECT cmd, ms FROM timings WHERE goal_id=?', goalId).map(r => [r.cmd, r.ms])) }
  took(goalId: string, cmd: string, ms: number) { this.run('INSERT INTO timings VALUES(?,?,?) ON CONFLICT DO UPDATE SET ms=excluded.ms', goalId, cmd, Math.round(ms)) }
  /** Finished checks that these changes are most likely to break: those of gaps they build on, and of gaps whose files they touch. With rev only of work accepted by then. */
  checksNear(goalId: string, gapIds: string[], paths: string[], rev = Number.MAX_SAFE_INTEGER): string[] {
    return this.all(`SELECT DISTINCT check_cmd FROM gaps WHERE goal_id=? AND status='done' AND (
      id IN (SELECT needs_id FROM needs WHERE gap_id IN (SELECT value FROM json_each(?))) OR
      id IN (SELECT gap_id FROM touches WHERE goal_id=? AND path IN (SELECT value FROM json_each(?))))
      AND id NOT IN (SELECT gap_id FROM events WHERE goal_id=? AND type='attempt.accepted' AND id>?)`, goalId, JSON.stringify(gapIds), goalId, JSON.stringify(paths), goalId, rev).map(r => r.check_cmd)
  }

  /** Take on the full round of checks a goal still owes. One at a time; a holder that vanished is replaced. */
  takeDebt(goalId: string, holder: string, holdMs: number): boolean {
    return Number(this.run('UPDATE debts SET holder=?, until=? WHERE goal_id=? AND (until<? OR holder=?)', holder, this.now() + holdMs, goalId, this.now(), holder).changes) > 0
  }
  /** The full round ran on this commit. What broke is work again, and tells the next agent why. */
  settleDebt(goalId: string, holder: string, commit: string, stillThere: () => boolean, broken: { cmd: string; output: string }[]) {
    this.tx(() => {
      const debt = this.get('SELECT checked FROM debts WHERE goal_id=? AND holder=?', goalId, holder)
      if (!debt) return
      for (const { cmd, output } of broken) for (const id of this.reopen(goalId, cmd)) {
        this.run('UPDATE gaps SET failures=failures+1 WHERE id=?', id)
        const gap = this.gap(id)
        this.keep(goalId, gap.region, id, 'fact', `This was finished, and later work broke it between commits ${debt.checked.slice(0, 12)} and ${commit.slice(0, 12)}. Keep both working.\n${output.slice(-2500)}`, '', 'the full round of checks')
        if (gap.failures >= LIMITS.failuresBeforeHuman) this.askHuman(gap, `"${gap.title}" keeps breaking when other work is finished. How should agents continue?`)
      }
      if (stillThere()) this.run('DELETE FROM debts WHERE goal_id=?', goalId)
      else this.run(`UPDATE debts SET checked=?, holder='', until=0 WHERE goal_id=?`, commit, goalId)
    })
  }

  /** Attempts that ended a while ago, among these. What is left of them on disk can go. */
  longOver(ids: string[]): string[] {
    this.reapExpired()
    return this.all(`SELECT id FROM attempts WHERE id IN (SELECT value FROM json_each(?)) AND status<>'active' AND ended_at<?`, JSON.stringify(ids), this.now() - LIMITS.leaseMs).map(r => r.id)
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
  split(attemptId: string, children: NewGap[], origin?: Omit<Origin, 'attempt' | 'part'>): string[] {
    return this.tx(() => {
      const { gap } = this.live(attemptId)
      if (!Array.isArray(children) || !children.length) throw new MapError('bad_gap', 'Split needs at least one smaller gap')
      if (gap.depth >= LIMITS.maxDepth) throw new MapError('too_deep', 'This gap was already split too many times. Do it directly.')
      const ids = this.insertGaps(gap.goal_id, children.map(c => ({ ...c, region: c.region ?? gap.region })), gap.depth + 1)
      for (const id of ids) this.link(gap.id, id)
      // Whoever wrote the parts could be wrong about how to check them. The check of the whole still decides.
      if (origin && this.ownCheck(gap.id)) for (const id of ids) this.run('INSERT OR IGNORE INTO own_checks VALUES(?)', id)
      if (origin) for (const id of [gap.id, ...ids]) this.run('INSERT OR REPLACE INTO origins VALUES(?,?,?,?,?,?)', id, attemptId, origin.laid, origin.session, origin.vendor, origin.computer)
      for (const other of this.all(`SELECT id FROM attempts WHERE gap_id=? AND status='active' AND id<>?`, gap.id, attemptId))
        this.end(other.id, 'superseded', 'The gap was split')
      this.end(attemptId, 'split', `Split into: ${children.map(c => c.key).join(', ')}`)
      return ids
    })
  }

  /** Checks that agents chose or corrected themselves. */
  chosenChecks(goalId: string): { gap: string; check: string }[] {
    return this.all(`SELECT title gap, check_cmd "check" FROM gaps WHERE goal_id=? AND check_cmd<>? AND id IN (SELECT gap_id FROM events WHERE goal_id=? AND type='gap.check') ORDER BY rowid`, goalId, UNSET, goalId) as any
  }
  private ownCheck(gapId: string) { return !!this.get('SELECT 1 FROM own_checks WHERE gap_id=?', gapId) }
  /** Say what shows that a gap is done, where nobody else has. */
  setCheck(attemptId: string, cmd: string) {
    this.tx(() => {
      const { gap } = this.live(attemptId)
      if (!this.ownCheck(gap.id)) throw new MapError('not_yours', "This check was set for you and can't be changed. If it is wrong, ask the owner.")
      if (!cmd.trim()) throw new MapError('no_check', 'Give the command that shows the work is done')
      this.run('UPDATE gaps SET check_cmd=? WHERE id=?', cmd.trim(), gap.id)
      this.log('gap.check', { goal: gap.goal_id, gap: gap.id, attempt: attemptId }, cmd.trim())
    })
  }

  /** Record something for others. replaces corrects an earlier memory that turned out wrong. */
  remember(attemptId: string, text: string, o: { kind?: 'fact' | 'dead-end'; everywhere?: boolean; replaces?: number } = {}): number {
    return this.tx(() => {
      const { attempt, gap } = this.live(attemptId)
      if (o.replaces !== undefined) {
        const old = this.get('SELECT kind FROM memory WHERE id=? AND goal_id=? AND replaced_by IS NULL', o.replaces, gap.goal_id)
        if (!old) throw new MapError('not_found', `No current memory ${o.replaces}`)
        if (old.kind === 'decision') throw new MapError('decided', 'A decision is shared by everyone and stays as it is. Ask the owner to change it.')
      }
      const id = this.write(attempt, gap, o.kind ?? 'fact', text, o.everywhere ? 'all' : gap.region)
      if (o.replaces !== undefined) this.run('UPDATE memory SET replaced_by=? WHERE id=?', id, o.replaces)
      return id
    })
  }

  /** Where this attempt stands: done, next, open risks. Only the latest one per attempt counts. */
  handoff(attemptId: string, text: string) {
    this.tx(() => {
      const { attempt, gap } = this.live(attemptId)
      const id = this.write(attempt, gap, 'handoff', text, gap.region)
      this.run(`UPDATE memory SET replaced_by=? WHERE attempt_id=? AND kind='handoff' AND id<>? AND replaced_by IS NULL`, id, attemptId, id)
    })
  }

  /**
   * Settle a shared question. The first answer stands and later callers get that answer. To change it an agent
   * has to name the answer it replaces, so nobody overrules one they haven't seen.
   */
  decide(attemptId: string, key: string, value: string, insteadOf?: string): { value: string; mine: boolean } {
    return this.tx(() => {
      const { attempt, gap } = this.live(attemptId)
      return this.settled(gap.goal_id, key, value, attemptId, insteadOf, text => this.write(attempt, gap, 'decision', text, 'all'))
    })
  }
  private settled(goalId: string, key: string, value: string, attemptId: string, insteadOf: string | undefined, write: (text: string) => number) {
    key = plain(key); value = plain(value)
    if (!key || !value) throw new MapError('empty', 'Nothing was settled: give a name and a value')
    const old = this.get('SELECT value FROM decisions WHERE goal_id=? AND key=?', goalId, key)?.value as string | undefined
    if (Number(this.run('INSERT OR IGNORE INTO decisions VALUES(?,?,?,?)', goalId, key, value, attemptId).changes)) write(`${key}: ${value}`)
    else if (insteadOf !== undefined && old !== value) {
      if (plain(insteadOf) !== plain(old!)) throw new MapError('not_changed', `Nothing was changed. "${key}" is not what you gave as its value now. It is:\n${old}`)
      this.run('UPDATE decisions SET value=?, by_attempt=? WHERE goal_id=? AND key=?', value, attemptId, goalId, key)
      const id = write(`${key}: ${value} (changed, was: ${old})`)
      this.run(`UPDATE memory SET replaced_by=? WHERE goal_id=? AND kind='decision' AND id<>? AND replaced_by IS NULL AND (text=? OR substr(text,1,?)=?)`,
        id, goalId, id, `${key}: ${old}`, `${key}: ${old} (changed, was: `.length, `${key}: ${old} (changed, was: `)
    }
    const d = this.get('SELECT * FROM decisions WHERE goal_id=? AND key=?', goalId, key)
    return { value: d.value as string, mine: d.by_attempt === attemptId }
  }

  // ---- a goal on several maps, see areas.ts ---------------------------------------------------

  /** On the project's own map: a goal whose gaps are on other maps. */
  addSpread(g: NewGoal, areas: { tag: string; area_goal: string; first_memory: number }[]): string {
    return this.tx(() => {
      const id = this.newId('goal')
      this.run('INSERT INTO goals(id,title,strategy,protect,token_budget,max_gaps,created_at) VALUES(?,?,?,?,?,?,?)',
        id, g.title, 'map', JSON.stringify(g.protect ?? []), g.tokenBudget ?? 0, g.maxGaps ?? 0, this.now())
      if (typeof g.setup === 'string') this.run('INSERT INTO setups VALUES(?,?)', id, g.setup.trim())
      for (const a of areas) this.run('INSERT INTO areas(tag,goal_id,area_goal,first_memory) VALUES(?,?,?,?)', a.tag, id, a.area_goal, a.first_memory)
      // Whoever joins the areas holds this for as long as it takes.
      this.run(`INSERT INTO debts(goal_id,checked) VALUES(?,'')`, id)
      this.log('goal.added', { goal: id }, g.title)
      return id
    })
  }
  areas(goalId: string): Area[] { return this.all('SELECT * FROM areas WHERE goal_id=? ORDER BY rowid', goalId) as Area[] }
  areaOf(tag: string): Area | null { return this.get('SELECT * FROM areas WHERE tag=?', tag) ?? null }
  /** Where a process that starts to help looks first. They take turns, so that each area gets its own. */
  settleIn(goalId: string): string { return this.get('UPDATE areas SET helpers=helpers+1 WHERE tag=(SELECT tag FROM areas WHERE goal_id=? ORDER BY helpers, rowid LIMIT 1) RETURNING tag', goalId).tag }
  /** The goal the owner knows, for a goal that is only a part of it. */
  whole(goalId: string): string { return goalId }
  firstFreeMemory(): number { return (this.get('SELECT max(first_memory) n FROM areas').n ?? 0) + 10_000_000 }
  joined(tag: string, rev: number) { this.run('UPDATE areas SET joined=? WHERE tag=?', rev, tag) }
  checkedWhole(goalId: string): string { return this.get('SELECT checked FROM wholes WHERE goal_id=?', goalId)?.checked ?? '' }
  setCheckedWhole(goalId: string, revs: string) { this.run('INSERT INTO wholes VALUES(?,?) ON CONFLICT DO UPDATE SET checked=excluded.checked', goalId, revs) }
  putDown(goalId: string, holder: string) { this.run(`UPDATE debts SET holder='', until=0 WHERE goal_id=? AND holder=?`, goalId, holder) }
  setProtect(goalId: string, protect: string[]) {
    this.run('UPDATE goals SET protect=? WHERE id=?', JSON.stringify(protect), goalId)
    this.run('DELETE FROM archived WHERE goal_id=?', goalId)
  }
  /** Settle a choice for every area. */
  settle(goalId: string, key: string, value: string, attemptId: string, source: string, insteadOf?: string): { value: string; mine: boolean } {
    return this.tx(() => this.settled(goalId, key, value, attemptId, insteadOf, text => this.keep(goalId, 'all', '', 'decision', text, attemptId, source)))
  }
  /** Something every area should know, or a correction of it. */
  announce(goalId: string, text: string, kind: 'fact' | 'dead-end', attemptId: string, source: string, replaces?: number): number {
    return this.tx(() => {
      if (replaces !== undefined) {
        const old = this.get('SELECT kind FROM memory WHERE id=? AND goal_id=? AND replaced_by IS NULL', replaces, goalId)
        if (!old) throw new MapError('not_found', `No current memory ${replaces}`)
        if (old.kind === 'decision') throw new MapError('decided', 'A decision is shared by everyone and stays as it is. Ask the owner to change it.')
      }
      const id = this.keep(goalId, 'all', '', kind, text, attemptId, source)
      if (replaces !== undefined) this.run('UPDATE memory SET replaced_by=? WHERE id=?', id, replaces)
      return id
    })
  }
  /** What holds for every area, newest first: decisions, then the rest. */
  common(goalId: string): Memory[] {
    return this.all(`${GoalMap.MEMORY} WHERE m.goal_id IN (?,'') AND m.replaced_by IS NULL ORDER BY m.kind='decision' DESC, m.id DESC LIMIT 60`, goalId)
  }
  source(attemptId: string): string { return GoalMap.source(this.attempt(attemptId)) }

  /** In an area: the gap also waits for work of other areas. */
  waitOutside(goalId: string, items: { gap: string; tag: string; key: string }[]) {
    this.tx(() => {
      for (const { gap, tag, key } of items) {
        const { id } = this.get('SELECT id FROM gaps WHERE goal_id=? AND key=?', goalId, gap)
        if (Number(this.run('INSERT OR IGNORE INTO outside VALUES(?,?,?)', id, tag, key).changes)) this.run('UPDATE gaps SET blockers=blockers+1 WHERE id=?', id)
      }
    })
  }
  outside(goalId: string): { gap_id: string; tag: string; key: string }[] {
    return this.all('SELECT o.* FROM outside o JOIN gaps g ON g.id=o.gap_id WHERE g.goal_id=?', goalId) as { gap_id: string; tag: string; key: string }[]
  }
  /** What a gap waited for is in this area now, with what was recorded about it. */
  arrived(items: { gap_id: string; tag: string; key: string; notes: Memory[] }[]) {
    this.tx(() => {
      for (const { gap_id, tag, key, notes } of items) {
        if (!Number(this.run('DELETE FROM outside WHERE gap_id=? AND tag=? AND key=?', gap_id, tag, key).changes)) continue
        this.run(`UPDATE gaps SET blockers=blockers-1, rank=CASE WHEN blockers=1 THEN priority*${LIMITS.msPerPriority}-? ELSE rank END WHERE id=?`, this.now(), gap_id)
        const gap = this.gap(gap_id)
        for (const n of notes) this.keep(gap.goal_id, gap.region, gap_id, n.kind === 'dead-end' ? 'dead-end' : 'fact', `About "${n.gap}", which this builds on: ${n.text}`.slice(0, 4000), '', n.source)
      }
    })
  }
  /** Grows with every accepted result. */
  rev(goalId: string): number { return this.get(`SELECT max(id) n FROM events WHERE goal_id=? AND type='attempt.accepted'`, goalId).n ?? 0 }
  /** Which of these keys were finished by then, with the newest notes about each. */
  finished(goalId: string, keys: string[], rev: number): Map<string, Memory[]> {
    return new Map(this.all(`SELECT id, key FROM gaps WHERE goal_id=? AND status='done' AND key IN (SELECT value FROM json_each(?))
      AND id NOT IN (SELECT gap_id FROM events WHERE goal_id=? AND type='attempt.accepted' AND id>?)`, goalId, JSON.stringify(keys), goalId, rev)
      .map(g => [g.key, this.all(`${GoalMap.MEMORY} WHERE m.gap_id=? AND m.replaced_by IS NULL ORDER BY m.id DESC LIMIT 5`, g.id).reverse()]))
  }
  has(goalId: string, key: string): boolean { return !!this.get('SELECT 1 FROM gaps WHERE goal_id=? AND key=?', goalId, key) }
  /**
   * This area does not go together with the rest: finished work opens again, or a new gap says what to
   * repair. Until that is done, nothing of the area goes into the whole.
   */
  mend(goalId: string, gap: NewGap, why: string, publish: () => boolean): boolean {
    try {
      this.tx(() => {
        let ids = this.reopen(goalId, gap.check)
        if (!ids.length) ids = this.all(`SELECT id FROM gaps WHERE goal_id=? AND check_cmd=? AND status<>'done'`, goalId, gap.check).map(r => r.id)
        if (!ids.length) {
          this.run('UPDATE goals SET max_gaps=max_gaps+1 WHERE id=?', goalId)
          ids = this.insertGaps(goalId, [gap], 0)
        }
        for (const id of ids) {
          this.run('INSERT OR IGNORE INTO mends VALUES(?)', id)
          this.keep(goalId, this.gap(id).region, id, 'fact', why.slice(0, 4000), '', 'joining the areas')
        }
        if (!publish()) throw new MapError('moved', 'The shared result just moved')
      })
      return true
    } catch (e) { if (e instanceof MapError && e.code === 'moved') return false; throw e }
  }
  mending(goalId: string): boolean { return !!this.get(`SELECT 1 FROM mends m JOIN gaps g ON g.id=m.gap_id WHERE g.goal_id=? AND g.status<>'done' LIMIT 1`, goalId) }

  // ---- other computers --------------------------------------------------------------------

  /** Tells this map apart from others that use the same repository. */
  id(): string {
    this.run('INSERT INTO about SELECT ? WHERE NOT EXISTS (SELECT 1 FROM about)', randomBytes(6).toString('hex'))
    return this.get('SELECT id FROM about')!.id
  }

  /** Let another computer join. The secret is returned once and only its hash is kept. */
  invite(name: string): string {
    if (!/^[\w-]{1,40}$/.test(name)) throw new MapError('bad_name', 'Use letters, digits, - and _ for a computer name')
    const secret = randomBytes(24).toString('base64url')
    this.run('INSERT INTO computers VALUES(?,?) ON CONFLICT(name) DO UPDATE SET secret_hash=excluded.secret_hash', name, hash(secret))
    return secret
  }
  revoke(name: string) {
    if (!Number(this.run('DELETE FROM computers WHERE name=?', name).changes)) throw new MapError('not_found', `No computer "${name}"`)
  }
  computerKey(name: string): string | null { return this.get('SELECT secret_hash FROM computers WHERE name=?', name)?.secret_hash ?? null }

  reply(id: string): Buffer | null { const r = this.get('SELECT body FROM replies WHERE id=?', id); return r ? Buffer.from(r.body) : null }
  keepReply(id: string, body: Buffer, keepMs: number) {
    this.run('DELETE FROM replies WHERE at<?', this.now() - keepMs)
    this.run('INSERT OR IGNORE INTO replies VALUES(?,?,?)', id, body, this.now())
  }

  /** Vendors the owner never wants used here, matched against an agent's command, model and address. */
  block(word: string) {
    if (!word.trim()) throw new MapError('empty', 'Name a vendor, model or address to block')
    this.run('INSERT OR IGNORE INTO blocked VALUES(?)', word.trim().toLowerCase())
  }
  unblock(word: string) { this.run('DELETE FROM blocked WHERE word=?', word.trim().toLowerCase()) }

  // ---- the person -------------------------------------------------------------------------

  private askHuman(gap: Gap, text: string): string {
    const id = this.newId('ask')
    this.run('INSERT INTO questions(id,goal_id,gap_id,text,asked_at) VALUES(?,?,?,?,?)', id, gap.goal_id, gap.id, text, this.now())
    this.run(`UPDATE gaps SET status='human' WHERE id=?`, gap.id)
    this.log('human.asked', { goal: gap.goal_id, gap: gap.id }, text)
    for (const a of this.all(`SELECT id FROM attempts WHERE gap_id=? AND status='active'`, gap.id))
      this.end(a.id, 'superseded', ASKED)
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

  /** Hold new claims by one vendor until its plan limit resets. The others carry on. */
  pause(goalId: string, model: string, until: number, why: string) {
    this.tx(() => {
      this.run(`INSERT INTO pauses VALUES(?,?,?) ON CONFLICT DO UPDATE SET until=max(until,excluded.until)`, goalId, model, until)
      this.log('goal.paused', { goal: goalId }, `${model}: ${why}`)
    })
  }
  /** How much of a plan agents leave to the owner. Whoever is waiting looks again, because this may let them go on. */
  leaveToOwner(vendor: string, percent: number) {
    if (!['claude', 'codex'].includes(vendor)) throw new MapError('usage', 'Only claude and codex say how much of their plan is used')
    if (!Number.isInteger(percent) || percent < 0 || percent > 100) throw new MapError('usage', 'Give a whole number from 0 to 100')
    this.tx(() => {
      this.run('INSERT INTO kept VALUES(?,?) ON CONFLICT DO UPDATE SET percent=excluded.percent', vendor, percent)
      this.run('DELETE FROM pauses WHERE model=?', vendor)
    })
  }

  /** When this vendor may continue, or 0 when it isn't paused. */
  pausedUntil(goalId: string, model: string): number {
    return this.get('SELECT until FROM pauses WHERE goal_id=? AND model=? AND until>?', goalId, model, this.now())?.until ?? 0
  }

  // ---- running fleets -----------------------------------------------------------------------

  /** Called when a fleet starts and every few seconds after. Returns true when the owner wants it to stop. */
  fleetSeen(name: string, goalId: string, agents: string): boolean {
    this.run(`INSERT INTO fleets(name,goal_id,agents,seen_at) VALUES(?,?,?,?)
      ON CONFLICT DO UPDATE SET seen_at=excluded.seen_at`, name, goalId, agents, this.now())
    return !!this.get('SELECT stopping FROM fleets WHERE name=?', name).stopping
  }
  /** problem says why agents gave up, so the owner sees it wherever they look. */
  fleetEnded(name: string, problem = '') {
    this.run('UPDATE fleets SET ended_at=? WHERE name=?', this.now(), name)
    this.log('fleet.ended', { goal: this.get('SELECT goal_id FROM fleets WHERE name=?', name).goal_id }, problem.slice(0, 500))
  }
  stopFleet(name: string) {
    if (!Number(this.run('UPDATE fleets SET stopping=1 WHERE name=? AND ended_at IS NULL', name).changes))
      throw new MapError('not_found', 'Those agents are not running')
  }
  fleets(goalId: string): Fleet[] {
    return this.all('SELECT name, goal_id, agents, stopping FROM fleets WHERE goal_id=? AND ended_at IS NULL AND seen_at>?',
      goalId, this.now() - LIMITS.fleetSilentMs)
  }

  /** How much of a vendor's plan is used, in percent, as its agents last said. */
  planUsed(vendor: string, use: { used: number; each?: { '5h'?: number; week?: number } }) {
    this.run('INSERT INTO plan_use VALUES(?,?,?) ON CONFLICT DO UPDATE SET used=excluded.used, at=excluded.at', vendor, JSON.stringify({ all: use.used, ...use.each }), this.now())
  }
  planUse(): { vendor: string; at: number; all: number; '5h'?: number; week?: number }[] {
    return this.all('SELECT * FROM plan_use ORDER BY vendor').map((r: any) => ({ vendor: r.vendor, at: r.at, ...JSON.parse(r.used) }))
  }

  /** Called when an agent starts to plan and every few seconds after. */
  planSeen(id: string, words: string) {
    this.run('INSERT INTO plans(id,words,seen_at) VALUES(?,?,?) ON CONFLICT DO UPDATE SET seen_at=excluded.seen_at', id, words.slice(0, 200), this.now())
    this.run("INSERT OR IGNORE INTO plan_steps VALUES(?,?,'planning')", id, this.now())
  }
  planStep(id: string, step: PlanStep) { this.run('UPDATE plan_steps SET step=? WHERE id=?', step, id) }
  planEnded(id: string, problem = '') { this.run('UPDATE plans SET ended=1, problem=? WHERE id=?', problem.slice(0, 1000), id) }
  /** The latest planning, unless it went well. */
  planning(): { id: string; words: string; problem: string | null; since: number; step: PlanStep } | null {
    const p = this.get('SELECT p.*, s.started, s.step FROM plans p LEFT JOIN plan_steps s ON s.id=p.id ORDER BY p.rowid DESC LIMIT 1')
    if (!p || (p.ended && !p.problem)) return null
    const gone = !p.ended && p.seen_at < this.now() - LIMITS.fleetSilentMs
    return { id: p.id, words: p.words, since: p.started ?? p.seen_at, step: p.step ?? 'planning', problem: p.ended ? p.problem : gone ? 'It stopped without saying why. Look at its terminal.' : null }
  }

  /** How the models did on a goal, or on all of them, so the owner can choose whom to start. */
  results(goalId = ''): { model: string; accepted: number; rejected: number; unfinished: number; minutes: number }[] {
    return this.all(`SELECT a.model, sum(a.status='accepted') accepted, sum(a.status='rejected') rejected, sum(a.status IN ('expired','released')) unfinished,
        round(avg(CASE WHEN a.status='accepted' THEN (a.ended_at-a.started_at)/60000.0 END), 1) minutes
      FROM attempts a JOIN gaps g ON g.id=a.gap_id WHERE a.model<>'' AND a.status<>'active' AND (?='' OR g.goal_id=?)
      GROUP BY a.model ORDER BY accepted DESC`, goalId, goalId)
  }

  /** What the owner's page shows. Finished gaps are only counted, so the page stays small. */
  overview(goalId: string, limit = 200) {
    const { id, title, tokens_used, token_budget } = this.goal(goalId)
    return {
      id, title, tokens_used, token_budget,
      paused: this.all('SELECT model, until FROM pauses WHERE goal_id=? AND until>? ORDER BY model', goalId, this.now()),
      summary: this.summary(goalId),
      fleets: this.fleets(goalId),
      problem: String(this.get(`SELECT detail FROM events WHERE goal_id=? AND type='fleet.ended' ORDER BY id DESC LIMIT 1`, goalId)?.detail ?? ''),
      questions: this.all(`SELECT q.id, q.text, g.title gap FROM questions q JOIN gaps g ON g.id=q.gap_id
        WHERE q.goal_id=? AND q.answer IS NULL ORDER BY q.asked_at LIMIT ?`, goalId, limit),
      gaps: this.all(`SELECT key, title, failures, parallel, CASE WHEN status='human' THEN 'human'
          WHEN active>0 THEN 'working' WHEN blockers>0 THEN 'waiting' ELSE 'ready' END state
        FROM gaps WHERE goal_id=? AND status<>'done'
        ORDER BY status='human' DESC, active>0 DESC, blockers=0 DESC, rank DESC LIMIT ?`, goalId, limit),
      recent: this.all(`SELECT e.at, e.type, g.title gap, a.agent FROM events e LEFT JOIN gaps g ON g.id=e.gap_id
        LEFT JOIN attempts a ON a.id=e.attempt_id WHERE e.goal_id=? AND e.type IN
        ('attempt.accepted','attempt.rejected','attempt.expired','gap.forked','human.asked','human.answered','goal.paused','goal.extended','gap.reopened')
        ORDER BY e.id DESC LIMIT 12`, goalId),
    }
  }

  /** Choices agents settled for everybody, newest first: the ones the owner may want to change. */
  decided(goalId: string, limit = 200): Memory[] {
    return this.all(`${GoalMap.MEMORY} WHERE m.goal_id=? AND m.kind='decision' AND m.replaced_by IS NULL ORDER BY m.id DESC LIMIT ?`, goalId, limit) as Memory[]
  }
  /** The last handoff about each finished gap, newest first. */
  handedOver(goalId: string, limit = 200): Memory[] {
    return this.all(`${GoalMap.MEMORY} WHERE m.id IN (SELECT max(id) FROM memory WHERE goal_id=? AND kind='handoff' AND replaced_by IS NULL GROUP BY gap_id)
      AND g.status='done' ORDER BY m.id DESC LIMIT ?`, goalId, limit) as Memory[]
  }

  summary(goalId: string): Summary {
    const n = this.get(`SELECT count(*) total, sum(status='done') done, sum(status='human') human,
      sum(status='open' AND blockers=0 AND active=0) ready, sum(status='open' AND active>0) working,
      sum(status='open' AND blockers>0) waiting, (SELECT count(*) FROM debts WHERE goal_id=?) owed FROM gaps WHERE goal_id=?`, goalId, goalId)
    for (const k in n) n[k] = Number(n[k] ?? 0)
    return n as Summary
  }
}
