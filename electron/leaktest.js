'use strict';
// "Is anything going around the tunnel?" – asked only when the user presses the button.
//  - Address: what sites see through the server, against the user's own address.
//  - Programs: with TUN, a plain connection of Best itself (caught like any other program's);
//    without it, a connection with the system's proxy setting, as a browser makes it.
//  - DNS: with TUN, a name only Best's TUN can answer is asked at every DNS server of this computer.
//    Any other answer means that server was reached outside the tunnel. No outside service needed.
//  - IPv6: whether a plain IPv6 connection gets out, and with which address.
// Not looked at: single sites the user's own routing sends direct on purpose.

const dns = require('dns');
const net = require('net');
const { LEAK_NAME, LEAK_ANSWER } = require('../src/core/singbox-config');

const TRACE_V6 = 'https://[2606:4700:4700::1111]/cdn-cgi/trace';

/** The address in an answer of an IP service: Cloudflare's trace lines, or JSON (ipinfo, ip-api…). */
function readAddress(text) {
  let ip = ''; let cc = '';
  if (/^\s*\{/.test(text)) {
    const j = JSON.parse(text);
    ip = j.ip || j.query || j.ip_addr || '';
    cc = j.country_code || j.countryCode || (typeof j.country === 'string' && j.country.length === 2 ? j.country : '') || '';
  } else {
    ip = (/^ip=(.+)$/m.exec(text) || [])[1] || '';
    cc = (/^loc=([A-Za-z]{2})$/m.exec(text) || [])[1] || '';
  }
  ip = String(ip).trim();
  if (!net.isIP(ip)) throw new Error('no address in the answer');
  return { ip, cc: /^[A-Za-z]{2}$/.test(cc) ? cc.toLowerCase() : '' };
}

/** The part of an address that stays when a provider hands out another one: /16, or /32 of IPv6. */
function network(ip) {
  if (net.isIPv4(ip)) return ip.split('.').slice(0, 2).join('.');
  const [a, b = '0'] = ip.toLowerCase().split(':');
  return `${parseInt(a || '0', 16).toString(16)}:${parseInt(b || '0', 16).toString(16)}`;
}

/** Whose address is `p`: 'server', 'own' or 'unknown'. `own`: the user's addresses, when known. */
function whose(p, exit, own) {
  if (p.ip === exit.ip) return 'server';
  if (own.some((o) => network(o.ip) === network(p.ip))) return 'own';
  if (network(p.ip) === network(exit.ip)) return 'server';
  if (!p.cc) return 'unknown';
  if (own.some((o) => o.cc === p.cc)) return exit.cc === p.cc ? 'unknown' : 'own';
  // Neither the user's network nor their country: another exit of the same server.
  return p.cc === exit.cc || (own.length && own.every((o) => o.cc)) ? 'server' : 'unknown';
}

const LOOPBACK = /^(\[?::1\]?|127\.)/;

/** A resolver on this very computer is left out: TUN catches its own questions like any other's. */
const dnsServers = () => new dns.Resolver().getServers().filter((s) => !LOOPBACK.test(s)).slice(0, 12);

/** Asks this computer's DNS servers for Best's own name: 'tunnel', 'outside' or 'unknown'. */
async function askDns({ servers = dnsServers(), lookup = dns.promises.lookup, timeout = 2500 } = {}) {
  const one = async (server) => {
    const r = new dns.promises.Resolver({ timeout, tries: 1 });
    try {
      r.setServers([server]);
      return (await r.resolve4(LEAK_NAME)).includes(LEAK_ANSWER) ? 'tunnel' : 'outside';
    } catch (e) {
      return ['ENOTFOUND', 'ENODATA', 'EREFUSED', 'ESERVFAIL'].includes(e.code) ? 'outside' : ''; // no answer: nothing got out
    }
  };
  const system = async () => {
    let timer;
    try {
      const late = new Promise((r) => { timer = setTimeout(() => r({}), timeout * 2); });
      return (await Promise.race([lookup(LEAK_NAME, { family: 4 }), late])).address === LEAK_ANSWER ? 'tunnel' : '';
    } catch { return ''; } finally { clearTimeout(timer); }
  };
  const answers = await Promise.all([system(), ...servers.map(one)]);
  return answers.includes('outside') ? 'outside' : answers.includes('tunnel') ? 'tunnel' : 'unknown';
}

/**
 * ask(way, url) → { ip, cc } or null; way: 'server' (through Best), 'plain' (no proxy at all),
 * 'system' (this computer's proxy setting), 'own' (outside the tunnel).
 * → { verdict: 'safe' | 'part' | 'leak' | 'unknown', exit, own, rows: [{ id, state, text }] }
 */
async function leakTest({ tun, url, ask, dnsAnswer = askDns }) {
  // Without TUN a plain connection is the way outside.
  const outside = tun ? 'own' : 'plain';
  const [exit, own4, own6, program, v6, names] = await Promise.all([
    ask('server', url), ask(outside, url), ask(outside, TRACE_V6), ask(tun ? 'plain' : 'system', url),
    tun ? ask('plain', TRACE_V6) : null, tun ? dnsAnswer() : null,
  ]);
  const own = [own4, own6].filter(Boolean);
  const rows = [];
  const row = (id, state, text) => rows.push({ id, state, text: `${id}_${text}` });
  const result = (verdict) => ({ verdict, exit, own: own4 || own6, rows });
  if (!exit) { row('ip', 'unknown', 'none'); return result('unknown'); }
  if (own.some((o) => o.ip === exit.ip)) { row('ip', 'bad', 'same'); return result('leak'); }
  row('ip', 'ok', own.length ? 'changed' : 'exit');

  const by = program ? whose(program, exit, own) : 'none';
  const state = { server: 'ok', own: 'bad', unknown: 'unknown', none: 'unknown' }[by];
  if (tun) {
    row('apps', state, by);
    row('dns', { tunnel: 'ok', outside: 'bad', unknown: 'unknown' }[names], names);
    const six = v6 ? whose(v6, exit, own) : 'none';
    row('ipv6', { none: 'ok', server: 'ok', own: 'bad', unknown: 'unknown' }[six], six);
  } else {
    row('web', state, by);
    row('others', 'warn', own6 ? 'v6' : 'v4');
  }
  const has = (s) => rows.some((r) => r.state === s);
  return result(has('bad') ? 'leak' : has('unknown') ? 'unknown' : has('warn') ? 'part' : 'safe');
}

module.exports = { leakTest, askDns, readAddress, whose, TRACE_V6 };
