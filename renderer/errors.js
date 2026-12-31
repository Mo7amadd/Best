// Errors in plain words, in the user's language. The cores, the network stack and the checks of a
// server speak technical English; a text that is not known here is shown as it came.

import { t, hasText } from './i18n.js';

/** The message itself, without what Electron puts before it. */
export const errorText = (e) => String((e && e.message) || e || '').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

// [what the message looks like, text key, box of the server form it belongs to]
const RULES = [
  // subscriptions, downloads
  [/ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ERR_ADDRESS_UNREACHABLE|ERR_NETWORK_ACCESS_DENIED/, 'er_offline'],
  [/ERR_NAME_NOT_RESOLVED|ERR_NAME_RESOLUTION_FAILED|ENOTFOUND|EAI_AGAIN/, 'er_name'],
  [/ERR_PROXY_|ERR_TUNNEL_CONNECTION_FAILED|ERR_SOCKS_/, 'er_proxy'],
  [/ERR_CERT_|ERR_SSL_/, 'er_cert'],
  [/ERR_(CONNECTION_)?TIMED_OUT|ETIMEDOUT|aborted due to timeout/, 'er_timeout'],
  [/ERR_CONNECTION_|ERR_EMPTY_RESPONSE|ERR_ABORTED|ECONNREFUSED|ECONNRESET/, 'er_refused'],
  [/ERR_UNSAFE_PORT|ERR_INVALID_URL|ERR_UNKNOWN_URL_SCHEME|ERR_DISALLOWED_URL_SCHEME/, 'er_urlBad'],
  [/^net::(ERR_\w+)$/, 'er_net'],
  [/^HTTP (?:404|410)$/, 'er_http404'],
  [/^HTTP (401|403)$/, 'er_httpDenied'],
  [/^HTTP 429$/, 'er_http429'],
  [/^HTTP (5\d\d)$/, 'er_httpDown'],
  [/^HTTP (\d{3})$/, 'er_http'],
  [/^response too large$/, 'er_tooLarge'],
  [/^EMPTY$/, 'er_noServers'],
  // a server: the form, a pasted link, or the core that refused it
  [/^empty address$/, 'er_address', 'address'],
  [/^invalid address$|^bad IPv6 address$/, 'er_addressBad', 'address'],
  [/^invalid port/, 'er_port', 'port'],
  [/^missing id$/, 'er_uuid', 'uuid'],
  [/invalid UUID/i, 'er_uuidBad', 'uuid'],
  [/^missing password$/, 'er_password', 'password'],
  [/^missing user name$/, 'er_username', 'username'],
  [/^missing shared key$/, 'er_psk', 'psk'],
  [/^unsupported cipher/, 'er_cipher', 'cipher'],
  [/unsupported "encryption"/, 'er_encryption', 'encryption'],
  [/^REALITY needs a public key$|^REALITY link without public key$|REALITY config.*invalid "(?:password|publicKey)"|invalid public_key/, 'er_realityKey', 'publicKey'],
  [/"shortId"|short_id/, 'er_shortId', 'shortId'],
  [/invalid "spiderX"/, 'er_spiderX', 'spiderX'],
  [/^WireGuard needs both keys$/, 'er_wgKeys', 'privateKey'],
  [/decode (?:private|public|peer public|pre-shared) key|invalid (?:secretKey|publicKey)/i, 'er_keyBad'],
  [/^MASQUE: the path/, 'er_masquePath', 'path'],
  [/^MASQUE: invalid host/, 'er_masqueHost', 'host'],
  [/^MASQUE: remote DNS/, 'er_masqueDns', 'remoteDns'],
  [/^MASQUE: the user name/, 'er_masqueUser', 'username'],
  [/^MASQUE: a WARP key/, 'er_warpKey', 'warpPrivateKey'],
  [/^MASQUE: WARP needs/, 'er_warpNeeds', 'warpPrivateKey'],
  [/^MASQUE: WARP takes/, 'er_warpAddress', 'warpAddress'],
  [/^XHTTP extra is not allowed: (.+)$/, 'er_unsafeExtra', 'extra'],
  [/^(finalmask) is not allowed$/, 'er_unsafeExtra', 'finalmask'],
  [/^invalid JSON$|^config too large$|valid JSON|(?:in|of) JSON\b/, 'er_json'],
  [/^not a (?:share )?link$|^empty line$|^bad shadowsocks link$/, 'er_link'],
  [/^unsupported link type: (.+)$/, 'er_linkType'],
  [/^unsupported transport: (.+)$/, 'er_transport'],
  // the core itself
  [/address already in use|Only one usage of each socket address|bind: An attempt/i, 'er_portInUse'],
  [/(?:geoip|geosite)\.dat/i, 'er_geo'],
  [/^core exited$/, 'er_coreSilent'],
  [/^core did not open its port in time$/, 'er_coreSlow'],
];

/** { text, field }: the message in the user's language and the form box it is about (if any). */
export function explain(e) {
  const msg = errorText(e).trim();
  for (const [re, key, field] of RULES) {
    const m = re.exec(msg);
    if (m) return { text: t(key, { n: m[1], d: m[1] }), field: field || '' };
  }
  const [code, ...rest] = msg.split(':');
  if (/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(code) && hasText(code)) return { text: t(code, { d: plain(rest.join(':').trim()) }), field: '' };
  // A core tells the whole way to the error ("… > infra/conf: … > the reason"): the end is enough.
  return { text: msg.split(' > ').pop(), field: '' };
}

export const plain = (e) => explain(e).text;
