// Small helpers shared by the player and host pages.

/**
 * Builds an element. Text always goes in as text, never as HTML, so nicknames and quiz
 * content can not inject markup.
 */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key === 'style') for (const [name, v] of Object.entries(value)) el.style.setProperty(name, v);
    else if (key in el && !key.includes('-') && key !== 'list' && key !== 'form') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return el;
}

const SVG = 'http://www.w3.org/2000/svg';
const SHAPES = [
  { name: 'hexagon', path: 'M50 4 90 27V73L50 96 10 73V27Z' },
  { name: 'arch', path: 'M10 92V48A40 40 0 0 1 90 48V92Z' },
  { name: 'cross', path: 'M35 8H65V35H92V65H65V92H35V65H8V35H35Z' },
  { name: 'slant', path: 'M34 12H98L66 88H2Z' },
];
export const shapeName = (index) => SHAPES[index].name;
export const LETTERS = ['A', 'B', 'C', 'D'];

export function shape(index) {
  return icon(SHAPES[index].path, 'shape');
}

export function icon(path, className = 'icon') {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  const el = document.createElementNS(SVG, 'path');
  el.setAttribute('d', path);
  svg.append(el);
  return svg;
}

// Thin line icons on a 24 by 24 grid.
const LINES = {
  check: 'M4.5 12.5 9.5 17.5 19.5 6.5',
  close: 'M6 6 18 18M18 6 6 18',
  dash: 'M6 12H18',
  plus: 'M12 5V19M5 12H19',
  back: 'M15 5 8 12 15 19',
  undo: 'M8 5 4 9 8 13M4 9H14A5.5 5.5 0 0 1 14 20H9',
  redo: 'M16 5 20 9 16 13M20 9H10A5.5 5.5 0 0 0 10 20H15',
  copy: 'M9 9H20V20H9ZM15 9V4H4V15H9',
  trash: 'M5 7H19M10 7V4H14V7M7 7 8 20H16L17 7M10.5 11V16M13.5 11V16',
  picture: 'M4 5H20V19H4ZM4 16 9 11 13 15 16 12 20 16M15.5 8.700V8.800',
  save: 'M12 4V15M7 10.500 12 15.500 17 10.500M5 19.500H19',
  list: 'M9 6H20M9 12H20M9 18H20M4 6H4.100M4 12H4.100M4 18H4.100',
  grid: 'M4 4H10V10H4ZM14 4H20V10H14ZM4 14H10V20H4ZM14 14H20V20H14Z',
  half: 'M4 5H11V19H4ZM13 5H20V19H13Z',
  live: 'M12 10.500A1.500 1.500 0 1 1 12 13.500 1.500 1.500 0 0 1 12 10.500ZM7.500 16.500A6.400 6.400 0 0 1 7.500 7.500M16.500 7.500A6.400 6.400 0 0 1 16.500 16.500M4.700 19.300A10.300 10.300 0 0 1 4.700 4.700M19.300 4.700A10.300 10.300 0 0 1 19.300 19.300',
  shuffle: 'M4 7H8L16 17H20M4 17H8L16 7H20M17.500 4.500 20 7 17.500 9.500M17.500 14.500 20 17 17.500 19.500',
  exit: 'M14 4H5V20H14M10 12H20M16.500 8.500 20 12 16.500 15.500',
  photos: 'M3.5 4H11V11H3.5ZM13 4H20.5V11H13ZM3.5 13H11V20H3.5ZM13 13H20.5V20H13ZM3.500 9.500 6 7.500 9 10.500M13 18.500 15.500 16.500 18.500 19.500',
  canvas: 'M4 8V4H8M16 4H20V8M20 16V20H16M8 20H4V16M9 9H15V15H9Z',
  text: 'M5 7V4.500H19V7M12 4.500V19.500M9 19.500H15',
  shapes: 'M4 4H13V13H4ZM11 15.500A4.500 4.500 0 1 0 20 15.500 4.500 4.500 0 1 0 11 15.500Z',
  answer: 'M3.500 7H20.500V17H3.500ZM7 12 9 14 12.500 10.500M15.500 12H17.500',
  clock: 'M12 3.500A8.500 8.500 0 1 1 12 20.500 8.500 8.500 0 0 1 12 3.500ZM12 7.500V12L15 14',
  people: 'M9 11A3.300 3.300 0 1 0 9 4.400 3.300 3.300 0 0 0 9 11ZM3 19.500C3 16 5.500 14.300 9 14.300S15 16 15 19.500M16 4.800A3 3 0 0 1 16 10.600M17.800 14.600C20 15.400 21 17 21 19.500',
  alignLeft: 'M4 6H20M4 12H14M4 18H17', alignCentre: 'M4 6H20M7 12H17M5.500 18H18.500', alignRight: 'M4 6H20M10 12H20M7 18H20',
  toFront: 'M5 4H19M12 20V8M7.500 12.500 12 8 16.500 12.500', forward: 'M12 19V6M7.500 10.500 12 6 16.500 10.500',
  backward: 'M12 5V18M7.500 13.500 12 18 16.500 13.500', toBack: 'M5 20H19M12 4V16M7.500 11.500 12 16 16.500 11.500',
  sideLeft: 'M4 4V20M8 8H18V16H8Z', sideMiddle: 'M12 3V6.500M12 17.500V21M6 7H18V17H6Z', sideRight: 'M20 4V20M6 8H16V16H6Z',
  sideTop: 'M4 4H20M8 8H16V18H8Z', sideCentre: 'M3 12H6.500M17.500 12H21M7 6H17V18H7Z', sideBottom: 'M4 20H20M8 6H16V16H8Z',
};
export function glyph(name, className = 'glyph') {
  const svg = icon(LINES[name], className);
  svg.setAttribute('viewBox', '0 0 24 24');
  return svg;
}
/** White or near-black words, whichever reads better on a colour. */
export function inkFor(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (light + 0.05) >= (light + 0.05) / 0.056 ? '#ffffff' : '#101114';
}

/** The look of an answer that has its own colour instead of one of the usual four. */
export const tileStyle = (colour) => (colour
  ? { '--tile': colour, '--tile-top': `color-mix(in srgb, ${colour} 86%, white)`, '--tile-ink': inkFor(colour) } : {});

/**
 * The inside of an answer tile: its shape and words, or a picture above a coloured label.
 * With `small`, a picture sits beside the words instead, for lists where only some answers have one.
 */
export function answerFace(index, { words = '', picture = '', fit = 'cover', small = false, mark = null }) {
  const name = h('span', { class: 'tile-words' }, words);
  if (!picture) return [shape(index), name, mark];
  const photo = h('img', {
    class: `tile-picture ${fit === 'contain' ? 'is-whole' : ''}`, src: picture, alt: words || `Picture ${LETTERS[index]}`,
    referrerPolicy: 'no-referrer', onerror: () => photo.classList.add('is-missing'),
  });
  if (small) return [shape(index), photo, name, mark];
  return [photo, h('div', { class: 'tile-label' }, shape(index), name, mark)];
}

/** Six dots that say "drag me". */
export function gripDots() {
  const svg = icon('M8 5.500h.01M16 5.500h.01M8 12h.01M16 12h.01M8 18.500h.01M16 18.500h.01', 'glyph dots');
  svg.setAttribute('viewBox', '0 0 24 24');
  return svg;
}

/** Gives an element (or the whole page) a quiz's theme and accent colour. */
export function applyTheme(el, theme) {
  el.dataset.theme = theme?.preset ?? 'onyx';
  if (theme?.accent) el.style.setProperty('--accent', theme.accent);
  else el.style.removeProperty('--accent');
}

export const logo = () => h('img', { class: 'logo', src: '/brand/eternal-logo.svg', alt: 'Eternal' });
/** An empty space for the 3D mark to float in. Pass it to stage.mood(). */
export const markSlot = () => h('div', { class: 'mark-slot', 'aria-hidden': 'true' }, h('img', { src: '/brand/eternal-mark.svg', alt: '' }));

export function ordinal(n) {
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
  return `${n}${suffix}`;
}
export const number = (n) => n.toLocaleString('en');
export const plural = (n, word) => `${number(n)} ${word}${n === 1 ? '' : 's'}`;

/** Marks long text so the stylesheet can step the type size down. */
export const sizeClass = (text, medium, long) => (text.length > long ? 'is-long' : text.length > medium ? 'is-medium' : '');

const fetched = new Set();
/** Fetches pictures that will be needed soon, so they are there when the clock starts. */
export function fetchSoon(pictures = []) {
  for (const src of pictures) {
    if (fetched.has(src)) continue;
    fetched.add(src);
    Object.assign(new Image(), { referrerPolicy: 'no-referrer', src });
  }
}

/** localStorage that keeps working (for this visit) when the browser blocks storage. */
export const storage = {
  get(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
  },
  remove(key) {
    try { localStorage.removeItem(key); } catch { /* nothing stored */ }
  },
};

/** Connects to the server and shows the "Connecting..." cover whenever the line is down. */
export function connectToServer({ quiet = false } = {}) {
  const socket = window.io({ reconnectionDelay: 500, reconnectionDelayMax: 3000, timeout: 20_000 });
  const cover = document.getElementById('connecting');
  let slowTimer;
  const show = () => {
    cover.hidden = false;
    clearTimeout(slowTimer);
    slowTimer = setTimeout(() => cover.classList.add('is-slow'), 4000);
  };
  const hide = () => {
    clearTimeout(slowTimer);
    cover.classList.remove('is-slow');
    cover.hidden = true;
  };
  // When there is something to do before the connection is there, only mention it if it takes a while.
  const mention = setTimeout(show, quiet ? 1500 : 0);
  if (quiet) cover.hidden = true;
  socket.on('connect', () => { clearTimeout(mention); hide(); });
  socket.on('disconnect', show);

  /** Sends a message and resolves to the reply, or to an error reply if none comes back. */
  const ask = async (event, payload = {}, wait = 8000) => {
    try {
      return await socket.timeout(wait).emitWithAck(event, payload);
    } catch {
      return { ok: false, offline: true, error: 'The server did not reply. Check your connection and try again.' };
    }
  };

  // A phone that was locked can come back holding a dead connection. Check, and reconnect if so.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (!socket.connected) { socket.connect(); return; }
    socket.timeout(3000).emit('ping:check', {}, (error) => {
      if (error) socket.disconnect().connect();
    });
  });
  return { socket, ask };
}

/** Shows a dialog and removes it from the page when it closes. */
export function openBox(className, ...children) {
  const box = h('dialog', { class: `box ${className}` }, ...children);
  box.addEventListener('close', () => box.remove());
  // A click on the dimmed area outside closes it.
  box.addEventListener('pointerdown', (event) => { if (event.target === box) box.close(''); });
  document.body.append(box);
  box.showModal();
  return box;
}

export function confirmBox(message, actionLabel) {
  return new Promise((resolve) => {
    const box = openBox('confirm',
      h('p', {}, message),
      h('div', { class: 'row' },
        h('button', { class: 'button quiet', onclick: () => box.close('no') }, 'Cancel'),
        h('button', { class: 'button', onclick: () => box.close('yes') }, actionLabel)));
    box.addEventListener('close', () => resolve(box.returnValue === 'yes'));
  });
}

/** A short message at the bottom of the screen, with an optional action such as Undo. */
export function notice(message, action) {
  document.querySelector('.notice')?.remove();
  const el = h('div', { class: 'notice', role: 'status', popover: 'manual' }, h('span', {}, message),
    action && h('button', { onclick: () => { el.remove(); action.run(); } }, action.label));
  document.body.append(el);
  el.showPopover?.(); // Keeps it above any open dialog.
  setTimeout(() => el.remove(), action ? 8000 : 5000);
}
