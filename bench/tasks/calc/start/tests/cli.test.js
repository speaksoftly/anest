import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
const run = (...a) => spawnSync('node', ['src/calc.js', ...a], { encoding: 'utf8' })
test('prints results and errors', () => {
  assert.equal(run('2 * (3 + x)', 'x=4').stdout, '14\n')
  const r = run('1 / 0'); assert.equal(r.status, 1); assert.equal(r.stderr, 'Error: Division by zero\n')
})
