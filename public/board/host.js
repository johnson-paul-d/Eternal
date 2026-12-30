import { confirmBox, connectToBoard, h, loadPicture, logo, notice, plural, storage, useColours } from './common.js';
import { cutOut, prepare } from './cutout.js';
import { drawScene, drawWords, loadFonts, matchPalette, PALETTES, textMeasure } from './draw.js';
import { makePdf } from './pdf.js';
import { composePoster, PAGE } from './poster.js';
import { accentFrom, cropBox, exportCrop, openPhoto, PHOTO_SHAPE } from './photo.js';
import { fileName, keepPoster, openSaved, posterId } from './saved.js';
import { openWall } from './wall.js';

const SESSION = 'photoboard.host';
const app = document.getElementById('app');
const { socket, ask } = connectToBoard();
let session = storage.get(SESSION) ?? {}; // { token, code }
let board = null; // latest state of the open board
let wall = null;
let colours = null;
let openBoards = [];
let keeps = false; // whether finished posters are saved online
let view = null;

function remember(changes) { session = { ...session, ...changes }; storage.set(SESSION, session); }

socket.on('connect', async () => {
  if (!session.token) { showLogin(); return; }
  const reply = await ask('host:resume', { token: session.token });
  if (reply.offline) { socket.disconnect().connect(); return; }
  if (!reply.ok) { leaveBoard(); remember({ token: null, code: null }); showLogin(); return; }
  ({ boards: openBoards, keeps } = reply);
  if (session.code) await enterBoard(session.code);
  else if (view !== 'setup') showSetup();
});
socket.on('state', (state) => { if (state.code === session.code) { board = state; paintBar(); wall?.update(state); } });
socket.on('ended', () => { leaveBoard(); showSetup(); });

// ---- Sign in -------------------------------------------------------------------------------------

function showLogin() {
  view = 'login';
  const password = h('input', { id: 'password', type: 'password', autocomplete: 'current-password' });
  const problem = h('p', { class: 'problem', role: 'alert' });
  const button = h('button', { class: 'solid' }, 'Sign in');
  app.className = 'login';
  app.replaceChildren(logo(), h('h1', {}, 'Photo Board'), h('p', { class: 'lead' }, 'One person, everyone’s words, and a poster with real character.'),
    h('form', {
      async onsubmit(event) {
        event.preventDefault();
        button.disabled = true;
        const reply = await ask('host:login', { password: password.value });
        button.disabled = false;
        if (!reply.ok) { problem.textContent = reply.error; password.select(); return; }
        remember({ token: reply.token });
        ({ boards: openBoards, keeps } = reply);
        showSetup();
      },
    }, h('label', { htmlFor: 'password' }, 'Host password'), password, problem, button));
  password.focus();
}

// ---- New board -----------------------------------------------------------------------------------

function showSetup() {
  view = 'setup';
  let bitmap = null;
  const crop = { zoom: 1, x: 0.5, y: 0.4 };
  const name = h('input', { id: 'name', maxLength: 60, autocomplete: 'off' });
  const headline = h('input', { id: 'headline', maxLength: 90, autocomplete: 'off', placeholder: 'Farewell and thank you' });
  const problem = h('p', { class: 'problem', role: 'alert' });
  const file = h('input', { type: 'file', id: 'photo', accept: 'image/jpeg,image/png,image/webp', onchange: () => use(file.files[0]) });
  const canvas = h('canvas', { width: 880, height: 880 / PHOTO_SHAPE, tabIndex: 0, role: 'img', 'aria-label': 'Photo crop. Drag to move it, or use the arrow keys.', hidden: true });
  const zoom = h('input', { type: 'range', id: 'zoom', min: '1', max: '3', step: '0.01', value: '1', oninput: () => { crop.zoom = Number(zoom.value); paint(); } });
  const tools = h('div', { class: 'crop-tools', hidden: true }, h('label', { htmlFor: 'zoom' }, 'Zoom'), zoom, h('label', { class: 'plain', htmlFor: 'photo' }, 'Change photo'));
  const guide = h('p', { class: 'hint', hidden: true }, 'Drag to move. The person is cut out for the poster, so show them clearly, from the waist up if you can.');
  const empty = h('label', { class: 'drop', htmlFor: 'photo' }, h('strong', {}, 'Add a photo'), h('span', {}, 'Drop it here or click to choose. JPG, PNG or WebP.'));
  const frame = h('div', {
    class: 'frame',
    ondragover: (event) => { event.preventDefault(); frame.classList.add('is-over'); },
    ondragleave: () => frame.classList.remove('is-over'),
    ondrop: (event) => { event.preventDefault(); frame.classList.remove('is-over'); use(event.dataTransfer.files[0]); },
  }, file, empty, canvas);

  async function use(chosen) {
    if (!chosen) return;
    problem.textContent = '';
    try { bitmap = await openPhoto(chosen); } catch (error) { problem.textContent = error.message; return; }
    Object.assign(crop, { zoom: 1, x: 0.5, y: 0.4 });
    zoom.value = '1';
    canvas.hidden = false; tools.hidden = false; guide.hidden = false; empty.hidden = true;
    paint();
  }
  function paint() {
    if (!bitmap) return;
    const box = cropBox(bitmap, crop);
    // Keep the centre where the picture really is, so dragging back responds at once.
    crop.x = (box.left + box.width / 2) / bitmap.width;
    crop.y = (box.top + box.height / 2) / bitmap.height;
    const pen = canvas.getContext('2d');
    pen.imageSmoothingQuality = 'high';
    pen.drawImage(bitmap, box.left, box.top, box.width, box.height, 0, 0, canvas.width, canvas.height);
  }
  function shift(dx, dy) {
    const box = cropBox(bitmap, crop);
    crop.x -= dx * box.width / bitmap.width;
    crop.y -= dy * box.height / bitmap.height;
    paint();
  }
  canvas.addEventListener('pointerdown', (event) => { canvas.setPointerCapture(event.pointerId); });
  canvas.addEventListener('pointermove', (event) => {
    if (!canvas.hasPointerCapture(event.pointerId)) return;
    shift(event.movementX / canvas.clientWidth, event.movementY / canvas.clientHeight);
  });
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    crop.zoom = Math.min(3, Math.max(1, crop.zoom * (event.deltaY < 0 ? 1.06 : 0.94)));
    zoom.value = String(crop.zoom);
    paint();
  }, { passive: false });
  canvas.addEventListener('keydown', (event) => {
    const move = { ArrowLeft: [0.03, 0], ArrowRight: [-0.03, 0], ArrowUp: [0, 0.03], ArrowDown: [0, -0.03] }[event.key];
    if (move) { event.preventDefault(); shift(...move); }
  });

  const create = h('button', { class: 'solid' }, 'Create board');
  app.className = 'setup';
  app.replaceChildren(
    h('header', { class: 'bar' }, logo(), h('button', { class: 'plain to-saved', onclick: () => openSaved(session.token, keeps) }, 'Saved posters')),
    h('div', { class: 'columns' },
      h('form', {
        noValidate: true,
        async onsubmit(event) {
          event.preventDefault();
          problem.textContent = '';
          if (!name.value.trim()) { problem.textContent = "Enter the person's name."; name.focus(); return; }
          if (!headline.value.trim()) { problem.textContent = 'Enter a headline.'; headline.focus(); return; }
          if (!bitmap) { problem.textContent = 'Add a photo first.'; return; }
          create.disabled = true;
          create.textContent = 'Creating';
          try {
            const upload = await fetch('/board/photo', { method: 'POST', body: await exportCrop(bitmap, crop), headers: { authorization: `Bearer ${session.token}` } });
            const { photoKey, error } = await upload.json();
            if (!upload.ok) throw new Error(error);
            const reply = await ask('host:create', { name: name.value, headline: headline.value, photoKey });
            if (!reply.ok) throw new Error(reply.error);
            await showBoard(reply.state);
          } catch (error) {
            problem.textContent = error instanceof TypeError ? 'The photo could not be sent. Check your connection and try again.' : error.message;
            create.disabled = false;
            create.textContent = 'Create board';
          }
        },
      }, h('h1', {}, 'Who is it for?'),
      h('label', { htmlFor: 'name' }, 'Name'), name, h('label', { htmlFor: 'headline' }, 'Headline'), headline, problem, create,
      openBoards.length > 0 && h('section', { class: 'open-boards' }, h('h2', {}, 'Open boards'), openBoards.map((b) =>
        h('button', { type: 'button', class: 'open-board', onclick: () => enterBoard(b.code) }, h('strong', {}, b.name), h('span', {}, `${b.headline}. ${plural(b.messageCount, 'message')}.`))))),
      h('div', { class: 'photo-side' }, frame, tools, guide)));
}

// ---- The board -----------------------------------------------------------------------------------

const count = h('p', { class: 'count', role: 'status' });
const lock = h('button', { class: 'plain', onclick: async () => { const reply = await ask('host:lock', { code: board.code, locked: !board.locked }); if (!reply.ok) notice(reply.error); } });
const saved = h('button', { class: 'plain', onclick: () => openSaved(session.token, keeps) }, 'Saved posters');
const generate = h('button', { class: 'solid', onclick: () => showPoster() }, 'Generate poster');
const end = h('button', {
  class: 'plain',
  onclick: async () => {
    if (!(await confirmBox(`End this board? The photo and every message will be deleted. ${keeps ? 'Posters you have generated stay under Saved posters.' : 'Download the poster first if you want to keep them.'}`, 'End board'))) return;
    const reply = await ask('host:end', { code: board.code });
    if (!reply.ok) notice(reply.error);
  },
}, 'End board');

function paintBar() {
  count.textContent = board.messages.length ? plural(board.messages.length, 'message') : 'Waiting for the first message';
  lock.textContent = board.locked ? 'Reopen board' : 'Close to new messages';
  generate.disabled = board.messages.length === 0;
}

async function enterBoard(code) {
  const reply = await ask('host:open', { code });
  if (reply.ok) { if (wall) { board = reply.state; paintBar(); wall.update(board); } else await showBoard(reply.state); return; }
  if (reply.offline) return; // The next reconnect tries again.
  leaveBoard();
  openBoards = openBoards.filter((b) => b.code !== code);
  showSetup();
  notice(reply.error);
}

async function showBoard(state) {
  view = 'board';
  board = state;
  remember({ code: state.code });
  const joinUrl = `${location.origin}/board?code=${state.code}`;
  const [{ image: qr }, picture] = await Promise.all([ask('host:qr', { url: joinUrl }), loadPicture(state.photoUrl)]);
  colours = accentFrom(picture);
  useColours(colours);
  app.className = 'board';
  app.replaceChildren(h('header', { class: 'bar' }, logo(), count, h('div', { class: 'actions' }, saved, end, lock, generate)));
  paintBar();
  setTimeout(prepare, 1500); // Loads the cut-out tool in the background, ready for the poster.
  wall?.close();
  wall = openWall({
    root: app, state: board, joinUrl, qr,
    onRemove: async (id) => { const reply = await ask('host:remove', { code: board.code, id }); if (!reply.ok) notice(reply.error); },
  });
}

function leaveBoard() {
  document.querySelectorAll('dialog').forEach((box) => box.close());
  openBoards = openBoards.filter((b) => b.code !== session.code);
  wall?.close();
  wall = null;
  board = null;
  remember({ code: null });
}

// Keeps free hosting awake while a board waits for messages.
setInterval(() => { if (board) fetch('/healthz').catch(() => {}); }, 5 * 60 * 1000);

// ---- The poster -------------------------------------------------------------------------------------

let keeping = Promise.resolve(); // Posters are saved one at a time.
let unsaved = 0;
addEventListener('beforeunload', (event) => { if (unsaved) event.preventDefault(); });

let cutFor = null; // { photoUrl, person } so the same photo is only cut out once

async function showPoster() {
  const { name, headline, messages, photoUrl } = board; // A snapshot: later messages go in the next poster.
  const id = posterId(board);
  const status = h('p', { class: 'count', role: 'status' }, 'Cutting out the photo');
  const kept = h('p', { class: 'kept', role: 'status' });
  const place = h('div', { class: 'easel' });
  const save = h('a', { class: 'solid is-waiting', role: 'button', 'aria-disabled': 'true' }, 'Preparing');
  const swatches = h('fieldset', { class: 'swatches', hidden: true }, h('legend', {}, 'Colour'), PALETTES.map((palette, i) => h('label', { style: { '--swatch': palette.wall }, title: palette.name },
    h('input', { type: 'radio', name: 'palette', value: String(i), 'aria-label': palette.name, onchange: () => paint(i) }))));
  let url = null;
  let open = true;
  let turn = 0;
  const box = h('dialog', { class: 'keepsake' },
    h('header', { class: 'bar' }, h('button', { class: 'plain', onclick: () => box.close() }, 'Back to the board'), h('div', { class: 'said' }, status, kept), h('div', { class: 'actions' }, swatches, save)), place);
  box.addEventListener('close', () => { open = false; box.remove(); if (url) { const old = url; setTimeout(() => URL.revokeObjectURL(old), 60_000); } });
  document.body.append(box);
  box.showModal();

  let person;
  let poster;
  let framed = false;
  try {
    const photo = await loadPicture(photoUrl);
    if (cutFor?.photoUrl !== photoUrl) {
      try { cutFor = { photoUrl, person: await cutOut(photo) }; } catch (error) { console.warn(error.message); cutFor = { photoUrl, person: null }; }
    }
    framed = !cutFor.person;
    person = framed ? photo : cutFor.person.canvas;
    status.textContent = 'Arranging the messages';
    const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    await loadFonts(name, headline, date, ...messages.flatMap((m) => [m.text, m.author]));
    poster = composePoster({ name, headline, date, messages, measure: textMeasure(), person: framed ? null : { aspect: person.width / person.height, ...cutFor.person } });
    window.lastPoster = { poster, messages, framed }; // Lets the automated check confirm that nothing is missing.
  } catch (error) { failed(error); return; }
  const first = framed ? 0 : matchPalette(person);
  swatches.hidden = false;
  swatches.querySelectorAll('input')[first].checked = true;
  await paint(first);

  /** Draws the poster in one colour, shows it, then makes the PDF. A newer choice replaces an older one. */
  async function paint(index) {
    const mine = ++turn;
    const palette = PALETTES[index];
    save.classList.add('is-waiting');
    save.setAttribute('aria-disabled', 'true');
    save.removeAttribute('href');
    save.textContent = 'Preparing';
    kept.replaceChildren();
    try {
      const dotsPerMm = Math.min(7, innerHeight * 0.86 / PAGE.height * (devicePixelRatio || 1) * 1.25);
      const sheet = drawScene({ person, poster, palette, dotsPerMm });
      await drawWords(sheet, poster, { palette, dotsPerMm, over: true });
      if (!open || mine !== turn) return;
      sheet.className = 'sheet';
      sheet.setAttribute('role', 'img');
      sheet.setAttribute('aria-label', `${palette.name} poster for ${name} with ${plural(messages.length, 'message')}`);
      place.replaceChildren(sheet);
      const file = await makePdf({ poster, person, palette, title: `${name}. ${headline}`, onProgress: (step) => { if (mine === turn) status.textContent = step; } });
      if (!open || mine !== turn) return;
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(file);
      Object.assign(save, { href: url, download: fileName({ name, headline }), textContent: 'Download PDF' });
      save.classList.remove('is-waiting');
      save.removeAttribute('aria-disabled');
      status.textContent = framed ? 'No person could be cut out of this photo, so it is shown as a print.'
        : poster.size < 9 ? `${plural(messages.length, 'message')} on one page. The writing is small, so print it at A2 or larger.`
          : `${plural(messages.length, 'message')} on one A3 page. It also prints well at A4 and A2.`;
      keep(file, sheet, mine);
    } catch (error) { if (mine === turn) failed(error); }
  }
  /** Saves the poster for the host. This carries on after going back to the board. */
  function keep(file, sheet, mine) {
    if (!keeps) { kept.textContent = 'Not saved online, so download it before you end the board.'; return; }
    kept.textContent = 'Saving';
    unsaved += 1;
    keeping = keeping.then(async () => {
      if (open && mine !== turn) return; // Another colour was picked, and that one is saved instead.
      try {
        await keepPoster(session.token, { id, name, headline, messages: messages.length, file, sheet });
        if (mine === turn) kept.textContent = 'Saved. Download it now, or any time from Saved posters.';
      } catch (error) {
        if (mine === turn) kept.replaceChildren(h('span', {}, `Not saved. ${error.message}`), ' ', h('button', { class: 'link', onclick: () => keep(file, sheet, mine) }, 'Try again'));
        if (!open) notice(`The poster for ${name} was not saved. ${error.message}`);
      }
    }).finally(() => { unsaved -= 1; });
  }
  function failed(error) {
    console.error(error);
    status.textContent = 'The poster could not be made. Go back and try again.';
    save.textContent = 'Not available';
  }
}
