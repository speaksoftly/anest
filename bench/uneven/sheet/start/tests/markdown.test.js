import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../src/markdown.js'

const eq = assert.deepEqual
test('table', () => eq(m.toMarkdown([['n', 'v'], ['a|b', '1'], ['c']]), '| n | v |\n| --- | ---: |\n| a\\|b | 1 |\n| c |  |'))
