const test = require('node:test');
const assert = require('node:assert');
const { sanitizeSettings } = require('../src/core/settings');

const load = () => import('../renderer/columns.js');
const COLS = ['name', 'address', 'port', 'protocol', 'delay', 'speed'];
const START = [400, 220, 56, 300, 150, 100];
const sum = (a) => a.reduce((x, y) => x + y, 0);

test('columns: an edge moves only what is behind it, and the whole width stays', async () => {
  const { moveEdge } = await load();
  assert.deepStrictEqual(moveEdge(COLS, START, 0, -100), [300, 320, 56, 300, 150, 100]);
  assert.deepStrictEqual(moveEdge(COLS, START, 0, 60), [460, 160, 56, 300, 150, 100]);
  // more than the next column can give: the ones after it give the rest (the port has nothing to give)
  assert.deepStrictEqual(moveEdge(COLS, START, 0, 200), [600, 80, 56, 240, 150, 100]);
  // never narrower than their content, however far the mouse goes
  assert.deepStrictEqual(moveEdge(COLS, START, 0, 5000), [780, 80, 56, 80, 150, 80]);
  assert.deepStrictEqual(moveEdge(COLS, START, 0, -5000), [110, 510, 56, 300, 150, 100]);
  for (const dx of [-5000, -7, 0, 33, 5000]) for (let i = 0; i < COLS.length - 1; i++) assert.strictEqual(Math.round(sum(moveEdge(COLS, START, i, dx))), sum(START));
});

test('columns: the shares keep the proportions and the weight against a column shown later', async () => {
  const { sharesOf, columnTemplate } = await load();
  const w = sharesOf(COLS, START, {});
  assert.ok(Math.abs(w.name / w.address - 400 / 220) < 0.01);
  assert.ok(Math.abs(sum(Object.values(w)) - (2.2 + 1.2 + 0.3 + 1.7 + 0.7 + 0.5)) < 0.01);
  assert.match(columnTemplate(['num', 'name', 'udp'], w, '3ch'), /^3ch minmax\(110px, [\d.]+fr\) minmax\(70px, 0\.4fr\)$/);
  assert.strictEqual(columnTemplate(['name', 'port'], {}, ''), 'minmax(170px, 2.2fr) minmax(56px, 0.3fr)');
});

test('columns: saved widths are checked', () => {
  assert.deepStrictEqual(sanitizeSettings({}).colWidths, {});
  assert.deepStrictEqual(sanitizeSettings({ colWidths: { name: 3.5, address: '1.2', port: -1, delay: 'x', speed: 1e9, evil: 2 } }).colWidths, { name: 3.5, address: 1.2 });
  assert.deepStrictEqual(sanitizeSettings({ colWidths: 'x' }).colWidths, {});
});
