'use strict';
// "Where does this site go?": the lines of a routing profile, read from top to bottom like the
// cores do (xray-config.js: routingRules). `lookup` gives what a geosite / geoip list holds.

const { xrayCountryRules, securityBlockRules } = require('./country');

/** What was typed (an address, a link, "host:port") → { host, port }, or null. */
function targetOf(input) {
  let s = String(input || '').trim().toLowerCase();
  if (!s || /\s/.test(s)) return null;
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[/?#].*$/, '').replace(/^.*@/, '');
  let port = 443;
  const six = /^\[([0-9a-f:.]+)\](?::(\d+))?$/.exec(s) || (/^[0-9a-f:.]*:[0-9a-f:.]*:[0-9a-f:.]*$/.test(s) ? [s, s] : null);
  if (six) { if (six[2]) port = Number(six[2]); return ipBits(six[1]) ? { host: six[1], port } : null; }
  const m = /^([^:]+)(?::(\d{1,5}))?$/.exec(s);
  if (!m) return null;
  if (m[2]) port = Number(m[2]);
  let host = m[1].replace(/\.$/, '');
  if (/^\d+(\.\d+){3}$/.test(host)) return ipBits(host) ? { host, port } : null;
  if (/[^\x00-\x7f]/.test(host)) { try { host = new URL(`http://${host}`).hostname; } catch { return null; } }
  return (host === 'localhost' || /^([a-z0-9_][a-z0-9_-]{0,62}\.)+[a-z][a-z0-9-]{0,62}$/.test(host)) && host.length <= 253 ? { host, port } : null;
}

/** An address as a string of bits; '' when it is not one. */
function ipBits(ip) {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
    const n = ip.split('.').map(Number);
    return n.every((x) => x < 256) ? n.map((x) => x.toString(2).padStart(8, '0')).join('') : '';
  }
  if (!/^[0-9a-f:.]+$/i.test(ip) || !ip.includes(':')) return '';
  let s = ip;
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (v4) { const b = ipBits(v4[1]); if (!b) return ''; s = s.slice(0, -v4[1].length) + [b.slice(0, 16), b.slice(16)].map((x) => parseInt(x, 2).toString(16)).join(':'); }
  const [a, b, more] = s.split('::');
  if (more !== undefined) return '';
  const left = a ? a.split(':') : []; const right = b ? b.split(':') : [];
  const gap = 8 - left.length - right.length;
  if (b === undefined ? gap !== 0 : gap < 1) return '';
  const all = [...left, ...Array(b === undefined ? 0 : gap).fill('0'), ...right];
  return all.every((x) => /^[0-9a-f]{1,4}$/i.test(x)) ? all.map((x) => parseInt(x, 16).toString(2).padStart(16, '0')).join('') : '';
}

function inRange(bits, cidr) {
  const [ip, len] = cidr.split('/');
  const net = ipBits(ip);
  return net.length === bits.length && bits.startsWith(net.slice(0, len === undefined ? net.length : Number(len)));
}

const under = (host, name) => host === name || (host.endsWith(name) && host[host.length - name.length - 1] === '.');
function regexp(source) {
  const i = /^\(\?i\)/.test(source);
  try { return new RegExp(i ? source.slice(4) : source, i ? 'i' : ''); } catch { return /$^/; }
}

function siteMatches(value, host, lookup) {
  const v = value.toLowerCase();
  if (/^(geosite|ext):/.test(v)) {
    const l = lookup(value);
    return Boolean(l && l.full) && (l.full.includes(host) || l.domain.some((d) => under(host, d)) || l.keyword.some((k) => host.includes(k)) || l.regexp.some((r) => regexp(r).test(host)));
  }
  if (v.startsWith('domain:')) return under(host, v.slice(7));
  if (v.startsWith('full:')) return host === v.slice(5);
  if (v.startsWith('regexp:')) return regexp(value.slice(7)).test(host);
  return host.includes(v.replace(/^keyword:/, ''));
}

function ipMatches(value, bits, lookup) {
  if (!/^(geoip|ext):/.test(value)) return inRange(bits, value);
  const not = value.startsWith('geoip:!');
  const l = lookup(not ? `geoip:${value.slice(7)}` : value);
  return Array.isArray(l) && l.some((c) => inRange(bits, c)) !== not;
}

const inPorts = (ports, port) => ports.some((p) => { const [a, b = a] = p.split('-').map(Number); return port >= a && port <= b; });

/**
 * { route: 'proxy' | 'direct' | 'block', by: 'rule' | 'ads' | 'lan' | 'country' | 'rest', id }
 * `apps`: a rule above sends some programs elsewhere. `byIp`: the address
 * behind the name is also looked at (domain strategy), which is not known here.
 */
function checkRoute({ host, port = 443 }, routing, lookup) {
  const bits = ipBits(host);
  const sites = (list) => !bits && list.some((v) => siteMatches(v, host, lookup));
  const ips = (list) => Boolean(bits) && list.some((v) => ipMatches(v, bits, lookup));
  const country = (cc) => { const c = xrayCountryRules(cc, routing.geoExt); return Boolean(c) && (sites(c.domains) || ips(c.ips)); };
  const apps = []; let byIp = false;
  const answer = (route, by, id) => ({ route, by, ...(id ? { id } : {}), apps: apps.some((x) => x !== route), byIp });
  const nameOnly = !bits && routing.domainStrategy !== 'AsIs';
  for (const r of routing.rules || []) {
    if (!r.enabled) continue;
    if (r.network === 'udp' || ((r.protocol || []).length && !r.protocol.includes('tls'))) continue; // a site: https over TCP
    if ((r.port || []).length && !inPorts(r.port, port)) continue;
    const places = [[r.domain, sites], [r.ip, ips], [r.country, (l) => l.some(country)]].filter(([l]) => l && l.length);
    if (!places.every(([l, ok]) => ok(l))) { if (nameOnly && ((r.ip || []).length || (r.country || []).length)) byIp = true; continue; }
    if ((r.process || []).length) { apps.push(r.outbound); continue; }
    return answer(r.outbound, 'rule', r.id);
  }
  if (routing.blockAds) {
    const more = securityBlockRules(routing.geoExt);
    if (sites(['geosite:category-ads-all', ...(more ? more.domains : [])]) || (more && ips(more.ips))) return answer('block', 'ads');
  }
  if (host === 'localhost' || ips(['geoip:private'])) return answer('direct', 'lan');
  if (routing.mode === 'bypass-local' && country(routing.country)) return answer('direct', 'country');
  if (nameOnly && routing.mode === 'bypass-local') byIp = true;
  return answer(routing.mode === 'direct' ? 'direct' : 'proxy', 'rest');
}

module.exports = { targetOf, checkRoute };
