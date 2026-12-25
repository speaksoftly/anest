import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../src/csv.js'

const eq = assert.deepEqual
test('read and write', () => { eq(m.read('a;"b;""c"""\r\n1,5;2\n'), [['a', 'b;"c"'], ['1,5', '2']]); eq(m.write([['a,b', 'c'], ['', 'q"']]), '"a,b",c\n,"q"""\n') })
