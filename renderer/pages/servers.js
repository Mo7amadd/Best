// Servers page: connection card, server table, collapsible log strip.

import { h, icon, button, segmented, toggle, select, showMenu, toast, confirmDialog, modal, ltr, mount } from '../dom.js';
import { t, num, IS_MAC } from '../i18n.js';
import {
  S, ui, api, render, run, newTesting, flagOf, serverName, delayTier, maskAddress, groupsList, serversInGroup, formatBytes, formatRate, countryName, localSet, go, coreUp,
} from '../app.js';
import { openEditor } from './editor.js';
import { openSubEditor } from './subs.js';
import { askLogin, needsLogin } from './ovpn.js';
import { logLine } from './logs.js';
import { profileName } from './routing.js';
import { sortable } from '../drag.js';
import { columnTemplate, moveEdge, sharesOf } from '../columns.js';
import { plain } from '../errors.js';

// --------------------------------------------------------------------------- connection card
const CORE_LABEL = { xray: 'Xray', 'sing-box': 'sing-box', mihomo: 'mihomo' };

function connectionCard() {
  const active = S.servers.find((s) => s.id === S.activeId);
  const running = coreUp();
  const st = S.settings;
  // There is no power button: choosing a server starts the core, and the system proxy
  // (or TUN) decides whether traffic actually goes through it.
  const engaged = running && !S.core.waiting && (st.proxyMode === 'on' || st.proxyMode === 'pac' || st.tun);
  let statusText;
  let statusCls = '';
  if (ui.busy || S.core.waiting || S.core.switching) statusText = t('connecting');
  else if (!active) statusText = t('st_noServer');
  else if (!running) { statusText = t('st_stopped'); statusCls = 'warn'; }
  // Only the state: the mode (system proxy, TUN) shows in the controls below, explained under them.
  else if (S.answers === 'no') { statusText = t(engaged ? 'st_silent' : 'st_silentShort'); statusCls = 'warn'; }
  else if (engaged) { statusText = t('connected'); statusCls = 'on'; }
  else statusText = t('st_readyShort');
  // With TUN on every program goes through the tunnel: the proxy mode note would mislead then.
  // Every wording takes the same place, so choosing another mode never changes the height of the card.
  const mode = st.tun ? 'tun' : st.proxyMode;
  const help = h('div', { class: 'help one-of' }, ['off', 'on', 'pac', 'keep', 'tun'].map((m) => h('span', m === mode ? null : { class: 'unseen', 'aria-hidden': 'true' },
    t(`proxyHelp_${m}`, { socks: `127.0.0.1:${st.socksPort}`, http: `127.0.0.1:${st.httpPort}` }))));
  // Start when the core is off; Disconnect stops it completely (proxy port, TUN, system proxy set by Best).
  const startBtn = S.core.waiting // an OpenVPN tunnel coming up can take a while: let the user stop it
    ? button(t('cancel'), { size: 'sm', icon: 'close', variant: 'ghost', onClick: () => run(() => api.disconnect()) })
    : active && !running && !ui.busy
    ? button(t('st_start'), { size: 'sm', icon: 'play', onClick: () => useServer(active.id) })
    : running
      ? button(t('disconnect'), { size: 'sm', icon: 'power', variant: 'ghost', onClick: () => run(() => api.disconnect()) })
      : null;

  const tags = active ? [
    h('span', { class: 'chip' }, protoLabel(active)),
    h('span', { class: 'chip' }, transportText(active)),
    active.address ? h('span', { class: 'chip cut' }, h('bdi', { dir: 'ltr', class: 'ltr mono' }, ui.hideAddr ? maskAddress(active.address) : active.address, active.port ? `:${active.port}` : '')) : null,
    active.subId ? h('span', { class: 'chip cut' }, (S.subs.find((x) => x.id === active.subId) || {}).name || '') : null,
    active.core || S.core.core ? h('span', { class: 'chip' }, CORE_LABEL[S.core.running && S.core.serverId === active.id ? S.core.core : active.core] || 'sing-box') : null,
  ] : [];

  const tunCtl = h('div', { class: 'ctl' },
    h('span', { class: 'section-label', id: 'tun-label' }, t('tunMode')),
    h('button', {
      type: 'button', class: 'tun-btn', role: 'switch', 'aria-checked': String(st.tun), 'aria-labelledby': 'tun-label',
      disabled: !S.tunAvailable,
      title: !S.tunAvailable && IS_MAC ? t('tunNeedsAdmin') : undefined, // why it is off on macOS
      onClick: () => run(() => api.setSettings({ tun: !st.tun })),
    }, h('span', { class: 'switch', 'aria-hidden': 'true', 'aria-checked': String(st.tun) }, h('span', { class: 'switch-knob' })), st.tun ? t('on') : t('off')));

  return h('section', { class: `card conn conn-nopower ${engaged ? 'engaged' : ''}`, 'aria-label': t('connect') },
    h('div', { class: 'conn-info' },
      h('div', { class: `status ${statusCls}` }, h('span', { class: 'dot' }), h('span', { class: 'status-text', title: statusText }, statusText), startBtn),
      h('div', { class: 'conn-name' },
        h('span', { class: 'name' }, active ? serverName(active) : t('noServerSelected')),
        active && active.delay > 0 ? h('span', { class: 'ms' }, `${num(active.delay)} ${t('ms')}`) : null),
      // the tags, then the speed / exit IP line on a row of its own
      h('div', { class: 'conn-meta' },
      h('div', { class: 'conn-tags' }, tags),
      // Always one line: what does not fit is left out, least needed first (see fitStatsLine).
      // It keeps its place while the core is off, so connecting does not move the list below.
      active && st.statsEnabled !== false ? h('div', { class: 'conn-stats', 'aria-live': 'off' },
        h('span', { class: 'rate down', title: t('download') }, icon('down', 14), h('b', { id: 'st-down', class: 'mono' }, ui.stats ? formatRate(ui.stats.downSpeed) : '—')),
        h('span', { class: 'rate up', title: t('upload') }, icon('up', 14), h('b', { id: 'st-up', class: 'mono' }, ui.stats ? formatRate(ui.stats.upSpeed) : '—')),
        // the widest this text gets is held by an invisible copy, so the line never grows as it counts
        h('span', { class: 'stats-slot dim', 'data-drop': '2' },
          h('span', { id: 'st-session' }, ui.stats ? t('st_session', { down: formatBytes(ui.stats.down), up: formatBytes(ui.stats.up) }) : ''),
          h('span', { class: 'stats-room', 'aria-hidden': 'true' }, t('st_session', { down: '999.9 MB', up: '999.9 MB' }))),
        h('span', { class: 'stats-exit' }, exitIpChip(running)),
        active && (active.usageDown || active.usageUp) ? h('span', { class: 'dim', 'data-drop': '1', title: t('st_serverTotal_help') }, t('st_serverTotal', { n: formatBytes((active.usageDown || 0) + (active.usageUp || 0)) })) : null) : null)),
    h('div', { class: 'conn-controls' },
      h('div', { class: 'ctl ctl-proxy' },
        h('span', { class: 'section-label', id: 'proxy-label' }, t('systemProxy')),
        segmented(['off', 'on', 'pac', 'keep'].map((m) => ({ value: m, label: t(`proxy_${m}`) })), st.proxyMode, (m) => run(() => api.setProxyMode(m)), { label: t('systemProxy') })),
      h('div', { class: 'ctl ctl-routing' },
        h('span', { class: 'section-label', id: 'routing-cap' }, t('routing')),
        select(S.routing.profiles.map((p) => ({ value: p.id, label: `${profileName(p)}${p.base === 'bypass-local' && S.routing.country ? ` ${flagOf(S.routing.country)}` : ''}` })),
          S.routing.activeId, (v) => run(() => api.setRouting({ activeId: v })), { id: 'routing-sel', 'aria-labelledby': 'routing-cap' })),
      tunCtl,
      // One line under all three controls (wraps only in a narrow window): what the proxy mode
      // means, and the way to TUN.
      h('div', { class: 'conn-notes' },
        help,
        // the way to TUN: "Run as administrator" on Windows, "Install helper service" on macOS
        !S.tunAvailable ? h('button', { type: 'button', class: 'link-btn', onClick: () => api.relaunchAdmin() }, t('runAsAdmin')) : null)));
}

/** The first server that works: programs do not use it before the system proxy (or TUN) is on. */
let offering = false;
export async function offerProxy() {
  const st = S.settings;
  if (offering || S.answers !== 'yes' || st.proxyAsked || st.proxyMode !== 'off' || st.tun || document.querySelector('.overlay')) return;
  offering = true;
  const yes = await confirmDialog({ title: t('askProxy_title'), message: t('askProxy_body'), confirmLabel: t('askProxy_yes'), cancelLabel: t('askProxy_no') });
  await run(() => (yes ? api.setProxyMode('on') : api.setSettings({ proxyAsked: true })));
  offering = false;
}

/**
 * What does not fit never changes the shape of the page (see "two shapes" in styles.css). The traffic
 * line leaves out what is needed least (this server in total, then this connection), its text goes
 * into the tooltip of the line, and at last a long exit address is cut. Groups that do not fit in
 * their row go into the menu at its end; the open one always stays in the row.
 */
const FITS = [['.card.conn .conn-stats', fitStatsLine], ['.main-list > .servers-head', fitTabs]];
const fitWatch = new ResizeObserver((entries) => {
  for (const { target } of entries) {
    // (another page may have taken over the element)
    const fit = target.isConnected && FITS.find(([sel]) => target.matches(sel));
    if (fit) fit[1](target); else fitWatch.unobserve(target);
  }
});
/** After every redraw (which resets the styles set here) and whenever a line changes size. */
export function fitServersPage() {
  for (const [sel, fit] of FITS) {
    const el = document.querySelector(sel);
    if (el) { fitWatch.observe(el); fit(el); }
  }
}
function fitStatsLine(box) {
  const drops = [...box.querySelectorAll('[data-drop]')].sort((a, b) => a.dataset.drop - b.dataset.drop);
  const exit = box.querySelector('.stats-exit');
  for (const d of drops) d.style.display = '';
  exit.classList.remove('cut');
  const over = () => box.scrollWidth > box.clientWidth + 1;
  const gone = [];
  for (const d of drops) {
    if (!over()) break;
    d.style.display = 'none';
    gone.push(d);
  }
  exit.classList.toggle('cut', over());
  box.onmouseenter = () => { box.title = gone.map((d) => (d.querySelector('#st-session') || d).textContent.trim()).join(' · '); };
}
function fitTabs(head) {
  const row = head.querySelector('.tabs');
  const tabs = [...row.querySelectorAll('.tab[data-group]')];
  const more = row.querySelector('.tab-more');
  for (const x of tabs) x.style.display = '';
  more.style.display = 'none';
  const last = row.querySelector('.tab-add');
  const over = () => { const r = row.getBoundingClientRect(); const a = last.getBoundingClientRect(); return a.right > r.right + 0.1 || a.left < r.left - 0.1; };
  const open = tabs.find((x) => x.getAttribute('aria-pressed') === 'true');
  // measured at its full length: it is cut only when nothing else is left to hide
  if (open) open.style.flexShrink = '0';
  if (over()) {
    more.style.display = '';
    for (const x of tabs.slice(1).reverse()) {
      if (x === open) continue;
      x.style.display = 'none';
      if (!over()) break;
    }
  }
  if (open) open.style.flexShrink = '';
}
/** The groups that did not fit in the row. */
function groupsMenu(anchor) {
  const hidden = new Set([...anchor.parentElement.querySelectorAll('.tab[data-group]')].filter((x) => x.style.display === 'none').map((x) => x.dataset.group));
  showMenu(anchor, groupsList().filter((g) => hidden.has(g.id)).map((g) => ({ label: `${g.name} · ${num(g.count)}`, onClick: () => openGroup(g.id) })));
}
function openGroup(id) { ui.group = id; localSet('group', id); ui.selected.clear(); render(); }

/** "Exit IP 🇩🇪 1.2.3.4": the address websites see (checked through the tunnel after connecting). */
function exitIpChip(running) {
  if (S.settings.showExitIp === false) return null;
  const x = S.exitInfo;
  const refresh = h('button', { type: 'button', class: 'icon-btn xs', title: t('exitIp_refresh'), 'aria-label': t('exitIp_refresh'), disabled: !running || Boolean(x && x.checking), onClick: () => run(() => api.checkExitIp()) }, icon('refresh', 13));
  let value;
  if (!running) value = h('span', { class: 'dim' }, '—');
  else if (!x || x.checking) value = h('span', { class: 'dim' }, h('span', { class: 'spinner xs' }), ' ', t('exitIp_checking'));
  else if (x.error) value = h('span', { class: 'dim', title: x.error }, t('exitIp_unknown'));
  else {
    // A click copies the address (also while addresses are hidden: the user asked for it).
    const tip = `${x.cc ? `${countryName(x.cc)} · ` : ''}${t('exitIp_copy')}`;
    value = h('button', {
      type: 'button', class: 'exit-ip', title: tip, 'aria-label': `${t('exitIp')}: ${tip}`,
      onClick: async () => { await api.copy(x.ip); toast(t('copied'), 'success'); },
    }, x.cc ? `${flagOf(x.cc)} ` : '', h('bdi', { dir: 'ltr', class: 'ltr mono' }, ui.hideAddr ? maskAddress(x.ip) : x.ip));
  }
  return h('span', { class: 'exit-ip-line' }, h('span', { class: 'dim' }, `${t('exitIp')}:`), value, refresh);
}

// --------------------------------------------------------------------------- table
function sortedList() {
  const q = ui.query.trim().toLowerCase();
  let list = serversInGroup();
  if (q) list = list.filter((s) => `${s.remark} ${s.address} ${s.port} ${s.protocol} ${s.transport}`.toLowerCase().includes(q));
  const { key, dir } = ui.sort;
  if (key) {
    const val = (s) => {
      if (key === 'name') return serverName(s).toLowerCase();
      const v = s[key];
      return v === undefined ? Infinity : v < 0 ? Infinity - 1 : v;
    };
    list = list.slice().sort((a, b) => {
      const A = val(a); const B = val(b);
      if (key === 'speed') { const x = (b.speed || -1) - (a.speed || -1); return dir * x; }
      return dir * (A < B ? -1 : A > B ? 1 : 0);
    });
  }
  return list;
}

function liveCell(s, cls) {
  const t0 = ui.testing.started.get(s.id);
  if (t0 === undefined) return h('span', { class: `${cls} queued` }, h('span', { class: 'dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), h('span', { class: 'dim' }, t('queued')));
  if (ui.testing.kind === 'speed') {
    const v = ui.testing.live.get(s.id);
    return h('span', { class: `${cls} live` }, h('span', { class: 'spinner' }), h('span', { class: 'live-val' }, v === undefined ? '…' : `${num(v)} ${t('mbps')}`));
  }
  return h('span', { class: `${cls} live` }, h('span', { class: 'spinner' }),
    h('span', { class: 'live-ms delay-ms', dataset: { liveId: s.id } }, `${num(Math.round(performance.now() - t0))} ${t('ms')}`));
}

/** Which column a running test is filling for this server ('' = none). */
function liveField(id) {
  const T = ui.testing;
  if (!T.ids.has(id)) return '';
  if (T.kind === 'speed' || T.kind === 'udp') return T.kind;
  return T.kind === 'all' ? T.field.get(id) || 'delay' : 'delay';
}
/** The UDP column appears once any server has a UDP result (or a UDP test is running). */
const showUdp = () => ['udp', 'all'].includes(ui.testing.kind) || S.servers.some((s) => s.udp !== undefined);

function delayCell(s) {
  if (liveField(s.id) === 'delay') return liveCell(s, 'cell-delay');
  if (s.delay === undefined) return h('span', { class: 'cell-delay dim' }, '—');
  if (s.delay < 0) return h('span', { class: 'cell-delay' }, h('span', { class: 'bars' }, h('span'), h('span'), h('span')), h('span', { class: 'fail' }, t('failed')));
  const tier = delayTier(s.delay);
  return h('span', { class: `cell-delay ${ui.testing.justDone.has(s.id) ? 'pop' : ''}`, title: s.connect > 0 ? t('delay_connect', { n: num(s.connect) }) : null },
    h('span', { class: `bars t${tier}`, 'aria-hidden': 'true' }, h('span'), h('span'), h('span')),
    h('span', { class: 'delay-ms' }, `${num(s.delay)} ${t('ms')}`),
    h('span', { class: 'delay-label' }, tier === 3 ? t('fast') : tier === 2 ? t('fair') : t('slow')));
}

function udpCell(s) {
  if (liveField(s.id) === 'udp') return liveCell(s, 'cell-udp');
  if (s.udp === undefined) return h('span', { class: 'cell-udp dim' }, '—');
  if (s.udp < 0) return h('span', { class: 'cell-udp fail', title: t('udp_failed') }, t('udp_no'));
  return h('span', { class: `cell-udp delay-ms ${ui.testing.justDone.has(s.id) ? 'pop' : ''}` }, `${num(s.udp)} ${t('ms')}`);
}

function speedCell(s) {
  if (liveField(s.id) === 'speed') return liveCell(s, 'cell-speed');
  if (s.speed === undefined) return h('span', { class: 'cell-speed dim' }, '—');
  if (s.speed < 0) return h('span', { class: 'fail' }, t('failed'));
  return h('span', { class: `cell-speed ${ui.testing.justDone.has(s.id) ? 'pop' : ''}` }, `${num(s.speed)} ${t('mbps')}`);
}

/** Protocol badge / transport text; groups show their size and how they choose. */
function protoLabel(s) { return s.protocol === 'shadowsocks' ? 'SS' : s.protocol === 'group' ? t('grp_badge') : s.protocol.toUpperCase(); }
function transportText(s) {
  if (s.protocol !== 'group') return s.via ? `${s.transport} → ${t('chain_badge')}` : s.transport;
  const n = (s.members || []).length;
  return `${s.memberSub ? `${n ? `${num(n)} + ` : ''}${(S.subs.find((x) => x.id === s.memberSub) || {}).name || ''}` : num(n)} · ${t(`grp_s_${s.strategy || 'leastPing'}`)}`;
}

// Columns: the user can hide any but the name (header right-click or Settings) and drag the edge between two names.
const OPTIONAL_COLS = ['num', 'address', 'port', 'protocol', 'delay', 'speed'];
function visibleCols(udp) {
  const hidden = new Set(S.settings.hiddenCols || []);
  return [...(hidden.has('num') ? [] : ['num']), 'name', ...['address', 'port', 'protocol', 'delay'].filter((c) => !hidden.has(c)), ...(udp ? ['udp'] : []), ...(hidden.has('speed') ? [] : ['speed'])];
}
export function columnsMenu(at) {
  const hidden = new Set(S.settings.hiddenCols || []);
  const resized = Object.keys(S.settings.colWidths || {}).length > 0;
  showMenu(at, [...OPTIONAL_COLS.map((c) => ({
    label: t(c === 'address' ? 'col_address' : c === 'num' ? 'col_num_menu' : `col_${c}`), icon: hidden.has(c) ? null : 'check', checked: !hidden.has(c),
    onClick: () => { if (hidden.has(c)) hidden.delete(c); else hidden.add(c); run(() => api.setSettings({ hiddenCols: [...hidden] })); },
  })), ...(resized ? ['sep', { label: t('cols_reset'), icon: 'refresh', onClick: () => run(() => api.setSettings({ colWidths: {} })) }] : [])]);
}

/** The shares while an edge is being dragged (saved when it is let go). */
let dragWidths = null;
const colWidths = () => dragWidths || S.settings.colWidths;

/** Widths (px) of the columns as they are drawn now, without the row number. */
const tracksOf = (row, from) => getComputedStyle(row).gridTemplateColumns.split(' ').map(parseFloat).slice(from);

/** The edge behind a column name: drag to resize, double-click to fit the column to its content. */
function colEdge(cols, i, numWidth) {
  const from = cols[0] === 'num' ? 1 : 0;
  const names = cols.slice(from);
  const at = i - from;
  const draw = (table, shares) => table.style.setProperty('--cols', columnTemplate(cols, shares, numWidth));
  return h('span', {
    class: 'col-edge', 'aria-hidden': 'true', title: t('cols_edge'),
    onMousedown: (e) => e.preventDefault(), // no text selection: dragging selected text would take the mouse away
    onDblclick: (e) => {
      const table = e.currentTarget.closest('.table');
      const saved = S.settings.colWidths;
      const now = tracksOf(table.querySelector('.thead'), from);
      // every row is its own grid: let each say how much its text needs, and take the widest
      const tracks = columnTemplate(cols, saved, numWidth).match(/(?:calc|minmax)\([^)]*\)/g);
      tracks[i] = 'max-content';
      table.style.setProperty('--cols', tracks.join(' '));
      const need = Math.ceil(Math.max(...[...table.querySelectorAll('.trow')].map((r) => tracksOf(r, from)[at])));
      draw(table, saved);
      run(() => api.setSettings({ colWidths: sharesOf(names, moveEdge(names, now, at, need - now[at]), saved) }));
    },
    onPointerdown: (e) => {
      if (e.button !== 0) return;
      const edge = e.currentTarget;
      const head = edge.closest('.thead');
      const start = tracksOf(head, from);
      const saved = S.settings.colWidths;
      const sign = getComputedStyle(head).direction === 'rtl' ? -1 : 1;
      const x0 = e.clientX;
      const move = (m) => {
        const dx = (m.clientX - x0) * sign;
        if (!dragWidths && Math.abs(dx) < 3) return; // a click
        if (head.children.length !== cols.length) return; // a column came or went meanwhile
        dragWidths = sharesOf(names, moveEdge(names, start, at, dx), saved);
        draw(head.parentElement, dragWidths); // only this property changes: no row is drawn again, however long the list is
      };
      const end = async () => {
        edge.removeEventListener('pointermove', move);
        edge.removeEventListener('lostpointercapture', end);
        document.body.classList.remove('col-resizing');
        if (!dragWidths) return;
        await run(() => api.setSettings({ colWidths: dragWidths }));
        dragWidths = null;
        render();
      };
      edge.addEventListener('pointermove', move);
      edge.addEventListener('lostpointercapture', end); // let go, or taken away (another window)
      edge.setPointerCapture(e.pointerId);
      document.body.classList.add('col-resizing');
    },
  });
}

/** Drag a row onto another to move it there (only in the list's own order, without search). */
let dragId = '';
const canDrag = () => !ui.sort.key && !ui.query.trim();

function row(s, list, udp, pos) {
  const cols = visibleCols(udp);
  const isActive = s.id === S.activeId;
  const sub = s.subId ? S.subs.find((x) => x.id === s.subId) : null;
  const cls = `trow srow ${isActive ? 'active' : ''} ${ui.selected.has(s.id) ? 'sel' : ''}`;
  return h('div', {
    class: cls, role: 'row', tabindex: '0', 'aria-selected': String(ui.selected.has(s.id)), dataset: { id: s.id }, 'data-key': `s-${s.id}`,
    onClick: (e) => clickRow(e, s, list),
    onDblclick: () => useServer(s.id),
    onContextmenu: (e) => {
      e.preventDefault();
      if (!ui.selected.has(s.id)) { ui.selected = new Set([s.id]); render(); }
      rowMenu({ x: e.clientX, y: e.clientY }, s);
    },
    draggable: canDrag() ? 'true' : undefined,
    onDragstart: (e) => { dragId = s.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', s.id); e.currentTarget.classList.add('dragging'); },
    onDragend: (e) => { e.currentTarget.classList.remove('dragging'); document.querySelectorAll('.drop-before').forEach((x) => x.classList.remove('drop-before')); },
    onDragover: (e) => { if (dragId && dragId !== s.id) { e.preventDefault(); e.currentTarget.classList.add('drop-before'); } },
    onDragleave: (e) => e.currentTarget.classList.remove('drop-before'),
    onDrop: (e) => { e.preventDefault(); e.currentTarget.classList.remove('drop-before'); if (dragId && dragId !== s.id) run(() => api.moveServer(dragId, `before:${s.id}`)); dragId = ''; },
  },
  ...cellsOf(s, sub, isActive, cols, pos));
}

// --------------------------------------------------------------------------- virtual list
// A long list (a big subscription can hold thousands) draws only the rows on screen plus a margin;
// two spacers stand for the rest, so search, live numbers and test results stay instant.
const VIRTUAL_MIN = 150;
const OVERSCAN = 15;
const vw = { start: 0, end: 60, rowH: 43, gap: 2 }; // rowH = distance from one row to the next

function rowsWindow(list, udp) {
  if (list.length <= VIRTUAL_MIN) return list.map((s, i) => row(s, list, udp, i + 1));
  const start = Math.max(0, Math.min(vw.start, list.length - 1));
  const end = Math.min(list.length, Math.max(vw.end, start + 1));
  requestAnimationFrame(() => { if (updateWindow()) vrender(); }); // the list or the window size may have changed
  return [
    h('div', { class: 'vspace', 'data-key': 'v-top', 'aria-hidden': 'true', style: { height: `${Math.max(0, start * vw.rowH - vw.gap)}px` } }),
    ...list.slice(start, end).map((s, i) => row(s, list, udp, start + i + 1)),
    h('div', { class: 'vspace', 'data-key': 'v-bot', 'aria-hidden': 'true', style: { height: `${Math.max(0, (list.length - end) * vw.rowH - vw.gap)}px` } }),
  ];
}

function scrollerOf(el) {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

/** Work out which rows are on screen; true when the drawn window has to move. */
function updateWindow() {
  const top = document.querySelector('.servers .table [data-key="v-top"]');
  if (!top) return false;
  const first = top.nextElementSibling;
  const second = first && first.nextElementSibling;
  if (first && second && first.classList.contains('srow') && second.classList.contains('srow')) {
    const pitch = second.getBoundingClientRect().top - first.getBoundingClientRect().top;
    vw.gap = parseFloat(getComputedStyle(top.parentElement).rowGap) || 0;
    if (pitch > 10 && Math.abs(pitch - vw.rowH) > 0.5) { vw.rowH = pitch; vw.start = -1; } // density or zoom changed: redraw
  }
  const sc = scrollerOf(top);
  const view = sc ? sc.getBoundingClientRect() : { top: 0, bottom: innerHeight };
  const listTop = top.getBoundingClientRect().top; // where row 0 would be (the spacer stands for the rows above)
  const from = Math.max(0, Math.floor((view.top - listTop) / vw.rowH));
  const to = Math.max(from + 1, Math.ceil((view.bottom - listTop) / vw.rowH));
  if (vw.start >= 0 && from >= vw.start && to <= vw.end) return false;
  vw.start = Math.max(0, from - OVERSCAN);
  vw.end = to + OVERSCAN;
  return true;
}

/** Redraw after the window moved, keeping keyboard focus on the same server row. */
function vrender() {
  const a = document.activeElement;
  const fid = a && a.classList && a.classList.contains('srow') ? a.dataset.id : '';
  render();
  if (fid && document.activeElement !== a) {
    const el = document.querySelector(`.srow[data-id="${fid}"]`);
    if (el) el.focus({ preventScroll: true });
  }
}

let vPending = false;
const onViewChange = () => {
  if (vPending) return;
  vPending = true;
  requestAnimationFrame(() => { vPending = false; if (updateWindow()) vrender(); });
};
document.addEventListener('scroll', onViewChange, { capture: true, passive: true });
window.addEventListener('resize', onViewChange);

/** Focus a row, scrolling it into the drawn window first when the list is virtual. */
function revealRow(id, list) {
  let el = document.querySelector(`.srow[data-id="${id}"]`);
  const top = document.querySelector('.servers .table [data-key="v-top"]');
  if (!el && top) {
    const i = list.findIndex((s) => s.id === id);
    const sc = scrollerOf(top);
    if (i >= 0 && sc) {
      const y = top.getBoundingClientRect().top + i * vw.rowH;
      const v = sc.getBoundingClientRect();
      if (y < v.top) sc.scrollTop -= v.top - y; else if (y + vw.rowH > v.bottom) sc.scrollTop += y + vw.rowH - v.bottom;
      updateWindow(); vrender();
      el = document.querySelector(`.srow[data-id="${id}"]`);
    }
  }
  if (el) { el.focus(); el.scrollIntoView({ block: 'nearest' }); }
}

function cellsOf(s, sub, isActive, cols, pos) {
  const cell = {
  // Its place in the list as it is shown (after sorting / searching).
  num: () => h('span', { class: 'cell-num', role: 'cell' }, pos ? num(pos) : ''),
  name: () => h('span', { class: 'cell-name', role: 'cell' },
    // dir=auto: in the Persian window a Latin name is cut at its own end
    h('span', { class: 'n1', dir: 'auto', title: serverName(s) }, serverName(s)),
    ui.group === 'all' ? h('span', { class: 'n2', dir: 'auto' }, sub ? sub.name : t('group_manual')) : null,
    isActive ? h('span', { class: `pill ${coreUp() ? 'accent' : 'soft'}` }, t('inUse')) : null),
  address: () => h('span', { class: 'cell-addr', role: 'cell', title: ui.hideAddr ? '' : s.address }, ui.hideAddr ? maskAddress(s.address) : s.address),
  port: () => h('span', { class: 'cell-port', role: 'cell' }, s.port ? String(s.port) : '—'),
  protocol: () => h('span', { class: 'cell-proto', role: 'cell' }, h('span', { class: 'proto' }, protoLabel(s)), h('span', { class: 'tr', dir: 'auto', title: transportText(s) }, transportText(s)),
    s.plain ? h('span', { class: 'plain-badge', title: `${t('unencrypted')} — ${t('unencrypted_warn')}`, 'aria-label': t('unencrypted'), role: 'img' }, icon('alert', 14)) : null),
  delay: () => h('span', { role: 'cell', class: 'delay-slot' }, delayCell(s)),
  udp: () => h('span', { role: 'cell', class: 'udp-slot' }, udpCell(s)),
  speed: () => h('span', { role: 'cell', class: 'speed-slot' }, speedCell(s)),
  };
  return cols.map((c) => cell[c]());
}

/** Overall progress of a running test: "Real delay · 12 / 26" with a bar and a stop button. */
function testProgress() {
  const T = ui.testing;
  if (!T.kind) return null;
  const pct = T.total ? Math.round((T.done / T.total) * 100) : 0;
  return h('div', { class: 'test-progress', id: 'test-progress', role: 'status' },
    h('span', { class: 'spinner' }),
    h('span', { class: 'tp-label' }, t(T.kind === 'all' ? 'test_all' : T.kind === 'speed' ? 'test_speed' : T.kind === 'tcping' ? 'test_tcping' : T.kind === 'udp' ? 'test_udp' : 'test_real')),
    h('span', { class: 'tp-count', id: 'tp-count' }, t('tp_count', { done: num(T.done), total: num(T.total) })),
    h('span', { class: 'tp-bar' }, h('span', { id: 'tp-fill', style: { width: `${pct}%` } })),
    button(t('test_cancel'), { size: 'sm', variant: 'ghost', icon: 'pause', onClick: () => api.cancelTest() }));
}

function updateProgress() {
  const T = ui.testing;
  const c = document.getElementById('tp-count');
  if (c) c.textContent = t('tp_count', { done: num(T.done), total: num(T.total) });
  const f = document.getElementById('tp-fill');
  if (f) f.style.width = `${T.total ? Math.round((T.done / T.total) * 100) : 0}%`;
}

// Tick the live millisecond counters of servers that are being tested right now.
setInterval(() => {
  if (!ui.testing.kind || !ui.testing.started.size) return;
  const now = performance.now();
  document.querySelectorAll('.live-ms').forEach((el) => {
    const t0 = ui.testing.started.get(el.dataset.liveId);
    if (t0 !== undefined) el.textContent = `${num(Math.round(now - t0))} ${t('ms')}`;
  });
}, 50);

/** Called for every streamed test event: update just that row's cells and the progress bar. */
export function onTestResult(id) {
  updateProgress();
  const el = document.querySelector(`.srow[data-id="${id}"]`);
  const s = S.servers.find((x) => x.id === id);
  if (!el || !s) return;
  // While a server is still running only the number changes: rebuilding the cell would restart
  // the spinner animation on every progress tick.
  const T = ui.testing;
  const now = T.started.has(id) ? liveField(id) : '';
  const d = el.querySelector('.delay-slot');
  if (d && !(now === 'delay' && d.querySelector('.live-ms'))) mount(d, delayCell(s));
  const u = el.querySelector('.udp-slot');
  if (u && !(now === 'udp' && u.querySelector('.live-ms'))) mount(u, udpCell(s));
  const sp = el.querySelector('.speed-slot');
  const liveVal = sp && sp.querySelector('.live-val');
  if (now === 'speed' && liveVal) {
    const v = T.live.get(id);
    liveVal.textContent = v === undefined ? '…' : `${num(v)} ${t('mbps')}`;
  } else if (sp) {
    mount(sp, speedCell(s));
  }
}

function clickRow(e, s, list) {
  if (e.shiftKey && ui.lastClicked) {
    const a = list.findIndex((x) => x.id === ui.lastClicked);
    const b = list.findIndex((x) => x.id === s.id);
    if (a >= 0 && b >= 0) {
      const [from, to] = a < b ? [a, b] : [b, a];
      if (!e.ctrlKey && !(IS_MAC && e.metaKey)) ui.selected = new Set();
      for (let i = from; i <= to; i++) ui.selected.add(list[i].id);
    }
  } else if (e.ctrlKey || e.metaKey) {
    if (ui.selected.has(s.id)) ui.selected.delete(s.id); else ui.selected.add(s.id);
    ui.lastClicked = s.id;
  } else {
    ui.selected = new Set([s.id]);
    ui.lastClicked = s.id;
  }
  render();
  const el = document.querySelector(`.srow[data-id="${s.id}"]`);
  if (el) el.focus();
}

async function useServer(id) {
  const server = S.servers.find((s) => s.id === id);
  if (needsLogin(server) && !await askLogin(server)) return;
  ui.busy = true;
  render();
  const result = await run(() => api.selectServer(id));
  ui.busy = false;
  render();
  if (result === 'OVPN_AUTH_FAILED' && await askLogin(server)) await useServer(id);
}

function selectedIds() { return [...ui.selected]; }

async function deleteSelected() {
  const ids = selectedIds();
  if (!ids.length) return;
  const ok = await confirmDialog({ title: t('confirmDeleteTitle'), message: t('confirmDelete', { n: num(ids.length) }), confirmLabel: t('delete'), danger: true });
  if (!ok) return;
  if (!(await run(() => api.removeServers(ids)))) return;
  ui.selected.clear();
  removedToast(ids.length);
}

function removedToast(n) {
  const undo = { label: t('undo'), onClick: async () => { const back = await run(() => api.undoRemove()); if (back) toast(t('t_restored', { n: num(back) }), 'success'); } };
  toast(t('t_removed', { n: num(n || 0) }), 'success', n ? 10000 : undefined, n ? undo : null);
}

async function shareServer(id) {
  const r = await run(() => api.getQr(id));
  if (!r) return;
  modal({
    title: t('share_title'),
    body: h('div', { class: 'qr-box' },
      h('img', { src: r.dataUrl, alt: 'QR' }),
      h('div', { class: 'note warn' }, icon('alert', 16), h('span', null, t('share_warn'))),
      h('div', { class: 'ed-preview', style: { width: '100%' } }, h('div', { class: 'link' }, r.link))),
    actions: [{ label: t('copy'), variant: 'primary', onClick: async () => { await api.copy(r.link); toast(t('copied'), 'success'); } }],
  });
}

function rowMenu(at, s) {
  const many = ui.selected.size > 1;
  const ids = selectedIds();
  const custom = s.protocol === 'custom';
  const noLink = ['custom', 'openvpn', 'l2tp', 'ikev2'].includes(s.protocol); // no share-link format
  showMenu(at, [
    !many && { label: t('m_connect'), icon: 'power', onClick: () => useServer(s.id) },
    !many && { label: t('m_edit'), icon: 'edit', onClick: () => openEditor(s.id) },
    !many && s.ovpn && s.ovpn.login && { label: t('ovpn_login'), icon: 'shield', onClick: () => askLogin(s) },
    !many && !noLink && { label: t('m_share'), icon: 'qr', onClick: () => shareServer(s.id) },
    !noLink && { label: t('m_copyLink'), icon: 'copy', onClick: async () => { const n = await run(() => api.copyLinks(ids)); toast(t('t_linksCopied', { n: num(n || 0) }), 'success'); } },
    !many && { label: t('m_duplicate'), icon: 'copy', onClick: () => run(() => api.duplicateServer(s.id)) },
    'sep',
    { label: t('test_all'), icon: 'checklist', onClick: () => startTest(ids, 'all') },
    { label: t('m_testReal'), icon: 'bolt', onClick: () => startTest(ids, 'real') },
    { label: t('m_testSpeed'), icon: 'gauge', onClick: () => startTest(ids, 'speed') },
    { label: t('m_testUdp'), icon: 'globe', onClick: () => startTest(ids, 'udp') },
    ...(!many ? ['sep',
      { label: t('m_moveTop'), icon: 'up', onClick: () => run(() => api.moveServer(s.id, 'top')) },
      { label: t('m_moveUp'), icon: 'up', onClick: () => run(() => api.moveServer(s.id, 'up')) },
      { label: t('m_moveDown'), icon: 'down', onClick: () => run(() => api.moveServer(s.id, 'down')) },
      { label: t('m_moveBottom'), icon: 'down', onClick: () => run(() => api.moveServer(s.id, 'bottom')) }] : []),
    'sep',
    { label: t('m_delete'), icon: 'trash', danger: true, onClick: deleteSelected },
  ].filter(Boolean));
}

function startTest(ids, kind) {
  if (!ids.length) return;

  ui.testing = newTesting(kind, ids);
  render();
  api.runTest(ids, kind);
}

async function useFastest() {
  const pickBest = () => {
    const list = serversInGroup().filter((s) => s.delay > 0);
    if (!list.length) { toast(t('t_noFastest'), 'warning'); return; }
    const best = list.reduce((a, b) => (b.delay < a.delay ? b : a));
    ui.busy = true; render();
    run(async () => {
      await api.selectServer(best.id);
    }).finally(() => { ui.busy = false; render(); });
  };
  const group = serversInGroup();
  if (!group.some((s) => s.delay > 0)) {
    ui.afterTest = pickBest;
    startTest(group.filter((s) => s.protocol !== 'custom' && s.protocol !== 'group').map((s) => s.id), 'real');
  } else pickBest();
}

/** How fetching a subscription went (`r`: one answer of updateSubs, or nothing). */
export function subToast(name, r, done = 't_subUpdated') {
  if (!r) return;
  if (!r.ok) toast(t('t_subFailed', { name, e: plain(r.error) }), 'error', 7000);
  else if (r.notice) toast(t('t_subNotice', { name, e: r.notice }), 'warning', 7000); // expired or out of data
  else toast(t(done, { name, n: num(r.count) }), 'success');
}

export async function importResult(promise) {
  const r = await run(() => promise);
  if (!r) return;
  if (r.needPermission) { toast(t('t_screenPermission'), 'warning'); return; }
  if (r.notFound) { toast(t('t_noQr'), 'warning'); return; }
  if (r.subs) {
    for (const s of r.subs) {
      subToast(s.name, s, 't_subAdded');
    }
    const last = r.subs[r.subs.length - 1];
    if (last) { ui.group = last.id; localSet('group', last.id); render(); }
    return;
  }
  if (!r.added) toast(r.dup ? t('t_importedDup', { added: num(0), dup: num(r.dup) }) : t('t_nothingImported'), r.dup ? 'info' : 'warning');
  else toast(r.dup ? t('t_importedDup', { added: num(r.added), dup: num(r.dup) }) : t('t_imported', { added: num(r.added) }), 'success');
  if (r.amnezia) toast(t('AMNEZIA_UNSUPPORTED'), 'warning', 7000);
  else if (r.errors) toast(t('t_importErrors', { n: num(r.errors) }), 'warning');
  if (r.login) await askLogin(r.login);
}

function addMenu(anchor) {
  showMenu(anchor, [
    { label: t('add_clipboard'), icon: 'clipboard', onClick: () => importResult(api.importClipboard()) },
    { label: t('add_scan'), icon: 'scan', onClick: () => importResult(api.scanScreen()) },
    { label: t('add_file'), icon: 'file', onClick: () => importResult(api.openConfigFile()) },
    'sep',
    { label: t('add_manual'), icon: 'plus', onClick: () => openEditor(null) },
    { label: t('add_custom'), icon: 'code', onClick: () => openEditor(null, { protocol: 'custom' }) },
    { label: t('add_group'), icon: 'servers', onClick: () => openEditor(null, { protocol: 'group' }) },
  ]);
}

/** VLESS / Trojan without TLS or REALITY at public addresses: removed after a confirmation (with their number). */
function removeInsecureItem() {
  const n = S.servers.filter((s) => s.insecure && s.id !== S.activeId).length;
  return {
    label: n ? `${t('removeInsecure')} (${num(n)})` : t('removeInsecure'), icon: 'shield', danger: true, disabled: !n,
    onClick: async () => {
      if (!(await confirmDialog({ title: t('removeInsecure'), message: t('removeInsecure_confirm', { n: num(n) }), confirmLabel: t('delete'), danger: true }))) return;
      removedToast(await run(() => api.removeInsecure()));
    },
  };
}

function testMenu(anchor) {
  const ids = (ui.selected.size ? selectedIds() : sortedList().map((s) => s.id));
  const testing = ui.testing.kind;
  showMenu(anchor, [
    { label: t('test_all'), icon: 'checklist', onClick: () => startTest(ids, 'all') },
    'sep',
    { label: t('test_real'), icon: 'bolt', onClick: () => startTest(ids, 'real') },
    { label: t('test_tcping'), icon: 'link', onClick: () => startTest(ids, 'tcping') },
    { label: t('test_speed'), icon: 'gauge', onClick: () => startTest(ids, 'speed') },
    { label: t('test_udp'), icon: 'globe', onClick: () => startTest(ids, 'udp') },
    'sep',
    { label: t('test_cancel'), icon: 'pause', disabled: !testing, onClick: () => api.cancelTest() },
    { label: t('test_clear'), icon: 'close', onClick: () => run(() => api.clearResults()) },
    'sep',
    { label: t('removeDuplicates'), icon: 'copy', onClick: async () => removedToast(await run(() => api.removeDuplicates())) },
    { label: t('removeFailed'), icon: 'trash', danger: true, onClick: async () => removedToast(await run(() => api.removeFailed())) },
    removeInsecureItem(),
  ]);
}

async function updateGroup() {
  const ids = ui.group === 'all' || ui.group === 'manual' ? undefined : [ui.group];
  const btn = document.querySelector('[data-keep="update-btn"]');
  if (btn) btn.disabled = true;
  const res = await run(() => api.updateSubs(ids));
  if (btn) btn.disabled = false;
  for (const r of res || []) {
    const sub = S.subs.find((s) => s.id === r.id) || { name: '' };
    subToast(sub.name, r);
  }
}

/** Has the panel ever told the traffic and expiry of this subscription? */
export const subKnown = (sub) => Boolean(sub.lastUpdate);

export function subExpiry(sub) {
  if (!subKnown(sub)) return '—';
  const end = (sub.info || {}).expire;
  if (!end) return t('never');
  const days = Math.ceil((end * 1000 - Date.now()) / 86400000);
  return h('span', { class: days <= 1 ? 'tone-out' : days <= 3 ? 'tone-low' : '' }, days < 0 ? t('expired') : t('daysLeft', { n: num(days) }));
}

/** How much of the traffic is used; the colour changes when it is about to run out. */
export function subUsageBar(sub) {
  const i = sub.info || {};
  if (!subKnown(sub)) return h('span', { class: 'usage-bar' });
  if (!i.total) return h('span', { class: 'usage-bar unlimited', title: t('unlimited') }, h('span'));
  const part = ((i.upload || 0) + (i.download || 0)) / i.total;
  return h('span', { class: `usage-bar ${part >= 0.95 ? 'out' : part >= 0.8 ? 'low' : ''}` }, h('span', { style: { width: `${Math.min(100, part * 100)}%` } }));
}

/** The same line for the servers added by hand: no panel tells about them, so what Best counted itself. */
function manualInfo() {
  const own = S.servers.filter((s) => !s.subId);
  const all = (key) => own.reduce((n, s) => n + (s[key] || 0), 0);
  const [up, down] = [all('usageUp'), all('usageDown')];
  return h('div', { class: 'subinfo', title: t('manual_help') },
    h('b', null, t('group_manual')),
    h('span', { class: 'usage' }, `${t('traffic')}: `, ltr(formatBytes(up + down))),
    h('span', null, t('us_both', { down: formatBytes(down), up: formatBytes(up) })));
}

function subInfo(sub) {
  const i = sub.info || {};
  const used = (i.upload || 0) + (i.download || 0);
  return h('div', null, h('div', { class: 'subinfo' },
    h('b', null, sub.name),
    h('span', { class: 'usage' }, `${t('traffic')}: `,
      !subKnown(sub) ? '—' : i.total
        ? [subUsageBar(sub), ltr(`${formatBytes(used)} / ${formatBytes(i.total)}`)]
        : [subUsageBar(sub), ltr(`${formatBytes(used)} / ∞`)]),
    h('span', null, `${t('expires')}: `, subExpiry(sub)),
    ...(sub.notice ? [] : (sub.infoNodes || []).slice(0, 3).map((n) => h('span', { class: 'dim' }, n))),
    h('span', { class: 'grow' }),
    ...subLinks(sub)),
    subNotices(sub));
}

/** Panel links (support / web page): opened in the browser only on click. */
function subLinks(sub) {
  return [
    sub.supportUrl ? button(t('sub_support'), { size: 'sm', variant: 'ghost', icon: 'chat', title: sub.supportUrl, onClick: () => api.openSubLink(sub.id, 'support') }) : null,
    sub.webPageUrl ? button(t('sub_webPage'), { size: 'sm', variant: 'ghost', icon: 'globe', title: sub.webPageUrl, onClick: () => api.openSubLink(sub.id, 'web') }) : null,
  ];
}

// Addresses whose "plain http" warning was closed: quiet until Best is opened again.
const httpSeen = new Set();
/** Panel announcement, the expired / out-of-data message and the plain http warning. */
export function subNotices(sub) {
  // Plain http to a public host (a local / LAN panel never leaves this network).
  const plain = /^http:\/\//i.test(sub.url || '') && !/^http:\/\/(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\])/i.test(sub.url) && !httpSeen.has(sub.url);
  if (!sub.notice && !sub.announce && !plain) return null;
  return h('div', { class: 'sub-notices' },
    plain ? h('div', { class: 'note warn' }, icon('alert', 16), h('span', null, t('sub_httpWarn')),
      h('button', { type: 'button', class: 'icon-btn xs note-close', title: t('close'), 'aria-label': t('close'), onClick: () => { httpSeen.add(sub.url); render(); } }, icon('close', 14))) : null,
    sub.notice ? h('div', { class: 'note warn' }, icon('alert', 16), h('span', null, `${t('sub_blocked')} `, h('bdi', null, sub.notice))) : null,
    sub.announce ? h('div', { class: 'note' }, icon('info', 16), h('span', null, h('bdi', null, sub.announce))) : null);
}

function tableKeys(e, list) {
  const ids = list.map((s) => s.id);
  const cur = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.id : '';
  const idx = ids.indexOf(cur);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const next = ids[Math.max(0, Math.min(ids.length - 1, idx + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (!next) return;
    if (e.shiftKey) ui.selected.add(next); else ui.selected = new Set([next]);
    ui.lastClicked = next;
    render();
    revealRow(next, list);
  } else if (e.key === 'Enter' && cur) {
    useServer(cur);
  } else if (e.key === 'Delete' || (IS_MAC && e.key === 'Backspace' && e.metaKey)) { // macOS: ⌘⌫, as in Finder
    deleteSelected();
  } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyA') {
    e.preventDefault(); ui.selected = new Set(ids); render();
  } else if (e.key === 'F2' && cur) {
    openEditor(cur);
  }
}

function sortHeader(key, label) {
  const active = ui.sort.key === key;
  return h('button', {
    type: 'button', class: `sort ${active ? 'active' : ''} ${active && ui.sort.dir < 0 ? 'desc' : ''}`,
    'aria-pressed': String(active),
    onClick: () => {
      if (!active) ui.sort = { key, dir: 1 };
      else if (ui.sort.dir === 1) ui.sort = { key, dir: -1 };
      else ui.sort = { key: '', dir: 1 };
      render();
    },
  }, label, icon('chevron', 12, 2.4));
}

function serversCard() {
  const list = sortedList();
  const groups = groupsList();
  const currentSub = S.subs.find((s) => s.id === ui.group);
  const testing = Boolean(ui.testing.kind);
  const groupEmpty = serversInGroup().length === 0;

  const head = h('div', { class: 'servers-head' },
    h('div', { class: 'tabs', role: 'group', 'aria-label': t('nav_subs') },
      groups.map((g) => h('button', {
        type: 'button', class: 'tab', 'data-group': g.id, 'aria-pressed': String(ui.group === g.id), title: g.name,
        // subscription tabs are reordered by dragging (the same order as the cards on Subscriptions);
        // "All" and "Manual" stay first
        ...(g.sub ? sortable({ group: 'sub-tabs', id: g.id, axis: 'x', onMove: (from, to, after) => run(() => api.moveSub(from, to, after)) }) : {}),
        onClick: () => openGroup(g.id),
      }, h('span', { class: 'tab-name' }, g.name), g.count ? h('span', { class: 'count' }, num(g.count)) : null)),
      h('button', { type: 'button', class: 'tab tab-more', style: { display: 'none' }, 'aria-label': t('groups_more'), title: t('groups_more'), onClick: (e) => groupsMenu(e.currentTarget) }, icon('more', 16)),
      h('button', { type: 'button', class: 'tab tab-add', 'aria-label': t('addSub'), title: t('addSub'), onClick: () => openSubEditor(null) }, icon('plus', 16))),
    h('div', { class: 'toolbar' },
      h('label', { class: 'search' }, icon('search', 16), h('span', { class: 'sr-only' }, t('search')),
        h('input', {
          type: 'search', value: ui.query, placeholder: t('search'), 'data-keep': 'search',
          onInput: (e) => { ui.query = e.target.value; render(); },
        })),
      button(t('add'), { icon: 'plus', onClick: (e) => addMenu(e.currentTarget) }),
      h('div', { class: 'split' },
        h('button', { type: 'button', class: 'btn split-main', disabled: testing || groupEmpty, title: IS_MAC ? '⌘R' : 'Ctrl+R', onClick: () => serverActions.test('real') }, icon('bolt', 16), h('span', null, t('test_real'))),
        h('button', { type: 'button', class: 'btn split-mid', 'aria-label': t('test_all'), title: `${t('test_all')}: ${t('test_all_d')}`, disabled: testing || groupEmpty, onClick: () => serverActions.test('all') }, icon('checklist', 16)),
        h('button', { type: 'button', class: 'btn split-more', 'aria-label': t('test_more'), title: t('test_more'), onClick: (e) => testMenu(e.currentTarget) }, icon('chevron', 16, 2.2))),
      h('button', { type: 'button', class: 'btn update-btn', 'data-keep': 'update-btn', 'aria-label': t('update'), title: t('update'), disabled: !S.subs.length, onClick: updateGroup }, icon('refresh', 16), h('span', null, t('update'))),
      button(t('useFastest'), { variant: 'primary', icon: 'bolt', onClick: useFastest, disabled: testing || groupEmpty })));

  const bulk = ui.selected.size > 1 ? h('div', { class: 'bulkbar' },
    h('span', { class: 'grow' }, t('selected', { n: num(ui.selected.size) })),
    button(t('test_real'), { size: 'sm', icon: 'bolt', onClick: () => startTest(selectedIds(), 'real') }),
    button(t('m_copyLink'), { size: 'sm', icon: 'copy', onClick: async () => { const n = await run(() => api.copyLinks(selectedIds())); toast(t('t_linksCopied', { n: num(n || 0) }), 'success'); } }),
    button(t('m_delete'), { size: 'sm', icon: 'trash', variant: 'danger', onClick: deleteSelected }),
    button(t('clearSelection'), { size: 'sm', variant: 'ghost', onClick: () => { ui.selected.clear(); render(); } })) : null;

  let content;
  if (groupEmpty) {
    content = currentSub
      ? h('div', { class: 'empty' }, h('h3', null, currentSub.error ? plain(currentSub.error) : t('emptySub')), button(t('updateThisSub', { name: currentSub.name }), { icon: 'refresh', onClick: updateGroup }))
      : h('div', { class: 'empty' }, h('h3', null, t('emptyGroup')), h('p', null, t('emptyGroupHelp')),
        h('div', { class: 'row' },
          button(t('add_clipboard'), { variant: 'primary', icon: 'clipboard', onClick: () => importResult(api.importClipboard()) }),
          button(t('addSub'), { icon: 'subs', onClick: () => openSubEditor(null) })));
  } else if (!list.length) {
    content = h('div', { class: 'empty' }, h('p', null, t('noMatch', { q: ui.query })));
  } else {
    const udp = showUdp();
    const cols = visibleCols(udp);
    const numWidth = `calc(${Math.max(2, String(list.length).length)}ch + 4px)`; // as wide as the longest number (every row is its own grid, so not 'auto')
    const head = {
      num: () => h('span', { role: 'columnheader', class: 'th-num', title: t('col_num_menu') }, '#'),
      name: () => h('span', { role: 'columnheader' }, sortHeader('name', t('col_name'))),
      address: () => h('span', { role: 'columnheader', class: 'th-addr' }, t('col_address'),
          h('button', {
            type: 'button', class: 'th-eye', 'aria-pressed': String(ui.hideAddr),
            title: ui.hideAddr ? t('showAddresses') : t('hideAddresses'), 'aria-label': ui.hideAddr ? t('showAddresses') : t('hideAddresses'),
            onClick: () => { ui.hideAddr = !ui.hideAddr; localSet('hideAddr', ui.hideAddr ? '1' : '0'); render(); },
          }, icon(ui.hideAddr ? 'eyeOff' : 'eye', 15))),
      port: () => h('span', { role: 'columnheader' }, t('col_port')),
      protocol: () => h('span', { role: 'columnheader' }, t('col_protocol')),
      delay: () => h('span', { role: 'columnheader' }, sortHeader('delay', t('col_delay'))),
      udp: () => h('span', { role: 'columnheader', title: t('udp_help') }, sortHeader('udp', t('col_udp'))),
      speed: () => h('span', { role: 'columnheader' }, sortHeader('speed', t('col_speed'))),
    };
    content = h('div', { class: `table ${udp ? 'has-udp' : ''}`, role: 'table', 'aria-label': t('nav_servers'), style: { '--cols': columnTemplate(cols, colWidths(), numWidth) } },
      h('div', { class: 'trow thead', role: 'row', title: t('cols_hint'), onContextmenu: (e) => { e.preventDefault(); columnsMenu({ x: e.clientX, y: e.clientY }); } }, ...cols.map((c, i) => {
        const cell = head[c]();
        if (c !== 'num' && i < cols.length - 1) cell.append(colEdge(cols, i, numWidth));
        return cell;
      })),
      rowsWindow(list, udp));
  }

  return h('section', { class: 'card servers main-list', 'aria-label': t('nav_servers') },
    head,
    currentSub ? subInfo(currentSub) : ui.group === 'manual' && !groupEmpty ? manualInfo() : null,
    // Between the toolbar and the rows, over the column names: in the flow they pushed every row
    // away from under the mouse as they came and went. A running test shows first.
    testing || bulk ? h('div', { class: 'list-bar' }, testProgress() || bulk) : null,
    h('div', { class: 'table-wrap', 'data-scroll': 'servers', onKeydown: (e) => tableKeys(e, list) }, content));
}

/** Actions reachable from app-wide keyboard shortcuts. */
export const serverActions = {
  test(kind) {
    const ids = ui.selected.size ? selectedIds() : sortedList().filter((s) => s.protocol !== 'custom').map((s) => s.id);
    startTest(ids, kind);
  },
  useFastest,
  updateSubs: updateGroup,
  importClipboard: () => importResult(api.importClipboard()),
  copySelected() {
    if (!ui.selected.size) return false;
    run(() => api.copyLinks(selectedIds())).then((n) => toast(t('t_linksCopied', { n: num(n || 0) }), 'success'));
    return true;
  },
  scanScreen: () => importResult(api.scanScreen()),
  focusSearch() { const el = document.querySelector('[data-keep="search"]'); if (el) { el.focus(); el.select(); } },
  toggleLogs() { ui.logsOpen = !ui.logsOpen; render(); },
};

// --------------------------------------------------------------------------- log strip
/** The upper edge of the open logs: dragging it (or the arrow keys) changes their height, a double-click brings the usual one back. */
function logsEdge() {
  const setHeight = (body, px) => {
    const atBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 30;
    body.style.height = px ? `${px}px` : '';
    // the page has the last word (the server list keeps its rows): remember what it really gave
    ui.logsHeight = px ? body.offsetHeight : 0;
    if (px) body.style.height = `${ui.logsHeight}px`;
    if (atBottom) body.scrollTop = body.scrollHeight;
  };
  const save = () => localSet('logsHeight', String(ui.logsHeight || ''));
  const bodyOf = (e) => e.currentTarget.parentElement.querySelector('.logstrip-body');
  return h('div', {
    class: 'logstrip-edge', role: 'separator', 'aria-orientation': 'horizontal', 'aria-label': t('logs_edge'), title: t('logs_edge'), tabindex: '0',
    onDblclick: (e) => { setHeight(bodyOf(e), 0); save(); },
    onKeydown: (e) => {
      const step = { ArrowUp: 24, ArrowDown: -24 }[e.key];
      if (!step) return;
      e.preventDefault(); e.stopPropagation();
      setHeight(bodyOf(e), Math.max(1, bodyOf(e).offsetHeight + step)); save();
    },
    onMousedown: (e) => e.preventDefault(), // no text selection
    onPointerdown: (e) => {
      if (e.button !== 0) return;
      const edge = e.currentTarget;
      const body = bodyOf(e);
      const start = body.offsetHeight;
      const y0 = e.clientY;
      const move = (m) => {
        if (!m.buttons) end(); // let go outside the window
        else if (body.isConnected && m.clientY !== y0) setHeight(body, Math.max(1, start + y0 - m.clientY));
      };
      const end = () => { edge.removeEventListener('pointermove', move); edge.removeEventListener('lostpointercapture', end); save(); };
      edge.addEventListener('pointermove', move);
      edge.addEventListener('lostpointercapture', end);
      edge.setPointerCapture(e.pointerId);
    },
  });
}
function logStrip() {
  const last = ui.logs[ui.logs.length - 1];
  return h('section', { class: 'logstrip', 'aria-label': t('logs') },
    h('div', { class: 'logstrip-head' },
      icon('logs', 16),
      h('span', { class: `logstrip-last ${last ? '' : 'is-empty'}`, id: 'log-last' }, last ? `${last.time}  ${last.text}` : t('noLogs')),
      button(ui.logsOpen ? t('hideLogs') : t('showLogs'), { size: 'sm', onClick: () => { ui.logsOpen = !ui.logsOpen; render(); } }),
      button('', { size: 'sm', icon: 'logs', variant: 'ghost', title: t('nav_logs'), onClick: () => go('logs') })),
    ui.logsOpen ? h('div', { class: 'logstrip-body', id: 'log-strip-body', 'data-scroll': 'logstrip', style: ui.logsHeight ? { height: `${ui.logsHeight}px` } : null }, ui.logs.slice(-200).map(logLine)) : null,
    ui.logsOpen ? logsEdge() : null);
}

export function renderServers() {
  const page = h('div', { class: 'page', 'data-scroll': 'page-servers' }, connectionCard(), serversCard(), logStrip());
  queueMicrotask(() => {
    const b = document.getElementById('log-strip-body');
    if (b && !b.dataset.scrolled) { b.scrollTop = b.scrollHeight; }
  });
  return page;
}
