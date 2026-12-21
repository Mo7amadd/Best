'use strict';
// A core downloaded from Updates is used only while it is newer than the bundled one: after an app
// update that brings the same or a newer core, the old copy must not win any more.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('a downloaded core is used only while it is newer than the bundled one', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'best-old-'));
  const userData = path.join(root, 'data');
  const resources = path.join(root, 'app', 'resources');
  const savedRes = process.resourcesPath;
  const electronKey = require.resolve('electron');
  const savedElectron = require.cache[electronKey];
  const updaterKey = require.resolve('../electron/updater');
  const ext = process.platform === 'win32' ? '.exe' : '';
  const put = (dir, core, text) => {
    const f = path.join(dir, core, core + ext);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
    return f;
  };
  try {
    Object.defineProperty(process, 'resourcesPath', { value: resources, configurable: true, writable: true });
    require.cache[electronKey] = { id: electronKey, filename: electronKey, loaded: true, exports: { app: { isPackaged: true, getPath: () => userData, getVersion: () => '1.0.7' }, session: {}, net: {} } };
    delete require.cache[updaterKey];
    const { Updater, coreExe } = require('../electron/updater');
    const cores = path.join(resources, 'cores');
    const mine = path.join(userData, 'cores');
    const own = { xray: put(cores, 'xray', '26.11.9'), 'sing-box': put(cores, 'sing-box', '1.14.10') };
    const logs = [];
    const u = new Updater({ log: (m) => logs.push(m) });
    u.versionOf = async (_id, exe) => fs.readFileSync(exe, 'utf8').trim(); // the "programs" are text files here
    const use = async (core, version) => { const f = put(mine, core, version); await u.skipOldCopies(); return coreExe(core) === f; };

    assert.strictEqual(await use('sing-box', '1.14.9'), false, 'an older copy still wins (1.14.9 against 1.14.10)');
    assert.strictEqual(coreExe('sing-box'), own['sing-box']);
    assert.strictEqual(u.isCustom('singbox'), false, 'still marked as downloaded');
    assert.strictEqual(logs.length, 1);
    assert.ok(fs.existsSync(path.join(mine, 'sing-box', `sing-box${ext}`)), 'the copy must stay on the disk');
    assert.strictEqual(await use('sing-box', '1.14.10 '), false, 'the same version is not a newer copy');
    assert.strictEqual(await use('sing-box', '1.14.11  '), true, 'a newer copy is used');
    assert.strictEqual(u.isCustom('singbox'), true);
    assert.strictEqual(await use('xray', ''), true, 'a copy whose version is unknown is left alone');
    assert.strictEqual(await use('xray', '26.12.1'), true);
  } finally {
    Object.defineProperty(process, 'resourcesPath', { value: savedRes, configurable: true, writable: true });
    if (savedElectron) require.cache[electronKey] = savedElectron; else delete require.cache[electronKey];
    delete require.cache[updaterKey];
    fs.rmSync(root, { recursive: true, force: true });
  }
});
