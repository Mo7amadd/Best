// OpenVPN files (.ovpn): adding one, asking for what the file leaves open (a certificate file next
// to it, the user name and password, the password of the client key), and saving the answers.
// Reading the file itself is the shared core's src/core/ovpn.js.

import { h, icon } from '../gen/dom.js';
import { t, errText } from './strings.js';
import { call } from './bridge.js';

const Core = globalThis.BestCore;

/** A core error ("OVPN_UNSUPPORTED:dev tap") as a sentence. */
function sentence(e) {
  const [code, ...detail] = String((e && (e.code || e.message)) || '').split(':');
  return errText(code, { d: detail.join(':').trim() });
}

/** What the user still has to give before this config can connect: { login, keyPassword }, or null. */
export function openQuestions(s) {
  if (!s || s.protocol !== 'openvpn') return null;
  const m = Core.ovpn.missingLogin(s);
  return m.login || m.keyPassword ? m : null;
}

export function createOvpn(ctx) {
  const { S, render, save, showToast, openSheet, closeSheet, nameOf } = ctx;

  /** Adds the config of a file; `files`: the texts of files it names, chosen by the user so far. */
  function add(text, name, files = {}) {
    let server;
    try {
      server = Core.links.normalizeServer(Core.ovpn.parseOvpn(text, { name, readFile: (f) => files[f] ?? null }));
    } catch (e) {
      const [, need] = /^OVPN_FILE_MISSING:(.+)$/.exec(String(e && e.message)) || [];
      if (need) return openSheet({ type: 'ovpnFile', text, name, files, need });
      return showToast(sentence(e), true);
    }
    // The same file again (its login may have been changed since).
    const key = (s) => Core.links.serverKey({ ...s, username: '' });
    if (S.servers.some((s) => s.protocol === 'openvpn' && key(s) === key(server))) { S.sheet = null; return showToast(t('alreadyAdded')); }
    S.servers.push(server);
    if (!S.servers.some((s) => s.id === S.ui.selected)) S.ui.selected = server.id;
    save('servers');
    save('ui');
    if (openQuestions(server)) return askLogin(server);
    S.sheet = null;
    showToast(t('added1'));
  }

  /** Asks for the login; `then` runs once it is saved. `again`: the server refused the one it has. */
  function askLogin(server, then = null, again = false) {
    const m = Core.ovpn.missingLogin(server);
    openSheet({ type: 'ovpnLogin', id: server.id, then, login: Boolean(server.ovpn.login) || again, keyPassword: m.keyPassword, d: { username: server.username || '', password: '', key: '' }, err: again ? errText('OVPN_AUTH_FAILED') : '' });
  }

  async function saveLogin(sh) {
    const i = S.servers.findIndex((s) => s.id === sh.id);
    if (i < 0) return closeSheet();
    const old = S.servers[i];
    sh.busy = true;
    render();
    try {
      const ovpn = { ...old.ovpn };
      if (sh.keyPassword) ovpn.key = await call('pem.unlock', { key: ovpn.key, password: sh.d.key });
      if (sh.login) ovpn.login = true; // some servers ask for one although their file does not say so
      S.servers[i] = Core.links.normalizeServer({ ...old, ...(sh.login ? { username: sh.d.username.trim(), password: sh.d.password } : {}), ovpn });
    } catch (e) {
      sh.busy = false;
      sh.err = sentence(e);
      return render();
    }
    save('servers');
    if (S.sheet === sh) S.sheet = null;
    render();
    if (sh.then) sh.then(); else showToast(t('ed_saved'));
  }

  async function chooseFile(sh) {
    try {
      const got = await call('pick.file', { named: true });
      if (got && got.text) add(sh.text, sh.name, { ...sh.files, [sh.need]: got.text });
    } catch (e) { showToast(errText(e.code), true); }
  }

  /** { title, body } of this module's sheets, or null. */
  function sheet(sh) {
    if (sh.type === 'ovpnFile') {
      return { title: t('ovpn_file'), body: [
        h('div', { class: 'note' }, icon('info', 18, 1.9), h('span', null, t('ovpn_file_d', { d: `\u2066${sh.need}\u2069` }))),
        h('button', { class: 'btn primary', onClick: () => chooseFile(sh) }, t('openFile')),
      ] };
    }
    if (sh.type !== 'ovpnLogin') return null;
    const s = S.servers.find((x) => x.id === sh.id);
    if (!s) return null;
    const ready = (!sh.login || (sh.d.username.trim() && sh.d.password)) && (!sh.keyPassword || sh.d.key) && !sh.busy;
    const input = (k, label, type) => h('div', { class: 'field' }, h('label', null, label),
      h('input', { type, class: 'ltr', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'go', value: sh.d[k], 'data-key': `ov-${k}`,
        onInput: (e) => { sh.d[k] = e.target.value; sh.err = ''; render(); },
        onKeyDown: (e) => { if (e.key === 'Enter' && ready) { e.preventDefault(); saveLogin(sh); } } }));
    return { title: t(sh.login ? 'ovpn_login' : 'ovpn_keyPassword'), body: [
      h('small', { class: 'upd-hint' }, t('ovpn_login_d', { name: nameOf(s) })),
      sh.err ? h('div', { class: 'note bad', role: 'alert' }, icon('alert', 18, 1.9), h('span', null, sh.err)) : null,
      sh.login ? input('username', t('f_username'), 'text') : null,
      sh.login ? input('password', t('f_password'), 'password') : null,
      sh.keyPassword ? input('key', t('ovpn_keyPassword'), 'password') : null,
      h('button', { class: 'btn primary', disabled: !ready, onClick: () => saveLogin(sh) }, sh.then ? t('ovpn_connect') : t('save')),
    ] };
  }

  return { add, askLogin, sheet };
}
