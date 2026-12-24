import { defineCheck } from 'orca/testing'
import type { GoalView } from '../src/panel'
import type { State } from './protocol'

const goal = (o: Partial<GoalView>): GoalView => ({ id: 'goal_1', title: 'A website for my bakery', tokens: 184_000, branch: 'anest/goal_1/result', problem: '', fleets: [], questions: [], paused: [],
  results: [{ model: 'claude', accepted: 3, rejected: 1 }, { model: 'codex', accepted: 2, rejected: 0 }],
  decided: [{ id: 2, text: 'payment: on pickup, no card payments online', source: 'f-1 (claude)', gap: 'Cake orders' }, { id: 1, text: 'photos: WebP, at most 1600 px wide', source: 'f-3 (codex)', gap: 'Photo gallery' }],
  recent: [{ at: 0, type: 'attempt.accepted', gap: 'Home page', agent: 'f-1' }],
  summary: { total: 9, done: 5, human: 1, ready: 0, working: 2, waiting: 1, owed: 0 },
  gaps: [{ key: 'o', title: 'Cake orders', state: 'human', failures: 0 }, { key: 'a', title: 'Opening hours', state: 'working', failures: 0 }, { key: 'c', title: 'Photo gallery', state: 'working', failures: 1 }, { key: 'b', title: 'Order emails', state: 'waiting', failures: 0 }], ...o })
const state = (goals: GoalView[], o: Partial<State> = {}) => {
  const s: State = { problem: 'none', detail: '', agents: 'claude:2', project: { root: '/p', name: 'bakery', joined: false, installed: ['claude', 'codex'], always: '', planning: null, goals }, ...o }
  return { requests: { state: s } }
}

export default defineCheck({
  'no goals': state([]),
  'first use': state([], { agents: '' }),
  ready: state([goal({})]),
  'running, with a question': state([goal({ fleets: [{ name: 'f', agents: 'claude:2,codex', stopping: false }], 
    questions: [{ id: 'q', gap: 'Cake orders', text: 'How many days ahead must a cake be ordered?' }] })]),
  'at a usage limit': state([goal({ fleets: [{ name: 'f', agents: 'claude:2,codex', stopping: false }], paused: [{ model: 'claude', until: 1 }] })]),
  'several goals': state([goal({}), goal({ id: 'goal_2', title: 'A newsletter' })]),
  complete: state([goal({ gaps: [], summary: { total: 4, done: 4, human: 0, ready: 0, working: 0, waiting: 0, owed: 0 } })]),
  'last checks': state([goal({ gaps: [], summary: { total: 4, done: 4, human: 0, ready: 0, working: 0, waiting: 0, owed: 1 } })]),
  'planning failed': state([], { project: { root: '/p', name: 'bakery', joined: false, installed: ['claude', 'codex'], always: '', goals: [], planning: { id: 'p', words: 'A page', problem: 'A check must fail now' } } }),
  'no Node.js': state([], { problem: 'node', project: null }),
  'no project': state([], { problem: 'no-project', project: null }),
  'joined folder': state([], { project: { root: '/p', name: 'bakery', joined: true, installed: [], always: '', planning: null, goals: [] } }),
})
