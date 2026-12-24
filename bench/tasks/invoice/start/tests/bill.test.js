import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bill } from '../src/bill.js'
test('adds up a month', () => {
  const e = (date, client, minutes, rate) => ({ date, client, minutes, rate })
  assert.deepEqual(bill([e('2026-12-01', 'B', 60, 1000), e('2026-12-02', 'A', 30, 1001), e('2026-11-30', 'A', 60, 9999)], '2026-12', 10),
    [{ client: 'A', minutes: 30, net: 501, tax: 50, total: 551 }, { client: 'B', minutes: 60, net: 1000, tax: 100, total: 1100 }])
})
