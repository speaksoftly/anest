import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classify } from '../src/classify.js'
test('sorts feedback into problem, praise or other', () => {
  assert.equal(classify('Export button does nothing on Safari'), 'problem')
  assert.equal(classify('Export FAILS every time'), 'problem')
  assert.equal(classify('I love the new dark theme!'), 'praise')
  assert.equal(classify('Great, now it crashes'), 'problem')
  assert.equal(classify('Is there an iPad version?'), 'other')
})
