'use strict';
// "Undo" after deleting servers (electron/undo.js)
const test = require('node:test');
const assert = require('node:assert');
const { restoreRemoved } = require('../electron/undo');

const list = (ids) => [...ids].map((id) => ({ id }));
const back = (before, removed, now) => restoreRemoved(list(before), [...removed], list(now)).map((s) => s.id).join('');

test('deleted servers come back to their own places', () => {
  assert.strictEqual(back('abcdef', 'abdf', 'ce'), 'abcdef');
  assert.strictEqual(back('abc', 'abc', ''), 'abc');
});

test('changes made meanwhile stay, and nothing comes back twice', () => {
  assert.strictEqual(back('abcd', 'bc', 'dax'), 'dabcx');
  assert.strictEqual(back('abcd', 'bc', 'acd'), 'abcd');
});
