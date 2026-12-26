'use strict';
// The list of open programs a rule can be made for.
const test = require('node:test');
const assert = require('node:assert');
const { windowsPrograms, macPrograms, listPrograms } = require('../electron/programs');
const { sanitizeRule } = require('../src/core/routing');

const row = (path, about, company, window = false) => ({ path, file: path ? path.split('\\').pop() : '', about, company, window });

test('Windows: parts of one program together, open windows first, Windows itself and Best left out', () => {
  const list = windowsPrograms([
    row('C:\\Windows\\System32\\svchost.exe', 'Host', 'Microsoft Corporation'),
    row('C:\\Steam\\bin\\cef\\steamwebhelper.exe', 'Steam Client WebHelper', 'Valve', true),
    row('C:\\Steam\\bin\\cef\\steamwebhelper.exe', 'Steam Client WebHelper', 'Valve'),
    row('C:\\Steam\\steam.exe', 'Steam', 'Valve'),
    row('C:\\Steam\\steamapps\\common\\G\\game.exe', 'Game', 'Studio'),
    row('C:\\Steam2\\tool.exe', 'Tool', 'Valve'),
    row('C:\\Best\\Best.exe', 'Best', 'Best', true),
    row('C:\\a\\node.exe', '', ''), row('D:\\b\\node.exe', '', ''),
    { path: null, file: 'Admin.exe', window: true, company: null, about: null },
  ], { windir: 'C:\\WINDOWS', skip: ['c:\\best\\best.exe'] });
  assert.deepStrictEqual(list.map((p) => [p.name, p.files, p.window]), [
    ['Admin', ['Admin.exe'], true], ['Steam', ['steam.exe', 'steamwebhelper.exe'], true],
    ['Game', ['game.exe'], false], ['node', ['node.exe'], false], ['Tool', ['tool.exe'], false]]);
});

test('macOS: apps with their helpers, without the system parts and Best', () => {
  const B = '/Applications/Google Chrome.app/Contents';
  const list = macPrograms([`${B}/MacOS/Google Chrome`, `${B}/Frameworks/X.framework/Helpers/Google Chrome Helper.app/Contents/MacOS/Google Chrome Helper`,
    '/System/Library/CoreServices/Dock.app/Contents/MacOS/Dock', '/usr/sbin/cupsd', '/Applications/Best.app/Contents/MacOS/Best', '/Applications/Best.app/Contents/Frameworks/Best Helper.app/Contents/MacOS/Best Helper'],
  { skip: ['/Applications/Best.app/Contents/MacOS/Best'] });
  assert.deepStrictEqual(list.map((p) => [p.name, p.files, p.path]), [['Google Chrome', ['Google Chrome', 'Google Chrome Helper'], '/Applications/Google Chrome.app']]);
});

test('on this computer: every name can be saved in a rule', async () => {
  const names = (await listPrograms([])).flatMap((p) => p.files).slice(0, 200);
  if (process.platform === 'win32') assert.ok(names.length, 'nothing is open?');
  if (names.length) assert.strictEqual(sanitizeRule({ outbound: 'direct', process: names }).process.length, names.length);
});
