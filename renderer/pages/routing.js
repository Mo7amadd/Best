// Routing page: one list, read from top to bottom. First the user's own rules, then what every
// profile does; profiles are the tabs above it. The form of a rule is in rule-editor.js.

import { h, icon, button, toggle, select, field, input, confirmDialog, modal, toast, showMenu, debounce } from '../dom.js';
import { t, num } from '../i18n.js';
import { S, ui, api, run, render, flagOf, countryList } from '../app.js';
import { sortable, moved } from '../drag.js';
import { openRuleEditor, plainValue } from './rule-editor.js';

export function profileName(p) {
  if (!p) return '';
  if (p.builtin) return t({ 'p-local': 'mode_bypassLocal', 'p-global': 'mode_global', 'p-direct': 'mode_direct' }[p.id]);
  return p.name;
}

function editing() {
  const R = S.routing;
  return R.profiles.find((p) => p.id === ui.routingEdit) || R.profiles.find((p) => p.id === R.activeId) || R.profiles[0];
}

/** Replace one profile and save the whole routing (validated again in the main process). */
function saveProfile(profile) {
  const profiles = S.routing.profiles.map((p) => (p.id === profile.id ? profile : p));
  return run(() => api.setRouting({ profiles }));
}

function newId() {
  const b = new Uint8Array(4); crypto.getRandomValues(b);
  return `p-${[...b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

async function addProfile(base, name, rules = [], blockAds = true) {
  const p = { id: newId(), name, base, blockAds, rules };
  await run(() => api.setRouting({ profiles: [...S.routing.profiles, p] }));
  ui.routingEdit = p.id;
  render();
  return p;
}

// ------------------------------------------------------------------ import / export

function importDialog(target) {
  const urlInput = h('input', { class: 'input mono', dir: 'ltr', placeholder: 'https://… (rules JSON)', spellcheck: 'false' });
  const err = h('div', { class: 'ed-error', hidden: true });
  const doImport = async (close, source, intoProfile) => {
    err.hidden = true;
    try {
      const { rules, name } = await api.importRules(source);
      if (intoProfile) {
        await saveProfile({ ...intoProfile, rules: [...intoProfile.rules, ...rules] });
      } else {
        await addProfile('bypass-local', name || t('rt_imported'), rules);
      }
      toast(t('rt_importedN', { n: num(rules.length) }), 'success');
      close();
    } catch (e) {
      const msg = String(e.message || e);
      err.replaceChildren(icon('alert', 16), h('span', null, /INVALID_RULES/.test(msg) ? t('rt_badRules') : msg.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')));
      err.hidden = false;
    }
  };
  modal({
    title: t('rt_import'),
    wide: true,
    body: h('div', { class: 'stack' },
      h('p', { class: 'muted' }, t('rt_import_help')),
      field(t('rt_importUrl'), urlInput),
      err),
    actions: [
      { label: t('rt_fromClipboard'), onClick: (c) => doImport(c, '', target) },
      { label: target ? t('rt_addToProfile', { name: profileName(target) }) : t('rt_asNewProfile'), variant: 'primary', onClick: (c) => doImport(c, urlInput.value.trim(), target) },
    ],
  });
}

// ------------------------------------------------------------------ page

const routeWord = (out) => h('span', { class: `rt-route out-${out}` }, t(`cn_${out}`));
const routePicker = (out, onPick, routes = ['proxy', 'direct', 'block']) => h('button', {
  type: 'button', class: `rt-route rt-pick out-${out}`, title: t('rt_where'), 'aria-label': `${t('rt_where')} ${t(`cn_${out}`)}`, 'aria-haspopup': 'menu',
  onClick: (e) => showMenu(e.currentTarget, routes.map((v) => ({ label: t(`cn_${v}`), icon: v === out ? 'check' : null, checked: v === out, onClick: () => onPick(v) }))),
}, t(`cn_${out}`), icon('chevron', 13));
const gap = () => h('span', { class: 'rt-gap' });
const isolated = (s) => `\u2068${s}\u2069`;
const countryName = (cc) => (countryList().find((c) => c.code === cc) || { name: cc.toUpperCase() }).name;

function ruleIcon(r) {
  if (r.process.length) return { ic: 'cpu' };
  if ((r.country || []).length) return r.country.length === 1 ? { flag: flagOf(r.country[0]) } : { ic: 'place' };
  return { ic: r.domain.length ? 'globe' : r.ip.length ? 'servers' : 'settings' };
}

function ruleText(r) {
  const values = [...r.process.map((x) => x.replace(/\.exe$/i, '')), ...(r.country || []).map(countryName), ...r.domain.map(plainValue), ...r.ip];
  const names = values.slice(0, 3).join(', ') + (values.length > 3 ? ` +${num(values.length - 3)}` : '');
  const sub = [names, r.port.length ? `${t('rt_port')} ${r.port.join(', ')}` : '', r.network.toUpperCase(), r.protocol.join(', ')].filter(Boolean).join(' · ');
  return r.remark && r.remark !== sub ? { title: r.remark, sub } : { title: sub, sub: '' };
}

/** One line of the list; `key` is what the check of an address marks as the deciding one. */
function lineRow({ ic, flag, title, sub, end, key, cls = '', props = {} }) {
  const answer = check.answer;
  const hit = answer && (answer.by === 'rule' ? answer.id : answer.by) === key;
  return h('div', { class: `rt-line ${cls} ${hit ? 'hit' : ''}`, 'data-key': key, ...props },
    h('span', { class: 'rt-tile' }, flag ? h('span', { class: 'rt-flag' }, flag) : icon(ic, 17)),
    h('div', { class: 'rt-txt' }, h('b', null, h('bdi', null, title)), sub ? h('span', { title: sub }, h('bdi', null, sub)) : null),
    h('div', { class: 'rt-end' }, end));
}

function editRule(profile, rule) {
  openRuleEditor(profile, rule, async (rules) => {
    await saveProfile({ ...profile, rules });
    const now = S.routing.profiles.find((p) => p.id === profile.id);
    return now && now.rules;
  });
}

function ruleRow(profile, r, i) {
  const rules = profile.rules;
  const text = ruleText(r);
  const change = (patch) => saveProfile({ ...profile, rules: rules.map((x) => (x.id === r.id ? { ...x, ...patch } : x)) });
  const move = (dir) => { const list = rules.slice(); [list[i], list[i + dir]] = [list[i + dir], list[i]]; saveProfile({ ...profile, rules: list }); };
  const remove = async () => {
    if (await confirmDialog({ title: t('delete'), message: text.title, confirmLabel: t('delete'), danger: true })) saveProfile({ ...profile, rules: rules.filter((x) => x.id !== r.id) });
  };
  const menu = (e) => {
    e.preventDefault();
    showMenu({ x: e.clientX, y: e.clientY }, [
      { label: t('edit'), icon: 'edit', onClick: () => editRule(profile, r) },
      { label: t('m_moveUp'), icon: 'up', disabled: i === 0, onClick: () => move(-1) },
      { label: t('m_moveDown'), icon: 'down', disabled: i === rules.length - 1, onClick: () => move(1) },
      'sep', { label: t('delete'), icon: 'trash', danger: true, onClick: remove }]);
  };
  // Drag a rule onto another to put it before / after it (the menu does the same without dragging).
  return lineRow({ ...ruleIcon(r), ...text, key: r.id, cls: `rule-line ${r.enabled ? '' : 'off'}`,
    props: { onDblclick: (e) => { if (!e.target.closest('button')) editRule(profile, r); }, onContextmenu: menu,
      ...sortable({ group: `rules-${profile.id}`, id: r.id, axis: 'y', onMove: (from, to, after) => saveProfile({ ...profile, rules: moved(rules, from, to, after) }) }) },
    end: [routePicker(r.outbound, (v) => change({ outbound: v })),
      toggle(r.enabled, (v) => change({ enabled: v }), { label: text.title }),
      h('button', { type: 'button', class: 'icon-btn sm', title: t('edit'), 'aria-label': `${t('edit')}: ${text.title}`, onClick: () => editRule(profile, r) }, icon('edit', 15)),
      h('button', { type: 'button', class: 'icon-btn sm', title: t('delete'), 'aria-label': `${t('delete')}: ${text.title}`, onClick: remove }, icon('trash', 15))] });
}

/** What every profile does after the user's own rules, as lines of the same list. */
function fixedRows(p) {
  const cc = S.routing.country;
  const pickCountry = (e) => showMenu(e.currentTarget, [{ label: t('noCountry'), icon: cc ? null : 'check', checked: !cc, onClick: () => run(() => api.setRouting({ country: '' })) },
    ...countryList().map((c) => ({ label: `${flagOf(c.code)}  ${c.name}`, icon: c.code === cc ? 'check' : null, checked: c.code === cc, search: `${c.code} ${c.en}`, onClick: () => run(() => api.setRouting({ country: c.code })) }))], { role: 'listbox', search: true });
  const local = p.base === 'bypass-local';
  // A profile of the user can switch its country line off and on; when the rest is direct it says nothing.
  const withCountry = local || (!p.builtin && p.base === 'global');
  const rest = p.base === 'direct' ? 'direct' : 'proxy';
  return [
    lineRow({ key: 'ads', ic: 'ban', title: t('rt_ads'), sub: t('rt_ads_d'), cls: p.blockAds ? '' : 'off', end: [routeWord('block'), toggle(p.blockAds, (v) => saveProfile({ ...p, blockAds: v }), { label: t('rt_ads') })] }),
    lineRow({ key: 'lan', ic: 'servers', title: t('rt_lan'), sub: t('rt_lan_d'), end: [routeWord('direct'), gap()] }),
    withCountry ? lineRow({ key: 'country', ic: 'place', flag: cc ? flagOf(cc) : '', title: cc ? countryName(cc) : t('myCountry'), sub: t(cc ? 'rt_country_d' : 'noCountry'), cls: local && cc ? '' : 'off',
      end: [h('button', { type: 'button', class: 'link-btn rt-change', onClick: pickCountry }, t(cc ? 'rt_change' : 'rt_choose')), routeWord('direct'),
        p.builtin ? gap() : toggle(local, (v) => saveProfile({ ...p, base: v ? 'bypass-local' : 'global' }), { label: t('myCountry') })] }) : null,
    lineRow({ key: 'rest', ic: 'globe', title: t('rt_rest'), sub: t('rt_rest_d'), end: [p.builtin ? routeWord(rest) : routePicker(rest, (v) => { if (v !== rest) saveProfile({ ...p, base: v === 'proxy' ? 'global' : 'direct' }); }, ['proxy', 'direct']), gap()] }),
  ];
}

/** Ask for a name: done(name) with a name that is not empty. */
function nameDialog(title, value, label, done) {
  const box = input(value, () => {}, { maxlength: 60, 'aria-label': t('rt_profileName') });
  const finish = (close) => { const name = box.value.trim(); if (!name) { box.focus(); return; } close(); done(name); };
  modal({ title, body: field(t('rt_profileName'), box), actions: [{ label: t('cancel'), onClick: (c) => c() }, { label, variant: 'primary', onClick: finish }] });
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); box.closest('.modal').querySelector('.btn.primary').click(); } });
  box.focus(); box.select();
}

function profileMenu(e, p) {
  showMenu(e.currentTarget, [
    ...(p.builtin ? [] : [{ label: t('rt_rename'), icon: 'edit', onClick: () => nameDialog(t('rt_rename'), p.name, t('save'), (name) => saveProfile({ ...p, name })) }]),
    { label: t('rt_duplicate'), icon: 'copy', onClick: () => addProfile(p.base, `${profileName(p)} (copy)`, p.rules.map((r) => ({ ...r, id: undefined })), p.blockAds) },
    'sep',
    { label: t('rt_import'), icon: 'download', onClick: () => importDialog(p) },
    { label: t('rt_asNewProfile'), icon: 'plus', onClick: () => importDialog(null) },
    { label: t('rt_export'), icon: 'copy', onClick: async () => { const n = await run(() => api.exportRules(p.id)); toast(t('rt_exported', { n: num(n || 0) }), 'success'); } },
    ...(p.builtin ? [] : ['sep', { label: t('rt_deleteProfile'), icon: 'trash', danger: true, onClick: async () => {
      if (await confirmDialog({ title: t('rt_deleteProfile'), message: profileName(p), confirmLabel: t('delete'), danger: true })) { ui.routingEdit = ''; run(() => api.setRouting({ profiles: S.routing.profiles.filter((x) => x.id !== p.id) })); }
    } }]),
  ]);
}

// "Where does this site go?": the main process reads the lists; the deciding line is marked.
const check = { text: '', asked: '', answer: null, bad: false };
async function askRoute(p) {
  const R = S.routing;
  const about = check.text.trim() ? JSON.stringify([check.text, p, R.country, R.domainStrategy]) : '';
  if (about === check.asked) return;
  check.asked = about;
  const answer = about ? await run(() => api.checkRoute(check.text, p.id)) : null;
  if (about !== check.asked) return; // typed on in the meantime
  check.answer = answer || null;
  check.bad = Boolean(about) && answer === null;
  render();
}
const askSoon = debounce(() => askRoute(editing()), 250);

function answerText(p, a) {
  if (a.by === 'rule') { const r = p.rules.find((x) => x.id === a.id); return t('rt_by_rule', { name: isolated(r ? ruleText(r).title : '') }); }
  return t(`rt_by_${a.by}`, { country: S.routing.country ? countryName(S.routing.country) : '' });
}

function checker(p) {
  if (check.asked) askRoute(p); // the rules may have changed since
  const a = check.answer;
  const note = a && (a.apps || a.byIp) ? t(a.apps ? 'rt_by_apps' : 'rt_by_ip') : '';
  return h('div', { class: 'rt-check' },
    h('label', { class: 'search' }, icon('search', 16), h('input', { type: 'search', value: check.text, placeholder: t('rt_check'), 'aria-label': t('rt_check'), 'data-keep': 'rt-check', dir: 'auto', spellcheck: 'false',
      onInput: (e) => { check.text = e.target.value; askSoon(); } })),
    h('div', { class: 'rt-answer', 'aria-live': 'polite' }, a ? [routeWord(a.route), h('span', { title: note }, answerText(p, a), note ? h('small', null, note) : null)]
      : check.bad ? h('span', null, t('rt_check_bad')) : null));
}

export function renderRouting() {
  const R = S.routing;
  const p = editing();
  const strategy = (id, cap, core, values, value, label, save) => h('div', { class: 'switch-row' },
    h('div', { class: 'txt' }, h('span', { id: `${id}-cap` }, cap), h('span', null, core)),
    h('div', { style: { width: '280px', flex: '0 0 auto' } }, select(values.map((v) => ({ value: v, label: label(v) })), value, save, { id: `${id}-sel`, 'aria-labelledby': `${id}-cap` })));
  return h('div', { class: 'page', 'data-scroll': 'page-routing' },
    h('div', { class: 'page-head' },
      h('div', null, h('h1', null, t('routing_title')), h('p', null, t('routing_help'))),
      button(t('rule_new'), { variant: 'primary', icon: 'plus', onClick: () => editRule(p, null) })),
    h('section', { class: 'card rt-card' },
      h('div', { class: 'rt-top' },
        h('div', { class: 'tabs' }, R.profiles.map((x) => h('button', { type: 'button', class: 'tab', 'aria-pressed': String(x.id === p.id), 'data-key': x.id, onClick: () => { ui.routingEdit = x.id; render(); } },
          x.id === R.activeId ? h('span', { class: 'rt-dot', title: t('inUse') }) : null, h('span', { class: 'rt-name' }, profileName(x)))),
        h('button', { type: 'button', class: 'tab tab-add', title: t('rt_newProfile'), 'aria-label': t('rt_newProfile'), onClick: () => nameDialog(t('rt_newProfile'), t('rt_newProfileName'), t('add'), (name) => addProfile('bypass-local', name)) }, icon('plus', 15))),
        h('div', { class: 'row', style: { flexWrap: 'nowrap' } },
          p.source ? h('span', { class: 'pill soft' }, t('rt_fromPanel')) : null,
          p.id === R.activeId ? h('span', { class: 'rt-inuse' }, icon('check', 15), t('inUse')) : button(t('rt_use'), { size: 'sm', onClick: () => run(() => api.setRouting({ activeId: p.id })) }),
          h('button', { type: 'button', class: 'icon-btn', title: t('tools'), 'aria-label': t('tools'), 'aria-haspopup': 'menu', onClick: (e) => profileMenu(e, p) }, icon('more', 18)))),
      checker(p),
      h('div', { class: 'rt-list' },
        h('div', { class: 'rt-cap' }, t('customRules')),
        p.rules.length ? p.rules.map((r, i) => ruleRow(p, r, i)) : h('div', { class: 'rt-none' }, t('noRules')),
        h('div', { class: 'rt-cap', 'data-key': 'after' }, t('rt_after')),
        fixedRows(p))),
    h('details', { class: 'card rt-adv' }, h('summary', null, t('set_advanced')),
      strategy('ds', t('domainStrategy'), 'Xray', ['AsIs', 'IPIfNonMatch', 'IPOnDemand'], R.domainStrategy, (v) => t(`ds_${v}`), (v) => run(() => api.setRouting({ domainStrategy: v }))),
      strategy('sbds', t('sbDomainStrategy'), 'sing-box', ['', 'prefer_ipv4', 'prefer_ipv6', 'ipv4_only', 'ipv6_only'], R.singboxStrategy, (v) => v || t('rt_default'), (v) => run(() => api.setRouting({ singboxStrategy: v })))));
}
