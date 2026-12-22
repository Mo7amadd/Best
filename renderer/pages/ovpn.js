// OpenVPN in the interface: asking for the user name and password, and dropping files on the window.

import { h, icon, modal, field, toast } from '../dom.js';
import { t } from '../i18n.js';
import { api, serverName } from '../app.js';

/** Does this server still need something from the user before it can connect? */
export const needsLogin = (s) => Boolean(s && s.ovpn && (s.ovpn.missing.login || s.ovpn.missing.keyPassword));

/** Ask for the user name and password (and the password of the client key). Resolves true once they are saved. */
export function askLogin(server) {
  return new Promise((resolve) => {
    let saved = false;
    let dialog = null;
    const input = (type, label, value = '') => h('input', {
      class: 'input', type, value, dir: 'ltr', spellcheck: 'false', autocomplete: 'off', 'aria-label': label,
      onKeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } },
    });
    const { missing, username } = server.ovpn;
    // Asked again after the server refused: it wants a login even when its file does not say so.
    const login = server.ovpn.login || !missing.keyPassword;
    const user = login ? input('text', t('f_username'), username) : null;
    const pass = login ? input('password', t('f_password')) : null;
    const keyPass = missing.keyPassword ? input('password', t('ovpn_keyPassword')) : null;
    const err = h('div', { class: 'field-warn', hidden: true });
    const submit = async () => {
      const empty = [user, pass, keyPass].find((x) => x && !x.value);
      if (empty) { empty.focus(); return; }
      try {
        await api.loginServer(server.id, { username: user && user.value, password: pass && pass.value, keyPassword: keyPass && keyPass.value });
        saved = true;
        dialog.close();
      } catch (e) {
        err.replaceChildren(icon('alert', 14), h('span', null, /OVPN_KEY_PASSWORD/.test(e.message) ? t('OVPN_KEY_PASSWORD') : t('error', { d: e.message })));
        err.hidden = false;
      }
    };
    dialog = modal({
      title: t('ovpn_login'),
      body: h('div', { class: 'stack ovpn-login' },
        h('p', { class: 'muted' }, t('ovpn_login_d', { name: serverName(server) })),
        user && field(t('f_username'), user), pass && field(t('f_password'), pass), keyPass && field(t('ovpn_keyPassword'), keyPass), err),
      actions: [
        { label: t('cancel'), onClick: (close) => close() },
        { label: t('save'), variant: 'primary', onClick: submit },
      ],
      onClose: () => resolve(saved),
    });
    const first = [user, pass, keyPass].find((x) => x && !x.value);
    if (first) first.focus();
  });
}

/** Config files dropped anywhere on the window: `add(promise)` shows the result of each one. */
export function acceptDroppedFiles(add) {
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  const hint = h('div', { class: 'drop-hint', hidden: true }, icon('file', 22), h('span', null));
  document.body.append(hint);
  document.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    hint.lastChild.textContent = t('drop_hint');
    hint.hidden = false;
  });
  document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) hint.hidden = true; });
  document.addEventListener('drop', async (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    hint.hidden = true;
    const files = [...e.dataTransfer.files];
    // An .ovpn may be dropped together with its certificates: those are read by the .ovpn itself.
    const configs = files.filter((f) => /\.(ovpn|conf|json|txt)$/i.test(f.name));
    if (!configs.length) { toast(t('FILE_NOT_CONFIG'), 'warning'); return; }
    for (const f of configs.slice(0, 20)) await add(api.dropConfigFile(f));
  });
}
