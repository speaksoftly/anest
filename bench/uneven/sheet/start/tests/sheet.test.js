import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../src/sheet.js'

const eq = assert.deepEqual
const E = error => ({ error })
test('calculates and says what changed', () => {
  const s = new m.Sheet()
  s.setAll([['A1', '2'], ['A2', '=a1*3'], ['A3', '=SUM(A1:A2)&"!"'], ['B1', 'x']])
  eq(['A1', 'A2', 'A3', 'B1', 'C1'].map(r => s.get(r)), [2, 6, '8!', 'x', null])
  eq(s.set('$A$1', '3').sort(), ['A1', 'A2', 'A3']); eq(s.set('A1', '3'), []); eq(s.input('a2'), '=a1*3')
})
test('errors and circles', () => {
  const s = new m.Sheet()
  s.setAll([['A1', '=B1'], ['B1', '=A1'], ['C1', '=A1+1'], ['D1', '=1/0'], ['E1', '=IFERROR(D1,"no")'], ['F1', '=1+']])
  eq(['A1', 'C1', 'D1', 'E1', 'F1'].map(r => s.get(r)), [E('#CYCLE!'), E('#CYCLE!'), E('#DIV/0!'), 'no', E('#ERROR!')])
  s.set('B1', '4'); eq([s.get('A1'), s.get('C1')], [4, 5])
})
