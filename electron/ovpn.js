'use strict';
// OpenVPN on the desktop: the files next to an .ovpn, a client key with its own password, and
// waiting until the tunnel is really up. Reading the file itself is in src/core/ovpn.js.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { keyIsLocked } = require('../src/core/ovpn');

const MAX_FILE = 256 * 1024;
const FIRST_ADDRESS_MS = 25000;
const NEXT_ADDRESS_MS = 15000;

/** Reads a file of the same folder as the .ovpn by its bare name (ca.crt, ta.key…); null when there is none. */
function besideFile(ovpnPath) {
  const dir = path.dirname(ovpnPath);
  return (name) => {
    if (!name || name !== path.basename(name)) return null;
    const file = path.join(dir, name);
    try { return fs.statSync(file).size <= MAX_FILE ? fs.readFileSync(file, 'utf8') : null; } catch { return null; }
  };
}

/** `server` with the user's answers: the user name and password, and the client key opened with its password. */
function withLogin(server, { username, password, keyPassword } = {}) {
  const out = { ...server };
  // Some servers ask for a login although their file does not say so: remember that they do.
  if (server.ovpn.login || username) Object.assign(out, { username, password, ovpn: { ...server.ovpn, login: true } });
  if (keyIsLocked(server.ovpn.key)) {
    let key;
    try {
      key = crypto.createPrivateKey({ key: server.ovpn.key, format: 'pem', passphrase: String(keyPassword || '') });
    } catch { throw new Error('OVPN_KEY_PASSWORD'); }
    out.ovpn = { ...out.ovpn, key: key.export({ type: 'pkcs8', format: 'pem' }) };
  }
  return out;
}

/**
 * Follow the log of a core that runs one OpenVPN server. Resolves when the tunnel is up; rejects
 * with OVPN_AUTH_FAILED, OVPN_REFUSED:reason, OVPN_NO_ANSWER, or CANCELLED when the core was stopped.
 */
function tunnelUp(proc, addresses) {
  return new Promise((resolve, reject) => {
    const end = (fn, value) => {
      clearTimeout(timer);
      proc.off('line', onLine);
      proc.off('exit', onExit);
      fn(value);
    };
    const onLine = (text) => {
      if (/openvpn-client\[proxy\]: tunnel established/.test(text)) { end(resolve); return; }
      const [, reason] = /openvpn-client\[proxy\]: client terminated: (.*)/.exec(text) || [];
      if (reason) end(reject, new Error(/authentication failed/i.test(reason) ? 'OVPN_AUTH_FAILED' : `OVPN_REFUSED:${reason}`));
    };
    const onExit = () => end(reject, new Error('CANCELLED'));
    const timer = setTimeout(() => end(reject, new Error('OVPN_NO_ANSWER')), FIRST_ADDRESS_MS + NEXT_ADDRESS_MS * Math.min(addresses - 1, 3));
    proc.on('line', onLine);
    proc.on('exit', onExit);
  });
}

module.exports = { besideFile, withLogin, tunnelUp };
