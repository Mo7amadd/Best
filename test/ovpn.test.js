'use strict';
// OpenVPN files (.ovpn): what is read from them, what is refused, and the sing-box endpoint they become.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const EventEmitter = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { looksLikeOvpn, parseOvpn, missingLogin, openvpnEndpoint } = require('../src/core/ovpn');
const { normalizeServer, serverKey, transportLabel, toLink } = require('../src/core/links');
const { buildSingBoxConfig, buildSingBoxTestConfig, serverNames, useServerIps } = require('../src/core/singbox-config');
const { parseContent } = require('../src/core/subscription');
const { besideFile, withLogin, tunnelUp } = require('../electron/ovpn');
const { useFileRuleSets, fillRuleSets } = require('../electron/rulesets');

const block = (type) => `-----BEGIN ${type}-----\nMIIBszCCAVmgAwIBAgIUabc+/=\n-----END ${type}-----`;
const CA = block('CERTIFICATE');
const KEY = block('PRIVATE KEY');
const STATIC = '-----BEGIN OpenVPN Static key V1-----\n0123456789abcdef0123456789abcdef\n-----END OpenVPN Static key V1-----';
const file = (extra = '', head = 'client\ndev tun\nproto udp\nremote vpn.example.com 1194') => `${head}\n${extra}\n<ca>\n${CA}\n</ca>\n`;
const read = (text, opts) => normalizeServer(parseOvpn(text, opts));
const endpoint = (extra, head) => openvpnEndpoint(read(file(extra, head)));

test('ovpn: a usual file becomes one server', () => {
  const s = read(file(`# provider: https://example.com/help
auth-user-pass
remote-cert-tls server
cipher AES-256-CBC
auth SHA512
key-direction 1
<cert>
Certificate:
    Data: text before the certificate
${CA}
</cert>
<key>
${KEY}
</key>
<tls-auth>
# 2048 bit OpenVPN static key
${STATIC}
</tls-auth>`), { name: 'office' });
  assert.deepStrictEqual([s.protocol, s.remark, s.address, s.port, transportLabel(s)], ['openvpn', 'office', 'vpn.example.com', 1194, 'UDP']);
  assert.deepStrictEqual(missingLogin(s), { login: true, keyPassword: false });
  assert.throws(() => openvpnEndpoint(s), /OVPN_LOGIN_NEEDED/);
  const e = openvpnEndpoint(withLogin(s, { username: 'u', password: 'p' }));
  assert.deepStrictEqual([e.type, e.server, e.server_port, e.network, e.username, e.password, e.auth], ['openvpn-client', 'vpn.example.com', 1194, 'udp', 'u', 'p', 'SHA512']);
  assert.deepStrictEqual(e.data_ciphers, ['AES-256-GCM', 'AES-128-GCM', 'CHACHA20-POLY1305', 'AES-256-CBC']);
  assert.strictEqual(e.data_ciphers_fallback, 'AES-256-CBC');
  assert.strictEqual(e.tls.remote_certificate_tls, 'server');
  assert.deepStrictEqual(e.tls.client_certificate, CA.split('\n'));
  assert.deepStrictEqual(e.tls.control_wrap, { type: 'tls_auth', key: STATIC.split('\n'), direction: 'client' });
  assert.throws(() => toLink(s));
});

test('ovpn: commands in the file are never kept', () => {
  const s = read(file('script-security 3\nup "cmd /c calc.exe"\ndown /bin/evil\nroute-up evil\nplugin evil.dll\ntls-verify evil\nipchange evil\nsetenv X evil'));
  assert.doesNotMatch(JSON.stringify(s), /calc|evil|script/);
  assert.strictEqual(normalizeServer({ ...s, ovpn: { ...s.ovpn, up: 'evil', plugin: 'evil' } }).ovpn.up, undefined);
});

test('ovpn: several addresses, ports and protocols', () => {
  const s = read(file('remote-random\nport 443\nremote b.example.com\nremote 1.2.3.4 8443 tcp-client', 'client\ndev tun\nremote a.example.com 1194 udp'));
  const e = openvpnEndpoint(s);
  assert.deepStrictEqual(e.servers, [
    { server: 'a.example.com', server_port: 1194, network: 'udp' },
    { server: 'b.example.com', server_port: 443, network: 'udp' },
    { server: '1.2.3.4', server_port: 8443, network: 'tcp' },
  ]);
  assert.strictEqual(e.remote_random, true);
  const blocks = read(file('<connection>\nremote c.example.com 500 tcp\n</connection>\n<connection>\nremote d.example.com\nproto udp\n</connection>', 'client\ndev tun'));
  assert.deepStrictEqual([blocks.address, blocks.port, blocks.ovpn.network, blocks.ovpn.more[0]], ['c.example.com', 500, 'tcp', { address: 'd.example.com', port: 1194, network: 'udp' }]);
});

test('ovpn: other options reach the endpoint', () => {
  const e = endpoint('keepalive 10 60\nreneg-sec 0\nmssfix 0\ntun-mtu 1400\nfragment 1300\ncomp-lzo\ntls-version-min 1.2\nverify-x509-name "CN=my server"\ndata-ciphers DEFAULT:AES-128-CBC:CAMELLIA-128-GCM:NOPE');
  assert.deepStrictEqual([e.ping_interval, e.ping_restart, e.renegotiate_disabled, e.mss_fix_disabled, e.mtu, e.fragment], ['10s', '60s', true, true, 1400, 1300]);
  assert.deepStrictEqual([e.compression_lzo, e.allow_compression], ['adaptive', 'asym']);
  assert.deepStrictEqual([e.tls.version_min, e.tls.server_name, e.tls.server_name_type], ['1.2', 'CN=my server', 'subject']);
  assert.deepStrictEqual(e.data_ciphers, ['AES-256-GCM', 'AES-128-GCM', 'CHACHA20-POLY1305', 'AES-128-CBC']);
  const v2 = block('OpenVPN tls-crypt-v2 client key');
  assert.deepStrictEqual(endpoint(`<tls-crypt-v2>\n${v2}\n</tls-crypt-v2>`).tls.control_wrap, { type: 'tls_crypt_v2', key: v2.split('\n') });
});

test('ovpn: what cannot work is refused with its reason', () => {
  const code = (extra, head) => { try { read(file(extra, head)); return ''; } catch (e) { return e.message; } };
  assert.strictEqual(code('', 'client\ndev tap0\nremote a.example.com'), 'OVPN_UNSUPPORTED:dev tap');
  for (const o of ['static-challenge "Code" 1', 'pkcs12 me.p12', 'http-proxy 1.2.3.4 80', 'scramble obfuscate x', 'secret s.key']) assert.strictEqual(code(o), `OVPN_UNSUPPORTED:${o.split(' ')[0]}`);
  assert.strictEqual(code('<tls-crypt>\nbroken\n</tls-crypt>'), 'OVPN_UNSUPPORTED:tls_crypt');
  assert.strictEqual(code('cert client.crt'), 'OVPN_FILE_MISSING:client.crt');
  assert.strictEqual(code(`<cert>\n${CA}\n</cert>`), 'OVPN_NO_KEY');
  assert.throws(() => read('client\ndev tun\nremote a.example.com'), /OVPN_NO_CA/);
  assert.throws(() => read(`client\ndev tun\n<ca>\n${CA}\n</ca>`), /OVPN_NO_REMOTE/);
});

test('ovpn: certificates and the login next to the file, and nothing from other folders', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'best-ovpn-'));
  try {
    fs.mkdirSync(path.join(dir, 'vpn'));
    fs.writeFileSync(path.join(dir, 'secret.txt'), 'secret');
    fs.writeFileSync(path.join(dir, 'vpn', 'my ca.crt'), CA);
    fs.writeFileSync(path.join(dir, 'vpn', 'login.txt'), 'user\r\npass word\r\n');
    const readFile = besideFile(path.join(dir, 'vpn', 'a.ovpn'));
    const s = read('client\ndev tun\nremote a.example.com\nca "C:\\\\old place\\\\my ca.crt"\nauth-user-pass login.txt', { readFile });
    assert.deepStrictEqual([s.ovpn.ca, s.username, s.password], [CA, 'user', 'pass word']);
    assert.strictEqual(readFile('../secret.txt'), null);
    assert.throws(() => read('client\ndev tun\nremote a.example.com\nca ../secret.txt', { readFile }), /OVPN_FILE_MISSING:secret.txt/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('ovpn: a client key with its own password is opened once', () => {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const locked = privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'open' });
  const s = read(file(`<cert>\n${CA}\n</cert>\n<key>\n${locked}</key>`));
  assert.deepStrictEqual(missingLogin(s), { login: false, keyPassword: true });
  assert.throws(() => withLogin(s, { keyPassword: 'wrong' }), /OVPN_KEY_PASSWORD/);
  const opened = normalizeServer(withLogin(s, { keyPassword: 'open' }));
  assert.strictEqual(missingLogin(opened).keyPassword, false);
  assert.ok(crypto.createPrivateKey(opened.ovpn.key).equals(privateKey));
});

test('ovpn: a login the file did not mention is kept once the user gives it', () => {
  const s = read(file());
  assert.strictEqual(openvpnEndpoint(s).username, undefined);
  const e = openvpnEndpoint(normalizeServer(withLogin(s, { username: 'u', password: 'p' })));
  assert.deepStrictEqual([e.username, e.password], ['u', 'p']);
});

test('ovpn: only OpenVPN files are taken for one, and subscriptions never are', () => {
  assert.ok(looksLikeOvpn(file()));
  for (const t of ['', 'vless://x@remote:443', '[Interface]\nPrivateKey = x\n', '{"remote": 1}', 'proxies:\n  - name: a', 'remote control\nis a word']) assert.ok(!looksLikeOvpn(t), t);
  assert.strictEqual(parseContent(file()).servers.length, 0);
});

test('ovpn: the same file twice is the same server; the settings survive a save', () => {
  const s = read(file('auth-user-pass'));
  assert.strictEqual(serverKey(s), serverKey(read(file('auth-user-pass'))));
  assert.deepStrictEqual(normalizeServer(JSON.parse(JSON.stringify(s))).ovpn, s.ovpn);
});

test('ovpn: the endpoint takes the place of the outbound, and every address is resolved beforehand', () => {
  const s = read(file('remote b.example.com 443 tcp'));
  const cfg = buildSingBoxConfig(s, { socksPort: 1, httpPort: 2 }, { mode: 'global', rules: [] });
  assert.deepStrictEqual([cfg.endpoints.map((e) => e.tag), cfg.outbounds.map((o) => o.tag)], [['proxy'], ['direct']]);
  assert.deepStrictEqual(serverNames(cfg).sort(), ['b.example.com', 'vpn.example.com']);
  useServerIps(cfg, { 'vpn.example.com': ['1.2.3.4'], 'b.example.com': ['1.2.3.5'] });
  assert.strictEqual(cfg.endpoints[0].domain_resolver, 'server-ips');
  assert.strictEqual(buildSingBoxTestConfig([s], 5000).endpoints[0].tag, 'out-0');
});

test('ovpn: the core log tells when the tunnel is up, or why it is not', async () => {
  const outcome = (line) => {
    const proc = new EventEmitter();
    const p = tunnelUp(proc, 1);
    proc.emit('line', 'INFO endpoint/openvpn-client[other]: tunnel established to 1.2.3.4:1');
    if (line) proc.emit('line', line); else proc.emit('exit', 0);
    return p.then(() => 'up', (e) => e.message);
  };
  assert.strictEqual(await outcome('INFO[0000] endpoint/openvpn-client[proxy]: tunnel established to 1.2.3.4:1194 over udp'), 'up');
  assert.strictEqual(await outcome('ERROR[0000] endpoint/openvpn-client[proxy]: client terminated: authentication failed: terminal (auth-retry none): invalid credentials'), 'OVPN_AUTH_FAILED');
  assert.strictEqual(await outcome('ERROR[0000] endpoint/openvpn-client[proxy]: client terminated: bad name'), 'OVPN_REFUSED:bad name');
  assert.strictEqual(await outcome(''), 'CANCELLED');
});

test('ovpn: rule lists are files, filled after the tunnel is up; other protocols keep theirs', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'best-lists-'));
  try {
    const build = (s) => buildSingBoxConfig(s, { socksPort: 1, httpPort: 2 }, { mode: 'bypass-local', country: 'ir', blockAds: true, rules: [] });
    const cfg = build(read(file()));
    const wanted = useFileRuleSets(cfg, dir);
    assert.ok(cfg.route.rule_set.length > 1 && cfg.route.rule_set.every((r) => r.type === 'local' && fs.existsSync(r.path)));
    assert.strictEqual(wanted.length, cfg.route.rule_set.length);
    const logs = [];
    const good = Buffer.concat([Buffer.from('SRS'), Buffer.alloc(100, 1)]);
    await fillRuleSets(wanted, async (url) => (/ads/.test(url) ? Buffer.from('<html>blocked page, not a list') : good), (t) => logs.push(t));
    assert.deepStrictEqual(useFileRuleSets(build(read(file())), dir).map((x) => path.basename(x.file)), ['geosite-category-ads-all.srs']);
    assert.strictEqual(logs.filter((t) => /Warning/.test(t)).length, 1);
    const hy2 = build(normalizeServer({ protocol: 'hysteria2', address: 'a.example.com', port: 443, password: 'x' }));
    assert.deepStrictEqual([useFileRuleSets(hy2, dir), hy2.route.rule_set[0].type], [[], 'remote']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
