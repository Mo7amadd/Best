// The form of one routing rule: what it is about (sites, programs, countries, or the exact
// conditions) and where that goes.

import { h, icon, button, segmented, select, drawer, field, input, mount } from '../dom.js';
import { t, num, IS_MAC } from '../i18n.js';
import { S, api, run, flagOf, countryList } from '../app.js';
import { placesOf } from '../site-rules.js';

const PROTOCOLS = ['http', 'tls', 'quic', 'bittorrent'];
const EMPTY = { domain: [], ip: [], port: [], process: [], network: '', protocol: [] };
const POPULAR = [
  ['YouTube', ['youtube.com', 'googlevideo.com', 'ytimg.com', 'youtu.be']], ['Instagram', ['instagram.com', 'cdninstagram.com']],
  ['WhatsApp', ['whatsapp.com', 'whatsapp.net']], ['X', ['x.com', 'twitter.com', 'twimg.com', 't.co']],
  ['Netflix', ['netflix.com', 'nflxvideo.net', 'nflximg.net']], ['Spotify', ['spotify.com', 'scdn.co', 'spotifycdn.com']],
  ['ChatGPT', ['chatgpt.com', 'openai.com', 'oaistatic.com']], ['Steam', ['steampowered.com', 'steamcommunity.com', 'steamstatic.com']],
];

export const OUT_ICONS = { proxy: 'shield', direct: 'globe', block: 'ban' };
export const plainValue = (v) => v.replace(/^(domain|full):/, '');

const has = (list, x) => list.some((y) => y.toLowerCase() === x.toLowerCase());
const without = (list, gone) => list.filter((x) => !has(gone, x));
const joined = (list, more) => [...list, ...without(more, list)];

/** The part of the form a rule opens in: the plain ones hold one kind of condition only. */
function partOf(r) {
  if ((r.country || []).length) return 'country';
  const used = Object.keys(EMPTY).filter((k) => r[k].length);
  if (!used.length) return 'site';
  if (used.length > 1) return 'adv';
  return { domain: 'site', ip: 'site', process: 'app' }[used[0]] || 'adv';
}

/** `save(rules)` stores the profile's rules and resolves to the ones really kept. */
export function openRuleEditor(profile, rule, save) {
  const old = { ...EMPTY, ...rule };
  let kind = partOf(old);
  let { outbound = 'proxy', remark = '' } = old;
  let error = '';
  let typed = '';
  let places = kind === 'site' ? [...old.domain, ...old.ip] : [];
  let files = kind === 'app' ? [...old.process] : [];
  let countries = [...(old.country || [])];
  const adv = Object.fromEntries(Object.keys(EMPTY).map((k) => [k, old[k]]));
  let apps = null; let find = '';

  const d = drawer({ title: rule ? t('rule_edit') : t('rule_new'), width: 560 });
  const body = h('div', { class: 'rt-form' });
  const isIp = (v) => /^geoip:/i.test(v) || (/^[0-9a-f.:]+(\/\d+)?$/i.test(v) && /^\d+\.|:/.test(v));
  const split = () => ({ domain: places.filter((v) => !isIp(v)), ip: places.filter(isIp) });
  const chip = (label, onRemove, flag) => h('span', { class: 'rt-chip' }, flag ? h('span', { class: 'rt-flag' }, flag) : null, h('bdi', null, label),
    h('button', { type: 'button', title: t('delete'), 'aria-label': `${t('delete')}: ${label}`, onClick: onRemove }, icon('close', 11)));

  // ---- sites
  const takeTyped = () => {
    const { domain, ip, bad } = placesOf(typed);
    places = joined(places, [...domain, ...ip]);
    typed = bad.join(' ');
    error = bad.length ? t('rt_badSite') : '';
    paint();
    return !bad.length;
  };
  const popularOn = (list) => list.every((x) => has(places, `domain:${x}`));
  const sites = () => [
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, t('rt_site')),
      h('div', { class: 'row', style: { flexWrap: 'nowrap' } },
        h('input', { class: 'input grow', dir: 'ltr', placeholder: 'youtube.com', value: typed, spellcheck: 'false', autocomplete: 'off', 'aria-label': t('rt_site'),
          onInput: (e) => { typed = e.target.value; }, onKeydown: (e) => { if (e.key === 'Enter' && typed.trim()) { e.preventDefault(); takeTyped(); } } }),
        button(t('add'), { onClick: () => { if (typed.trim()) takeTyped(); } }))),
    places.length ? h('div', { class: 'rt-chips' }, places.map((v) => chip(plainValue(v), () => { places = places.filter((x) => x !== v); paint(); }))) : null,
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, t('rt_popular')),
      h('div', { class: 'rt-chips' }, POPULAR.map(([name, list]) => h('button', {
        type: 'button', class: 'ed-proto', 'aria-pressed': String(popularOn(list)),
        onClick: () => { const values = list.map((x) => `domain:${x}`); places = popularOn(list) ? without(places, values) : joined(places, values); error = ''; paint(); },
      }, name)))),
  ];

  // ---- programs
  const isOn = (p) => p.files.some((f) => has(files, f));
  const loadApps = async () => {
    apps = [];
    const list = await run(() => api.listPrograms()) || [];
    // Files of the rule that belong to no program of the list stay, on top.
    const lost = files.filter((f) => !list.some((p) => has(p.files, f))).map((f) => ({ name: f, files: [f], icon: '', known: true, parts: true }));
    apps = [...lost, ...list];
    apps.ready = true;
    paint();
  };
  const pickApp = async (p) => {
    error = '';
    if (isOn(p)) { files = without(files, p.files); paint(); return; }
    files = joined(files, p.files);
    paint();
    // A program that is not open: the other files that belong to it.
    if (p.window || p.parts) return;
    p.parts = true;
    const more = await run(() => api.programParts(p.files[0])) || [];
    p.files = joined(p.files, more);
    if (isOn(p)) files = joined(files, p.files);
    paint();
  };
  const chooseFile = async () => {
    const p = await run(() => api.pickProgram());
    if (!p) return;
    const same = apps.find((x) => has(x.files, p.files[0]));
    if (!same) apps.unshift({ ...p, parts: true });
    if (!same || !isOn(same)) pickApp(same || apps[0]);
  };
  const programs = () => {
    const q = find.trim().toLowerCase();
    const shown = apps.filter((p) => (q ? `${p.name} ${p.files.join(' ')}`.toLowerCase().includes(q) : p.known || isOn(p)));
    return [
      h('div', { class: 'row', style: { flexWrap: 'nowrap' } },
        h('label', { class: 'search conn-search' }, icon('search', 16),
          h('input', { type: 'search', value: find, placeholder: t('rt_apps_find'), 'aria-label': t('rt_apps_find'), onInput: (e) => { find = e.target.value; paint(); } })),
        button(t('rt_apps_file'), { onClick: chooseFile })),
      h('div', { class: 'rt-apps' }, shown.length ? shown.map((p) => h('button', {
        type: 'button', class: 'rt-app', 'aria-pressed': String(isOn(p)), 'data-key': p.files[0], title: `${p.name}\n${p.files.join(', ')}`, onClick: () => pickApp(p),
      }, p.icon ? h('img', { src: p.icon, alt: '' }) : icon('cpu', 22), h('span', null, h('bdi', null, p.name)), p.window ? h('small', null, t('rt_apps_open')) : null, isOn(p) ? h('i', null, icon('check', 12, 3)) : null))
        : h('div', { class: 'dim', 'data-key': 'none' }, t(apps.ready ? 'rt_apps_none' : 'rt_apps_loading'))),
      h('div', { class: 'field-help' }, t('rt_apps_help')),
    ];
  };

  // ---- countries
  const countryPart = () => {
    const all = countryList();
    return [
      countries.length ? h('div', { class: 'rt-chips' }, countries.map((cc) => chip((all.find((c) => c.code === cc) || { name: cc }).name, () => { countries = countries.filter((x) => x !== cc); paint(); }, flagOf(cc)))) : null,
      select([{ value: '', label: t(countries.length ? 'rt_country_more' : 'rt_country_pick') }, ...all.filter((c) => !countries.includes(c.code)).map((c) => ({ value: c.code, label: `${flagOf(c.code)}  ${c.name}`, search: `${c.code} ${c.en}` }))],
        '', (v) => { if (v) { countries = [...countries, v]; error = ''; paint(); } }, { 'aria-label': t('rt_kind_country'), 'data-key': `add-${countries.join()}` }),
      h('div', { class: 'field-help' }, t('rt_country_help')),
    ];
  };

  // ---- the exact conditions
  const list = (text) => text.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
  const area = (key, rows, placeholder) => {
    const ta = h('textarea', { class: 'input mono', dir: 'ltr', rows, spellcheck: 'false', placeholder, onInput: (e) => { adv[key] = list(e.target.value); } });
    ta.value = adv[key].join('\n');
    return ta;
  };
  const line = (key, placeholder) => input(adv[key].join(', '), (v) => { adv[key] = list(v); }, { class: 'input mono', dir: 'ltr', placeholder });
  const exact = () => [
    h('div', { class: 'field-help' }, t('rt_matchAll')),
    field(t('rt_domain'), area('domain', 4, 'example.com\nfull:a.example.com\nkeyword:bank\ngeosite:netflix')),
    field(t('rt_ip'), area('ip', 3, '10.0.0.0/8\n1.2.3.4\ngeoip:de')),
    h('div', { class: 'grid2' }, field(t('rt_port'), line('port', '443, 1000-2000')), field(t('rt_process'), line('process', IS_MAC ? 'Telegram' : 'Telegram.exe'))),
    h('div', { class: 'grid2' },
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, t('rt_network')),
        segmented([{ value: '', label: t('rt_any') }, { value: 'tcp', label: 'TCP' }, { value: 'udp', label: 'UDP' }], adv.network === 'tcp,udp' ? '' : adv.network, (v) => { adv.network = v; paint(); }, { small: true, label: t('rt_network') })),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, t('rt_protocol')),
        h('div', { class: 'rt-chips' }, PROTOCOLS.map((p) => h('button', { type: 'button', class: 'ed-proto', 'aria-pressed': String(adv.protocol.includes(p)),
          onClick: () => { adv.protocol = adv.protocol.includes(p) ? adv.protocol.filter((x) => x !== p) : [...adv.protocol, p]; paint(); } }, p === 'bittorrent' ? 'BitTorrent' : p.toUpperCase()))))),
  ];

  // ---- the whole form
  const showPart = (v) => {
    // The exact conditions go on from what was chosen in the plain part.
    if (v === 'adv' && kind === 'site' && places.length) Object.assign(adv, split());
    if (v === 'adv' && kind === 'app' && files.length) adv.process = files;
    kind = v; error = '';
    if (v === 'app' && !apps) loadApps();
    paint();
  };
  const autoName = () => {
    if (kind === 'app') {
      const names = (apps || []).filter(isOn).map((p) => p.name);
      return names.length > 2 ? t('rt_apps_more', { name: names[0], n: num(names.length - 1) }) : names.join(' + ');
    }
    if (kind !== 'site') return '';
    const chosen = POPULAR.filter(([, l]) => popularOn(l));
    const covered = chosen.flatMap(([, l]) => l.map((x) => `domain:${x}`));
    return places.length && !without(places, covered).length ? chosen.map(([name]) => name).join(', ') : '';
  };
  function paint() {
    const parts = { site: sites, app: programs, country: countryPart, adv: exact };
    mount(body,
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, t('rt_what')),
        segmented(['site', 'app', 'country', 'adv'].map((value) => ({ value, label: t(value === 'adv' ? 'set_advanced' : `rt_kind_${value}`) })), kind, showPart, { label: t('rt_what') })),
      h('div', { class: 'rt-part', 'data-key': kind }, parts[kind]()),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, t('rt_where')),
        h('div', { class: 'rt-outs' }, ['proxy', 'direct', 'block'].map((v) => h('button', { type: 'button', class: `rt-out out-${v}`, 'aria-pressed': String(outbound === v), onClick: () => { outbound = v; paint(); } },
          icon(OUT_ICONS[v], 18), h('b', null, t(`cn_${v}`)), h('span', null, t(`rt_out_${v}_d`)))))),
      field(t('rt_name'), input(remark, (v) => { remark = v; }, { maxlength: 80, placeholder: autoName(), 'data-key': 'name' })),
      error ? h('div', { class: 'ed-error', role: 'alert', 'data-key': 'error' }, icon('alert', 16), h('span', null, error)) : null);
  }

  /** The rule as conditions; a name and an address must not stand in one rule (both would have to match). */
  const conditions = () => {
    if (kind === 'app') return files.length ? [{ process: files }] : [];
    if (kind === 'country') return countries.length ? [{ ...(partOf(old) === 'country' ? old : {}), country: countries, domain: [], ip: [] }] : [];
    if (kind === 'adv') return Object.values(adv).some((v) => v.length) ? [adv] : [];
    return Object.entries(split()).filter(([, l]) => l.length).map(([k, l]) => ({ [k]: l }));
  };
  const submit = async () => {
    if (kind === 'site' && typed.trim() && !takeTyped()) return;
    const parts = conditions();
    const fail = () => { error = t('rule_invalid'); paint(); body.querySelector('.ed-error').scrollIntoView({ block: 'nearest' }); };
    if (!parts.length) { fail(); return; }
    const made = parts.map((c, i) => ({ ...EMPTY, ...c, id: rule && !i ? rule.id : undefined, enabled: rule ? rule.enabled : true, outbound, remark: remark.trim() || autoName() }));
    const rules = rule ? profile.rules.flatMap((r) => (r.id === rule.id ? made : [r])) : [...profile.rules, ...made];
    const kept = await save(rules);
    if (!kept) return;
    // Nothing usable in it: the profile goes back to what it was.
    if (kept.length < rules.length) { await save(profile.rules); fail(); return; }
    d.close();
  };

  if (kind === 'app') loadApps();
  paint();
  d.body.append(body);
  d.foot.append(button(t('cancel'), { variant: 'ghost', onClick: d.close }), h('span', { class: 'grow' }),
    button(rule ? t('save') : t('rt_addRule'), { variant: 'primary', icon: 'check', onClick: submit }));
}
