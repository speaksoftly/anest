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
const m = await load('csv')
test('csv: empty text and lines', () => { eq(m.parseCsv(''), []); eq(m.parseCsv('a\n\nb\n'), [['a'], [''], ['b']]); eq(m.parseCsv('a,'), [['a', '']]) })
test('csv: breaks in quotes', () => eq(m.parseCsv('"a\r\nb",c\n"",d'), [['a\r\nb', 'c'], ['', 'd']]))
test('csv: quote inside a plain field', () => eq(m.parseCsv('5" pipe,b'), [['5" pipe', 'b']]))
test('csv: unclosed quote', () => { throws(() => m.parseCsv('a\n"x\ny",b\nc,"d\ne'), 'Unclosed quote at line 4'); throws(() => m.parseCsv('"'), 'Unclosed quote at line 1') })
test('csv: header', () => eq(m.parseCsv('a,b\n1,2,3\n4', { header: true }), [{ a: '1', b: '2' }, { a: '4', b: '' }]))
test('csv: separator when writing', () => eq(m.toCsv([['a,b', 'c;d', undefined, false, 0]], { separator: ';' }), 'a,b;"c;d";;false;0'))
test('csv: there and back', () => { const rows = [['a ', '"', '\n'], ['', 'ü,', '\r\n']]; eq(m.parseCsv(m.toCsv(rows)), rows) })
}

{
const m = await load('glob')
const yes = (p, s) => assert.equal(m.matches(p, s), true, p + ' should match ' + s), no = (p, s) => assert.equal(m.matches(p, s), false, p + ' should not match ' + s)
test('glob: whole path', () => { no('a', 'a/b'); no('b', 'a/b'); yes('a.b', 'a.b'); no('a.b', 'axb'); no('A', 'a') })
test('glob: ** at the start and end', () => { yes('**/x', 'x'); yes('**/x', 'a/b/x'); no('**/x', 'ax'); yes('a/**', 'a/b/c'); yes('**', 'a/b'); yes('a/**/**/b', 'a/b') })
test('glob: ** inside a segment', () => { yes('a**b', 'axxb'); no('a**b', 'a/b'); yes('src/**.js', 'src/a.js'); no('src/**.js', 'src/x/a.js') })
test('glob: dots', () => { no('**/x', '.git/x'); no('**', 'a/.b'); no('?a', '.a'); no('[.]a', '.a'); no('a/*', 'a/.b'); yes('a/.*', 'a/.b'); yes('a*', 'a.b'); no('a/**/b', 'a/.x/b') })
test('glob: braces', () => { yes('{a,b{c,d}}/x', 'bd/x'); yes('a{,.min}.js', 'a.js'); yes('a{,.min}.js', 'a.min.js'); yes('{a/b,c}/d', 'a/b/d'); yes('{*.js,**/t}', 'a/b/t'); no('{a,b}', 'c'); yes('{a}', '{a}'); no('{a}', 'a') })
test('glob: ordinary characters', () => { yes('\\*', '*'); no('\\*', 'a'); yes('a+(b)$', 'a+(b)$'); yes('\\{a,b}', '{a,b}'); no('a[!b]c', 'a/c'); no('a?c', 'a/c'); yes('[a-c]1', 'b1') })
}

{
const m = await load('semver')
const yes = (v, r) => assert.equal(m.satisfies(v, r), true, v + ' should satisfy ' + r), no = (v, r) => assert.equal(m.satisfies(v, r), false, v + ' should not satisfy ' + r)
test('semver: bad versions', () => { for (const t of ['1.2', '01.2.3', '1.2.3-01', 'v1.2.3', '1.2.3-', '1.2.3.4', '']) throws(() => m.parse(t), 'Bad version "' + t + '"') })
test('semver: pre-release order', () => { const a = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0']; for (let i = 1; i < a.length; i++) { eq(m.compare(a[i - 1], a[i]), -1); eq(m.compare(a[i], a[i - 1]), 1) } eq(m.compare('1.0.0+a', '1.0.0+b'), 0) })
test('semver: caret below 1', () => { yes('0.2.9', '^0.2.3'); no('0.3.0', '^0.2.3'); yes('0.0.3', '^0.0.3'); no('0.0.4', '^0.0.3'); yes('0.0.9', '^0.0'); no('0.1.0', '^0.0'); yes('0.9.0', '^0'); no('1.0.0', '^0') })
test('semver: partial versions', () => { yes('1.9.0', '~1'); no('2.0.0', '~1'); no('1.2.9', '>1.2'); yes('1.3.0', '>1.2'); yes('1.2.9', '<=1.2'); no('1.3.0', '<=1.2'); no('1.2.0', '<1.2'); yes('5.0.0', '*'); yes('5.0.0', ''); yes('1.7.2', '1'); yes('1.2.3', '=1.2.3') })
test('semver: hyphen and spaces', () => { yes('2.3.9', '1.2 - 2.3'); no('2.4.0', '1.2 - 2.3'); yes('2.3.4', '1.2.3 - 2.3.4'); no('2.3.5', '1.2.3 - 2.3.4'); yes('1.5.0', '>= 1.2.0 < 2.0.0'); no('2.0.0', '>=1.2.0 <2.0.0') })
test('semver: pre-releases in ranges', () => { no('1.3.0-beta', '^1.2.3'); yes('1.2.3-beta.4', '^1.2.3-beta.2'); no('1.2.4-beta.4', '^1.2.3-beta.2'); yes('1.2.4', '^1.2.3-beta.2'); no('2.0.0-rc.1', '<2.0.0'); no('1.0.0-rc.1', '*'); yes('2.0.0-rc.1', '1.x || >=2.0.0-rc.0') })
test('semver: bad ranges', () => { for (const r of ['foo', '^', '1.2.3.4', '>>1']) assert.throws(() => m.satisfies('1.0.0', r), /^Error: Bad range/) })
}

{
const m = await load('cron')
const at = (e, from, to) => assert.equal(m.next(e, new Date(from))?.toISOString(), to, e)
test('cron: strictly after', () => { at('* * * * *', '2026-01-01T00:00:00Z', '2026-01-01T00:01:00.000Z'); at('* * * * *', '2026-12-31T23:59:59.999Z', '2027-01-01T00:00:00.000Z') })
test('cron: day or weekday', () => { at('0 0 13 * 5', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00.000Z'); at('0 0 13 * 5', '2026-01-10T00:00:00Z', '2026-01-13T00:00:00.000Z'); at('0 0 */2 * *', '2026-01-31T00:00:00Z', '2026-02-01T00:00:00.000Z') })
test('cron: Sunday twice', () => { at('0 0 * * 7', '2026-01-01T00:00:00Z', '2026-01-04T00:00:00.000Z'); at('0 0 * * 0', '2026-01-01T00:00:00Z', '2026-01-04T00:00:00.000Z'); at('0 0 * * 6-7', '2026-01-03T00:00:00Z', '2026-01-04T00:00:00.000Z') })
test('cron: leap day and never', () => { at('0 0 29 2 *', '2026-01-01T00:00:00Z', '2028-02-29T00:00:00.000Z'); eq(m.next('0 0 30 2 *', new Date('2026-01-01T00:00:00Z')), null) })
test('cron: names, lists, steps', () => { at('0 0 1 JAN,Jul *', '2026-02-01T00:00:00Z', '2026-07-01T00:00:00.000Z'); at('5/20 1-5/2 * * *', '2026-01-01T01:45:00Z', '2026-01-01T03:05:00.000Z'); at('0,30 22 31 * *', '2026-01-31T22:30:00Z', '2026-03-31T22:00:00.000Z') })
test('cron: from is not changed', () => { const d = new Date('2026-01-01T00:00:30Z'); m.next('0 0 1 6 *', d); eq(d.toISOString(), '2026-01-01T00:00:30.000Z') })
test('cron: bad fields', () => { for (const [e, f] of [['* 24 * * *', '24'], ['* * 0 * *', '0'], ['* * * 13 *', '13'], ['* * * * 8', '8'], ['5-1 * * * *', '5-1'], ['*/0 * * * *', '*/0'], ['1,,2 * * * *', '1,,2'], ['1,70 * * * *', '1,70'], ['a * * * *', 'a'], ['* * * mon *', 'mon']]) throws(() => m.next(e, new Date(0)), 'Bad cron field "' + f + '"') })
}

{
const m = await load('diff')
const L = (n, f = x => x) => Array.from({ length: n }, (_, i) => f('l' + (i + 1))).join('\n')
const swap = (...ks) => L(20, x => ks.includes(x) ? x + '!' : x)
test('diff: keeps as much as possible', () => { const d = m.diffLines('a\nb\nc\na\nb\nb\na', 'c\nb\na\nb\na\nc'); eq(d.filter(x => x.op === ' ').length, 4); eq(d.filter(x => x.op !== '+').map(x => x.line).join(''), 'abcabba'); eq(d.filter(x => x.op !== '-').map(x => x.line).join(''), 'cbabac') })
test('diff: minus before plus', () => eq(m.diffLines('a\nb\nz', 'c\nd\nz').map(x => x.op).join(''), '--++ '))
test('diff: from and to nothing', () => { eq(m.unified('', 'a\nb'), '@@ -0,0 +1,2 @@\n+a\n+b'); eq(m.unified('a', ''), '@@ -1,1 +0,0 @@\n-a'); eq(m.unified('a', 'a'), ''); eq(m.diffLines('', ''), []) })
test('diff: hunks', () => { eq(m.unified(L(20), swap('l5', 'l12')).match(/@@ .* @@/g), ['@@ -2,14 +2,14 @@']); eq(m.unified(L(20), swap('l5', 'l13')).match(/@@ .* @@/g), ['@@ -2,7 +2,7 @@', '@@ -10,7 +10,7 @@']) })
test('diff: no context', () => { eq(m.unified('a\nb\nc', 'a\nc', { context: 0 }), '@@ -2,1 +1,0 @@\n-b'); eq(m.unified('a\nc', 'a\nb\nc', { context: 0 }), '@@ -1,0 +2,1 @@\n+b'); eq(m.unified(L(20), swap('l5', 'l6'), { context: 0 }), '@@ -5,2 +5,2 @@\n-l5\n-l6\n+l5!\n+l6!') })
test('diff: patches for any context', () => { const b = 'x\n' + swap('l1', 'l9', 'l20').replace('l15\n', '') + '\n'; for (const context of [0, 1, 3, 50]) eq(m.applyPatch(L(20), m.unified(L(20), b, { context })), b); eq(m.applyPatch('a\nb', ''), 'a\nb'); eq(m.applyPatch('', m.unified('', 'q')), 'q') })
test('diff: patch that does not fit', () => throws(() => m.applyPatch('a\nq\nc', '@@ -1,3 +1,3 @@\n a\n-b\n+x\n c'), 'Patch does not apply at line 2'))
}

{
const m = await load('template')
test('template: escaping', () => eq(m.render('{{a}}', { a: '&<>"\'' }), '&amp;&lt;&gt;&quot;&#39;'))
test('template: what is written', () => { eq(m.render('{{a}}{{b}}{{c}}{{d}}', { a: 0, b: false, c: null }), '0false'); eq(m.render('a\n {{! x\ny }}b\n'), 'a\n b\n'); eq(m.render('{ a } $&'), '{ a } $&'); eq(m.render('{{a}}', { a: '$& {{b}}' }), '$&amp; {{b}}') })
test('template: own properties', () => { eq(m.render('[{{constructor}}{{a.toString}}{{a.b.c}}]', { a: {} }), '[]'); eq(m.render('{{a.0}}{{a.length}}', { a: ['x'] }), 'x1') })
test('template: if', () => { eq(m.render('{{#if a}}1{{else}}2{{/if}}', { a: [] }), '2'); eq(m.render('{{#if a}}1{{/if}}', { a: {} }), '1'); eq(m.render('{{#if a}}{{#if b}}x{{else}}y{{/if}}{{else}}z{{/if}}', { a: 1 }), 'y') })
test('template: each', () => { eq(m.render('{{#each a}}x{{else}}none{{/each}}', { a: 'text' }), 'none'); eq(m.render('{{#each a}}{{#each b}}{{n}}{{t}}{{@index}} {{/each}}{{@index}};{{/each}}', { t: '-', a: [{ n: 1, b: [{}, { n: 2 }] }, { n: 3, b: [] }] }), '1-0 2-1 0;1;'); eq(m.render('{{#each a}}{{this.n}}{{/each}}', { a: [{ n: '&' }], n: 9 }), '&amp;') })
test('template: a null inside each hides nothing', () => eq(m.render('{{#each a}}{{n}}|{{/each}}', { a: [null, { n: null }], n: 7 }), '7||'))
test('template: errors', () => { for (const [t, e] of [['{{#if a}}{{#each b}}{{/if}}', 'Unexpected {{/if}}'], ['{{/each}}', 'Unexpected {{/each}}'], ['{{else}}', 'Unexpected {{else}}'], ['{{#if a}}{{else}}{{else}}{{/if}}', 'Unexpected {{else}}'], ['{{#if a}}{{#each b}}', 'Unclosed {{#each}}']]) throws(() => m.render(t, {}), e) })
}

{
const m = await load('schema')
const errs = (s, v, list) => assert.deepEqual(m.validate(s, v).map(e => e.path + ' ' + e.message).sort(), [...list].sort())
test('schema: types', () => { eq(m.validate({ type: 'integer' }, 1.0), []); errs({ type: 'integer' }, 1.5, [' must be integer']); errs({ type: 'object' }, null, [' must be object']); errs({ type: 'object' }, [], [' must be object']); eq(m.validate({ type: 'null' }, null), []); errs({ type: 'number', minimum: 5 }, '1', [' must be number']) })
test('schema: paths', () => errs({ properties: { user: { properties: { tags: { items: { required: ['name'], properties: { name: { type: 'string' } } } } } } } }, { user: { tags: [{ name: 1 }, {}] } }, ['user.tags[0].name must be string', 'user.tags[1].name is required']))
test('schema: enum', () => { eq(m.validate({ enum: [{ a: 1, b: [2] }] }, { b: [2], a: 1 }), []); errs({ enum: ['a', 1, null] }, 'b', [' must be one of "a", 1, null']); errs({ enum: [1] }, '1', [' must be one of 1']) })
test('schema: text', () => { eq(m.validate({ maxLength: 2 }, '😀😀'), []); errs({ minLength: 3, pattern: '^a' }, 'b', [' must have at least 3 characters', ' must match ^a']); eq(m.validate({ pattern: 'b' }, 'abc'), []) })
test('schema: other types are ignored', () => { eq(m.validate({ minimum: 3, required: ['a'], minItems: 2 }, 'x'), []); eq(m.validate({ minLength: 3, properties: { a: { type: 'string' } } }, 1), []); errs({ minItems: 2, maximum: 1 }, [9], [' must have at least 2 items']) })
test('schema: anyOf', () => { const s = { anyOf: [{ type: 'string' }, { type: 'number', maximum: 5 }] }; eq(m.validate(s, 3), []); errs(s, 9, [' must match one of the alternatives']) })
test('schema: references', () => { const s = { definitions: { node: { type: 'object', properties: { next: { $ref: '#/definitions/node' }, v: { type: 'number' } } } }, $ref: '#/definitions/node' }; errs(s, { next: { next: { v: 'x' } } }, ['next.next.v must be number']); throws(() => m.validate({ $ref: '#/definitions/no' }, 1), 'Unknown reference "#/definitions/no"') })
test('schema: own properties and content', () => { errs({ required: ['toString'] }, {}, ['toString is required']); errs({ additionalProperties: false, properties: {} }, { constructor: 1 }, ['constructor is not allowed']); errs({ uniqueItems: true }, [{ a: 1, b: 2 }, { b: 2, a: 1 }], [' must not repeat items']); eq(m.validate({ uniqueItems: true }, [1, '1', null, [1]]), []) })
}

{
const m = await load('query')
const D = [{ id: 1, v: 2, s: "it's", ok: true }, { id: 2, v: '2', s: 'A_b', ok: false }, { id: 3, v: null, s: 'axb', ok: 1 }, { id: 4, v: -1.5, s: 'line\ntwo', ok: 0 }, { id: 5, v: true, s: 'zz' }]
const ids = q => m.query(D, 'select id ' + q).map(r => r.id)
test('query: equality', () => { eq(ids('where v = 2'), [1]); eq(ids("where v = '2'"), [2]); eq(ids('where v = null'), [3]); eq(ids('where v != 2'), [2, 3, 4, 5]); eq(ids("where s = 'it''s'"), [1]); eq(ids('where v = -1.5'), [4]); eq(ids('where ok = true'), [1]) })
test('query: order comparisons', () => { eq(ids('where v < 3'), [1, 4]); eq(ids("where v >= '1'"), [2]); eq(ids('where missing < 3'), []) })
test('query: like', () => { eq(ids("where s like 'a_B'"), [2, 3]); eq(ids("where s like '%'"), [1, 2, 3, 4, 5]); eq(ids("where s like 'z'"), []); eq(ids("where s like 'LINE%'"), [4]); eq(ids("where v like '%'"), [2]); eq(m.query([{ a: 'a.c' }, { a: 'abc' }], "select a where a like 'a.c'"), [{ a: 'a.c' }]) })
test('query: precedence', () => { eq(ids('where id = 1 or id = 2 and id = 3'), [1]); eq(ids('where (id = 1 or id = 2) and id = 2'), [2]); eq(ids('where not id = 1 and id < 3'), [2]); eq(ids('where not (id = 1 or id = 2) and not not id < 4'), [3]) })
test('query: field alone, in, null', () => { eq(ids('where ok'), [1, 3]); eq(ids('where not ok'), [2, 4, 5]); eq(ids("where v in (2, '2', null)"), [1, 2, 3]); eq(ids('where ok is null'), [5]); eq(ids('where ok is not null and id > 2'), [3, 4]) })
test('query: sorting', () => { eq(ids('order by v'), [3, 4, 1, 2, 5]); eq(ids('order by v desc'), [5, 2, 1, 4, 3]); const r = [{ a: 1, i: 1 }, { a: 2, i: 2 }, { a: 1, i: 3 }]; eq(m.query(r, 'select i order by a desc').map(x => x.i), [2, 1, 3]); eq(m.query(r, 'select i order by a asc, i desc').map(x => x.i), [3, 1, 2]); eq(r.map(x => x.i), [1, 2, 3]) })
test('query: columns and limit', () => { eq(m.query([{ a: { b: 1 } }], 'select a.b, a.b.c as x, nope'), [{ 'a.b': 1, x: null, nope: null }]); eq(ids('limit 0'), []); eq(ids('order by id desc limit 2'), [5, 4]) })
test('query: errors', () => { for (const [q, e] of [['select', 'Unexpected end'], ['', 'Unexpected end'], ['select id from x', 'Unexpected "from"'], ['select id LIMIT -1', 'Unexpected "-1"'], ['select id where id = = 1', 'Unexpected "="'], ['select id where (id = 1', 'Unexpected end'], ['select id WHERE Order', 'Unexpected "Order"'], ['select id where id = 1 )', 'Unexpected ")"']]) throws(() => m.query(D, q), e) })
}

{
const m = await load('duration')
test('duration: reading', () => { eq(m.parseDuration('1w2d3h4m5s6ms'), 788645006); eq(m.parseDuration('-2m 5s'), -125000); eq(m.parseDuration('250ms'), 250); eq(m.parseDuration('0.0004s'), 0) })
test('duration: bad ones', () => { for (const t of ['', '1m 1h', '1h 1h', '1x', 'h', '1 h', '--1h', '1h -5m', '1.h', '1H']) throws(() => m.parseDuration(t), 'Bad duration "' + t + '"') })
test('duration: writing', () => { eq(m.formatDuration(0), '0s'); eq(m.formatDuration(-90000), '-1m 30s'); eq(m.formatDuration(3600500), '1h'); eq(m.formatDuration(86400000 + 60000), '1d'); eq(m.formatDuration(1500), '1s 500ms'); eq(m.formatDuration(42), '42ms') })
test('duration: parts', () => { eq(m.formatDuration(5400000, { parts: 1 }), '2h'); eq(m.formatDuration(788645006, { parts: 6 }), '1w 2d 3h 4m 5s 6ms'); eq(m.formatDuration(86400000 + 60000, { parts: 3 }), '1d 1m'); eq(m.formatDuration(604799999, { parts: 1 }), '1w') })
test('duration: relative', () => { eq(m.relative(0, 999), 'now'); eq(m.relative(5, 5), 'now'); eq(m.relative(0, 1000), 'in 1 second'); eq(m.relative(0, 3580000), 'in 1 hour'); eq(m.relative(5400000, 0), '2 hours ago'); eq(m.relative(0, 86400000 * 14), 'in 2 weeks'); eq(m.relative(0, 86400000 * 6.6), 'in 1 week') })
}

{
const m = await load('table')
test('table: no rows', () => { eq(m.table([]), ''); eq(m.table([], { columns: ['a', 'bc'] }), 'a  bc\n-  --') })
test('table: chosen columns', () => eq(m.table([{ a: 1, b: 2, c: 3 }], { columns: ['c', 'zz', 'a'] }), 'c  zz  a\n-  --  -\n3      1'))
test('table: keys of all rows', () => eq(m.table([{ a: 'x' }, { b: 'y', a: 'z' }]), 'a  b\n-  -\nx\nz  y'))
test('table: alignment', () => { eq(m.table([{ num: 1, mix: 1 }, { num: null, mix: 'b' }, { num: 22, mix: 3 }]), 'num  mix\n---  ---\n  1  1\n     b\n 22  3'); eq(m.table([{ abc: null, d: 1 }]), 'abc  d\n---  -\n     1') })
test('table: cell values', () => eq(m.table([{ v: { a: 1 } }, { v: [1, 2] }, { v: 'x\ny' }, { v: false }]), 'v\n-------\n{"a":1}\n[1,2]\nx y\nfalse'))
test('table: cutting', () => { eq(m.table([{ long: 'abcdef' }, { long: 'abc' }], { maxWidth: 3 }), 'lo…\n---\nab…\nabc'); eq(m.table([{ a: '中文字' }], { maxWidth: 4 }), 'a\n---\n中…'); eq(m.table([{ a: 12345 }], { maxWidth: 3 }), '  a\n---\n12…') })
test('table: widths', () => { eq(m.width(''), 0); eq(m.width('한글'), 4); eq(m.width('あア'), 4); eq(m.width('Ａ'), 2); eq(m.width('é…'), 2) })
}

{
const dir = mkdtempSync(join(tmpdir(), 'report-')), file = (n, text) => { writeFileSync(join(dir, n), text); return join(dir, n) }
const run = (...a) => { const r = spawnSync(process.execPath, ['src/report.js', ...a], { encoding: 'utf8' }); return [r.status, r.stdout, r.stderr] }
after(() => rmSync(dir, { recursive: true, force: true }))
const data = 'id,v,s\n1,,007\n2,4.50,true\n3,-3,"a,b"\n'
test('report: values', () => eq(JSON.parse(run(file('b.csv', data), '--format', 'json')[1]), [{ id: 1, v: null, s: '007' }, { id: 2, v: 4.5, s: true }, { id: 3, v: -3, s: 'a,b' }]))
test('report: csv', () => eq(run(file('b.csv', data), '--format', 'csv', '--query', 'select s as t, v order by id desc limit 2'), [0, 't,v\n"a,b",-3\ntrue,4.5\n', '']))
test('report: nothing found', () => { const f = file('b.csv', data); eq(run(f, '--query', 'select * where id > 9'), [0, 'No rows\n', '']); eq(run(f, '--query', 'select * where id > 9', '--format', 'json'), [0, '[]\n', '']) })
test('report: template', () => eq(run(file('b.csv', 'a\n<x>\n'), '--template', file('t.txt', '{{#each rows}}{{a}}{{{a}}}{{/each}}\n')), [0, '&lt;x&gt;<x>\n', '']))
test('report: failures', () => { const f = file('b.csv', data); eq(run('nope.csv'), [1, '', "Error: Can't read nope.csv\n"]); eq(run(f, '--query', 'select'), [1, '', 'Error: Unexpected end\n']); eq(run(file('c.csv', 'a\n"x')), [1, '', 'Error: Unclosed quote at line 2\n']); eq(run(f, '--template', 'nope.txt'), [1, '', "Error: Can't read nope.txt\n"]) })
test('report: wrong use', () => { const f = file('b.csv', data); for (const a of [[f, '--format', 'xml'], [f, '--what', 'x'], [f, '--query'], [f, '--format', 'csv', '--template', f], ['--format', 'csv']]) { const r = run(...a); eq(r[0], 2); eq(r[1], ''); eq(r[2], 'Usage: report <file.csv> [--query "<text>"] [--format table|csv|json] [--template <file>]\n') } })
}
