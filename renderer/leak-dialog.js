// The leak test's window: one plain verdict, then what was looked at (electron/leaktest.js).

import { h, icon, modal } from './dom.js';
import { t } from './i18n.js';
import { ui, api, run, flagOf, maskAddress } from './app.js';

const VERDICT = { safe: ['good', 'shield'], part: ['warn', 'shield'], leak: ['bad', 'alert'], unknown: ['warn', 'info'] };
const STATE = { ok: ['good', 'check'], bad: ['bad', 'close'], warn: ['warn', 'alert'], unknown: ['warn', 'info'] };

const address = (label, a) => (a ? h('span', null, h('span', { class: 'dim' }, `${label}: `), a.cc ? `${flagOf(a.cc)} ` : '', h('bdi', { dir: 'ltr', class: 'mono' }, ui.hideAddr ? maskAddress(a.ip) : a.ip)) : null);

function report(r) {
  const [tone, sign] = VERDICT[r.verdict];
  return [
    h('div', { class: `lt-verdict ${tone}` }, icon(sign, 26), h('div', null, h('b', null, t(`lt_v_${r.verdict}`)), h('span', null, t(`lt_v_${r.verdict}_d`)))),
    h('div', { class: 'lt-rows' }, r.rows.map((x) => h('div', { class: 'lt-row' },
      h('span', { class: `lt-sign ${STATE[x.state][0]}` }, icon(STATE[x.state][1], 16)),
      h('b', null, t(`lt_${x.id}`)),
      h('div', null, t(`lt_${x.text}`),
        x.id === 'ip' && r.exit ? h('div', { class: 'lt-ips' }, address(t('lt_seen'), r.exit), address(t('lt_own'), r.own)) : null)))),
    h('p', { class: 'dim' }, t('lt_foot')),
  ];
}

export function openLeakTest() {
  const body = h('div', { class: 'stack lt', 'aria-live': 'polite' });
  let open = true;
  const start = async () => {
    again.disabled = true;
    body.replaceChildren(h('div', { class: 'lt-wait' }, h('span', { class: 'spinner' }), t('lt_running')));
    const r = await run(() => api.leakTest());
    if (!open) return;
    again.disabled = false;
    body.replaceChildren(...(r ? report(r) : [h('p', { class: 'muted' }, t('lt_changed'))]));
  };
  const m = modal({
    title: t('lt_title'), wide: true, body, onClose: () => { open = false; },
    actions: [{ label: t('close'), onClick: (close) => close() }, { label: t('lt_again'), variant: 'primary', onClick: () => start() }],
  });
  const again = m.el.querySelector('.modal-actions .btn.primary');
  start();
}
