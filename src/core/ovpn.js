'use strict';
// OpenVPN client files (.ovpn). A file becomes one server: its address and port, a user name and
// password when the file asks for them, and `ovpn` with everything else, already checked and cleaned.
//  - Certificates and keys may be inline (<ca>…</ca>) or in files next to the .ovpn (`readFile`).
//  - Commands and scripts in the file (up, down, plugin, script-security…) are never kept or run.
//  - Routes and DNS in the file are not used: Best's own routing and DNS settings apply.
//  - What sing-box cannot do is refused with a reason instead of failing silently later.

const { cleanText, parseHost, parsePort } = require('./util');

const MAX_REMOTES = 20;
const PEM = /-----BEGIN ([A-Za-z0-9 -]+?)-----[\sA-Za-z0-9+/=:,-]+?-----END \1-----/g;
const CIPHER = /^((AES|CAMELLIA|ARIA)-(128|192|256)-(GCM|CBC|CFB|OFB)|CHACHA20-POLY1305|(BF|CAST5|SEED|SM4|DES|DES-EDE|DES-EDE3)-(CBC|CFB|OFB))$/;
const NO_GCM = /^(CAMELLIA|ARIA)-\d+-GCM$/;
const DEFAULT_CIPHERS = ['AES-256-GCM', 'AES-128-GCM', 'CHACHA20-POLY1305'];
const DIGESTS = ['MD5', 'SHA1', 'SHA224', 'SHA256', 'SHA384', 'SHA512'];
const COMPRESS = ['none', 'no', 'lz4', 'lz4-v2', 'stub', 'stub-v2'];
const LZO = ['no', 'yes', 'adaptive', 'asym'];
const TLS_VERSIONS = ['1.0', '1.1', '1.2', '1.3'];
const WRAPS = { 'tls-auth': 'tls_auth', 'tls-crypt': 'tls_crypt', 'tls-crypt-v2': 'tls_crypt_v2' };

/** An error the interface can explain: a code, and the word of the file it is about. */
class OvpnError extends Error {
  constructor(code, detail = '') { super(detail ? `${code}:${cleanText(detail, 60)}` : code); }
}

// ---------------------------------------------------------------- the stored settings

const pem = (v, max = 65536) => (typeof v === 'string' && v.length <= max ? (v.match(PEM) || []).map((x) => x.replace(/\r/g, '').trim()).join('\n') : '');
const oneOf = (list, v) => (list.includes(v) ? v : '');
const whole = (v, min, max) => { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : 0; };
const cipherName = (v) => { const c = String(v || '').toUpperCase(); return CIPHER.test(c) && !NO_GCM.test(c) ? c : ''; };

/** Keep only known, well-formed settings (also for servers from a backup or the JSON editor). */
function cleanOvpn(input) {
  const i = input && typeof input === 'object' ? input : {};
  const wrap = i.wrap && typeof i.wrap === 'object' ? i.wrap : {};
  const wrapKey = pem(wrap.key);
  const out = {
    network: i.network === 'tcp' ? 'tcp' : 'udp',
    more: (Array.isArray(i.more) ? i.more : []).slice(0, MAX_REMOTES)
      .map((r) => ({ address: parseHost(r && r.address), port: parsePort(r && r.port), network: r.network === 'tcp' ? 'tcp' : 'udp' })),
    random: i.random === true,
    login: i.login === true,
    ca: pem(i.ca, 262144), cert: pem(i.cert), key: pem(i.key),
    wrap: wrapKey && Object.values(WRAPS).includes(wrap.type) ? { type: wrap.type, key: wrapKey, direction: wrap.type === 'tls_auth' ? oneOf(['server', 'client'], wrap.direction) : '' } : null,
    fingerprints: (Array.isArray(i.fingerprints) ? i.fingerprints : []).map((x) => String(x).replace(/:/g, '').toLowerCase()).filter((x) => /^[0-9a-f]{64}$/.test(x)).slice(0, 20),
    purpose: i.purpose === 'server' ? 'server' : 'none',
    name: cleanText(i.name, 256), nameType: oneOf(['subject', 'name', 'name-prefix'], i.nameType),
    tlsMin: oneOf(TLS_VERSIONS, i.tlsMin), tlsMax: oneOf(TLS_VERSIONS, i.tlsMax),
    profile: oneOf(['insecure', 'legacy', 'preferred', 'suiteb'], i.profile),
    ciphers: (Array.isArray(i.ciphers) ? i.ciphers : []).map(cipherName).filter(Boolean).slice(0, 30),
    fallback: cipherName(i.fallback),
    auth: oneOf(DIGESTS, i.auth),
    compress: oneOf(COMPRESS, i.compress), lzo: oneOf(LZO, i.lzo),
    mtu: whole(i.mtu, 576, 9000), fragment: whole(i.fragment, 68, 9000),
    mss: i.mss === -1 ? -1 : whole(i.mss, 68, 9000), // -1: mssfix 0 (off)
    ping: whole(i.ping, 1, 3600), pingRestart: whole(i.pingRestart, 1, 86400),
    renew: i.renew === -1 ? -1 : whole(i.renew, 1, 2592000), // -1: reneg-sec 0 (off)
  };
  if (wrap.type && !out.wrap) throw new OvpnError('OVPN_UNSUPPORTED', wrap.type);
  if (!out.ca && !out.fingerprints.length) throw new OvpnError('OVPN_NO_CA');
  if (Boolean(out.cert) !== Boolean(out.key)) throw new OvpnError('OVPN_NO_KEY');
  for (const [k, v] of Object.entries(out)) if (!v || (Array.isArray(v) && !v.length)) delete out[k];
  return out;
}

/** Is the client key protected with a password of its own? sing-box cannot open it: Best does, once. */
const keyIsLocked = (key) => /BEGIN ENCRYPTED PRIVATE KEY|Proc-Type:\s*4,ENCRYPTED/.test(String(key || ''));

/** What the user still has to give before this server can connect. */
function missingLogin(s) {
  if (!s || s.protocol !== 'openvpn' || !s.ovpn) return { login: false, keyPassword: false };
  return { login: Boolean(s.ovpn.login) && !(s.username && s.password), keyPassword: keyIsLocked(s.ovpn.key) };
}

/** Every address a server may be reached at (OpenVPN files can list several). */
const serverAddresses = (s) => [s.address, ...((s.ovpn && s.ovpn.more) || []).map((r) => r.address)];

/** The sing-box endpoint (1.14 or newer). */
function openvpnEndpoint(s, tag = 'proxy') {
  const o = s.ovpn;
  const lines = (v) => v.split('\n');
  const secs = (n) => `${n}s`;
  const missing = missingLogin(s);
  if (missing.login || missing.keyPassword) throw new Error('OVPN_LOGIN_NEEDED');
  const tls = { remote_certificate_tls: o.purpose || 'none' };
  if (o.ca) tls.certificate = lines(o.ca);
  if (o.cert) Object.assign(tls, { client_certificate: lines(o.cert), client_key: lines(o.key) });
  if (o.fingerprints) tls.peer_fingerprint = o.fingerprints;
  if (o.name) Object.assign(tls, { server_name: o.name, server_name_type: o.nameType || 'subject' });
  if (o.tlsMin) tls.version_min = o.tlsMin;
  if (o.tlsMax) tls.version_max = o.tlsMax;
  if (o.profile) tls.certificate_profile = o.profile;
  if (o.wrap) tls.control_wrap = { type: o.wrap.type, key: lines(o.wrap.key), ...(o.wrap.direction ? { direction: o.wrap.direction } : {}) };
  const remotes = [{ address: s.address, port: s.port, network: o.network }, ...(o.more || [])];
  const udpOnly = remotes.every((r) => r.network === 'udp');
  const e = {
    type: 'openvpn-client', tag,
    ...(remotes.length === 1 ? { server: s.address, server_port: s.port } : { servers: remotes.map((r) => ({ server: r.address, server_port: r.port, network: r.network })) }),
    network: o.network, auth_retry: 'none', tls,
    data_ciphers: o.ciphers || DEFAULT_CIPHERS,
  };
  if (remotes.length > 1) Object.assign(e, { handshake_window: '15s', ...(o.random ? { remote_random: true } : {}) }); // on to the next address sooner than after a minute
  if (o.login) Object.assign(e, { username: s.username, password: s.password });
  if (o.fallback) e.data_ciphers_fallback = o.fallback;
  if (o.auth) e.auth = o.auth;
  if (o.compress) e.compression = o.compress;
  if (o.lzo) e.compression_lzo = o.lzo;
  if (/^lz4/.test(o.compress || '') || (o.lzo && o.lzo !== 'no')) e.allow_compression = 'asym'; // read compressed packets, never send them
  if (o.mtu) e.mtu = o.mtu;
  if (o.fragment && udpOnly) e.fragment = o.fragment;
  if (o.mss) Object.assign(e, o.mss < 0 ? { mss_fix_disabled: true } : { mss_fix: o.mss });
  if (o.ping) e.ping_interval = secs(o.ping);
  if (o.pingRestart) e.ping_restart = secs(o.pingRestart);
  if (o.renew) Object.assign(e, o.renew < 0 ? { renegotiate_disabled: true } : { renegotiate_interval: secs(o.renew) });
  return e;
}

// ---------------------------------------------------------------- reading a file

/** Is this text an OpenVPN client file? */
function looksLikeOvpn(text) {
  const t = String(text || '');
  return /^\s*remote\s+\S+/m.test(t) && /^\s*(client|tls-client|dev\s+t(un|ap)\S*|<ca>|<connection>|ca\s+\S+|auth-user-pass)\s*/m.test(t) && !/^\s*[[{]/.test(t);
}

/** One line into words: "double" and 'single' quotes, comments after a space. */
function words(line) {
  const out = [];
  const re = /"((?:\\.|[^"\\])*)"|'([^']*)'|([^\s"']+)/g;
  for (let m; (m = re.exec(line));) {
    if (m[3] !== undefined && /^[#;]/.test(m[3])) break;
    out.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2] !== undefined ? m[2] : m[3]);
  }
  return out;
}

/** The file as [{ name, args, body }]; `body` is the text of an inline block. */
function directives(text) {
  const out = [];
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const open = /^\s*<([a-z0-9-]+)>\s*$/i.exec(lines[i]);
    if (open) {
      const name = open[1].toLowerCase();
      const body = [];
      while (++i < lines.length && lines[i].trim().toLowerCase() !== `</${name}>`) body.push(lines[i]);
      out.push({ name, args: [], body: body.join('\n') });
      continue;
    }
    const [name, ...args] = words(lines[i]);
    if (name) out.push({ name: name.replace(/^--/, '').toLowerCase(), args });
  }
  return out;
}

// Options this client cannot follow: without them the connection would fail or be less safe than asked.
const UNSUPPORTED = ['pkcs12', 'pkcs11-id', 'pkcs11-providers', 'cryptoapicert', 'secret', 'static-challenge', 'http-proxy', 'socks-proxy', 'scramble', 'server', 'tls-server'];

function networkOf(proto) {
  const p = String(proto || 'udp').toLowerCase();
  if (/^udp[46]?$/.test(p)) return 'udp';
  if (/^tcp[46]?(-client)?$/.test(p)) return 'tcp';
  throw new OvpnError('OVPN_UNSUPPORTED', `proto ${p}`);
}

/**
 * Read an OpenVPN client file. `name`: the file's name, used as the server's name; `readFile(name)`:
 * the text of a file in the same folder, or null. Returns the server (for normalizeServer) or
 * throws an OvpnError.
 */
function parseOvpn(text, { name = '', readFile = () => null } = {}) {
  const list = directives(text);
  const last = (key) => list.filter((d) => d.name === key).pop();
  const arg = (key, n = 0) => { const d = last(key); return d && d.args[n] !== undefined ? d.args[n] : ''; };
  for (const d of list) if (UNSUPPORTED.includes(d.name)) throw new OvpnError('OVPN_UNSUPPORTED', d.name);
  if (/^tap/i.test(arg('dev-type') || arg('dev'))) throw new OvpnError('OVPN_UNSUPPORTED', 'dev tap');

  /** The text of an inline block, or of the file the option names. */
  const content = (key) => {
    const d = last(key);
    if (!d) return '';
    if (d.body !== undefined) return d.body;
    if (!d.args[0] || d.args[0] === '[inline]') return '';
    const file = d.args[0].split(/[\\/]/).pop();
    const found = readFile(file);
    if (typeof found !== 'string') throw new OvpnError('OVPN_FILE_MISSING', file);
    return found;
  };

  const remotesIn = (ds, proto, port) => {
    const own = (key) => { const d = ds.filter((x) => x.name === key).pop(); return d && d.args[0]; };
    const p = own('proto') || proto;
    const n = own('port') || own('rport') || port;
    return ds.filter((d) => d.name === 'remote' && d.args[0]).map((d) => ({ address: d.args[0], port: Number(d.args[1] || n || 1194), network: networkOf(d.args[2] || p) }));
  };
  const top = remotesIn(list);
  const blocks = list.filter((d) => d.name === 'connection').flatMap((d) => remotesIn(directives(d.body), arg('proto'), arg('port') || arg('rport')));
  const remotes = [...blocks, ...top];
  if (!remotes.length) throw new OvpnError('OVPN_NO_REMOTE');

  const wrapName = Object.keys(WRAPS).reverse().find((k) => last(k)); // tls-crypt-v2, then tls-crypt, then tls-auth
  const direction = { 0: 'server', 1: 'client' }[arg('key-direction') || (wrapName === 'tls-auth' ? arg('tls-auth', 1) : '')] || '';

  const cipher = arg('cipher');
  const offered = (arg('data-ciphers') || arg('ncp-ciphers')).split(':').map((c) => c.replace(/^\?/, '')).filter(Boolean)
    .flatMap((c) => (c.toUpperCase() === 'DEFAULT' ? DEFAULT_CIPHERS : [c]));
  const fallback = arg('data-ciphers-fallback') || cipher;

  const login = last('auth-user-pass');
  const [username = '', password = ''] = login && (login.body !== undefined || login.args[0]) ? readLogin(login, readFile) : [];

  const nameType = arg('verify-x509-name', 1) || 'subject';
  const lzo = last('comp-lzo');
  const compress = last('compress');
  const off = (key) => (last(key) && arg(key) === '0' ? -1 : arg(key));
  const { address, port, network } = remotes[0];
  return {
    protocol: 'openvpn', remark: cleanText(name, 60) || address, address, port, username, password,
    ovpn: {
      network, more: remotes.slice(1, MAX_REMOTES), random: Boolean(last('remote-random')), login: Boolean(login),
      ca: content('ca'), cert: content('cert'), key: content('key'),
      wrap: wrapName ? { type: WRAPS[wrapName], key: content(wrapName), direction } : null,
      fingerprints: (last('peer-fingerprint') ? (last('peer-fingerprint').body ?? last('peer-fingerprint').args.join('\n')) : '').split(/\s+/),
      purpose: arg('remote-cert-tls') === 'server' || arg('ns-cert-type') === 'server' || /server/i.test(arg('remote-cert-eku')) ? 'server' : 'none',
      name: arg('verify-x509-name'), nameType,
      tlsMin: arg('tls-version-min'), tlsMax: arg('tls-version-max'), profile: arg('tls-cert-profile'),
      ciphers: offered.length || cipher ? [...new Set([...(offered.length ? offered : DEFAULT_CIPHERS), cipher].map(cipherName).filter(Boolean))] : [],
      fallback, auth: arg('auth').toUpperCase().replace(/^(RSA-)?SHA-?(?=\d)/, 'SHA'),
      compress: compress ? (compress.args[0] === 'lzo' ? '' : compress.args[0] || 'stub') : '',
      lzo: lzo ? lzo.args[0] || 'adaptive' : compress && compress.args[0] === 'lzo' ? 'yes' : '',
      mtu: arg('tun-mtu'), fragment: arg('fragment'), mss: off('mssfix'),
      ping: arg('ping') || arg('keepalive'), pingRestart: arg('ping-restart') || arg('keepalive', 1), renew: off('reneg-sec'),
    },
  };
}

/** User name and password given in the file itself or in a file next to it (which may be missing: then they are asked). */
function readLogin(d, readFile) {
  const text = d.body !== undefined ? d.body : readFile(d.args[0].split(/[\\/]/).pop());
  return String(text || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(0, 2);
}

module.exports = { looksLikeOvpn, parseOvpn, cleanOvpn, missingLogin, keyIsLocked, serverAddresses, openvpnEndpoint };
