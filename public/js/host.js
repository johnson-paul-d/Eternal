// The admin area: sign in, the quiz list, the builder, and the way into a live game.
import { openBuilder } from './builder.js';
import { fileDrop } from './drag.js';
import { openLiveGame } from './live.js';
import { openOnline } from './online.js';
import { checkQuiz, isInfoSlide } from './quiz-format.js';
import { addQuiz, copyQuiz, deleteQuiz, exportText, importText, listQuizzes, loadQuizzes } from './quizzes.js';
import { download } from './results.js';
import { sendQuiz } from './send-quiz.js';
import { openSharePanel } from './share.js';
import { stage } from './stage3d.js';
import { thumbnail } from './thumbnail.js';
import { applyTheme, confirmBox, connectToServer, glyph, h, logo, markSlot, notice, number, plural, storage } from './ui.js';

const SESSION = 'quiz.host';
const page = document.documentElement;
const app = document.getElementById('app');
const { socket, ask } = connectToServer();

let session = storage.get(SESSION) ?? {}; // { token, code }
let live = null; // the game on the big screen, if any
let share = null; // the open code panel, if any
let builder = null;
let openGames = [];
let view = null; // 'login', 'quizzes', 'games' or 'builder'
const ready = loadQuizzes();
const online = openOnline({
  ask,
  onList() { if (view === 'quizzes') refreshQuizzes(); },
  onStatus() { builder?.paintStatus(); if (view === 'quizzes') paintSaving(); },
  onQuiz(quiz, what, count) {
    if (what === 'lost') notice(`${plural(count, 'photo')} in "${quiz.title || 'Untitled quiz'}" could not be found any more. Please add ${count === 1 ? 'it' : 'them'} again.`);
    if (builder?.quiz !== quiz) return;
    if (what === 'gone') { builder.close(); builder = null; showAdmin(); notice('This quiz was deleted on another computer.'); return; }
    builder.showOutside();
    if (what !== 'lost') notice(what === 'changed' ? 'This quiz was changed on another computer. You see the newest version.' : 'This quiz was changed on another computer at the same time. Both versions are kept. This one is yours.');
  },
});
/** Gets the quizzes saved online, without keeping anyone waiting for long. */
const catchUp = () => Promise.race([online.sync(), new Promise((resolve) => setTimeout(resolve, 5000))]);

function remember(changes) {
  session = { ...session, ...changes };
  storage.set(SESSION, session);
}

socket.on('connect', async () => {
  await ready;
  if (!session.token) { showLogin(); return; }
  const reply = await ask('host:resume', { token: session.token });
  if (reply.offline) { socket.disconnect().connect(); return; }
  if (!reply.ok) { signOut(); return; }
  openGames = reply.games;
  const caughtUp = catchUp();
  if (session.code) await enterGame(session.code);
  else if (view !== 'builder') { if (!view) await caughtUp; showAdmin(view === 'games' ? 'games' : 'quizzes'); }
  if (share) await ask('host:open', { code: share.code }); // Carry on receiving player counts.
});
socket.on('state', (state) => {
  const listed = openGames.find((game) => game.code === state.code);
  if (listed) Object.assign(listed, { playerCount: state.players.length, phase: state.phase });
  share?.update(state);
  if (live && state.code === session.code) live.update(state);
});
socket.on('library', online.heard);
socket.on('ended', ({ code } = {}) => { if (code === session.code) live?.close(); });

// Free hosting sleeps when nobody visits, which would lose open games. This keeps it awake while any are open.
setInterval(() => { if (live || openGames.length) fetch('/healthz').catch(() => {}); }, 5 * 60 * 1000);

async function refreshGames() {
  const reply = await ask('host:resume', { token: session.token });
  if (reply.ok) openGames = reply.games;
}

// ---- Sign in -------------------------------------------------------------------------------------

function signOut() {
  live?.close();
  builder?.close();
  builder = null;
  remember({ token: null, code: null });
  showLogin();
}

function showLogin() {
  view = 'login';
  page.classList.remove('is-admin');
  applyTheme(page, null);
  const password = h('input', { id: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const problem = h('p', { class: 'problem', role: 'alert' });
  const button = h('button', { class: 'button' }, 'Sign in');
  app.className = 'login';
  const slot = markSlot();
  stage.mood('show', slot);
  app.replaceChildren(h('div', { class: 'login-panel' }, logo(), h('h1', {}, 'Quiz admin'), h('form', {
    async onsubmit(event) {
      event.preventDefault();
      button.disabled = true;
      const reply = await ask('host:login', { password: password.value });
      button.disabled = false;
      if (!reply.ok) { problem.textContent = reply.error; password.select(); return; }
      remember({ token: reply.token });
      openGames = reply.games;
      button.disabled = true;
      button.textContent = 'Getting your quizzes';
      await catchUp();
      showAdmin();
    },
  }, h('label', { htmlFor: 'password' }, 'Host password'), password, problem, button)), slot);
  password.focus();
}

// ---- Admin pages ---------------------------------------------------------------------------------

function enterAdmin(name) {
  view = name;
  page.classList.add('is-admin');
  applyTheme(page, { preset: 'porcelain' });
  stage.mood('off');
}

function showAdmin(name = 'quizzes') {
  enterAdmin(name);
  const link = (id, icon, label, count) => h('button', { 'aria-current': id === name ? 'page' : null, onclick: async () => { if (id === 'games') await refreshGames(); showAdmin(id); } },
    glyph(icon), label, count > 0 && h('span', { class: 'count' }, String(count)));
  app.className = 'admin';
  app.replaceChildren(
    h('nav', { class: 'admin-nav', 'aria-label': 'Admin' }, logo(),
      link('quizzes', 'grid', 'Quizzes'), link('games', 'live', 'Live games', openGames.length),
      h('button', { class: 'sign-out', onclick: async ({ currentTarget }) => { currentTarget.disabled = true; await online.leave(); signOut(); } }, glyph('exit'), 'Sign out')),
    name === 'games' ? gamesPage() : quizzesPage());
}

function quizzesPage() {
  const quizzes = listQuizzes();
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: () => { if (file.files[0]) importFile(file.files[0]); file.value = ''; } });
  const main = h('main', { class: 'admin-main' },
    h('header', { class: 'page-head' }, h('h1', {}, 'Quizzes'),
      h('button', { class: 'button quiet', onclick: () => file.click() }, 'Import'),
      quizzes.length > 1 && h('button', { class: 'button quiet', onclick: () => exportFile(quizzes, 'all-quizzes') }, 'Export all'),
      h('button', { class: 'button', onclick: () => edit(addQuiz({ title: '', questions: [] }).id) }, glyph('plus'), 'New quiz'), file),
    quizzes.length
      ? h('ul', { class: 'quiz-grid' }, quizzes.map(quizCard))
      : h('div', { class: 'empty' }, h('h2', {}, 'No quizzes yet'), h('p', {}, 'Choose New quiz to build one, or drop an exported quiz file here.')),
    h('p', { class: 'page-note', role: 'status' }));
  fileDrop(main, importFile);
  main.querySelector('.page-head').after(h('div', { class: 'page-alert', role: 'alert', hidden: true },
    h('p', {}), h('button', { class: 'button quiet', onclick: () => online.sync() }, 'Try again')));
  paintSaving(main);
  return main;
}

/** Says where the quizzes are saved, and what is wrong if they are not online. */
function paintSaving(main = app.querySelector('.admin-main')) {
  const alert = main?.querySelector('.page-alert');
  if (!alert) return;
  const { problem, unsaved } = online;
  alert.hidden = !problem;
  alert.querySelector('p').textContent = problem && `Quizzes are saved in this browser only for now. ${problem}`;
  main.querySelector('.page-note').textContent = problem ? ''
    : online.isOff ? 'Quizzes are saved in this browser only. Export them to keep a copy or move them to another computer.'
      : online.isLooking ? 'Looking for your quizzes online.'
        : unsaved ? `Saving ${unsaved === 1 ? '1 quiz' : `${unsaved} quizzes`} online.`
          : 'Quizzes are saved online. They are here wherever you sign in.';
}

/** Shows the list again after it changed on another computer, without jumping to the top. */
function refreshQuizzes() {
  const { scrollTop } = document.scrollingElement;
  showAdmin();
  document.scrollingElement.scrollTop = scrollTop;
}

function quizCard(quiz) {
  const { errors } = checkQuiz(quiz);
  const name = quiz.title || 'Untitled quiz';
  const start = h('button', { class: 'button', disabled: errors.length > 0, onclick: () => generateCode(quiz, start) }, 'Generate code');
  const slides = quiz.questions.filter(isInfoSlide).length;
  const questions = quiz.questions.length - slides;
  const seconds = quiz.questions.reduce((sum, q) => sum + (isInfoSlide(q) ? 20 : quiz.settings.readingSeconds + q.timeLimit * 0.6 + 14), 45);
  return h('li', { class: 'quiz-card' },
    h('button', { class: 'quiz-cover', 'data-theme': quiz.theme.preset, 'aria-label': `Edit ${name}`, onclick: () => edit(quiz.id) }, thumbnail(quiz.questions[0])),
    h('div', { class: 'quiz-info' },
      h('h2', {}, name),
      errors.length ? h('p', { class: 'hint' }, `Not ready. ${errors[0]}`)
        : h('p', {}, `${plural(questions, 'question')}${slides ? ` and ${plural(slides, 'slide')}` : ''}, about ${plural(Math.max(1, Math.round(seconds / 60)), 'minute')}`)),
    h('div', { class: 'quiz-actions' }, start,
      h('button', { class: 'button quiet', onclick: () => edit(quiz.id) }, 'Edit'),
      h('span', { class: 'spacer' }),
      h('button', { class: 'icon-button', title: 'Duplicate', 'aria-label': `Duplicate ${name}`, onclick: () => { copyQuiz(quiz.id); showAdmin(); } }, glyph('copy')),
      h('button', { class: 'icon-button', title: 'Export', 'aria-label': `Export ${name}`, onclick: () => exportFile([quiz], name) }, glyph('save')),
      h('button', {
        class: 'icon-button', title: 'Delete', 'aria-label': `Delete ${name}`,
        onclick: async () => { if (await confirmBox(`Delete "${name}"? ${online.isOff ? 'This cannot be undone.' : 'It is deleted on every computer.'}`, 'Delete quiz')) { deleteQuiz(quiz.id); showAdmin(); } },
      }, glyph('trash'))));
}

const PHASES = { lobby: 'In the lobby', podium: 'Finished' };
function gamesPage() {
  return h('main', { class: 'admin-main' },
    h('header', { class: 'page-head' }, h('h1', {}, 'Live games')),
    openGames.length
      ? h('ul', { class: 'game-list' }, openGames.map((game) => h('li', {},
        h('strong', { class: 'game-code' }, `${game.code.slice(0, 3)} ${game.code.slice(3)}`),
        h('div', { class: 'grow' }, h('h2', {}, game.title), h('p', {}, `${PHASES[game.phase] ?? 'Playing now'}, ${plural(game.playerCount, 'player')}`)),
        h('button', {
          class: 'button quiet',
          onclick: async () => {
            if (!(await confirmBox(`End "${game.title}" for everyone?`, 'End game'))) return;
            await ask('host:end', { code: game.code });
            await refreshGames();
            showAdmin('games');
          },
        }, 'End'),
        h('button', { class: 'button', onclick: () => enterGame(game.code) }, 'Open big screen'))))
      : h('div', { class: 'empty' }, h('h2', {}, 'No games are open'), h('p', {}, 'Generate a code for one of your quizzes to open a game.')));
}

async function importFile(file) {
  try {
    const added = importText(await file.text());
    showAdmin();
    notice(added.length === 1 ? '1 quiz imported.' : `${number(added.length)} quizzes imported.`);
  } catch (error) { notice(error.message); }
}

async function exportFile(quizzes, name) {
  const safe = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'quiz';
  try { download(`${safe}.json`, await exportText(quizzes), 'application/json'); } catch (error) { notice(error.message); }
}

function edit(quizId) {
  enterAdmin('builder');
  builder = openBuilder({ root: app, quizId, online, onExit: () => { builder = null; showAdmin(); }, onGenerate: generateCode });
}

// ---- Generating a code ---------------------------------------------------------------------------

async function generateCode(quiz, button) {
  const words = button.textContent;
  button.disabled = true;
  const reply = await sendQuiz(ask, 'host:create', quiz, { onProgress(done, total) { button.textContent = `Sending photo ${Math.min(done + 1, total)} of ${total}`; } });
  button.disabled = false;
  button.textContent = words;
  if (!reply.ok) { notice(reply.error); return; }
  openGames.push({ code: reply.state.code, title: reply.state.title, playerCount: 0, phase: 'lobby' });
  share = openSharePanel({
    ask,
    state: reply.state,
    quizId: quiz.id,
    async onOpenLobby(code) {
      share = null;
      builder?.close();
      builder = null;
      await enterGame(code);
    },
    async onClose() {
      share = null;
      await refreshGames();
      if (view === 'builder') builder?.refresh();
      else showAdmin();
      notice('The game stays open. Find it under Live games.');
    },
  });
}

// ---- Live game -----------------------------------------------------------------------------------

async function enterGame(code) {
  const reply = await ask('host:open', { code });
  if (reply.ok) { playGame(reply.state); return; }
  if (reply.offline) return; // The next reconnect tries again.
  live?.close();
  remember({ code: null });
  await refreshGames();
  showAdmin();
  notice(reply.error);
}

function playGame(state) {
  view = null;
  page.classList.remove('is-admin');
  remember({ code: state.code });
  const leave = async () => {
    live = null;
    remember({ code: null });
    if (!session.token) return;
    await refreshGames();
    showAdmin();
  };
  live ??= openLiveGame({
    root: app,
    ask,
    quizzes: () => listQuizzes().filter((quiz) => checkQuiz(quiz).errors.length === 0),
    onLeave: leave,
  });
  live.update(state);
}
