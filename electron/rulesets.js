'use strict';
// Rule lists (country, ads) of a connection whose tunnel comes up after the core has started (OpenVPN)
// or may lead to a private network only (L2TP, IKEv2). sing-box fetches missing lists through the
// server before anything else and gives up when that fails, so here they are files: empty at first,
// filled by Best once the tunnel is up. sing-box reads a changed file again by itself.

const fs = require('fs');
const path = require('path');

const EMPTY = Buffer.from('5352530178da6200040000ffff00010001', 'hex'); // the compiled form of { "version": 1, "rules": [] }
const MAX_AGE = 7 * 24 * 3600 * 1000;
const MAX_SIZE = 20 * 1024 * 1024;

/** Turn the remote lists of `config` into files in `dir`. Returns the ones to download: [{ url, file }]. */
function useFileRuleSets(config, dir) {
  if (![...(config.endpoints || []), ...config.outbounds].some((o) => o.type === 'openvpn-client' || (o.tag === 'proxy' && o.type === 'direct'))) return [];
  const wanted = [];
  config.route.rule_set = (config.route.rule_set || []).map((r) => {
    if (r.type !== 'remote') return r;
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, path.basename(new URL(r.url).pathname));
    if (!fs.existsSync(file)) fs.writeFileSync(file, EMPTY);
    const { size, mtimeMs } = fs.statSync(file);
    if (size <= EMPTY.length || Date.now() - mtimeMs > MAX_AGE) wanted.push({ url: r.url, file });
    return { type: 'local', tag: r.tag, format: r.format, path: file };
  });
  if (!config.route.rule_set.length) delete config.route.rule_set;
  return wanted;
}

/** Download `list`; `get(url)` resolves to a Buffer. A list that cannot be had keeps its old file. */
async function fillRuleSets(list, get, log) {
  await Promise.all(list.map(async ({ url, file }) => {
    try {
      const data = await get(url);
      if (data.length > MAX_SIZE || data.subarray(0, 3).toString('latin1') !== 'SRS') throw new Error('not a rule list');
      fs.writeFileSync(`${file}.tmp`, data);
      fs.renameSync(`${file}.tmp`, file);
      log(`rule list ${path.basename(file)} downloaded`);
    } catch (e) { log(`[Warning] rule list ${path.basename(file)} could not be downloaded: ${e.message}`); }
  }));
}

module.exports = { useFileRuleSets, fillRuleSets };
