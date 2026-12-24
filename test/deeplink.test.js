'use strict';
// Links from a web page (best://install-sub?…): what is taken from them and what is refused.
const test = require('node:test');
const assert = require('node:assert');
const { parseLinkUrl, linkFromArgs } = require('../electron/deeplink');

const SUB = 'https://sub.example.com:2096/sub/abc?x=1&y=2';
const link = (url, name) => `best://install-sub?url=${encodeURIComponent(url)}${name === undefined ? '' : `&name=${encodeURIComponent(name)}`}`;

test('the subscription address and the name are read', () => {
  assert.deepStrictEqual(parseLinkUrl(link(SUB, 'علی 1')), { url: SUB, name: 'علی 1' });
  assert.deepStrictEqual(parseLinkUrl(link(SUB)), { url: SUB, name: '' });
  assert.strictEqual(parseLinkUrl(link(SUB).replace('install-sub?', 'install-sub/?')).url, SUB); // browsers may add the slash
  assert.strictEqual(parseLinkUrl(link(SUB).replace('best:', 'BEST:')).url, SUB);
});

test('anything but an http(s) subscription is refused', () => {
  for (const bad of [
    '', null, 'best://', 'best://install-sub', 'best://install-sub?url=', 'best://other?url=https%3A%2F%2Fa.com',
    link('file:///C:/Windows/win.ini'), link('javascript:alert(1)'), link('vless://x@a.com:443'), link('not a url'),
    `https://a.com/?u=${link(SUB)}`, link(`https://a.com/${'x'.repeat(5000)}`),
  ]) assert.strictEqual(parseLinkUrl(bad), null, String(bad).slice(0, 60));
});

test('a long name is cut and has no line breaks', () => {
  const { name } = parseLinkUrl(link(SUB, `a\nb${'c'.repeat(200)}`));
  assert.ok(name.length <= 60 && !/[\r\n]/.test(name));
});

test('the link is found among the program arguments', () => {
  assert.deepStrictEqual(linkFromArgs(['C:\\Program Files\\Best\\Best.exe', '--hidden', link(SUB, 'n')]), { url: SUB, name: 'n' });
  assert.strictEqual(linkFromArgs(['Best.exe', '--hidden']), null);
  assert.strictEqual(linkFromArgs(undefined), null);
});
