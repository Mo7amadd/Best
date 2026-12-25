'use strict';
// Xray only reads (since 26.12.22) the flat outbound form (address, port and the user's fields side
// by side): Best must build that, and turn old nested JSON configs ("vnext" / "servers") into it.
const test = require('node:test');
const assert = require('node:assert');
const { buildXrayTestConfig, proxyOutbound } = require('../src/core/xray-config');
const { normalizeServer, parseLink } = require('../src/core/links');
const { DEFAULT_SETTINGS } = require('../src/core/settings');
const { flatXrayOutbound, sanitizeConfig, hardenRaw, withOwnInbounds } = require('../src/core/custom');

const ID = 'b831381d-6324-4d53-ad4f-8cda48b30811';

test('built outbounds use the flat form for every protocol', () => {
  const list = [
    { protocol: 'vless', address: 'a.example', port: 1, uuid: ID, flow: 'xtls-rprx-vision', tls: 'tls' },
    { protocol: 'vmess', address: 'b.example', port: 2, uuid: ID },
    { protocol: 'trojan', address: 'c.example', port: 3, password: 'pw', tls: 'tls' },
    { protocol: 'shadowsocks', address: 'd.example', port: 4, cipher: 'aes-128-gcm', password: 'pw' },
    { protocol: 'socks', address: 'e.example', port: 5, username: 'u', password: 'p' },
    { protocol: 'http', address: 'f.example', port: 6 },
  ].map((s) => normalizeServer(s));
  const c = buildXrayTestConfig(list, DEFAULT_SETTINGS, 40000);
  const got = Object.fromEntries(c.outbounds.filter((o) => o.settings && o.settings.address).map((o) => [o.protocol, o.settings]));
  assert.ok(!c.outbounds.some((o) => o.settings && (o.settings.vnext || o.settings.servers)), 'a nested list is left');
  assert.deepStrictEqual(got.vless, { address: 'a.example', port: 1, id: ID, encryption: 'none', flow: 'xtls-rprx-vision' });
  assert.deepStrictEqual(got.vmess, { address: 'b.example', port: 2, id: ID, security: 'auto' });
  assert.deepStrictEqual(got.trojan, { address: 'c.example', port: 3, password: 'pw' });
  assert.deepStrictEqual(got.shadowsocks, { address: 'd.example', port: 4, method: 'aes-128-gcm', password: 'pw' });
  assert.deepStrictEqual(got.socks, { address: 'e.example', port: 5, user: 'u', pass: 'p' });
  assert.deepStrictEqual(got.http, { address: 'f.example', port: 6 });
});

test('old nested JSON outbounds become flat (custom servers and JSON subscriptions)', () => {
  const vless = { protocol: 'vless', tag: 'proxy', settings: { vnext: [{ address: 'a.example', port: 443, users: [{ id: ID, encryption: 'none', flow: 'xtls-rprx-vision', level: 0 }] }] } };
  assert.deepStrictEqual(flatXrayOutbound(vless).settings, { address: 'a.example', port: 443, id: ID, encryption: 'none', flow: 'xtls-rprx-vision', level: 0 });
  const socks = { protocol: 'socks', settings: { servers: [{ address: 'b.example', port: 1080, users: [{ user: 'u', pass: 'p' }] }] } };
  assert.deepStrictEqual(flatXrayOutbound(socks).settings, { address: 'b.example', port: 1080, user: 'u', pass: 'p' });
  const ss = { protocol: 'shadowsocks', settings: { servers: [{ address: 'c.example', port: 8388, method: 'aes-128-gcm', password: 'pw', uot: true }] } };
  assert.deepStrictEqual(flatXrayOutbound(ss).settings, { address: 'c.example', port: 8388, method: 'aes-128-gcm', password: 'pw', uot: true });
  // Go reads keys in any letter case
  const odd = { protocol: 'trojan', settings: { Servers: [{ Address: 'd.example', Port: 443, Password: 'pw' }] } };
  assert.deepStrictEqual(flatXrayOutbound(odd).settings, { Address: 'd.example', Port: 443, Password: 'pw' });
  // already flat: the nested list was never read, so it is only dropped
  const both = { protocol: 'vmess', settings: { address: 'e.example', port: 1, id: ID, vnext: [{ address: 'x', port: 2, users: [{ id: ID }] }] } };
  assert.deepStrictEqual(flatXrayOutbound(both).settings, { address: 'e.example', port: 1, id: ID });
  // what Xray refuses anyway is left for its own message
  const two = { protocol: 'vless', settings: { vnext: [{ address: 'a', port: 1, users: [{ id: ID }] }, { address: 'b', port: 2, users: [{ id: ID }] }] } };
  assert.strictEqual(flatXrayOutbound(two), two);
  const noUser = { protocol: 'vmess', settings: { vnext: [{ address: 'a', port: 1, users: [] }] } };
  assert.strictEqual(flatXrayOutbound(noUser), noUser);
  const freedom = { protocol: 'freedom', settings: { domainStrategy: 'UseIP' } };
  assert.strictEqual(flatXrayOutbound(freedom), freedom);
});

test('both ways a JSON config is run convert its outbounds', () => {
  const cfg = { inbounds: [{ protocol: 'socks', port: 1080 }], outbounds: [{ tag: 'proxy', protocol: 'vless', settings: { vnext: [{ address: 'a.example', port: 443, users: [{ id: ID, encryption: 'none' }] }] } }, { tag: 'direct', protocol: 'freedom' }] };
  for (const out of [sanitizeConfig(cfg, 'xray'), hardenRaw(cfg, 'xray')]) {
    assert.deepStrictEqual(out.outbounds[0].settings, { address: 'a.example', port: 443, id: ID, encryption: 'none' });
    assert.strictEqual(out.outbounds[1].protocol, 'freedom');
  }
});

test('Mux reaches both older and newer Xray (settings.multiplex since 26.12.22)', () => {
  const st = { ...DEFAULT_SETTINGS, mux: true, muxConcurrency: 16 };
  const out = (link) => proxyOutbound(parseLink(link), st);
  const vless = out(`vless://${ID}@a.example:443?security=tls&type=ws#a`);
  assert.deepStrictEqual([vless.mux, vless.settings.multiplex], [{ enabled: true, concurrency: 16 }, { maxInnerConns: 16 }]);
  assert.strictEqual(out('trojan://pw@a.example:443#a').settings.multiplex, undefined);
  assert.strictEqual(out(`vless://${ID}@a.example:443?security=tls&type=tcp&flow=xtls-rprx-vision#a`).settings.multiplex, undefined);
  const multiplex = (mux, extra = {}) => flatXrayOutbound({ protocol: 'vless', settings: { address: 'a.example', port: 443, id: ID, ...extra }, mux }).settings.multiplex;
  assert.deepStrictEqual(multiplex({ enabled: true }), { maxInnerConns: 8 });
  assert.deepStrictEqual(multiplex({ enabled: true, concurrency: -1, xudpConcurrency: 16, xudpProxyUDP443: 'allow' }), { xudpMaxInnerConns: 16, xudpProxyUDP443: 'allow' });
  assert.strictEqual(multiplex({ enabled: true, concurrency: -1, xudpConcurrency: -1 }), undefined);
  assert.strictEqual(multiplex({ enabled: false, concurrency: 8 }), undefined);
  assert.deepStrictEqual(multiplex({ enabled: true }, { multiplex: { maxInnerConns: 3 } }), { maxInnerConns: 3 });
});

test('JSON with the newer names: "direct" / "block" outbounds are kept, and LAN sharing still guards this computer', () => {
  const json = { outbounds: [{ protocol: 'vless', tag: 'p', settings: { address: 'a.example', port: 443, id: ID } }, { protocol: 'direct', tag: 'd', settings: { firewall: [{ action: 'allow' }] } }, { protocol: 'block', tag: 'b' }, { protocol: 'loopback', tag: 'l' }] };
  const cfg = withOwnInbounds(json, 'xray', { ...DEFAULT_SETTINGS, allowLan: true });
  assert.deepStrictEqual(cfg.outbounds.map((o) => o.protocol), ['vless', 'freedom', 'blackhole', 'freedom']);
  const rules = cfg.outbounds[1].settings.firewall;
  assert.deepStrictEqual(rules.map((r) => [r.action, (r.ip || [])[0]]), [['block', '127.0.0.0/8'], ['allow', undefined]]);
  // the older name of the same list keeps the user's own rules
  const older = withOwnInbounds({ outbounds: [{ protocol: 'freedom', tag: 'd', settings: { finalRules: [{ action: 'allow' }] } }] }, 'xray', { ...DEFAULT_SETTINGS, allowLan: true });
  assert.deepStrictEqual([older.outbounds[0].settings.firewall.length, older.outbounds[0].settings.finalRules], [2, undefined]);
  assert.strictEqual(older.outbounds[1].settings.firewall[0].action, 'block');
});
