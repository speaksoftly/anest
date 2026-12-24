import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evaluate } from '../src/evaluate.js'
test('evaluates operators, names and functions', () => {
  assert.equal(evaluate({ op: '-', left: { num: 5 }, right: { name: 'x' } }, { x: 2 }), 3)
  assert.equal(evaluate({ call: 'max', args: [{ num: 1 }, { num: 4 }] }), 4)
  assert.throws(() => evaluate({ op: '/', left: { num: 1 }, right: { num: 0 } }), { message: 'Division by zero' })
})
