import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../src/order.js'

const eq = assert.deepEqual
test('order and circles', () => {
  const r = m.order(new Map([['c', ['b', 'x']], ['a', []], ['b', ['a', 'a']], ['p', ['q']], ['q', ['p']], ['r', ['q', 'a']]]))
  eq(r, { order: ['a', 'b', 'c'], stuck: ['p', 'q', 'r'] })
})
