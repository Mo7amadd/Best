'use strict';
// "Where does this site go?", the lists it reads, and a country as a rule in every core.
const test = require('node:test');
const assert = require('node:assert/strict');
const { siteList, ipList } = require('../src/core/geo-data');
const { targetOf, checkRoute } = require('../src/core/route-check');
const { sanitizeRouting } = require('../src/core/settings');
const { effectiveRouting, exportRules, importRules } = require('../src/core/routing');
const { buildXrayConfig } = require('../src/core/xray-config');
const { buildSingBoxConfig } = require('../src/core/singbox-config');
const { ruleLines } = require('../src/core/mihomo-config');
const { splitPrograms, addProgramPorts } = require('../src/core/app-rules');
const { DEFAULT_SETTINGS } = require('../src/core/settings');
const { parseLink } = require('../src/core/links');

// ---- a small list file, as geosite.dat / geoip.dat are written
const varint = (n) => { const out = []; do { out.push((n & 127) | (n > 127 ? 128 : 0)); n >>>= 7; } while (n); return out; };
const bytes = (f, v) => { const b = Buffer.from(v); return [(f << 3) | 2, ...varint(b.length), ...b]; };
const int = (f, n) => [f << 3, ...varint(n)];
const site = (kind, value, ...attrs) => bytes(2, [...int(1, kind), ...bytes(2, value), ...attrs.flatMap((a) => bytes(3, bytes(1, a)))]);
const SITES = Buffer.from([
  ...bytes(1, [...bytes(1, 'CATEGORY-ADS-ALL'), ...site(2, 'ads.example')]),
  ...bytes(1, [...bytes(1, 'SHOP'), ...site(2, 'shop.example'), ...site(3, 'one.example', 'cn'), ...site(0, 'store'), ...site(1, '^buy[0-9]+\\.')]),
]);
const IPS = Buffer.from([
  ...bytes(1, [...bytes(1, 'DE'), ...bytes(2, [...bytes(1, [5, 1, 0, 0]), ...int(2, 16)]), ...bytes(2, [...bytes(1, [0x2a, 1, ...Array(14).fill(0)]), ...int(2, 16)])]),
  ...bytes(1, [...bytes(1, 'PRIVATE'), ...bytes(2, [...bytes(1, [192, 168, 0, 0]), ...int(2, 16)])]),
]);
const lookup = (ref) => { const [kind, name] = ref.split(':'); return kind === 'geosite' ? siteList(SITES, name) : kind === 'geoip' ? ipList(IPS, name) : null; };

const routing = (profile, more = {}) => ({ ...effectiveRouting(sanitizeRouting({ profiles: [{ id: 'p-test', name: 'x', base: 'global', blockAds: true, rules: [], ...profile }], activeId: 'p-test', ...more })), lookup });
const goes = (text, r) => { const a = checkRoute(targetOf(text), r, lookup); return `${a.route} ${a.by}`; };

test('the list files: names by kind, attributes, addresses; unknown lists', () => {
  assert.deepEqual(siteList(SITES, 'shop'), { full: ['one.example'], domain: ['shop.example'], keyword: ['store'], regexp: ['^buy[0-9]+\\.'] });
  assert.deepEqual(siteList(SITES, 'shop@cn').full, ['one.example']);
  assert.deepEqual(siteList(SITES, 'shop@cn').domain, []);
  assert.deepEqual(ipList(IPS, 'de'), ['5.1.0.0/16', '2a01:0:0:0:0:0:0:0/16']);
  assert.equal(siteList(SITES, 'nothing'), null);
});

test('what was typed: links, ports, addresses; not a site → null', () => {
  assert.deepEqual(targetOf('https://www.Example.com/a?b=1'), { host: 'www.example.com', port: 443 });
  assert.deepEqual(targetOf('example.com:8080'), { host: 'example.com', port: 8080 });
  assert.deepEqual(targetOf('[2a01::1]:80'), { host: '2a01::1', port: 80 });
  for (const bad of ['', 'two words', '300.1.1.1', 'exam', 'a..b']) assert.equal(targetOf(bad), null, bad);
});

test('the first line that matches decides, in the order of the cores', () => {
  const r = routing({ base: 'bypass-local', rules: [
    { outbound: 'direct', domain: ['geosite:shop'] }, { outbound: 'block', ip: ['5.1.2.0/24'] },
    { outbound: 'proxy', domain: ['domain:off.example'], enabled: false }, { outbound: 'direct', domain: ['domain:port.example'], port: ['8000-8100'] },
    { outbound: 'direct', network: 'udp', domain: ['domain:udp.example'] }, { outbound: 'proxy', process: ['a.exe'] },
  ] }, { country: 'de' });
  for (const [text, want] of [['www.shop.example', 'direct rule'], ['notshop.example', 'proxy rest'], ['megastore.net', 'direct rule'], ['buy7.io', 'direct rule'],
    ['5.1.2.3', 'block rule'], ['5.1.9.9', 'direct country'], ['2a01::5', 'direct country'], ['x.ads.example', 'block ads'], ['bank.de', 'direct country'],
    ['192.168.1.1', 'direct lan'], ['localhost', 'direct lan'], ['port.example:8050', 'direct rule'], ['port.example', 'proxy rest'], ['udp.example', 'proxy rest'], ['off.example', 'proxy rest']]) assert.equal(goes(text, r), want, text);
  assert.equal(checkRoute(targetOf('bank.de'), r, lookup).apps, true, 'a.exe goes another way');
  assert.equal(checkRoute(targetOf('other.org'), r, lookup).apps, false, 'the same way');
  assert.equal(goes('other.org', routing({ base: 'direct' })), 'direct rest');
});

test('a country as a rule: its sites or its addresses, in every core and in an export', () => {
  const r = routing({ blockAds: false, rules: [{ outbound: 'block', country: ['de', 'bad!'], domain: ['x.com'], port: ['443'] }] });
  assert.deepEqual([r.rules[0].country, r.rules[0].domain], [['de'], []]);
  assert.equal(goes('bank.de', r), 'block rule');
  const server = parseLink('vless://b831381d-6324-4d53-ad4f-8cda48b30811@a.example:443?security=tls#x');
  const x = buildXrayConfig(server, DEFAULT_SETTINGS, r).routing.rules.filter((q) => q.outboundTag === 'block');
  assert.ok(x.some((q) => q.domain && !q.ip && q.port === '443') && x.some((q) => q.ip && !q.domain && q.port === '443'), JSON.stringify(x));
  const lines = ruleLines(r.rules[0]);
  assert.ok(lines.length === 2 && lines.every((l) => /DST-PORT,443/.test(l) && l.endsWith('REJECT')), lines.join('\n'));
  const back = importRules(JSON.stringify(exportRules({ name: 'x', rules: r.rules }))).rules;
  assert.equal(back.length, 2);
});

test('sing-box: lists in the rules become rule sets; a missing list matches nothing; name and address must both match', () => {
  const r = routing({ blockAds: false, rules: [
    { outbound: 'direct', domain: ['geosite:shop', 'domain:a.com'] }, { outbound: 'block', domain: ['geosite:nothing'] },
    { outbound: 'direct', domain: ['domain:b.com'], ip: ['1.1.1.1'], process: ['a.exe'] }, { outbound: 'block', ip: ['geoip:!de'] },
  ] });
  const server = parseLink('vless://b831381d-6324-4d53-ad4f-8cda48b30811@a.example:443?security=tls#x');
  const config = buildSingBoxConfig(server, DEFAULT_SETTINGS, r);
  const { rules, rule_set: sets } = config.route;
  const list = sets.find((s) => s.type === 'inline' && s.rules[0].domain_suffix);
  assert.deepEqual(list.rules[0], { domain: ['one.example'], domain_suffix: ['shop.example'], domain_keyword: ['store'], domain_regex: ['^buy[0-9]+\\.'] });
  assert.ok(rules.some((q) => q.outbound === 'direct' && (q.domain_suffix || []).includes('a.com') && q.rule_set.includes(list.tag)));
  assert.equal(rules.filter((q) => q.action === 'reject').length, 1, 'the unknown list makes no rule');
  const both = rules.find((q) => q.type === 'logical');
  assert.deepEqual(both, { type: 'logical', mode: 'and', rules: [{ domain_suffix: ['b.com'] }, { ip_cidr: ['1.1.1.1'], process_name: ['a.exe'] }], outbound: 'direct' });
  // Under TUN the program of such a rule is found by its own port as well.
  assert.deepEqual(splitPrograms(config, 'sing-box'), [['a.exe']]);
  addProgramPorts(config, 'sing-box', [{ process: ['a.exe'], port: 5 }]);
  assert.deepEqual(config.route.rules.filter((q) => q.type === 'logical').map((q) => q.rules[1]), [{ ip_cidr: ['1.1.1.1'], process_name: ['a.exe'] }, { ip_cidr: ['1.1.1.1'], inbound: ['app-0'] }]);
});
