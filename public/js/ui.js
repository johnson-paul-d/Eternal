// Small helpers shared by the player and host pages.

/**
 * Builds an element. Text always goes in as text, never as HTML, so nicknames and quiz
 * content can not inject markup.
 */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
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
  { name: 'star', path: 'M50 6 63 36 95 39 71 61 78 93 50 76 22 93 29 61 5 39 37 36Z' },
  { name: 'moon', path: 'M62 6A45 45 0 1 0 94 66 38 38 0 0 1 62 6Z' },
  { name: 'heart', path: 'M50 91C10 62 4 43 9 28 15 10 39 7 50 28 61 7 85 10 91 28 96 43 90 62 50 91Z' },
  { name: 'bolt', path: 'M60 4 16 56H45L36 96 84 40H54Z' },
];
export const shapeName = (index) => SHAPES[index].name;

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
export const TICK = 'M10 54 24 40 41 57 77 18 91 32 41 84Z';
export const CROSS = 'M22 8 50 36 78 8 92 22 64 50 92 78 78 92 50 64 22 92 8 78 36 50 8 22Z';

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
export function connectToServer() {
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
  show();
  socket.on('connect', hide);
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

export function confirmBox(message, actionLabel) {
  return new Promise((resolve) => {
    const box = h('dialog', { class: 'box' },
      h('p', {}, message),
      h('div', { class: 'row' },
        h('button', { class: 'button quiet', onclick: () => box.close('no') }, 'Cancel'),
        h('button', { class: 'button', onclick: () => box.close('yes') }, actionLabel)));
    box.addEventListener('close', () => { box.remove(); resolve(box.returnValue === 'yes'); });
    document.body.append(box);
    box.showModal();
  });
}

export function notice(message) {
  document.querySelector('.notice')?.remove();
  const el = h('div', { class: 'notice', role: 'status' }, message);
  document.body.append(el);
  setTimeout(() => el.remove(), 5000);
}
