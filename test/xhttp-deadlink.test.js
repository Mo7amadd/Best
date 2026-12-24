'use strict';
// Desktop: shared XHTTP connections that died silently are noticed sooner.
const test = require('node:test');
const assert = require('node:assert');
const { buildXrayConfig, checkXhttpSooner } = require('../src/core/xray-config');
const { buildComposite } = require('../src/core/group');
const { buildAndroidSession } = require('../android/web/core/android-xray');
const { normalizeServer } = require('../src/core/links');
const { DEFAULT_SETTINGS } = require('../src/core/settings');
const { sanitizeRouting } = require('../src/core/routing');

const ID = 'b831381d-6324-4d53-ad4f-8cda48b30811';
const server = (more) => normalizeServer({ protocol: 'vless', address: 'a.example', port: 443, uuid: ID, tls: 'tls', network: 'xhttp', ...more });
const routing = sanitizeRouting({});
const extraOf = (s) => checkXhttpSooner(buildXrayConfig(s, DEFAULT_SETTINGS, routing)).outbounds[0].streamSettings.xhttpSettings.extra;
const XMUX = { maxConnections: 3, hMaxRequestTimes: '600-900', hMaxReusableSecs: '1800-3000', hKeepAlivePeriod: 10 };

test('XHTTP gets the shorter check, next to its other extra settings', () => {
  assert.deepStrictEqual(extraOf(server()), { xmux: XMUX });
  assert.deepStrictEqual(extraOf(server({ extra: '{"xPaddingBytes":"1-9","xmux":{}}' })), { xPaddingBytes: '1-9', xmux: XMUX });
});

test("the server's own xmux is not touched", () => {
  assert.deepStrictEqual(extraOf(server({ extra: '{"xmux":{"maxConcurrency":"16-32"}}' })), { xmux: { maxConcurrency: '16-32' } });
});

test('every member of a group gets it, other transports do not', () => {
  const members = [server(), server({ network: 'grpc' }), server({ address: 'b.example' })];
  const c = checkXhttpSooner(buildComposite({ core: 'xray', main: members[0], members, strategy: 'leastPing' }, DEFAULT_SETTINGS, routing, { loopPorts: [0, 0, 0] }));
  const got = c.outbounds.filter((o) => o.protocol === 'vless').map((o) => (o.streamSettings.xhttpSettings || {}).extra);
  assert.deepStrictEqual(got, [{ xmux: XMUX }, undefined, { xmux: XMUX }]);
});

test('Android is unchanged', () => {
  const c = buildAndroidSession(server(), DEFAULT_SETTINGS, routing, {}).xray;
  assert.strictEqual(c.outbounds.find((o) => o.tag === 'proxy').streamSettings.xhttpSettings.extra, undefined);
});
