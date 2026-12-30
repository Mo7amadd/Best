// Usage: the second view of the Connections page. How much went through the servers in the last
// hours, days and months, and through which. Read from the main process when it is opened and, while connected,
// every few seconds; nothing runs when another page is open.

import { h, svg, icon, button, segmented, toast, confirmDialog } from '../dom.js';
import { t, locale } from '../i18n.js';
import { S, ui, api, run, render, formatBytes } from '../app.js';
import { lastHours, lastDays, lastMonths, sum, topServers, scaleTop, smoothPath, average } from '../usage-days.js';

const REFRESH_MS = 10000;
// pick: the chosen hour, day or month; point: the one under the mouse or focus; server: the one the
// chart is about ('' = all of them); tip: where the mouse is over the servers.
const view = { by: 'day', pick: '', point: '', server: '', tip: 0 };
let log = null; // { days, hours, names }
let timer = 0;
let counting = false; // connected at the last look: one more look after a disconnect

async function load() {
  const next = await run(() => api.getUsage());
  if (!next || !timer) return;
  log = next;
  render();
}

function open() {
  if (timer) return;
  timer = setInterval(() => {
    if (document.hidden || !(ui.stats || counting)) return;
    counting = Boolean(ui.stats);
    load();
  }, REFRESH_MS);
  load();
}

export function leaveUsage() {
  clearInterval(timer);
  timer = 0;
  log = null;
  view.pick = view.point = view.server = '';
}

const date = (d, options) => new Intl.DateTimeFormat(locale(), options).format(d);
// What the chart can show: its button and its name, every how many points a time is written below,
// that time in full and in short.
const CHARTS = {
  hour: { label: 'us_byHour', range: 'us_24', every: 3, long: { weekday: 'long', hour: '2-digit', minute: '2-digit' }, short: { hour: '2-digit', minute: '2-digit' }, read: (now) => lastHours(log.hours, now) },
  day: { label: 'us_byDay', range: 'us_30', every: 5, long: { weekday: 'long', day: 'numeric', month: 'long' }, short: { day: 'numeric', month: 'short' }, read: (now) => lastDays(log.days, now) },
  month: { label: 'us_byMonth', range: 'us_12m', every: 1, long: { month: 'long', year: 'numeric' }, short: { month: 'short' }, read: (now) => lastMonths(log.days, now, S.settings.language) },
};
const longName = (b) => date(b.date, CHARTS[view.by].long);
const shortName = (b) => date(b.date, CHARTS[view.by].short);
const size = (b) => formatBytes(b.up + b.down);
const both = (b) => ({ down: formatBytes(b.down), up: formatBytes(b.up) });

function serverLabel(id) {
  if (!id) return t('us_other');
  const s = S.servers.find((x) => x.id === id);
  if (!s) return log.names[id] || t('us_gone');
  return s.remark || (ui.hideAddr ? t('hiddenAddress') : s.address) || '—';
}

const card = (label, total) => h('section', { class: 'card us-total' },
  h('span', { class: 'dim' }, label), h('b', null, size(total)), h('span', { class: 'dim' }, t('us_both', both(total))));

/** Download (filled) and upload as two smooth lines; stretched to the size of the chart by CSS. */
function waves(buckets, top) {
  const width = buckets.length;
  const y = (bytes) => 100 - (bytes / top) * 100;
  const rtl = document.documentElement.dir === 'rtl'; // time runs in the reading direction
  const line = (way) => smoothPath(buckets.map((b, i) => ({ x: rtl ? width - i - 0.5 : i + 0.5, y: y(b[way]) })));
  const down = line('down');
  const level = (at, cls) => svg('line', { class: cls, x1: 0, x2: width, y1: at, y2: at });
  const avg = average(buckets, 'down');
  return svg('svg', { class: 'us-waves', viewBox: `0 0 ${width} 100`, preserveAspectRatio: 'none', 'aria-hidden': 'true' },
    svg('linearGradient', { id: 'us-fade', x1: 0, x2: 0, y1: 0, y2: 1 }, svg('stop', { offset: 0 }), svg('stop', { offset: 1 })),
    level(0, 'grid'), level(50, 'grid'),
    svg('path', { class: 'fill', fill: 'url(#us-fade)', d: `${down}V100H${rtl ? width - 0.5 : 0.5}Z` }),
    avg ? level(y(avg), 'avg') : null,
    svg('path', { class: 'up', d: line('up') }), svg('path', { class: 'down', d: down }));
}

/** The same hours, days or months with the traffic of one server only. */
const only = (buckets, id) => buckets.map((b) => {
  const s = b.servers[id];
  return { ...b, up: 0, down: 0, ...s, servers: s ? { [id]: s } : {} };
});

function chooseServer(id) {
  view.server = view.server === id ? '' : id;
  render();
  // In a low window the chart may be above the visible part; otherwise nothing moves.
  if (view.server) document.querySelector('.us-chart').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function chart(buckets) {
  const { range, every } = CHARTS[view.by];
  const all = sum(buckets);
  const top = scaleTop(Math.max(...buckets.map((b) => Math.max(b.up, b.down))));
  const line = () => { const b = buckets.find((x) => x.key === (view.point || view.pick)); return b || view.server ? t('us_read', { name: b ? longName(b) : t(range), n: size(b || all), ...both(b || all) }) : t('us_hint'); };
  const point = (e) => {
    const bar = e.type === 'mouseleave' || e.type === 'focusout' ? null : e.target.closest('.us-bar');
    view.point = bar ? bar.dataset.key : '';
    document.getElementById('us-read').textContent = line();
  };
  const keys = (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = getComputedStyle(e.currentTarget).direction === 'rtl' ? -step : step;
    e.target.closest('.us-bar')?.[next > 0 ? 'nextElementSibling' : 'previousElementSibling']?.focus();
  };
  const focusable = view.pick || buckets.at(-1).key; // one Tab stop; the arrow keys walk through the rest
  return h('section', { class: 'card card-pad us-chart' },
    h('div', { class: 'us-head' },
      segmented(Object.entries(CHARTS).map(([value, c]) => ({ value, label: t(c.label) })), view.by, (v) => { view.by = v; view.pick = view.point = ''; render(); }, { label: t('us_title'), small: true }),
      view.server ? h('button', { type: 'button', class: 'us-only', title: t('us_all'), onClick: () => chooseServer(view.server) },
        h('span', { dir: 'auto' }, serverLabel(view.server)), icon('close', 13)) : null,
      h('span', { id: 'us-read', class: 'dim', 'data-key': 'read' }, line())),
    h('div', { class: 'us-plot' },
      h('div', { class: 'us-axis dim', 'aria-hidden': 'true' }, [top, top / 2, 0].map((n) => h('span', null, formatBytes(n)))),
      h('div', { class: `us-bars ${view.pick ? 'picked' : ''}`, role: 'group', 'aria-label': t(range), onMouseOver: point, onMouseLeave: point, onFocusIn: point, onFocusOut: point, onKeyDown: keys },
        waves(buckets, top),
        buckets.map((b) => h('button', {
          type: 'button', class: 'us-bar', 'data-key': b.key, 'aria-pressed': String(b.key === view.pick), 'aria-label': `${longName(b)} · ${size(b)}`, tabindex: b.key === focusable ? '0' : '-1',
          onClick: () => { view.pick = view.pick === b.key ? '' : b.key; render(); },
        }, ['up', 'down'].map((way) => h('i', { class: way, style: { bottom: `${(b[way] / top) * 100}%` } }))))),
      h('div', { class: 'us-days dim', 'aria-hidden': 'true' }, buckets.map((b, i) => h('span', null, (buckets.length - 1 - i) % every ? '' : shortName(b))))),
    h('div', { class: 'us-legend dim' },
      h('span', { class: 'down' }, t('download')), h('span', { class: 'up' }, t('upload')),
      average(buckets, 'down') ? h('span', { class: 'avg' }, t('us_avg', { n: formatBytes(average(buckets, 'down')) })) : null));
}

function servers(buckets) {
  const picked = buckets.find((b) => b.key === view.pick);
  const list = topServers(picked || sum(buckets));
  const most = list.length ? Math.max(...list.map((s) => s.up + s.down)) : 0;
  // The bubble of a row stands above the mouse; kept in `view`, so a refresh of the page leaves it there.
  const follow = (e) => {
    const row = e.target.closest('.us-server');
    if (!row) return;
    view.tip = Math.round(e.clientX - row.getBoundingClientRect().left);
    e.currentTarget.style.setProperty('--x', `${view.tip}px`);
  };
  return h('section', { class: `card card-pad us-servers ${list.some((s) => s.id === view.server) ? 'picked' : ''}`, style: { '--x': `${view.tip}px` }, onMousemove: follow },
    h('div', { class: 'us-head' },
      h('b', { 'aria-live': 'polite' }, t('us_servers', { d: picked ? longName(picked) : t(CHARTS[view.by].range) })),
      picked ? button(t('us_all'), { variant: 'ghost', size: 'sm', onClick: () => { view.pick = ''; render(); } }) : null),
    list.length ? list.map((s) => h(s.id ? 'button' : 'div', { class: 'us-server', 'data-key': s.id || 'rest', ...(s.id ? { type: 'button', 'aria-pressed': String(s.id === view.server), onClick: () => chooseServer(s.id) } : {}) },
      h('span', { class: 'us-name', dir: 'auto' }, serverLabel(s.id)),
      h('span', { class: 'usage-bar' }, h('span', { style: { width: `${((s.up + s.down) / most) * 100}%` } })),
      h('span', { class: 'us-size' }, size(s)),
      h('span', { class: 'us-tip us-legend' }, ['down', 'up'].map((way) => h('span', { class: way }, t(way === 'down' ? 'download' : 'upload'), h('b', null, both(s)[way])))))) : h('p', { class: 'dim' }, t('us_none')));
}

async function clearAll() {
  if (!(await confirmDialog({ title: t('us_clear'), message: t('us_clearBody'), confirmLabel: t('delete'), danger: true }))) return;
  if (!(await run(() => api.clearUsage()))) return;
  view.pick = view.point = view.server = '';
  await load();
  toast(t('us_cleared'), 'success');
}

/** `head`: the top of the Connections page, with the switch between its two views. */
export function renderUsage(head) {
  open();
  const page = (...parts) => h('div', { class: 'page', 'data-scroll': 'page-usage' }, head, parts);
  if (!log) return page();
  const off = S.settings.statsEnabled ? null : h('div', { class: 'note warn' }, icon('alert', 16), h('span', null, t('us_off', { setting: t('statsEnabled') })));
  const first = Object.keys(log.days).sort()[0];
  if (!first) return page(off, h('section', { class: 'card card-pad' }, h('div', { class: 'note' }, icon('info', 16), h('span', null, t('us_empty')))));
  const now = new Date();
  const days = lastDays(log.days, now);
  const buckets = CHARTS[view.by].read(now);
  if (!buckets.some((b) => b.key === view.pick)) view.pick = '';
  return page(off,
    h('div', { class: 'us-totals' }, card(t('us_today'), days.at(-1)), card(t('us_7'), sum(days.slice(-7))), card(t('us_30'), sum(days))),
    chart(view.server ? only(buckets, view.server) : buckets),
    servers(buckets),
    h('div', { class: 'us-foot dim' }, icon('shield', 15),
      h('span', null, t('us_since', { d: date(new Date(`${first}T12:00`), { dateStyle: 'long' }) })),
      button(t('us_clear'), { icon: 'trash', variant: 'ghost', size: 'sm', onClick: clearAll })));
}
