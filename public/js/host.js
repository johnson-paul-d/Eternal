import { openEditor } from './editor.js';
import { openLiveGame } from './live.js';
import { checkQuiz } from './quiz-format.js';
import { addQuiz, deleteQuiz, exportText, importText, listQuizzes } from './quizzes.js';
import { download } from './results.js';
import { stage } from './stage3d.js';
import { confirmBox, connectToServer, h, logo, markSlot, notice, plural, storage } from './ui.js';

const SESSION = 'quiz.host';
const app = document.getElementById('app');
const { socket, ask } = connectToServer();

let session = storage.get(SESSION) ?? {}; // { token, code }
let live = null; // the open game, if any
let openGames = [];
let view = null; // 'login', 'home' or 'editor'

function remember(changes) {
  session = { ...session, ...changes };
  storage.set(SESSION, session);
}

socket.on('connect', async () => {
  if (!session.token) { showLogin(); return; }
  const reply = await ask('host:resume', { token: session.token });
  if (reply.offline) { socket.disconnect().connect(); return; }
  if (!reply.ok) {
    live?.close();
    remember({ token: null, code: null });
    showLogin();
    return;
  }
  openGames = reply.games;
  if (session.code) await enterGame(session.code);
  else if (view !== 'editor') showHome();
});
socket.on('state', (state) => { if (live && state.code === session.code) live.update(state); });
socket.on('ended', () => live?.close());

// ---- Sign in -------------------------------------------------------------------------------------

function showLogin() {
  view = 'login';
  const password = h('input', { id: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const problem = h('p', { class: 'problem', role: 'alert' });
  const button = h('button', { class: 'button' }, 'Sign in');
  app.className = 'login';
  const slot = markSlot();
  stage.mood('show', slot);
  app.replaceChildren(h('div', { class: 'panel glass' }, logo(), h('h1', {}, 'Host a quiz'), h('form', {
    async onsubmit(event) {
      event.preventDefault();
      button.disabled = true;
      const reply = await ask('host:login', { password: password.value });
      button.disabled = false;
      if (!reply.ok) { problem.textContent = reply.error; password.select(); return; }
      remember({ token: reply.token });
      openGames = reply.games;
      showHome();
    },
  }, h('label', { htmlFor: 'password' }, 'Host password'), password, problem, button)), slot);
  password.focus();
}

// ---- Quiz list -----------------------------------------------------------------------------------

function showHome() {
  view = 'home';
  const file = h('input', {
    type: 'file', accept: '.json,application/json', hidden: true,
    async onchange() {
      try {
        const added = importText(await file.files[0].text());
        showHome();
        notice(`${plural(added.length, 'quiz').replace('quizs', 'quizzes')} imported`);
      } catch (error) { notice(error.message); }
      file.value = '';
    },
  });
  const quizzes = listQuizzes();
  stage.mood('calm');
  app.className = 'desk';
  app.replaceChildren(
    h('div', { class: 'desk-head glass' }, logo(), h('div', { class: 'grow' }),
      h('button', { class: 'button quiet', onclick: () => file.click() }, 'Import'),
      quizzes.length > 0 && h('button', { class: 'button quiet', onclick: () => exportFile(quizzes, 'all-quizzes') }, 'Export all'),
      h('button', { class: 'button', onclick: () => edit(addQuiz({ title: '', questions: [] }).id) }, 'New quiz'), file),
    ...(openGames.length ? [h('h1', {}, 'Games in progress'), h('ul', { class: 'quiz-list' }, openGames.map((game) =>
      h('li', {}, h('div', { class: 'grow' }, h('h2', {}, game.title), h('p', {}, `Code ${game.code}, ${plural(game.playerCount, 'player')}`)),
        h('button', { class: 'button', onclick: () => enterGame(game.code) }, 'Return to game'))))] : []),
    h('h1', {}, 'Your quizzes'),
    quizzes.length
      ? h('ul', { class: 'quiz-list' }, quizzes.map(quizRow))
      : h('p', {}, 'You have no quizzes yet. Choose New quiz to write one, or Import to bring in a file.'),
    h('p', { class: 'desk-note' }, 'Quizzes are saved in this browser only. Use Export to keep a copy or move them to another computer.'));
}

function quizRow(quiz) {
  const { errors } = checkQuiz(quiz);
  const start = h('button', {
    class: 'button', disabled: errors.length > 0,
    async onclick() {
      start.disabled = true;
      const reply = await ask('host:create', { quiz: checkQuiz(quiz).quiz });
      start.disabled = false;
      if (!reply.ok) { notice(reply.error); return; }
      playGame(reply.state);
    },
  }, 'Create game');
  return h('li', {},
    h('div', { class: 'grow' }, h('h2', {}, quiz.title || 'Untitled quiz'),
      h('p', { class: errors.length ? 'hint' : '' }, errors.length ? `Not ready. ${errors[0]}` : plural(quiz.questions.length, 'question'))),
    h('button', { class: 'tool', onclick: () => edit(quiz.id) }, 'Edit'),
    h('button', { class: 'tool', onclick: () => exportFile([quiz], quiz.title) }, 'Export'),
    h('button', {
      class: 'tool',
      onclick: async () => { if (await confirmBox(`Delete "${quiz.title || 'Untitled quiz'}"? This cannot be undone.`, 'Delete')) { deleteQuiz(quiz.id); showHome(); } },
    }, 'Delete'),
    start);
}

function exportFile(quizzes, name) {
  const safe = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'quiz';
  download(`${safe}.json`, exportText(quizzes), 'application/json');
}

function edit(quizId) {
  view = 'editor';
  openEditor({ root: app, quizId, onDone: showHome });
  window.scrollTo(0, 0);
}

// ---- Live game -----------------------------------------------------------------------------------

async function enterGame(code) {
  const reply = await ask('host:open', { code });
  if (reply.ok) { playGame(reply.state); return; }
  if (reply.offline) return; // The next reconnect tries again.
  live?.close();
  remember({ code: null });
  openGames = openGames.filter((game) => game.code !== code);
  showHome();
  notice(reply.error);
}

function playGame(state) {
  view = null;
  remember({ code: state.code });
  live ??= openLiveGame({
    root: app,
    ask,
    quizzes: () => listQuizzes().filter((quiz) => checkQuiz(quiz).errors.length === 0),
    onLeave() {
      live = null;
      openGames = openGames.filter((game) => game.code !== session.code);
      remember({ code: null });
      if (session.token) showHome();
    },
  });
  live.update(state);
}
