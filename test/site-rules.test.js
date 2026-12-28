'use strict';
// "This site always …" on the Connections page (renderer/site-rules.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { sanitizeRule } = require('../src/core/routing');

const load = () => import(`file://${path.join(__dirname, '..', 'renderer', 'site-rules.js').replace(/\\/g, '/')}`);

test('the site of an address: its own name, never a whole country ending or a shared host', async () => {
  const { siteOf } = await load();
  const of = (host) => { const s = siteOf(host); return `${s.key} ${s.site}`; };
  assert.equal(of('www.youtube.com'), 'domain youtube.com');
  assert.equal(of('RR3---sn-4g5e.googlevideo.com.'), 'domain googlevideo.com');
  assert.equal(of('news.bbc.co.uk'), 'domain bbc.co.uk');
  assert.equal(of('bbc.co.uk'), 'domain bbc.co.uk');
  assert.equal(of('www.sharif.ac.ir'), 'domain sharif.ac.ir');
  assert.equal(of('t.co'), 'domain t.co');
  assert.equal(of('someone.github.io'), 'domain someone.github.io');
  assert.equal(of('d111.cloudfront.net'), 'domain d111.cloudfront.net');
  assert.equal(of('localhost'), 'domain localhost');
  assert.equal(of('192.168.1.1'), 'ip 192.168.1.1');
  assert.equal(of('[2606:4700::1]'), 'ip 2606:4700::1');
});

test('one rule per site, on top; choosing again changes it, removing leaves the others alone', async () => {
  const { siteOf, siteRoute, withSiteRule } = await load();
  const other = sanitizeRule({ outbound: 'block', domain: ['domain:youtube.com', 'domain:example.com'] });
  const yt = siteOf('www.youtube.com');
  const save = (rules) => rules.map(sanitizeRule);
  let rules = save(withSiteRule([other], yt, 'direct'));
  assert.deepEqual([rules.length, rules[0].domain, rules[0].outbound, rules[0].remark], [2, ['domain:youtube.com'], 'direct', 'youtube.com']);
  assert.equal(siteRoute(rules, yt), 'direct');
  const { id } = rules[0];
  rules = save(withSiteRule(rules, yt, 'proxy'));
  assert.deepEqual([rules.length, rules[0].id, siteRoute(rules, yt)], [2, id, 'proxy']);
  rules = save(withSiteRule(rules, siteOf('10.0.0.7'), 'block'));
  assert.deepEqual([rules.length, rules[0].ip], [3, ['10.0.0.7']]);
  rules = withSiteRule(withSiteRule(rules, yt, ''), siteOf('10.0.0.7'), '');
  assert.deepEqual(rules, [other]);
  // a rule with a second condition is the user's own: never taken for the site's rule
  const own = sanitizeRule({ outbound: 'proxy', domain: ['domain:youtube.com'], port: ['443'] });
  assert.equal(siteRoute([own], yt), '');
  assert.equal(withSiteRule([own], yt, '').length, 1);
});
