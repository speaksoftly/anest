import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../src/history.js'

const eq = assert.deepEqual
test('undo and redo', () => { let n = 0; const h = new m.History(), add = k => ({ redo() { n += k }, undo() { n -= k } }); h.run(add(1)); h.run(add(10)); eq([n, h.undo(), n, h.redo(), n, h.canRedo], [11, true, 1, true, 11, false]) })
