import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../src/glob.js'

const yes = (p, s) => assert.equal(m.matches(p, s), true, p + ' should match ' + s), no = (p, s) => assert.equal(m.matches(p, s), false, p + ' should not match ' + s)
test('stars', () => { yes('src/*.js', 'src/a.js'); no('src/*.js', 'src/x/a.js'); yes('a/**/b', 'a/b'); yes('a/**/b', 'a/x/y/b'); no('a/**', 'a') })
test('sets, braces and dots', () => { yes('[!a-c]?.{js,ts}', 'dx.ts'); no('[!a-c]?.{js,ts}', 'bx.ts'); no('*', '.env'); yes('.*', '.env') })
