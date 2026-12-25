import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tokens } from '../src/tokens.js'
test('splits numbers, names and operators', () => {
  assert.deepEqual(tokens('1.5e3 + max(.5,x)').map(t => t.value), [1500, '+', 'max', '(', 0.5, ',', 'x', ')'])
  assert.throws(() => tokens('1 $ 2'), { message: 'Unexpected "$" at 2' })
})
