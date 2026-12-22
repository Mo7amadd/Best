'use strict';
// Latency (TCP ping and real delay through the proxy) and download speed tests.

const net = require('net');
const tls = require('tls');
const http = require('http');
const dgram = require('dgram');
const dns = require('dns');
const os = require('os');
const crypto = require('crypto');

/**
 * Why a test failed, short and readable, for the log (error codes and messages of Node and the
 * proxy). `why` is an optional object whose `reason` is set when a test returns -1.
 */
function reasonOf(e) {
  const code = e && e.code ? String(e.code) : '';
  const known = {
    ECONNREFUSED: 'connection refused', ECONNRESET: 'connection reset', ETIMEDOUT: 'timeout', EPIPE: 'connection closed',
    ENOTFOUND: 'name not found', EAI_AGAIN: 'name not found', EHOSTUNREACH: 'host unreachable', ENETUNREACH: 'network unreachable',
  };
  if (known[code]) return known[code];
  if (/^(ERR_TLS|CERT_|UNABLE_TO|DEPTH_ZERO|SELF_SIGNED|ERR_SSL)/.test(code)) return `TLS: ${code}`;
  const msg = String((e && e.message) || e || 'failed').split('\n')[0];
  return (code && !msg.includes(code) ? `${msg} (${code})` : msg).slice(0, 120);
}
const fail = (why, reason) => { if (why) why.reason = reason; return -1; };

/**
 * This computer's own IPv4 addresses. While TUN is on it answers every connection itself; one made
 * from the address of a real network adapter goes past it (Windows picks the adapter by the address).
 */
function ownAddresses() {
  return Object.entries(os.networkInterfaces()).filter(([name]) => name !== 'BestTun')
    .flatMap(([, list]) => (list || []).filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map((a) => a.address));
}

/** Open TCP connections to all `ways` ({ host, localAddress }) at once: the ms of the first that opens, or -1. */
function firstOpen(ways, port, timeout, why) {
  return new Promise((resolve) => {
    const start = performance.now();
    const socks = [];
    let left = ways.length;
    let last = '';
    const done = (v) => { for (const x of socks) x.destroy(); resolve(v); };
    if (!left) { resolve(fail(why, 'no address')); return; }
    for (const way of ways) {
      const sock = net.connect({ ...way, port, timeout });
      socks.push(sock);
      let over = false;
      const bad = (reason) => {
        if (over) return;
        over = true;
        sock.destroy();
        if (reason === 'timeout' || !last) last = reason;
        if (--left === 0) done(fail(why, last));
      };
      sock.once('connect', () => done(Math.round(performance.now() - start)));
      sock.once('timeout', () => bad('timeout'));
      sock.on('error', (e) => bad(reasonOf(e)));
    }
  });
}

const FAKE_IP = /^(198\.1[89]\.|f[cd])/i; // TUN's FakeIP: an address that only means something inside the tunnel

/** The addresses of a server, each from every one of `locals` (null = whatever way Windows picks); null = cannot be told. */
async function waysTo(host, timeout, locals) {
  let ips = [host];
  if (!net.isIP(host)) {
    let timer;
    try {
      const all = dns.promises.lookup(host, { all: true, verbatim: true });
      all.catch(() => {});
      const r = await Promise.race([all, new Promise((_, no) => { timer = setTimeout(() => no(new Error('timeout')), timeout); })]);
      ips = r.map((x) => x.address).slice(0, 8);
    } catch { return null; } finally { clearTimeout(timer); }
  }
  if (!locals) return ips.map((ip) => ({ host: ip }));
  if (!locals.length || ips.some((ip) => net.isIPv6(ip) || FAKE_IP.test(ip))) return null;
  return ips.flatMap((ip) => locals.map((localAddress) => ({ host: ip, localAddress })));
}

/** TCP ping: the milliseconds until the server's port opens, or -1. */
async function tcping(host, port, timeout = 3000, why = null, locals = null) {
  const ways = locals && await waysTo(host, timeout, locals);
  return firstOpen(ways || [{ host }], port, timeout, why);
}

/**
 * Is a server that speaks TCP certainly out of reach? Resolves '' when it answers or when it cannot
 * be told (a name that does not resolve here may still work in the core), else the short reason.
 * Every address of the name is tried at once: a broken IPv6 must not hide a working IPv4.
 */
async function deadTcp(host, port, timeout = 3000, locals = null) {
  const ways = await waysTo(host, timeout, locals);
  if (!ways || !ways.length) return '';
  const why = { reason: '' };
  return (await firstOpen(ways, port, timeout, why)) >= 0 ? '' : why.reason || 'failed';
}

const LEAST = 20; // no request gets less time than this (ms)

/**
 * One connection to the site of `url` through the local HTTP proxy on `port`: CONNECT, then TLS for
 * an https URL (the certificate is verified). Resolves { get, close }: `get` asks for the URL on that
 * same connection, as often as wanted, and never opens another one.
 */
function openSite(port, url, timeout) {
  const u = new URL(url);
  const secureSite = u.protocol === 'https:';
  const dest = `${u.hostname}:${u.port || (secureSite ? 443 : 80)}`;
  return new Promise((resolve, reject) => {
    let settled = false;
    let close = () => {};
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) { close(); reject(err); } else resolve(val);
    };
    const timer = setTimeout(() => finish(new Error('timeout')), timeout);
    const connect = http.request({ host: '127.0.0.1', port, method: 'CONNECT', path: dest, headers: { Host: dest } });
    close = () => connect.destroy();
    connect.on('error', (e) => finish(e));
    connect.on('connect', (res, socket) => {
      if (res.statusCode !== 200) { socket.destroy(); finish(new Error(`proxy ${res.statusCode}`)); return; }
      const ready = (sock) => {
        let used = false;
        const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
        agent.createConnection = (options, cb) => {
          if (!used) { used = true; return sock; }
          process.nextTick(cb, new Error('connection closed')); // never a second connection
          return undefined;
        };
        const get = (onResponse, onError) => {
          const req = http.request({ agent, host: u.hostname, method: 'GET', path: u.pathname + u.search, headers: { Host: u.host, 'User-Agent': 'Mozilla/5.0' } }, onResponse);
          req.on('error', onError);
          req.end();
          return req;
        };
        finish(null, { get, close: () => close() });
      };
      close = () => socket.destroy();
      socket.on('error', (e) => finish(e));
      if (!secureSite) { ready(socket); return; }
      const secure = tls.connect({ socket, servername: net.isIP(u.hostname.replace(/^\[|\]$/g, '')) ? '' : u.hostname, ALPNProtocols: ['http/1.1'] });
      close = () => { secure.destroy(); socket.destroy(); };
      secure.on('error', (e) => finish(e));
      secure.once('close', () => finish(new Error('connection closed')));
      secure.once('secureConnect', () => ready(secure));
    });
    connect.end();
  });
}

/** One small request on an open site: { status, ms } with the time to the response headers. */
function askOnce(site, timeout) {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const timer = setTimeout(() => reject(new Error('timeout')), Math.max(LEAST, timeout));
    const bad = (e) => { clearTimeout(timer); reject(e); };
    try {
      site.get((res) => {
        const ms = performance.now() - t0;
        // The answer must be read to its end before the connection can carry the next request.
        res.on('end', () => { clearTimeout(timer); resolve({ status: res.statusCode, ms, whole: true }); });
        res.on('error', () => { clearTimeout(timer); resolve({ status: res.statusCode, ms, whole: false }); });
        res.on('close', () => { clearTimeout(timer); resolve({ status: res.statusCode, ms, whole: false }); });
        let bytes = 0;
        res.on('data', (d) => { bytes += d.length; if (bytes > 262144) res.destroy(); }); // a big page: its headers were enough
      }, bad);
    } catch (e) { bad(e); }
  });
}

/**
 * Delay through a server: how long a request takes on a connection that is already open, which is
 * what browsing feels like. Setting the connection up (server, tunnel, TLS) takes several round
 * trips more; that time goes to `info.connect`.
 */
async function realDelay(port, url, timeout, why = null, info = null) {
  const t0 = performance.now();
  const left = () => timeout - (performance.now() - t0);
  let site = null;
  try {
    site = await openSite(port, url, timeout);
    const first = await askOnce(site, left());
    const total = performance.now() - t0;
    if (first.status < 200 || first.status >= 400) return fail(why, `HTTP ${first.status}`);
    if (info) info.connect = Math.max(1, Math.round(total));
    // Over https the tunnel is up before the first request; over http that request still opened it.
    let best = /^https:/i.test(url) ? first.ms : total;
    if (first.whole) {
      try {
        const second = await askOnce(site, Math.min(left(), best * 2 + 100));
        if (second.status >= 200 && second.status < 400) best = Math.min(best, second.ms);
      } catch { /* the site closes after one answer: the first one counts */ }
    }
    return Math.max(1, Math.round(best));
  } catch (e) {
    return fail(why, reasonOf(e));
  } finally {
    if (site) site.close();
  }
}

/** Speed so far without the start, while the connection still speeds up. `marks`: [seconds, bytes]. */
function speedOf(marks) {
  const [secs, bytes] = marks[marks.length - 1];
  const from = Math.min(1, secs * 0.3);
  let start = [0, 0];
  for (const m of marks) { if (m[0] > from) break; start = m; }
  return secs > start[0] ? (bytes - start[1]) / (secs - start[0]) / 1e6 : 0;
}

/** The number has settled: at least 2 s of data and less than 5% change within the last half second. */
function speedSettled(marks) {
  const secs = marks[marks.length - 1][0];
  if (secs < 2) return false;
  const before = marks.filter((m) => m[0] <= secs - 0.5);
  if (before.length < 2) return false;
  const now = speedOf(marks);
  return now > 0 && Math.abs(now - speedOf(before)) / now < 0.05;
}

/**
 * Download until the speed has settled, at most `seconds`, and return MB/s (decimal megabytes), or
 * -1 on failure. A server that sends nothing within `wait` ms has failed.
 */
async function speedTest(port, url, seconds = 5, onProgress = null, why = null, wait = 6000) {
  const t0 = performance.now();
  let site = null;
  try {
    site = await openSite(port, url, wait);
    return await new Promise((resolve, reject) => {
      let timer = setTimeout(() => reject(new Error('timeout')), Math.max(LEAST, wait - (performance.now() - t0)));
      site.get((res) => {
        if (res.statusCode < 200 || res.statusCode >= 400) { clearTimeout(timer); resolve(fail(why, `HTTP ${res.statusCode}`)); return; }
        const start = performance.now();
        const marks = [[0, 0]];
        let bytes = 0;
        let shown = 0;
        const secs = () => (performance.now() - start) / 1000;
        const end = () => {
          clearTimeout(timer);
          if (!bytes) { resolve(fail(why, 'no data received')); return; }
          marks.push([Math.max(secs(), 0.001), bytes]);
          resolve(Math.round(speedOf(marks) * 100) / 100);
        };
        clearTimeout(timer);
        timer = setTimeout(end, seconds * 1000); // also ends a download that has stalled
        res.on('data', (chunk) => {
          bytes += chunk.length;
          const at = secs();
          if (at - marks[marks.length - 1][0] < 0.1) return;
          marks.push([at, bytes]);
          if (onProgress && at - shown >= 0.25) { shown = at; onProgress(Math.round(speedOf(marks) * 100) / 100); }
          if (speedSettled(marks)) end();
        });
        res.on('end', end);
        res.on('error', end);
        res.on('close', end);
      }, (e) => { clearTimeout(timer); reject(e); });
    });
  } catch (e) {
    return fail(why, reasonOf(e));
  } finally {
    if (site) site.close();
  }
}

// ---------------------------------------------------------------- UDP
// Two kinds of question, so that one blocked port does not look like "no UDP": a time server (NTP)
// and, when it stays silent, a STUN server (what calls and games use).
const STUN = { host: 'stun.cloudflare.com', port: 3478 };
const STUN_COOKIE = Buffer.from([0x21, 0x12, 0xa4, 0x42]);

/** An NTP v3 question with a random time stamp, which the server copies into its answer. */
function ntpAsk() {
  const id = crypto.randomBytes(8);
  const body = Buffer.alloc(48);
  body[0] = 0x1b;
  id.copy(body, 40);
  return { id: id.toString('hex'), body };
}
function stunAsk() {
  const id = crypto.randomBytes(12);
  return { id: id.toString('hex'), body: Buffer.concat([Buffer.from([0, 1, 0, 0]), STUN_COOKIE, id]) };
}
/** The id an answer belongs to: '' = some other answer, null = not an answer at all. */
function answerId(msg) {
  if (msg.length <= 10) return null;
  const alen = msg[3] === 1 ? 4 : msg[3] === 4 ? 16 : msg[3] === 3 ? 1 + msg[4] : -1;
  if (alen < 0) return null;
  const p = msg.subarray(4 + alen + 2);
  if (!p.length) return null;
  if (p.length >= 20 && p.subarray(4, 8).equals(STUN_COOKIE)) return p.subarray(8, 20).toString('hex');
  return p.length >= 48 ? p.subarray(24, 32).toString('hex') : '';
}

/**
 * UDP test: ask `target` (host:port, a time server) through the local SOCKS5 inbound on `port`, and a
 * STUN server too when no answer comes at once. Returns the milliseconds of an answer once the
 * tunnel is up, or -1: whether the server carries UDP at all, and how fast.
 */
async function udpDelay(port, target = 'pool.ntp.org:123', timeout = 6000, why = null, second = STUN) {
  const m = /^\[?([^\]]+?)\]?:(\d{1,5})$/.exec(String(target).trim());
  const run = { stop: [] };
  const ask = (host, dport, make, limit, w) => udpAsk(port, { host, port: dport, make }, limit, w, run);
  const first = ask(m ? m[1] : 'pool.ntp.org', m ? Number(m[2]) : 123, ntpAsk, timeout, why);
  const later = Math.min(700, timeout / 2);
  const early = await Promise.race([first, new Promise((r) => setTimeout(r, later, null))]);
  if (early !== null || !second) return first;
  const other = ask(second.host, second.port, stunAsk, timeout - later, null);
  const won = await Promise.race([first, other].map((p) => p.then((v) => (v >= 0 ? v : Promise.all([first, other]).then((x) => Math.max(...x))))));
  for (const stop of run.stop) stop();
  return won;
}

/** One question asked again and again over its own UDP association (some servers tie an association to one target). */
function udpAsk(port, ask, timeout, why, run) {
  return new Promise((resolve) => {
    let settled = false;
    let udp = null;
    const timers = [];
    let stage = 0;
    let buf = Buffer.alloc(0);
    const sent = new Map(); // id of a question → when it left
    let first = 0; // when the first question left
    let warm = null; // the second round: { id, ms (of the first round) }
    const tcp = net.connect({ host: '127.0.0.1', port });
    const done = (v, reason = '') => {
      if (settled) return;
      settled = true;
      if (v < 0 && why) why.reason = reason || 'failed';
      for (const t of timers) { clearTimeout(t); clearInterval(t); }
      tcp.destroy();
      if (udp) { try { udp.close(); } catch { /* closed */ } }
      resolve(v < 0 ? v : Math.max(1, Math.round(v)));
    };
    run.stop.push(() => done(-1, 'stopped'));
    timers.push(setTimeout(() => done(-1, stage === 2 ? 'no UDP answer' : 'timeout'), timeout));
    tcp.on('error', (e) => done(-1, reasonOf(e)));
    tcp.on('close', () => done(-1, 'proxy closed the connection')); // the UDP association lives as long as this connection
    tcp.on('connect', () => tcp.write(Buffer.from([5, 1, 0]))); // SOCKS5, no authentication
    tcp.on('data', (d) => {
      if (stage === 2) return;
      buf = Buffer.concat([buf, d]);
      if (stage === 0) {
        if (buf.length < 2) return;
        if (buf[0] !== 5 || buf[1] !== 0) { done(-1, 'SOCKS refused'); return; }
        buf = buf.subarray(2);
        stage = 1;
        tcp.write(Buffer.from([5, 3, 0, 1, 0, 0, 0, 0, 0, 0])); // UDP ASSOCIATE
      }
      if (buf.length < 4) return;
      if (buf[1] !== 0) { done(-1, 'UDP not allowed by the proxy'); return; }
      const atyp = buf[3];
      const alen = atyp === 1 ? 4 : atyp === 4 ? 16 : atyp === 3 ? 1 + (buf[4] || 0) : -1;
      if (alen < 0) { done(-1, 'bad SOCKS answer'); return; }
      if (buf.length < 4 + alen + 2) return;
      let relay = '127.0.0.1';
      if (atyp === 1) relay = Array.from(buf.subarray(4, 8)).join('.');
      else if (atyp === 4) relay = buf.subarray(4, 20).toString('hex').match(/.{4}/g).join(':');
      if (relay === '0.0.0.0' || /^0+(:0+)*$/.test(relay)) relay = '127.0.0.1';
      const relayPort = buf.readUInt16BE(4 + alen);
      stage = 2;
      udp = dgram.createSocket(relay.includes(':') ? 'udp6' : 'udp4');
      const fire = () => {
        if (settled) return '';
        const { id, body } = ask.make();
        const name = Buffer.from(ask.host);
        sent.set(id, performance.now());
        udp.send(Buffer.concat([Buffer.from([0, 0, 0, 3, name.length]), name, Buffer.from([ask.port >> 8, ask.port & 255]), body]), relayPort, relay, () => {});
        return id;
      };
      udp.on('error', (e) => done(-1, reasonOf(e)));
      udp.on('message', (msg) => {
        const now = performance.now();
        const id = answerId(msg);
        if (id === null) return;
        const at = sent.get(id);
        if (warm) { if (id === warm.id) done(Math.min(warm.ms, now - at)); return; }
        const ms = now - (at || first);
        if (!at) { done(ms); return; } // a target of the user's own that answers in its own way
        // The first answer also paid for opening the tunnel: ask once more, the answer to that is the delay.
        warm = { ms, id: fire() };
        timers.push(setTimeout(() => done(ms), ms + 50));
      });
      first = performance.now();
      fire();
      timers.push(setInterval(() => { if (!warm) fire(); }, 1500)); // UDP may drop a packet: ask again
    });
  });
}

async function pool(items, concurrency, fn, isCancelled) {
  let i = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (i < items.length && !isCancelled()) {
      const idx = i++;
      await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
}

module.exports = { ownAddresses, tcping, deadTcp, realDelay, speedTest, speedOf, speedSettled, udpDelay, pool, reasonOf };
