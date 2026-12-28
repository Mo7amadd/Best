'use strict';
// Reads one list out of geosite.dat / geoip.dat (the protobuf files Xray uses), for what is not
// Xray: rules on sing-box, and the answer to "where does this site go?".
// GeoSiteList / GeoIPList: entry = 1; entry: country_code = 1, domain / cidr = 2.

function varint(b, i) {
  let v = 0; let mul = 1;
  for (;;) {
    const c = b[i++];
    v += (c & 127) * mul;
    if (c < 128) return [v, i];
    mul *= 128;
  }
}

function* fields(b, i = 0, end = b.length) {
  while (i < end) {
    let k; let v;
    [k, i] = varint(b, i);
    const wire = k & 7;
    if (wire === 0) { [v, i] = varint(b, i); yield [k >>> 3, v]; }
    else if (wire === 2) { let n; [n, i] = varint(b, i); yield [k >>> 3, b.subarray(i, i + n)]; i += n; }
    else throw new Error('BAD_GEO_FILE');
  }
}

const text = (b) => Buffer.from(b.buffer, b.byteOffset, b.length).toString('utf8');

/** The entry with this code, whatever letter case; null when the file has none. */
function entryOf(data, code) {
  const wanted = code.toLowerCase();
  for (const [f, entry] of fields(data)) {
    if (f !== 1) continue;
    for (const [n, v] of fields(entry)) if (n === 1) { if (text(v).toLowerCase() === wanted) return entry; break; }
  }
  return null;
}

/** "google@ads" → { full, domain, keyword, regexp } (names, by kind), or null. */
function siteList(data, name) {
  const [code, ...wanted] = name.split('@');
  const entry = entryOf(data, code);
  if (!entry) return null;
  const out = { full: [], domain: [], keyword: [], regexp: [] };
  const kinds = [out.keyword, out.regexp, out.domain, out.full];
  for (const [f, item] of fields(entry)) {
    if (f !== 2) continue;
    let kind = 0; let value = ''; const has = [];
    for (const [n, v] of fields(item)) {
      if (n === 1) kind = v;
      else if (n === 2) value = text(v);
      else if (n === 3) for (const [m, key] of fields(v)) if (m === 1) has.push(text(key).toLowerCase());
    }
    if (value && kinds[kind] && wanted.every((a) => has.includes(a.toLowerCase()))) kinds[kind].push(value);
  }
  return out;
}

function address(b) {
  if (b.length === 4) return b.join('.');
  const parts = [];
  for (let i = 0; i < 16; i += 2) parts.push(((b[i] << 8) | b[i + 1]).toString(16));
  return parts.join(':');
}

/** "de" → ['2.16.0.0/16', …], or null. */
function ipList(data, code) {
  const entry = entryOf(data, code);
  if (!entry) return null;
  const out = [];
  for (const [f, item] of fields(entry)) {
    if (f !== 2) continue;
    let ip = null; let prefix = 0;
    for (const [n, v] of fields(item)) { if (n === 1) ip = v; else if (n === 2) prefix = v; }
    if (ip && (ip.length === 4 || ip.length === 16)) out.push(`${address(ip)}/${prefix}`);
  }
  return out;
}

module.exports = { siteList, ipList };
