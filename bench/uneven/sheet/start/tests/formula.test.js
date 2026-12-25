import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../src/formula.js'

const eq = assert.deepEqual
const num = value => ({ type: 'number', value })
test('precedence', () => { eq(m.parse('1+2*3'), { type: 'binary', op: '+', left: num(1), right: { type: 'binary', op: '*', left: num(2), right: num(3) } }); eq(m.parse('-2^2'), { type: 'binary', op: '^', left: { type: 'unary', op: '-', arg: num(2) }, right: num(2) }) })
test('calls and references', () => { const n = m.parse('sum($a$1:B2, "x""y") & true'); eq(n.left, { type: 'call', name: 'SUM', args: [{ type: 'range', from: 'A1', to: 'B2' }, { type: 'text', value: 'x"y' }] }); eq(m.references(m.parse('B1+A1+B1+SUM(C1:C2)')), ['B1', 'A1', 'C1:C2']) })
test('errors', () => { for (const t of ['', '1+', 'foo', '(1', '1 2']) assert.throws(() => m.parse(t), Error, t) })
