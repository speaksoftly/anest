// Never in an agent's folder. Only behaviour that task.json describes.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const eq = assert.deepEqual, throws = (f, message) => assert.throws(f, e => { assert.equal(e.message, message); return true })
// A module that is missing or broken fails its own tests and leaves the others alone.
const load = async name => { try { return await import(`./src/${name}.js`) } catch (e) { return new Proxy({}, { get(_, k) { if (k !== 'then') throw e } }) } }

{
const m = await load('history')
test('history: a new change forgets what was undone', () => { let n = 0; const h = new m.History(), add = k => ({ redo() { n += k }, undo() { n -= k } }); eq([h.undo(), h.redo(), h.canUndo], [false, false, false]); h.run(add(1)); h.undo(); eq(h.canRedo, true); h.run(add(5)); eq([h.canRedo, h.redo(), n], [false, false, 5]) })
test('history: limit', () => { let n = 0; const h = new m.History(2), add = k => ({ redo() { n += k }, undo() { n -= k } }); h.run(add(1)); h.run(add(10)); h.run(add(100)); eq([h.undo(), h.undo(), h.undo(), n], [true, true, false, 1]); eq([h.redo(), h.redo(), h.redo(), n], [true, true, false, 111]) })
}

{
const m = await load('markdown')
test('markdown: cells', () => eq(m.toMarkdown([['a\\b'], ['x\r\ny\nz']]), '| a\\\\b |\n| --- |\n| x<br>y<br>z |'))
test('markdown: alignment', () => eq(m.toMarkdown([['1', '2', '3', '4'], ['-1.5', 'x', '', '5.'], ['', '2', '', '']]).split('\n')[1], '| ---: | --- | --- | --- |'))
test('markdown: nothing', () => { eq(m.toMarkdown([]), ''); eq(m.toMarkdown([[], []]), ''); eq(m.toMarkdown([['a'], ['b', 'c']]), '| a |  |\n| --- | --- |\n| b | c |') })
}

{
const m = await load('refs')
test('refs: columns', () => { for (const [n, c] of [['A', 0], ['Z', 25], ['AA', 26], ['AZ', 51], ['BA', 52], ['ZZ', 701], ['AAA', 702]]) { eq(m.parseRef(n + '10'), { col: c, row: 9 }); eq(m.formatRef({ col: c, row: 9 }), n + '10') } })
test('refs: ranges', () => { eq(m.expandRange('B2:A1'), ['A1', 'B1', 'A2', 'B2']); eq(m.expandRange('b1:A$2'), ['A1', 'B1', 'A2', 'B2']); eq(m.expandRange('C3:C3'), ['C3']) })
test('refs: bad ones', () => { for (const t of ['', 'A', 'A0', 'A01', 'AAAA1', 'A1:B2', ' A1', 'A-1', '$$A1']) throws(() => m.parseRef(t), 'Bad reference "' + t + '"'); for (const t of ['A1', 'A1:B2:C3', 'A1:']) assert.throws(() => m.expandRange(t), /^Error: Bad reference/) })
}

{
const m = await load('order')
test('order: every name after its needs', () => { const g = new Map([['e', ['c', 'd']], ['d', ['b']], ['c', ['a', 'b']], ['b', ['a']], ['a', ['zz']], ['f', []]]), { order: o, stuck } = m.order(g); eq(stuck, []); eq([...o].sort(), ['a', 'b', 'c', 'd', 'e', 'f']); for (const [n, needs] of g) for (const k of needs) if (g.has(k)) assert.ok(o.indexOf(k) < o.indexOf(n), k + ' before ' + n) })
test('order: itself', () => eq(m.order(new Map([['b', ['a']], ['a', ['a']], ['c', []]])), { order: ['c'], stuck: ['b', 'a'] }))
test('order: large', () => { const n = 200000, chain = new Map(Array.from({ length: n }, (_, i) => ['k' + i, i + 1 < n ? ['k' + (i + 1)] : []])), t = Date.now(); let r = m.order(chain); eq(r.order.length, n); eq(r.order[0], 'k' + (n - 1)); r = m.order(new Map([...Array.from({ length: n }, (_, i) => ['f' + i, ['hub']]), ['hub', []]])); eq(r.order[0], 'hub'); eq(r.order.length, n + 1); assert.ok(Date.now() - t < 5000) })
}

{
const m = await load('csv')
test('csv: separators', () => { eq(m.read('a\tb,c\td\n1,2\t3'), [['a', 'b,c', 'd'], ['1,2', '3']]); eq(m.read('a,b;c'), [['a', 'b;c']]); eq(m.read('"x;y;z",b\n'), [['x;y;z', 'b']]); eq(m.read('a\nb;c'), [['a'], ['b;c']]) })
test('csv: lines', () => { eq(m.read(''), []); eq(m.read('a\n\nb'), [['a'], [''], ['b']]); eq(m.read('a,\n'), [['a', '']]); eq(m.read('\uFEFFa,b'), [['a', 'b']]); eq(m.read('""'), [['']]) })
test('csv: quotes', () => { eq(m.read('a,5" x\n"l1\r\nl2",""\n'), [['a', '5" x'], ['l1\r\nl2', '']]) })
test('csv: there and back', () => { const r = [['a;b', ' x ', 'é"'], ['1\n2', '\r', '']]; eq(m.read(m.write(r)), r); eq(m.write([['a;b', ' x ']]), 'a;b, x \n'); eq(m.write([]), '') })
}

{
const m = await load('numfmt')
const all = (p, pairs) => { for (const [v, t] of pairs) assert.equal(m.format(v, p), t, v + ' with ' + p) }
test('numfmt: rounding', () => { all('0.00', [[1.005, '1.01'], [-1.005, '-1.01'], [2.675, '2.68'], [0.005, '0.01'], [0.0049, '0.00'], [-0.001, '0.00'], [999.995, '1000.00'], [-0, '0.00']]); all('0', [[0.5, '1'], [2.5, '3'], [-2.5, '-3'], [9.5, '10'], [0.4, '0']]) })
test('numfmt: digits', () => { all('0.0#', [[1, '1.0'], [1.25, '1.25'], [1.206, '1.21'], [1.201, '1.2']]); all('00', [[5, '05'], [123, '123']]); all('#.##', [[0.5, '.5'], [12, '12'], [0, '']]); all('000.0', [[-2, '-002.0']]) })
test('numfmt: thousands', () => { all('#,##0', [[999, '999'], [1000, '1,000'], [1234567.5, '1,234,568'], [-1234, '-1,234'], [0, '0'], [999999.5, '1,000,000']]) })
test('numfmt: percent', () => { all('0%', [[0.285, '29%'], [1, '100%'], [0.004, '0%']]); all('0.0%', [[1.005, '100.5%'], [0.0005, '0.1%']]); all('0 "%"', [[5, '5 %']]) })
test('numfmt: text around', () => { all('$#,##0.00', [[5, '$5.00'], [-5, '-$5.00']]); all('0 "0;0 kg"', [[3, '3 0;0 kg']]); all('0.0 €', [[2, '2.0 €']]) })
test('numfmt: sections', () => { all('0.0;-0.0;"none"', [[0, 'none'], [1, '1.0'], [-1, '-1.0'], [0.01, '0.0']]); all('0;"neg "0', [[0, '0'], [-3, 'neg 3'], [-0.2, 'neg 0']]) })
test('numfmt: very large and small', () => { all('0', [[1e21, '1000000000000000000000'], [1.5e22, '15000000000000000000000']]); all('0.00000000', [[1.5e-7, '0.00000015']]); all('#,##0', [[1e21, '1,000,000,000,000,000,000,000']]) })
test('numfmt: General', () => all('General', [[1 / 3, '0.333333333333'], [100, '100'], [-1.5, '-1.5'], [1e21, '1e+21']]))
}

{
const m = await load('formula')
/** A short way to write a tree. */
const s = n => ({ number: () => String(n.value), text: () => JSON.stringify(n.value), bool: () => String(n.value), ref: () => n.ref, range: () => n.from + ':' + n.to, call: () => n.name + '(' + n.args.map(s).join(',') + ')', unary: () => '(' + n.op + s(n.arg) + ')', percent: () => '(' + s(n.arg) + '%)', binary: () => '(' + s(n.left) + n.op + s(n.right) + ')' })[n.type]()
const is = (t, x) => assert.equal(s(m.parse(t)), x, t)
test('formula: grouping', () => { is('1-2-3', '((1-2)-3)'); is('2^3^2', '((2^3)^2)'); is('8/4*2', '((8/4)*2)'); is('(1+2)*3', '((1+2)*3)'); is('1&2+3', '(1&(2+3))'); is('1+1=2&""', '((1+1)=(2&""))'); is('1<2<>true', '((1<2)<>true)') })
test('formula: signs and percent', () => { is('2^-1', '(2^(-1))'); is('--1', '(-(-1))'); is('-5%', '(-(5%))'); is('5%%', '((5%)%)'); is('1-+2', '(1-(+2))'); is('-A1*2', '((-A1)*2)'); is('2^3%', '(2^(3%))') })
test('formula: numbers and text', () => { is('.5+1.5+2e3+1E-2', '(((0.5+1.5)+2000)+0.01)'); is('"a ""b"" (1"', '"a \\"b\\" (1"'); is('""', '""'); is(' 1 + 2 ', '(1+2)') })
test('formula: names', () => { is('log10(5)', 'LOG10(5)'); is('A1(2)', 'A1(2)'); is('now()', 'NOW()'); is('t.dist_2(1,b2)', 'T.DIST_2(1,B2)'); is('False', 'false'); is('true()', 'TRUE()'); is('abc12', 'ABC12') })
test('formula: ranges', () => { is('sum(b$2:$a1)', 'SUM(B2:A1)'); is('A1 : B2', 'A1:B2') })
test('formula: whole nodes', () => { eq(m.parse('50%'), { type: 'percent', arg: { type: 'number', value: 50 } }); eq(m.parse('TRUE'), { type: 'bool', value: true }); eq(m.parse('zz9'), { type: 'ref', ref: 'ZZ9' }) })
test('formula: errors', () => { for (const t of [' ', '*1', '1+*2', 'f(1,)', 'f(,1)', 'f(1', ')', '"a', 'A0', 'ABCD1', 'A1:', 'A1:2', '1,2', '#', 'a b', '1..2', 'A1B']) assert.throws(() => m.parse(t), Error, t) })
test('formula: references', () => { eq(m.references(m.parse('IF(-A1>B2%, $A1, f(C1:D2, C1:D2, c1))')), ['A1', 'B2', 'C1:D2', 'C1']); eq(m.references(m.parse('1')), []) })
}

{
const m = await load('functions')
const E = error => ({ error }), is = (n, args, x) => assert.deepEqual(m.call(n, args), x, n + ' ' + JSON.stringify(args))
test('functions: sums', () => { is('SUM', ['x'], E('#VALUE!')); is('SUM', [['x', '5']], 0); is('MIN', [[3, 1, '0']], 1); is('MAX', [[-3, -1], null], 0); is('MAX', [[]], 0); is('MIN', [[], []], 0); is('AVERAGE', [[1, 2], '6'], 3); is('MAX', [[-3, -1]], -1) })
test('functions: counting', () => { is('COUNT', [[1, '1', true, null], 5, '5', true], 2); is('COUNTA', [[1, '', null, false], null, 'x'], 4) })
test('functions: errors pass', () => { is('SUM', [1, [2, E('#REF!'), E('#NUM!')]], E('#REF!')); is('COUNTA', [[E('#NUM!')]], E('#NUM!')); is('ROUND', ['x', E('#REF!')], E('#REF!')); is('NOPE', [E('#REF!')], E('#NAME?')); is('toString', [1], E('#NAME?')); is('LEN', [1, 2, E('#NUM!')], E('#NUM!')) })
test('functions: number of arguments', () => { for (const [n, a] of [['SUM', []], ['ABS', []], ['ABS', [1, 2]], ['MOD', [1]], ['NOT', []], ['COUNTIF', [[1]]], ['SUMIF', [[1], 1, [1], 2]], ['MID', ['a', 1]], ['AND', []], ['LEFT', ['a', 1, 1]]]) is(n, a, E('#VALUE!')) })
test('functions: ranges for one value', () => { is('ABS', [[1]], E('#VALUE!')); is('LEN', [['a']], E('#VALUE!')); is('NOT', [[true]], E('#VALUE!')) })
test('functions: rounding', () => { is('ROUND', [2.5], 3); is('ROUND', [-2.5], -3); is('ROUND', [1234.5, -2], 1200); is('ROUND', [1250, -2], 1300); is('ROUND', ['1.45', 1], 1.5); is('ROUND', [1e-7, 2], 0); is('ROUND', [2.675, 2], 2.68); is('MOD', [7, -3], -2); is('MOD', [5.5, 2], 1.5); is('MOD', [1, 0], E('#DIV/0!')); is('ABS', [null], 0) })
test('functions: text', () => { is('LEN', [12.5], 4); is('LEN', [null], 0); is('UPPER', [true], 'TRUE'); is('LOWER', ['ÀB'], 'àb'); is('TRIM', ['  a   b '], 'a b'); is('LEFT', ['abc'], 'a'); is('LEFT', ['abc', 9], 'abc'); is('LEFT', ['abc', 0], ''); is('RIGHT', ['abc', 2], 'bc'); is('RIGHT', ['abc', 0], ''); is('RIGHT', ['abc', 9], 'abc'); is('RIGHT', ['abc', -1], E('#VALUE!')); is('MID', ['abc', 0, 1], E('#VALUE!')); is('MID', ['abc', 9, 1], ''); is('CONCAT', ['a', [1, null, true], 'b'], 'a1TRUEb') })
test('functions: logic', () => { is('AND', [[1, 'x', null, true], true], true); is('AND', [1, 0], false); is('OR', [[0, false], null], false); is('OR', [['x']], E('#VALUE!')); is('AND', ['true'], E('#VALUE!')); is('OR', [null], E('#VALUE!')); is('NOT', [0], true); is('NOT', [null], true); is('NOT', ['x'], E('#VALUE!')) })
test('functions: criteria', () => { const r = [1, 5, '5', 'pear', 'Apple', null, true]; is('COUNTIF', [r, 5], 1); is('COUNTIF', [r, '5'], 1); is('COUNTIF', [r, '=5'], 1); is('COUNTIF', [r, '<>5'], 6); is('COUNTIF', [r, '<=5'], 2); is('COUNTIF', [r, '=APPLE'], 1); is('COUNTIF', [r, '<>pear'], 6); is('COUNTIF', [r, '>b'], 1); is('SUMIF', [r, '>0'], 6); is('SUMIF', [['a', 'b', 'a'], 'a', [1, 2, 'x']], 1); is('SUMIF', [['a'], 'z', [1]], 0) })
}

{
const m = await load('sheet')
const E = error => ({ error }), calc = (f, cells = {}) => { const s = new m.Sheet(); s.setAll([...Object.entries(cells), ['Z9', f]]); return s.get('Z9') }
const is = (f, x, cells) => assert.deepEqual(calc(f, cells), x, f)
test('sheet: inputs', () => { for (const [i, v] of [['12', 12], [' 1.5 ', 1.5], ['-2e3', -2000], ['true', true], ["'12", '12'], ["'", ''], ["'=1", '=1'], ['=', '='], ['  ', '  '], ['1,5', '1,5'], ['12a', '12a']]) is(i, v); const s = new m.Sheet(); s.set('A1', ' 1.5 '); eq(s.input('A1'), ' 1.5 '); s.set('A1', ''); eq([s.get('A1'), s.input('A1'), s.refs()], [null, '', []]) })
test('sheet: names of filled cells', () => { const s = new m.Sheet(); s.setAll([['AA1', '1'], ['b1', '1'], ['A2', '1'], ['A10', '1'], ['C1', "'"]]); eq(s.refs(), ['B1', 'C1', 'AA1', 'A2', 'A10']); throws(() => s.get('A0'), 'Bad reference "A0"'); throws(() => s.set('?', '1'), 'Bad reference "?"') })
test('sheet: operators', () => { is('=2^3^2', 64); is('=-2^2', 4); is('=50%*4', 2); is('="3"+true', 4); is('=1&true&A1', '1TRUE'); is('="a"+1', E('#VALUE!')); is('=10^999', E('#NUM!')); is('=(0-8)^0.5', E('#NUM!')); is('=0/0', E('#DIV/0!')); is('=A1', 0); is('=-A1', 0); is('=1/0+"x"', E('#DIV/0!')); is('="x"*1+1/0', E('#VALUE!')) })
test('sheet: comparisons', () => { is('="A"="a"', true); is('="b">"A"', true); is('=9<"1"', true); is('="z"<false', true); is('=A1=0', true); is('=A1=""', true); is('=A1=false', true); is('=A1<1', true); is('=1<>1', false); is('=true>false', true); is('=A1=B1', true); is('=1=true', false) })
test('sheet: ranges', () => { is('=A1:A2', E('#VALUE!'), { A1: '1' }); is('=A1:A2+1', E('#VALUE!'), { A1: '1' }); is('=SUM(B2:A1)', 10, { A1: '1', B1: '2', A2: '3', B2: '4' }); is('=SUM(A1:A3)', E('#ERROR!'), { A1: '1', A2: '=)' }); is('=COUNTA(A1:C1)', 2, { A1: '1', C1: "'" }) })
test('sheet: IF and IFERROR', () => { is('=IF(1,"y",1/0)', 'y'); is('=IF(A1,1)', false); is('=if("x",1,2)', E('#VALUE!')); is('=IF(1/0,1,2)', E('#DIV/0!')); is('=IF("1",A1,2)', 0); is('=IF(1)', E('#VALUE!')); is('=IFERROR(1/0,1/0)', E('#DIV/0!')); is('=IFERROR(5,1/0)', 5); is('=IFERROR(NOPE(1),7)', 7); is('=IFERROR(1)', E('#VALUE!')) })
test('sheet: circles', () => { const s = new m.Sheet(); s.setAll([['A1', '=A1'], ['B1', '=IF(1,5,B2)'], ['B2', '=B1'], ['C1', '=IFERROR(A1,1)'], ['D1', '=SUM(D1:D3)']]); for (const r of ['A1', 'B1', 'B2', 'C1', 'D1']) eq(s.get(r), E('#CYCLE!')); eq(s.set('B2', '').sort(), ['B1', 'B2']); eq(s.get('B1'), 5); eq(s.set('A1', '2').sort(), ['A1', 'C1']) })
test('sheet: what changed', () => { const s = new m.Sheet(); s.setAll([['A1', '5'], ['B1', '=A1>3'], ['C1', '=B1&""'], ['D1', '=1/0'], ['E1', '=D1']]); eq(s.set('A1', '6'), ['A1']); eq(s.set('A1', '1').sort(), ['A1', 'B1', 'C1']); eq(s.set('D1', '=2/0'), []); eq(s.set('A1', '=0+1'), []); eq(s.set('F1', '=A9'), ['F1']); eq(s.setAll([['G1', '1'], ['g1', '']]), []); eq(s.set('E1', '').sort(), ['E1']) })
test('sheet: a long chain', () => { const s = new m.Sheet(); s.setAll([['A1', '1'], ...Array.from({ length: 5000 }, (_, i) => ['A' + (i + 2), '=A' + (i + 1) + '+1'])]); const t = Date.now(); eq(s.set('A1', '2').length, 5001); eq(s.get('A5001'), 5002); assert.ok(Date.now() - t < 2000) })
}

{
const dir = mkdtempSync(join(tmpdir(), 'calcsheet-')), file = (n, text) => { writeFileSync(join(dir, n), text); return join(dir, n) }
const run = (...a) => { const r = spawnSync(process.execPath, ['src/calcsheet.js', ...a], { encoding: 'utf8' }); return [r.status, r.stdout, r.stderr] }
after(() => rmSync(dir, { recursive: true, force: true }))
test('cli: size of the output', () => { const f = file('b.csv', 'a,,\n,,\n'); eq(run(f), [0, 'a\n', '']); eq(run(f, '--set', 'c3=x,y'), [0, 'a,,\n,,\n,,"x,y"\n', '']); eq(run(f, '--set', 'A1='), [0, '', '']); eq(run(file('e.csv', '')), [0, '', '']); eq(run(file('e.csv', ''), '--markdown'), [0, '', '']) })
test('cli: later options win', () => { const f = file('c.csv', '1;0,5;z\n=A1/0;=A1=1\n'); eq(run(f, '--set', 'A1=3', '--set', 'a1=4', '--format', 'A1:B2=0', '--format', 'a1=0.0;x=y'), [0, '4.0,"0,5",z\n#DIV/0!,FALSE,\n', '']) })
test('cli: failures', () => { eq(run('nope.csv'), [1, '', "Error: Can't read nope.csv\n"]); const f = file('c.csv', '1'); eq(run(f, '--set', 'A0=1'), [1, '', 'Error: Bad reference "A0"\n']); eq(run(f, '--format', '?=0')[0], 1) })
test('cli: wrong use', () => { const f = file('c.csv', '1'); for (const a of [[f, '--what'], [f, '--set'], [f, '--set', 'A1'], [f, '--format', '0.0'], ['--markdown'], [f, 'x']]) eq(run(...a), [2, '', 'Usage: calcsheet <file.csv> [--set <cell>=<input>]... [--format <range>=<pattern>]... [--markdown]\n']) })
}
