// The gallery wall: the portrait in the middle, and every message arranged around it.
import { confirmBox, h, spaced } from './common.js';
import { polish, wrap } from './text.js';

const SIZES = [46, 41, 36, 32, 28.5, 25.5, 23, 21, 19, 17.5, 16, 15, 14]; // pixels on a 1920 x 1080 screen
const PAGE_MS = 15_000;
const SPOTLIGHT_MS = 7_000;
const pen = document.createElement('canvas').getContext('2d');
// The wall's own typefaces, read from the stylesheet so that measuring and showing can never disagree.
const face = (name) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`);

/**
 * Draws one board inside `root`. onRemove(id) is called after the host confirms.
 * Returns { update(state), close() }.
 */
export function openWall({ root, state: first, joinUrl, qr, onRemove }) {
  const notes = h('div', { class: 'notes' });
  const spotlight = h('blockquote', { class: 'spotlight', 'aria-hidden': 'true' });
  const pager = h('p', { class: 'pager' });
  const photo = h('img', { class: 'portrait', src: first.photoUrl, alt: `Photo of ${first.name}` });
  const title = h('h1', {}, polish(first.name));
  const address = joinUrl.replace(/^https?:\/\//, '').replace(/\?.*/, '');
  const site = address.split('/')[0];
  const centre = h('div', { class: 'centre' }, photo, title, h('p', { class: 'headline' }, polish(first.headline)), spotlight,
    h('div', { class: 'join' }, h('img', { class: 'qr', src: qr, alt: 'QR code to add a message' }),
      h('div', {}, h('p', {}, 'Add your words at'), h('p', { class: 'address', style: { '--letters': site.length } }, site, h('wbr'), address.slice(site.length)), h('p', { class: 'code', 'aria-label': `Code ${first.code}` }, spaced(first.code)))));
  const stage = h('section', { class: 'wall' }, notes, centre, pager);
  root.append(stage);

  let state = first;
  const shown = new Map(); // id -> element
  let pages = [[]];
  let page = 0;
  let small = false;
  let turn = 0;

  // ---- Working out where everything goes ----

  function measureNote({ text, author }, size, width) {
    pen.font = `400 ${size}px ${face('text')}`;
    const lines = wrap(polish(text), width, (part) => pen.measureText(part).width);
    const small = Math.max(size * 0.6, 12.5 * unit());
    pen.font = `600 ${small}px ${face('sans')}`;
    const names = author ? wrap(author, width, (part) => pen.measureText(part).width) : [];
    const height = size * 0.75 + lines.length * size * 1.34 + (names.length ? small * 0.45 + names.length * small * 1.35 : 0);
    return { lines, names, small, height };
  }
  const unit = () => Math.min(innerWidth / 1920, innerHeight / 1080);

  /** Places messages column by column, always in the emptiest one. Returns how many fitted. */
  function place(messages, size, perSide, box) {
    const gap = size * 1.15;
    const gutter = Math.max(size * 1.1, 26 * unit());
    const width = (box.side - gutter * (perSide - 1)) / perSide;
    const columns = [];
    // Nearest the portrait first, so a quiet board still gathers around it.
    for (let i = perSide - 1; i >= 0; i--) {
      columns.push({ x: i * (width + gutter), used: 0, notes: [] });
      columns.push({ x: box.right + (perSide - 1 - i) * (width + gutter), used: 0, notes: [] });
    }
    let count = 0;
    for (const message of messages) {
      const note = measureNote(message, size, width);
      const column = columns.reduce((a, b) => (b.used < a.used - 1 ? b : a));
      if (column.used + note.height > box.height) break;
      column.notes.push({ message, ...note, y: column.used });
      column.used += note.height + gap;
      count += 1;
    }
    const placed = columns.flatMap((column) => {
      // A few messages hang level with the middle of the portrait. A full wall lines up along the top.
      const lift = small ? 0 : Math.max(0, (box.height - (column.used - gap)) / 2);
      return column.notes.map((note) => ({ ...note, x: column.x, y: note.y + lift, width, size }));
    });
    return { count, placed };
  }

  function arrange() {
    const scale = unit();
    const { messages } = state;
    small = messages.length > 14;
    stage.classList.toggle('is-busy', small);
    const area = notes.getBoundingClientRect();
    const middle = centre.getBoundingClientRect();
    const space = 60 * scale;
    const box = { height: area.height, side: middle.left - area.left - space, right: middle.right - area.left + space };
    if (box.side < 100) return;
    let best = null;
    for (const size of SIZES) {
      for (const perSide of [1, 2, 3, 4]) {
        const width = box.side / perSide;
        if (width / (size * scale * 0.46) < 19) continue;
        const tried = place(messages, size * scale, perSide, box);
        if (tried.count === messages.length) { best = [tried.placed]; break; }
      }
      if (best) break;
    }
    if (!best) {
      // More than one screen can hold: split into pages at the smallest size.
      best = [];
      let rest = messages;
      const size = SIZES.at(-1) * scale;
      const perSide = Math.max(1, Math.min(4, Math.floor(box.side / (size * 0.46 * 26))));
      while (rest.length) {
        const { count, placed } = place(rest, size, perSide, box);
        best.push(placed);
        rest = rest.slice(Math.max(1, count));
      }
    }
    pages = best;
    page = Math.min(page, pages.length - 1);
    draw();
  }

  // ---- Putting it on screen ----

  function draw() {
    const present = new Set();
    for (const note of pages[page]) {
      const { message } = note;
      present.add(message.id);
      let el = shown.get(message.id);
      if (!el) {
        el = h('article', { class: 'note is-new' }, h('div', { class: 'words' }), h('p', { class: 'author' }),
          h('button', { class: 'remove', onclick: () => ask(message.id) }, 'Remove'));
        shown.set(message.id, el);
        notes.append(el);
        requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('is-new')));
      }
      el.querySelector('.remove').setAttribute('aria-label', `Remove this message: ${message.text.slice(0, 60)}`);
      el.style.width = `${note.width}px`;
      el.style.setProperty('--size', `${note.size}px`);
      el.style.setProperty('--small', `${note.small}px`);
      el.style.transform = `translate(${note.x}px, ${note.y}px)`;
      const key = `${note.size}|${note.width}|${message.text}|${message.author}`;
      if (el.dataset.key !== key) {
        el.dataset.key = key;
        el.querySelector('.words').replaceChildren(...note.lines.map((line) => h('span', {}, line.hyphen ? `${line.text}-` : line.text)));
        el.querySelector('.author').hidden = !message.author;
        el.querySelector('.author').replaceChildren(...note.names.map((line) => h('span', {}, line.text)));
      }
    }
    for (const [id, el] of shown) if (!present.has(id)) { el.remove(); shown.delete(id); }
    pager.textContent = pages.length > 1 ? `${page + 1} of ${pages.length}` : '';
    notes.dataset.count = state.messages.length;
  }

  async function ask(id) {
    const message = state.messages.find((m) => m.id === id);
    if (message && await confirmBox(`Remove \u201c${message.text.length > 90 ? `${message.text.slice(0, 90)}\u2026` : message.text}\u201d from the board?`, 'Remove')) onRemove(id);
  }

  /** On a busy wall the type gets small, so one message at a time is shown large under the portrait. */
  function nextSpotlight() {
    const list = [...state.messages].reverse(); // newest first
    if (!small || !list.length) { spotlight.replaceChildren(); return; }
    const message = list[turn++ % list.length];
    const box = spotlight.getBoundingClientRect();
    const text = polish(message.text);
    let size = 34 * unit();
    let lines;
    for (; size > 15 * unit(); size -= unit()) {
      pen.font = `400 ${size}px ${face('display')}`;
      lines = wrap(text, box.width, (part) => pen.measureText(part).width, { balance: true });
      if (lines.length * size * 1.24 + 30 * unit() <= box.height) break;
    }
    const words = h('div', { class: 'spot is-new', style: { '--size': `${size}px` } }, h('p', {}, lines.map((line) => h('span', {}, line.hyphen ? `${line.text}-` : line.text))), message.author && h('footer', {}, message.author));
    spotlight.replaceChildren(words);
    requestAnimationFrame(() => requestAnimationFrame(() => words.classList.remove('is-new')));
  }

  const timers = [
    setInterval(() => { if (pages.length > 1 && !stage.querySelector('.note:hover, .note:focus-within')) { page = (page + 1) % pages.length; draw(); } }, PAGE_MS),
    setInterval(nextSpotlight, SPOTLIGHT_MS),
  ];
  const watcher = new ResizeObserver(() => { arrange(); nextSpotlight(); });
  photo.decode().catch(() => {}).then(() => { watcher.observe(stage); });

  return {
    update(next) {
      const before = new Set(state.messages.map((m) => m.id));
      const wasSmall = small;
      state = next;
      const added = next.messages.find((m) => !before.has(m.id));
      arrange();
      if (added && pages.length > 1) { page = Math.max(0, pages.findIndex((list) => list.some((n) => n.message.id === added.id))); draw(); }
      if (added) turn = 0;
      if (small !== wasSmall) requestAnimationFrame(() => { arrange(); nextSpotlight(); });
    },
    close() { timers.forEach(clearInterval); watcher.disconnect(); stage.remove(); },
  };
}
