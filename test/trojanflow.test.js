'use strict';
// Trojan has no flow in Xray (XTLS Vision is VLESS only): an old link's flow is dropped on import,
// never written back into a share link, and does not switch mux off.
const test = require('node:test');
const assert = require('node:assert');
const { parseLink, normalizeServer, toLink } = require('../src/core/links');

test('a Trojan link with a flow imports without it, and its link is written without it', () => {
  const s = parseLink('trojan://pw@a.example:443?security=tls&sni=a.example&flow=xtls-rprx-vision#T');
  assert.strictEqual(s.flow, undefined);
  assert.ok(!/flow=/.test(toLink(s)), toLink(s));
  // a server saved by an older version with a flow loses it when checked again
  const old = normalizeServer({ protocol: 'trojan', address: 'a.example', port: 443, password: 'pw', tls: 'tls', flow: 'xtls-rprx-vision' });
  assert.strictEqual(old.flow, undefined);
});

test('VLESS keeps its flow', () => {
  const s = parseLink('vless://b831381d-6324-4d53-ad4f-8cda48b30811@a.example:443?security=reality&pbk=jMamUbtCOrl6Hxo3u4XYTUNMIB2T29_R8dptw_msbjA&sni=a.example&flow=xtls-rprx-vision#V');
  assert.strictEqual(s.flow, 'xtls-rprx-vision');
  assert.match(toLink(s), /flow=xtls-rprx-vision/);
});
