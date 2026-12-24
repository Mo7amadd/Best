// Closing a sheet by pulling it down with a finger, so nobody has to reach for the × of a tall
// sheet: from its top part, or from anywhere on it while its content is at the very top.

const CLOSE_AT = 110; // px pulled: let go here and it closes
const FLICK = 0.55; // px per ms: a quick flick closes it sooner

let drag = null; // { sheet, x, y, by, on, last, at, speed }
let settling = 0; // the sheet is on its way back or out

const place = (sheet, y, move) => {
  const how = move ? 'transform .2s ease-out' : 'none';
  sheet.style.transition = how;
  sheet.style.transform = y ? `translateY(${y}px)` : '';
  const scrim = sheet.previousElementSibling;
  if (scrim) {
    scrim.style.transition = move ? 'opacity .2s ease-out' : 'none';
    scrim.style.opacity = y ? String(Math.max(0, 1 - y / sheet.offsetHeight)) : '';
  }
};

function start(e) {
  if (drag || settling || e.touches.length !== 1) return;
  const sheet = e.currentTarget;
  // Sliders and text boxes use the finger themselves; scrolled content scrolls back first.
  if (e.target.closest('input[type="range"], textarea, select')) return;
  for (let el = e.target; el && el !== sheet; el = el.parentElement) if (el.scrollTop > 0) return;
  const { clientX, clientY } = e.touches[0];
  drag = { sheet, x: clientX, y: clientY, by: 0, on: false, last: clientY, at: e.timeStamp, speed: 0 };
}

function move(e) {
  if (!drag) return;
  if (e.touches.length !== 1) return finish(false, null);
  const { clientX, clientY } = e.touches[0];
  const dy = clientY - drag.y;
  if (!drag.on) {
    if (Math.abs(dy) < 7 && Math.abs(clientX - drag.x) < 7) return;
    if (dy <= 0 || Math.abs(clientX - drag.x) > dy) { drag = null; return; } // scrolling, or sideways
    drag.on = true;
    drag.y = clientY; // follows the finger from here, without a jump
  }
  if (e.cancelable) e.preventDefault();
  const ms = e.timeStamp - drag.at;
  if (ms > 0) drag.speed = drag.speed * 0.4 + ((clientY - drag.last) / ms) * 0.6;
  drag.last = clientY;
  drag.at = e.timeStamp;
  drag.by = Math.max(0, clientY - drag.y);
  place(drag.sheet, drag.by, false);
}

function finish(may, close) {
  const d = drag;
  drag = null;
  if (!d || !d.on) return;
  const out = may && (d.by > Math.min(CLOSE_AT, d.sheet.offsetHeight * 0.4) || (d.by > 24 && d.speed > FLICK));
  settling = out ? d.sheet.offsetHeight : 0.01;
  place(d.sheet, out ? settling : 0, true);
  setTimeout(() => {
    settling = 0;
    if (out) close();
    else if (d.sheet.isConnected) { place(d.sheet, 0, false); d.sheet.style.transition = ''; }
  }, 200);
}

/** What the sheet needs: its handlers, and its place (a redraw in the middle of a pull keeps it). */
export function sheetDrag(close) {
  const y = drag && drag.on ? drag.by : settling;
  return {
    style: y ? { transform: `translateY(${y}px)`, transition: settling ? 'transform .2s ease-out' : 'none' } : null,
    onTouchstart: start,
    onTouchmove: move,
    onTouchend: (e) => finish(e.timeStamp - (drag ? drag.at : 0) < 120 || (drag && drag.by > CLOSE_AT), close),
    onTouchcancel: () => finish(false, null),
  };
}
