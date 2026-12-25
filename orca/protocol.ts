// What the panel asks its worker, and what the worker tells the panel.
import type { Limits, MemoryView, Opened, ProjectView } from '../src/panel.ts'

export interface State {
  /** Why there is nothing to show, when there isn't. */
  problem: 'none' | 'node' | 'no-project' | 'elsewhere'
  detail: string
  project: ProjectView | null
  agents: string
  limits: Limits
  /** Where a new goal starts when the owner isn't in the project's main folder: there all the same while they look at a result. */
  place: { is: 'main' | 'result' | 'other'; branch: string }
}

declare module 'orca' {
  interface PluginRequests {
    state: { input: { locale: string }; output: State }
    start: { input: { goal: string; agents: string; limits?: Limits }; output: null }
    stop: { input: { fleet: string }; output: null }
    answer: { input: { id: string; text: string }; output: null }
    look: { input: { goal: string }; output: Opened }
    plan: { input: { text: string; agents: string; goal?: string; go?: boolean; limits?: Limits }; output: null }
    archive: { input: { goal: string }; output: null }
    recall: { input: { words: string }; output: MemoryView[] }
    remember: { input: { text: string }; output: null }
    always: { input: { text: string }; output: null }
  }
  interface PluginPanelEvents { state: State }
}
