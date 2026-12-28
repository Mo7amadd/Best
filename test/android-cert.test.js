'use strict';
// Android: a config that accepts any certificate is refused with its own message (Xray 26 does not start with it).
const { test } = require('node:test');
const assert = require('node:assert');
const { buildAndroidSession, buildTestConfig } = require('../android/web/core/android-xray');
const { sanitizeSettings, sanitizeRouting } = require('../src/core/settings');

const settings = sanitizeSettings({});
const routing = sanitizeRouting({});
const uuid = '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d';
const vless = (more) => ({ id: 'aaaaaaaaaaa1', protocol: 'vless', address: 'a.example.org', port: 443, uuid, encryption: 'none', network: 'ws', path: '/w', tls: 'tls', sni: 'a.example.org', ...more });
const both = [(s) => buildAndroidSession(s, settings, routing, { ctx: { servers: [s], subs: [] } }), (s) => buildTestConfig(s, settings, {}, { servers: [s], subs: [] })];

test('allowInsecure with Xray has a message of its own', () => {
  for (const build of both) assert.throws(() => build(vless({ allowInsecure: true })), (e) => e.code === 'INSECURE_CERT' || e.message === 'INSECURE_CERT');
});

test('a certificate pin, a valid certificate and sing-box are not affected', () => {
  for (const build of both) {
    build(vless({}));
    build(vless({ allowInsecure: true, pcs: 'ab'.repeat(32) }));
    build({ id: 'aaaaaaaaaaa2', protocol: 'anytls', address: 'a.example.org', port: 443, password: 'p', tls: 'tls', sni: 'a.example.org', allowInsecure: true });
  }
});

test("the user's own JSON is checked too", () => {
  const config = JSON.stringify({ outbounds: [{ tag: 'proxy', protocol: 'vless', settings: {}, streamSettings: { security: 'tls', tlsSettings: { allowInsecure: true } } }] });
  for (const build of both) assert.throws(() => build({ id: 'aaaaaaaaaaa3', protocol: 'custom', core: 'xray', config }), /INSECURE_CERT/);
});
