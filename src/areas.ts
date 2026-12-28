// One goal on several maps. A single map has one writer and one line of results waiting to be merged, so
// a large goal is spread over areas. Each area has its own map, result branch and checks, and nobody
// waits for another area. What the areas finish is joined into the result the owner sees.
//
// Everything outside this file sees one map. Ids say which area they belong to: try_<area>_<id>.
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { GoalMap, MapError, type Area, type Claim, type Memory, type NewGap, type NewGoal, type Summary } from './map.ts'
import { firstFailure, type Workspace } from './workspace.ts'

/** A goal with more gaps than this is spread without asking. */
const ONE_MAP = 5000
const PER_MAP = 2500, MOST_MAPS = 64
const TAG = /^[a-z]+_([0-9a-f]{4})_[0-9a-f]{12}$/

/** Decide which gaps go on which map. Gaps that need each other stay together as far as the maps stay equally full. */
export function divide(gaps: NewGap[], maps: number): NewGap[][] {
  const most = Math.ceil(gaps.length / maps), at = new Map(gaps.map((g, i) => [g.key, i]))
  const up = gaps.map((_, i) => i), size = gaps.map(() => 1)
  const top = (i: number): number => { while (up[i] !== i) i = up[i] = up[up[i]]; return i }
  const together = (a: number, b: number) => {
    a = top(a); b = top(b)
    if (a === b || size[a] + size[b] > most) return
    up[b] = a; size[a] += size[b]
  }
  const regions = new Map<string, number>()
  gaps.forEach((g, i) => { if (g.region) { if (regions.has(g.region)) together(regions.get(g.region)!, i); else regions.set(g.region, i) } })
  gaps.forEach((g, i) => { for (const n of g.needs ?? []) if (at.has(n)) together(at.get(n)!, i) })
  const groups = new Map<number, NewGap[]>()
  gaps.forEach((g, i) => { const t = top(i); if (groups.has(t)) groups.get(t)!.push(g); else groups.set(t, [g]) })
  const out: NewGap[][] = Array.from({ length: maps }, () => [])
  for (const group of [...groups.values()].sort((a, b) => b.length - a.length)) out.reduce((a, b) => b.length < a.length ? b : a).push(...group)
  return out.filter(x => x.length)
}

/** Each area only knows its own gaps, so what can only be seen from above is checked here. */
function checkWhole(gaps: NewGap[], known: (key: string) => boolean = () => false) {
  const byKey = new Map<string, NewGap>()
  for (const g of gaps) {
    if (byKey.has(g.key) || known(g.key)) throw new MapError('duplicate_gap', `Gap "${g.key}" already exists`)
    byKey.set(g.key, g)
  }
  const waits = new Map<string, number>(), then = new Map<string, string[]>()
  for (const g of gaps) {
    const needs = [...new Set(g.needs ?? [])].filter(n => {
      if (byKey.has(n)) return true
      if (!known(n)) throw new MapError('unknown_need', `Gap "${g.key}" needs unknown gap "${n}"`)
      return false
    })
    waits.set(g.key, needs.length)
    for (const n of needs) { if (then.has(n)) then.get(n)!.push(g.key); else then.set(n, [g.key]) }
  }
  const free = [...waits].filter(([, n]) => !n).map(([k]) => k)
  let seen = 0
  while (free.length) { seen++; for (const k of then.get(free.pop()!) ?? []) { const n = waits.get(k)! - 1; waits.set(k, n); if (!n) free.push(k) } }
  if (seen < gaps.length) throw new MapError('cycle', 'These gaps would wait for each other forever')
}

/** What each gap of a list needs from other areas. where: the area of a key. */
const across = (gaps: NewGap[], tag: string, where: (key: string) => string | undefined) => gaps.flatMap(g =>
  [...new Set(g.needs ?? [])].flatMap(key => { const at = where(key); return at && at !== tag ? [{ gap: g.key, tag: at, key }] : [] }))
const inside = (gaps: NewGap[], tag: string, where: (key: string) => string | undefined) =>
  gaps.map(g => ({ ...g, needs: (g.needs ?? []).filter(key => (where(key) ?? tag) === tag) }))

/** The project's map, with the areas of its large goals behind it. */
export function spread(root: GoalMap, folder: string, now: () => number = Date.now): GoalMap {
  const open = new Map<string, GoalMap>(), home = new Map<string, string>()
  const file = (tag: string) => join(folder, `${tag}.db`)
  const area = (tag: string): GoalMap => {
    let m = open.get(tag)
    if (!m) {
      const a = root.areaOf(tag)
      if (!a || !existsSync(file(tag))) throw new MapError('not_found', 'That part of the map is not here')
      open.set(tag, m = new GoalMap(file(tag), now, a))
    }
    return m
  }
  const tagOf = (id: unknown) => typeof id === 'string' ? TAG.exec(id)?.[1] : undefined
  const at = (x: unknown): GoalMap => { const tag = tagOf(Array.isArray(x) ? x[0]?.attemptId ?? x[0]?.gap_id : x); return tag ? area(tag) : root }
  const parts = (goalId: string) => root.areas(goalId).map(a => ({ ...a, map: area(a.tag) }))
  const whole = (goalId: string) => { const tag = tagOf(goalId); return tag ? root.areaOf(tag)!.goal_id : goalId }
  const revs = (list: ReturnType<typeof parts>) => list.map(a => a.map.rev(a.area_goal))

  /** Methods that look at a whole goal. The rest goes to the map its first argument belongs to. */
  const over: Partial<Record<keyof GoalMap, (...a: any[]) => unknown>> = {
    whole,
    close() { for (const m of open.values()) m.close(); root.close() },
    addGoal(g: NewGoal) {
      const n = g.maps ?? (Array.isArray(g.gaps) && g.gaps.length > ONE_MAP ? Math.min(MOST_MAPS, Math.ceil(g.gaps.length / PER_MAP)) : 1)
      if (!Number.isInteger(n) || n < 1 || n > MOST_MAPS) throw new MapError('bad_goal', `maps is a whole number from 1 to ${MOST_MAPS}`)
      if (n === 1 || !Array.isArray(g.gaps) || g.gaps.length < 2 || g.strategy === 'hierarchy') return root.addGoal(g)
      if (!g.title?.trim()) throw new MapError('bad_goal', 'A goal needs a title and at least one gap')
      checkWhole(g.gaps)
      mkdirSync(folder, { recursive: true })
      const first = root.firstFreeMemory(), made: { tag: string; area_goal: string; first_memory: number }[] = []
      const lists = divide(g.gaps, n).map(gaps => {
        let tag = ''
        do tag = randomBytes(2).toString('hex'); while (existsSync(file(tag)) || root.areaOf(tag) || made.some(m => m.tag === tag))
        made.push({ tag, area_goal: '', first_memory: first + made.length * 10_000_000 })
        return gaps
      })
      const at = new Map(lists.flatMap((gaps, i) => gaps.map(x => [x.key, made[i].tag] as const)))
      try {
        lists.forEach((gaps, i) => {
          const { tag } = made[i], m = new GoalMap(file(tag), now, made[i])
          open.set(tag, m)
          made[i].area_goal = m.addGoal({ title: g.title, protect: g.protect, setup: g.setup, maxGaps: g.maxGaps, gaps: inside(gaps, tag, k => at.get(k)) })
          m.waitOutside(made[i].area_goal, across(gaps, tag, k => at.get(k)))
        })
        return root.addSpread(g, made)
      } catch (e) {
        for (const { tag } of made) { open.get(tag)?.close(); open.delete(tag); for (const end of ['', '-wal', '-shm']) rmSync(file(tag) + end, { force: true }) }
        throw e
      }
    },
    extend(goalId: string, gaps: NewGap[], protect: string[], broken: string[], publish: () => boolean) {
      const list = parts(goalId)
      if (!list.length) return root.extend(goalId, gaps, protect, broken, publish)
      if (!Array.isArray(gaps) || (!gaps.length && !broken.length)) throw new MapError('bad_goal', 'Nothing to add: there are no new gaps, and every finished check still passes')
      const placed = new Map<string, string>(), where = (key: string) => placed.get(key) ?? list.find(a => a.map.has(a.area_goal, key))?.tag
      checkWhole(gaps, key => !!where(key))
      const lists = new Map(list.map(a => [a.tag, [] as NewGap[]])), size = new Map(list.map(a => [a.tag, a.map.summary(a.area_goal).total]))
      for (const g of gaps) {
        const tag = (g.needs ?? []).map(where).find(Boolean) ?? [...size].reduce((a, b) => b[1] < a[1] ? b : a)[0]
        placed.set(g.key, tag); lists.get(tag)!.push(g); size.set(tag, size.get(tag)! + 1)
      }
      const all = [...new Set([...root.goal(goalId).protect, ...protect])]
      if (!publish()) throw new MapError('moved', 'The shared result just moved')
      root.setProtect(goalId, all)
      for (const a of list) {
        a.map.setProtect(a.area_goal, all)
        const mine = lists.get(a.tag)!, open = broken.filter(cmd => a.map.acceptedChecks(a.area_goal).includes(cmd))
        if (mine.length || open.length) a.map.extend(a.area_goal, inside(mine, a.tag, where), [], open, () => true)
        // Its tests are on the result already, and still have to reach the area.
        a.map.waitOutside(a.area_goal, [...mine.map(g => ({ gap: g.key, tag: '', key: 'result' })), ...across(mine, a.tag, where)])
      }
    },
    claim(goalId: string, agent: string, role = '', model = ''): Claim | null {
      const list = parts(goalId)
      if (!list.length) return at(goalId).claim(goalId, agent, role, model)
      const goal = root.goal(goalId)
      if ((goal.token_budget > 0 && goal.tokens_used >= goal.token_budget) || root.pausedUntil(goalId, model)) return null
      // Processes that publish to the same area undo each other's rounds of checks, so each has one it looks at first.
      if (!home.has(goalId)) home.set(goalId, root.settleIn(goalId))
      const first = list.findIndex(a => a.tag === home.get(goalId))
      for (let i = 0; i < list.length; i++) {
        const a = list[(first + i) % list.length], c = a.map.claim(a.area_goal, agent, role, model)
        if (!c) continue
        let room = 8000
        const common = root.common(goalId).filter(m => (room -= m.text.length + 60) >= 0).reverse()
        return { ...c, goal: { ...c.goal, blocked: goal.blocked, kept: goal.kept }, memory: [...common, ...c.memory] }
      }
      return null
    },
    summary(goalId: string): Summary {
      const list = parts(goalId)
      if (!list.length) return at(goalId).summary(goalId)
      const s: Summary = { total: 0, done: 0, human: 0, ready: 0, working: 0, waiting: 0, owed: 0 }
      let news = false
      for (const a of list) {
        const x = a.map.summary(a.area_goal)
        for (const k of ['total', 'done', 'human', 'ready', 'working', 'waiting'] as const) s[k] += x[k]
        news ||= x.owed > 0 || (a.map.rev(a.area_goal) !== a.joined && !a.map.mending(a.area_goal))
      }
      s.owed = Number(news || (s.done === s.total && root.checkedWhole(goalId) !== revs(list).join())
        || (!s.working && !s.ready && s.waiting > 0 && arrivals(root, list).length > 0))
      return s
    },
    questions: (goalId: string) => parts(goalId).length ? parts(goalId).flatMap(a => a.map.questions(a.area_goal)) : at(goalId).questions(goalId),
    gaps: (goalId: string) => parts(goalId).length ? parts(goalId).flatMap(a => a.map.gaps(a.area_goal)) : at(goalId).gaps(goalId),
    acceptedChecks: (goalId: string) => parts(goalId).length ? [...new Set(parts(goalId).flatMap(a => a.map.acceptedChecks(a.area_goal)))] : at(goalId).acceptedChecks(goalId),
    results(goalId = '') {
      const lists = [...goalId && parts(goalId).length ? [] : [at(goalId).results(goalId)],
        ...(goalId ? parts(goalId) : root.goals().flatMap(g => parts(g.id))).map(a => a.map.results(a.area_goal))]
      const sum = new Map<string, ReturnType<GoalMap['results']>[number]>()
      for (const r of lists.flat()) {
        const s = sum.get(r.model)
        if (!s) { sum.set(r.model, { ...r }); continue }
        const n = s.accepted + r.accepted
        if (n) s.minutes = Math.round((s.minutes * s.accepted + r.minutes * r.accepted) / n * 10) / 10
        s.accepted = n; s.rejected += r.rejected; s.unfinished += r.unfinished
      }
      return [...sum.values()].sort((a, b) => b.accepted - a.accepted)
    },
    overview(goalId: string, limit = 200) {
      const own = at(goalId).overview(goalId, limit), list = parts(goalId)
      if (!list.length) return own
      const all = list.map(a => a.map.overview(a.area_goal, limit)), order = ['human', 'working', 'ready', 'waiting']
      return { ...own, summary: this.summary!(goalId) as Summary, questions: all.flatMap(o => o.questions).slice(0, limit),
        gaps: all.flatMap(o => o.gaps).sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state)).slice(0, limit),
        recent: [...own.recent, ...all.flatMap(o => o.recent)].sort((a, b) => b.at - a.at).slice(0, 12) }
    },
    chosenChecks: (goalId: string) => parts(goalId).length ? parts(goalId).flatMap(a => a.map.chosenChecks(a.area_goal)) : at(goalId).chosenChecks(goalId),
    handedOver(goalId: string, limit = 200): Memory[] {
      return parts(goalId).length ? parts(goalId).flatMap(a => a.map.handedOver(a.area_goal, limit)).slice(0, limit) : at(goalId).handedOver(goalId, limit)
    },
    recall(goalId: string, query: string, limit = 20): Memory[] {
      const top = goalId && whole(goalId), list = top ? parts(top) : root.goals().flatMap(g => parts(g.id))
      if (!list.length) return root.recall(top, query, limit)
      const found = [root.recall(top, query, limit), ...list.map(a => a.map.recall(a.area_goal, query, limit))]
      // The best of each, in turns.
      return Array.from({ length: limit }, (_, i) => found.flatMap(f => f[i] ?? [])).flat().slice(0, limit)
    },
    decide(attemptId: string, key: string, value: string, insteadOf?: string) {
      const tag = tagOf(attemptId)
      if (!tag) return root.decide(attemptId, key, value, insteadOf)
      const m = area(tag)
      m.renew(attemptId)
      return root.settle(root.areaOf(tag)!.goal_id, key, value, attemptId, m.source(attemptId), insteadOf)
    },
    remember(attemptId: string, text: string, o: { kind?: 'fact' | 'dead-end'; everywhere?: boolean; replaces?: number } = {}) {
      const tag = tagOf(attemptId), a = tag && root.areaOf(tag)
      if (!a || !(o.replaces !== undefined ? o.replaces <= 10_000_000 : o.everywhere)) return at(attemptId).remember(attemptId, text, o)
      const m = area(a.tag)
      m.renew(attemptId)
      return root.announce(a.goal_id, text, o.kind ?? 'fact', attemptId, m.source(attemptId), o.replaces)
    },
    longOver(ids: string[]) {
      const groups = new Map<string, string[]>()
      for (const id of ids) { const t = tagOf(id) ?? ''; groups.set(t, [...groups.get(t) ?? [], id]) }
      return [...groups].flatMap(([t, list]) => { try { return (t ? area(t) : root).longOver(list) } catch (e) { if (e instanceof MapError) return []; throw e } })
    },
    assign(goalId: string, key: string, agent: string) {
      if (parts(goalId).length) throw new MapError('usage', 'Only goals with the hierarchy strategy hand out gaps')
      return root.assign(goalId, key, agent)
    },
  }
  return new Proxy(root, { get(_, name) {
    const own = over[name as keyof GoalMap]
    if (own) return own.bind(over)
    const f = (root as any)[name]
    return typeof f === 'function' ? (...args: unknown[]) => { const m = at(args[0]); return (m as any)[name](...args) } : f
  } })
}

type Part = Area & { map: GoalMap }
/** What gaps wait for in other areas and is in the whole by now, or with joined false at least finished there. */
function arrivals(root: GoalMap, list: Part[], joined = true) {
  return list.flatMap(a => {
    if (a.map.mending(a.area_goal)) return []
    const waits = a.map.outside(a.area_goal)
    const known = new Map(list.map(b => [b.tag, b.map.finished(b.area_goal, [...new Set(waits.filter(w => w.tag === b.tag).map(w => w.key))], joined ? root.areaOf(b.tag)!.joined : Number.MAX_SAFE_INTEGER)]))
    const items = waits.flatMap(w => { const notes = w.tag ? known.get(w.tag)?.get(w.key) : []; return notes ? [{ ...w, notes }] : [] })
    return items.length ? [{ area: a, items }] : []
  })
}

/** When this process last joined the areas of a goal. */
const joinedAt = new WeakMap<GoalMap, Map<string, number>>()
/** Goals this process looks at again soon. */
const later = new WeakMap<GoalMap, Set<string>>()

/**
 * Bring what the areas finished into the result, and the result into the areas. Each area brings its own
 * checks along, already passed, so only those run again that the other areas' changes could have broken.
 * All of them run once more at the end. Returns false when there was nothing to do or another process is at it.
 */
export async function joinAreas(ws: Workspace, goalId: string): Promise<boolean> {
  const { map } = ws, holder = `${process.pid}-${randomBytes(4).toString('hex')}`, hold = () => map.takeDebt(goalId, holder, 60_000)
  const areas = () => map.areas(goalId).map(a => ({ ...a, map }))
  let did = false
  for (const a of areas()) if (a.map.summary(a.area_goal).owed && await ws.sweep(a.area_goal)) did = true
  const now = map.summary(goalId)
  if (!now.owed) return did
  // While everybody is busy, joining now and then is enough, unless a gap waits for what another area finished.
  const early = now.working ? (joinedAt.get(map)?.get(goalId) ?? 0) + (now.waiting && arrivals(map, areas(), false).length ? 1000 : 10_000) - Date.now() : 0
  if (early > 0) {
    // Nobody may ask again before the next piece is finished, which can take long.
    if (!later.has(map)) later.set(map, new Set())
    const due = later.get(map)!
    if (!due.has(goalId)) {
      due.add(goalId)
      setTimeout(() => { due.delete(goalId); void ws.sweep(goalId).catch(() => {}) }, early).unref()
    }
    return did
  }
  if (!hold()) return did
  joinedAt.set(map, new Map(joinedAt.get(map)).set(goalId, Date.now()))
  const keep = setInterval(() => { try { hold() } catch {} }, 20_000)
  const result = `refs/heads/${ws.resultBranch(goalId)}`, branch = (a: Area) => `refs/heads/${ws.resultBranch(a.area_goal)}`
  const sha = (ref: string) => ws.git(ws.root, 'rev-parse', ref), move = (ref: string, to: string, from: string) => ws.ok(ws.root, 'update-ref', ref, to, from)
  const includes = (commit: string, part: string) => commit === part || ws.ok(ws.root, 'merge-base', '--is-ancestor', part, commit)
  const files = (from: string, to: string) => ws.git(ws.root, 'diff', '--name-only', '--no-renames', from, to).split('\n').filter(Boolean)
  const goal = map.goal(goalId)

  /**
   * Afterwards the result includes the area, unless something has to be mended first. With pull the area
   * also includes the result. That undoes a round of checks that is running there, so only when needed.
   */
  const sync = async (a: Part, pull = false) => {
    if (a.map.mending(a.area_goal)) return
    // Read before the branch, so that everything counted here is on it.
    const rev = a.map.rev(a.area_goal), tip = sha(branch(a)), top = sha(result)
    if (includes(top, tip)) {
      if (pull && tip !== top) did = move(branch(a), top, tip) || did
      return map.joined(a.tag, rev)
    }
    await ws.copy(goalId, tip, async dir => {
      if (!includes(tip, top) && !ws.ok(dir, 'merge', '-q', '--no-ff', '-m', `Merge the other areas: ${goal.title}`, top)) {
        ws.ok(dir, 'merge', '--abort')
        a.map.mend(a.area_goal, { key: `join-${top.slice(0, 12)}`, title: 'Resolve conflicts with the rest of the goal', priority: 1000, check: `git merge-base --is-ancestor ${top} HEAD`,
          spec: 'Other agents finished work that changes the same places as this area. Both are merged into your directory already. Resolve the conflict markers so that both keep working. You don\'t need any git commands.' },
          'This area and the rest of the goal changed the same places.', () => true)
        did = true
        return
      }
      const merged = ws.git(dir, 'rev-parse', 'HEAD'), base = ws.git(ws.root, 'merge-base', tip, top)
      const mine = files(base, tip), theirs = files(base, top)
      // What other areas finished but did not bring here yet can't pass here. It is checked when it comes.
      const checks = new Set([...a.map.checksNear(a.area_goal, [], theirs, rev), ...areas().filter(b => b.tag !== a.tag).flatMap(b => b.map.checksNear(b.area_goal, [], mine, b.joined))])
      const bad = await ws.install(goal, dir) ?? await firstFailure([...checks], dir)
      if (bad) return void (did = mend(a, bad, () => move(branch(a), merged, tip)) || did)
      if (!move(result, merged, top)) return
      if (pull) move(branch(a), merged, tip) // It may have moved on. Then the next round brings the rest.
      map.joined(a.tag, rev)
      did = true
    })
  }
  const mend = (a: Part, bad: { cmd: string; output: string }, publish: () => boolean) => a.map.mend(a.area_goal, {
    key: `together-${createHash('sha256').update(bad.cmd).digest('hex').slice(0, 12)}`, title: 'Make this area work together with the rest', check: bad.cmd, priority: 1000,
    spec: 'This check passed before the work of several areas came together. Repair it without breaking either side.' },
    `This check fails when this area and the rest of the goal come together: ${bad.cmd}\n${bad.output.trim().slice(-2500)}`, publish)

  try {
    for (const a of areas()) await sync(a)
    for (const { area: a, items } of arrivals(map, areas())) {
      if (!includes(sha(branch(a)), sha(result))) await sync(a, true)
      if (!includes(sha(branch(a)), sha(result))) continue
      a.map.arrived(items)
      did = true
    }
    const list = areas(), s = map.summary(goalId), revs = list.map(a => a.map.rev(a.area_goal)).join()
    if (s.done === s.total && list.every(a => a.map.rev(a.area_goal) === a.joined && !a.map.mending(a.area_goal)) && map.checkedWhole(goalId) !== revs) {
      const top = sha(result)
      const bad = await ws.copy(goalId, top, async dir => await ws.install(goal, dir) ?? await firstFailure(map.acceptedChecks(goalId), dir))
      did = true
      if (bad) {
        const a = list.find(x => x.map.acceptedChecks(x.area_goal).includes(bad.cmd)) ?? list[0]
        await sync(a, true)
        mend(a, bad, () => true)
      } else { map.setCheckedWhole(goalId, revs); ws.tidy(goalId) }
    }
    return did
  } finally { clearInterval(keep); map.putDown(goalId, holder) }
}
