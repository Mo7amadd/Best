'use strict';
// Android: another server when the one in use stops answering (assets/web/js/switch.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const file = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'assets', 'web', 'js', 'switch.js');
const code = `${fs.readFileSync(file, 'utf8').replace(/^import [^;]+;/gm, '').replace(/^export /gm, '')}\nreturn { candidates, search, look };`;
const xray = require('../src/core/xray-config');
global.BestCore = { xray: { isInsecure: xray.isInsecure } };
const load = (call = async () => null, sessionFor = async () => ({})) => new Function('call', 'openQuestions', 'serverIps', 'sessionFor', code)(call, (s) => s.asks || null, async () => ({}), sessionFor);
const { candidates, search } = load();

const server = (id, more = {}) => ({ id, subId: 'sub', protocol: 'vless', address: `${id}.example.org`, port: 443, tls: 'tls', ...more });
const ids = (list) => list.map((s) => s.id);

test('candidates: the same subscription, encrypted, ready to connect; the quickest last time first', () => {
  const now = server('now');
  const list = [now, server('failed'), server('new'), server('slow'), server('quick'), server('other', { subId: 'b' }),
    server('plain', { tls: '' }), server('group', { protocol: 'group' }), server('login', { protocol: 'openvpn', asks: { login: true } })];
  const delays = { failed: 'fail', slow: 900, quick: 80 };
  assert.deepStrictEqual(ids(candidates(list, now, delays)), ['quick', 'slow', 'new', 'failed']);
  assert.deepStrictEqual(ids(candidates(list, now, delays, ['quick', 'slow'])), ['new', 'failed']);
  assert.deepStrictEqual(ids(candidates([now, server('one')], now, {}, ['one'])), ['one'], 'the only other one, though just left');
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const after = (times) => async (s) => { const ms = times[s.id]; if (ms === undefined) { await wait(5); return -1; } await wait(ms); return ms; };

test('search: the quickest that answers; dead ones are not waited for', async () => {
  const list = ['a', 'b', 'c'].map((x) => server(x));
  assert.deepStrictEqual(ids(await search(server('now'), list, after({ a: 30, b: 10, c: 5000 }), 60)), ['b', 'a']);
  assert.deepStrictEqual(await search(server('now'), list, after({}), 60), []);
});

test('search: the lost server answers a new connection: Best stays', async () => {
  assert.strictEqual(await search(server('now'), [server('a')], after({ now: 20, a: 10 }), 60), 'alive');
  assert.strictEqual(await search(server('now'), [], after({ now: 5 }), 60), 'alive', 'also without another server');
});

test('search: later lots are tried when the first one is dead', async () => {
  const list = Array.from({ length: 30 }, (_, i) => server(`s${i}`));
  assert.deepStrictEqual(ids(await search(server('now'), list, after({ s28: 5 }), 30)), ['s28']);
});

test('look: switched off meanwhile, nothing is measured and nothing moves', async () => {
  const calls = [];
  const { look } = load(async (m, a) => { calls.push([m, a && a.result]); return true; });
  const r = await look({ run: 1, from: 'now' }, { servers: [server('now'), server('a')], subs: [], settings: { autoSwitch: false } }, { note: () => '' });
  assert.strictEqual(r.result, 'none');
  assert.deepStrictEqual(calls, [['vpn.looked', 'none']]);
});
