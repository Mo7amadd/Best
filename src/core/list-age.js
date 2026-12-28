'use strict';
// The rule lists (GeoIP, GeoSite, country lists) come out up to twice a day. Best renews them by
// itself, but not that often: a week's difference is enough and keeps the downloads small.

const DAY = 86400000;
const RENEW_DAYS = 7;
const LATE_DAYS = 21; // still not renewed after this long: shown like any other update

/** "202612050636" → its day; NaN for anything else. */
function dayOf(tag) {
  const m = /^(20\d\d)(\d\d)(\d\d)/.exec(String(tag || ''));
  return m ? Date.UTC(m[1], m[2] - 1, m[3]) : NaN;
}

/** { due, late } for an installed list and the newest one ('bundled' = the copy that came with Best). */
function listAge(current, latest) {
  const days = (dayOf(latest) - dayOf(current)) / DAY;
  if (Number.isNaN(days)) return { due: true, late: false };
  return { due: days >= RENEW_DAYS, late: days >= LATE_DAYS };
}

module.exports = { listAge };
