// The host's page: sign in, prepare votes, and open one on the big screen.
import { stage as studio } from '/js/stage3d.js';
import { applyTheme, confirmBox, glyph, h, logo, markSlot, notice, plural, storage } from '/js/ui.js';
import { connectToVote, spaced } from './common.js';
import { openScreen } from './screen.js';

const SESSION = 'vote.host'; // { token, code }
const DRAFT = 'vote.draft'; // what was typed into the form, but not saved yet
const BACKUP = 'vote.backup'; // { code, sealed }: only the server can open it
const page = document.documentElement;
const app = document.getElementById('app');
const { socket, ask } = connectToVote();

let session = storage.get(SESSION) ?? {};
let openVotes = [];
let saved = null; // the votes saved online, once they are here
let isOnline = true;
let trouble = ''; // why the saved votes cannot be shown
let screen = null; // the big screen, while a vote is on it
let view = null; // 'login', 'votes', 'form' or 'screen'

function remember(changes) {
  session = { ...session, ...changes };
  storage.set(SESSION, session);
}
function closeScreen() {
  screen?.close();
  screen = null;
}

socket.on('connect', async () => {
  if (!session.token) { if (view !== 'login') showLogin(); return; }
  const reply = await ask('host:resume', { token: session.token });
  if (reply.offline) { socket.disconnect().connect(); return; }
  if (!reply.ok) {
    closeScreen();
    remember({ token: null });
    showLogin(session.code && storage.get(BACKUP)?.code === session.code ? 'The app restarted. Sign in again, and the vote carries on where it was.' : '');
    return;
  }
  openVotes = reply.open;
  if (session.code) await enter(session.code);
  else if (view !== 'form') showVotes(); // Whatever is being typed stays.
});
socket.on('state', (state) => { if (state.code === session.code) screen?.update(state); });
socket.on('backup', (backup) => { if (!session.code || backup.code === session.code) storage.set(BACKUP, backup); });
socket.on('votes', () => { if (view === 'votes') showVotes(); }); // Changed on another computer.
socket.on('ended', ({ code }) => {
  openVotes = openVotes.filter((vote) => vote.code !== code);
  if (code !== session.code) return;
  closeScreen();
  remember({ code: null });
  storage.remove(BACKUP);
  showVotes();
});

// A free server goes to sleep when nobody visits, and a laptop does when nobody touches it. Neither
// should happen between the last vote and the first winner.
setInterval(() => { if (screen) fetch('/healthz').catch(() => {}); }, 5 * 60 * 1000);
async function stayAwake() {
  try { await navigator.wakeLock?.request('screen'); } catch { /* Not possible right now, for example on a low battery. */ }
}
document.addEventListener('visibilitychange', () => { if (screen && document.visibilityState === 'visible') stayAwake(); });

// ---- Sign in -------------------------------------------------------------------------------------

function showLogin(message = '') {
  view = 'login';
  page.classList.remove('is-admin');
  applyTheme(page, null);
  const password = h('input', { id: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const problem = h('p', { class: 'problem', role: 'alert' });
  const button = h('button', { class: 'button' }, 'Sign in');
  const slot = markSlot();
  app.className = 'login';
  app.replaceChildren(h('div', { class: 'login-panel' }, logo(), h('h1', {}, 'Voting'), message && h('p', { role: 'status' }, message), h('form', {
    async onsubmit(event) {
      event.preventDefault();
      button.disabled = true;
      const reply = await ask('host:login', { password: password.value });
      button.disabled = false;
      if (!reply.ok) { problem.textContent = reply.error; password.select(); return; }
      remember({ token: reply.token });
      openVotes = reply.open;
      if (session.code) await enter(session.code);
      else showVotes();
    },
  }, h('label', { htmlFor: 'password' }, 'Host password'), password, problem, button)), slot);
  studio.mood('show', slot);
  password.focus();
}

// ---- Your votes ----------------------------------------------------------------------------------

const lines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean);
const STEPS = { lobby: 'Waiting to start', voted: 'All votes are in', star: 'Showing the winners', starPodium: 'Finished' };
const where = ({ phase, number, count }) => STEPS[phase] ?? `${phase === 'voting' ? 'Voting on question' : 'Showing the winner of question'} ${number} of ${count}`;

function enterAdmin(name) {
  view = name;
  page.classList.add('is-admin');
  applyTheme(page, { preset: 'porcelain' });
  studio.mood('off');
  app.className = 'vote-setup';
}

/** The votes that are open now, and the ones saved online. They are the same wherever the host signs in. */
async function showVotes() {
  enterAdmin('votes');
  paintVotes();
  const reply = await ask('host:votes', {}, 45_000);
  if (reply.signedOut) { socket.disconnect().connect(); return; }
  trouble = reply.trouble ?? (reply.ok ? '' : reply.error);
  if (reply.ok) { openVotes = reply.open; saved = reply.saved ?? saved; isOnline = reply.isOnline; }
  if (view === 'votes') paintVotes();
}

function paintVotes() {
  const note = saved === null || trouble ? '' : isOnline ? 'Votes are saved online. They are here wherever you sign in.' : 'There is no online storage here, so votes last until the app restarts.';
  app.replaceChildren(
    h('header', {}, logo(), h('div', { class: 'page-head' }, h('h1', {}, 'Votes'), h('button', { class: 'button', onclick: () => showForm() }, glyph('plus'), 'New vote')),
      h('p', {}, 'Everyone picks one colleague for each question. You reveal the winners at the end.')),
    openVotes.length > 0 ? h('section', {}, h('h2', { class: 'heading' }, 'Open now'), h('ul', { class: 'game-list' }, openVotes.map((vote) => h('li', {},
      h('strong', { class: 'game-code' }, spaced(vote.code)),
      h('div', { class: 'grow' }, h('h2', {}, vote.title), h('p', {}, `${where(vote)}, ${plural(vote.phones, 'phone')}`)),
      h('button', { class: 'button quiet', onclick: () => endVote(vote) }, 'End'),
      h('button', { class: 'button', onclick: () => enter(vote.code) }, 'Open big screen'))))) : '',
    h('section', {}, h('h2', { class: 'heading' }, 'Saved'),
      trouble && h('p', { class: 'problem', role: 'alert' }, `Your saved votes cannot be shown right now. ${trouble} `, h('button', { class: 'link', onclick: showVotes }, 'Try again')),
      saved?.length ? h('ul', { class: 'game-list' }, saved.map(savedVote))
        : !trouble && (saved ? h('div', { class: 'empty' }, h('h2', {}, 'No votes yet'), h('p', {}, 'Choose New vote and paste your names and questions.')) : h('p', { class: 'page-note' }, 'Getting your votes.'))),
    h('p', { class: 'page-note', role: 'status' }, note));
}

function savedVote(vote) {
  const start = h('button', {
    class: 'button',
    onclick: async () => {
      start.disabled = true;
      const reply = await ask('host:create', vote);
      start.disabled = false;
      if (!reply.ok) { notice(reply.error); return; }
      remember({ code: reply.state.code });
      showScreen(reply.state);
    },
  }, 'Open the lobby');
  return h('li', {},
    h('div', { class: 'grow' }, h('h2', {}, vote.title), h('p', {}, `${plural(vote.questions.length, 'question')}, ${plural(vote.names.length, 'name')}`)),
    h('button', { class: 'icon-button', title: 'Delete', 'aria-label': `Delete ${vote.title}`, onclick: () => discard(vote) }, glyph('trash')),
    h('button', { class: 'button quiet', onclick: () => showForm(vote) }, 'Edit'), start);
}

async function endVote({ code, title }) {
  if (!(await confirmBox(`End "${title}" for everyone? All its votes are deleted.`, 'End vote'))) return;
  const reply = await ask('host:end', { code });
  if (!reply.ok) notice(reply.error);
  showVotes();
}
async function discard({ id, title }) {
  if (!(await confirmBox(`Delete "${title}"? It is deleted on every computer.`, 'Delete vote'))) return;
  const reply = await ask('host:discard', { id }, 45_000);
  if (!reply.ok) notice(reply.error);
  showVotes();
}

// ---- Preparing a vote ----------------------------------------------------------------------------

/** The form for a new vote, or for changing a saved one. What is typed survives a refresh until it is saved. */
function showForm(vote = null) {
  enterAdmin('form');
  const id = vote?.id;
  const kept = storage.get(DRAFT);
  const original = { title: vote?.title ?? '', names: vote?.names.join('\n') ?? '', questions: vote?.questions.join('\n') ?? '' };
  const draft = kept && kept.id === id ? { ...original, ...kept } : original;
  const box = (name, placeholder) => h('textarea', { id: name, spellcheck: name === 'questions', placeholder, value: draft[name], oninput: keep });
  const title = h('input', { id: 'title', autocomplete: 'off', placeholder: 'Eternal Awards', value: draft.title, oninput: keep });
  const names = box('names', 'Asha Raman\nBala Krishnan\nChitra Iyer');
  const questions = box('questions', 'Who always brings the best snacks?\nWho would survive longest on a desert island?');
  const [nameCount, questionCount] = [h('span', { class: 'amount' }), h('span', { class: 'amount' })];
  const problem = h('p', { class: 'problem', role: 'alert' });
  const note = h('p', { class: 'page-note' });
  const undo = h('button', { class: 'button quiet', type: 'button', onclick: () => { storage.remove(DRAFT); showForm(vote); } }, 'Undo changes');
  const button = h('button', { class: 'button' }, 'Save vote');

  function paint() {
    const people = lines(names.value);
    nameCount.textContent = plural(people.length, 'name');
    questionCount.textContent = plural(lines(questions.value).length, 'question');
    const keys = people.map((name) => name.toLowerCase());
    const twice = people.find((_, i) => keys.indexOf(keys[i]) !== i);
    problem.textContent = twice ? `"${twice}" is in the list twice. Delete one, or add an initial if they are two people.` : '';
    const isChanged = title.value !== original.title || names.value !== original.names || questions.value !== original.questions;
    note.textContent = isChanged ? 'Not saved yet.' : '';
    undo.hidden = !vote || !isChanged;
  }
  function keep() {
    storage.set(DRAFT, { id, title: title.value, names: names.value, questions: questions.value });
    paint();
  }

  app.replaceChildren(
    h('header', {}, logo(), h('button', { class: 'link back', onclick: showVotes }, glyph('back'), 'Your votes'), h('h1', {}, vote ? 'Edit vote' : 'New vote'),
      h('p', {}, 'Phones show the names in the order you type them here.')),
    h('form', {
      noValidate: true,
      async onsubmit(event) {
        event.preventDefault();
        button.disabled = true;
        button.textContent = 'Saving';
        const reply = await ask('host:save', { id, title: title.value, names: lines(names.value), questions: lines(questions.value) }, 60_000);
        button.disabled = false;
        button.textContent = 'Save vote';
        if (!reply.ok) { problem.textContent = reply.error; return; }
        storage.remove(DRAFT);
        await showVotes();
        notice(`"${reply.vote.title}" is saved.`);
      },
    },
    h('div', { class: 'field' }, h('label', { htmlFor: 'title' }, 'Title'), title),
    h('div', { class: 'field' }, h('label', { htmlFor: 'names' }, 'Names, one per line'), nameCount, names),
    h('div', { class: 'field' }, h('label', { htmlFor: 'questions' }, 'Questions, one per line'), questionCount, questions),
    h('footer', {}, note, problem, undo, button)));
  paint();
}

// ---- The big screen ------------------------------------------------------------------------------

/** Opens a vote that is running. If the server restarted since, the backup brings it back. */
async function enter(code) {
  let reply = await ask('host:open', { code });
  const backup = storage.get(BACKUP);
  if (!reply.ok && !reply.offline && backup?.code === code) reply = await ask('host:restore', { sealed: backup.sealed });
  if (reply.offline) { socket.disconnect().connect(); return; }
  if (!reply.ok) {
    closeScreen();
    remember({ code: null });
    showVotes();
    notice(reply.error);
    return;
  }
  remember({ code });
  showScreen(reply.state);
}

function showScreen(state) {
  if (!screen) {
    view = 'screen';
    page.classList.remove('is-admin');
    applyTheme(page, null);
    screen = openScreen({ root: app, ask });
    stayAwake();
  }
  screen.update(state);
}
