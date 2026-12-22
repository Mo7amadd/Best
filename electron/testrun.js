'use strict';
// Runs the server tests: which servers share a test core, how many are measured at a time, and
// dropping the unreachable ones early. The measurements themselves are in tester.js.

const net = require('net');
const tester = require('./tester');
const { xrayTestConfig } = require('../src/core/custom');
const { cleanText } = require('../src/core/util');

const BLOCK = 64; // servers in one test core
const BLOCKS = 3; // test cores of that size at a time
const FULL_CORES = 6; // full JSON configs at a time: each needs a core of its own
const CHECKS = 128; // reachability checks at a time
const TUNNEL_MS = 15000; // for an OpenVPN tunnel to come up in a test core
const REACH_MS = 3000; // a TCP handshake: long enough for one lost packet to be sent again

/** `count` neighbouring local ports, never the ones of another test core that is still starting. */
const taken = new Set();
async function freePorts(count) {
  const isFree = (port) => new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
  for (let i = 0; i < 40; i++) {
    const base = 41000 + Math.floor(Math.random() * (60000 - 41000 - count));
    if ([...taken].some((r) => base < r.base + r.count && r.base < base + count)) continue;
    const range = { base, count };
    taken.add(range);
    if (await isFree(base) && await isFree(base + count - 1)) return { base, release: () => taken.delete(range) };
    taken.delete(range);
  }
  throw new Error('no free ports');
}

/** At most `n` of the given functions run at a time; the others wait for their turn. */
function limiter(n) {
  let free = n;
  const waiting = [];
  return async (fn) => {
    if (free > 0) free--; else await new Promise((r) => waiting.push(r));
    try { return await fn(); } finally {
      const next = waiting.shift();
      if (next) next(); else free++;
    }
  };
}

/** Is this server reached with an ordinary TCP connection from this computer (so a quick check can rule it out)? */
function plainTcp(s) {
  if (!s.address || !s.port || s.via || s.plugin) return false;
  if (['kcp', 'quic'].includes(s.network) || (s.alpn || []).includes('h3')) return false;
  return ['vmess', 'vless', 'trojan', 'shadowsocks', 'socks', 'http', 'anytls', 'naive'].includes(s.protocol);
}

/** Until an OpenVPN tunnel is up its test core refuses every connection at once: ask again until one gets through. */
async function tunnelReady(port, settings, stopped) {
  const end = Date.now() + TUNNEL_MS;
  while (!stopped() && Date.now() < end) {
    const t0 = Date.now();
    const value = await tester.realDelay(port, settings.testUrl, settings.testTimeout, {});
    if (value >= 0 || Date.now() - t0 > 1000) return true; // answered, or on its way through the tunnel: measured next
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

/**
 * Measure `list`. kind: 'real' (delay), 'udp', 'speed', or 'all' (delay, then UDP where it works).
 * ctx: { settings, cores, coreOf, withDefaults, locals, log, nameOf, livePorts }
 * livePorts(s): { http, socks } of the running connection when `s` must be measured through it.
 * on: { started(s, field), result(s, field, value, { reason, connect, last }), speed(s, value) }
 * run.cancelled stops it.
 */
async function measureAll(ctx, run, list, kind, on) {
  const { settings, cores, coreOf, withDefaults, log, nameOf } = ctx;
  const stopped = () => run.cancelled;
  const slot = limiter(kind === 'speed' ? 1 : settings.testParallel); // speed: one at a time, they would share the line
  const socks = kind === 'udp' || kind === 'all'; // UDP needs a SOCKS inbound (it takes HTTP requests too)
  const mainField = kind === 'speed' ? 'speed' : kind === 'udp' ? 'udp' : 'delay';

  const step = async (s, field, ports) => {
    const port = field === 'udp' ? ports.socks : ports.http;
    on.started(s, field);
    const why = { reason: '' };
    const info = {};
    const value = field === 'speed' ? await tester.speedTest(port, settings.speedTestUrl, 5, (v) => on.speed(s, v), why, settings.testTimeout)
      : field === 'udp' ? await tester.udpDelay(port, settings.udpTestTarget, settings.testTimeout, why)
        : await tester.realDelay(port, settings.testUrl, settings.testTimeout, why, info);
    return [value, why.reason, info.connect];
  };
  const measure = async (s, port) => {
    const ports = typeof port === 'number' ? { http: port, socks: port } : port;
    const [value, reason, connect] = await step(s, mainField, ports);
    const more = kind === 'all' && value >= 0 && !stopped();
    on.result(s, mainField, value, { reason, connect, last: !more });
    if (!more) return;
    const [udp, noUdp] = await step(s, 'udp', ports);
    on.result(s, 'udp', udp, { reason: noUdp, last: true });
  };
  const failed = (s, reason) => on.result(s, mainField, -1, { reason, last: true });

  // The quick check runs next to the measuring: most dead servers are known before their turn.
  const reach = new Map();
  const check = limiter(CHECKS);
  const deadReason = (s) => reach.get(s.id) || Promise.resolve('');
  const watchReach = (s) => {
    if (!plainTcp(s)) return;
    reach.set(s.id, check(async () => (stopped() ? '' : tester.deadTcp(s.address, s.port, Math.min(REACH_MS, settings.testTimeout), ctx.locals))));
  };

  const live = list.filter((s) => ctx.livePorts && ctx.livePorts(s));
  const normal = list.filter((s) => s.protocol !== 'custom' && !live.includes(s));
  const full = list.filter((s) => s.protocol === 'custom');
  normal.forEach(watchReach);

  /** Start the cores of one block; `ports`: server id → local port. */
  const open = async (block) => {
    const ports = new Map();
    const handles = [];
    const start = async (core, part) => {
      if (stopped()) return;
      let range = null;
      try {
        range = await freePorts(part.length * 2);
        const h = await cores.startTestCore(part.map(withDefaults), settings, core, range.base, { socks });
        const { release } = range;
        handles.push({ stop: () => h.stop().finally(release) });
        part.forEach((s, i) => ports.set(s.id, h.ports[i]));
      } catch (e) {
        if (range) range.release();
        if (part.length === 1) { failed(part[0], `test core: ${cleanText(e.message, 160)}`); return; }
        // One bad server can keep the whole core from starting: halve until it stands alone.
        log(`[Warning] test core (${core}, ${part.length} servers) did not start: ${cleanText(e.message, 300)}; trying them in halves`);
        const half = Math.ceil(part.length / 2);
        await Promise.all([start(core, part.slice(0, half)), start(core, part.slice(half))]);
      }
    };
    const groups = new Map();
    for (const s of block) groups.set(coreOf(s), [...(groups.get(coreOf(s)) || []), s]);
    await Promise.all([...groups].map(([core, part]) => start(core, part)));
    return { ports, stop: () => Promise.all(handles.map((h) => h.stop())) };
  };

  const runBlock = async (block) => {
    const { ports, stop } = await open(block);
    try {
      await Promise.all(block.filter((s) => ports.has(s.id)).map(async (s) => {
        const reason = await deadReason(s);
        if (stopped()) return;
        if (reason) { failed(s, reason); return; }
        if (s.protocol === 'openvpn' && !await tunnelReady(ports.get(s.id), settings, stopped)) { if (!stopped()) failed(s, 'the OpenVPN tunnel did not come up'); return; }
        await slot(async () => { if (!stopped()) await measure(s, ports.get(s.id)); });
      }));
    } finally { await stop(); }
  };

  const runFull = async (s) => {
    if (s.core !== 'xray') {
      // A full sing-box config: only its server can be asked, with a TCP ping.
      if (mainField !== 'delay') { log(`test ${nameOf(s)}: skipped — ${mainField === 'udp' ? 'UDP' : 'speed'} cannot be measured for a full sing-box config`); return; }
      log(`test ${nameOf(s)}: a full sing-box config is measured with a TCP ping of its server`);
      on.started(s, 'delay');
      const why = { reason: s.address && s.port ? '' : 'no address' };
      const v = why.reason ? -1 : await tester.tcping(s.address, s.port, settings.testTimeout, why, ctx.locals);
      on.result(s, 'delay', v, { reason: why.reason, last: true });
      return;
    }
    let range = null;
    try {
      range = await freePorts(1);
      const h = await cores.startRawTest(xrayTestConfig(JSON.parse(s.config), range.base, { socks }), 'xray', range.base);
      try { await slot(async () => { if (!stopped()) await measure(s, range.base); }); } finally { await h.stop(); }
    } catch (e) { failed(s, `test core: ${cleanText(e.message, 160)}`); } finally { if (range) range.release(); }
  };

  const runLive = (s) => slot(async () => { if (!stopped()) await measure(s, ctx.livePorts(s)); });

  const blocks = [];
  for (let i = 0; i < normal.length; i += BLOCK) blocks.push(normal.slice(i, i + BLOCK));
  if (kind === 'speed') {
    await tester.pool(live, 1, runLive, stopped);
    await tester.pool(blocks, 1, runBlock, stopped);
    await tester.pool(full, 1, runFull, stopped);
  } else {
    await Promise.all([...live.map(runLive), tester.pool(blocks, BLOCKS, runBlock, stopped), tester.pool(full, FULL_CORES, runFull, stopped)]);
  }
}

/** TCP ping of every server's address (nothing is sent). */
async function pingAll({ settings, locals }, run, list, on) {
  await tester.pool(list, CHECKS / 2, async (s) => {
    on.started(s, 'delay');
    const why = { reason: s.address && s.port ? '' : 'no address' };
    const v = why.reason ? -1 : await tester.tcping(s.address, s.port, settings.testTimeout, why, locals);
    on.result(s, 'delay', v, { reason: why.reason, last: true });
  }, () => run.cancelled);
}

module.exports = { measureAll, pingAll, plainTcp, limiter, freePorts };
