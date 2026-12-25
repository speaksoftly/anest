import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parse } from '../src/parse.js'
const n = v => ({ type: 'number', value: v }), o = v => ({ type: 'op', value: v })
test('respects precedence', () => {
  assert.deepEqual(parse([n(1), o('+'), n(2), o('*'), n(3)]), { op: '+', left: { num: 1 }, right: { op: '*', left: { num: 2 }, right: { num: 3 } } })
  assert.deepEqual(parse([o('-'), n(2), o('^'), n(2)]), { neg: { op: '^', left: { num: 2 }, right: { num: 2 } } })
  assert.throws(() => parse([n(1), o('+')]), { message: 'Unexpected end' })
})
