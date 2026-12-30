// Small helpers for the Photo Board pages. Text always goes in as text, never as HTML.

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
  el.append(...children.flat(3).filter((child) => child !== null && child !== undefined && child !== false && child !== ''));
  return el;
}

export const logo = () => h('img', { class: 'logo', src: '/brand/eternal-logo.svg', alt: 'Eternal' });

export const storage = {
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private browsing */ } },
  remove(key) { try { localStorage.removeItem(key); } catch { /* nothing stored */ } },
};

const letters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
export const lengthOf = (text) => [...letters.segment(text.replace(/\s+/g, ' ').trim())].length;
export const randomHex = (bytes) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
export const spaced = (code) => `${code.slice(0, 3)} ${code.slice(3)}`;
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Connects to the board server, and covers the page whenever the line is down. */
export function connectToBoard() {
  const socket = window.io('/board', { reconnectionDelay: 500, reconnectionDelayMax: 3000 });
  const cover = document.getElementById('connecting');
  let slow;
  const show = () => { cover.hidden = false; clearTimeout(slow); slow = setTimeout(() => cover.classList.add('is-slow'), 4000); };
  const hide = () => { clearTimeout(slow); cover.classList.remove('is-slow'); cover.hidden = true; };
  show();
  socket.on('connect', hide);
  socket.on('disconnect', show);
  const ask = async (event, payload = {}, wait = 9000) => {
    try { return await socket.timeout(wait).emitWithAck(event, payload); } catch {
      return { ok: false, offline: true, error: 'The server did not reply. Check your connection and try again.' };
    }
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !socket.connected) socket.connect();
  });
  return { socket, ask };
}

export function confirmBox(message, action) {
  return new Promise((resolve) => {
    const box = h('dialog', { class: 'box' }, h('p', {}, message), h('div', { class: 'row' },
      h('button', { class: 'plain', onclick: () => box.close('no') }, 'Cancel'),
      h('button', { class: 'solid', onclick: () => box.close('yes') }, action)));
    box.addEventListener('close', () => { box.remove(); resolve(box.returnValue === 'yes'); });
    document.body.append(box);
    box.showModal();
  });
}

export function notice(message) {
  document.querySelector('.notice')?.remove();
  const el = h('p', { class: 'notice', role: 'status' }, message);
  (document.querySelector('dialog[open]') ?? document.body).append(el);
  setTimeout(() => el.remove(), 5000);
}

export function useColours({ accent, deep, pale, tint }) {
  for (const [name, value] of Object.entries({ accent, deep, pale, tint })) document.documentElement.style.setProperty(`--${name}`, value);
}
export async function loadPicture(url) {
  const picture = new Image();
  picture.src = url;
  await picture.decode();
  return picture;
}
