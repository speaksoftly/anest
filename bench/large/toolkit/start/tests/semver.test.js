import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../src/semver.js'

const eq = assert.deepEqual
const yes = (v, r) => assert.equal(m.satisfies(v, r), true, v + ' should satisfy ' + r), no = (v, r) => assert.equal(m.satisfies(v, r), false, v + ' should not satisfy ' + r)
test('order', () => { eq(m.parse('1.2.3-rc.1+x'), { major: 1, minor: 2, patch: 3, pre: ['rc', 1] }); eq(m.compare('1.10.0', '1.9.9'), 1); eq(m.compare('1.0.0-rc.1', '1.0.0'), -1) })
test('ranges', () => { yes('1.4.0', '^1.2.3'); no('2.0.0', '^1.2.3'); yes('1.2.9', '~1.2.3'); no('1.3.0', '1.2.x'); yes('3.0.0', '<2 || >=3') })
