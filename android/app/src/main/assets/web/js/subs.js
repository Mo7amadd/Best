// Subscriptions: downloading one and putting its configs into the list. Used by the app's page and
// by the page without a window that updates subscriptions in the background (background.html).

import { t, num, errText } from './strings.js';
import { call, logApp } from './bridge.js';

const Core = globalThis.BestCore;
export const MAX_SERVERS = 5000;

export function cleanServers(list) {
  const out = [];
  for (const s of Array.isArray(list) ? list : []) {
    if (out.length >= MAX_SERVERS) break;
    try { out.push(Core.links.normalizeServer(s)); } catch { /* dropped: not a valid config */ }
  }
  return out;
}

/**
 * A user's name filter: kept only when it is a valid regular expression without the shapes that
 * can take exponential time (as on Windows: a repeated group, back-references).
 */
function validRegex(v) {
  const s = Core.util.cleanText(v || '', 200);
  if (!s) return '';
  if (/\)\??[*+{]|\\[1-9]|\\k</.test(s)) return '';
  try { new RegExp(s, 'iu'); return s; } catch { return ''; }
}

export const httpUrl = (v) => { try { const u = new URL(String(v || '').trim()); return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.toString() : ''; } catch { return ''; } };
const ID = /^[a-f0-9]{6,40}$/;

/** Subscriptions with the same fields as Best for Windows, so backups move both ways. */
export function cleanSubs(list) {
  return (Array.isArray(list) ? list : []).filter((x) => x && typeof x === 'object' && httpUrl(x.url)).slice(0, 100).map((x) => ({
    id: typeof x.id === 'string' && /^[\w-]{4,40}$/.test(x.id) ? x.id : Core.util.randomId(),
    name: Core.util.cleanText(x.name || '', 60),
    autoName: x.autoName === true || !x.name,
    url: httpUrl(x.url),
    enabled: x.enabled !== false,
    userAgent: Core.util.cleanText(x.userAgent || '', 128),
    compatUa: x.compatUa === true,
    moreUrls: (Array.isArray(x.moreUrls) ? x.moreUrls : String(x.moreUrls || '').split(/[\s,]+/)).map(httpUrl).filter(Boolean).slice(0, 10),
    via: ID.test(x.via || '') ? x.via : '',
    preResolve: Core.preresolve.PRE_RESOLVERS.includes(x.preResolve) ? x.preResolve : '',
    filter: validRegex(x.filter),
    exclude: validRegex(x.exclude),
    // After each update: '' = as "Test after updating" in Settings, 'none', or a test of its configs.
    afterUpdate: ['none', 'tcp', 'real'].includes(x.afterUpdate) ? x.afterUpdate : '',
    autoUpdateHours: Number.isInteger(x.autoUpdateHours) && x.autoUpdateHours >= 0 && x.autoUpdateHours <= 720 ? x.autoUpdateHours : 0,
    updatedAt: Number(x.updatedAt) || Number(x.lastUpdate) || 0,
    notice: Core.util.cleanText(x.notice || '', 300),
    supportUrl: httpUrl(x.supportUrl).slice(0, 500),
    webPageUrl: httpUrl(x.webPageUrl).slice(0, 500),
    announce: Core.util.cleanText(x.announce || '', 500),
    infoNodes: (Array.isArray(x.infoNodes) ? x.infoNodes : []).map((n) => Core.util.cleanText(String(n || ''), 120)).filter(Boolean).slice(0, 5),
    info: x.info && typeof x.info === 'object' ? Core.subscription.parseUserInfo(Object.entries(x.info).map(([k, v]) => `${k}=${v}`).join(';')) : {},
  }));
}

/** profile-title may be "base64:…". */
function decodeTitle(v) {
  const m = /^base64:(.+)$/i.exec(String(v));
  if (!m) return String(v);
  try { return new TextDecoder().decode(Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0))); } catch { return ''; }
}

/** The subscriptions whose time for a quiet update has come (Settings › Update subscriptions, or their own interval). */
export function dueSubs(subs, settings) {
  const hours = Number(settings.subAutoUpdateHours) || 0;
  // A little early is fine: Android does not run the hourly look at the exact minute.
  return !hours ? [] : subs.filter((x) => x.enabled !== false && Date.now() - (x.updatedAt || 0) > (x.autoUpdateHours || hours) * 3600000 * 0.9);
}

/**
 * Downloads a subscription; its usage, links and messages are written to `sub`. Returns its
 * configs, or null when the panel sent only a message (the old configs stay). Throws an Error
 * whose .code says what went wrong.
 */
export async function fetchSub(sub, settings, connected) {
  const ua = sub.userAgent || settings.subUserAgent || '';
  const direct = !settings.subViaProxy;
  // Panels that limit devices (Remnawave …) get a device id; the native side makes it per panel.
  const hwid = settings.subHwid !== false;
  const deviceName = String(settings.subHwidName || '');
  // The log names the subscription, never its link (the link is the user's key to the panel).
  const tag = `subscription ${Core.util.cleanText(sub.name || '', 60) || '-'}`;
  const res = await call('net.fetch', { url: sub.url, userAgent: ua, direct, hwid, deviceName });
  let size = String(res.body || '').length;
  const first = Core.subscription.parseContent(res.body, { subId: sub.id });
  let all = first.servers || [];
  // Links that could not be read: when nothing else came, that is the reason shown.
  let errors = (first.errors || []).length;
  // Extra links of the same subscription: their configs join this list.
  for (const extra of sub.moreUrls || []) {
    try {
      const more = await call('net.fetch', { url: extra, userAgent: ua, direct, hwid, deviceName });
      const parsed = Core.subscription.parseContent(more.body, { subId: sub.id });
      all = all.concat(parsed.servers || []);
      errors += (parsed.errors || []).length;
      size += String(more.body || '').length;
    } catch (e) { logApp('warning', `${tag}: an extra link failed (${errText(e.code)})`); /* the others still count */ }
  }
  const firstError = (first.errors || [])[0];
  const split = Core.subscription.splitInfoNodes(all);
  // Name filters: keep only matching names, then drop excluded ones; the same config once.
  const keep = validRegex(sub.filter) ? new RegExp(sub.filter, 'iu') : null;
  const drop = validRegex(sub.exclude) ? new RegExp(sub.exclude, 'iu') : null;
  const seen = new Set();
  let servers = (split.servers || []).filter((s) => {
    const name = (s.remark || '').slice(0, 120);
    if ((keep && !keep.test(name)) || (drop && drop.test(name))) return false;
    const k = Core.links.serverKey(s);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const via = !direct && connected ? 'through the connection' : 'direct';
  logApp('info', `${tag}: fetched ${via} as "${Core.util.cleanText(ua || 'Best', 60)}", ${Math.round(size / 1024)} KB, ${(split.servers || []).length} server(s)` +
    `${(split.info || []).length ? `, ${(split.info || []).length} info line(s)` : ''}` +
    `${errors ? `, ${errors} link(s) not readable (${Core.util.cleanText(String((firstError && firstError.error) || 'failed'), 100)})` : ''}` +
    `${(split.servers || []).length - servers.length ? `, ${(split.servers || []).length - servers.length} left out by the name filters or as duplicates` : ''}`);
  if ((split.servers || []).length && !servers.length && (keep || drop)) throw Object.assign(new Error('FILTER_EMPTY'), { code: 'FILTER_EMPTY' });
  sub.info = Core.subscription.parseUserInfo(res.userInfo || '');
  // What the panel says about itself: support / web page links, announcement, info entries.
  sub.supportUrl = httpUrl(res.supportUrl).slice(0, 500);
  sub.webPageUrl = httpUrl(res.webPageUrl).slice(0, 500);
  sub.announce = Core.util.cleanText(res.announce ? decodeTitle(res.announce) : '', 500);
  sub.infoNodes = (split.info || []).map((n) => Core.util.cleanText(String(n || ''), 120)).filter(Boolean).slice(0, 5);
  // Expired / out of data: panels then send only info entries. The old configs stay, the
  // panel's message is shown.
  const info = split.info || [];
  if (!servers.length && info.length) {
    logApp('warning', `${tag}: the panel sent only a message (expired or out of data?); the old configs stay`);
    sub.notice = info.slice(0, 3).join(' · ').slice(0, 300);
    sub.updatedAt = Date.now();
    return null;
  }
  if (!servers.length) {
    // Nothing usable: links none of which could be read, the panel's device limit, or empty.
    // The old configs stay.
    const code = Core.subscription.updateOutcome({ servers: 0, info: 0, errors, device: res.device });
    logApp('warning', `${tag}: nothing usable (${code}); the old configs stay`);
    throw Object.assign(new Error(code), { code });
  }
  sub.notice = '';
  // Pre-resolving (an option of the subscription, as on Windows): names become the IPs the
  // chosen resolver gives; the name stays as SNI / Host. A name without an answer stays a name.
  if (sub.preResolve) {
    const real = servers;
    const ipv4Only = settings.dnsIpv4Only === true;
    const resolve = (name) => call('net.preresolve', { resolver: sub.preResolve, name, ipv4Only, direct });
    servers = await Core.preresolve.preResolveServers(real, resolve).catch(() => real);
    // The changed configs pass the same checks as any other (a failure keeps the config by name).
    servers = servers.map((s, i) => { if (!s.resolvedFrom) return s; try { return Core.links.normalizeServer(s); } catch { return real[i]; } });
    logApp('info', `${sub.name || t('subLink')}: ${t('preResolvedN', { n: num(servers.filter((s) => s.resolvedFrom).length), total: num(real.length) })}`);
  }
  if ((sub.autoName || !sub.name) && res.title) {
    const title = Core.util.cleanText(decodeTitle(res.title), 60);
    if (title) { sub.name = title; sub.autoName = true; }
  }
  sub.updatedAt = Date.now();
  return servers;
}

/**
 * Puts a subscription's new configs in place of its old ones. A config that was there before (the
 * same connection details) keeps its id: the choice, its test results (also of a test that is
 * running), the connection in use and the groups and chains it is part of all go by the id.
 * Returns the new list and the chosen config's id.
 */
export function mergeSub(sub, servers, list, selected) {
  const key = Core.links.serverKey;
  const before = list.filter((s) => s.subId === sub.id);
  const old = new Map();
  for (const s of before) old.set(key(s), [...(old.get(key(s)) || []), s]);
  // Details can be shared by several configs: the one with the same name first, then in their order.
  const left = new Map([...old].map(([k, list]) => [k, [...list]]));
  const keep = (s, same) => {
    const list = left.get(key(s)) || [];
    const at = list.findIndex(same);
    if (at < 0) return false;
    s.id = list.splice(at, 1)[0].id;
    return true;
  };
  for (const s of servers.filter((x) => !keep(x, (o) => o.remark === x.remark))) keep(s, () => true);
  {
    // New / kept / removed against the list before, then the panel's usage and expiry.
    const now = new Set(servers.map(key));
    const added = [...now].filter((k) => !old.has(k)).length;
    const removed = [...old.keys()].filter((k) => !now.has(k)).length;
    const u = sub.info || {};
    const used = (u.upload || 0) + (u.download || 0);
    const gb = (n) => `${(n / 1024 ** 3).toFixed(2)} GB`;
    logApp('info', `subscription ${Core.util.cleanText(sub.name || '', 60) || '-'}: ${servers.length} config(s): ${added} new, ${servers.length - added} kept, ${removed} removed` +
      `${used || u.total ? `; used ${gb(used)} of ${u.total ? gb(u.total) : '∞'}` : ''}` +
      `${u.expire ? `; expires ${new Date(u.expire * 1000).toISOString().slice(0, 10)}` : ''}`);
  }
  const next = [...list.filter((s) => s.subId !== sub.id), ...servers].slice(0, MAX_SERVERS);
  const was = before.find((s) => s.id === selected);
  const chosen = next.find((s) => s.id === selected) || (was && servers.find((s) => key(s) === key(was))) || servers[0];
  return { servers: next, selected: chosen.id };
}
