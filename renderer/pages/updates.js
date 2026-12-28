// Updates page: a summary on top, then only what needs something; the rest is one quiet block below.

import { h, icon, button, toggle, toast, confirmDialog, showMenu, modal, ltr } from '../dom.js';
import { t, num, locale } from '../i18n.js';
import { S, ui, api, run, render, go, coreUp, countryName } from '../app.js';

const ROWS = [
  { id: 'xray', name: 'Xray', desc: 'upd_xray_d', repo: 'XTLS/Xray-core' },
  { id: 'singbox', name: 'sing-box', desc: 'upd_singbox_d', repo: 'SagerNet/sing-box' },
  { id: 'mihomo', name: 'mihomo', desc: 'upd_mihomo_d', repo: 'MetaCubeX/mihomo', optional: true },
  { id: 'geoip', name: 'GeoIP', desc: 'upd_geoip_d', repo: 'v2fly/geoip' },
  { id: 'geosite', name: 'GeoSite', desc: 'upd_geosite_d', repo: 'v2fly/domain-list-community' },
  { id: 'geoIr', name: 'Iran rules 🇮🇷', desc: 'upd_geoIr_d', repo: 'Chocolate4U/Iran-v2ray-rules', optional: true },
  { id: 'geoRu', name: 'Russia rules 🇷🇺', desc: 'upd_geoRu_d', repo: 'runetfreedom/russia-v2ray-rules-dat', optional: true },
  { id: 'geoCn', name: 'China rules 🇨🇳', desc: 'upd_geoCn_d', repo: 'Loyalsoldier/v2ray-rules-dat', optional: true },
];

const LIST_COUNTRY = { geoIr: 'ir', geoRu: 'ru', geoCn: 'cn' };

export function availableUpdates() {
  const items = (S.updates && S.updates.items) || {};
  return ROWS.filter((r) => items[r.id] && items[r.id].available && !renewsItself(items[r.id]));
}

/** With automatic checks on, Best renews the rule lists by itself: no update to do, unless that failed for weeks. */
const renewsItself = (item) => Boolean(item.list && S.settings.autoCheckUpdates && !item.late);

async function applyOne(id) {
  const ok = await run(() => api.applyUpdate(id));
  if (ok === true) toast(t('upd_done', { name: ROWS.find((r) => r.id === id).name }), 'success');
  api.versions().then((v) => { ui.versions = v; render(); });
}

/** Everything the page counts, Best itself last: it closes and opens again. */
export async function applyAll() {
  const ids = availableUpdates().map((r) => r.id);
  const r = ids.length ? await run(() => api.applyAllUpdates(ids)) : { updated: 0, failed: [] };
  if (r) {
    if (r.updated) toast(t('upd_doneAll', { n: num(r.updated) }), 'success');
    if (r.failed.length) toast(t('upd_failedSome', { n: num(r.failed.length) }), 'error', 7000);
  }
  api.versions().then((v) => { ui.versions = v; render(); });
  if (r && !r.failed.length && !r.cancelled && appNewer()) run(() => api.installAppUpdate());
}

function progressOf(item, id) {
  return h('div', { class: 'upd-progress', 'data-progress': id },
    h('span', { class: 'spinner' }),
    h('span', { class: 'tp-bar' }, h('span', { style: { width: `${item.progress || 0}%` } })),
    h('span', { class: 'mono dim' }, `${num(item.progress || 0)}%`),
    h('button', {
      type: 'button', class: 'icon-btn xs upd-cancel', title: t('upd_cancel'), 'aria-label': t('upd_cancel'),
      hidden: (item.progress || 0) >= (id === 'app' ? 100 : 90),
      onClick: async (e) => { e.currentTarget.disabled = true; if (await run(() => api.cancelUpdate(id))) toast(t('upd_cancelled'), 'info'); },
    }, icon('close', 13)));
}

function errorOf(item) {
  return h('span', { class: 'upd-err', title: item.error }, icon('alert', 14), t(item.error === 'CHECKSUM_MISMATCH' ? 'upd_badHash' : /^UPDATE_(START_FAILED|UAC_DECLINED)/.test(item.error) ? 'upd_installFailed' : 'upd_error'));
}

/** Lists are versioned by the time they were made ("202612050636"): shown as a date. */
function versionText(v) {
  const d = /^(20\d\d)(\d\d)(\d\d)(\d{4}|\d{6})?$/.exec(v || '');
  return d ? new Date(Date.UTC(d[1], d[2] - 1, d[3])).toLocaleDateString(locale(), { dateStyle: 'medium', timeZone: 'UTC' }) : v || '—';
}
function version(v) {
  if (/^v\d/.test(v || '')) v = v.slice(1); // releases are named "v1.14.12"
  const text = v === 'bundled' ? t('upd_bundled') : versionText(v);
  return v && text !== v ? h('bdi', { title: v === 'bundled' ? undefined : v }, text) : ltr(text, 'mono');
}

/** "1.14.11 → 1.14.12"; dates read in the direction of the language. */
function change(from, to) {
  const number = !versionText(to) || versionText(to) === to;
  return h('span', { class: 'upd-change', dir: number ? 'ltr' : undefined }, from ? [version(from), h('span', { class: 'upd-arrow', 'aria-hidden': 'true' })] : null, h('b', null, version(to)));
}

const isOffer = (item) => Boolean(item.optional && !item.installed);

/** The country lists are only offered to people of that country (or when no country is set). */
function rows() {
  const items = (S.updates && S.updates.items) || {};
  const mine = (S.routing && S.routing.country) || '';
  return ROWS.map((r) => {
    const country = LIST_COUNTRY[r.id];
    return { ...r, country, item: items[r.id] || {}, name: country ? t(country === mine ? 'upd_myRules' : 'upd_rulesOf', { country: countryName(country) }) : r.name };
  })
    .filter((r) => !r.country || !mine || r.country === mine || r.item.installed || r.item.busy);
}

function reset(r) {
  if (r.item.optional) return run(() => api.resetUpdate(r.id));
  return confirmDialog({ title: t('upd_reset'), message: t('upd_reset_confirm', { name: r.name }), confirmLabel: t('upd_reset') }).then(async (ok) => {
    if (!ok) return;
    await run(() => api.resetUpdate(r.id));
    api.versions().then((v) => { ui.versions = v; render(); });
  });
}

/** What is rarely needed waits behind the name: its page on GitHub, the bundled version, remove. */
function nameMenu(r) {
  return (e) => showMenu(e.currentTarget, [
    r.item.available && renewsItself(r.item) ? { label: t('upd_now'), icon: 'download', disabled: r.item.busy, onClick: () => applyOne(r.id) } : null,
    { label: t('upd_source'), icon: 'link', onClick: () => api.openProject(r.id) },
    r.item.custom ? { label: t('upd_reset'), icon: 'refresh', disabled: r.item.busy, onClick: () => reset(r) } : null,
    r.item.optional && r.item.installed ? { label: t('upd_remove'), icon: 'trash', danger: true, disabled: r.item.busy, onClick: () => reset(r) } : null,
  ].filter(Boolean));
}

/** One thing that needs something: what it is, from which version to which, and one button. */
function row({ id, name, desc, ic, sub, action, menu, cls = '' }) {
  return h('div', { class: `upd-row ${cls}`, 'data-key': `upd-${id}` },
    h('span', { class: 'upd-ic', 'aria-hidden': 'true' }, icon(ic, 20)),
    h('div', { class: 'upd-name' },
      menu ? h('button', { type: 'button', class: 'upd-more', title: desc, 'aria-haspopup': 'menu', onClick: menu }, h('b', null, name), icon('chevron', 13)) : h('b', { title: desc }, name),
      h('div', { class: 'upd-sub' }, sub)),
    h('div', { class: 'upd-actions' }, action));
}

const iconOf = (r) => (r.country ? 'place' : r.id.startsWith('geo') ? 'globe' : 'cpu');

/** Replacing what the connection uses right now interrupts it for a moment: said before, not after. */
function interrupts(r) {
  if (!coreUp()) return false;
  return r.item.list || S.core.core === { xray: 'xray', singbox: 'sing-box', mihomo: 'mihomo' }[r.id];
}

function partRow(r) {
  const { item } = r;
  return row({
    id: r.id, name: r.name, desc: t(r.desc), ic: iconOf(r), menu: nameMenu(r),
    sub: item.error && !item.busy ? errorOf(item) : [change(item.current, item.latest), interrupts(r) ? h('span', { class: 'upd-note' }, t('upd_reconnects')) : null],
    action: item.busy ? progressOf(item, r.id)
      : button(t('update'), { size: 'sm', variant: updateCount() === 1 ? 'primary' : '', onClick: () => applyOne(r.id) }),
  });
}

/** What is new, from the notes of that release; when they cannot be read, its page on GitHub. */
async function showNotes() {
  const blocks = await api.updateNotes().catch(() => []);
  if (!blocks.length) return api.openProject('release');
  const text = (b) => b.runs.map((r) => h(r.b ? 'b' : r.c ? 'code' : 'span', null, r.t));
  const body = [];
  for (const b of blocks) {
    if (b.kind !== 'li') body.push(h(b.kind === 'h' ? 'h3' : 'p', null, text(b)));
    else { if (!body.length || body.at(-1).tagName !== 'UL') body.push(h('ul')); body.at(-1).append(h('li', null, text(b))); }
  }
  modal({ title: t('upd_newIn', { version: `Best ${S.appUpdate.latest}` }), body: h('div', { class: 'upd-notes' }, body), wide: true, actions: [{ label: t('close'), onClick: (close) => close() }] });
}

/** Only official releases have notes; going back to one is not news. */
function hasNotes() {
  const a = S.appUpdate || {};
  return Boolean(a.latest && !a.back && !a.latest.includes('-'));
}

const appMenu = (e) => showMenu(e.currentTarget, [
  { label: t('upd_source'), icon: 'link', onClick: () => api.openProject() },
  hasNotes() ? { label: t('upd_newIn', { version: `Best ${S.appUpdate.latest}` }), icon: 'info', onClick: () => run(showNotes) } : null,
].filter(Boolean));

function appRow() {
  const a = S.appUpdate || {};
  const back = Boolean(a.back && a.available);
  return row({
    id: 'app', name: 'Best', desc: t('upd_app_d'), ic: 'shield', cls: 'upd-app', menu: appMenu,
    sub: a.error && !a.busy ? errorOf(a) : [change(S.version, a.latest), hasNotes() ? h('button', { type: 'button', class: 'upd-link', onClick: () => run(showNotes) }, t('upd_whatsNew')) : null, h('span', { class: 'upd-note' }, t(back ? 'upd_backAvailable' : 'upd_restarts'))],
    action: a.busy ? progressOf(a, 'app') : back
      ? button(t('upd_goBack'), {
        size: 'sm',
        onClick: async () => {
          if (await confirmDialog({ title: t('upd_goBack'), message: t('upd_goBack_confirm', { from: S.version, to: a.latest }), confirmLabel: t('upd_goBack') })) {
            run(() => api.installAppUpdate());
          }
        },
      })
      : button(t('update'), { size: 'sm', variant: updateCount() === 1 ? 'primary' : '', onClick: () => run(() => api.installAppUpdate()) }),
  });
}

/** Everything that needs nothing now, and what can be added: one quiet block. */
function restBlock({ rest, offers, withApp, state }) {
  const known = rest.map((r) => ({ ...r, now: r.item.current || (ui.versions || {})[r.id] || '' })).filter((r) => r.now);
  return h('div', { class: 'upd-rest' },
    h('div', { class: 'upd-rest-cap' }, state === 'ok' ? icon('check', 14) : null, t(state === 'ok' ? 'upd_restOk' : 'upd_restInstalled')),
    h('div', { class: 'upd-chips' },
      withApp ? h('button', { type: 'button', class: 'upd-chip', title: t('upd_app_d'), 'aria-haspopup': 'menu', 'data-key': 'chip-app', onClick: appMenu }, h('b', null, 'Best'), ltr(S.version, 'mono'), icon('chevron', 12)) : null,
      known.map((r) => h('button', { type: 'button', class: 'upd-chip', title: t(r.desc), 'aria-haspopup': 'menu', 'data-key': `chip-${r.id}`, onClick: nameMenu(r) },
        h('b', null, r.name), version(r.now), icon('chevron', 12)))),
    offers.length ? h('div', { class: 'upd-offers' },
      h('span', null, t('upd_offers')),
      offers.map((r) => {
        const admin = r.id === 'mihomo' && S.mihomoUserOnly; // installed in a run without administrator rights: a one-time step, not an error
        return h('span', { class: 'upd-offer', 'data-key': `offer-${r.id}`, title: t(admin ? 'upd_mihomoUserOnly' : r.desc) },
          h('b', null, r.name),
          h('button', { type: 'button', class: 'upd-link', 'aria-label': `${t('upd_install')}: ${r.name}`, onClick: () => applyOne(r.id) }, t(admin ? 'upd_installAdmin' : 'upd_install')));
      })) : null);
}

/** A newer Best is waiting (going back from a test version is the user's own choice, not an update). */
function appNewer() {
  const a = S.appUpdate;
  return Boolean(a && a.configured && a.available && !a.back);
}

/** How many updates are waiting: shown on the menu. */
export function updateCount() {
  return availableUpdates().length + (appNewer() ? 1 : 0);
}

function bannerItems() {
  const list = availableUpdates().map((r) => ({ key: r.id, name: r.name, version: S.updates.items[r.id].latest }));
  if (appNewer()) list.unshift({ key: 'app', name: 'Best', version: S.appUpdate.latest });
  return list;
}

// Closed with ×: those versions never show the bar again (also after a restart); only a newer
// version brings it back once. The number on the menu stays.
const CLOSED = 'best.updatesBannerClosed';
function closedVersions() {
  try { const v = JSON.parse(localStorage.getItem(CLOSED) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}

export function updatesBanner() {
  if (ui.page === 'updates') return null;
  const list = bannerItems();
  const closed = new Set([...closedVersions(), ...String(ui.updatesBannerClosed || '').split(',')]);
  if (!list.length || list.every((x) => closed.has(`${x.key}@${x.version}`))) return null;
  const onlyData = !list.some((x) => x.key === 'app');
  return h('div', { class: 'upd-banner', role: 'status', 'data-key': 'upd-banner' },
    icon('download', 18),
    h('span', { class: 'grow' }, h('b', null, t('upd_bannerTitle')), ' ', list.map((x, i) => [i ? ' · ' : '', h('bdi', null, `${x.name} ${versionText(x.version)}`)])),
    onlyData ? button(t('upd_updateAll'), { size: 'sm', variant: 'primary', onClick: applyAll }) : null,
    button(t('upd_view'), { size: 'sm', variant: onlyData ? undefined : 'primary', onClick: () => go('updates') }),
    h('button', {
      type: 'button', class: 'icon-btn upd-banner-close', title: t('close'), 'aria-label': t('close'),
      onClick: () => {
        try { localStorage.setItem(CLOSED, JSON.stringify(list.map((x) => `${x.key}@${x.version}`))); } catch { /* only for this session */ }
        ui.updatesBannerClosed = list.map((x) => `${x.key}@${x.version}`).join(',');
        render();
      },
    }, icon('close', 16)));
}

/** The one sentence the page is opened for. */
function headline({ count, busy, failed, checkedAt, checking }) {
  if (busy) return { ic: 'download', text: t('upd_headBusy') };
  if (count) return { ic: 'download', text: t('upd_headReady', { n: num(count) }) };
  if (failed) return { ic: 'alert', text: t('upd_headFailed'), cls: 'bad' };
  if (!checkedAt) return { ic: 'refresh', text: t(checking ? 'upd_checking' : 'upd_notChecked'), cls: 'dim' };
  return { ic: 'check', text: t('upd_headOk') };
}

export function renderUpdates() {
  const st = S.updates || { checking: false, checkedAt: 0, items: {} };
  const downloading = Object.values(st.items || {}).some((x) => x.busy) || Boolean(S.appUpdate && S.appUpdate.busy);
  if (!ui.updatesAutoChecked && !st.checking && !downloading) {
    // Opening the page always refreshes the status (not while something downloads: that is enough work).
    ui.updatesAutoChecked = true;
    api.checkUpdates().catch(() => {});
  }
  const checked = st.checkedAt ? new Date(st.checkedAt).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) : '';
  const a = S.appUpdate || {};
  const appNeeds = Boolean(a.busy || a.available);
  const all = rows();
  // A failed download stays in its row; a failed check says so once, on top.
  const allFailed = all.length > 0 && all.every((r) => r.item.error);
  const needs = all.filter((r) => r.item.busy || (r.item.available && !renewsItself(r.item)) || (r.item.error && isOffer(r.item) && !allFailed));
  const offers = all.filter((r) => !needs.includes(r) && isOffer(r.item));
  const rest = all.filter((r) => !needs.includes(r) && !offers.includes(r));
  const failed = !st.checking && (rest.some((r) => r.item.error) || Boolean(a.error && !appNeeds));
  const count = updateCount();
  const head = headline({ count, busy: downloading, failed, checkedAt: st.checkedAt, checking: st.checking });
  return h('div', { class: 'page', 'data-scroll': 'page-updates' },
    h('div', { class: 'page-head' }, h('div', null, h('h1', null, t('nav_updates')), h('p', null, t('upd_help')))),
    h('section', { class: 'card upd-card' },
      h('div', { class: 'upd-head' },
        h('span', { class: `upd-mark ${head.cls || ''}`, 'aria-hidden': 'true' }, icon(head.ic, 24)),
        h('div', { class: 'upd-headline' },
          h('h2', { 'aria-live': 'polite' }, head.text),
          h('span', { class: 'dim' }, st.checking && st.checkedAt ? t('upd_checking') : checked ? t('upd_checkedAt', { time: checked }) : '')),
        h('button', { type: 'button', class: 'btn upd-check', title: t('upd_checkNow'), 'aria-label': t('upd_checkNow'), disabled: st.checking, onClick: () => run(() => api.checkUpdates()) },
          st.checking ? h('span', { class: 'spinner' }) : icon('refresh', 16)),
        count > 1 ? button(t('upd_updateAll'), { variant: 'primary', disabled: downloading, onClick: applyAll }) : null),
      appNeeds ? appRow() : null,
      needs.map(partRow),
      restBlock({ rest, offers, withApp: !appNeeds, state: (needs.length || appNeeds) && !failed ? 'ok' : 'installed' })),
    h('section', { class: 'card card-pad stack' },
      h('div', { class: 'switch-row' },
        h('div', { class: 'txt' }, h('span', null, t('upd_auto')), h('span', null, t('upd_auto_d'))),
        toggle(S.settings.autoCheckUpdates, (v) => run(() => api.setSettings({ autoCheckUpdates: v })), { label: t('upd_auto') })),
      h('div', { class: 'switch-row' },
        h('div', { class: 'txt' }, h('span', null, t('upd_beta')), h('span', null, t('upd_beta_d'))),
        toggle(S.settings.betaUpdates, (v) => run(() => api.setSettings({ betaUpdates: v })), { label: t('upd_beta') }))));
}
