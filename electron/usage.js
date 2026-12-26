'use strict';
// How much went through each server on each day, for the Usage view of the Connections page.
// Kept on this computer only (encrypted like the servers, not part of a backup), one entry per
// server and day, for the last year of days with traffic. The hours are kept for two days only: they
// show when somebody was online.

const MAX_DAYS = 366;
const HOURS_MS = 48 * 3600e3;

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hourKey = (d) => `${dayKey(d)}T${pad(d.getHours())}`;
const amount = (n) => Number.isFinite(n) && n >= 0;

/** Only what is sound of { time: { server id: [up, down] } }. */
function readTimes(saved, pattern) {
  const out = {};
  for (const [time, list] of Object.entries(saved || {})) {
    if (!pattern.test(time) || !list || typeof list !== 'object') continue;
    const good = Object.entries(list).filter(([, v]) => Array.isArray(v) && amount(v[0]) && amount(v[1]));
    if (good.length) out[time] = Object.fromEntries(good.map(([id, v]) => [id, [v[0], v[1]]]));
  }
  return out;
}

class UsageLog {
  constructor(saved = {}, now = () => new Date()) {
    this.now = now;
    this.dirty = false;
    // local time → { server id: [up, down] } in bytes
    this.days = readTimes(saved && saved.days, /^\d{4}-\d\d-\d\d$/); // 'YYYY-MM-DD'
    this.hours = readTimes(saved && saved.hours, /^\d{4}-\d\d-\d\dT\d\d$/); // 'YYYY-MM-DDTHH'
    this.names = {}; // server id → its name, also after the server is gone
    for (const [id, name] of Object.entries((saved && saved.names) || {})) if (typeof name === 'string') this.names[id] = name;
    this.pruneHours();
  }

  add(server, up, down) {
    const now = this.now();
    const day = dayKey(now);
    const hour = hourKey(now);
    if (!this.days[day]) { this.days[day] = {}; this.prune(); }
    if (!this.hours[hour]) { this.hours[hour] = {}; this.pruneHours(); }
    for (const list of [this.days[day], this.hours[hour]]) {
      if (!list[server.id]) list[server.id] = [0, 0];
      list[server.id][0] += up;
      list[server.id][1] += down;
    }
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

  pruneHours() {
    const now = this.now();
    const [first, last] = [hourKey(new Date(now - HOURS_MS)), hourKey(now)];
    for (const hour of Object.keys(this.hours)) if (hour < first || hour > last) { delete this.hours[hour]; this.dirty = true; }
  }

  clear() {
    this.days = {};
    this.hours = {};
    this.names = {};
    this.dirty = true;
  }

  toJSON() { return { days: this.days, hours: this.hours, names: this.names }; }
}

module.exports = { UsageLog, dayKey, hourKey, MAX_DAYS };
