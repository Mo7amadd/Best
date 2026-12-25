'use strict';
// The Connections page with Xray: destinations read from its log (renderer/destinations.js)
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const load = () => import(`file://${path.join(__dirname, '..', 'renderer', 'destinations.js').replace(/\\/g, '/')}`);

test('every way Xray writes a destination is understood', async () => {
  const { parseDestination } = await load();
  const of = (text) => { const d = parseDestination(text); return d && `${d.network} ${d.host} ${d.port} ${d.route}`; };
  assert.strictEqual(of('→ tcp:example.com:443 [socks-in >> proxy]'), 'tcp example.com 443 proxy');
  assert.strictEqual(of('→ udp:8.8.8.8:53 [socks-in -> direct]'), 'udp 8.8.8.8 53 direct');
  assert.strictEqual(of('→ tcp:[2606:4700::1]:443 [socks-in >> proxy]'), 'tcp [2606:4700::1] 443 proxy');
  assert.strictEqual(of('→ example.com:443 [http-in >> block]'), 'tcp example.com 443 block');
  assert.strictEqual(of('→ http://example.com/a?b=1 [http-in >> proxy]'), 'tcp example.com 80 proxy');
  assert.strictEqual(of('→ http://example.com:8080/ [http-in >> m-0]'), 'tcp example.com 8080 proxy');
  assert.strictEqual(of('Xray 26.12.22 started'), null);
});

test('one row for each destination, newest first, from the last start on', async () => {
  const { destinations } = await load();
  const x = (time, text) => ({ source: 'xray', time, text });
  const rows = destinations([
    x('10:00:00', '→ tcp:old.com:443 [socks-in >> proxy]'),
    { source: 'app', time: '10:00:01', text: 'starting xray → server' },
    x('10:00:02', '→ tcp:a.com:443 [socks-in >> proxy]'),
    x('10:00:03', '→ tcp:b.com:443 [socks-in >> direct]'),
    x('10:00:04', '→ tcp:a.com:443 [socks-in >> proxy]'),
  ]);
  assert.deepStrictEqual(rows.map((r) => [r.host, r.count, r.last]), [['a.com', 2, '10:00:04'], ['b.com', 1, '10:00:03']]);
});
