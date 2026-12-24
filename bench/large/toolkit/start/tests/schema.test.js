import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../src/schema.js'

const eq = assert.deepEqual
const errs = (s, v, list) => assert.deepEqual(m.validate(s, v).map(e => e.path + ' ' + e.message).sort(), [...list].sort())
test('objects', () => {
  const s = { type: 'object', required: ['name'], additionalProperties: false, properties: { name: { type: 'string' }, age: { type: 'integer', minimum: 0 } } }
  eq(m.validate(s, { name: 'Bo', age: 3 }), [])
  errs(s, { age: -1, x: 1 }, ['age must be at least 0', 'name is required', 'x is not allowed'])
})
test('lists', () => errs({ items: { type: ['string', 'null'] }, uniqueItems: true }, ['a', 'a', 2], [' must not repeat items', '[2] must be string or null']))
