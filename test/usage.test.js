'use strict';
// Usage by day and server: what is kept (electron/usage.js) and what is shown (renderer/usage-days.js)
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { UsageLog, dayKey, hourKey, MAX_DAYS } = require('../electron/usage');

const load = () => import(`file://${path.join(__dirname, '..', 'renderer', 'usage-days.js').replace(/\\/g, '/')}`);
const NOW = new Date(2026, 11, 26, 15); // 5 Dey 1405

test('traffic is added up per server and local day; a renamed server keeps its line', () => {
  let now = new Date(2026, 11, 25, 23, 59, 59);
  const log = new UsageLog({}, () => now);
  log.add({ id: 'a', remark: 'old' }, 10, 100);
  log.add({ id: 'a', remark: 'new' }, 1, 2);
  now = new Date(2026, 11, 26, 0, 0, 1);
  log.add({ id: 'a', remark: 'new' }, 5, 5);
  log.add({ id: 'b' }, 7, 7);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(log)), { days: { '2026-12-25': { a: [11, 102] }, '2026-12-26': { a: [5, 5], b: [7, 7] } }, hours: { '2026-12-25T23': { a: [11, 102] }, '2026-12-26T00': { a: [5, 5], b: [7, 7] } }, names: { a: 'new' } });
  log.clear();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(log)), { days: {}, hours: {}, names: {} });
});

test('a year of days is kept, whatever the clock said for a while', () => {
  const days = {};
  for (let i = 0; i < MAX_DAYS; i++) days[dayKey(new Date(2026, 11, 26 - i))] = { [i > 360 ? 'gone' : 'a']: [1, 1] };
  let now = NOW;
  const log = new UsageLog({ days, names: { a: 'A', gone: 'Gone' } }, () => now);
  now = new Date(2099, 0, 1);
  log.add({ id: 'a' }, 1, 1);
  assert.strictEqual(Object.keys(log.days).length, MAX_DAYS);
  assert.ok(log.days['2026-12-26'], 'a clock far ahead does not empty the list');
  assert.strictEqual(log.names.gone, 'Gone', 'still used by other days');
  for (let i = 2; i < 8; i++) { now = new Date(2099, 0, i); log.add({ id: 'a' }, 1, 1); }
  assert.deepStrictEqual(Object.keys(log.names), ['a'], 'the name leaves with the last day of its server');
});

test('hours are kept for two days, and leave also when Best starts later', () => {
  const at = (h) => hourKey(new Date(2026, 11, 26, 15 - h));
  const saved = { days: { '2026-12-01': { a: [1, 1] } }, hours: Object.fromEntries([-1, 0, 47, 48, 49, 500].map((h) => [at(h), { a: [1, 1] }])) };
  const log = new UsageLog(saved, () => NOW);
  assert.deepStrictEqual(Object.keys(log.hours).sort(), [at(48), at(47), at(0)], 'also an hour that has not come yet is gone');
  assert.strictEqual(log.dirty, true, 'the shorter list is written');
  assert.deepStrictEqual(Object.keys(log.days), ['2026-12-01']);
  assert.strictEqual(new UsageLog({ hours: { [at(1)]: { a: [1, 1] } } }, () => NOW).dirty, false);
});

test('a damaged file loses only what is damaged', () => {
  const log = new UsageLog({ days: { 'x': { a: [1, 1] }, '2026-01-01': { a: [1, 'x'], b: [2, 3], c: null, d: [-1, 0] }, '2026-01-02': null }, names: { a: 5, b: 'B' } });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(log)), { days: { '2026-01-01': { b: [2, 3] } }, hours: {}, names: { b: 'B' } });
  for (const bad of [null, [], 'x', { days: 3 }]) assert.deepStrictEqual(new UsageLog(bad).days, {});
});

test('the last 30 days and 12 months, in the calendar of the language', async () => {
  const { lastDays, lastMonths, sum } = await load();
  const days = { '2026-12-26': { a: [1, 10] }, '2026-12-21': { a: [2, 20], b: [1, 1] }, '2026-11-27': { b: [3, 30] }, '2026-11-26': { b: [100, 100] }, '2026-01-01': { a: [0, 5] }, '2025-12-31': { a: [9, 9] }, '2027-01-05': { a: [50, 50] } };
  const d = lastDays(days, NOW);
  assert.strictEqual(d.length, 30);
  assert.deepStrictEqual([d[0].key, d[0].down, d[29].key, d[29].down, d[28].down], ['2026-11-27', 30, '2026-12-26', 10, 0]);
  assert.deepStrictEqual(sum(d).servers, { a: { up: 3, down: 30 }, b: { up: 4, down: 31 } });
  const en = lastMonths(days, NOW, 'en');
  assert.strictEqual(en.length, 12);
  assert.deepStrictEqual([en[0].down, en[10].down, en[11].down], [5, 130, 31], 'January, November, December');
  const fa = lastMonths(days, NOW, 'fa');
  assert.strictEqual(fa.length, 12);
  assert.deepStrictEqual([fa[11].down, fa[10].down], [10, 151], 'Dey began on 22 December; Azar has the rest');
});

test('the line is smooth, passes through every day and never above or below its two neighbours', async () => {
  const { smoothPath, average } = await load();
  const ys = [0, 0, 50, 48, 0, 0, 100, 100, 3, 40, 39, 41];
  const d = smoothPath(ys.map((y, i) => ({ x: i + 0.5, y })));
  const curves = d.split('C').slice(1).map((c) => c.split(' ').map(Number));
  assert.strictEqual(curves.length, ys.length - 1);
  curves.forEach(([, c1, , c2, x, y], i) => {
    assert.deepStrictEqual([x, y], [i + 1.5, ys[i + 1]]);
    const [lo, hi] = [Math.min(ys[i], ys[i + 1]), Math.max(ys[i], ys[i + 1])];
    for (let t = 0; t <= 1; t += 0.05) {
      const v = (1 - t) ** 3 * ys[i] + 3 * (1 - t) ** 2 * t * c1 + 3 * (1 - t) * t * t * c2 + t ** 3 * ys[i + 1];
      assert.ok(v >= lo - 0.01 && v <= hi + 0.01, `between ${i} and ${i + 1}: ${v}`);
    }
  });
  const b = (down) => ({ up: 0, down });
  assert.strictEqual(average([b(0), b(0), b(4), b(0), b(8)], 'down'), 4, 'days before the first one do not count');
  assert.strictEqual(average([b(0), b(5)], 'down'), 0, 'one day is no average');
  assert.strictEqual(average([b(0), b(0)], 'down'), 0);
});

test('the last 24 hours, over midnight', async () => {
  const { lastHours } = await load();
  const hours = { '2026-12-26T15': { a: [1, 2] }, '2026-12-25T16': { a: [0, 7] }, '2026-12-25T15': { a: [0, 100] } };
  const h = lastHours(hours, new Date(2026, 11, 26, 15, 59));
  assert.deepStrictEqual([h.length, h[0].key, h[0].down, h[23].key, h[23].down], [24, '2026-12-25T16', 7, '2026-12-26T15', 2]);
  for (let d = 0; d < 365; d++) { // no hour twice, whatever the clocks do here
    const keys = lastHours({}, new Date(2026, 0, 1 + d, 12)).map((b) => b.key);
    assert.strictEqual(new Set(keys).size, keys.length);
  }
});

test('servers: the most used first, the rest in one line; a round top for the chart', async () => {
  const { topServers, scaleTop, sum } = await load();
  const servers = Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`s${i}`, { up: 0, down: i }]));
  const top = topServers({ servers });
  assert.strictEqual(top.length, 12);
  assert.deepStrictEqual([top[0].id, top[10].id, top[11]], ['s14', 's4', { id: '', up: 0, down: 3 + 2 + 1 }]);
  assert.deepStrictEqual(topServers(sum([])), []);
  const GB = 1024 ** 3;
  assert.deepStrictEqual([0, 1.5 * GB, 2.1 * GB, 799 * GB, 900 * GB].map((n) => scaleTop(n) / GB), [2 / 1024, 2, 3, 800, 2048]);
  for (let n = 1; n < 1e16; n *= 1.7) assert.ok(scaleTop(n) >= n && (scaleTop(n) <= n * 2.6 || n < 2e6), `${n}`);
});
