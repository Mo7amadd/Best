'use strict';
// Rules for chosen programs: also with TUN on, where the cores themselves only see the TUN front-end.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const net = require('net');
const http = require('http');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { splitPrograms, addProgramPorts, programRoutes } = require('../src/core/app-rules');
const { buildXrayConfig } = require('../src/core/xray-config');
const { buildSingBoxConfig, buildTunConfig } = require('../src/core/singbox-config');
const { buildMihomoConfig } = require('../src/core/mihomo-config');
const { normalizeServer } = require('../src/core/links');
const { DEFAULT_SETTINGS } = require('../src/core/settings');
const { sanitizeRouting, effectiveRouting, sanitizeRule } = require('../src/core/routing');

const server = normalizeServer({ protocol: 'trojan', address: '127.0.0.1', port: 9, password: 'x', tls: 'tls', sni: 'a.example' });
const routingOf = (rules) => effectiveRouting(sanitizeRouting({ activeId: 'p-test', profiles: [{ id: 'p-test', name: 'T', base: 'global', blockAds: false, rules }] }));
const RULES = [
  { outbound: 'direct', process: ['steam.exe', 'EA Desktop.exe'] },
  { outbound: 'block', process: ['chat.exe'], port: ['443'] },
  { outbound: 'proxy', process: ['chat.exe', 'web.exe'] },
];

test('a program name may contain spaces, never a path', () => {
  assert.deepStrictEqual(sanitizeRule({ outbound: 'direct', process: ['EA Desktop.exe', 'C:\\x\\y.exe', 'a/b', 'a"b.exe', ' Telegram.exe '] }).process, ['EA Desktop.exe', 'Telegram.exe']);
});

test('programs of the same rules share a port; none without such rules', () => {
  const lists = [['steam.exe', 'EA Desktop.exe'], ['chat.exe'], ['web.exe']];
  assert.deepStrictEqual(splitPrograms(buildXrayConfig(server, DEFAULT_SETTINGS, routingOf(RULES)), 'xray'), lists);
  assert.deepStrictEqual(splitPrograms(buildSingBoxConfig(server, DEFAULT_SETTINGS, routingOf(RULES)), 'sing-box'), lists);
  assert.deepStrictEqual(splitPrograms(buildMihomoConfig(server, DEFAULT_SETTINGS, routingOf(RULES)), 'mihomo'), lists);
  const plain = buildXrayConfig(server, DEFAULT_SETTINGS, routingOf([{ outbound: 'direct', domain: ['a.example'] }]));
  assert.deepStrictEqual(splitPrograms(plain, 'xray'), []);
  assert.strictEqual(addProgramPorts(plain, 'xray', []), plain);
});

const APPS = [{ process: ['steam.exe', 'EA Desktop.exe'], port: 4001 }, { process: ['chat.exe'], port: 4002 }, { process: ['web.exe'], port: 4003 }];

test('each rule keeps its place and its other conditions', () => {
  const x = addProgramPorts(buildXrayConfig(server, DEFAULT_SETTINGS, routingOf(RULES)), 'xray', APPS);
  const at = x.routing.rules.findIndex((r) => r.process);
  assert.deepStrictEqual(x.routing.rules.slice(at, at + 6).map((r) => [r.process || r.inboundTag, r.port, r.outboundTag]), [
    [['steam.exe', 'EA Desktop.exe'], undefined, 'direct'], [['app-0'], undefined, 'direct'],
    [['chat.exe'], '443', 'block'], [['app-1'], '443', 'block'],
    [['chat.exe', 'web.exe'], undefined, 'proxy'], [['app-1', 'app-2'], undefined, 'proxy']]);
  assert.ok(x.inbounds.filter((i) => /^app-/.test(i.tag)).every((i) => i.listen === '127.0.0.1' && i.settings.udp));

  const s = addProgramPorts(buildSingBoxConfig(server, DEFAULT_SETTINGS, routingOf(RULES)), 'sing-box', APPS);
  assert.deepStrictEqual(s.route.rules.filter((r) => r.inbound).map((r) => [r.inbound, r.port, r.outbound || r.action]), [[['app-0'], undefined, 'direct'], [['app-1'], [443], 'reject'], [['app-1', 'app-2'], undefined, 'proxy']]);

  const m = addProgramPorts(buildMihomoConfig(server, DEFAULT_SETTINGS, routingOf(RULES)), 'mihomo', APPS);
  assert.deepStrictEqual(m.rules.slice(0, 9), [
    'PROCESS-NAME,steam.exe,DIRECT', 'IN-NAME,app-0,DIRECT', 'PROCESS-NAME,EA Desktop.exe,DIRECT', 'IN-NAME,app-0,DIRECT',
    'AND,((DST-PORT,443),(OR,((PROCESS-NAME,chat.exe),(IN-NAME,app-1)))),REJECT',
    'PROCESS-NAME,chat.exe,proxy', 'IN-NAME,app-1,proxy', 'PROCESS-NAME,web.exe,proxy', 'IN-NAME,app-2,proxy']);
  assert.deepStrictEqual(m.listeners.map((l) => l.name), ['app-0', 'app-1', 'app-2']);
});

test('TUN hands those programs to their ports: any letter case, whole names only, not for the local network', () => {
  const c = buildTunConfig({ ...DEFAULT_SETTINGS, tunFakeIp: true, tunApps: APPS });
  const re = new RegExp(programRoutes(APPS).rules[0].process_path_regex[0].replace('(?i)', ''), 'i');
  assert.ok(re.test('C:\\Games\\Steam\\Steam.exe') && re.test('D:\\EA Desktop.exe'));
  assert.ok(!re.test('C:\\notsteam.exe') && !re.test('C:\\steam.exe\\other.exe') && !re.test('C:\\steamXexe'));
  const bare = new RegExp(programRoutes([{ process: ['Telegram'], port: 1 }]).rules[0].process_path_regex[0].replace('(?i)', ''), 'i');
  assert.ok(bare.test('C:\\T\\telegram.exe') && bare.test('/Applications/Telegram.app/Contents/MacOS/Telegram'));
  const rules = c.route.rules;
  const lan = rules.findIndex((r) => r.ip_is_private);
  const own = rules.map((r, i) => (/^app-/.test(r.outbound || '') ? i : -1)).filter((i) => i >= 0);
  assert.strictEqual(own.length, 6);
  for (const i of own) assert.ok(i > lan || rules[i].ip_cidr, 'only made-up addresses are taken before the local network');
  assert.strictEqual(buildTunConfig(DEFAULT_SETTINGS).outbounds.length, 2, 'nothing extra without such rules');
});

// ------------------------------------------------------------------ with the real cores
const CORES = path.join(__dirname, '..', 'resources', 'cores');
const CURL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'curl.exe');
const live = process.platform === 'win32' && fs.existsSync(path.join(CORES, 'xray', 'xray.exe')) && fs.existsSync(CURL);

const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
async function opened(port, proc) {
  for (let i = 0; i < 60; i++) {
    if (proc.exitCode !== null) break;
    if (await new Promise((r) => { const s = net.connect(port, '127.0.0.1', () => { s.destroy(); r(true); }).on('error', () => r(false)); })) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail('the core did not start');
}

for (const core of ['xray', 'sing-box']) {
  test(`${core}: programs behind TUN follow their own rules`, { skip: !live }, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'best-apps-'));
    const procs = [];
    const web = http.createServer((q, s) => s.end('ok'));
    t.after(async () => {
      web.close();
      await Promise.all(procs.map((p) => new Promise((r) => { p.once('exit', r); if (!p.kill()) r(); })));
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    });
    const webPort = await new Promise((r) => web.listen(0, '127.0.0.1', () => r(web.address().port)));
    const run = async (name, args, config, ports) => {
      const p = spawn(path.join(CORES, name, `${name}.exe`), args, { stdio: ['pipe', 'ignore', 'ignore'], cwd: dir, windowsHide: true, env: { ...process.env, XRAY_LOCATION_ASSET: path.join(CORES, 'xray') } });
      procs.push(p);
      p.stdin.end(JSON.stringify(config));
      for (const port of ports) await opened(port, p);
    };
    for (const n of ['My Tool.exe', 'other.exe']) fs.copyFileSync(CURL, path.join(dir, n));
    // Without its rule the first would go to the server (a closed port), or the second reach the page.
    const settings = { ...DEFAULT_SETTINGS, socksPort: await freePort(), httpPort: await freePort(), hostsMap: { 'app.test': ['127.0.0.1'] } };
    const routing = routingOf([{ outbound: 'direct', process: ['My Tool.exe'] }, { outbound: 'block', process: ['other.exe'] }]);
    const config = core === 'xray' ? buildXrayConfig(server, settings, routing) : buildSingBoxConfig(server, settings, routing);
    const apps = [];
    for (const process of splitPrograms(config, core)) apps.push({ process, port: await freePort() });
    addProgramPorts(config, core, apps);
    if (core === 'xray') config.outbounds.find((o) => o.tag === 'direct').settings = { firewall: [{ action: 'allow' }] };
    await run(core, core === 'xray' ? ['run', '-c', 'stdin:'] : ['run', '-c', 'stdin', '-D', dir], config, [settings.socksPort, ...apps.map((a) => a.port)]);
    // The TUN front-end as it is, only entered through a port instead of a network adapter.
    const front = buildTunConfig({ ...settings, hostsMap: {}, tunApps: apps });
    const entry = await freePort();
    front.inbounds = [{ type: 'socks', tag: 'tun-in', listen: '127.0.0.1', listen_port: entry }];
    await run('sing-box', ['run', '-c', 'stdin', '-D', dir], front, [entry]);
    const get = (name) => new Promise((r) => execFile(path.join(dir, name), ['-s', '-m', '5', '-x', `socks5h://127.0.0.1:${entry}`, `http://app.test:${webPort}/`], { windowsHide: true }, (e, out) => r(out)));
    const [mine, other] = await Promise.all([get('My Tool.exe'), get('other.exe')]);
    assert.strictEqual(mine, 'ok');
    assert.strictEqual(other, '');
  });
}
