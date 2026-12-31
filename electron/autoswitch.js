'use strict';
// The server in use has stopped answering: find another one that works, and move to it.
//  - The other servers of the same subscription are measured, the ones that were quick last time
//    first. The lost server is measured with them: if it answers there, only the connection is stuck,
//    and Best connects to it again when that does not pass by itself.
//  - Nothing answers (usually this computer has no internet): Best stays where it is and looks
//    again later, less and less often.
// main.js decides when to look (never away from a server the user has just chosen) and measures.

const EventEmitter = require('events');
const { isWindowsVpn } = require('../src/core/util');

const WAVE = 48; // servers measured at a time
const WAVES = 4; // … before giving up for now
const GRACE_MS = 1200; // after the first answer, for a quicker server to show up
const AGAIN_MS = [20000, 60000, 180000, 300000];
const LEFT_MS = 300000; // a server Best has just left is not tried again for so long (unless there is no other)

/** Servers Best may move to from `current` on its own, the likeliest first. */
function candidates(servers, current, isInsecure, left = new Map(), now = Date.now()) {
  const others = servers
    .filter((s) => s.id !== current.id && (s.subId || '') === (current.subId || '') && s.protocol !== 'group' && !isWindowsVpn(s))
    .filter((s) => s.protocol !== 'custom' || (s.managedInbounds && s.core !== 'sing-box')) // others cannot be measured
    .filter((s) => !isInsecure(s));
  const fresh = others.filter((s) => !(now - left.get(s.id) < LEFT_MS));
  const rank = (s) => (s.delay > 0 ? s.delay : s.delay === undefined ? 1e6 : 1e7); // measured, never measured, failed
  return (fresh.length ? fresh : others).sort((a, b) => rank(a) - rank(b));
}

class AutoSwitch extends EventEmitter {
  /**
   * current(): the server in use, or null.   list(left): see candidates().
   * test(servers, run, onResult): measures them; onResult(server, ms or -1). run.cancelled stops it.
   * go(server): connects to it; false when it could not be started.
   * Events: 'looking', 'none' (once per search), 'alive' (the server in use answers after all), 'moved' (from, to).
   */
  constructor({ current, list, test, go }) {
    super();
    Object.assign(this, { current, list, test, go });
    this.left = new Map();
    this.run = null;
  }

  look() {
    if (this.run) return;
    this.run = { cancelled: false, round: 0 };
    this.emit('looking');
    this.attempt(this.run).catch(() => this.cancel());
  }

  /** The server answers again, or the user disconnected or chose a server. */
  cancel() {
    if (!this.run) return;
    this.run.cancelled = true;
    clearTimeout(this.timer);
    this.run = null;
  }

  async attempt(run) {
    const from = this.current();
    if (!from) { this.cancel(); return; }
    const working = await this.search(run, from);
    if (!working && !run.cancelled) {
      this.emit('alive');
      if (run.round) await this.go(from);
    }
    for (const to of (working || []).slice(0, 3)) {
      if (run.cancelled) return;
      if (!(await this.go(to))) continue;
      this.left.set(from.id, Date.now());
      if (this.run === run) this.run = null;
      this.emit('moved', from, to);
      return;
    }
    if (run.cancelled) return;
    if (working && !run.round) this.emit('none');
    this.timer = setTimeout(() => this.attempt(run).catch(() => this.cancel()), AGAIN_MS[Math.min(run.round++, AGAIN_MS.length - 1)]);
  }

  /** The servers that answer, the quickest first; null when the server in use answers too. */
  async search(run, from) {
    const all = this.list(this.left);
    for (let i = 0; i < WAVES && i * WAVE < all.length && !run.cancelled; i++) {
      const found = await this.wave(run, [from, ...all.slice(i * WAVE, (i + 1) * WAVE)]);
      if (found.some((x) => x.server.id === from.id)) return null;
      if (found.length) return found.sort((a, b) => a.ms - b.ms).map((x) => x.server);
    }
    return [];
  }

  /** Measures one lot; done shortly after the first answer, without waiting for the dead ones. */
  async wave(run, servers) {
    const part = { get cancelled() { return run.cancelled || this.done; }, done: false };
    const found = [];
    let timer;
    await new Promise((resolve) => {
      this.test(servers, part, (server, ms) => {
        if (ms < 0) return;
        found.push({ server, ms });
        if (!timer) timer = setTimeout(resolve, GRACE_MS);
      }).catch(() => {}).then(resolve);
    });
    clearTimeout(timer);
    part.done = true;
    return found;
  }
}

module.exports = { AutoSwitch, candidates, AGAIN_MS, GRACE_MS, LEFT_MS, WAVE };
