import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../src/functions.js'

const eq = assert.deepEqual
const E = error => ({ error })
test('numbers', () => { eq(m.call('SUM', [[1, '2', true, null], '3', true]), 5); eq(m.call('AVERAGE', [[null, 'x']]), E('#DIV/0!')); eq(m.call('ROUND', [1.005, 2]), 1.01); eq(m.call('MOD', [-7, 3]), 2) })
test('text and conditions', () => { eq(m.call('MID', ['hello', 2, 3]), 'ell'); eq(m.call('SUMIF', [[1, 5, 9], '>4', [10, 20, 30]]), 50); eq(m.call('COUNTIF', [['a', 'A', 'b', null], 'a']), 2); eq(m.call('NOPE', []), E('#NAME?')) })
test('converting', () => { eq([true, null, ' -1.5e1 ', 'x'].map(m.toNumber), [1, 0, -15, E('#VALUE!')]); eq([1.5, false, null].map(m.toText), ['1.5', 'FALSE', '']) })
