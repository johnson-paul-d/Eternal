// Drag and drop for lists and grids. Uses pointer events, so it works with a mouse, a pen or a finger.

const THRESHOLD = 5; // Moving less than this is a click.
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Slides everything in `list` from where it was to where it is now. */
function glide(list, selector, change) {
  const before = new Map([...list.querySelectorAll(selector)].map((el) => [el, el.getBoundingClientRect()]));
  change();
  if (calm()) return;
  for (const [el, was] of before) {
    const is = el.getBoundingClientRect();
    const [dx, dy] = [was.left - is.left, was.top - is.top];
    if (dx || dy) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2, .8, .2, 1)' });
  }
}

/**
 * The middle of an item once it has settled. Items slide while others are dragged past, and using
 * their moving positions would make the landing spot flicker between two places.
 */
function middle(list, el) {
  const box = list.getBoundingClientRect();
  const own = el.offsetParent === list;
  return {
    x: box.left + el.offsetLeft - (own ? -list.clientLeft : list.offsetLeft) - list.scrollLeft + el.offsetWidth / 2,
    y: box.top + el.offsetTop - (own ? -list.clientTop : list.offsetTop) - list.scrollTop + el.offsetHeight / 2,
  };
}

/** Letting go after a drag is not a click on whatever was dragged. */
function swallowClick() {
  const swallow = (click) => { click.stopPropagation(); click.preventDefault(); };
  addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => removeEventListener('click', swallow, true), 50);
}

/** A floating copy of the thing being dragged. */
function makeGhost(source) {
  const box = source.getBoundingClientRect();
  const ghost = source.cloneNode(true);
  const typed = source.querySelectorAll('input, textarea');
  ghost.querySelectorAll('input, textarea').forEach((field, i) => { field.value = typed[i].value; field.removeAttribute('name'); });
  ghost.removeAttribute('id');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.classList.add('drag-ghost');
  // The copy lives outside its parent, so bring the size unit and theme along.
  const look = getComputedStyle(source);
  for (const name of ['--u', '--text', '--muted', '--line', '--surface', '--base', '--accent']) ghost.style.setProperty(name, look.getPropertyValue(name));
  Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
  document.body.append(ghost);
  return { ghost, box };
}

function scrollerOf(el) {
  for (let node = el; node && node !== document.body; node = node.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}

/**
 * Follows one drag from press to release.
 * `list` receives `marker` (the element that shows where things will land).
 */
function track(press, { source, list, item, marker, grid, startsInList, extraTarget, onDrop, onCancel }) {
  let drag = null;
  let point = { x: press.clientX, y: press.clientY };
  let timer = 0;
  const from = startsInList ? [...list.querySelectorAll(item)].indexOf(source) : -1;
  const home = startsInList ? source.nextSibling : null;
  const others = () => [...list.querySelectorAll(item)].filter((el) => el !== marker);

  function begin() {
    drag = makeGhost(source);
    document.documentElement.classList.add('is-dragging');
    if (startsInList) source.classList.add('is-placeholder');
    timer = requestAnimationFrame(tick);
  }

  function place() {
    const area = list.getBoundingClientRect();
    const near = startsInList || (point.x > area.left - 24 && point.x < area.right + 24 && point.y > area.top - 40 && point.y < area.bottom + 40);
    const target = extraTarget?.getBoundingClientRect();
    const onExtra = Boolean(target) && !near && point.x > target.left && point.x < target.right && point.y > target.top && point.y < target.bottom;
    extraTarget?.classList.toggle('is-drop-target', onExtra);
    if (!near) { if (marker.isConnected) glide(list, item, () => marker.remove()); return; }

    const rest = others();
    let index;
    if (grid) {
      const all = [...list.querySelectorAll(item)];
      const distance = (el) => { const m = middle(list, el); return Math.hypot(point.x - m.x, point.y - m.y); };
      const closest = all.reduce((best, el) => (distance(el) < distance(best) ? el : best), all[0]);
      if (closest === marker) return;
      index = all.indexOf(closest);
    } else {
      index = rest.filter((el) => middle(list, el).y < point.y).length;
    }
    const next = rest[index] ?? null;
    if (marker.isConnected && (marker.nextElementSibling === next || (!next && marker === [...list.querySelectorAll(item)].at(-1)))) return;
    glide(list, item, () => (next ? next.before(marker) : (rest.at(-1) ? rest.at(-1).after(marker) : list.prepend(marker))));
  }

  function tick() {
    // Scroll when held near the top or bottom edge of a long list.
    const scroller = scrollerOf(list);
    if (scroller) {
      const b = scroller.getBoundingClientRect();
      const push = point.y < b.top + 50 ? point.y - b.top - 50 : point.y > b.bottom - 50 ? point.y - b.bottom + 50 : 0;
      if (push && point.x > b.left - 40 && point.x < b.right + 40) { scroller.scrollTop += Math.max(-14, Math.min(14, push / 3)); place(); }
    }
    timer = requestAnimationFrame(tick);
  }

  function move(event) {
    if (event.pointerId !== press.pointerId) return;
    point = { x: event.clientX, y: event.clientY };
    if (!drag) {
      if (Math.hypot(point.x - press.clientX, point.y - press.clientY) < THRESHOLD) return;
      begin();
    }
    event.preventDefault();
    drag.ghost.style.transform = `translate(${point.x - press.clientX}px, ${point.y - press.clientY}px) rotate(1.2deg) scale(1.02)`;
    place();
  }

  function finish(event, cancelled = false) {
    if (event?.pointerId !== undefined && event.pointerId !== press.pointerId) return;
    for (const [name, fn] of listeners) removeEventListener(name, fn, true);
    if (!drag) return;
    cancelAnimationFrame(timer);
    document.documentElement.classList.remove('is-dragging');
    const onExtra = extraTarget?.classList.contains('is-drop-target');
    extraTarget?.classList.remove('is-drop-target');
    swallowClick();

    const landed = marker.isConnected && !cancelled;
    const to = landed ? [...list.querySelectorAll(item)].indexOf(marker) : -1;
    if (cancelled && startsInList) list.insertBefore(source, home);
    const { ghost, box } = drag;
    const end = landed || startsInList ? marker.getBoundingClientRect() : null;
    const done = () => {
      ghost.remove();
      source.classList.remove('is-placeholder');
      if (!startsInList) marker.remove();
      if (landed) onDrop(to, from);
      else if (onExtra && !cancelled) onDrop(null, from);
      else onCancel?.();
    };
    if (!end || calm()) { done(); return; }
    ghost.animate([{ transform: ghost.style.transform }, { transform: `translate(${end.left - box.left}px, ${end.top - box.top}px)` }], { duration: 170, easing: 'ease-out', fill: 'forwards' }).finished.then(done, done);
  }

  const escape = (event) => { if (event.key === 'Escape' && drag) { event.stopPropagation(); finish(undefined, true); } };
  const listeners = [['pointermove', move], ['pointerup', finish], ['pointercancel', (event) => finish(event, true)], ['keydown', escape]];
  for (const [name, fn] of listeners) addEventListener(name, fn, { capture: true, passive: false });
}

/**
 * Lets people reorder the items in `list`. Call once per list: items may be redrawn freely.
 * Items can always be dragged by their `grip`; with `wholeItem`, a mouse can also grab anywhere.
 * Arrow keys on a focused grip do the same job without dragging.
 */
export function sortable(list, { item, grip, grid = false, wholeItem = false, onMove }) {
  list.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const source = event.target.closest(item);
    if (!source || !list.contains(source)) return;
    const onGrip = event.target.closest(grip);
    const onControl = event.target.closest('button, input, textarea, select, a, label');
    if (!onGrip && (!wholeItem || event.pointerType === 'touch' || (onControl && onControl !== source && !onControl.matches('.card-open')))) return;
    if (onGrip) event.preventDefault(); // No text selection while dragging.
    track(event, { source, list, item, marker: source, grid, startsInList: true, onDrop: (to, from) => { if (to !== from) onMove(from, to); } });
  });
  list.addEventListener('keydown', (event) => {
    const handle = event.target.closest(grip);
    const by = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key];
    if (!handle || !by) return;
    event.preventDefault();
    const items = [...list.querySelectorAll(item)];
    const from = items.indexOf(handle.closest(item));
    const to = from + by;
    if (to >= 0 && to < items.length) onMove(from, to, { keyboard: true });
  });
}

/** Lets `source` be dragged into `list` (or onto `extraTarget`) to add something new. onDrop(index or null). */
export function dragSource(source, { list, item, makeMarker, extraTarget, onDrop }) {
  source.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    track(event, { source, list, item, marker: makeMarker(), startsInList: false, extraTarget: extraTarget?.(), onDrop });
  });
}

/**
 * Lets `source` be dragged onto a free area, such as a slide. onDrop({ x, y }) gets the point where it was
 * let go. A plain click is left to the source's own click handler.
 */
export function dragOnto(source, { target, onDrop }) {
  source.addEventListener('pointerdown', (press) => {
    if (press.button !== 0) return;
    let ghost = null;
    const over = (event) => {
      const area = target().getBoundingClientRect();
      return event.clientX > area.left && event.clientX < area.right && event.clientY > area.top && event.clientY < area.bottom;
    };
    const move = (event) => {
      if (event.pointerId !== press.pointerId) return;
      if (!ghost) {
        if (Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) < THRESHOLD) return;
        ({ ghost } = makeGhost(source));
        document.documentElement.classList.add('is-dragging');
      }
      event.preventDefault();
      ghost.style.transform = `translate(${event.clientX - press.clientX}px, ${event.clientY - press.clientY}px)`;
      target().classList.toggle('is-drop-target', over(event));
    };
    const stop = (event, dropped) => {
      if (event.pointerId !== undefined && event.pointerId !== press.pointerId) return;
      for (const [name, fn] of listeners) removeEventListener(name, fn, true);
      if (!ghost) return;
      ghost.remove();
      document.documentElement.classList.remove('is-dragging');
      target().classList.remove('is-drop-target');
      swallowClick();
      if (dropped && over(event)) onDrop({ x: event.clientX, y: event.clientY });
    };
    const listeners = [['pointermove', move], ['pointerup', (event) => stop(event, true)], ['pointercancel', (event) => stop(event, false)],
      ['keydown', (event) => { if (event.key === 'Escape' && ghost) { event.stopPropagation(); stop(event, false); } }]];
    for (const [name, fn] of listeners) addEventListener(name, fn, { capture: true, passive: false });
  });
}

/**
 * Calls onFile(file, { x, y, files }) when files are dropped on `area`, and lights the area up while
 * one is held over it. Areas can sit inside each other: the innermost one gets the drop.
 */
export function fileDrop(area, onFile) {
  let depth = 0;
  const holdsFile = (event) => [...(event.dataTransfer?.types ?? [])].includes('Files');
  const light = (on) => area.classList.toggle('is-file-target', on);
  area.addEventListener('dragenter', (event) => { if (holdsFile(event)) { event.preventDefault(); depth += 1; light(true); } });
  area.addEventListener('dragover', (event) => { if (holdsFile(event)) event.preventDefault(); });
  area.addEventListener('dragleave', (event) => { if (holdsFile(event)) { depth -= 1; if (depth <= 0) { depth = 0; light(false); } } });
  area.addEventListener('drop', (event) => {
    if (!holdsFile(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const files = [...event.dataTransfer.files];
    if (files.length) onFile(files[0], { x: event.clientX, y: event.clientY, files });
  });
  // A drop anywhere ends the highlight, also when an area inside this one took the file.
  area.addEventListener('drop', () => { depth = 0; light(false); }, true);
}
