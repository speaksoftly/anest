import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
const run = (...a) => { const r = spawnSync('node', ['src/calc.js', ...a], { encoding: 'utf8' }); return r.status ? r.status + ' ' + r.stderr.trim() : r.stdout.trim() }
for (const [name, args, want] of [
  ['power is right associative', ['2^3^2'], '512'], ['minus and power', ['-2^2'], '-4'], ['negative exponent', ['2^-1'], '0.5'], ['left associative', ['10-3-2'], '5'],
  ['rounds the output', ['0.1+0.2'], '0.3'], ['no negative zero', ['0*-1'], '0'], ['round with digits', ['round(pi, 3)'], '3.142'], ['vars win', ['pi+1', 'pi=1'], '2'],
  ['nested calls', ['max(min(4,9), sqrt(abs(-49)))'], '7'], ['unknown name', ['a+1'], '1 Error: Unknown name "a"'], ['unknown function', ['f(1)'], '1 Error: Unknown function "f"'],
  ['leftovers', ['1 2'], '1 Error: Unexpected "2"'], ['unclosed', ['(1'], '1 Error: Unexpected end'], ['bad character', ['1 # 2'], '1 Error: Unexpected "#" at 2'], ['usage', [], '2 Usage: calc <expression> [name=value ...]'], ['exponent', ['1.5e3/.5'], '3000'],
]) test(name, () => assert.equal(run(...args), want))
