import { stage } from './stage3d.js';
import { answerFace, applyTheme, connectToServer, glyph, h, logo, markSlot, number, ordinal, sizeClass, storage, tileStyle } from './ui.js';

const SESSION = 'quiz.player';
const app = document.getElementById('app');
const { socket, ask } = connectToServer();

const codeInLink = (new URLSearchParams(location.search).get('code') ?? '').replace(/\D/g, '').slice(0, 6);
// One secret per page load: if a reply gets lost, pressing Join again returns the same seat.
const newSecret = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

let session = storage.get(SESSION); // { code, secret }
let state = null;
let tapped = null; // { questionId, choice }: a tap that the server may not have confirmed yet
let openElsewhere = false;
let timers = [];

if (session && codeInLink && session.code !== codeInLink) forget();

function forget() {
  session = null;
  state = null;
  storage.remove(SESSION);
}

function show(className, ...children) {
  const mood = { 'screen-lobby': 'show', 'screen-join': 'show', 'screen-slide': 'show', 'screen-message': 'show', 'screen-final': 'podium'  }[className.split(' ')[0]] ?? 'calm';
  timers.forEach(clearInterval);
  timers = [];
  app.className = className;
  app.replaceChildren(...children.filter(Boolean));
  stage.mood(mood, app.querySelector('.mark-slot'));
  window.scrollTo(0, 0);
}

// ---- Joining -------------------------------------------------------------------------------------

function showJoin(message = '') {
  const code = h('input', {
    id: 'code', inputMode: 'numeric', autocomplete: 'off', maxLength: 7, required: true, value: codeInLink, placeholder: '000000',
  });
  const name = h('input', { id: 'name', autocomplete: 'off', required: true, spellcheck: false, enterKeyHint: 'go' });
  const problem = h('p', { class: 'problem', role: 'alert' }, message);
  const button = h('button', { class: 'button big' }, 'Join game');
  const codeField = h('div', { hidden: Boolean(codeInLink) }, h('label', { htmlFor: 'code' }, 'Game code'), code);
  // Anyone who scanned the QR code already has the code, so only ask for a name.
  const known = !codeInLink ? null : h('p', { class: 'known-code' },
    h('span', {}, 'Game ', h('strong', {}, `${codeInLink.slice(0, 3)} ${codeInLink.slice(3)}`)),
    h('button', { type: 'button', onclick: () => showCodeField() }, 'Change'));
  function showCodeField() {
    known?.remove();
    codeField.hidden = false;
    code.focus();
  }
  const form = h('form', {
    class: 'join',
    noValidate: true,
    async onsubmit(event) {
      event.preventDefault();
      const wanted = code.value.replace(/\s/g, '');
      if (!/^\d{6}$/.test(wanted)) { problem.textContent = 'Enter the 6-digit code from the big screen.'; showCodeField(); return; }
      problem.textContent = '';
      button.disabled = true;
      const reply = await ask('player:join', { code: wanted, name: name.value, secret: newSecret });
      button.disabled = false;
      if (!reply.ok) {
        problem.textContent = reply.error;
        if (/code/.test(reply.error)) showCodeField();
        return;
      }
      session = { code: wanted, secret: newSecret };
      storage.set(SESSION, session);
      document.activeElement?.blur();
      setState(reply.state);
    },
  },
  h('h1', {}, 'Join the quiz'), known, codeField,
  h('label', { htmlFor: 'name' }, 'Nickname'), name,
  problem, button);
  show('screen-join', logo(), markSlot(), form);
  if (codeInLink) name.focus();
}

async function rejoin() {
  const reply = await ask('player:rejoin', session);
  if (reply.ok) { setState(reply.state); return; }
  if (reply.offline) { socket.disconnect().connect(); return; }
  forget();
  showJoin(reply.error);
}

socket.on('connect', () => {
  if (openElsewhere) return;
  if (session) rejoin();
  else if (!app.firstChild) showJoin();
});
socket.on('state', setState);
socket.on('removed', () => { forget(); showJoin('The host removed you from the game.'); });
socket.on('ended', () => {
  const finished = state?.phase === 'podium';
  forget();
  if (!finished) showJoin('The host ended the game.');
});
socket.on('replaced', () => {
  openElsewhere = true;
  show('screen-message',
    h('h1', {}, 'You opened this game in another tab'),
    h('button', { class: 'button big', onclick: () => { openElsewhere = false; rejoin(); } }, 'Play here instead'));
});

// ---- Playing -------------------------------------------------------------------------------------

function setState(next) {
  if (openElsewhere) return;
  state = next;
  applyTheme(document.documentElement, state.theme);
  if (state.phase === 'answering') resendTap();
  const screens = { lobby: showLobby, slide: showSlide, intro: showIntro, answering: showAnswers, reveal: showResult, leaderboard: showResult, podium: showFinal };
  screens[state.phase]();
}

const statusBar = () => h('header', { class: 'status' },
  h('span', { class: 'who' }, state.name),
  h('span', { class: 'points' }, `${number(state.score)} pts`));

const questionHead = () => h('div', { class: 'question-head' },
  h('span', {}, `Question ${state.questionNumber} of ${state.questionCount}`),
  state.question.double && h('span', { class: 'double' }, 'Double points'));

/** A bar that empties over the time left. The server decides when time is really up. */
function timeBar() {
  const total = state.remainingMs + state.elapsedMs;
  const fill = h('div', { class: 'fill' });
  fill.animate(
    [{ transform: `scaleX(${total ? state.remainingMs / total : 0})` }, { transform: 'scaleX(0)' }],
    { duration: state.remainingMs, fill: 'forwards' },
  );
  return h('div', { class: 'time-bar' }, fill);
}

function showLobby() {
  show('screen-lobby', markSlot(),
    h('h1', {}, "You're in"),
    h('p', { class: 'name-tag' }, state.name),
    h('p', {}, 'Look for your name on the big screen. The game starts soon.'));
}

const questionWords = () => state.question.text || 'Look at the big screen';

/** The big screen is showing a slide. There is nothing to answer yet. */
function showSlide() {
  show('screen-slide', statusBar(), h('div', { class: 'slide-body' }, markSlot(),
    h('h1', { class: sizeClass(questionWords(), 24, 60) }, questionWords()),
    h('p', {}, state.question.text ? 'Look at the big screen.' : 'The next question is coming up.')));
}

function showIntro() {
  // Answer pictures load while you read, so a slow connection does not cost you points.
  for (const src of state.question.preload ?? []) new Image().src = src;
  show('screen-intro', statusBar(), questionHead(),
    h('div', { class: 'question-card glass' }, h('h1', { class: `question ${sizeClass(questionWords(), 70, 130)}` }, questionWords())),
    h('p', {}, 'Answers are coming up'),
    timeBar());
}

function showAnswers() {
  const chosen = state.yourAnswer ?? (tapped?.questionId === state.questionId ? tapped.choice : null);
  const { answers, pictures = [], colours = [], fit } = state.question;
  const tall = pictures.length > 0 && pictures.every(Boolean);
  const buttons = answers.map((words, index) => h('button', {
    class: `answer slab colour-${index} ${tall ? 'has-picture' : ''} ${sizeClass(words, 24, 48)} ${chosen === index ? 'is-chosen' : ''}`,
    style: tileStyle(colours[index]),
    disabled: chosen !== null,
    onclick: () => tap(index),
  }, answerFace(index, { words, picture: pictures[index], fit, small: !tall })));
  const locked = h('p', { class: 'locked', role: 'status' }, chosen === null ? 'Tap your answer' : 'Locked in. Wait for the result.');
  const list = h('div', { class: `answers ${tall ? 'is-pictures' : ''} ${chosen === null ? '' : 'has-choice'}`, 'data-count': answers.length }, buttons);
  show('screen-answers', statusBar(), questionHead(),
    h('h1', { class: `question ${sizeClass(questionWords(), 70, 130)}` }, questionWords()),
    timeBar(), locked, list);

  function tap(index) {
    if (tapped?.questionId === state.questionId) return;
    tapped = { questionId: state.questionId, choice: index };
    buttons.forEach((button, i) => { button.disabled = true; button.classList.toggle('is-chosen', i === index); });
    list.classList.add('has-choice');
    locked.textContent = 'Locked in. Wait for the result.';
    sendTap();
  }
}

async function sendTap() {
  const sending = tapped;
  if (!socket.connected) return; // resendTap() runs as soon as we are back in the game.
  const reply = await ask('player:answer', sending, 4000);
  if (reply.offline && tapped === sending && state?.questionId === sending.questionId && state.phase === 'answering') sendTap();
}

function resendTap() {
  if (tapped?.questionId === state.questionId && state.yourAnswer === null) sendTap();
}

/** A thick coin made of stacked discs, with the verdict on its face. */
const coin = (face) => h('div', { class: 'coin-space', 'aria-hidden': 'true' },
  h('div', { class: 'coin' }, Array.from({ length: 7 }, (_, layer) => h('i', { style: { '--layer': layer } }, layer === 0 && face))));

function showResult() {
  const { outcome, points, rightAnswer, rightPicture, rightIndex } = state.result;
  const { colours = [], fit } = state.question;
  const words = {
    right: 'Correct',
    wrong: 'Not this time',
    'no-answer': 'No answer sent',
    'joined-late': 'You joined just in time for the next one',
  };
  show(`screen-result is-${outcome}`, statusBar(),
    h('div', { class: 'verdict', role: 'status' },
      outcome === 'joined-late' ? markSlot() : coin(glyph({ right: 'check', wrong: 'close', 'no-answer': 'dash' }[outcome], 'mark')),
      h('h1', {}, words[outcome]),
      h('p', { class: 'gain' }, `+${number(points)}`)),
    outcome !== 'right' && h('p', { class: 'right-answer' }, h('span', {}, 'Right answer'), h('strong', { class: `slab colour-${rightIndex}`, style: tileStyle(colours[rightIndex]) },
      answerFace(rightIndex, { words: rightAnswer, picture: rightPicture, fit, small: true }))),
    h('dl', { class: 'totals' },
      h('div', {}, h('dt', {}, 'Total score'), h('dd', {}, number(state.score))),
      h('div', {}, h('dt', {}, 'Your rank'), h('dd', {}, ordinal(state.rank), h('small', {}, ` of ${state.playerCount}`)))));
}

function showFinal() {
  // Hold back until the big screen has revealed first place.
  const wait = 6500 - state.elapsedMs;
  if (wait > 0) {
    show('screen-lobby', markSlot(), h('h1', {}, 'Who won?'), h('p', {}, 'Watch the big screen.'));
    const shown = state;
    timers.push(setTimeout(() => { if (state === shown || !session) finish(shown); }, wait));
  } else finish(state);
}

function finish({ name, rank, playerCount, score, correctCount, questionCount }) {
  show(`screen-final rank-${rank}`, markSlot(),
    h('p', { class: 'name-tag' }, name),
    h('p', {}, 'You finished'),
    h('h1', {}, ordinal(rank)),
    h('p', {}, `out of ${playerCount}`),
    h('dl', { class: 'totals' },
      h('div', {}, h('dt', {}, 'Total score'), h('dd', {}, number(score))),
      h('div', {}, h('dt', {}, 'Right answers'), h('dd', {}, String(correctCount), h('small', {}, ` of ${questionCount}`)))));
}
