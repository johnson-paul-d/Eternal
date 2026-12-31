// The host's page: sign in, set up a vote, and open it on the big screen.
import { stage as studio } from '/js/stage3d.js';
import { applyTheme, confirmBox, h, logo, markSlot, notice, plural, storage } from '/js/ui.js';
import { connectToVote, spaced } from './common.js';
import { openScreen } from './screen.js';

const SESSION = 'vote.host'; // { token, code }
const DRAFT = 'vote.draft'; // what was typed into the set-up
const BACKUP = 'vote.backup'; // { code, sealed }: only the server can open it
const page = document.documentElement;
const app = document.getElementById('app');
const { socket, ask } = connectToVote();

let session = storage.get(SESSION) ?? {};
let openVotes = [];
let screen = null; // the big screen, while a vote is on it
let view = null; // 'login', 'setup' or 'screen'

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
  openVotes = reply.votes;
  if (session.code) await enter(session.code);
  else if (view !== 'setup') showSetup();
});
socket.on('state', (state) => { if (state.code === session.code) screen?.update(state); });
socket.on('backup', (backup) => { if (!session.code || backup.code === session.code) storage.set(BACKUP, backup); });
socket.on('ended', ({ code }) => {
  openVotes = openVotes.filter((vote) => vote.code !== code);
  if (code !== session.code) return;
  closeScreen();
  remember({ code: null });
  storage.remove(BACKUP);
  showSetup();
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
      openVotes = reply.votes;
      if (session.code) await enter(session.code);
      else showSetup();
    },
  }, h('label', { htmlFor: 'password' }, 'Host password'), password, problem, button)), slot);
  studio.mood('show', slot);
  password.focus();
}

// ---- Set up --------------------------------------------------------------------------------------

const lines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean);
const STEPS = { lobby: 'Waiting to start', voted: 'All votes are in', star: 'Showing the winners', starPodium: 'Finished' };
const where = ({ phase, number, count }) => STEPS[phase] ?? `${phase === 'voting' ? 'Voting on question' : 'Showing the winner of question'} ${number} of ${count}`;

function showSetup() {
  view = 'setup';
  page.classList.add('is-admin');
  applyTheme(page, { preset: 'porcelain' });
  studio.mood('off');
  const draft = { title: '', names: '', questions: '', ...storage.get(DRAFT) };
  const box = (id, placeholder) => h('textarea', { id, rows: 14, spellcheck: id === 'questions', placeholder, value: draft[id], oninput: keep });
  const title = h('input', { id: 'title', autocomplete: 'off', placeholder: 'Eternal Awards', value: draft.title, oninput: keep });
  const names = box('names', 'Asha Raman\nBala Krishnan\nChitra Iyer');
  const questions = box('questions', 'Who always brings the best snacks?\nWho would survive longest on a desert island?');
  const [nameCount, questionCount] = [h('span', { class: 'amount' }), h('span', { class: 'amount' })];
  const problem = h('p', { class: 'problem', role: 'alert' });
  const button = h('button', { class: 'button' }, 'Create vote');

  function keep() {
    storage.set(DRAFT, { title: title.value, names: names.value, questions: questions.value });
    const people = lines(names.value);
    nameCount.textContent = plural(people.length, 'name');
    questionCount.textContent = plural(lines(questions.value).length, 'question');
    const keys = people.map((name) => name.toLowerCase());
    const twice = people.find((_, i) => keys.indexOf(keys[i]) !== i);
    problem.textContent = twice ? `"${twice}" is in the list twice. Delete one, or add an initial if they are two people.` : '';
  }

  app.className = 'vote-setup';
  app.replaceChildren(
    h('header', {}, logo(), h('h1', {}, 'New vote'), h('p', {}, 'Everyone picks one colleague for each question. You reveal the winners at the end.')),
    openVotes.length > 0 && h('ul', { class: 'game-list', 'aria-label': 'Open votes' }, openVotes.map((vote) => h('li', {},
      h('strong', { class: 'game-code' }, spaced(vote.code)),
      h('div', { class: 'grow' }, h('h2', {}, vote.title), h('p', {}, `${where(vote)}, ${plural(vote.phones, 'phone')}`)),
      h('button', {
        class: 'button quiet',
        onclick: async () => {
          if (!(await confirmBox(`End "${vote.title}" for everyone? All its votes are deleted.`, 'End vote'))) return;
          await ask('host:end', { code: vote.code });
          openVotes = openVotes.filter(({ code }) => code !== vote.code);
          showSetup();
        },
      }, 'End'),
      h('button', { class: 'button', onclick: () => enter(vote.code) }, 'Open big screen')))) || '',
    h('form', {
      noValidate: true,
      async onsubmit(event) {
        event.preventDefault();
        button.disabled = true;
        const reply = await ask('host:create', { title: title.value, names: lines(names.value), questions: lines(questions.value) });
        button.disabled = false;
        if (!reply.ok) { problem.textContent = reply.error; return; }
        remember({ code: reply.state.code });
        showScreen(reply.state);
      },
    },
    h('div', { class: 'field' }, h('label', { htmlFor: 'title' }, 'Title'), title),
    h('div', { class: 'field' }, h('label', { htmlFor: 'names' }, 'Names, one per line'), nameCount, names),
    h('div', { class: 'field' }, h('label', { htmlFor: 'questions' }, 'Questions, one per line'), questionCount, questions),
    h('footer', {}, h('p', { class: 'page-note' }, 'What you type stays in this browser.'), problem, button)));
  keep();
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
    showSetup();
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
