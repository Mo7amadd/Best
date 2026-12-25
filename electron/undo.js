'use strict';

/**
 * Bring deleted servers back to where they were. `before`: the list as it was, `now`: the list
 * today (it may have changed meanwhile). A server that is there again is not added twice.
 */
function restoreRemoved(before, removed, now) {
  const out = [...now];
  const back = new Set(removed);
  before.forEach((s, i) => {
    if (!back.has(s.id) || out.some((x) => x.id === s.id)) return;
    // behind the nearest one above it that is still there
    let at = 0;
    for (let k = i - 1; k >= 0 && !at; k--) at = out.findIndex((x) => x.id === before[k].id) + 1;
    out.splice(at, 0, s);
  });
  return out;
}

module.exports = { restoreRemoved };
