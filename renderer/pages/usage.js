// Usage: the second view of the Connections page. How much went through the servers in the last days
// and months, and through which. Read from the main process when it is opened and, while connected,
// every few seconds; nothing runs when another page is open.

import { h, icon, button, segmented, toast, confirmDialog } from '../dom.js';
import { t, locale } from '../i18n.js';
import { S, ui, api, run, render, formatBytes } from '../app.js';
import { lastDays, lastMonths, sum, topServers, scaleTop } from '../usage-days.js';

const REFRESH_MS = 10000;
const view = { by: 'day', pick: '', point: '' }; // pick: the chosen column; point: the one under the mouse or focus
let log = null; // { days, names }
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
  view.pick = view.point = '';
}

const date = (d, options) => new Intl.DateTimeFormat(locale(), options).format(d);
const longName = (b) => date(b.date, view.by === 'day' ? { weekday: 'long', day: 'numeric', month: 'long' } : { month: 'long', year: 'numeric' });
const shortName = (b) => date(b.date, view.by === 'day' ? { day: 'numeric', month: 'short' } : { month: 'short' });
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

function chart(buckets) {
  const top = scaleTop(Math.max(...buckets.map((b) => b.up + b.down)));
  const line = () => { const b = buckets.find((x) => x.key === (view.point || view.pick)); return b ? t('us_read', { name: longName(b), n: size(b), ...both(b) }) : t('us_hint'); };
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
  const every = view.by === 'day' ? 5 : 1;
  return h('section', { class: 'card card-pad us-chart' },
    h('div', { class: 'us-head' },
      segmented([{ value: 'day', label: t('us_byDay') }, { value: 'month', label: t('us_byMonth') }], view.by, (v) => { view.by = v; view.pick = view.point = ''; render(); }, { label: t('us_title'), small: true }),
      h('span', { id: 'us-read', class: 'dim' }, line())),
    h('div', { class: 'us-plot' },
      h('div', { class: 'us-axis dim', 'aria-hidden': 'true' }, [top, top / 2, 0].map((n) => h('span', null, formatBytes(n)))),
      h('div', { class: `us-bars ${view.pick ? 'picked' : ''}`, role: 'group', 'aria-label': t(view.by === 'day' ? 'us_30' : 'us_12m'), onMouseOver: point, onMouseLeave: point, onFocusIn: point, onFocusOut: point, onKeyDown: keys },
        buckets.map((b) => h('button', {
          type: 'button', class: 'us-bar', 'data-key': b.key, 'aria-pressed': String(b.key === view.pick), 'aria-label': `${longName(b)}: ${size(b)}`, tabindex: b.key === focusable ? '0' : '-1',
          onClick: () => { view.pick = view.pick === b.key ? '' : b.key; render(); },
        }, b.up + b.down ? h('i', { style: { height: `${((b.up + b.down) / top) * 100}%` } }) : null))),
      h('div', { class: 'us-days dim', 'aria-hidden': 'true' }, buckets.map((b, i) => h('span', null, (buckets.length - 1 - i) % every ? '' : shortName(b))))));
}

function servers(buckets) {
  const picked = buckets.find((b) => b.key === view.pick);
  const list = topServers(picked || sum(buckets));
  const most = list.length ? Math.max(...list.map((s) => s.up + s.down)) : 0;
  return h('section', { class: 'card card-pad us-servers' },
    h('div', { class: 'us-head' },
      h('b', { 'aria-live': 'polite' }, t('us_servers', { d: picked ? longName(picked) : t(view.by === 'day' ? 'us_30' : 'us_12m') })),
      picked ? button(t('us_all'), { variant: 'ghost', size: 'sm', onClick: () => { view.pick = ''; render(); } }) : null),
    list.length ? list.map((s) => h('div', { class: 'us-server', title: t('us_both', both(s)) },
      h('span', { class: 'us-name', dir: 'auto' }, serverLabel(s.id)),
      h('span', { class: 'usage-bar' }, h('span', { style: { width: `${((s.up + s.down) / most) * 100}%` } })),
      h('span', { class: 'us-size' }, size(s)))) : h('p', { class: 'dim' }, t('us_none')));
}

async function clearAll() {
  if (!(await confirmDialog({ title: t('us_clear'), message: t('us_clearBody'), confirmLabel: t('delete'), danger: true }))) return;
  if (!(await run(() => api.clearUsage()))) return;
  view.pick = view.point = '';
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
  const buckets = view.by === 'day' ? days : lastMonths(log.days, now, S.settings.language);
  if (!buckets.some((b) => b.key === view.pick)) view.pick = '';
  return page(off,
    h('div', { class: 'us-totals' }, card(t('us_today'), days.at(-1)), card(t('us_7'), sum(days.slice(-7))), card(t('us_30'), sum(days))),
    chart(buckets),
    servers(buckets),
    h('div', { class: 'us-foot dim' }, icon('shield', 15),
      h('span', null, t('us_since', { d: date(new Date(`${first}T12:00`), { dateStyle: 'long' }) })),
      button(t('us_clear'), { icon: 'trash', variant: 'ghost', size: 'sm', onClick: clearAll })));
}
