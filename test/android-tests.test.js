'use strict';
// Android: which servers a quick TCP check may rule out before their real test.
const test = require('node:test');
const assert = require('node:assert');
const { plainTcp } = require('../android/web/core/android-xray');

const server = (more) => ({ protocol: 'vless', address: 'a.example', port: 443, network: 'raw', ...more });

test('servers reached over plain TCP get the quick check', () => {
  assert.ok(plainTcp(server()));
  assert.ok(plainTcp(server({ network: 'ws' })));
  assert.ok(plainTcp(server({ protocol: 'shadowsocks', network: undefined })));
});

test('servers over UDP, behind another server or with a plugin do not', () => {
  for (const s of [{ protocol: 'hysteria2' }, { protocol: 'wireguard' }, { network: 'kcp' }, { network: 'xhttp', alpn: ['h3'] }, { via: 'abcdef123456' }, { plugin: 'obfs-local' }, { port: 0 }]) {
    assert.ok(!plainTcp(server(s)), JSON.stringify(s));
  }
  assert.ok(!plainTcp(server({ subId: 'x' }), [{ id: 'x', via: 'abcdef123456' }]));
});

// ---- OpenVPN files on Android
const { parseOvpn } = require('../src/core/ovpn');
const { normalizeServer } = require('../src/core/links');
const { DEFAULT_SETTINGS, sanitizeRouting } = require('../src/core/settings');
const { buildAndroidSession, buildTestConfig, serverNamesOf } = require('../android/web/core/android-xray');

const CERT = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----';
const file = (more = '') => `client\ndev tun\nproto udp\nremote one.example 1194\nremote two.example 443\n${more}<ca>\n${CERT}\n</ca>\n<cert>\n${CERT}\n</cert>\n<key>\n-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----\n</key>\n`;
const ovpnServer = (more, login = {}) => normalizeServer({ ...parseOvpn(file(more), { name: 'office' }), ...login });

test('an OpenVPN server runs in sing-box, and sites are looked up through its tunnel', () => {
  const { xray, singbox } = buildAndroidSession(ovpnServer(), DEFAULT_SETTINGS, sanitizeRouting({}));
  assert.ok(xray);
  assert.deepStrictEqual(singbox.endpoints.map((e) => [e.type, e.tag]), [['openvpn-client', 'proxy']]);
  const dns = singbox.dns.servers.find((s) => s.tag === singbox.dns.final);
  assert.strictEqual(dns.detour, 'proxy');
  assert.strictEqual(buildTestConfig(ovpnServer(), DEFAULT_SETTINGS).core, 'singbox');
});

test('every address of an OpenVPN file is looked up by Android before connecting', () => {
  assert.deepStrictEqual(serverNamesOf(ovpnServer(), DEFAULT_SETTINGS).sort(), ['one.example', 'two.example']);
});

test('an OpenVPN server without its user name says so instead of "not supported"', () => {
  const code = (s) => { try { buildAndroidSession(s, DEFAULT_SETTINGS, sanitizeRouting({})); return 'ok'; } catch (e) { return e.code || e.message; } };
  assert.strictEqual(code(ovpnServer('auth-user-pass\n')), 'OVPN_LOGIN_NEEDED');
  assert.strictEqual(code(ovpnServer('auth-user-pass\n', { username: 'ali', password: 'x' })), 'ok');
});
