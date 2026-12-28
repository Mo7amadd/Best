// Subscriptions page and the subscription editor drawer.

import { h, icon, button, toggle, drawer, field, input, select, confirmDialog, toast, ltr } from '../dom.js';
import { t, num, locale } from '../i18n.js';
import { S, ui, api, run, render, formatBytes, go, localSet } from '../app.js';
import { subExpiry, subKnown, subNotices, subToast, subUsageBar } from './servers.js';
import { plain } from '../errors.js';
import { sortable } from '../drag.js';

/** `preset`: the address and name of a new subscription that came from a link. */
export function openSubEditor(id, preset) {
  const existing = id ? S.subs.find((s) => s.id === id) : null;
  const draft = existing
    ? { ...existing }
    : { name: '', url: '', userAgent: '', autoUpdateHours: 0, enabled: true, ...preset };
  const d = drawer({ title: existing ? t('sub_edit') : t('sub_new'), width: 520 });
  const err = h('div', { class: 'ed-error', hidden: true });

  const urlInput = input(draft.url, (v) => { draft.url = v.trim(); }, { dir: 'ltr', class: 'input mono', placeholder: 'https://…' });
  d.body.append(
    h('div', { class: 'ed-section' },
      field(t('sub_name'), input(draft.name, (v) => { draft.name = v; }, { maxlength: 60, placeholder: t('sub_name_auto') }), { help: t('sub_name_help') }),
      field(t('sub_url'), urlInput),
      field(t('sub_ua'), input(draft.userAgent, (v) => { draft.userAgent = v; }, { dir: 'ltr', placeholder: S.settings.subUserAgent || `Best/${S.version}` })),
      field(t('sub_moreUrls'), (function more() {
        const ta = h('textarea', { class: 'input mono', rows: 2, dir: 'ltr', spellcheck: 'false', placeholder: 'https://…', onInput: (e) => { draft.moreUrls = e.target.value.split(/\s+/).filter(Boolean); } });
        ta.value = (draft.moreUrls || []).join('\n');
        return ta;
      })(), { help: t('sub_moreUrls_help') }),
      h('div', { class: 'grid2' },
        field(t('sub_filter'), input(draft.filter || '', (v) => { draft.filter = v; }, { dir: 'ltr', class: 'input mono', placeholder: 'DE|NL' })),
        field(t('sub_exclude'), input(draft.exclude || '', (v) => { draft.exclude = v; }, { dir: 'ltr', class: 'input mono', placeholder: 'expire|traffic' }))),
      h('div', { class: 'field-help' }, t('sub_filter_help')),
      field(t('via'), select([{ value: '', label: t('via_none') }, ...S.servers.filter((s) => s.protocol !== 'group' && s.protocol !== 'custom' && s.subId !== draft.id).map((s) => ({ value: s.id, label: s.remark || s.address }))], draft.via || '', (v) => { draft.via = v; }, { search: true }), { help: t('via_sub_help') }),
      field(t('sub_preResolve'), select([
        { value: '', label: t('sub_preResolve_off') },
        { value: 'localhost', label: t('sub_preResolve_system') },
        { value: 'https://1.1.1.1/dns-query', label: 'Cloudflare DoH (1.1.1.1)' },
        { value: 'https://8.8.8.8/dns-query', label: 'Google DoH (8.8.8.8)' },
      ], draft.preResolve || '', (v) => { draft.preResolve = v; }), { help: t('sub_preResolve_help') }),
      field(t('sub_afterUpdate'), select([
        { value: '', label: t('sub_afterUpdate_off') },
        { value: 'tcping', label: t('test_tcping') },
        { value: 'real', label: t('test_real') },
      ], draft.afterUpdate || '', (v) => { draft.afterUpdate = v; }), { help: t('sub_afterUpdate_help') }),
      field(t('sub_autoHours'), input(String(draft.autoUpdateHours || 0), (v) => { draft.autoUpdateHours = Number.parseInt(v, 10) || 0; }, { type: 'number', min: 0, max: 720, dir: 'ltr' })),
      h('div', { class: 'switch-row' }, h('div', { class: 'txt' }, h('span', null, t('sub_enabled'))),
        (function sw() { const el = toggle(draft.enabled, (v) => { draft.enabled = v; el.setAttribute('aria-checked', String(v)); }, { label: t('sub_enabled') }); return el; })())),
    err);

  const save = async (andUpdate) => {
    err.hidden = true;
    try {
      const newId = await api.saveSub(draft);
      d.close();
      if (andUpdate) {
        const [r] = await api.updateSubs([newId]);
        const sub = S.subs.find((s) => s.id === newId) || draft;
        subToast(sub.name, r);
        ui.group = newId;
        localSet('group', newId);
        go('servers');
      } else toast(t('t_saved'), 'success');
    } catch (e) {
      err.replaceChildren(icon('alert', 16), h('span', null, plain(e)));
      err.hidden = false;
    }
  };
  d.foot.append(
    button(t('cancel'), { variant: 'ghost', onClick: d.close }),
    h('span', { class: 'grow' }),
    button(t('save'), { onClick: () => save(false) }),
    button(`${t('save')} + ${t('update')}`, { variant: 'primary', icon: 'refresh', onClick: () => save(true) }));
  urlInput.focus(); // never a button: Enter pressed in the browser a moment ago must not add a link
  return d;
}

let linkEditor = null;
/**
 * Best was opened by a link on a web page (best://install-sub?…): the editor opens filled in and
 * the user decides. One already in the list is only fetched again.
 */
export async function takeLink() {
  const link = await api.takeLink();
  if (!link) return;
  if (linkEditor) { linkEditor.close(); linkEditor = null; }
  const known = S.subs.find((s) => s.url === link.url);
  if (!known) { linkEditor = openSubEditor(null, link); return; }
  ui.group = known.id;
  localSet('group', known.id);
  go('servers');
  const [r] = await api.updateSubs([known.id]);
  subToast(known.name, r);
}

async function removeSub(sub) {
  const box = h('input', { type: 'checkbox', id: 'rm-servers', checked: true });
  const ok = await confirmDialog({
    title: t('sub_removeTitle'), message: t('sub_removeBody', { name: sub.name }), confirmLabel: t('delete'), danger: true,
    extra: h('label', { class: 'row', for: 'rm-servers' }, box, t('sub_removeServers')),
  });
  if (ok) await run(() => api.removeSub(sub.id, box.checked));
}

async function updateOne(sub, btn) {
  btn.disabled = true;
  const [r] = (await run(() => api.updateSubs([sub.id]))) || [];
  btn.disabled = false;
  subToast(sub.name, r);
}

/** "3 days ago", in the language of the app. */
function ago(ms) {
  const f = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto', style: 'short' });
  const min = Math.round((Date.now() - ms) / 60000);
  return min < 60 ? f.format(-min, 'minute') : min < 48 * 60 ? f.format(-Math.round(min / 60), 'hour') : f.format(-Math.round(min / 1440), 'day');
}

/** Two lines of text: what matters, and the detail under it. */
const pair = (cls, main, detail, title) => h('div', { class: `sb-pair ${cls}`, title }, h('b', null, main), detail ? h('span', null, detail) : null);

const size = (bytes) => `\u2066${formatBytes(bytes)}\u2069`; // left to right, also inside a Persian line

function usageCell(sub) {
  const i = sub.info || {};
  const used = (i.upload || 0) + (i.download || 0);
  if (!subKnown(sub)) return pair('sb-use none', t('subs_noUsage'));
  if (!i.total) return pair('sb-use', t('subs_noLimit'), t('subs_used', { size: size(used) }));
  const part = used / i.total;
  const all = formatBytes(i.total);
  const [n, unit] = formatBytes(used).split(' ');
  return h('div', { class: 'sb-pair sb-use' },
    h('div', { class: 'sb-use-top' }, h('b', { class: part >= 0.95 ? 'tone-out' : part >= 0.8 ? 'tone-low' : '' }, t('subs_left', { size: size(Math.max(0, i.total - used)) })), h('span', null, ltr(`${all.endsWith(` ${unit}`) ? n : `${n} ${unit}`} / ${all}`))),
    subUsageBar(sub));
}

/** Support and the page of the panel, next to the name; only the icon where there is little room. */
const panelLink = (sub, which, label, ic, url) => h('button', { type: 'button', class: 'sb-link', title: `${label}\n${url}`, 'aria-label': label, onClick: () => api.openSubLink(sub.id, which) },
  icon(ic, 13), h('span', null, label));

function subRow(sub) {
  const count = S.servers.filter((s) => s.subId === sub.id).length;
  const end = (sub.info || {}).expire;
  let host = '';
  try { host = new URL(sub.url).host; } catch { host = sub.url; }
  const hours = sub.autoUpdateHours || S.settings.subAutoUpdateHours;
  const day = end ? new Date(end * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const showServers = () => { ui.group = sub.id; localSet('group', sub.id); go('servers'); };
  // Drag a row onto another to change the order (also the order of the groups on Servers).
  return h('article', { class: `sb-row ${sub.enabled ? '' : 'off'}`, 'data-key': sub.id, onDblclick: (e) => { if (!e.target.closest('button')) openSubEditor(sub.id); },
    ...sortable({ group: 'subs', id: sub.id, axis: 'y', onMove: (from, to, after) => run(() => api.moveSub(from, to, after)) }) },
  h('div', { class: 'sb-main' },
    h('div', { class: 'rt-txt' },
      h('div', { class: 'sb-name' }, h('b', { title: sub.name }, h('bdi', null, sub.name)),
        sub.supportUrl ? panelLink(sub, 'support', t('sub_support'), 'chat', sub.supportUrl) : null,
        sub.webPageUrl ? panelLink(sub, 'web', t('sub_webPage'), 'globe', sub.webPageUrl) : null),
      h('span', { class: 'sb-under' }, h('button', { type: 'button', class: 'sb-count', onClick: showServers }, t('subs_servers', { n: num(count) })), h('bdi', { class: 'sb-host', dir: 'ltr', title: host }, host))),
    usageCell(sub),
    pair(end ? 'sb-end' : 'sb-end none', end ? subExpiry(sub) : t('subs_noEnd'), end ? t(end * 1000 < Date.now() ? 'subs_since' : 'subs_until', { date: day }) : ''),
    pair('sb-last', sub.error ? h('span', { class: 'tone-out' }, t('subs_failed')) : sub.lastUpdate ? t('subs_ago', { ago: ago(sub.lastUpdate) }) : t('subs_neverUpdated'),
      hours ? t('subs_everyHours', { n: num(hours) }) : t('subs_manual'), sub.lastUpdate ? t('subs_updatedAt', { time: new Date(sub.lastUpdate).toLocaleString(locale()) }) : ''),
    h('div', { class: 'rt-end' },
      button(t('update'), { size: 'sm', onClick: (e) => updateOne(sub, e.currentTarget) }),
      toggle(sub.enabled, (v) => run(() => api.saveSub({ ...sub, enabled: v })), { label: t('sub_enabled') }),
      h('button', { type: 'button', class: 'icon-btn sm', title: t('edit'), 'aria-label': t('edit'), onClick: () => openSubEditor(sub.id) }, icon('edit', 15)),
      h('button', { type: 'button', class: 'icon-btn sm', title: t('delete'), 'aria-label': t('delete'), onClick: () => removeSub(sub) }, icon('trash', 15)))),
  sub.error ? h('div', { class: 'sb-note bad' }, plain(sub.error)) : null,
  subNotices(sub));
}

export function renderSubs() {
  return h('div', { class: 'page', 'data-scroll': 'page-subs' },
    h('div', { class: 'page-head' },
      h('div', null, h('h1', null, t('subs_title')), h('p', null, t('subs_help'))),
      h('div', { class: 'row' },
        h('button', {
          type: 'button', class: 'btn', disabled: !S.subs.length,
          onClick: async (e) => {
            const b = e.currentTarget; b.disabled = true;
            const res = await run(() => api.updateSubs());
            b.disabled = false;
            for (const r of res || []) {
              const sub = S.subs.find((s) => s.id === r.id) || { name: '' };
              subToast(sub.name, r);
            }
          },
        }, icon('refresh', 16), h('span', null, t('subs_updateAll'))),
        button(t('addSub'), { variant: 'primary', icon: 'plus', onClick: () => openSubEditor(null) }))),
    S.subs.length
      ? h('section', { class: 'card sb-list' }, S.subs.map(subRow))
      : h('div', { class: 'card empty' }, h('h3', null, t('subs_empty')), button(t('addSub'), { variant: 'primary', icon: 'plus', onClick: () => openSubEditor(null) })));
}

export { render };
