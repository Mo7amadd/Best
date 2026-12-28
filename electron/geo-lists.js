'use strict';
// "geosite:netflix", "geoip:de", "ext:geosite_IR.dat:ir" → what the list holds, read from the files
// Xray uses. A list is kept for a few minutes: starting a core and typing an address ask repeatedly.

const fs = require('fs');
const path = require('path');
const { siteList, ipList } = require('../src/core/geo-data');

const KEEP = 5 * 60 * 1000;
const cache = new Map();

function parse(ref) {
  const m = /^(geosite|geoip|ext):(.+)$/.exec(ref);
  if (!m) return null;
  if (m[1] !== 'ext') return { file: `${m[1]}.dat`, name: m[2], site: m[1] === 'geosite' };
  const e = /^([\w.-]+\.dat):(.+)$/.exec(m[2]);
  return e ? { file: e[1], name: e[2], site: !/geoip/i.test(e[1]) } : null;
}

/** lookup(ref) → { full, domain, keyword, regexp } for sites, [cidr…] for addresses, null when unknown. */
function geoLookup(dir) {
  return (ref) => {
    const p = parse(ref);
    if (!p) return null;
    const file = path.join(dir, p.file);
    let key;
    try { const s = fs.statSync(file); key = `${file}|${s.mtimeMs}|${s.size}|${ref}`; } catch { return null; }
    let hit = cache.get(key);
    if (!hit) {
      try { hit = { list: (p.site ? siteList : ipList)(fs.readFileSync(file), p.name) }; } catch { return null; }
      cache.set(key, hit);
    }
    clearTimeout(hit.timer);
    hit.timer = setTimeout(() => cache.delete(key), KEEP);
    if (hit.timer.unref) hit.timer.unref();
    return hit.list;
  };
}

module.exports = { geoLookup };
