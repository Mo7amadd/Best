'use strict';
// How much went through each server on each day, for the Usage view of the Connections page.
// Kept on this computer only (encrypted like the servers, not part of a backup), one entry per
// server and day, for the last year of days with traffic.

const MAX_DAYS = 366;

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const amount = (n) => Number.isFinite(n) && n >= 0;

class UsageLog {
  constructor(saved = {}, now = () => new Date()) {
    this.now = now;
    this.dirty = false;
    this.days = {}; // 'YYYY-MM-DD' (local) → { server id: [up, down] } in bytes
    this.names = {}; // server id → its name, also after the server is gone
    for (const [day, list] of Object.entries((saved && saved.days) || {})) {
      if (!/^\d{4}-\d\d-\d\d$/.test(day) || !list || typeof list !== 'object') continue;
      const good = Object.entries(list).filter(([, v]) => Array.isArray(v) && amount(v[0]) && amount(v[1]));
      if (good.length) this.days[day] = Object.fromEntries(good.map(([id, v]) => [id, [v[0], v[1]]]));
    }
    for (const [id, name] of Object.entries((saved && saved.names) || {})) if (typeof name === 'string') this.names[id] = name;
  }

  add(server, up, down) {
    const key = dayKey(this.now());
    if (!this.days[key]) { this.days[key] = {}; this.prune(); }
    const day = this.days[key];
    if (!day[server.id]) day[server.id] = [0, 0];
    day[server.id][0] += up;
    day[server.id][1] += down;
    if (server.remark) this.names[server.id] = server.remark;
    this.dirty = true;
  }

  /** By number of days, not by date: a computer whose clock was wrong for a while loses nothing. */
  prune() {
    const old = Object.keys(this.days).sort().slice(0, -MAX_DAYS);
    if (!old.length) return;
    for (const day of old) delete this.days[day];
    const used = new Set(Object.values(this.days).flatMap((day) => Object.keys(day)));
    for (const id of Object.keys(this.names)) if (!used.has(id)) delete this.names[id];
  }

  clear() {
    this.days = {};
    this.names = {};
    this.dirty = true;
  }

  toJSON() { return { days: this.days, names: this.names }; }
}

module.exports = { UsageLog, dayKey, MAX_DAYS };
