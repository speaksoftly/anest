import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../src/refs.js'

const eq = assert.deepEqual, throws = (f, message) => assert.throws(f, e => { assert.equal(e.message, message); return true })
test('there and back', () => { eq(m.parseRef('$b$3'), { col: 1, row: 2 }); eq(m.formatRef({ col: 27, row: 0 }), 'AB1'); eq(m.expandRange('A1:B2'), ['A1', 'B1', 'A2', 'B2']); throws(() => m.parseRef('1A'), 'Bad reference "1A"') })
