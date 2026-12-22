'use strict';
// Android: gRPC, XHTTP and Mux share one connection; one that died silently is given up after 15 s.
const test = require('node:test');
const assert = require('node:assert');
const { buildAndroidSession } = require('../android/web/core/android-xray');
const { normalizeServer } = require('../src/core/links');
const { DEFAULT_SETTINGS } = require('../src/core/settings');
const { sanitizeRouting } = require('../src/core/routing');

const ID = 'b831381d-6324-4d53-ad4f-8cda48b30811';
const server = (more) => normalizeServer({ protocol: 'vless', address: 'a.example', port: 443, uuid: ID, tls: 'tls', ...more });
const limits = (srv, settings = {}, opts = {}) => {
  const c = buildAndroidSession(srv, { ...DEFAULT_SETTINGS, ...settings }, sanitizeRouting({}), opts).xray;
  return Object.fromEntries(c.outbounds.map((o) => [o.tag, ((o.streamSettings || {}).sockopt || {}).tcpUserTimeout]).filter(([, v]) => v));
};

test('shared connections get the limit, in VPN and proxy-only mode', () => {
  for (const mode of ['vpn', 'proxy']) {
    assert.deepStrictEqual(limits(server({ network: 'grpc' }), {}, { mode }), { proxy: 15000 });
    assert.deepStrictEqual(limits(server({ network: 'xhttp' }), {}, { mode }), { proxy: 15000 });
    assert.deepStrictEqual(limits(server(), { mux: true }, { mode }), { proxy: 15000 });
  }
});

test('connections of their own (raw, WebSocket) are left alone', () => {
  assert.deepStrictEqual(limits(server()), {});
  assert.deepStrictEqual(limits(server({ network: 'ws' })), {});
});

test('without TLS the local forwarder, which dials the server, gets it too', () => {
  assert.deepStrictEqual(limits(server({ network: 'grpc', tls: '' })), { proxy: 15000, 'loop-out': 15000 });
});

test('other socket options stay', () => {
  const c = buildAndroidSession(server({ network: 'grpc' }), { ...DEFAULT_SETTINGS, fragment: true }, sanitizeRouting({}), {}).xray;
  const ss = c.outbounds.find((o) => o.tag === 'proxy').streamSettings;
  assert.strictEqual(ss.finalmask.tcp[0].type, 'fragment');
  assert.strictEqual(ss.sockopt.tcpUserTimeout, 15000);
});
