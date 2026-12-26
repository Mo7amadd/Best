'use strict';
// Moving to a working server when the one in use goes silent (electron/autoswitch.js)
const test = require('node:test');
const assert = require('node:assert');
const { AutoSwitch, candidates, AGAIN_MS, GRACE_MS, LEFT_MS } = require('../electron/autoswitch');

const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const srv = (id, more = {}) => ({ id, subId: 's', protocol: 'vless', ...more });

/** `answers`: server id → ms now (missing = never answers; -1 = refused). */
function make(t, servers, answers, startable = () => true) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  const seen = [];
  const state = { active: servers[0], runs: [] };
  const a = new AutoSwitch({
    current: () => state.active,
    list: (left) => candidates(servers, state.active, (s) => s.insecure, left),
    test: async (list, run, onResult) => {
      state.runs.push([list.map((s) => s.id).join(), run]);
      for (const s of list) if (answers[s.id] !== undefined) onResult(s, answers[s.id]);
      if (list.some((s) => answers[s.id] === undefined)) await new Promise((r) => setTimeout(r, 6000));
    },
    go: async (s) => { if (!startable(s)) { seen.push(`failed ${s.id}`); return false; } state.active = s; return true; },
  });
  for (const e of ['looking', 'none', 'alive']) a.on(e, () => seen.push(e));
  a.on('moved', (from, to) => seen.push(`${from.id}>${to.id}`));
  const tick = async (ms) => { t.mock.timers.tick(ms); await settle(); };
  return { a, seen, state, tick };
}

test('only servers Best may choose, the likeliest first', () => {
  const now = srv('now');
  const all = [now, srv('slow', { delay: 300 }), srv('new'), srv('dead', { delay: -1 }), srv('fast', { delay: 90 }),
    srv('other', { subId: 'x', delay: 1 }), srv('plain', { insecure: true, delay: 1 }), srv('group', { protocol: 'group' }),
    srv('raw', { protocol: 'custom', core: 'xray', delay: 1 }), srv('json', { protocol: 'custom', core: 'xray', managedInbounds: true, delay: 95 })];
  const ids = (left) => candidates(all, now, (s) => s.insecure, left, 1e6).map((s) => s.id).join();
  assert.strictEqual(ids(), 'fast,json,slow,new,dead');
  assert.strictEqual(ids(new Map([['fast', 1e6 - 1000], ['slow', 1e6 - LEFT_MS]])), 'json,slow,new,dead');
  assert.strictEqual(candidates([now, srv('b')], now, () => false, new Map([['b', 1e6]]), 1e6).length, 1, 'the only other one');
});

test('moves to the quickest that answers, without waiting for the dead ones', async (t) => {
  const { a, seen, state, tick } = make(t, [srv('a'), srv('b'), srv('c'), srv('d')], { b: 200, c: 80 });
  a.look(); a.look(); await settle();
  assert.deepStrictEqual(seen, ['looking']);
  await tick(GRACE_MS);
  assert.deepStrictEqual(seen, ['looking', 'a>c']);
  assert.strictEqual(state.runs[0][1].cancelled, true, 'the rest of the test is stopped');
  assert.strictEqual(a.run, null);
});

test('without internet it stays, looks less and less often, and says so once', async (t) => {
  const { a, seen, state, tick } = make(t, [srv('a'), srv('b')], { a: -1, b: -1 });
  a.look(); await settle();
  for (const ms of AGAIN_MS) await tick(ms);
  assert.deepStrictEqual(seen, ['looking', 'none']);
  assert.strictEqual(state.runs.length, AGAIN_MS.length + 1);
  assert.strictEqual(state.active.id, 'a');
  a.cancel();
  await tick(AGAIN_MS.at(-1) * 2);
  assert.strictEqual(state.runs.length, AGAIN_MS.length + 1, 'cancelled: no more tests');
});

test('the server in use answers in the test: not left; connected again if that did not help', async (t) => {
  const { a, seen, state, tick } = make(t, [srv('a'), srv('b')], { a: 300, b: 50 });
  a.look(); await settle(); await tick(GRACE_MS);
  assert.deepStrictEqual(seen, ['looking', 'alive']);
  await tick(AGAIN_MS[0]); await tick(GRACE_MS);
  assert.deepStrictEqual(seen, ['looking', 'alive', 'alive']);
  assert.strictEqual(state.active.id, 'a');
});

test('the user disconnects or chooses a server meanwhile: nothing is moved', async (t) => {
  const { a, seen, tick } = make(t, [srv('a'), srv('b')], { b: 50 });
  a.look(); await settle(); a.cancel(); await tick(10000);
  assert.deepStrictEqual(seen, ['looking']);
});

test('a server that does not start is skipped for the next one', async (t) => {
  const { a, seen, tick } = make(t, [srv('a'), srv('b'), srv('c')], { a: -1, b: 50, c: 70 }, (s) => s.id !== 'b');
  a.look(); await settle(); await tick(GRACE_MS);
  assert.deepStrictEqual(seen, ['looking', 'failed b', 'a>c']);
});
