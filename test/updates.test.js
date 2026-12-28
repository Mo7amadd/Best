'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { listAge } = require('../src/core/list-age');
const { notesFor } = require('../src/core/release-notes');

test('rule lists: renewed after a week, shown as an update only when that did not work for long', () => {
  assert.deepStrictEqual(listAge('202612240636', '202612281304'), { due: false, late: false });
  assert.deepStrictEqual(listAge('202612210636', '20261228130419'), { due: true, late: false });
  assert.deepStrictEqual(listAge('202612010636', '20261228130419'), { due: true, late: true });
  assert.deepStrictEqual(listAge('bundled', '20261228130419'), { due: true, late: false });
});

test('release notes: the part in the user language as plain blocks, nothing for a test version', () => {
  const body = '<details open>\n<summary><b>English</b></summary>\n\n**Which file?** Windows: Setup. Mac: the dmg.\n\n**Cores:**\n- Xray `26.12.22` is *new*, see [here](https://x.example)\n\n</details>\n<details>\n<summary><b>فارسی</b></summary>\n<div dir="rtl">\n\n**هسته‌ها:**\n- **تازه** <img src=x onerror=alert(1)>\n</div>\n</details>';
  assert.deepStrictEqual(notesFor(body, 'en'), [
    { kind: 'h', runs: [{ t: 'Cores' }] },
    { kind: 'li', runs: [{ t: 'Xray ' }, { t: '26.12.22', c: true }, { t: ' is new, see here' }] },
  ]);
  assert.deepStrictEqual(notesFor(body, 'fa'), [{ kind: 'h', runs: [{ t: 'هسته‌ها' }] }, { kind: 'li', runs: [{ t: 'تازه', b: true }] }]);
  assert.strictEqual(notesFor(body, 'ru')[0].runs[0].t, 'Cores'); // missing: English
  assert.deepStrictEqual(notesFor('**Full Changelog**: https://github.com/x/y', 'en'), []);
});
