'use strict';
// WireGuard configuration files as wg-quick writes them (.conf: an [Interface] and one or more
// [Peer] sections), such as the WARP profiles of wgcf. Each peer becomes one WireGuard server.
//  - Address, DNS and AllowedIPs may appear more than once and each line adds to the list
//    (wg-quick(8)); older wgcf profiles had one Address line per address family.
//  - DNS and AllowedIPs are not used: Best's own DNS and routing settings apply.
//  - AmneziaWG files (Jc, S1, H1… in [Interface]) are refused: neither Xray nor sing-box runs them.

const { cleanText } = require('./util');
const { normalizeServer } = require('./links');

const MAX_PEERS = 20;
const AMNEZIA_KEYS = /^(jc|jmin|jmax|s[1-4]|h[1-4]|i[1-5]|j[1-3]|itime)$/i;

/** Is this text a wg-quick configuration? */
function looksLikeWgQuick(text) {
  const t = String(text || '');
  return /^\s*\[interface\]\s*$/im.test(t) && /^\s*\[peer\]\s*$/im.test(t);
}

/** The sections of the file: [{ name: 'interface' | 'peer', keys: { lowercased key: [values] } }]. */
function sections(text) {
  const out = [];
  let cur = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/\s[#;].*$/, '').replace(/^[#;].*$/, '').trim(); // comments, also after a value
    if (!line) continue;
    const head = /^\[([A-Za-z]+)\]$/.exec(line);
    if (head) { cur = { name: head[1].toLowerCase(), keys: {} }; out.push(cur); continue; }
    const kv = /^([A-Za-z0-9]+)\s*=\s*(.*)$/.exec(line);
    if (!kv || !cur) continue;
    const key = kv[1].toLowerCase();
    (cur.keys[key] ||= []).push(kv[2].trim());
  }
  return out;
}

const one = (keys, k) => (keys[k] && keys[k].length ? keys[k][keys[k].length - 1] : '');
/** Every value of a repeatable key, each line possibly a comma list. */
const all = (keys, k) => (keys[k] || []).flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean);

/** "host:port", "[v6]:port" → { host, port } */
function endpoint(v) {
  const m = /^\[([^\]]+)\]:(\d{1,5})$/.exec(v) || /^([^:\s]+):(\d{1,5})$/.exec(v);
  return m ? { host: m[1], port: Number(m[2]) } : null;
}

/**
 * Parse a wg-quick file into servers ({ servers, errors, skipped }, like parseContent).
 * `name`: the file's name, used as the server name when there is one.
 */
function parseWgQuick(text, { subId = '', name = '' } = {}) {
  const secs = sections(text);
  const iface = secs.find((s) => s.name === 'interface');
  const peers = secs.filter((s) => s.name === 'peer').slice(0, MAX_PEERS);
  const errors = [];
  if (!iface) return { servers: [], errors: [{ line: '[Interface]', error: 'missing [Interface]' }], skipped: 0 };
  if (Object.keys(iface.keys).some((k) => AMNEZIA_KEYS.test(k))) {
    return { servers: [], errors: [{ line: '[Interface]', error: 'AMNEZIA_UNSUPPORTED' }], skipped: 0 };
  }
  const privateKey = one(iface.keys, 'privatekey');
  const localAddress = all(iface.keys, 'address');
  const mtu = Number.parseInt(one(iface.keys, 'mtu'), 10) || 1280;
  // WARP tools sometimes add the 3 "reserved" bytes ("Reserved = 12, 34, 56").
  const reserved = all(iface.keys, 'reserved').map((x) => Number.parseInt(x, 10)).filter((n) => n >= 0 && n <= 255);
  const base = cleanText(name, 60);
  const servers = [];
  peers.forEach((p, i) => {
    const ep = endpoint(one(p.keys, 'endpoint'));
    try {
      if (!ep) throw new Error('missing Endpoint');
      const peerReserved = all(p.keys, 'reserved').map((x) => Number.parseInt(x, 10)).filter((n) => n >= 0 && n <= 255);
      const remark = `${base || `WireGuard ${ep.host}`}${peers.length > 1 ? ` #${i + 1}` : ''}`;
      const s = normalizeServer({
        protocol: 'wireguard', remark, address: ep.host, port: ep.port,
        privateKey, peerPublicKey: one(p.keys, 'publickey'), presharedKey: one(p.keys, 'presharedkey'),
        localAddress, mtu, reserved: peerReserved.length === 3 ? peerReserved : reserved.length === 3 ? reserved : [],
      });
      if (subId) s.subId = subId;
      servers.push(s);
    } catch (e) {
      errors.push({ line: `[Peer] ${i + 1}`, error: cleanText(e.message, 120) });
    }
  });
  if (!peers.length) errors.push({ line: '[Peer]', error: 'missing [Peer]' });
  return { servers, errors, skipped: 0 };
}

module.exports = { looksLikeWgQuick, parseWgQuick };
