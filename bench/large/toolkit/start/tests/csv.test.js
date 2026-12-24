import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../src/csv.js'

const eq = assert.deepEqual
test('rows and quotes', () => {
  eq(m.parseCsv('a,b\r\n1,"x, ""y"""\n'), [['a', 'b'], ['1', 'x, "y"']])
  eq(m.parseCsv('n;v\n1', { separator: ';', header: true }), [{ n: '1', v: '' }])
})
test('writes', () => eq(m.toCsv([['a', null, 'x,y'], [1, ' b', 'q"']]), 'a,,"x,y"\n1," b","q"""'))
