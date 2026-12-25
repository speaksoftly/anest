export class History {
  #done = []; #undone = []; #limit
  constructor(limit = 100) { this.#limit = limit }
  run(change) { change.redo(); this.#done.push(change); if (this.#done.length > this.#limit) this.#done.shift(); this.#undone = [] }
  get canUndo() { return this.#done.length > 0 }
  get canRedo() { return this.#undone.length > 0 }
  undo() { const c = this.#done.pop(); if (!c) return false; c.undo(); this.#undone.push(c); return true }
  redo() { const c = this.#undone.pop(); if (!c) return false; c.redo(); this.#done.push(c); return true }
}
