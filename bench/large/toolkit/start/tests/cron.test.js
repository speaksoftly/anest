import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../src/cron.js'

const eq = assert.deepEqual, throws = (f, message) => assert.throws(f, e => { assert.equal(e.message, message); return true })
const at = (e, from, to) => assert.equal(m.next(e, new Date(from))?.toISOString(), to, e)
test('simple times', () => { at('30 9 * * *', '2026-03-01T09:30:20Z', '2026-03-02T09:30:00.000Z'); at('*/15 * * * *', '2026-03-01T10:01:00Z', '2026-03-01T10:15:00.000Z'); at('0 8 * * mon-fri', '2026-03-06T08:00:00Z', '2026-03-09T08:00:00.000Z') })
test('errors', () => { throws(() => m.next('60 * * * *', new Date(0)), 'Bad cron field "60"'); throws(() => m.next('* * * *', new Date(0)), 'A cron expression has 5 fields') })
