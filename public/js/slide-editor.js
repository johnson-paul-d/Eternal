// The free canvas for custom slides: add, move, resize, turn, style, layer and remove anything.
import { dragOnto, sortable } from './drag.js';
import { colourField, numberField, range, segmented } from './fields.js';
import { LIMITS, SLIDE, TIME_LIMITS, newQuestion, readElement, slideHeading } from './quiz-format.js';
import { LAYOUTS, applyLayout } from './slide-layouts.js';
import { drawItem, drawSlide, fitAnswers, makeItem, placeOf, slideBackdrop, styleItem } from './slide.js';
import { LETTERS, applyTheme, glyph, gripDots, h, notice } from './ui.js';

const SNAP = 0.55; // How close, in slide units, before things line up by themselves.
const NAMES = { text: 'Text', picture: 'Picture', shape: 'Shape', answer: 'Answer', timer: 'Countdown', counter: 'Answer count' };
const ICONS = { text: 'text', picture: 'picture', shape: 'shapes', answer: 'answer', timer: 'clock', counter: 'people' };
const SHAPES = { rectangle: 'Rectangle', ellipse: 'Circle', line: 'Line' };
const CORNERS = ['nw', 'ne', 'se', 'sw'];
const ALL_SIDES = [...CORNERS, 'n', 'e', 's', 'w'];
const HANDLES = { text: [...CORNERS, 'e', 'w'], picture: ALL_SIDES, shape: ALL_SIDES, answer: ALL_SIDES, timer: CORNERS, counter: CORNERS };
const ANSWER_PLACES = [[4, 30], [50.75, 30], [4, 39.4], [50.75, 39.4]];
const CLIPBOARD = 'text/x-eternal-slide';

const limit = (value, low, high) => Math.min(high, Math.max(low, value));
const tidy = (value) => Math.round(value * 100) / 100;

/** The smallest nudge that lines up one of `edges` with one of `targets`, or null. */
function nearest(edges, targets) {
  let best = null;
  for (const edge of edges) {
    for (const at of targets) {
      const gap = at - edge;
      if (Math.abs(gap) < SNAP && (!best || Math.abs(gap) < Math.abs(best.gap))) best = { gap, at };
    }
  }
  return best;
}

/**
 * Edits `question` on `canvas`. `changed` saves and records undo, `updateThumb` redraws the small
 * preview, and `paintPanel` redraws the side panel, which gets its content from `panel()`. `chosen` is
 * the id of the item to start with. After close() nothing is drawn any more, but a picture that was
 * still loading then does reach its slide.
 */
export function openSlideEditor({ canvas, tools, question, theme, changed, pickPicture, readPicture, say, updateThumb, paintPanel: drawPanel, slideButtons, chosen = '' }) {
  let isClosed = false;
  let typing = false; // True while its words are being typed.
  let slide;
  let frame;
  let guides;

  const find = (id = chosen) => question.elements.find((item) => item.id === id);
  const nodeOf = (id = chosen) => slide.querySelector(`[data-id="${id}"]`);
  const unit = () => canvas.getBoundingClientRect().width / SLIDE.width;
  const toSlide = ({ x, y }) => { const box = canvas.getBoundingClientRect(); return { x: (x - box.left) / unit(), y: (y - box.top) / unit() }; };
  const describe = (item) => {
    if (item.type === 'text') return item.text.trim().replace(/\s+/g, ' ').slice(0, 40) || 'Empty text';
    if (item.type === 'answer') return [`Answer ${LETTERS[item.answer]}`, question.answers[item.answer]].filter(Boolean).join(': ');
    return item.type === 'shape' ? SHAPES[item.shape] : NAMES[item.type];
  };

  const paintPanel = () => { if (!isClosed) drawPanel(); };

  /** Call after any change. `sliding` groups small steps, such as typing, into one undo. */
  function commit(sliding = false) {
    changed({ typing: sliding });
    updateThumb();
  }

  // ---- Drawing ----

  function paint() {
    if (isClosed) return;
    typing = false;
    slide = drawSlide(question, { editing: true });
    guides = { x: h('i', { class: 'guide is-vertical', hidden: true }), y: h('i', { class: 'guide', hidden: true }) };
    frame = h('div', { class: 'frame', 'aria-hidden': 'true', onpointerdown: pressHandle });
    canvas.replaceChildren(slideBackdrop(question), slide, h('div', { class: 'slide-overlay' }, guides.x, guides.y, frame));
    slide.addEventListener('pointerdown', press);
    slide.addEventListener('dblclick', () => { if (find()?.type === 'picture') replacePicture(find()); });
    question.elements.forEach(prepare);
    fitAnswers(slide);
    choose(find() ? chosen : '');
    drawFrame();
  }

  /** Gets a freshly drawn item ready for selecting with Tab, and measures text. */
  function prepare(item) {
    const node = nodeOf(item.id);
    node.tabIndex = 0;
    node.setAttribute('role', 'group');
    node.setAttribute('aria-label', describe(item));
    node.addEventListener('focus', () => { if (!typing) choose(item.id); });
    node.querySelector('.right-toggle')?.addEventListener('click', () => markRight(item.answer));
    if (item.type === 'text') item.h = tidy(node.offsetHeight / unit());
  }

  /** Shows changed settings on the canvas. Rebuilds the item only when its content changed. */
  function refresh(item, rebuild = false) {
    let node = isClosed ? null : nodeOf(item.id);
    if (!node) return; // It may have been removed while its picture was loading.
    if (rebuild) {
      const focused = node.contains(document.activeElement);
      const fresh = drawItem(item, question, { editing: true });
      node.replaceWith(fresh);
      node = fresh;
      prepare(item);
      if (focused) node.focus({ preventScroll: true });
      node.classList.toggle('is-chosen', item.id === chosen);
    } else {
      styleItem(node, item);
      node.setAttribute('aria-label', describe(item));
      if (item.type === 'text') item.h = tidy(node.offsetHeight / unit());
    }
    if (item.type === 'answer') fitAnswers(slide);
    placeFrame();
  }

  /**
   * Keeps words from running into each other: when a text box grows or shrinks, the ones right below
   * it move along. `before` is how tall it was.
   */
  function pushBelow(item, before) {
    const growth = item.h - before;
    if (Math.abs(growth) < 0.05 || item.turn) return;
    let edge = item.y + before;
    for (const other of question.elements.filter(({ type }) => type === 'text').sort((a, b) => a.y - b.y)) {
      const inLine = other.x < item.x + item.w && other.x + other.w > item.x;
      if (other === item || other.turn || !inLine || other.y < edge - 0.5 || other.y > edge + 5) continue;
      edge = other.y + other.h;
      other.y = tidy(other.y + growth);
      styleItem(nodeOf(other.id), other);
    }
  }

  function choose(id) {
    if (isClosed) return;
    if (typing && id !== chosen) stopTyping();
    const different = id !== chosen;
    chosen = id;
    slide.querySelectorAll('.is-chosen').forEach((node) => node.classList.remove('is-chosen'));
    nodeOf()?.classList.add('is-chosen');
    if (!different) return;
    drawFrame();
    paintPanel();
  }

  function drawFrame() {
    const item = find();
    frame.hidden = !item;
    if (!item) return;
    const handles = item.shape === 'line' ? ['e', 'w'] : HANDLES[item.type];
    frame.replaceChildren(...handles.map((side) => h('i', { class: 'handle', 'data-side': side })), ...('turn' in item ? [h('i', { class: 'handle is-turn', 'data-side': 'turn' })] : []));
    placeFrame();
  }
  function placeFrame() {
    const item = find();
    if (item) for (const [name, value] of Object.entries(placeOf(item))) frame.style.setProperty(name, value);
  }
  function showGuides(x = null, y = null) {
    guides.x.hidden = !x;
    guides.y.hidden = !y;
    if (x) guides.x.style.setProperty('--at', x.at);
    if (y) guides.y.style.setProperty('--at', y.at);
  }

  /** Where things can line up: the slide's edges, margins and middle, and everything else on it. */
  function alignments(item) {
    const others = question.elements.filter((other) => other !== item && !other.turn);
    return {
      x: [0, 4, SLIDE.width / 2, SLIDE.width - 4, SLIDE.width, ...others.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w])],
      y: [0, 4, SLIDE.height / 2, SLIDE.height - 4, SLIDE.height, ...others.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h])],
    };
  }

  // ---- Moving, resizing and turning ----

  /** Follows one press until it is let go. Distances are in slide units. Escape puts things back. */
  function follow(press, { move, end, cancel }) {
    const scale = unit();
    let moved = false;
    const step = (event) => {
      if (event.pointerId !== press.pointerId) return;
      const [dx, dy] = [event.clientX - press.clientX, event.clientY - press.clientY];
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      event.preventDefault();
      move(dx / scale, dy / scale, event);
    };
    const finish = (event) => { if (event.pointerId === press.pointerId) { stop(); end(moved, event); } };
    const escape = (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      stop();
      cancel();
    };
    const listeners = [['pointermove', step], ['pointerup', finish], ['pointercancel', finish], ['keydown', escape]];
    const stop = () => { for (const [name, fn] of listeners) removeEventListener(name, fn, true); showGuides(); };
    for (const [name, fn] of listeners) addEventListener(name, fn, { capture: true, passive: false });
  }

  function press(event) {
    if (event.button !== 0) return;
    const node = event.target.closest('.el');
    if (!node) { choose(''); return; }
    const { id } = node.dataset;
    if (typing && id === chosen) return; // This click belongs to the words being typed.
    const again = id === chosen;
    choose(id);
    if (event.target.closest('.right-toggle')) return;
    event.preventDefault();
    node.focus({ preventScroll: true });

    const item = find();
    const start = { x: item.x, y: item.y };
    const targets = alignments(item);
    follow(event, {
      move(dx, dy, { shiftKey, altKey }) {
        // Shift keeps to a straight line. Alt switches lining up off.
        if (shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
        const [x, y] = [start.x + dx, start.y + dy];
        const free = altKey || item.turn;
        const across = free ? null : nearest([x, x + item.w / 2, x + item.w], targets.x);
        const down = free ? null : nearest([y, y + item.h / 2, y + item.h], targets.y);
        moveTo(item, x + (across?.gap ?? 0), y + (down?.gap ?? 0));
        showGuides(across, down);
      },
      end(moved, { clientX, clientY }) {
        if (moved) { commit(); paintPanel(); } else if (again) open(item, { x: clientX, y: clientY });
      },
      cancel: () => moveTo(item, start.x, start.y),
    });
  }

  /** Moves an item, leaving at least a corner of it on the slide so it cannot get lost. */
  function moveTo(item, x, y) {
    item.x = tidy(limit(x, 2 - item.w, SLIDE.width - 2));
    item.y = tidy(limit(y, 1.5 - item.h, SLIDE.height - 1.5));
    styleItem(nodeOf(item.id), item);
    placeFrame();
  }

  /** A second click on selected words starts typing in them. */
  function open(item, point) {
    if (item.type === 'text' || item.type === 'answer') startTyping(point);
  }

  function pressHandle(event) {
    const { side } = event.target.dataset;
    if (!side || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    stopTyping();
    const item = find();
    const start = structuredClone(item);
    const restore = () => { Object.assign(item, start); refresh(item); };
    const end = (moved) => { if (moved) { commit(); paintPanel(); } };
    if (side === 'turn') follow(event, { move: turning(item), end, cancel: restore });
    else follow(event, { move: resizing(item, start, side), end, cancel: restore });
  }

  function turning(item) {
    const box = canvas.getBoundingClientRect();
    const centre = { x: box.left + (item.x + item.w / 2) * unit(), y: box.top + (item.y + item.h / 2) * unit() };
    return (dx, dy, event) => {
      let angle = (Math.atan2(event.clientY - centre.y, event.clientX - centre.x) * 180) / Math.PI + 90;
      if (angle > 180) angle -= 360;
      const step = event.shiftKey ? 15 : 45; // Shift turns in steps. Otherwise straight angles catch a little.
      const near = Math.round(angle / step) * step;
      item.turn = Math.round(event.shiftKey || Math.abs(near - angle) < 3 ? near : angle);
      refresh(item);
    };
  }

  function resizing(item, start, side) {
    const angle = ((start.turn ?? 0) * Math.PI) / 180;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const across = side.includes('e') ? 1 : side.includes('w') ? -1 : 0; // Which way the dragged side faces.
    const down = side.includes('s') ? 1 : side.includes('n') ? -1 : 0;
    const corner = side.length === 2;
    const targets = alignments(item);
    return (dx, dy, { shiftKey, altKey }) => {
      // The same movement, seen from the item's own angle.
      let width = start.w + across * (dx * cos + dy * sin);
      let height = start.h + down * (dy * cos - dx * sin);
      if (!angle && !altKey) {
        const lineX = across && nearest([across > 0 ? start.x + width : start.x + start.w - width], targets.x);
        const lineY = down && item.type !== 'text' && nearest([down > 0 ? start.y + height : start.y + start.h - height], targets.y);
        if (lineX) width += across * lineX.gap;
        if (lineY) height += down * lineY.gap;
        showGuides(lineX || null, lineY || null);
      }
      if (item.type === 'text') {
        // Corners scale the words. Sides only change where lines break. The height follows by itself.
        item.w = tidy(limit(width, 2, SLIDE.width * 2));
        if (corner) item.size = tidy(limit((start.size * item.w) / start.w, 0.8, 20));
        refresh(item);
      } else {
        // Pictures and dials keep their shape at the corners. Shift turns that around.
        const keepsShape = ['picture', 'timer', 'counter'].includes(item.type);
        if (corner && keepsShape !== shiftKey) {
          const scale = Math.max(width / start.w, height / start.h, 0.05);
          [width, height] = [start.w * scale, start.h * scale];
        }
        const smallest = item.type === 'shape' ? 0.4 : 3;
        item.w = tidy(limit(width, smallest, SLIDE.width * 2));
        if (item.shape !== 'line') item.h = tidy(limit(height, smallest, SLIDE.height * 2));
      }
      // The opposite side stays where it was.
      const growth = item.type === 'text' ? (down || 1) : down;
      const [sx, sy] = [(across * (item.w - start.w)) / 2, (growth * (item.h - start.h)) / 2];
      item.x = tidy(start.x + start.w / 2 + sx * cos - sy * sin - item.w / 2);
      item.y = tidy(start.y + start.h / 2 + sx * sin + sy * cos - item.h / 2);
      refresh(item);
    };
  }

  // ---- Typing on the slide ----

  function startTyping(point) {
    const item = find();
    const words = nodeOf()?.querySelector('.el-words, .tile-words');
    if (!words || typing) return;
    typing = true;
    nodeOf().classList.add('is-typing');
    frame.classList.add('is-typing');
    words.contentEditable = 'true';
    try { words.contentEditable = 'plaintext-only'; } catch { /* Older browsers paste with formatting, which is dropped on save. */ }
    words.addEventListener('input', typed);
    words.addEventListener('blur', stopTyping, { once: true });
    // An answer is a single line, so Enter finishes it.
    words.onkeydown = (event) => { if (event.key === 'Enter' && item.type === 'answer') { event.preventDefault(); stopTyping(); nodeOf()?.focus({ preventScroll: true }); } };
    words.focus({ preventScroll: true });
    placeCaret(words, point);
  }

  /** Puts the caret where someone clicked, or selects everything so typing replaces it. */
  function placeCaret(words, point) {
    const selection = getSelection();
    if (!point) { selection.selectAllChildren(words); return; }
    const spot = document.caretPositionFromPoint?.(point.x, point.y);
    const old = spot ? null : document.caretRangeFromPoint?.(point.x, point.y);
    const [node, offset] = spot ? [spot.offsetNode, spot.offset] : [old?.startContainer, old?.startOffset];
    if (node && words.contains(node)) selection.collapse(node, offset);
    else { selection.selectAllChildren(words); selection.collapseToEnd(); }
  }

  function typed({ currentTarget: words }) {
    const item = find();
    const most = item.type === 'answer' ? LIMITS.answer : LIMITS.slideText;
    if (words.textContent.length > most) {
      words.textContent = words.textContent.slice(0, most);
      placeCaret(words, { x: -1, y: -1 });
      notice(`That is the limit of ${most} characters.`);
    }
    if (!words.textContent) words.replaceChildren(); // Browsers leave a line break behind, which would hide the hint.
    if (item.type === 'answer') {
      question.answers[item.answer] = words.textContent;
      const twin = document.getElementById('item-words'); // The same words, in the side panel.
      if (twin) twin.value = words.textContent;
    } else item.text = words.textContent;
    const before = item.h;
    refresh(item);
    if (item.type === 'text') pushBelow(item, before);
    commit(true);
  }

  function stopTyping() {
    if (!typing) return;
    typing = false;
    const words = nodeOf()?.querySelector('[contenteditable]');
    words?.removeEventListener('input', typed);
    words?.removeAttribute('contenteditable');
    nodeOf()?.classList.remove('is-typing');
    frame.classList.remove('is-typing');
    getSelection()?.removeAllRanges();
    // The side panel is left alone: a click on one of its buttons may be what ended the typing.
  }

  // ---- Adding and removing ----

  function isFull() {
    if (question.elements.length < LIMITS.elements) return false;
    notice(`A slide can hold ${LIMITS.elements} things.`);
    return true;
  }

  /** Puts a new item on top, centred on `at` or on the slide, a step aside if that spot is taken. */
  function put(item, at) {
    const spot = at ?? { x: SLIDE.width / 2, y: SLIDE.height / 2 };
    [item.x, item.y] = [tidy(spot.x - item.w / 2), tidy(spot.y - item.h / 2)];
    while (!at && question.elements.some((other) => Math.abs(other.x - item.x) < 1 && Math.abs(other.y - item.y) < 1)) { item.x += 2; item.y += 2; }
    show(item);
  }
  function show(...items) {
    question.elements.push(...items);
    paint();
    choose(items.at(-1).id);
    if (!isClosed) nodeOf().focus({ preventScroll: true });
    commit();
  }

  function add(type, at) {
    if (type === 'answer') { addAnswer(at); return; }
    const single = type === 'timer' || type === 'counter';
    const existing = single && question.elements.find((item) => item.type === type);
    if (existing) { choose(existing.id); notice(type === 'timer' ? 'This slide already has a countdown.' : 'This slide already has an answer count.'); return; }
    if (isFull()) return;
    if (type === 'picture') { pickPicture('picture', (data) => addPicture(data, at)); return; }
    put(makeItem(type), at);
    if (type === 'text') startTyping();
    if (single && !question.answers.length) notice('This shows once the slide has answers.');
  }

  /** Adds a picture at a sensible size, in its own proportions. */
  async function addPicture(image, at) {
    if (isFull()) return;
    const shape = await new Promise((done) => {
      const probe = new Image();
      probe.onload = () => done(probe.naturalWidth / probe.naturalHeight);
      probe.onerror = () => done(1.4);
      probe.src = image;
    });
    const w = Math.min(36, 30 * shape);
    put(makeItem('picture', { image, w: tidy(w), h: tidy(w / shape) }), at);
  }

  function addAnswer(at) {
    const first = !question.answers.length;
    if (question.answers.length >= LIMITS.answers) { notice(`A question can have ${LIMITS.answers} answers.`); return; }
    if (isFull()) return;
    const fresh = [];
    for (let i = 0; i < (first ? 2 : 1); i++) { // A question needs two answers, so start with both.
      const [x, y] = ANSWER_PLACES.find(([px, py]) => ![...question.elements, ...fresh].some((o) => o.type === 'answer' && Math.abs(o.x - px) < 2 && Math.abs(o.y - py) < 2)) ?? [27, 21];
      fresh.push(makeItem('answer', { answer: question.answers.length, x, y, h: 8 }));
      for (const list of [question.answers, question.pictures, question.colours]) list.push('');
    }
    if (at && !first) Object.assign(fresh[0], { x: tidy(at.x - fresh[0].w / 2), y: tidy(at.y - fresh[0].h / 2) });
    if (first) {
      question.correct = 0;
      for (const [type, x] of [['timer', 4], ['counter', 87]]) if (!question.elements.some((item) => item.type === type)) fresh.unshift(makeItem(type, { x, y: 4 }));
      notice('This slide is now a question, with a countdown. People answer on their phones.');
    }
    show(...fresh);
  }

  function remove(item) {
    question.elements.splice(question.elements.indexOf(item), 1);
    if (item.type === 'answer') {
      for (const list of [question.answers, question.pictures, question.colours]) list.splice(item.answer, 1);
      for (const other of question.elements) if (other.type === 'answer' && other.answer > item.answer) other.answer -= 1;
      if (question.correct === item.answer) question.correct = -1;
      else if (question.correct > item.answer) question.correct -= 1;
      if (!question.answers.length) question.elements = question.elements.filter(({ type }) => type !== 'timer' && type !== 'counter');
    }
    chosen = '';
    paint();
    paintPanel();
    commit();
    say(`${describeType(item)} removed.`);
  }
  const describeType = (item) => (item.type === 'shape' ? SHAPES[item.shape] : NAMES[item.type]);

  function addCopy({ id, ...source }) {
    if (source.type === 'timer' || source.type === 'counter') { add(source.type); return; }
    if (isFull()) return;
    const item = makeItem(source.type, structuredClone(source));
    [item.x, item.y] = [limit(item.x + 2, 0, SLIDE.width - 4), limit(item.y + 2, 0, SLIDE.height - 4)];
    if (item.type === 'answer') {
      if (question.answers.length >= LIMITS.answers) { notice(`A question can have ${LIMITS.answers} answers.`); return; }
      if (!question.answers.length) { addAnswer(); return; }
      item.answer = question.answers.length;
      for (const list of [question.answers, question.pictures, question.colours]) list.push('');
    }
    show(item);
  }

  function replacePicture(item) {
    pickPicture('picture', (data) => { item.image = data; refresh(item, true); commit(); paintPanel(); });
  }
  function markRight(index) {
    question.correct = index;
    for (const item of question.elements) if (item.type === 'answer') refresh(item, true);
    commit();
    paintPanel();
  }

  /** Files dropped on the slide: onto a picture or answer to fill it, or anywhere else to add them. */
  async function dropFiles({ x, y, files }) {
    const node = document.elementsFromPoint(x, y).map((el) => el.closest('.el')).find((el) => el && slide.contains(el));
    const under = node ? find(node.dataset.id) : null;
    for (const [i, file] of files.slice(0, 8).entries()) {
      try {
        if (i === 0 && under?.type === 'picture') {
          under.image = await readPicture(file, 'picture');
          refresh(under, true);
          choose(under.id);
          commit();
        } else if (i === 0 && under?.type === 'answer') {
          await fillAnswer(under, file);
        } else {
          const at = toSlide({ x, y });
          await addPicture(await readPicture(file, 'picture'), { x: at.x + i * 3, y: at.y + i * 3 });
        }
      } catch (error) { notice(error.message); }
    }
    paintPanel();
  }
  async function fillAnswer(item, file) {
    question.pictures[item.answer] = await readPicture(file, 'answer');
    growForPicture(item);
    refresh(item, true);
    choose(item.id);
    commit();
  }
  /** A picture needs more height than words do. */
  function growForPicture(item) {
    if (item.h >= 14) return;
    const bottom = item.y + item.h;
    item.h = 16;
    item.y = tidy(Math.max(0, bottom - item.h));
  }

  // ---- Order and position ----

  function reorder(item, to) {
    const list = question.elements;
    list.splice(limit(to, 0, list.length - 1), 0, ...list.splice(list.indexOf(item), 1));
    paint();
    commit();
    paintPanel();
  }
  function line(item, side) {
    const [x, y] = {
      left: [4, item.y], middle: [(SLIDE.width - item.w) / 2, item.y], right: [SLIDE.width - 4 - item.w, item.y],
      top: [item.x, 4], centre: [item.x, (SLIDE.height - item.h) / 2], bottom: [item.x, SLIDE.height - 4 - item.h],
    }[side];
    moveTo(item, x, y);
    commit();
    paintPanel();
  }

  // ---- Side panel ----

  const field = (label, ...children) => h('div', { class: 'field' }, label && h('span', { class: 'field-name' }, label), ...children);
  const icon = (name, label, onclick) => h('button', { class: 'icon-button', title: label, 'aria-label': label, onclick }, glyph(name));
  const percent = (value) => `${Math.round(value)}%`;

  function itemPanel(item) {
    /** Changes one setting. `sliding` is true while a slider or colour picker is still moving. */
    const set = (key, sliding = false, rebuildPanel = false) => (value, moving = sliding) => {
      item[key] = value;
      refresh(item);
      commit(moving);
      if (rebuildPanel && !moving) paintPanel();
    };
    const corners = () => range('Round corners', { min: 0, max: 50, show: (v) => percent(v * 2) }, item.round, set('round', true));
    const opacity = () => range('Opacity', { min: 5, max: 100, show: percent }, item.opacity, set('opacity', true));

    const own = {
      text: () => [
        range('Text size', { min: 0.8, max: 14, step: 0.1, show: (v) => String(Math.round(v * 10)) }, item.size, set('size', true)),
        segmented('Weight', 'weight', [[400, 'Regular'], [600, 'Semibold'], [700, 'Bold']], item.weight, set('weight')),
        segmented('Align', 'align', [['left', glyph('alignLeft'), 'Left'], ['center', glyph('alignCentre'), 'Centre'], ['right', glyph('alignRight'), 'Right']], item.align, set('align')),
        segmented('Font', 'font', [['modern', 'Modern'], ['classic', 'Classic'], ['condensed', 'Narrow']], item.font, set('font')),
        colourField('Colour', item.colour, 'Theme', set('colour')),
        colourField('Highlight', item.fill, 'None', set('fill', false, true)),
        item.fill && corners(),
      ],
      picture: () => {
        const address = h('input', { type: 'url', id: 'item-address', value: item.image.startsWith('data:') ? '' : item.image, maxLength: LIMITS.imageUrl, placeholder: 'https://', onchange: () => { item.image = address.value.trim(); refresh(item, true); commit(); } });
        return [
          field('Picture', h('button', { class: 'button quiet wide', onclick: () => replacePicture(item) }, glyph('picture'), item.image ? 'Replace picture' : 'Choose a picture'),
            h('label', { class: 'sub', htmlFor: 'item-address' }, 'Or use a web address'), address),
          segmented('Fit', 'fit', [['cover', 'Fill the frame'], ['contain', 'Whole picture']], item.fit, set('fit')),
          corners(), opacity(),
        ];
      },
      shape: () => [
        segmented('Shape', 'shape', Object.entries(SHAPES), item.shape, (shape) => {
          if (shape === 'line') item.h = 0.4;
          else if (item.shape === 'line') item.h = 14;
          item.shape = shape;
          refresh(item);
          drawFrame();
          commit();
          paintPanel();
        }),
        colourField('Colour', item.colour, 'Theme', set('colour')),
        item.shape !== 'line' && segmented('Style', 'outline', [[false, 'Filled'], [true, 'Outline']], item.outline, set('outline', false, true)),
        item.shape === 'line' && range('Thickness', { min: 0.1, max: 4, step: 0.1, show: (v) => String(Math.round(v * 10)) }, item.h, set('h', true)),
        item.shape !== 'line' && item.outline && range('Thickness', { min: 0.1, max: 4, step: 0.1, show: (v) => String(Math.round(v * 10)) }, item.line, set('line', true)),
        item.shape === 'rectangle' && corners(), opacity(),
      ],
      answer: () => {
        const i = item.answer;
        const picture = question.pictures[i];
        const words = h('input', { id: 'item-words', value: question.answers[i], maxLength: LIMITS.answer, oninput: () => { question.answers[i] = words.value; refresh(item, true); commit(true); } });
        return [
          field(null, h('label', { htmlFor: 'item-words' }, picture ? 'Caption (optional)' : 'Words'), words),
          question.correct === i ? h('p', { class: 'right-note' }, glyph('check'), 'This is the right answer') : h('button', { class: 'button quiet wide', onclick: () => markRight(i) }, glyph('check'), 'Mark as the right answer'),
          field('Picture',
            h('button', { class: 'button quiet wide', onclick: () => pickPicture('answer', (data) => { question.pictures[i] = data; growForPicture(item); refresh(item, true); commit(); paintPanel(); }) }, glyph('picture'), picture ? 'Replace picture' : 'Use a picture'),
            picture && h('button', { class: 'link', onclick: () => { question.pictures[i] = ''; refresh(item, true); commit(); paintPanel(); } }, 'Remove picture')),
          picture && segmented('Fit', 'fit', [['cover', 'Fill the frame'], ['contain', 'Whole picture']], question.fit, (fit) => { question.fit = fit; paint(); commit(); }),
          range('Text size', { min: 0.8, max: 6, step: 0.1, show: (v) => String(Math.round(v * 10)) }, item.size, set('size', true)),
          colourField('Tile colour', question.colours[i], 'Standard', (colour, moving) => { question.colours[i] = colour; refresh(item, true); commit(moving); }),
          h('p', { class: 'sub' }, 'Phones show the same colour, shape and picture.'),
        ];
      },
      timer: () => [colourField('Colour', item.colour, 'Theme', set('colour'))],
      counter: () => [colourField('Colour', item.colour, 'Theme', set('colour'))],
    }[item.type]();

    const place = (key) => (value) => {
      if (key === 'x' || key === 'y') moveTo(item, key === 'x' ? value : item.x, key === 'y' ? value : item.y);
      else { item[key] = limit(value, 0.4, SLIDE.width * 2); refresh(item); }
      commit();
      paintPanel();
    };
    const order = question.elements.indexOf(item);
    const top = question.elements.length - 1;
    return [
      h('div', { class: 'panel-head' }, h('button', { class: 'icon-button', title: 'Back to the slide', 'aria-label': 'Back to the slide', onclick: () => choose('') }, glyph('back')), h('h2', {}, describeType(item))),
      ...own,
      field('Position and size', h('div', { class: 'numbers' },
        numberField('X', 'Left', item.x, place('x')), numberField('Y', 'Top', item.y, place('y')),
        numberField('W', 'Width', item.w, place('w')), item.type !== 'text' && numberField('H', 'Height', item.h, place('h')))),
      'turn' in item && range('Turn', { min: -180, max: 180, show: (v) => `${v}°` }, item.turn, set('turn', true)),
      field('Line up on the slide', h('div', { class: 'icon-row' }, icon('sideLeft', 'Left', () => line(item, 'left')), icon('sideMiddle', 'Middle', () => line(item, 'middle')), icon('sideRight', 'Right', () => line(item, 'right')),
        icon('sideTop', 'Top', () => line(item, 'top')), icon('sideCentre', 'Centre', () => line(item, 'centre')), icon('sideBottom', 'Bottom', () => line(item, 'bottom')))),
      field('Order', h('div', { class: 'icon-row' }, icon('toFront', 'Bring to front', () => reorder(item, top)), icon('forward', 'Bring forward', () => reorder(item, order + 1)),
        icon('backward', 'Send backward', () => reorder(item, order - 1)), icon('toBack', 'Send to back', () => reorder(item, 0)))),
      h('div', { class: 'field split' },
        item.type !== 'timer' && item.type !== 'counter' && h('button', { class: 'button quiet', onclick: () => addCopy(item) }, glyph('copy'), 'Duplicate'),
        h('button', { class: 'button quiet', onclick: () => remove(item) }, glyph('trash'), 'Remove')),
    ].filter(Boolean);
  }

  function layoutCard(layout) {
    const sample = newQuestion('custom');
    applyLayout(sample, layout);
    const preview = h('div', { class: 'thumb is-custom is-skeleton' }, drawSlide(sample));
    applyTheme(preview, theme);
    return h('button', {
      class: 'layout-card',
      onclick() {
        const loses = question.answers.length > 0 && !layout.answers;
        applyLayout(question, layout);
        const planned = new Map(question.elements.map((item) => [item, item.h]));
        chosen = '';
        paint(); // This measures the text boxes. Those that came out taller push down what is below.
        for (const item of question.elements.filter(({ type }) => type === 'text').sort((a, b) => a.y - b.y)) pushBelow(item, planned.get(item));
        paintPanel();
        commit();
        notice(`Layout changed to "${layout.name}".${loses ? ' It has no answers, so those were removed.' : ''} Press Ctrl+Z to undo.`);
      },
    }, preview, h('span', {}, layout.name));
  }

  function slidePanel() {
    const { background } = question;
    const paintBack = () => { canvas.querySelector('.slide-back').replaceWith(slideBackdrop(question)); };
    const phone = h('input', { id: 'phone-text', value: question.phoneText, maxLength: LIMITS.question, placeholder: slideHeading(question.elements) || 'Look at the big screen', oninput: () => { question.phoneText = phone.value; commit(true); } });
    const layers = h('ol', { class: 'layers' }, [...question.elements].reverse().map((item) => h('li', { class: 'layer' },
      h('button', { class: 'grip', title: 'Drag to change the order, or use the arrow keys', 'aria-label': `Move ${describe(item)}` }, gripDots()),
      h('button', { class: 'layer-name', onclick: () => { choose(item.id); nodeOf()?.focus({ preventScroll: true }); } }, glyph(ICONS[item.type]), h('span', {}, describe(item))),
      icon('trash', `Remove ${describe(item)}`, () => remove(item)))));
    sortable(layers, {
      item: '.layer', grip: '.grip',
      onMove(from, to, { keyboard } = {}) {
        const last = question.elements.length - 1; // The list shows the front first.
        reorder(question.elements[last - from], last - to);
        if (keyboard) document.querySelectorAll('.layer .grip')[to]?.focus();
      },
    });
    return [
      question.answers.length > 0 && segmented('Time to answer', 'time', TIME_LIMITS.map((s) => [s, `${s}s`]), question.timeLimit, (s) => { question.timeLimit = s; paint(); commit(); }),
      question.answers.length > 0 && segmented('Points', 'points', [[false, 'Standard'], [true, 'Double']], question.double, (d) => { question.double = d; commit(); }),
      field('Layout', h('div', { class: 'layouts' }, LAYOUTS.map(layoutCard)), h('p', { class: 'sub' }, 'Your words, pictures and answers move into the new layout.')),
      colourField('Background', background.colour, 'Theme', (colour, moving) => { background.colour = colour; paint(); commit(moving); }),
      field('Background picture',
        h('button', { class: 'button quiet wide', onclick: () => pickPicture('background', (data) => { background.image = data; paint(); commit(); paintPanel(); }) }, glyph('picture'), background.image ? 'Replace picture' : 'Choose a picture'),
        background.image && h('button', { class: 'link', onclick: () => { background.image = ''; paint(); commit(); paintPanel(); } }, 'Remove picture')),
      background.image && range('Darken the picture', { min: 0, max: 90, show: percent }, background.dim, (dim) => { background.dim = dim; paintBack(); commit(true); }),
      h('div', { class: 'field' }, h('label', { htmlFor: 'phone-text' }, 'Words on phones'), phone, h('p', { class: 'sub' }, 'Leave empty to use the largest text on the slide.')),
      question.elements.length > 0 && field('Layers', layers),
      slideButtons(),
    ].filter(Boolean);
  }

  // ---- Keyboard and clipboard ----

  /** Handles a key press. Returns true if it was for the slide. */
  function key(event) {
    if (typing) {
      if (event.key !== 'Escape') return false;
      stopTyping();
      nodeOf()?.focus({ preventScroll: true });
      return true;
    }
    if (event.target.closest?.('input, textarea, select, .right-toggle, .builder-left, .builder-right, .builder-bar, .slide-tools')) return false;
    const item = find();
    if (!item) return false;
    const command = event.ctrlKey || event.metaKey;
    const step = event.shiftKey ? 2.5 : 0.5;
    const arrow = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    if (arrow && !command) { moveTo(item, item.x + arrow[0], item.y + arrow[1]); commit(true); paintPanel(); return true; }
    if (event.key === 'Delete' || event.key === 'Backspace') { remove(item); return true; }
    if (event.key === 'Escape') { choose(''); document.activeElement?.blur(); return true; }
    if (event.key === 'Enter' && !command) { if (item.type === 'picture') replacePicture(item); else open(item); return true; }
    if (command && event.key.toLowerCase() === 'd') { addCopy(item); return true; }
    if (command && event.key === ']') { reorder(item, question.elements.indexOf(item) + 1); return true; }
    if (command && event.key === '[') { reorder(item, question.elements.indexOf(item) - 1); return true; }
    return false;
  }

  function copy(event) {
    const item = find();
    if (typing || !item || event.target.closest?.('input, textarea')) return;
    event.clipboardData.setData(CLIPBOARD, JSON.stringify(item));
    event.clipboardData.setData('text/plain', item.text ?? '');
    event.preventDefault();
  }
  async function paste(event) {
    if (typing || event.target.closest?.('input, textarea')) return;
    const [picture] = [...event.clipboardData.files].filter((file) => file.type.startsWith('image/'));
    const copied = event.clipboardData.getData(CLIPBOARD);
    const words = event.clipboardData.getData('text/plain').trim();
    if (!picture && !copied && !words) return;
    event.preventDefault();
    if (picture) {
      try { await addPicture(await readPicture(picture, 'picture')); } catch (error) { notice(error.message); }
    } else if (copied) {
      let item = null;
      try { item = readElement(JSON.parse(copied)); } catch { /* Not something this editor copied. */ }
      if (item) addCopy(item);
    } else if (!isFull()) {
      put(makeItem('text', { text: words.slice(0, LIMITS.slideText), w: 50 }));
    }
  }

  // ---- Tools above the slide ----

  tools.replaceChildren(...Object.keys(NAMES).map((type) => {
    const button = h('button', { class: 'slide-tool', title: 'Click to add, or drag onto the slide', onclick: () => add(type) }, glyph(ICONS[type]), h('span', {}, NAMES[type]));
    dragOnto(button, { target: () => canvas, onDrop: (point) => add(type, toSlide(point)) });
    return button;
  }));

  return {
    paint, key, copy, paste, dropFiles, choose,
    close() { isClosed = true; },
    get chosen() { return chosen; },
    panel: () => (find() ? itemPanel(find()) : slidePanel()),
    resized() { if (!typing) { question.elements.filter(({ type }) => type === 'text').forEach((item) => refresh(item)); fitAnswers(slide); placeFrame(); } },
  };
}
