'use strict';
// Errors in plain words (renderer/errors.js) and plural forms in the texts (renderer/i18n.js)
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

globalThis.document = { documentElement: {} }; // setLanguage marks the page's language there
const load = (name) => import(`file://${path.join(__dirname, '..', 'renderer', name).replace(/\\/g, '/')}`);

test('technical errors become sentences, in every language', async () => {
  const { explain } = await load('errors.js');
  const { setLanguage } = await load('i18n.js');
  const seen = [
    ['net::ERR_NAME_NOT_RESOLVED', ''], ['HTTP 404', ''], ['HTTP 502', ''], ['EMPTY', ''], ['core exited', ''],
    ["Error invoking remote method 'server:save': Error: empty address", 'address'],
    ['missing user name', 'username'], ['missing shared key', 'psk'], ['VPN_AUTH_FAILED', ''], ['VPN_NO_ANSWER', ''], ['VPN_NO_ANSWER_KEY', ''], ['VPN_CERT', ''], ['VPN_FAILED:812', ''],
    ['CORE_FAILED:infra/conf: failed to build REALITY config > infra/conf: invalid "password": abc', 'publicKey'],
  ];
  for (const lang of ['fa', 'en', 'ru', 'zh']) {
    setLanguage(lang);
    for (const [message, field] of seen) {
      const r = explain(new Error(message));
      assert.strictEqual(r.field, field, message);
      assert.doesNotMatch(r.text, /ERR_|infra\/conf|empty address|EMPTY|VPN_|missing (user|shared)|\{[nd]\}|er_/, `${lang}: ${message}`);
    }
  }
});

test('an unknown error is shown as it came, a core chain by its last part', async () => {
  const { plain } = await load('errors.js');
  assert.strictEqual(plain('something new'), 'something new');
  assert.strictEqual(plain('infra/conf: a > infra/conf: b > the reason'), 'the reason');
});

test('plural forms follow the language', async () => {
  const { setLanguage, t } = await load('i18n.js');
  const of = (lang, n) => { setLanguage(lang); return t('t_removed', { n }); };
  assert.notStrictEqual(of('en', 1).replace('1', ''), of('en', 2).replace('2', ''));
  const ru = [1, 2, 5].map((n) => of('ru', n).replace(String(n), ''));
  assert.strictEqual(new Set(ru).size, 3);
  for (const lang of ['fa', 'en', 'ru', 'zh']) assert.doesNotMatch(of(lang, 3), /[{}|]/);
});
