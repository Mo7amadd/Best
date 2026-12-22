'use strict';
// The server tests: delay, speed and UDP measured against local stand-ins, and the way many servers
// are run together (one bad config, dead servers, cancelling).
const test = require('node:test');
const assert = require('node:assert');
const net = require('net');
const http = require('http');
const dgram = require('dgram');
const dns = require('dns');
const tester = require('../electron/tester');
const { measureAll, plainTcp, limiter, freePorts } = require('../electron/testrun');
const { sanitizeSettings, DEFAULT_SETTINGS } = require('../src/core/settings');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));

/** A local HTTP proxy (CONNECT) whose tunnels take `setup` ms to come up. */
async function proxy(t, setup = 0) {
  const srv = http.createServer();
  const socks = new Set();
  let tunnels = 0;
  srv.on('connect', (req, sock) => {
    tunnels++;
    socks.add(sock);
    const [host, port] = req.url.split(':');
    sock.on('error', () => {});
    sock.write('HTTP/1.1 200 OK\r\n\r\n'); // like the cores: answered before the server is reached
    sock.pause();
    setTimeout(() => {
      const up = net.connect({ host, port: Number(port) }, () => { sock.pipe(up); up.pipe(sock); });
      socks.add(up);
      up.on('error', () => sock.destroy());
      sock.on('close', () => up.destroy());
    }, setup);
  });
  const port = await listen(srv);
  t.after(() => { for (const s of socks) s.destroy(); srv.close(); });
  return { port, tunnels: () => tunnels };
}
async function site(t, handler) {
  const srv = http.createServer(handler);
  const port = await listen(srv);
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  return `http://127.0.0.1:${port}/x`;
}

test('delay: the time of a request on an open connection; connecting is reported apart', async (t) => {
  const p = await proxy(t, 400);
  const url = await site(t, (q, r) => setTimeout(() => { r.statusCode = 204; r.end(); }, 30));
  const info = {};
  const ms = await tester.realDelay(p.port, url, 3000, null, info);
  assert.ok(ms >= 25 && ms < 250, `delay ${ms}`);
  assert.ok(info.connect >= 400, `connect ${info.connect}`);
  assert.strictEqual(p.tunnels(), 1);
});

test('delay: a site that closes after one answer still gives a result, on one connection', async (t) => {
  const p = await proxy(t, 0);
  const url = await site(t, (q, r) => { r.setHeader('Connection', 'close'); r.end('hello'); });
  assert.ok(await tester.realDelay(p.port, url, 2000) > 0);
  await wait(50);
  assert.strictEqual(p.tunnels(), 1);
});

test('delay: an error page, a silent server and a closed proxy port fail with a reason', async (t) => {
  const p = await proxy(t, 0);
  const why = {};
  assert.strictEqual(await tester.realDelay(p.port, await site(t, (q, r) => { r.statusCode = 503; r.end(); }), 2000, why), -1);
  assert.strictEqual(why.reason, 'HTTP 503');
  const t0 = Date.now();
  assert.strictEqual(await tester.realDelay(p.port, await site(t, () => {}), 400, why), -1);
  assert.strictEqual(why.reason, 'timeout');
  assert.ok(Date.now() - t0 < 1500);
  const { base, release } = await freePorts(1); release();
  assert.strictEqual(await tester.realDelay(base, 'https://example.org/', 2000, why), -1);
  assert.strictEqual(why.reason, 'connection refused');
});

test('speed: ends once the number is steady and leaves out the slow start', () => {
  const marks = [[0, 0]];
  let end = 0;
  for (let i = 1; i <= 50 && !end; i++) {
    const secs = i / 10;
    marks.push([secs, secs <= 0.5 ? secs * 1e5 : 5e4 + (secs - 0.5) * 4e6]); // half a second of slow start, then 4 MB/s
    if (tester.speedSettled(marks)) end = secs;
  }
  assert.ok(end >= 2 && end <= 3, `ended at ${end}`);
  assert.ok(Math.abs(tester.speedOf(marks) - 4) < 0.05, `speed ${tester.speedOf(marks)}`);
  assert.strictEqual(tester.speedSettled([[0, 0], [0.5, 1e6], [1, 2e6]]), false); // too early to tell
});

test('speed: a real download, a stalled one and an empty one', async (t) => {
  const p = await proxy(t, 0);
  const steady = await site(t, (q, r) => { const iv = setInterval(() => r.write(Buffer.alloc(100000)), 50); r.on('close', () => clearInterval(iv)); });
  let shown = 0;
  let t0 = Date.now();
  const v = await tester.speedTest(p.port, steady, 5, (x) => { shown = x; });
  assert.ok(v > 1 && v < 2.6, `speed ${v}`);
  assert.ok(Date.now() - t0 < 4900, 'did not stop early');
  assert.ok(shown > 0);
  const why = {};
  t0 = Date.now();
  assert.strictEqual(await tester.speedTest(p.port, await site(t, () => {}), 5, null, why, 500), -1);
  assert.strictEqual(why.reason, 'timeout');
  assert.ok(Date.now() - t0 < 1500, 'a silent server held the test');
  assert.strictEqual(await tester.speedTest(p.port, await site(t, (q, r) => r.end()), 5, null, why), -1);
  assert.strictEqual(why.reason, 'no data received');
});

/** A SOCKS5 server with UDP; `answer(kind, body)` returns the answer to an NTP or STUN question or null. */
async function socksUdp(t, answer) {
  const relay = dgram.createSocket('udp4');
  await new Promise((r) => relay.bind(0, '127.0.0.1', r));
  const asked = [];
  relay.on('message', (msg, from) => {
    const head = 4 + 1 + msg[4] + 2;
    const body = msg.subarray(head);
    const kind = body.length === 48 ? 'ntp' : 'stun';
    asked.push(kind);
    const a = answer(kind, body, asked.length);
    if (a) setTimeout(() => relay.send(Buffer.concat([Buffer.from([0, 0, 0, 1, 1, 1, 1, 1, 0, 123]), a.body]), from.port, from.address), a.after || 0);
  });
  const srv = net.createServer((c) => {
    let n = 0;
    c.on('error', () => {});
    c.on('data', () => {
      if (n++ === 0) { c.write(Buffer.from([5, 0])); return; }
      const b = Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]); b.writeUInt16BE(relay.address().port, 8); c.write(b);
    });
  });
  const port = await listen(srv);
  t.after(() => { relay.close(); srv.close(); });
  return { port, asked };
}
const ntpAnswer = (q) => { const b = Buffer.alloc(48); q.copy(b, 24, 40, 48); return b; };
const stunAnswer = (q) => { const b = Buffer.from(q); b[0] = 1; b[1] = 1; return b; };

test('UDP: the second answer counts (the first one also opened the tunnel)', async (t) => {
  const s = await socksUdp(t, (kind, q, n) => ({ body: ntpAnswer(q), after: n === 1 ? 300 : 20 }));
  const ms = await tester.udpDelay(s.port, 'time.test:123', 3000);
  assert.ok(ms >= 15 && ms < 200, `udp ${ms}`);
  assert.deepStrictEqual(s.asked, ['ntp', 'ntp']);
});

test('UDP: a blocked time server is not "no UDP" when STUN answers; silence is', async (t) => {
  const s = await socksUdp(t, (kind, q) => (kind === 'stun' ? { body: stunAnswer(q) } : null));
  assert.ok(await tester.udpDelay(s.port, 'time.test:123', 3000) > 0);
  assert.ok(s.asked.includes('ntp') && s.asked.includes('stun'));
  const why = {};
  const silent = await socksUdp(t, () => null);
  assert.strictEqual(await tester.udpDelay(silent.port, 'time.test:123', 900, why), -1);
  assert.strictEqual(why.reason, 'no UDP answer');
});

test('UDP: a target of the user\'s own that answers in its own way is accepted', async (t) => {
  const s = await socksUdp(t, (kind) => (kind === 'ntp' ? { body: Buffer.from('some other answer') } : null));
  assert.ok(await tester.udpDelay(s.port, 'my.test:5000', 2000) > 0);
});

test('quick check: closed port = dead, open port or unknown name = not ruled out', async (t) => {
  const srv = net.createServer((c) => c.destroy());
  const port = await listen(srv);
  t.after(() => srv.close());
  assert.strictEqual(await tester.deadTcp('127.0.0.1', port, 2000), '');
  const { base, release } = await freePorts(1); release();
  assert.notStrictEqual(await tester.deadTcp('127.0.0.1', base, 2500), '');
  t.mock.method(dns.promises, 'lookup', async () => { throw new Error('ENOTFOUND'); });
  assert.strictEqual(await tester.deadTcp('no-such-name.invalid', 443, 1500), '');
  // From chosen own addresses (TUN on): IPv6 and FakeIP addresses say nothing, a refused port does.
  assert.strictEqual(await tester.deadTcp('127.0.0.1', port, 2000, ['127.0.0.1']), '');
  assert.notStrictEqual(await tester.deadTcp('127.0.0.1', base, 2500, ['127.0.0.1']), '');
  for (const ip of ['::1', '198.18.0.7']) assert.strictEqual(await tester.deadTcp(ip, base, 300, ['127.0.0.1']), '', ip);
  assert.strictEqual(await tester.deadTcp('127.0.0.1', base, 300, []), '');
});

test('quick check is only for servers reached with plain TCP', () => {
  const s = (o) => ({ address: 'a.test', port: 443, protocol: 'vless', ...o });
  assert.ok(plainTcp(s({})) && plainTcp(s({ network: 'ws' })) && plainTcp(s({ protocol: 'anytls' })));
  for (const o of [{ network: 'kcp' }, { network: 'quic' }, { network: 'xhttp', alpn: ['h3'] }, { via: 'abcdef' }, { plugin: 'v2ray-plugin' },
    { protocol: 'hysteria2' }, { protocol: 'tuic' }, { protocol: 'wireguard' }, { protocol: 'masque' }, { protocol: 'naive', network: 'quic' }, { address: '' }]) {
    assert.strictEqual(plainTcp(s(o)), false, JSON.stringify(o));
  }
});

test('limiter never runs more than its number at a time', async () => {
  const run = limiter(3);
  let now = 0; let most = 0;
  await Promise.all(Array.from({ length: 20 }, () => run(async () => { now++; most = Math.max(most, now); await wait(3); now--; })));
  assert.strictEqual(most, 3);
});

/** measureAll with stand-ins for the cores and the measurements. */
async function together(t, list, kind, { delay = async () => 100, dead = () => '', run = { cancelled: false }, onResult = null } = {}) {
  const real = { ...tester };
  t.after(() => Object.assign(tester, real));
  const byPort = new Map();
  const log = { started: 0, live: 0, most: 0, measured: [], results: new Map(), order: [] };
  const measure = (field, fn) => async (port) => {
    log.live++; log.most = Math.max(log.most, log.live);
    log.measured.push(`${field} ${byPort.get(port).id}`);
    try { return await fn(byPort.get(port)); } finally { log.live--; }
  };
  tester.realDelay = measure('delay', delay);
  tester.udpDelay = measure('udp', async () => 50);
  tester.speedTest = measure('speed', async () => 3);
  tester.deadTcp = async (host) => dead(host);
  let running = 0;
  const cores = {
    startTestCore: async (part, settings, core, base) => {
      log.started++;
      if (part.some((s) => s.bad)) throw new Error('bad config');
      running++;
      part.forEach((s, i) => byPort.set(base + i, s));
      return { ports: part.map((s, i) => base + i), stop: async () => { running--; } };
    },
  };
  const ctx = { settings: { ...DEFAULT_SETTINGS }, cores, coreOf: (s) => s.core || 'xray', withDefaults: (s) => s, locals: null, log: () => {}, nameOf: (s) => s.id };
  await measureAll(ctx, run, list, kind, {
    started: () => {}, speed: () => {},
    result: (s, field, value, x) => { log.results.set(`${field} ${s.id}`, { value, ...x }); if (onResult) onResult(run); },
  });
  assert.strictEqual(running, 0, 'a test core was left running');
  return log;
}
const many = (n, o = () => ({})) => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, protocol: 'vless', address: `h${i}.test`, port: 443, ...o(i) }));

test('together: one bad config fails alone, every other server is measured once', async (t) => {
  const log = await together(t, many(150, (i) => ({ bad: i === 70, core: i % 5 ? 'xray' : 'sing-box' })), 'real', { delay: async () => { await wait(2); return 100; } });
  assert.strictEqual(log.results.size, 150);
  assert.strictEqual(log.results.get('delay s70').value, -1);
  assert.strictEqual([...log.results.values()].filter((r) => r.value === 100).length, 149);
  assert.strictEqual(new Set(log.measured).size, 149);
  assert.strictEqual(log.measured.length, 149);
  assert.ok(log.started < 40, `${log.started} core starts`);
  assert.ok(log.most <= DEFAULT_SETTINGS.testParallel && log.most > 8, `${log.most} at a time`);
});

test('together: unreachable servers are never measured', async (t) => {
  const dead = (host) => (Number(host.slice(1, -5)) < 90 ? 'timeout' : '');
  const log = await together(t, many(100), 'real', { dead });
  assert.strictEqual(log.measured.length, 10);
  assert.deepStrictEqual([log.results.get('delay s5').value, log.results.get('delay s5').reason], [-1, 'timeout']);
});

test('together: a full test asks for UDP only where the delay worked; speed runs one at a time', async (t) => {
  const log = await together(t, many(10), 'all', { delay: async (s) => (s.id === 's3' ? -1 : 100) });
  assert.strictEqual(log.measured.filter((x) => x.startsWith('udp')).length, 9);
  assert.strictEqual(log.results.get('delay s3').last, true);
  assert.strictEqual(log.results.get('delay s4').last, false);
  assert.strictEqual(log.results.get('udp s4').last, true);
  const speed = await together(t, many(70), 'speed');
  assert.strictEqual(speed.most, 1);
  assert.deepStrictEqual(speed.measured, many(70).map((s) => `speed ${s.id}`));
});

test('together: stopping ends it soon and stops the cores', async (t) => {
  const log = await together(t, many(300), 'real', { delay: async () => { await wait(5); return 100; }, onResult: (run) => { run.cancelled = true; } });
  assert.ok(log.results.size < 100, `${log.results.size} results after stopping`);
});

test('32 at a time on the desktop; a number chosen in an older version stays; Android keeps its own', () => {
  const p = (o) => sanitizeSettings(o).testParallel;
  assert.deepStrictEqual([p({}), p({ testConcurrency: 8 }), p({ testConcurrency: 5 })], [32, 32, 5]);
  assert.deepStrictEqual([p({ testParallel: 8 }), p({ testParallel: 64 }), p({ testParallel: 999 })], [8, 64, 32]);
  assert.strictEqual(sanitizeSettings({}).testConcurrency, 8);
});
