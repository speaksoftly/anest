import { defineCheck } from 'orca/testing'
import type { GoalView } from '../src/panel'
import type { State } from './protocol'

const goal = (o: Partial<GoalView>): GoalView => ({ id: 'goal_1', title: 'Website is live', tokens: 0, branch: 'anest/goal_1/result', problem: '', fleets: [], questions: [], paused: [],
  results: [{ model: 'claude', accepted: 3, rejected: 1 }],
  recent: [{ at: 0, type: 'attempt.accepted', gap: 'Home page', agent: 'f-1' }],
  summary: { total: 4, done: 1, human: 0, ready: 1, working: 1, waiting: 1, owed: 0 },
  gaps: [{ key: 'a', title: 'Pricing page', state: 'working', failures: 1 }, { key: 'b', title: 'Contact form', state: 'waiting', failures: 0 }], ...o })
const state = (goals: GoalView[], o: Partial<State> = {}) => {
  const s: State = { problem: 'none', detail: '', agents: 'claude:2', project: { root: '/p', name: 'site', joined: false, planning: null, goals }, ...o }
  return { requests: { state: s } }
}

export default defineCheck({
  'no goals': state([]),
  ready: state([goal({})]),
  'running, with a question': state([goal({ fleets: [{ name: 'f', agents: 'claude:2,codex', stopping: false }], paused: [{ model: 'claude', until: 1 }],
    questions: [{ id: 'q', gap: 'Pricing page', text: 'Monthly or yearly prices?' }] })]),
  complete: state([goal({ gaps: [], summary: { total: 4, done: 4, human: 0, ready: 0, working: 0, waiting: 0, owed: 0 } })]),
  'last checks': state([goal({ gaps: [], summary: { total: 4, done: 4, human: 0, ready: 0, working: 0, waiting: 0, owed: 1 } })]),
  'planning failed': state([], { project: { root: '/p', name: 'site', joined: false, goals: [], planning: { id: 'p', words: 'A page', problem: 'A check must fail now' } } }),
  'no Node.js': state([], { problem: 'node', project: null }),
  'no project': state([], { problem: 'no-project', project: null }),
  'joined folder': state([], { project: { root: '/p', name: 'site', joined: true, planning: null, goals: [] } }),
})
