'use strict';
// Android: a full Xray config (it can come from a subscription) keeps what reaches the server and
// loses everything that reads, writes or deletes files or listens on the phone.
const { test } = require('node:test');
const assert = require('node:assert');
const { buildAndroidSession, buildTestConfig } = require('../android/web/core/android-xray');
const { sanitizeSettings, sanitizeRouting } = require('../src/core/settings');

const settings = sanitizeSettings({});
const routing = sanitizeRouting({});
const F = '/data/data/com.best.client/files/x';
const server = (c) => ({ id: 'aaaaaaaaaaa1', protocol: 'custom', core: 'xray', config: JSON.stringify(c) });
const session = (c) => buildAndroidSession(server(c), settings, routing, { ctx: { servers: [], subs: [] } }).xray;
const tested = (c) => buildTestConfig(server(c), settings, {}, { servers: [], subs: [] }).config;
const vless = (tag, streamSettings) => ({ tag, protocol: 'vless', settings: { address: 'a.example.org', port: 443, id: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d', encryption: 'none' }, streamSettings });

test('files of the app and local listeners are out of reach', () => {
  const bad = {
    log: { loglevel: 'debug', access: F, error: F }, api: { tag: 'api', services: ['HandlerService'] }, metrics: { listen: '0.0.0.0:1' }, Reverse: { bridges: [] }, API: { listen: '0.0.0.0:2' },
    inbounds: [{ protocol: 'socks', listen: '0.0.0.0', port: 1080 }],
    outbounds: [
      vless('good', { network: 'raw', security: 'tls', tlsSettings: { serverName: 'a', masterKeyLog: F, certificates: [{ certificateFile: F, keyFile: F }] } }),
      vless('drive', { network: 'xdrive', xdriveSettings: { service: 'local', remoteFolder: F } }),
      { tag: 'loop', protocol: 'loopback', settings: { inboundTag: 'tun-in' } },
    ],
  };
  for (const c of [session(bad), tested(bad)]) {
    assert.ok(!JSON.stringify(c).includes(F));
    assert.deepStrictEqual(c.outbounds.map((o) => o.tag).filter((t) => ['good', 'drive', 'loop'].includes(t)), ['good']);
    for (const k of ['api', 'API', 'metrics', 'Reverse']) assert.ok(!(k in c), k);
    assert.ok(c.inbounds.every((i) => i.tag === 'tun-in'));
  }
  for (const f of [session, tested]) assert.throws(() => f({ outbounds: [bad.outbounds[1]] }), /CORE_CONFIG/);
});

test('servers, routing, DNS, balancers and older forms stay', () => {
  const c = {
    dns: { tag: 'dns-in', servers: ['1.1.1.1'] }, observatory: { subjectSelector: ['p'] }, fakedns: { ipPool: '198.18.0.0/15', poolSize: 100 },
    outbounds: [
      { tag: 'p1', protocol: 'vless', settings: { vnext: [{ address: 'b.example.org', port: 443, users: [{ id: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d', encryption: 'none' }] }] }, streamSettings: { network: 'ws' } },
      vless('p2', { network: 'xdrive', xdriveSettings: { service: 'db', endpoint: 'redis://a.example.org/0', secrets: ['x'] } }), { tag: 'direct', protocol: 'direct' }, { tag: 'block', protocol: 'blackhole' },
    ],
    routing: { balancers: [{ tag: 'b', selector: ['p'] }], rules: [{ type: 'field', inboundTag: ['dns-in'], outboundTag: 'direct' }, { type: 'field', ip: ['geoip:private'], outboundTag: 'direct' }, { type: 'field', network: 'tcp,udp', balancerTag: 'b' }] },
  };
  const s = session(c);
  assert.deepStrictEqual(s.outbounds.slice(0, 4).map((o) => [o.tag, o.protocol]), [['p1', 'vless'], ['p2', 'vless'], ['direct', 'freedom'], ['block', 'blackhole']]);
  assert.strictEqual(s.outbounds[0].settings.address, 'b.example.org');
  assert.deepStrictEqual([s.dns, s.observatory, s.fakedns, s.routing.balancers], [c.dns, c.observatory, c.fakedns, c.routing.balancers]);
  assert.deepStrictEqual(s.routing.rules.slice(-3), c.routing.rules);
});
