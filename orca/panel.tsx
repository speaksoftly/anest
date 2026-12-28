import {
  atom, read, set, update, plugin, env, Badge, Button, Callout, Card, Collapsible, EmptyState, Heading, Input, List, ListItem, Progress, Row, Spinner, Stack, Text, Textarea,
  type PanelContext
} from 'orca'
import type { GoalView, Limits, MemoryView, Opened, ProjectView } from '../src/panel.ts'
import type { State } from './protocol'
import { say, words } from './words'

const state = atom<State | null>(null)
/** The project seen last. Orca may say for a moment that there is none, and nothing the owner typed may get lost by that. */
const last = atom<ProjectView | null>(null)
const error = atom('')
const busy = atom('')
/** Set from the press of a button until its plan is there or failed. after is the planning before it. */
const planned = atom<{ words: 'planned' | 'planGoes'; after: string } | null>(null)
const goalText = atom('goalText', '', { persist: 'workspace' })
const agents = atom<string | null>(null)
const limits = atom<Limits | null>(null)
const drafts = atom<Record<string, string>>('drafts', {})
/** The result the owner opened last. */
const opened = atom<({ goal: string } & Opened) | null>(null)
const query = atom('query', '')
const found = atom<MemoryView[] | null>(null)
const tell = atom('tell', '')
/** What the owner changed in the text for every project, until it is saved. */
const wish = atom<string | null>(null)

const time = (at: number) => {
  const d = new Date(at), clock = { hour: '2-digit', minute: '2-digit' } as const
  return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString(env.locale, clock) : d.toLocaleString(env.locale, { month: 'short', day: 'numeric', ...clock })
}

/** One thing at a time, with what went wrong shown in the panel. */
async function run(name: string, work: () => Promise<unknown>) {
  if (read(busy)) return
  set(busy, name); set(error, '')
  try { await work() } catch (e: any) { set(error, e?.message ?? String(e)) } finally { set(busy, '') }
}
const show = (s: State) => {
  // What the owner wrote stays until its plan is here, in case the agent never got it.
  const before = read(last), now = s.project
  if (before && now && before.root === now.root && read(planned)) {
    const old = new Map(before.goals.map((g) => [g.id, g.summary.total])), grown = now.goals.find((g) => g.summary.total > (old.get(g.id) ?? 0))
    if (grown) {
      set(planned, null)
      if (old.has(grown.id)) update(drafts, ({ [grown.id]: _, ...rest }) => rest); else set(goalText, '')
    }
  }
  const mine = read(planned)
  if (mine && now?.planning?.problem && now.planning.id !== mine.after) set(planned, null)
  if (now) set(last, now)
  if (now && before && before.root !== now.root) { set(found, null); set(planned, null); set(agents, null); set(limits, null); set(opened, null) }
  set(state, s)
}

export function setup(ctx: PanelContext) {
  ctx.subscriptions.push(plugin.on('state', show))
  const ask = async () => show(await plugin.request('state', { locale: env.locale }))
  void run('', ask)
  // Orca starts a plugin again when something is asked of it, so a restart doesn't leave an open panel behind.
  const timer = setInterval(() => void ask().catch(() => {}), 10_000)
  return () => clearInterval(timer)
}

const send = (text: string, go: boolean, goal?: string) => run('plan', async () => {
  const after = read(state)?.project?.planning?.id ?? ''
  await plugin.request('plan', { text, agents: chosen(), limits: line(), go, ...(goal ? { goal } : {}) })
  set(planned, { words: go ? 'planGoes' : 'planned', after })
})
const change = (goal: string, go: boolean) => send(read(drafts)[goal] ?? '', go, goal)
const plan = (go: boolean) => send(read(goalText), go)
/** What the owner typed, or else used last. */
const chosen = () => read(agents) ?? read(state)?.agents ?? ''
const line = (): Limits => read(limits) ?? read(state)?.limits ?? { fiveHour: '', week: '', minutes: '' }
const search = () => run('search', async () => set(found, await plugin.request('recall', { words: read(query) })))
const save = () => run('save', async () => { await plugin.request('remember', { text: read(tell) }); set(tell, ''); if (read(found)) set(found, await plugin.request('recall', { words: read(query) })) })
const keep = () => run('always', async () => { await plugin.request('always', { text: read(wish) ?? '' }); set(wish, null) })
const reply = (id: string) => run(id, async () => {
  await plugin.request('answer', { id, text: read(drafts)[id] ?? '' })
  update(drafts, ({ [id]: _, ...rest }) => rest)
})

function PlanButtons({ ready, plan }: { ready: boolean; plan: (go: boolean) => void }) {
  const t = words(), off = !ready || !chosen().trim() || !!read(busy)
  return (
    <Row gap="xs">
      <Button size="sm" disabled={off} onPress={() => plan(false)}>{t.plan}</Button>
      <Button size="sm" variant="outline" disabled={off} onPress={() => plan(true)}>{t.planGo}</Button>
    </Row>
  )
}

/** Where agents stop. What is set always shows below, so nobody has to open it to be sure. */
function Line({ use }: { use: ProjectView['use'] }) {
  const t = words(), l = line(), change = (part: Partial<Limits>) => set(limits, { ...line(), ...part }), percent = (s: string) => `${s.replace(/[%％\s]/g, '')}%`
  const shown = [l.fiveHour.trim() && `${t.fiveHour} ${percent(l.fiveHour)}`, l.week.trim() && `${t.week} ${percent(l.week)}`, l.minutes.trim() && `${l.minutes.trim()} ${t.minutes}`].filter(Boolean).join(t.comma)
  return (
    <Stack gap="xs">
      {use.map((u) => (
        <Text key={u.vendor} size="sm" muted>{`${u.vendor} ${t.usedNow} ${[u['5h'] !== undefined && `${t.fiveHour} ${Math.round(u['5h'])}%`, u.week !== undefined && `${t.week} ${Math.round(u.week)}%`].filter(Boolean).join(t.comma) || `${Math.round(u.all)}%`} (${time(u.at)})`}</Text>
      ))}
      <Collapsible title={t.line}>
        <Stack gap="xs">
          <Input label={t.fiveHourLine} value={l.fiveHour} onChange={(v) => change({ fiveHour: v })} />
          <Input label={t.weekLine} value={l.week} onChange={(v) => change({ week: v })} />
          <Input label={t.minutesLine} value={l.minutes} onChange={(v) => change({ minutes: v })} />
          <Text size="sm" muted>{t.lineHint}</Text>
        </Stack>
      </Collapsible>
      {shown ? <Text size="sm">{`${t.lineAt}${shown}`}</Text> : null}
    </Stack>
  )
}

function shownAs(o: Opened) {
  const t = words()
  return [t.opened[o.how], o.script ? t.script.replace('$', `npm run ${o.script}`) : o.page ? (o.served ? t.served : t.page).replace('$', o.page) : ''].filter(Boolean).join(t.space)
}

function Goal({ goal, open }: { goal: GoalView; open: boolean }) {
  const t = words(), s = goal.summary, done = complete(goal)
  return (
    <Card title={goal.title}>
      <Stack gap="sm">
        <Progress label={`${s.done}/${s.total} ${t.done}`} value={s.total ? (100 * s.done) / s.total : 0} />
        {goal.questions.map((q) => (
          <Callout key={q.id} tone="warning" title={`${t.needsYou}: ${q.gap}`}>
            <Stack gap="xs">
              <Text>{q.text}</Text>
              <Textarea label={t.answer} labelHidden placeholder={t.answer} rows={2} value={read(drafts)[q.id] ?? ''}
                onChange={(v) => update(drafts, (d) => ({ ...d, [q.id]: v }))} onSubmit={() => void reply(q.id)} />
              <Button size="sm" disabled={!read(drafts)[q.id]?.trim() || !!read(busy)} onPress={() => void reply(q.id)}>{t.send}</Button>
            </Stack>
          </Callout>
        ))}
        {s.done === s.total && s.owed ? <Text size="sm" muted>{t.last}</Text> : null}
        {goal.paused.map((p) => (
          <Text key={p.model} size="sm" tone="warning">{p.model} {t.paused} {time(p.until)}</Text>
        ))}
        {goal.problem && !done ? <Callout tone={/^Stopped/.test(goal.problem) ? 'warning' : 'danger'} title={/^Stopped/.test(goal.problem) ? t.reached : t.gaveUp}><Text size="sm">{say(goal.problem)}</Text></Callout> : null}
        {goal.fleets.map((f) => (
          <Row key={f.name} justify="between">
            <Text size="sm" truncate>{f.agents}</Text>
            <Button size="sm" variant="outline" icon="stop" disabled={f.stopping || !!read(busy)}
              onPress={() => void run(f.name, () => plugin.request('stop', { fleet: f.name }))}>{f.stopping ? t.stopping : t.stop}</Button>
          </Row>
        ))}
        {done ? (
          <Row justify="between">
            <Text size="sm" tone="success">{t.complete}</Text>
            <Row gap="xs">
              <Button size="sm" variant="outline" disabled={!!read(busy)} onPress={() => void run(goal.id, () => plugin.request('archive', { goal: goal.id }))}>{t.archive}</Button>
              <Button size="sm" disabled={!!read(busy)} onPress={() => void run(goal.id, async () => set(opened, { goal: goal.id, ...await plugin.request('look', { goal: goal.id }) }))}>{t.look}</Button>
            </Row>
          </Row>
        ) : goal.fleets.length ? null : (
          <Button icon="play" disabled={!chosen().trim() || !!read(busy)}
            onPress={() => void run(goal.id, () => plugin.request('start', { goal: goal.id, agents: chosen(), limits: line() }))}>{t.start}</Button>
        )}
        {done && read(opened)?.goal === goal.id ? <Text size="sm" muted>{shownAs(read(opened)!)}</Text> : null}
        {goal.gaps.length ? (
          <Collapsible title={`${t.pieces} (${s.total - s.done})`} defaultOpen={open}>
            <Stack gap="xs">
              {goal.gaps.map((g) => (
                <Row key={g.key} justify="between">
                  <Text size="sm" truncate>{g.title}{g.failures ? ` (${g.failures} ${t.failed})` : ''}</Text>
                  <Badge tone={g.state === 'working' ? 'accent' : g.state === 'human' ? 'warning' : 'neutral'}>{t.state[g.state]}</Badge>
                </Row>
              ))}
            </Stack>
          </Collapsible>
        ) : null}
        {goal.decided.length ? (
          <Collapsible title={`${t.decided} (${goal.decided.length})`} defaultOpen={done}>
            <Stack gap="xs">
              {goal.decided.map((d) => <Text key={String(d.id)} size="sm">{d.text}</Text>)}
              <Text size="sm" muted>{t.decidedHint}</Text>
            </Stack>
          </Collapsible>
        ) : null}
        {goal.recent.length ? (
          <Collapsible title={t.recent}>
            <Stack gap="xs">
              {goal.recent.map((e, i) => (
                <Text key={i} size="sm" muted>{time(e.at)} {e.gap ? `${e.gap}: ` : ''}{t.events[e.type] ?? e.type}{e.agent ? ` (${e.agent})` : ''}</Text>
              ))}
              {goal.results.map((r) => <Text key={r.model} size="sm" muted>{r.model}: {r.accepted} {t.done}{r.rejected ? `, ${r.rejected} ${t.failed}` : ''}</Text>)}
              {goal.tokens ? <Text size="sm" muted>{new Intl.NumberFormat(env.locale, { notation: 'compact' }).format(goal.tokens)} {t.used}</Text> : null}
            </Stack>
          </Collapsible>
        ) : null}
        <Collapsible title={t.more}>
          <Stack gap="xs">
            <Textarea label={t.more} labelHidden placeholder={t.moreHint} rows={2} value={read(drafts)[goal.id] ?? ''}
              onChange={(v) => update(drafts, (d) => ({ ...d, [goal.id]: v }))} onSubmit={() => void change(goal.id, false)} />
            <PlanButtons ready={!!read(drafts)[goal.id]?.trim()} plan={(go) => void change(goal.id, go)} />
          </Stack>
        </Collapsible>
      </Stack>
    </Card>
  )
}

function Memory() {
  const t = words(), list = read(found)
  return (
    <Collapsible title={t.memory}>
      <Stack gap="sm">
        <Input label={t.search} labelHidden type="search" placeholder={t.search} value={read(query)} onChange={(v) => set(query, v)} onSubmit={() => void search()} />
        {list && !list.length ? <Text muted size="sm">{t.nothing}</Text> : null}
        {list?.length ? (
          <List label={t.memory}>
            {list.map((m) => <ListItem key={String(m.id)} title={m.text} description={`${m.source} · ${m.gap === 'the project' ? t.project : m.gap}`} />)}
          </List>
        ) : null}
        <Row gap="xs">
          <Input label={t.tell} labelHidden placeholder={t.tell} value={read(tell)} onChange={(v) => set(tell, v)} onSubmit={() => void save()} />
          <Button variant="outline" disabled={!read(tell).trim() || !!read(busy)} onPress={() => void save()}>{t.save}</Button>
        </Row>
      </Stack>
    </Collapsible>
  )
}

function Always({ text }: { text: string }) {
  const t = words()
  return (
    <Collapsible title={t.always}>
      <Stack gap="xs">
        <Textarea label={t.always} labelHidden placeholder={t.alwaysHint} rows={4} value={read(wish) ?? text} onChange={(v) => set(wish, v)} onSubmit={() => void keep()} />
        <Row gap="xs"><Button size="sm" variant="outline" disabled={read(wish) === null || !!read(busy)} onPress={() => void keep()}>{t.save}</Button></Row>
      </Stack>
    </Collapsible>
  )
}

const minutes = (since: number) => { const n = Math.floor((Date.now() - since) / 60_000); return n > 0 ? words().since.replace('$', String(n)) : '' }
const complete = (g: GoalView) => g.summary.done === g.summary.total && !g.summary.owed

export default function Panel() {
  const t = words(), s = read(state)
  const wrong = read(error) ? <Callout tone="danger" title={say(read(error))} /> : null
  if (!s) return wrong ?? <Spinner label="Anest" labelHidden />
  if (s.problem === 'node') return <EmptyState icon="warning" title={t.node} description={t.nodeHint} />
  if (s.problem === 'elsewhere') return <EmptyState icon="cloud" title={t.elsewhere} description={t.elsewhereHint} />
  if (!s.project) return <EmptyState icon="folder" title={t.noProject} description={t.noProjectHint} />
  if (s.project.joined) return <EmptyState icon="link" title={t.joined} description={t.joinedHint} />
  const { goals, name, planning } = s.project, wait = read(planned)
  // Finished goals look like the one the owner is at, and have the same buttons.
  const past = goals.filter((g, i) => i > 0 && complete(g)), current = goals.filter((g) => !past.includes(g))
  return (
    <Stack gap="md">
      <Heading>{name}</Heading>
      {wrong}
      <Stack gap="xs">
        <Textarea label={t.newGoal} placeholder={t.goalHint} rows={3} value={read(goalText)} onChange={(v) => set(goalText, v)} onSubmit={() => void plan(false)} />
        {s.place.is === 'main' ? null : <Text size="sm" muted>{t.place[s.place.is].replace('$', s.place.branch)}</Text>}
        <Input label={t.agents} placeholder="claude:2,codex" value={chosen()} onChange={(v) => set(agents, v)} />
        {chosen().trim() ? null : (
          <Stack gap="xs">
            <Text size="sm" muted>{t.agentsHint}</Text>
            <Row gap="xs">
              {s.project.installed.filter((name) => name !== 'opencode').map((name) => (
                <Button key={name} size="sm" variant="outline" onPress={() => set(agents, `${name}:2`)}>{`${name}:2`}</Button>
              ))}
            </Row>
          </Stack>
        )}
        <Line use={s.project.use} />
        <PlanButtons ready={!!read(goalText).trim()} plan={(go) => void plan(go)} />
        {wait || (planning && planning.problem === null) ? <Text size="sm" muted>{t[wait?.words ?? 'planned']}</Text> : null}
        {planning && planning.problem === null ? <Text size="sm" muted>{t.steps[planning.step]}{minutes(planning.since)}</Text> : null}
        {!wait && planning?.problem ? <Callout tone="danger" title={t.planFailed}><Text size="sm">{say(planning.problem)}</Text></Callout> : null}
      </Stack>
      {goals.filter((g) => g.summary.done < g.summary.total).length > 1 && !goals.some((g) => g.fleets.length) ? (
        <Button variant="outline" icon="play" disabled={!chosen().trim() || !!read(busy)}
          onPress={() => void run('all', () => plugin.request('start', { goal: 'all', agents: chosen(), limits: line() }))}>{t.all}</Button>
      ) : null}
      {goals.length ? current.map((g, i) => <Goal key={g.id} goal={g} open={i === 0} />) : wait || planning ? null : <EmptyState icon="flag" title={t.noGoals} description={t.noGoalsHint} />}
      {past.length ? <Collapsible title={`${t.past} (${past.length})`}><Stack gap="md">{past.map((g) => <Goal key={g.id} goal={g} open={false} />)}</Stack></Collapsible> : null}
      <Memory />
      <Always text={s.project.always} />
    </Stack>
  )
}
