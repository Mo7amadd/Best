// Xray gives no list of open connections, but it writes one line to its log for each one a program
// opens. From those lines: which destinations were asked for, through which route, how often.

// "→ tcp:example.com:443 [socks-in >> proxy]"; a web page comes as "http://example.com/…"
const LINE = /^→ (?:(tcp|udp):)?(?:https?:\/\/)?(\[[^\]]+\]|[^\s/:]+)(?::(\d+))?\S* \[\S+ (?:>>|->) ([^\]]+)\]/;

export function parseDestination(text) {
  const m = LINE.exec(text);
  if (!m) return null;
  const [, network, host, port, out] = m;
  const route = /^direct/.test(out) ? 'direct' : /block/.test(out) ? 'block' : 'proxy';
  return { host, port: port || '80', network: network || 'tcp', route };
}

/** Newest first; the same destination by the same route is one row. Counted from the last start of the core. */
export function destinations(logs) {
  const rows = new Map();
  for (const entry of logs) {
    if (entry.source === 'app' && entry.text.startsWith('starting ')) rows.clear();
    const d = entry.source === 'xray' ? parseDestination(entry.text) : null;
    if (!d) continue;
    const key = `${d.network}:${d.host}:${d.port}:${d.route}`;
    const old = rows.get(key);
    rows.delete(key); // last asked for = last in the map
    rows.set(key, { ...d, count: (old ? old.count : 0) + 1, last: entry.time });
  }
  return [...rows.values()].reverse();
}
