'use strict';
// The leak test: what each combination of addresses and DNS answers means.
const test = require('node:test');
const assert = require('node:assert');
const dgram = require('dgram');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const { leakTest, askDns, readAddress, whose, TRACE_V6 } = require('../electron/leaktest');
const { buildTunConfig, LEAK_ANSWER } = require('../src/core/singbox-config');
const { DEFAULT_SETTINGS } = require('../src/core/settings');

const EXIT = { ip: '116.203.10.5', cc: 'de' };
const HOME = { ip: '5.112.33.7', cc: 'ir' };
const HOME6 = { ip: '2a01:5ec0:1::9', cc: 'ir' };
/** seen: what each way gets; `way6` for the IPv6 page. */
const run = (tun, seen, names = 'tunnel') => leakTest({ tun, url: 'u', dnsAnswer: async () => names, ask: async (way, url) => seen[url === TRACE_V6 ? `${way}6` : way] || null });
const states = (r) => [r.verdict, ...r.rows.map((x) => `${x.text}:${x.state}`)];

test('TUN: everything through the server, IPv6 closed or through it as well', async () => {
  assert.deepStrictEqual(states(await run(true, { server: EXIT, own: HOME, plain: EXIT })), ['safe', 'ip_changed:ok', 'apps_server:ok', 'dns_tunnel:ok', 'ipv6_none:ok']);
  assert.deepStrictEqual(states(await run(true, { server: EXIT, own: HOME, plain: { ip: '116.203.99.1', cc: 'de' }, plain6: { ip: '2a01:4f8::1', cc: 'de' }, own6: HOME6 })), ['safe', 'ip_changed:ok', 'apps_server:ok', 'dns_tunnel:ok', 'ipv6_server:ok']);
});

test('TUN: each leak alone is found', async () => {
  const good = { server: EXIT, own: HOME, plain: EXIT };
  assert.deepStrictEqual(states(await run(true, { ...good, plain: { ip: '5.112.200.1', cc: 'ir' } })).slice(0, 3), ['leak', 'ip_changed:ok', 'apps_own:bad']);
  assert.ok(states(await run(true, good, 'outside')).includes('dns_outside:bad'));
  assert.deepStrictEqual(states(await run(true, { ...good, own6: HOME6, plain6: { ...HOME6, ip: '2a01:5ec0:77::1' } })).filter((x) => /leak|ipv6/.test(x)), ['leak', 'ipv6_own:bad']);
  assert.deepStrictEqual(states(await run(true, { server: HOME, own: HOME, plain: HOME })), ['leak', 'ip_same:bad']);
});

test('a missing answer is never called safe', async () => {
  assert.deepStrictEqual(states(await run(true, {})), ['unknown', 'ip_none:unknown']);
  assert.strictEqual((await run(true, { server: EXIT, own: HOME })).verdict, 'unknown');
  assert.strictEqual((await run(true, { server: EXIT, own: HOME, plain: EXIT }, 'unknown')).verdict, 'unknown');
  assert.deepStrictEqual(states(await run(true, { server: EXIT, plain: EXIT })).slice(0, 2), ['safe', 'ip_exit:ok']);
});

test('system proxy only: the browser is judged, other programs are named', async () => {
  assert.deepStrictEqual(states(await run(false, { server: EXIT, plain: HOME, system: EXIT })), ['part', 'ip_changed:ok', 'web_server:ok', 'others_v4:warn']);
  assert.deepStrictEqual(states(await run(false, { server: EXIT, plain: HOME, plain6: HOME6, system: HOME })), ['leak', 'ip_changed:ok', 'web_own:bad', 'others_v6:warn']);
});

test('whose address: network first, then country; the same country says nothing', () => {
  assert.strictEqual(whose({ ip: '9.9.9.9', cc: 'fr' }, EXIT, [HOME]), 'server');
  assert.strictEqual(whose({ ip: '9.9.9.9', cc: 'ir' }, EXIT, [HOME]), 'own');
  assert.strictEqual(whose({ ip: '9.9.9.9', cc: 'ir' }, { ip: '1.2.3.4', cc: 'ir' }, [HOME]), 'unknown');
  assert.strictEqual(whose({ ip: '9.9.9.9', cc: 'fr' }, EXIT, []), 'unknown');
  assert.strictEqual(whose({ ip: '9.9.9.9', cc: '' }, EXIT, [HOME]), 'unknown');
});

test('address answers: trace lines and JSON', () => {
  assert.deepStrictEqual(readAddress('fl=1\nip=1.2.3.4\nloc=DE\n'), { ip: '1.2.3.4', cc: 'de' });
  assert.deepStrictEqual(readAddress('{"query":"2a01::1","countryCode":"NL"}'), { ip: '2a01::1', cc: 'nl' });
  assert.throws(() => readAddress('<html>'));
});

const lookup = async () => { throw new Error('not asked here'); }; // the computer's own resolver

/** A DNS server that answers every question with `rcode` and, for 0, with `ip`; or not at all. */
async function dnsServer(t, { ip, rcode = 0, silent }) {
  const s = dgram.createSocket('udp4');
  s.on('message', (q, from) => {
    if (silent) return;
    const end = q.indexOf(0, 12) + 5;
    const head = Buffer.from([q[0], q[1], 0x81, 0x80 | rcode, 0, 1, 0, ip ? 1 : 0, 0, 0, 0, 0]);
    const answer = ip ? Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 5, 0, 4, ...ip.split('.').map(Number)]) : Buffer.alloc(0);
    s.send(Buffer.concat([head, q.subarray(12, end), answer]), from.port, from.address);
  });
  await new Promise((r) => s.bind(0, '127.0.0.1', r));
  t.after(() => s.close());
  return `127.0.0.1:${s.address().port}`;
}

test('DNS: one server reached outside is enough; a silent one is not a leak', async (t) => {
  const ours = await dnsServer(t, { ip: LEAK_ANSWER });
  const isp = await dnsServer(t, { rcode: 3 });
  const hijack = await dnsServer(t, { ip: '10.10.34.34' });
  const silent = await dnsServer(t, { silent: true });
  const ask = (...servers) => askDns({ servers, lookup, timeout: 400 });
  assert.deepStrictEqual(await Promise.all([ask(ours), ask(ours, silent), ask(ours, isp), ask(ours, hijack), ask(silent)]), ['tunnel', 'tunnel', 'outside', 'outside', 'unknown']);
});

const SINGBOX = path.join(__dirname, '..', 'resources', 'cores', 'sing-box', process.platform === 'win32' ? 'sing-box.exe' : 'sing-box');
for (const tunFakeIp of [false, true]) {
  test(`the TUN front-end itself answers the question (FakeIP ${tunFakeIp ? 'on' : 'off'})`, { skip: !fs.existsSync(SINGBOX) }, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'best-leak-'));
    const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
    const config = buildTunConfig({ ...DEFAULT_SETTINGS, tunFakeIp });
    config.inbounds = [{ type: 'direct', tag: 'tun-in', listen: '127.0.0.1', listen_port: port }];
    const p = spawn(SINGBOX, ['run', '-c', 'stdin', '-D', dir], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    t.after(async () => { await new Promise((r) => { p.once('exit', r); if (!p.kill()) r(); }); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
    p.stdin.end(JSON.stringify(config));
    let got = 'unknown';
    for (let i = 0; i < 50 && got === 'unknown'; i++) { // until sing-box has started
      await new Promise((r) => setTimeout(r, 100));
      got = await askDns({ servers: [`127.0.0.1:${port}`], lookup, timeout: 400 });
    }
    assert.strictEqual(got, 'tunnel');
  });
}
