import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../src/query.js'

const eq = assert.deepEqual, throws = (f, message) => assert.throws(f, e => { assert.equal(e.message, message); return true })
const R = [{ n: 'Ann', a: 30, c: { t: 'Rome' } }, { n: 'bob', a: 25 }, { n: 'Cy', a: null, c: { t: 'Oslo' } }]
test('select', () => { eq(m.query(R, "select n, c.t as town where a >= 25 order by a"), [{ n: 'bob', town: null }, { n: 'Ann', town: 'Rome' }]); eq(m.query(R, 'SELECT * LIMIT 1'), [R[0]]) })
test('conditions', () => { eq(m.query(R, "select n where not a is null and n like 'B%' or c.t in ('Oslo')"), [{ n: 'bob' }, { n: 'Cy' }]); throws(() => m.query(R, 'select n where'), 'Unexpected end') })
