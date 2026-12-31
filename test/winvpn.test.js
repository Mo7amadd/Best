'use strict';
// L2TP and IKEv2 through the VPN built into Windows: the server, the config, and the connecting
// itself with Windows' own programs replaced (nothing is dialled here).
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const { normalizeServer, serverKey, transportLabel, toLink } = require('../src/core/links');
const { buildSingBoxConfig, buildTunConfig, singBoxOutbound } = require('../src/core/singbox-config');
const { needsSingBox } = require('../src/core/xray-config');
const { canMihomo } = require('../src/core/mihomo-config');
const { pickCore } = require('../src/core/group');
const { applyBinding } = require('../src/core/bind');
const { sanitizeSettings, sanitizeRouting } = require('../src/core/settings');
const { candidates } = require('../electron/autoswitch');
const { WinVpn, NAME, dialError } = require('../electron/winvpn');

const l2tp = (more = {}) => normalizeServer({ protocol: 'l2tp', address: 'vpn.example.com', port: 443, username: 'u', password: "p'&<\"", psk: 'k', ...more });
const ikev2 = (more = {}) => normalizeServer({ protocol: 'ikev2', address: '203.0.113.9', username: 'u', password: 'p', psk: 'k', ...more });

test('vpn server: fixed port, its own fields, no link and no chain', () => {
  const s = l2tp({ via: 'abcdef123456' });
  assert.deepStrictEqual([s.port, s.username, s.password, s.psk, s.via, transportLabel(s)], [1701, 'u', "p'&<\"", 'k', undefined, 'IPsec']);
  assert.deepStrictEqual([ikev2().port, ikev2().psk, transportLabel(ikev2())], [500, undefined, 'EAP']);
  assert.notStrictEqual(serverKey(s), serverKey(l2tp({ username: 'other' })));
  assert.throws(() => l2tp({ psk: '' }), /missing shared key/);
  assert.throws(() => ikev2({ username: '' }), /missing user name/);
  assert.throws(() => ikev2({ password: '' }), /missing password/);
  assert.throws(() => ikev2({ address: 'a b' }));
  assert.throws(() => toLink(s));
});

test('vpn server: never in a group, a test of others or another core', () => {
  const s = ikev2();
  assert.ok(needsSingBox(s));
  assert.ok(!canMihomo(s));
  assert.throws(() => singBoxOutbound(s), /VPN_WINDOWS_ONLY/);
  assert.throws(() => pickCore([{ ...s, vpnInterface: NAME }], { needsSingBox, canSingBox: () => true }), /GROUP_BAD_MEMBER/);
  assert.deepStrictEqual(candidates([s, { id: 'b', protocol: 'vless' }], { id: 'c' }, () => false).map((x) => x.id), ['b']);
});

test('vpn config: everything goes into the adapter Windows made, the rest of the rules stay', () => {
  const settings = sanitizeSettings({ remoteDns: 'https://dns.google/dns-query' });
  const c = buildSingBoxConfig({ ...l2tp(), vpnInterface: NAME }, settings, sanitizeRouting({}));
  assert.deepStrictEqual(c.outbounds[0], { type: 'direct', tag: 'proxy', bind_interface: NAME, domain_resolver: { server: 'remote', strategy: 'ipv4_only' } });
  assert.strictEqual(c.dns.servers.find((x) => x.tag === 'remote').domain_resolver, 'local');
  assert.ok(c.route.auto_detect_interface);
  assert.doesNotMatch(JSON.stringify(c), /vpn\.example\.com|"username"|psk/);
  applyBinding(c, 'sing-box', { bindInterface: 'Ethernet' });
  assert.strictEqual(c.outbounds[0].bind_interface, NAME);
  const tun = (more) => buildTunConfig({ ...settings, ...more }).inbounds[0].route_exclude_address;
  assert.deepStrictEqual(tun({ tunExclude: '10.0.0.0/8', tunVpnServer: ['203.0.113.9', '2001:db8::1'] }), ['10.0.0.0/8', '203.0.113.9/32', '2001:db8::1/128']);
  assert.strictEqual(tun({ tunVpnServer: [] }), undefined);
});

test('vpn errors: a code of Windows becomes one of the texts', () => {
  assert.deepStrictEqual([691, 645, 809, 789, 13801, 812].map((c) => dialError(c, 'ikev2')), ['VPN_AUTH_FAILED', 'VPN_AUTH_FAILED', 'VPN_NO_ANSWER', 'VPN_NO_ANSWER', 'VPN_CERT', 'VPN_FAILED:812']);
  assert.strictEqual(dialError(-1, 'l2tp'), 'VPN_NO_ANSWER_KEY');
});

/** A WinVpn whose programs only answer: `dials` are the codes of rasdial in turn (a function is awaited). */
function fake(t, dials) {
  const real = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...real, value: 'win32' });
  const net = { up: false };
  t.mock.method(os, 'networkInterfaces', () => (net.up ? { [NAME]: [] } : {}));
  t.after(() => { vpn.down(); Object.defineProperty(process, 'platform', real); }); // a failed check must not leave it dialling
  const did = [];
  const vpn = new WinVpn((line) => did.push(`log ${line}`));
  vpn.exec = async (run, file, args, { input = '' }) => {
    const [name] = args.slice(-1);
    if (/BestRasEnd/.test(name)) { net.up = false; did.push('hang up'); return { code: 0, error: '' }; }
    if (/rasdial/.test(file) || /RasDialW/.test(name)) {
      did.push('dial');
      const next = dials.shift();
      const code = typeof next === 'function' ? await next() : next;
      net.up = code === 0;
      return { code, error: '' };
    }
    assert.doesNotMatch(args.join(' '), /secret/); // only through the input
    did.push(input ? 'create' : 'stronger');
    return { code: 0, error: '' };
  };
  return { vpn, did, net };
}
const mine = { protocol: 'ikev2', address: 'a.example', username: 'u', password: 'secret' };

test('vpn dialling: connects, stays for the same server, hangs up and leaves nothing behind', async (t) => {
  const { vpn, did } = fake(t, [0]);
  await vpn.up(mine);
  await vpn.up({ ...mine, remark: 'new name' });
  assert.deepStrictEqual(did, ['create', 'dial']);
  await vpn.down();
  await vpn.down();
  assert.deepStrictEqual(did, ['create', 'dial', 'hang up']);
});

test('vpn dialling: a server that wants stronger ciphers is asked again with them', async (t) => {
  const { vpn, did } = fake(t, [13868, 0]);
  await vpn.up(mine);
  assert.deepStrictEqual(did, ['create', 'dial', 'stronger', 'dial']);
  await vpn.down();
});

test('vpn dialling: L2TP is dialled with its login in the input, not saved or shown', async (t) => {
  const { vpn, did } = fake(t, [0]);
  await vpn.up({ ...mine, protocol: 'l2tp', psk: 'secret key' });
  assert.deepStrictEqual(did, ['create', 'dial']);
  await vpn.down();
});

test('vpn dialling: a refused login is told and cleaned up', async (t) => {
  const { vpn, did } = fake(t, [691]);
  await assert.rejects(vpn.up(mine), /^Error: VPN_AUTH_FAILED$/);
  assert.deepStrictEqual(did.slice(-1), ['hang up']);
  assert.strictEqual(vpn.run, null);
});

test('vpn dialling: disconnecting works while Windows still waits', async (t) => {
  let answer;
  const { vpn, did } = fake(t, [() => new Promise((r) => { answer = r; })]);
  const up = vpn.up(mine);
  const refused = assert.rejects(up, /CANCELLED/);
  while (!answer) await new Promise(setImmediate);
  const down = vpn.down();
  answer(1);
  await down;
  assert.deepStrictEqual(did.slice(-1), ['hang up']);
  await refused;
  await assert.rejects(vpn.up(mine, () => false), /CANCELLED/); // no longer wanted: nothing is made
  assert.strictEqual(did.filter((x) => x === 'create').length, 1);
});

test('vpn dialling: a cut connection is dialled again until it is back', async (t) => {
  const { vpn, did, net } = fake(t, [0, 809, 0]);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await vpn.up(mine);
  net.up = false;
  for (let i = 0; i < 4; i++) { t.mock.timers.tick(3000); for (let k = 0; k < 20; k++) await Promise.resolve(); }
  assert.strictEqual(did.filter((x) => x === 'dial').length, 3);
  assert.match(did.at(-1), /connected again/);
  await vpn.down();
});
