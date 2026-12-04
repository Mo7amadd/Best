'use strict';
// WireGuard .conf files (wg-quick): every Address line kept, comments ignored, one server per peer,
// AmneziaWG refused, and the same import path as links (parseContent).
const test = require('node:test');
const assert = require('node:assert');
const { parseContent } = require('../src/core/subscription');

const KEY = 'yAnz5TF+lXXJte14tji3zlMNq+hd2rYUIgJBgB3fBmk=';
const PUB = 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=';

test('a wgcf profile with one Address line per family keeps both addresses', () => {
  const conf = `[Interface]
PrivateKey = ${KEY}
Address = 172.16.0.2/32
Address = 2606:4700:110:8a36::2/128  # the IPv6 one
DNS = 1.1.1.1
DNS = 2606:4700:4700::1111
MTU = 1280

[Peer]
PublicKey = ${PUB}
AllowedIPs = 0.0.0.0/0
AllowedIPs = ::/0
Endpoint = engage.cloudflareclient.com:2408
`;
  const r = parseContent(conf, { name: 'wgcf-profile' });
  assert.deepStrictEqual(r.errors, []);
  assert.strictEqual(r.servers.length, 1);
  const s = r.servers[0];
  assert.strictEqual(s.protocol, 'wireguard');
  assert.strictEqual(s.remark, 'wgcf-profile');
  assert.strictEqual(s.address, 'engage.cloudflareclient.com');
  assert.strictEqual(s.port, 2408);
  assert.deepStrictEqual(s.localAddress, ['172.16.0.2/32', '2606:4700:110:8a36::2/128']);
  assert.strictEqual(s.privateKey, KEY);
  assert.strictEqual(s.peerPublicKey, PUB);
  assert.strictEqual(s.mtu, 1280);
});

test('one server per peer, an IPv6 endpoint, a comma list of addresses and WARP reserved bytes', () => {
  const conf = `# exported
[Interface]
PrivateKey = ${KEY}
Address = 10.0.0.2/32, fd00::2/128
Reserved = 12, 34, 56

[Peer]
PublicKey = ${PUB}
PresharedKey = ${KEY}
Endpoint = [2001:db8::1]:51820

[Peer]
PublicKey = ${PUB}
Endpoint = 198.51.100.7:51820
`;
  const r = parseContent(conf);
  assert.strictEqual(r.servers.length, 2);
  assert.deepStrictEqual(r.servers.map((s) => [s.address, s.port]), [['2001:db8::1', 51820], ['198.51.100.7', 51820]]);
  assert.match(r.servers[0].remark, /#1$/);
  assert.deepStrictEqual(r.servers[0].localAddress, ['10.0.0.2/32', 'fd00::2/128']);
  assert.deepStrictEqual(r.servers[0].reserved, [12, 34, 56]);
  assert.strictEqual(r.servers[0].presharedKey, KEY);
});

test('AmneziaWG and broken files give an error, never a server', () => {
  const amnezia = `[Interface]\nPrivateKey = ${KEY}\nAddress = 10.0.0.2/32\nJc = 4\nS1 = 30\nH1 = 1\n\n[Peer]\nPublicKey = ${PUB}\nEndpoint = 198.51.100.7:51820\n`;
  const a = parseContent(amnezia);
  assert.strictEqual(a.servers.length, 0);
  assert.strictEqual(a.errors[0].error, 'AMNEZIA_UNSUPPORTED');
  const noEndpoint = parseContent(`[Interface]\nPrivateKey = ${KEY}\n\n[Peer]\nPublicKey = ${PUB}\n`);
  assert.strictEqual(noEndpoint.servers.length, 0);
  assert.match(noEndpoint.errors[0].error, /Endpoint/);
  const noKey = parseContent(`[Interface]\nAddress = 10.0.0.2/32\n\n[Peer]\nPublicKey = ${PUB}\nEndpoint = 198.51.100.7:51820\n`);
  assert.strictEqual(noKey.servers.length, 0);
});
