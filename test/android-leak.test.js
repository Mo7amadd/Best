'use strict';
// Android: what the leak test concludes from the facts (assets/web/js/leak.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const js = (name) => fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'assets', 'web', 'js', name), 'utf8');
const { judge, readAddress } = new Function(`${js('leak.js').replace(/^export /gm, '')}\nreturn { judge, readAddress };`)();

const trace = (ip, loc) => `fl=1\nip=${ip}\nts=1\nloc=${loc}\n`;
const good = (more = {}) => ({
  mode: 'vpn', ipv6: false, server: trace('203.0.113.5', 'DE'), own: trace('198.51.100.9', 'IR'), own6: null, server6: null,
  system: { v4: true, v6: true, dns: true }, lockdown: false, apps: 'all', count: 0, ...more,
});
const row = (r, id) => { const x = r.rows.find((y) => y.id === id); return x && `${x.state} ${x.text}`; };

test('all in the tunnel: safe, with both addresses', () => {
  const r = judge(good());
  assert.equal(r.verdict, 'safe');
  assert.deepEqual([r.exit, r.own], [{ ip: '203.0.113.5', cc: 'DE' }, { ip: '198.51.100.9', cc: 'IR' }]);
  assert.equal(row(r, 'ipv6'), 'ok closed');
  assert.equal(r.tip, true);
  assert.equal(judge(good({ lockdown: true })).tip, false);
});

test('a leak is a leak, whatever the rest says', () => {
  assert.equal(row(judge(good({ server: trace('198.51.100.9', 'IR') })), 'ip'), 'bad same');
  assert.equal(row(judge(good({ system: { v4: false, v6: true, dns: true } })), 'apps'), 'bad out');
  assert.equal(row(judge(good({ system: { v4: true, v6: true, dns: false } })), 'dns'), 'bad outside');
  const direct = judge(good({ direct: true }));
  assert.deepEqual([direct.verdict, row(direct, 'ip'), direct.exit], ['leak', 'bad direct', direct.own]);
  const six = { ipv6: true, own6: trace('2001:db8:1::1', 'IR'), server6: trace('2001:db8:1::1', 'IR') };
  assert.equal(row(judge(good(six)), 'ipv6'), 'bad own');
  for (const f of [{ server: trace('198.51.100.9', 'IR') }, { system: { v4: false, v6: true, dns: true }, apps: 'exclude' }, six]) assert.equal(judge(good(f)).verdict, 'leak');
});

test('no answer is never called safe', () => {
  for (const f of [{ server: null }, { server: '<html>blocked</html>' }, { system: null }, { ipv6: true, own6: trace('2001:db8:1::1', 'IR') }]) assert.equal(judge(good(f)).verdict, 'unknown');
  const r = judge(good({ own: null })); // the phone's own address is only for comparing
  assert.equal(r.verdict, 'safe');
  assert.equal(row(r, 'ip'), 'ok exit');
});

test('IPv6 through the VPN', () => {
  assert.equal(row(judge(good({ ipv6: true, own6: trace('2001:db8:1::1', 'IR'), server6: trace('2001:db8:9::1', 'DE') })), 'ipv6'), 'ok tunnel');
  assert.equal(row(judge(good({ ipv6: true, system: { v4: true, v6: false, dns: true } })), 'ipv6'), 'ok closed');
});

test('apps left out by the user, and "proxy only"', () => {
  for (const apps of ['include', 'exclude']) {
    const r = judge(good({ apps, count: 3 }));
    assert.deepEqual([r.verdict, row(r, 'apps'), r.count], ['part', `warn ${apps}`, 3]);
  }
  const r = judge(good({ mode: 'proxy', system: null }));
  assert.deepEqual([r.verdict, r.rows.map((x) => x.id), r.tip], ['part', ['ip', 'apps'], false]);
});

test('addresses of other services; every text exists in the five languages', () => {
  assert.deepEqual(readAddress('{"ip":"203.0.113.5","country":"DE"}'), { ip: '203.0.113.5', cc: 'DE' });
  assert.equal(readAddress('{"ip":"<b>x</b>"}'), null);
  const strings = js('strings.js');
  for (const [, id, text] of js('leak.js').matchAll(/row\('(\w+)', [^;]*?'(\w+)'\)/g)) assert.equal(strings.split(`lt_${id}_${text}:`).length, 6, `lt_${id}_${text}`);
  for (const k of new Set([...js('app.js').matchAll(/'(lt_\w+)'/g)].map((m) => m[1]))) assert.equal(strings.split(` ${k}:`).length, 6, k);
});
