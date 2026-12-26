// Widths of the server table's columns. Every column takes a share of the window (so the table
// always fills it) but never gets narrower than its content needs. The user changes the shares by
// dragging the edge between two column names; only the shares are kept, so the table still follows
// the window.

// share: of the free width; min: px of the untouched table; least: px a drag may go down to
// (names and addresses are cut with "…", so those can give up more).
const COLS = {
  name: { share: 2.2, min: 170, least: 110 },
  address: { share: 1.2, min: 110, least: 80 },
  port: { share: 0.3, min: 56, least: 56 },
  protocol: { share: 1.7, min: 130, least: 80 },
  delay: { share: 0.7, min: 150, least: 150 },
  udp: { share: 0.4, min: 70, least: 70 },
  speed: { share: 0.5, min: 80, least: 80 },
};

const round = (n) => Math.round(n * 1000) / 1000;
const shareOf = (col, saved) => (saved && saved[col] > 0 ? saved[col] : COLS[col].share);

/** grid-template-columns for these columns; `numWidth` is the width of the row number column. */
export function columnTemplate(cols, saved, numWidth) {
  return cols.map((c) => (c === 'num' ? numWidth
    : `minmax(${saved && saved[c] > 0 ? COLS[c].least : COLS[c].min}px, ${shareOf(c, saved)}fr)`)).join(' ');
}

/**
 * Widths (px) after the edge behind column `i` moved by `dx`: the column grows and the ones after
 * it give the room (the nearest first), or it shrinks and the next one takes it. The columns
 * before it stay as they are, and so does the whole width.
 */
export function moveEdge(cols, widths, i, dx) {
  const out = widths.slice();
  const spare = (k) => Math.max(0, widths[k] - COLS[cols[k]].least);
  if (dx < 0) {
    const d = Math.min(-dx, spare(i));
    out[i] -= d;
    out[i + 1] += d;
    return out;
  }
  let left = dx;
  for (let k = i + 1; k < cols.length && left > 0; k++) {
    const d = Math.min(left, spare(k));
    out[k] -= d;
    left -= d;
  }
  out[i] += dx - left;
  return out;
}

/** The shares that give these widths. Together they weigh what they did, so a column shown later fits in. */
export function sharesOf(cols, widths, saved) {
  const px = widths.reduce((a, b) => a + b, 0);
  const total = cols.reduce((a, c) => a + shareOf(c, saved), 0);
  return { ...saved, ...Object.fromEntries(cols.map((c, k) => [c, round((widths[k] / px) * total)])) };
}
