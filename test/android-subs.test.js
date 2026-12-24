'use strict';
// Android: what a subscription update keeps (assets/web/js/subs.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const file = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'assets', 'web', 'js', 'subs.js');
// The page's module with its imports taken out: mergeSub only needs the core and the log.
const code = `${fs.readFileSync(file, 'utf8').replace(/^import [^;]+;/gm, '').replace(/^export /gm, '')}\nreturn { mergeSub };`;
const { serverKey } = require('../src/core/links');
const { cleanText } = require('../src/core/util');
global.BestCore = { links: { serverKey }, util: { cleanText } };
const { mergeSub } = new Function('logApp', 'call', 't', 'errText', code)(() => {});

const server = (id, address, remark = address) => ({ id, subId: 'sub', protocol: 'vless', uuid: 'u', address, port: 443, remark });
const sub = { id: 'sub', name: 'x' };

test('a config that is still in the subscription keeps its id', () => {
  const own = { ...server('own', 'own.example'), subId: '' };
  const m = mergeSub(sub, [server('n1', 'b.example', 'renamed'), server('n2', 'new.example'), server('n3', 'a.example')], [own, server('a', 'a.example'), server('b', 'b.example')], 'b');
  assert.deepStrictEqual(m.servers.map((s) => s.id), ['own', 'b', 'n2', 'a']);
  assert.strictEqual(m.selected, 'b');
});

test('configs with the same details stay apart, matched by name first', () => {
  const m = mergeSub(sub, [server('n1', 'a.example', 'two'), server('n2', 'a.example', 'one'), server('n3', 'a.example', 'three')], [server('1', 'a.example', 'one'), server('2', 'a.example', 'two')], '1');
  assert.deepStrictEqual(m.servers.map((s) => s.id), ['2', '1', 'n3']);
  assert.strictEqual(m.selected, '1');
});

test('a chosen config that is gone gives way to the first one', () => {
  const m = mergeSub(sub, [server('n1', 'new.example')], [server('a', 'a.example')], 'a');
  assert.strictEqual(m.selected, 'n1');
});
