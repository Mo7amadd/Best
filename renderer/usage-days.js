// The numbers behind the Usage view: the stored days (electron/usage.js) put together into the
// last hours, days or months, and into a list of servers. No page parts here, so tests can load it.

export const HOURS = 24;
export const DAYS = 30;
export const MONTHS = 12;

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysAgo = (now, n) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n, 12);
const bucket = (key, date) => ({ key, date, up: 0, down: 0, servers: {} });

function add(to, servers) {
  for (const [id, [up, down]] of Object.entries(servers || {})) {
    to.up += up;
    to.down += down;
    const s = to.servers[id] || (to.servers[id] = { up: 0, down: 0 });
    s.up += up;
    s.down += down;
  }
}

/** The last hours, the oldest first. (An hour the clocks repeat in autumn is one hour here.) */
export function lastHours(hours, now, count = HOURS) {
  const out = [];
  for (let n = count - 1; n >= 0; n--) {
    const date = new Date(now - n * 3600e3);
    date.setMinutes(0, 0, 0);
    const b = bucket(`${dayKey(date)}T${pad(date.getHours())}`, date);
    if (out.length && out.at(-1).key === b.key) continue;
    add(b, hours[b.key]);
    out.push(b);
  }
  return out;
}

/** The last days, the oldest first, those without traffic too. */
export function lastDays(days, now, count = DAYS) {
  return Array.from({ length: count }, (_, i) => {
    const date = daysAgo(now, count - 1 - i);
    const b = bucket(dayKey(date), date);
    add(b, days[b.key]);
    return b;
  });
}

/** The last months of the calendar the language uses (Persian: Farvardin, …), the oldest first. */
export function lastMonths(days, now, lang, count = MONTHS) {
  const month = new Intl.DateTimeFormat(`en-u-ca-${lang === 'fa' ? 'persian' : 'gregory'}`, { year: 'numeric', month: 'numeric' });
  const out = [];
  for (let n = 0; ; n++) {
    const date = daysAgo(now, n);
    const key = month.format(date);
    if (!out.length || out[0].key !== key) {
      if (out.length === count) return out;
      out.unshift(bucket(key, date));
    }
    add(out[0], days[dayKey(date)]);
  }
}

export function sum(buckets) {
  const all = bucket('', null);
  for (const b of buckets) add(all, Object.fromEntries(Object.entries(b.servers).map(([id, s]) => [id, [s.up, s.down]])));
  return all;
}

/** The servers that moved the most first; those after `limit` together in one line (id ''). */
export function topServers(total, limit = 12) {
  const list = Object.entries(total.servers).map(([id, s]) => ({ id, ...s })).filter((s) => s.up + s.down > 0)
    .sort((a, b) => b.up + b.down - a.up - a.down);
  if (list.length <= limit) return list;
  const rest = { id: '', up: 0, down: 0 };
  for (const s of list.splice(limit - 1)) { rest.up += s.up; rest.down += s.down; }
  return [...list, rest];
}

/**
 * An SVG path through the values (one step of x each), smooth but honest: between two values it
 * never goes above the higher or below the lower one, so no peak appears that was not there.
 */
export function smoothPath(points) {
  const slope = points.slice(1).map((p, i) => (p.y - points[i].y) / (p.x - points[i].x));
  const at = points.map((_, i) => {
    const [a, b] = [slope[i - 1] ?? slope[i], slope[i] ?? slope[i - 1]];
    return a * b > 0 ? (2 * a * b) / (a + b) : 0;
  });
  const n = (v) => Math.round(v * 1000) / 1000;
  return points.map((p, i) => {
    if (!i) return `M${n(p.x)} ${n(p.y)}`;
    const o = points[i - 1];
    const third = (p.x - o.x) / 3;
    return `C${n(o.x + third)} ${n(o.y + third * at[i - 1])} ${n(p.x - third)} ${n(p.y - third * at[i])} ${n(p.x)} ${n(p.y)}`;
  }).join('');
}

/** The average of one direction, from the first hour, day or month with traffic on; 0 = too early to say. */
export function average(buckets, way) {
  const since = buckets.slice(Math.max(0, buckets.findIndex((b) => b.up + b.down > 0)));
  return since.length > 1 ? since.reduce((n, b) => n + b[way], 0) / since.length : 0;
}

/** A round top for the chart: 2, 3, 4, 5 … of the unit that fits (its half is short too). */
export function scaleTop(max) {
  let unit = 1024 ** 2; // no smaller than 2 MB
  while (max > unit * 800) unit *= 1024;
  return unit * [2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 30, 40, 50, 60, 80, 100, 120, 150, 200, 300, 400, 500, 600, 800].find((n) => max <= n * unit);
}
