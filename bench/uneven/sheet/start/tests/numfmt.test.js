import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../src/numfmt.js'

const eq = assert.deepEqual
test('patterns', () => { eq(m.format(1234.5, '#,##0.00'), '1,234.50'); eq(m.format(-0.285, '0%'), '-29%'); eq(m.format(-5, '0.0;(0.0)'), '(5.0)'); eq(m.format(0.1 + 0.2), '0.3') })
test('other values', () => eq([null, true, 'x', { error: '#REF!' }].map(v => m.format(v, '0.00')), ['', 'TRUE', 'x', '#REF!']))
