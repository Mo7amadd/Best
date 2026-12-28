'use strict';
// Rules for chosen programs, while TUN is on.
// The cores find the program of a connection by asking the system who opened it. With TUN on that is
// always the TUN front-end (sing-box), never the program itself, so such a rule would not match. The
// front-end does see the program: it hands the connections of the programs named in rules to local
// ports of their own, and the core takes a connection that arrives there as one of that program.
// The order of the rules and their other conditions stay exactly as they are.
//
//   splitPrograms(config, core)          → [['steam.exe', …], …]: programs named by the same rules
//   addProgramPorts(config, core, apps)  apps: [{ process: […], port }]; changes the config
//   programRoutes(apps)                  → { outbounds, rules, fakeIpRules } for the TUN front-end

const PLAIN_NAME = /^[^\\/]{1,128}$/; // a full path (only in the user's own configs) is not looked for
const MAX_GROUPS = 100;
const tagOf = (i) => `app-${i}`;
const MIHOMO_PROCESS = /PROCESS-NAME,([^,()]+)/g;

/** sing-box: the part of an "all of these" rule that names programs. */
const partWith = (r, key) => (r && r.type === 'logical' && r.mode === 'and' ? r.rules.find((x) => x[key]) : null);

function namesOfRules(config, core) {
  if (core === 'mihomo') return (config.rules || []).map((line) => [...line.matchAll(MIHOMO_PROCESS)].map((m) => m[1]));
  const list = core === 'xray' ? (config.routing || {}).rules : (config.route || {}).rules;
  const key = core === 'xray' ? 'process' : 'process_name';
  return (list || []).map((r) => {
    const names = r && (r[key] || (partWith(r, key) || {})[key]);
    return names ? [].concat(names).filter((n) => typeof n === 'string' && PLAIN_NAME.test(n)) : [];
  });
}

/** Programs that stand in exactly the same rules share one port, so usually one port per rule. */
function splitPrograms(config, core) {
  const rulesOf = new Map();
  namesOfRules(config, core).forEach((names, i) => {
    for (const n of new Set(names)) rulesOf.set(n, [...(rulesOf.get(n) || []), i]);
  });
  const groups = new Map();
  for (const [name, rules] of rulesOf) {
    // mihomo writes a rule for several programs as several lines: grouped by those lines' targets.
    const id = core === 'mihomo' ? rules.map((i) => config.rules[i].replace(MIHOMO_PROCESS, 'P')).join('\n') : rules.join(',');
    groups.set(id, [...(groups.get(id) || []), name]);
  }
  return [...groups.values()].slice(0, MAX_GROUPS);
}

/** After each rule that names programs, the same rule for what arrives at those programs' ports. */
function doubled(rules, key, inboundKey, tagsFor) {
  return rules.flatMap((r) => {
    const part = partWith(r, key);
    if (part) return doubled([part], key, inboundKey, tagsFor).map((p) => ({ ...r, rules: r.rules.map((x) => (x === part ? p : x)) }));
    const tags = r && r[key] && !r[inboundKey] ? tagsFor([].concat(r[key])) : [];
    if (!tags.length) return [r];
    const { [key]: _, ...rest } = r;
    return [r, { ...rest, [inboundKey]: tags }];
  });
}

function addProgramPorts(config, core, apps) {
  if (!apps.length) return config;
  const tagsFor = (names) => apps.flatMap((a, i) => (a.process.some((p) => names.includes(p)) ? [tagOf(i)] : []));
  const listen = '127.0.0.1';
  if (core === 'xray') {
    const like = config.inbounds.find((i) => i.protocol === 'socks') || {};
    config.inbounds.push(...apps.map((a, i) => ({ tag: tagOf(i), protocol: 'socks', listen, port: a.port, settings: { auth: 'noauth', udp: true }, ...(like.sniffing ? { sniffing: like.sniffing } : {}) })));
    config.routing.rules = doubled(config.routing.rules, 'process', 'inboundTag', tagsFor);
  } else if (core === 'mihomo') {
    config.listeners = [...(config.listeners || []), ...apps.map((a, i) => ({ name: tagOf(i), type: 'socks', listen, port: a.port, udp: true }))];
    config.rules = config.rules.flatMap((line) => {
      if (line.startsWith('PROCESS-NAME,')) return [line, ...tagsFor([line.split(',')[1]]).map((t) => line.replace(MIHOMO_PROCESS, `IN-NAME,${t}`))];
      return [line.replace(/\(PROCESS-NAME,([^,()]+)\)/g, (one, name) => `(OR,(${[one, ...tagsFor([name]).map((t) => `(IN-NAME,${t})`)].join(',')}))`)];
    });
  } else {
    config.inbounds.push(...apps.map((a, i) => ({ type: 'socks', tag: tagOf(i), listen, listen_port: a.port })));
    config.route.rules = doubled(config.route.rules, 'process_name', 'inbound', tagsFor);
  }
  return config;
}

const escapeRe = (s) => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');

/** Matched by file name in any letter case; "steam" also means steam.exe, as it does for Xray. */
const programMatch = (names) => ({ process_path_regex: [`(?i)[\\\\/](${names.map((n) => (/\.exe$/i.test(n) ? escapeRe(n) : `${escapeRe(n)}(\\.exe)?`)).join('|')})$`] });

function programRoutes(apps, fakeRanges = []) {
  return {
    outbounds: apps.map((a, i) => ({ type: 'socks', tag: tagOf(i), server: '127.0.0.1', server_port: a.port, version: '5' })),
    rules: apps.map((a, i) => ({ ...programMatch(a.process), outbound: tagOf(i) })),
    fakeIpRules: apps.map((a, i) => ({ ...programMatch(a.process), ip_cidr: fakeRanges, outbound: tagOf(i) })),
  };
}

module.exports = { splitPrograms, addProgramPorts, programRoutes };
