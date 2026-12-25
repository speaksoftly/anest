import { test } from 'node:test'
import assert from 'node:assert/strict'
import { csv } from '../src/csv.js'
test('reads quoted fields', () => {
  assert.deepEqual(csv('a,b\r\n"x, ""y""",2\r\n'), [{ a: 'x, "y"', b: '2' }])
  assert.throws(() => csv('a,b\n1\n'), { message: 'Line 2: expected 2 fields, found 1' })
})
