import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../src/duration.js'

const eq = assert.deepEqual, throws = (f, message) => assert.throws(f, e => { assert.equal(e.message, message); return true })
test('read', () => { eq(m.parseDuration('1h 30m'), 5400000); eq(m.parseDuration('1.5s'), 1500); throws(() => m.parseDuration('5'), 'Bad duration "5"') })
test('write', () => { eq(m.formatDuration(3661000), '1h 1m'); eq(m.formatDuration(3599600), '1h'); eq(m.relative(0, 300000), 'in 5 minutes'); eq(m.relative(new Date(86400000 * 3), new Date(0)), '3 days ago') })
