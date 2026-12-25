'use strict';
// Is a connected server really answering? (electron/health.js)
const test = require('node:test');
const assert = require('node:assert');
const { ServerHealth, SILENT_MS, AGAIN_MS } = require('../electron/health');

const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

function make(t, answers) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  const seen = [];
  let asked = 0;
  const h = new ServerHealth(async () => { asked++; return answers.length > 1 ? answers.shift() : answers[0]; });
  h.on('change', (c) => seen.push(c.lost ? 'lost' : c.answers));
  const second = async (bytes) => { t.mock.timers.tick(1000); h.traffic(bytes); await settle(); };
  return { h, seen, second, asked: () => asked };
}

test('a dead server is noticed right after connecting and asked again until it answers', async (t) => {
  const { h, seen, asked } = make(t, [false, false, true]);
  h.start(); await settle();
  assert.deepStrictEqual(seen, ['no']);
  t.mock.timers.tick(AGAIN_MS); await settle();
  t.mock.timers.tick(AGAIN_MS); await settle();
  assert.deepStrictEqual(seen, ['no', 'yes']);
  t.mock.timers.tick(AGAIN_MS * 10); await settle();
  assert.strictEqual(asked(), 3, 'a server that answers is not asked again and again');
});

test('a server that dies later is noticed once programs ask in vain', async (t) => {
  const { h, seen, second, asked } = make(t, [true, false]);
  h.start(); await settle();
  for (let i = 0; i < 60; i++) await second({ up: 0, down: 0 });
  assert.strictEqual(asked(), 1, 'nobody uses the tunnel: nothing to ask');
  for (let i = 0; i < 60; i++) await second({ up: 500, down: 900 });
  assert.strictEqual(asked(), 1, 'answers keep coming');
  for (let i = 0; i <= SILENT_MS / 1000; i++) await second({ opened: i === 0 });
  assert.deepStrictEqual(seen, ['yes', 'lost']);
});

test('real traffic proves the server; the few bytes of a refused handshake do not', async (t) => {
  const { h, seen, second } = make(t, [false]);
  h.start(); await settle();
  await second({ up: 900, down: 4000 });
  assert.deepStrictEqual(seen, ['no']);
  await second({ up: 900, down: 400000 });
  assert.deepStrictEqual(seen, ['no', 'yes']);
});

test('an answer that comes after disconnecting is ignored', async (t) => {
  const { h, seen } = make(t, [true]);
  h.start(); h.stop(); await settle();
  assert.deepStrictEqual(seen, []);
});
