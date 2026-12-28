// Live connections (sing-box / mihomo): where each app connection goes, through which rule and
// outbound, how much it moved, with a button to close it. Xray has no such interface: its page lists
// the destinations from its log instead (see destinations.js).
// The page has a second view, Usage (see usage.js).

import { h, icon, button, segmented, toast, mount, showMenu } from '../dom.js';
import { t, num } from '../i18n.js';
import { S, ui, api, run, render, formatBytes, coreUp } from '../app.js';
import { destinations } from '../destinations.js';
import { siteOf, siteRoute, withSiteRule } from '../site-rules.js';
import { profileName } from './routing.js';
import { renderUsage, leaveUsage } from './usage.js';

const view = { tab: 'live', query: '', sort: 'start' };

function duration(start) {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(start)) / 1000));
  return s < 60 ? `${num(s)}s` : s < 3600 ? `${num(Math.floor(s / 60))}m ${num(s % 60)}s` : `${num(Math.floor(s / 3600))}h ${num(Math.floor((s % 3600) / 60))}m`;
}

function rows() {
  const q = view.query.trim().toLowerCase();
  let list = (ui.connections || []).filter((c) => {
    if (!q) return true;
    const m = c.metadata || {};
    return `${m.host} ${m.destinationIP} ${m.processPath} ${(c.chains || []).join(' ')} ${c.rule}`.toLowerCase().includes(q);
  });
  const by = { start: (a, b) => Date.parse(b.start) - Date.parse(a.start), down: (a, b) => b.download - a.download, up: (a, b) => b.upload - a.upload };
  list = list.slice().sort(by[view.sort] || by.start);
  return list.slice(0, 500);
}

const routePill = (route) => h('span', { class: `pill soft out-${route}` }, t(`cn_${route}`));

/** "This site always …": one click makes (or changes) its rule in the routing profile in use. */
function routeMenu(at, host) {
  const profile = S.routing.profiles.find((p) => p.id === S.routing.activeId);
  const server = S.servers.find((s) => s.id === S.core.serverId);
  const target = siteOf(host);
  const now = siteRoute(profile.rules, target);
  const site = `\u2068${target.site}\u2069`;
  const set = async (route) => {
    const profiles = S.routing.profiles.map((p) => (p.id === profile.id ? { ...p, rules: withSiteRule(p.rules, target, route) } : p));
    if (await run(() => api.setRouting({ profiles }).then(() => true))) {
      toast(t(route ? 'cn_ruleSaved' : 'cn_ruleGone', { site, profile: profileName(profile) }), 'success');
    }
  };
  showMenu(at, [
    // a full config of the user's own brings its own routing: rules made here would do nothing
    ...(server && server.protocol === 'custom' ? [] : [
      ...['proxy', 'direct', 'block'].map((route) => ({ label: t(`cn_always_${route}`, { site }), icon: now === route ? 'check' : null, checked: now === route, onClick: () => set(route) })),
      ...(now ? [{ label: t('cn_ruleRemove'), icon: 'trash', onClick: () => set('') }] : []),
      'sep']),
    { label: t('cn_copyHost'), icon: 'copy', onClick: async () => { await api.copy(host); toast(t('copied'), 'success'); } },
  ]);
}
const rowMenu = (host) => ({ onContextmenu: (e) => { e.preventDefault(); routeMenu({ x: e.clientX, y: e.clientY }, host); } });
const moreButton = (host) => h('button', { type: 'button', class: 'icon-btn xs', title: t('cn_routeSite'), 'aria-label': t('cn_routeSite'), 'aria-haspopup': 'menu', onClick: (e) => routeMenu(e.currentTarget, host) }, icon('more', 14));

const fromLog = () => S.core.core === 'xray';

function destinationRow(d) {
  const address = `${d.host}:${d.port}`;
  return h('div', { class: 'trow crow', role: 'row', 'data-key': `${d.network}:${address}:${d.route}`, ...rowMenu(d.host) },
    h('span', { class: 'c-host', title: address }, h('bdi', { dir: 'ltr', class: 'mono' }, address)),
    h('span', { class: 'dim' }, d.network.toUpperCase()),
    h('span', { class: 'c-chain' }, routePill(d.route)),
    h('span', null, num(d.count)),
    h('span', { class: 'mono dim' }, d.last),
    moreButton(d.host));
}

function row(c) {
  const m = c.metadata || {};
  const host = m.host || m.destinationIP || '?';
  const proc = (m.processPath || '').split(/[\\/]/).pop();
  const chain = (c.chains || []).slice().reverse().join(' → ').toLowerCase();
  return h('div', { class: 'trow crow', role: 'row', 'data-key': c.id, ...rowMenu(host) },
    h('span', { class: 'c-host', title: `${host}:${m.destinationPort}` }, h('bdi', { dir: 'ltr', class: 'mono' }, `${host}:${m.destinationPort}`), proc ? h('span', { class: 'dim' }, proc) : null),
    h('span', { class: 'dim' }, `${(m.network || '').toUpperCase()}`),
    h('span', { class: 'c-chain', title: `${c.rule || ''} ${c.rulePayload || ''}` }, routePill(chain.includes('direct') ? 'direct' : /block|reject/.test(chain) ? 'block' : 'proxy')),
    h('span', { class: 'mono' }, `↓ ${formatBytes(c.download)}`),
    h('span', { class: 'mono dim' }, `↑ ${formatBytes(c.upload)}`),
    h('span', { class: 'dim' }, duration(c.start)),
    h('span', { class: 'c-acts' }, moreButton(host), h('button', { type: 'button', class: 'icon-btn xs', title: t('cn_close'), 'aria-label': t('cn_close'), onClick: () => run(() => api.closeConnection(c.id)) }, icon('close', 13))));
}

/** Called for every update from the core (once a second while this page is open). */
export function paintConnections() {
  const body = document.getElementById('conn-body');
  if (!body) return;
  const all = fromLog() ? destinations(ui.logs) : ui.connections || [];
  const q = view.query.trim().toLowerCase();
  const list = !fromLog() ? rows().map(row) : all.filter((d) => `${d.host}:${d.port}`.toLowerCase().includes(q)).slice(0, 500).map(destinationRow);
  mount(body, list.length ? list : h('div', { class: 'empty' }, h('p', null, t('cn_none'))));
  const c = document.getElementById('conn-count');
  if (c) c.textContent = countText(all.length);
}
const countText = (n) => t(fromLog() ? 'cn_countDest' : 'cn_count', { n: num(n) });

/** A new log line: with Xray the page is drawn from the log (at most twice a second). */
let painting = 0;
export function connectionsLog() {
  if (painting || !fromLog() || !document.getElementById('conn-body')) return;
  painting = setTimeout(() => { painting = 0; paintConnections(); }, 500);
}

export function renderConnections() {
  const running = coreUp();
  const xray = running && fromLog();
  const supported = running && !xray; // closing and sizes: sing-box and mihomo
  const title = (help) => h('div', null,
    h('div', { class: 'page-title' }, h('h1', null, t('nav_connections')),
      segmented([{ value: 'live', label: t('cn_live') }, { value: 'usage', label: t('us_title') }], view.tab, (v) => { leaveConnections(); view.tab = v; render(); }, { label: t('nav_connections'), small: true })),
    h('p', null, help));
  if (view.tab === 'usage') return renderUsage(h('div', { class: 'page-head' }, title(t('us_help'))));
  if (!ui.connWatching) { ui.connWatching = true; api.watchConnections(true); }
  const head = h('div', { class: 'page-head' }, title(t('cn_help')),
    h('div', { class: 'row' },
      h('span', { id: 'conn-count', class: 'dim' }, countText((ui.connections || []).length)),
      button(t('cn_closeAll'), { icon: 'close', variant: 'ghost', disabled: !supported, onClick: async () => { if (await run(() => api.closeConnection('all'))) toast(t('cn_closedAll'), 'success'); } })));
  if (!running) {
    return h('div', { class: 'page' }, head, h('section', { class: 'card card-pad' },
      h('div', { class: 'note' }, icon('info', 16), h('span', null, t('cn_notRunning')))));
  }
  const search = h('input', { type: 'search', placeholder: t('cn_search'), value: view.query, 'data-keep': 'conn-search', onInput: (e) => { view.query = e.target.value; paintConnections(); } });
  const sortBtn = (k, label) => h('button', { type: 'button', class: `th-sort ${view.sort === k ? 'on' : ''}`, onClick: () => { view.sort = k; paintConnections(); } }, label);
  const body = h('div', { id: 'conn-body' });
  const page = h('div', { class: 'page', 'data-scroll': 'page-conn' }, head,
    xray ? h('div', { class: 'note' }, icon('info', 16), h('span', null, t(S.settings.logLevel === 'none' ? 'cn_xrayNoLog' : 'cn_xray'))) : null,
    h('section', { class: 'card servers' },
      h('div', { class: 'servers-head' }, h('label', { class: 'search conn-search' }, icon('search', 16), h('span', { class: 'sr-only' }, t('cn_search')), search)),
      h('div', { class: 'table-wrap' }, h('div', { class: `table conn-table ${xray ? 'from-log' : ''}`, role: 'table' },
        h('div', { class: 'trow thead crow', role: 'row' },
          h('span', null, t('cn_host')), h('span', null, t('cn_net')), h('span', null, t('cn_route')),
          xray ? [h('span', null, t('cn_times')), h('span', null, t('cn_last')), h('span')]
            : [sortBtn('down', t('download')), sortBtn('up', t('upload')), sortBtn('start', t('cn_time')), h('span')]),
        body))));
  queueMicrotask(paintConnections);
  return page;
}

/** Leaving the page stops the updates. */
export function leaveConnections() {
  if (ui.connWatching) { ui.connWatching = false; api.watchConnections(false); }
  leaveUsage();
}
