import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../src/template.js'

const eq = assert.deepEqual, throws = (f, message) => assert.throws(f, e => { assert.equal(e.message, message); return true })
test('values', () => { eq(m.render('Hi {{ user.name }}, {{{raw}}}{{none}}', { user: { name: '<Bo>' }, raw: '<b>' }), 'Hi &lt;Bo&gt;, <b>') })
test('blocks', () => { eq(m.render('{{#each xs}}{{@index}}:{{this}}{{#if last}}!{{else}},{{/if}}{{/each}}', { xs: ['a', 'b'], last: 0 }), '0:a,1:b,'); throws(() => m.render('{{#if a}}'), 'Unclosed {{#if}}') })
