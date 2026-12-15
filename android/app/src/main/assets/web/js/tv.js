// Remote control (Android TV, or a keyboard on a phone): the arrow keys move the focus to the
// nearest control in that direction, and OK / Enter presses it. Touch never sends arrow keys, so
// on a phone nothing changes. An open sheet keeps the focus inside it.

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
const DIRS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

function shown(el) {
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  const st = getComputedStyle(el);
  return st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0.05;
}

/** Where the focus may go: the open sheet, or else the page and its bars. */
function scope() {
  const sheets = document.querySelectorAll('.sheet');
  return sheets.length ? sheets[sheets.length - 1] : document.getElementById('app') || document.body;
}

/**
 * The control next to `from` in direction `dir`: first the nearest band of controls on that side
 * (the next row going up or down), then, inside it, the one most in line with `from`.
 */
function nearest(from, dir, list) {
  const found = [];
  for (const el of list) {
    const r = el.getBoundingClientRect();
    let main;
    let cross;
    if (dir === 'down') { main = r.top - from.bottom; cross = Math.max(0, r.left - from.right, from.left - r.right); }
    else if (dir === 'up') { main = from.top - r.bottom; cross = Math.max(0, r.left - from.right, from.left - r.right); }
    else if (dir === 'right') { main = r.left - from.right; cross = Math.max(0, r.top - from.bottom, from.top - r.bottom); }
    else { main = from.left - r.right; cross = Math.max(0, r.top - from.bottom, from.top - r.bottom); }
    if (main < -6) continue; // not on that side
    // Sideways only within the same row: nothing there, nothing happens (no jump to another part).
    if ((dir === 'left' || dir === 'right') && cross > 24) continue;
    const center = dir === 'up' || dir === 'down'
      ? Math.abs((r.left + r.right) / 2 - (from.left + from.right) / 2)
      : Math.abs((r.top + r.bottom) / 2 - (from.top + from.bottom) / 2);
    found.push({ el, main: Math.max(0, main), cross, center });
  }
  if (!found.length) return null;
  const first = Math.min(...found.map((f) => f.main));
  const band = found.filter((f) => f.main <= first + 24);
  band.sort((a, b) => a.cross - b.cross || a.center - b.center || a.main - b.main);
  return band[0].el;
}

export function startRemote() {
  document.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const cur = document.activeElement;
    // OK on a control that is not a button by itself (role="button" …): pressed like a tap.
    if ((e.key === 'Enter' || e.key === ' ') && cur && cur.matches('[tabindex]:not(button):not(input):not(select):not(textarea):not(a)')) {
      e.preventDefault();
      cur.click();
      return;
    }
    const dir = DIRS[e.key];
    if (!dir) return;
    // Text fields keep left / right (and a text area up / down too) for the caret.
    if (cur && cur.tagName === 'TEXTAREA') return;
    if (cur && cur.tagName === 'INPUT' && (dir === 'left' || dir === 'right') && cur.type !== 'checkbox' && cur.type !== 'radio') return;
    const area = scope();
    const list = [...area.querySelectorAll(FOCUSABLE)].filter((el) => el !== cur && shown(el));
    if (!list.length) return;
    const inside = cur && cur !== document.body && area.contains(cur);
    // Nothing focused yet: start from the edge the key points away from (down = from the top).
    const w = innerWidth;
    const h = innerHeight;
    const edge = { down: { top: -1, bottom: 0, left: 0, right: w }, up: { top: h, bottom: h + 1, left: 0, right: w },
      right: { left: -1, right: 0, top: 0, bottom: h }, left: { left: w, right: w + 1, top: 0, bottom: h } }[dir];
    const next = nearest(inside ? cur.getBoundingClientRect() : edge, dir, list);
    if (!next) return;
    e.preventDefault();
    next.focus({ preventScroll: true });
    // In the middle of a list, so the floating bars never cover the focused row.
    next.scrollIntoView({ block: 'center', inline: 'nearest' });
  }, true);
}
