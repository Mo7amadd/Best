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
