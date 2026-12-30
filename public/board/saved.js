// Finished posters are kept for the host: sent to the server as soon as they are made, and shown in a
// gallery to download at any time.
import { confirmBox, h, logo, plural } from './common.js';

const PREVIEW_WIDTH = 320;

async function call(token, path = '', options = {}) {
  let response;
  try {
    response = await fetch(`/board/posters${path}`, { ...options, headers: { authorization: `Bearer ${token}` } });
  } catch { throw new Error('The server did not reply. Check your connection and try again.'); }
  if (response.ok) return response;
  const { error } = await response.json().catch(() => ({}));
  throw new Error(response.status === 401 ? 'You have been signed out. Refresh this page and sign in again.' : error ?? 'Something went wrong. Try again.');
}

/** The same photo and words always give the same id, so another colour replaces the poster and a new message makes another. */
export function posterId({ photoUrl, name, headline, messages }) {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (const letter of JSON.stringify([photoUrl, name, headline, messages.map(({ id, author, text }) => [id, author, text])])) {
    a = Math.imul(a ^ letter.codePointAt(0), 2654435761);
    b = Math.imul(b ^ letter.codePointAt(0), 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return [a, b].map((half) => (half >>> 0).toString(16).padStart(8, '0')).join('');
}

export function fileName({ name, headline, made = Date.now() }) {
  const time = new Date(made);
  const day = [time.getFullYear(), time.getMonth() + 1, time.getDate()].map((v) => String(v).padStart(2, '0')).join('-');
  return `${`${name} ${headline}`.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-|-$/g, '')}-poster-${day}.pdf`;
}

/** Saves a finished poster. `sheet` is the canvas with the whole poster on it. */
export async function keepPoster(token, { id, name, headline, messages, file, sheet }) {
  const small = h('canvas', { width: PREVIEW_WIDTH, height: Math.round(PREVIEW_WIDTH * sheet.height / sheet.width) });
  const pen = small.getContext('2d');
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(sheet, 0, 0, small.width, small.height);
  const form = new FormData();
  for (const [key, value] of Object.entries({ name, headline, messages, pdf: file, picture: await new Promise((resolve) => { small.toBlob(resolve, 'image/jpeg', 0.8); }) })) form.set(key, value);
  await call(token, `/${id}`, { method: 'PUT', body: form });
}

/** Opens the gallery of saved posters. With `keeps` false, the server has nowhere to save them. */
export async function openSaved(token, keeps) {
  const status = h('p', { class: 'count', role: 'status' });
  const place = h('div', { class: 'gallery' });
  const box = h('dialog', { class: 'keepsake', 'aria-label': 'Saved posters' },
    h('header', { class: 'bar hall-bar' }, logo(), status, h('button', { class: 'plain', onclick: () => box.close() }, 'Close')),
    h('div', { class: 'hall' }, h('h1', {}, 'Saved posters'), place));
  box.addEventListener('close', () => box.remove());
  document.body.append(box);
  box.showModal();

  let posters = [];
  const say = (...words) => place.replaceChildren(h('div', { class: 'quiet' }, ...words));
  const counted = () => { status.textContent = posters.length ? plural(posters.length, 'poster') : ''; };
  const nothing = () => say(h('p', {}, 'Nothing here yet. Every poster you generate is saved here by itself.'));

  function frame(poster) {
    const { id, name, headline, messages, made, picture } = poster;
    const problem = h('p', { class: 'problem', role: 'alert' });
    const download = h('button', {
      class: 'solid', 'aria-label': `Download PDF of the poster for ${name}`,
      async onclick() {
        problem.textContent = '';
        download.disabled = true;
        download.textContent = 'Downloading';
        try {
          const url = URL.createObjectURL(await (await call(token, `/${id}`)).blob());
          h('a', { href: url, download: fileName(poster) }).click();
          setTimeout(() => URL.revokeObjectURL(url), 60_000);
        } catch (error) { problem.textContent = error.message; }
        download.disabled = false;
        download.textContent = 'Download PDF';
      },
    }, 'Download PDF');
    const remove = h('button', {
      class: 'plain', 'aria-label': `Delete the poster for ${name}`,
      async onclick() {
        if (!(await confirmBox(`Delete the poster for ${name}? It cannot be brought back.`, 'Delete poster'))) return;
        problem.textContent = '';
        remove.disabled = true;
        try {
          await call(token, `/${id}`, { method: 'DELETE' });
          posters = posters.filter((other) => other !== poster);
          item.remove();
          counted();
          if (!posters.length) nothing();
        } catch (error) { problem.textContent = error.message; remove.disabled = false; }
      },
    }, 'Delete');
    const item = h('article', {},
      picture ? h('img', { src: picture, alt: `Poster for ${name}` }) : h('div', { class: 'no-picture' }),
      h('h2', {}, name), h('p', { class: 'saved-headline' }, headline),
      h('p', { class: 'saved-when' }, `${new Date(made).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}, ${plural(messages, 'message')}`),
      h('div', { class: 'saved-actions' }, download, remove), problem);
    return item;
  }

  async function load() {
    if (!keeps) { say(h('p', {}, 'Posters are not saved online yet, so download each one when you make it. To set this up, follow “Saved posters” in the README.')); return; }
    say(h('p', {}, 'Fetching your posters'));
    try {
      ({ posters } = await (await call(token)).json());
      counted();
      if (posters.length) place.replaceChildren(...posters.map(frame)); else nothing();
    } catch (error) { say(h('p', { role: 'alert' }, error.message), h('button', { class: 'solid', onclick: load }, 'Try again')); }
  }
  await load();
}
