import { confirmBox, connectToBoard, h, lengthOf, loadPicture, logo, notice, randomHex, storage, useColours } from './common.js';
import { accentFrom } from './photo.js';

const LIMIT = 60; // short lines stay big and bold on the poster
const MOST = 5;
const SEAT = 'photoboard.person'; // { code, secret }
const DRAFT = 'photoboard.draft'; // { code, text, author, editing }
const app = document.getElementById('app');
const { socket, ask } = connectToBoard();
const codeInLink = (new URLSearchParams(location.search).get('code') ?? '').replace(/\D/g, '').slice(0, 6);

let seat = storage.get(SEAT);
let state = null;
let paint = null; // refreshes the open page without disturbing what is being typed
if (seat && codeInLink && seat.code !== codeInLink) seat = null;

socket.on('connect', async () => {
  const code = seat?.code ?? codeInLink;
  if (code.length === 6) await join(code);
  else if (!state) showCode();
});
socket.on('state', (next) => { state = next; paint?.(); });
socket.on('ended', () => {
  state = null; paint = null; seat = null;
  storage.remove(SEAT); storage.remove(DRAFT);
  app.className = 'closed';
  app.replaceChildren(logo(), h('h1', {}, 'This board has ended'), h('p', { class: 'lead' }, 'Thank you for your words. The photo and messages have been deleted. If a poster was made, the host keeps it.'));
});

async function join(code, problem) {
  const secret = seat?.code === code ? seat.secret : randomHex(16);
  const reply = await ask('person:join', { code, secret });
  if (reply.offline) { if (problem) problem.textContent = reply.error; else socket.disconnect().connect(); return; }
  if (!reply.ok) {
    if (problem) { problem.textContent = reply.error; return; }
    seat = null; storage.remove(SEAT);
    showCode(reply.error);
    return;
  }
  seat = { code, secret };
  storage.set(SEAT, seat);
  const fresh = !state;
  state = reply.state;
  if (fresh) showBoard(); else paint?.();
}

function showCode(message = '') {
  const code = h('input', { id: 'code', inputMode: 'numeric', autocomplete: 'off', maxLength: 7, value: codeInLink });
  const problem = h('p', { class: 'problem', role: 'alert' }, message);
  app.className = 'enter';
  app.replaceChildren(logo(), h('h1', {}, 'Photo Board'), h('form', {
    noValidate: true,
    onsubmit(event) {
      event.preventDefault();
      const wanted = code.value.replace(/\s/g, '');
      if (!/^\d{6}$/.test(wanted)) { problem.textContent = 'Enter the 6-digit code from the big screen.'; code.focus(); return; }
      problem.textContent = '';
      join(wanted, problem);
    },
  }, h('label', { htmlFor: 'code' }, 'Board code'), code, problem, h('button', { class: 'solid' }, 'Open board')));
}

function showBoard() {
  const saved = storage.get(DRAFT);
  const draft = saved?.code === state.code ? saved : { code: state.code, text: '', author: saved?.author ?? '', editing: null };
  let requestId = randomHex(8);

  const photo = h('img', { class: 'portrait', src: state.photoUrl, alt: `Photo of ${state.name}` });
  loadPicture(state.photoUrl).then((picture) => useColours(accentFrom(picture))).catch(() => {});
  const text = h('textarea', { id: 'text', rows: 2, value: draft.text, placeholder: 'Short and punchy, like \u201cAlways the calm one\u201d', oninput: changed, enterKeyHint: 'enter' });
  const author = h('input', { id: 'author', value: draft.author, autocomplete: 'off', maxLength: 60, placeholder: 'Anonymous', oninput: changed });
  const left = h('span', { class: 'left', 'aria-live': 'polite' });
  const problem = h('p', { class: 'problem', role: 'alert' });
  const send = h('button', { class: 'solid' });
  const cancel = h('button', { type: 'button', class: 'plain', onclick: () => { stopEditing(); paint(); } }, 'Cancel');
  const textLabel = h('label', { htmlFor: 'text' });
  const form = h('form', { noValidate: true, onsubmit: submit },
    h('div', { class: 'label-row' }, textLabel, left), text, h('label', { htmlFor: 'author' }, 'Your name (optional)'), author,
    h('p', { class: 'hint' }, 'Leave this empty to stay anonymous. Not even the host can see who wrote it.'), problem, h('div', { class: 'send-row' }, send, cancel),
    h('p', { class: 'hint' }, 'Your words go on a poster, which the host keeps.'));
  const status = h('p', { class: 'status', role: 'status' });
  const list = h('section', { class: 'yours' });

  app.className = 'write';
  app.replaceChildren(h('header', {}, logo()),
    h('div', { class: 'subject' }, photo, h('div', {}, h('h1', {}, state.name), h('p', { class: 'headline' }, state.headline))),
    status, form, list);

  function changed() {
    Object.assign(draft, { text: text.value, author: author.value });
    storage.set(DRAFT, draft);
    const used = lengthOf(text.value);
    left.textContent = used > LIMIT ? `${used - LIMIT} too many` : `${LIMIT - used} left`;
    left.classList.toggle('is-over', used > LIMIT);
  }
  function stopEditing() { draft.editing = null; text.value = ''; changed(); }

  async function submit(event) {
    event.preventDefault();
    problem.textContent = '';
    if (!text.value.trim()) { problem.textContent = 'Write a message first.'; text.focus(); return; }
    if (lengthOf(text.value) > LIMIT) { problem.textContent = `Keep your message to ${LIMIT} characters.`; text.focus(); return; }
    send.disabled = true;
    const words = { text: text.value, author: author.value };
    const reply = draft.editing ? await ask('person:edit', { id: draft.editing, ...words }) : await ask('person:post', { requestId, ...words });
    send.disabled = false;
    if (!reply.ok) { problem.textContent = reply.error; return; }
    const edited = Boolean(draft.editing);
    requestId = randomHex(8);
    state = reply.state;
    stopEditing();
    text.blur(); author.blur();
    paint(edited ? 'Your message has been updated.' : 'Your message is on the board.');
    status.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  paint = (message = '') => {
    const { yours, locked } = state;
    if (draft.editing && !yours.some((m) => m.id === draft.editing)) stopEditing();
    const full = yours.length >= MOST && !draft.editing;
    form.hidden = locked || full;
    status.textContent = locked ? 'This board is closed to new messages. Thank you for your words.' : message || (full ? 'You have written 5 messages, which is the most each person can add.' : '');
    status.classList.toggle('is-good', Boolean(message) && !locked);
    const first = state.name.split(' ')[0];
    textLabel.textContent = draft.editing ? 'Edit your message' : yours.length ? 'Write another' : `Your words for ${first}`;
    send.textContent = draft.editing ? 'Save changes' : 'Send to the board';
    cancel.hidden = !draft.editing;
    list.replaceChildren(...(yours.length ? [h('h2', {}, 'Your messages'), ...yours.map((m) => h('article', {},
      h('p', { class: 'words' }, m.text), h('p', { class: 'author' }, m.author || 'Anonymous'),
      !locked && h('div', { class: 'edit-row' },
        h('button', { class: 'link', onclick: () => { draft.editing = m.id; text.value = m.text; author.value = m.author; changed(); paint(); text.focus(); } }, 'Edit'),
        h('button', {
          class: 'link',
          onclick: async () => {
            if (!(await confirmBox('Delete this message?', 'Delete'))) return;
            const reply = await ask('person:delete', { id: m.id });
            if (!reply.ok) { notice(reply.error); return; }
            state = reply.state;
            paint('Your message has been deleted.');
          },
        }, 'Delete'))))] : []));
    changed();
  };
  paint();
}
