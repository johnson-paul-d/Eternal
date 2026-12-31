// The page on everyone's phone: join with the code, then pick one name for each question.
import { glyph, h, icon, logo, markSlot, sizeClass, storage } from '/js/ui.js';
import { connectToVote, randomHex } from './common.js';

const MEMORY = 'vote.phone';
const TRY_AGAIN = 3000;
const GIVE_UP = 10 * 60 * 1000;
const app = document.getElementById('app');
const { socket, ask } = connectToVote();

/**
 * What this phone remembers: { code, secret, joined, mine }. `mine` holds its own votes, step by step.
 * Only this phone has them: the server forgets who voted for whom as soon as a question closes.
 */
let memory = storage.get(MEMORY);
let state = null;
let picked = null; // the name that was tapped, but not sent yet
let changing = false;
let waitingSince = null;
let retry;

const newMemory = (code) => ({ code, secret: randomHex(16), joined: false, mine: {} });
const codeInLink = (new URLSearchParams(location.search).get('code') ?? '').replace(/\D/g, '').slice(0, 6);
if (codeInLink && memory?.code !== codeInLink) memory = newMemory(codeInLink);

const save = () => storage.set(MEMORY, memory);
function forget() {
  clearTimeout(retry);
  memory = null;
  state = null;
  storage.remove(MEMORY);
}

function show(className, ...children) {
  app.className = className;
  app.replaceChildren(...children.filter(Boolean));
  window.scrollTo(0, 0);
}

// ---- Joining -------------------------------------------------------------------------------------

function showJoin(message = '', typed = codeInLink) {
  const code = h('input', { id: 'code', inputMode: 'numeric', autocomplete: 'off', maxLength: 7, placeholder: '000000', value: typed });
  const problem = h('p', { class: 'problem', role: 'alert' }, message);
  const button = h('button', { class: 'button big' }, 'Join');
  show('screen-join', logo(), markSlot(), h('form', {
    class: 'join',
    noValidate: true,
    async onsubmit(event) {
      event.preventDefault();
      const digits = code.value.replace(/\D/g, '');
      if (digits.length !== 6) { problem.textContent = 'The code has 6 digits. It is on the big screen.'; code.focus(); return; }
      button.disabled = true;
      memory = newMemory(digits);
      await join();
      button.disabled = false;
    },
  }, h('h1', {}, 'Cast your vote'), h('label', { htmlFor: 'code' }, 'Code on the big screen'), code, problem, button));
}

async function join() {
  clearTimeout(retry);
  const reply = await ask('phone:join', { code: memory.code, secret: memory.secret });
  if (reply.ok) {
    waitingSince = null;
    memory.joined = true;
    save();
    take(reply.state);
    return;
  }
  if (reply.offline) { socket.disconnect().connect(); return; }
  if (reply.over) { showEnd(); return; }
  if (reply.unknown && memory.joined) {
    // The server restarted. It knows this vote again as soon as the host is back, so wait for that.
    waitingSince ??= Date.now();
    if (Date.now() - waitingSince < GIVE_UP) { showWaiting(); retry = setTimeout(join, TRY_AGAIN); return; }
  }
  const { code } = memory;
  forget();
  showJoin(reply.error, code);
}

function showWaiting() {
  if (app.className === 'screen-message is-waiting-for-host') return;
  show('screen-message is-waiting-for-host', markSlot(), h('h1', {}, 'One moment'), h('p', {}, 'The vote is coming back. Your votes are safe.'),
    h('button', { class: 'button quiet big', onclick: () => { forget(); waitingSince = null; showJoin(); } }, 'Join another vote'));
}

function showEnd() {
  forget();
  show('screen-message', markSlot(), h('h1', {}, 'Thank you for voting'), h('p', {}, 'This vote has ended.'));
}

socket.on('connect', () => { if (memory) join(); else if (!app.firstChild) showJoin(); });
socket.on('state', take);
socket.on('ended', showEnd);

// ---- What the server says now --------------------------------------------------------------------

function take(next) {
  if (next.step !== state?.step) { picked = null; changing = false; }
  state = next;
  if (state.phase === 'voting') {
    const mine = memory.mine[state.step];
    if (state.yourVote !== null) { memory.mine[state.step] = state.yourVote; save(); }
    else if (mine !== undefined) { state.yourVote = mine; cast(mine); } // After a restart the server needs this vote again.
  }
  paint();
}

/** Sends a vote. Resolves to a problem in words, or to nothing. */
async function cast(choice) {
  const { step } = state;
  const reply = await ask('phone:vote', { step, choice });
  if (state?.step !== step) return ''; // The host has moved on.
  if (!reply.ok) return reply.error;
  memory.mine[step] = choice;
  save();
  state.yourVote = choice;
  return '';
}

function paint() {
  if (state.phase === 'lobby') showLobby();
  else if (state.phase !== 'voting') showReveal();
  else if (state.yourVote === null || changing) showBallot();
  else showMine();
}

function showLobby() {
  show('screen-lobby', markSlot(), h('h1', {}, 'You are in'), h('p', {}, 'The first question appears here by itself.'));
}

// ---- Voting --------------------------------------------------------------------------------------

const counter = () => h('p', { class: 'count' }, `Question ${state.number} of ${state.count}`);
/** Lets "jose" find "José". */
const plain = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function showBallot() {
  const { names } = state;
  const button = h('button', { class: 'button big' });
  const problem = h('p', { class: 'problem', role: 'alert' });
  const nobody = h('p', { class: 'nobody', role: 'status', hidden: true }, 'No name matches. Check the spelling.');
  const lens = icon('M10.5 4.500A6 6 0 1 1 10.500 16.500 6 6 0 0 1 10.500 4.500ZM15 15 20 20', 'glyph');
  lens.setAttribute('viewBox', '0 0 24 24');
  const search = h('input', {
    id: 'search', type: 'search', placeholder: 'Search a name', 'aria-label': 'Search a name', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, enterKeyHint: 'done',
    oninput: filter,
    onkeydown(event) {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      const found = rows.filter((row) => !row.hidden);
      if (found.length === 1) found[0].querySelector('input').click();
      search.blur();
    },
  });
  let letter = '';
  const rows = names.map((name, person) => {
    const initial = [...name][0].toUpperCase();
    const isFirst = plain(initial) !== letter;
    letter = plain(initial);
    return h('li', {}, h('label', { class: 'person' },
      h('input', { type: 'radio', name: 'person', value: String(person), checked: person === picked, onchange: () => { picked = person; search.blur(); refresh(); } }),
      h('span', { class: 'initial', 'aria-hidden': 'true' }, isFirst ? initial : ''), h('span', { class: 'name' }, name), glyph('check', 'tick')));
  });

  function filter() {
    const words = plain(search.value).trim();
    rows.forEach((row, person) => { row.hidden = !plain(names[person]).includes(words); });
    nobody.hidden = rows.some((row) => !row.hidden);
  }
  function refresh() {
    problem.textContent = '';
    rows.forEach((row, person) => row.classList.toggle('is-picked', person === picked));
    button.disabled = picked === null;
    button.textContent = picked === null ? 'Pick a name' : `Vote for ${names[picked]}`;
  }
  refresh();
  show('screen-ballot', h('form', {
    class: 'ballot',
    async onsubmit(event) {
      event.preventDefault();
      if (picked === null || button.disabled) return;
      const { step } = state;
      button.disabled = true;
      button.textContent = 'Sending';
      const trouble = await cast(picked);
      if (state?.step !== step) return;
      if (trouble) { refresh(); problem.textContent = trouble; return; }
      changing = false;
      paint();
    },
  }, counter(), h('h1', { class: `question ${sizeClass(state.question, 60, 120)}` }, state.question),
  h('div', { class: 'search' }, lens, search),
  h('ul', { class: 'people', 'aria-label': 'Colleagues' }, rows), nobody,
  h('div', { class: 'cast' }, problem, button)));
  if (picked !== null) rows[picked].scrollIntoView({ block: 'center' });
}

function showMine() {
  const name = state.names[state.yourVote];
  show('screen-mine', counter(), h('p', { class: `asked ${sizeClass(state.question, 60, 120)}` }, state.question),
    h('div', { class: 'mine' }, h('span', { class: 'seal' }, glyph('check', 'tick')), h('p', {}, 'You voted for'), h('h1', { class: sizeClass(name, 14, 24) }, name)),
    h('button', { class: 'button quiet big', onclick: () => { changing = true; picked = state.yourVote; paint(); } }, 'Change my vote'),
    h('p', { class: 'after' }, state.number === state.count ? 'This was the last question.' : 'The next question appears here by itself.'));
}

// ---- The reveal happens on the big screen, so phones only point there -----------------------------

function showReveal() {
  if (state.phase === 'voted') {
    show('screen-lobby', markSlot(), h('h1', {}, 'All votes are in'), h('p', {}, 'The winners are coming up on the big screen.'));
    return;
  }
  const mine = memory.mine[`voting-${state.number}`];
  show('screen-lobby', markSlot(), h('h1', { class: 'is-look' }, 'Look at the big screen'),
    h('p', {}, state.question || 'One last award: the star of the night.'),
    state.question && h('p', { class: 'yours' }, mine === undefined ? 'You did not vote on this one.' : `You voted for ${state.names[mine]}`));
}
