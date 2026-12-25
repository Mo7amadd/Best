'use strict';
// Does the connected server answer? A core stays "running" when its server is dead, so Best asks:
//  - once after connecting,
//  - again when programs keep asking through the tunnel and nothing comes back,
//  - and every few seconds while there is no answer, until there is one.
// While everything works, nothing is sent.

const EventEmitter = require('events');

const SILENT_MS = 8000; // programs ask, nothing comes back
const AGAIN_MS = 15000; // between two questions
const REAL_TRAFFIC = 20000; // bytes in one second: more than a refused handshake brings

class ServerHealth extends EventEmitter {
  /** `ask`: a request through the tunnel; resolves to true when anything answered. */
  constructor(ask) {
    super();
    this.ask = ask;
    this.seq = 0;
    this.answers = ''; // 'yes' | 'no' | '' (not connected, or not known yet)
  }

  start() {
    this.stop();
    this.check();
  }

  stop() {
    this.seq++;
    clearTimeout(this.timer);
    this.askedAt = 0;
    this.silentSince = 0;
    this.set('');
  }

  set(answers) {
    if (answers === this.answers) return;
    const lost = this.answers === 'yes' && answers === 'no';
    this.answers = answers;
    this.emit('change', { answers, lost });
  }

  async check() {
    const seq = ++this.seq;
    clearTimeout(this.timer);
    this.askedAt = Date.now();
    const ok = await this.ask().catch(() => false);
    if (seq !== this.seq) return; // disconnected, another server, or asked again
    this.silentSince = 0;
    this.set(ok ? 'yes' : 'no');
    if (!ok) this.timer = setTimeout(() => this.check(), AGAIN_MS);
  }

  /** Once a second: tunnel bytes of that second, and whether programs opened connections in it. */
  traffic({ up = 0, down = 0, opened = false }) {
    if (!this.askedAt) return;
    if (down > REAL_TRAFFIC) { this.seq++; clearTimeout(this.timer); this.set('yes'); }
    if (down) this.silentSince = 0;
    else if ((up || opened) && !this.silentSince) this.silentSince = Date.now();
    const now = Date.now();
    if (this.answers === 'yes' && this.silentSince && now - this.silentSince >= SILENT_MS && now - this.askedAt >= AGAIN_MS) this.check();
  }
}

module.exports = { ServerHealth, SILENT_MS, AGAIN_MS };
