// Reordering by drag and drop (subscription cards, routing rules): the item goes before or after
// the one it is dropped on, by the half of it under the pointer (the first half in the reading
// direction: left in English, right in Persian; top for a vertical list). Only items of the same
// list (`group`) take each other.

let dragging = null; // { group, id }
let pressedOn = null; // where the mouse went down: a drag from a control is not a reorder

function clear() {
  document.querySelectorAll('.drop-before, .drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after', 'drop-x'));
}

/** 'grid': cards side by side go left / right, one under the other (a narrow window) up / down. */
function axisOf(el, axis) {
  if (axis !== 'grid') return axis;
  const parent = el.parentElement;
  return parent && el.offsetWidth > parent.clientWidth * 0.66 ? 'y' : 'x';
}

/** Is the pointer in the second half of `el` (so the item goes after it)? */
function afterHalf(e, el, axis) {
  const b = el.getBoundingClientRect();
  if (axisOf(el, axis) === 'y') return e.clientY > b.top + b.height / 2;
  const rtl = getComputedStyle(el).direction === 'rtl';
  const pastMiddle = e.clientX > b.left + b.width / 2;
  return rtl ? !pastMiddle : pastMiddle;
}

/**
 * Props for h() that make an element draggable within `group`. `onMove(fromId, toId, after)` is
 * called on a drop on another item of the same group. `axis`: 'y' for a list, 'x' for cards in rows.
 */
export function sortable({ group, id, axis = 'y', onMove }) {
  return {
    draggable: 'true',
    onPointerdown: (e) => { pressedOn = e.target; },
    onDragstart: (e) => {
      // a drag that starts on a button, a switch, a link or a text field is not a reorder
      const from = pressedOn && pressedOn.closest ? pressedOn : null;
      pressedOn = null;
      // (the dragged item may itself be a button, as a tab: only a control inside it counts)
      const ctl = from && from.closest('button, input, select, textarea, a, [role="switch"]');
      if (ctl && ctl !== e.currentTarget && e.currentTarget.contains(ctl)) { e.preventDefault(); return; }
      dragging = { group, id };
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(id));
      e.currentTarget.classList.add('dragging');
    },
    onDragend: (e) => { e.currentTarget.classList.remove('dragging'); clear(); dragging = null; },
    onDragover: (e) => {
      if (!dragging || dragging.group !== group || dragging.id === id) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const after = afterHalf(e, e.currentTarget, axis);
      e.currentTarget.classList.toggle('drop-after', after);
      e.currentTarget.classList.toggle('drop-before', !after);
      e.currentTarget.classList.toggle('drop-x', axisOf(e.currentTarget, axis) === 'x');
    },
    onDragleave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.classList.remove('drop-before', 'drop-after'); },
    onDrop: (e) => {
      if (!dragging || dragging.group !== group || dragging.id === id) return;
      e.preventDefault();
      const after = afterHalf(e, e.currentTarget, axis);
      const from = dragging.id;
      clear();
      dragging = null;
      onMove(from, id, after);
    },
  };
}

/** `list` with the item `fromId` moved before or after `toId` (by `key`). */
export function moved(list, fromId, toId, after, key = (x) => x.id) {
  const out = list.slice();
  const i = out.findIndex((x) => key(x) === fromId);
  if (i < 0) return list;
  const [item] = out.splice(i, 1);
  let j = out.findIndex((x) => key(x) === toId);
  if (j < 0) return list;
  if (after) j += 1;
  out.splice(j, 0, item);
  return out;
}
