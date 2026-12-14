'use strict';
// Unencrypted servers at public addresses (v2rayN 8.0.4 "insecure" servers, Xray 26's refusal).
const test = require('node:test');
const assert = require('node:assert');
const { isInsecure, isUnencrypted } = require('../src/core/xray-config');

const v = (o) => ({ protocol: 'vless', address: 'example.org', port: 443, tls: '', encryption: 'none', ...o });

test('VLESS / Trojan without TLS to a public address are insecure', () => {
  assert.strictEqual(isInsecure(v({ address: 'proxy.example.org' })), true);
  assert.strictEqual(isInsecure(v({ address: '8.8.8.8' })), true);
  assert.strictEqual(isInsecure(v({ address: '2001:4860::8888' })), true);
  assert.strictEqual(isInsecure({ protocol: 'trojan', address: 'a.b.com', port: 80, tls: '' }), true);
});

test('TLS, REALITY and VLESS encryption are not insecure', () => {
  assert.strictEqual(isInsecure(v({ address: 'a.b.com', tls: 'tls' })), false);
  assert.strictEqual(isInsecure(v({ address: 'a.b.com', tls: 'reality' })), false);
  const enc = v({ address: 'a.b.com', encryption: 'mlkem768x25519plus.native.0rtt.abc' });
  assert.strictEqual(isInsecure(enc), false);
  assert.strictEqual(isUnencrypted(enc), false, 'VLESS encryption is encryption');
});

test('local addresses and names are not insecure', () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '192.168.1.5', '172.20.0.1', '169.254.3.4', 'localhost', 'router.lan', 'nas.local', 'box.home.arpa', 'svc.internal', 'myhost', '[::1]', 'fd12::1']) {
    assert.strictEqual(isInsecure(v({ address })), false, address);
  }
});

test('other protocols are never insecure here', () => {
  assert.strictEqual(isInsecure({ protocol: 'vmess', address: 'a.b.com', tls: '' }), false);
  assert.strictEqual(isInsecure({ protocol: 'shadowsocks', address: '8.8.8.8', tls: '' }), false);
});
