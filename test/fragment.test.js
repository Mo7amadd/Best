'use strict';
// TLS fragment (Settings) is a finalmask of the server's own connection. Its older place, a freedom
// outbound the server dialed through, is deprecated in Xray 26.12.22.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { buildXrayConfig, buildXrayTestConfig, proxyOutbound } = require('../src/core/xray-config');
const { buildComposite } = require('../src/core/group');
const { applyBinding } = require('../src/core/bind');
const { normalizeServer } = require('../src/core/links');
const { DEFAULT_SETTINGS } = require('../src/core/settings');
const { sanitizeRouting, effectiveRouting } = require('../src/core/routing');

const ID = 'b831381d-6324-4d53-ad4f-8cda48b30811';
const on = { ...DEFAULT_SETTINGS, fragment: true, fragmentPackets: 'tlshello', fragmentLength: '40-60', fragmentInterval: '1-2' };
const routing = effectiveRouting(sanitizeRouting({}));
const server = (more) => normalizeServer({ protocol: 'vless', address: 'a.example', port: 443, uuid: ID, tls: 'tls', ...more });
const mask = { type: 'fragment', settings: { packets: 'tlshello', length: '40-60', delay: '1-2' } };
const tcp = (o) => (o.streamSettings && o.streamSettings.finalmask ? o.streamSettings.finalmask.tcp : undefined);
const byTag = (c, tag) => c.outbounds.find((o) => o.tag === tag);

test('fragment is a mask of the TLS connection, without an outbound of its own', () => {
  for (const c of [buildXrayConfig(server(), on, routing, {}), buildXrayTestConfig([server()], on, 40000)]) {
    const o = c.outbounds.find((x) => x.protocol === 'vless');
    assert.deepStrictEqual(tcp(o), [mask]);
    assert.ok(!o.streamSettings.sockopt || !o.streamSettings.sockopt.dialerProxy);
    assert.ok(!c.outbounds.some((x) => x.settings && x.settings.fragment), 'the deprecated freedom fragment is left');
  }
  assert.strictEqual(tcp(proxyOutbound(server(), DEFAULT_SETTINGS)), undefined, 'off');
  assert.strictEqual(tcp(proxyOutbound(server({ tls: '' }), on)), undefined, 'no TLS');
  assert.strictEqual(tcp(proxyOutbound(server({ tls: 'reality', publicKey: 'x'.repeat(43), sni: 'b.example' }), on)), undefined, 'REALITY');
});

test('masks of the link stay: its own fragment wins, others come first', () => {
  const own = { type: 'fragment', settings: { packets: '1-3', length: '5-10', delay: '1' } };
  assert.deepStrictEqual(tcp(proxyOutbound(server({ finalmask: JSON.stringify({ tcp: [own] }) }), on)), [own]);
  const other = { type: 'header-custom', settings: {} };
  assert.deepStrictEqual(tcp(proxyOutbound(server({ finalmask: JSON.stringify({ tcp: [other] }) }), on)), [other, mask]);
});

test('in a chain only the front is fragmented; a chosen network card is still used', () => {
  const plan = { core: 'xray', main: server(), front: server({ address: 'front.example' }), strategy: 'leastPing' };
  const c = buildComposite(plan, on, routing, {});
  assert.deepStrictEqual(tcp(byTag(c, 'f-0')), [mask]);
  assert.strictEqual(tcp(byTag(c, 'proxy')), undefined);
  assert.strictEqual(byTag(c, 'proxy').streamSettings.sockopt.dialerProxy, 'f-0');
  const g = buildComposite({ core: 'xray', members: [server(), server({ address: 'c.example' })], strategy: 'leastPing' }, on, routing, {});
  assert.deepStrictEqual(['m-0', 'm-1'].map((t) => tcp(byTag(g, t))), [[mask], [mask]]);
  const b = applyBinding(buildXrayConfig(server(), on, routing, {}), 'xray', { ...on, bindInterface: 'eth9' });
  assert.strictEqual(byTag(b, 'proxy').streamSettings.sockopt.interface, 'eth9');
});

// On the wire: Xray cuts the TLS hello into several records (skipped where the core is not in the project).
const XRAY = path.join(__dirname, '..', 'resources', 'cores', 'xray', process.platform === 'win32' ? 'xray.exe' : 'xray');
const listen = (srv) => new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(srv.address().port)));
async function helloRecords(settings, dir) {
  let seen = Buffer.alloc(0); let got;
  const first = new Promise((resolve) => { got = resolve; });
  const srv = net.createServer((c) => { c.on('error', () => {}); c.on('data', (d) => { seen = Buffer.concat([seen, d]); setTimeout(got, 400); }); });
  const free = net.createServer(); const socks = await listen(free);
  const port = await listen(srv); // before the other one is given back, so it cannot be the same
  await new Promise((r) => free.close(r));
  const c = buildXrayTestConfig([server({ address: '127.0.0.1', port, sni: 'a.example' })], settings, socks);
  const file = path.join(dir, `${socks}.json`); fs.writeFileSync(file, JSON.stringify(c));
  const p = spawn(XRAY, ['run', '-c', file], { cwd: path.dirname(XRAY), stdio: 'ignore' });
  try {
    for (let i = 0; i < 40 && !seen.length; i++) {
      const s = net.connect(socks, '127.0.0.1'); s.on('error', () => {});
      s.on('connect', () => s.write(c.inbounds[0].protocol === 'socks' ? Buffer.from([5, 1, 0]) : 'CONNECT b.example:443 HTTP/1.1\r\nHost: b.example:443\r\n\r\n'));
      s.once('data', () => { if (c.inbounds[0].protocol === 'socks') s.write(Buffer.concat([Buffer.from([5, 1, 0, 1, 1, 2, 3, 4, 1, 187])])); s.write('hello'); });
      await Promise.race([first, new Promise((r) => setTimeout(r, 250))]);
      s.destroy();
    }
    assert.ok(seen.length, 'nothing came through Xray');
    await first;
  } finally { p.kill(); srv.close(); }
  const sizes = [];
  for (let i = 0; i + 5 <= seen.length && seen[i] === 22; i += 5 + seen.readUInt16BE(i + 3)) sizes.push(seen.readUInt16BE(i + 3));
  return sizes;
}
test('Xray sends the hello in pieces of the chosen size', { skip: !fs.existsSync(XRAY) && 'no Xray core here', timeout: 20000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'best-fragment-'));
  try {
    const [cut, whole] = await Promise.all([helloRecords(on, dir), helloRecords(DEFAULT_SETTINGS, dir)]);
    assert.ok(whole[0] > 200, `without fragment: ${whole}`);
    assert.ok(cut.length > 5 && cut.slice(0, 5).every((n) => n >= 40 && n <= 60), `with fragment: ${cut}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
