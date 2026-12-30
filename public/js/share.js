// The panel that appears after "Generate code": the code, a QR code, a link to copy, and ways to change the code.
import { getQuiz, saveQuizzes } from './quizzes.js';
import { glyph, h, notice, openBox, plural } from './ui.js';

/** Shows the panel for an open game. Returns { update } for live player counts. */
export function openSharePanel({ ask, state, quizId, onOpenLobby, onClose }) {
  let game = state;
  const link = () => `${location.origin}/?code=${game.code}`;
  const digits = h('p', { class: 'share-code' });
  const qr = h('img', { class: 'share-qr', alt: 'QR code to join the game' });
  const address = h('input', { readOnly: true, 'aria-label': 'Link to join', onfocus: () => address.select() });
  const joined = h('p', { class: 'share-joined', role: 'status' });
  const problem = h('p', { class: 'problem', role: 'alert' });
  const own = h('input', { id: 'share-own', inputMode: 'numeric', maxLength: 7, placeholder: '6 digits', autocomplete: 'off' });
  const change = h('form', {
    class: 'share-change',
    noValidate: true,
    onsubmit(event) { event.preventDefault(); recode(own.value); },
  }, h('label', { htmlFor: 'share-own' }, 'Use your own code'), own, h('button', { class: 'button quiet' }, 'Set code'),
  h('button', { class: 'button quiet', type: 'button', onclick: () => recode('') }, glyph('shuffle'), 'New random code'));

  async function recode(wanted) {
    if (wanted !== '' && !/^\d{6}$/.test(wanted.replace(/\s/g, ''))) { problem.textContent = 'Your own code must be exactly 6 digits.'; own.focus(); return; }
    problem.textContent = '';
    const reply = await ask('host:recode', { code: game.code, wanted });
    if (!reply.ok) { problem.textContent = reply.error; return; }
    // Remember the choice, so the next game from this quiz does the same.
    const quiz = getQuiz(quizId);
    if (quiz) { quiz.settings.code = wanted ? reply.state.code : ''; saveQuizzes(); }
    own.value = '';
    game = reply.state;
    paint();
  }

  async function paint() {
    const { code } = game;
    digits.replaceChildren(...[...code].map((digit) => h('span', {}, digit)));
    digits.setAttribute('aria-label', `Game code ${[...code].join(' ')}`);
    address.value = link();
    update(game);
    const reply = await ask('host:qr', { url: link() });
    if (reply.ok && game.code === code) qr.src = reply.image;
  }
  function update(next) {
    if (next.code !== game.code) return;
    game = next;
    joined.textContent = game.players.length ? `${plural(game.players.length, 'player')} joined so far` : 'Nobody has joined yet';
    change.hidden = game.players.length > 0;
  }

  async function copy() {
    try { await navigator.clipboard.writeText(`Join the quiz: ${link()}\nGame code: ${game.code.slice(0, 3)} ${game.code.slice(3)}`); notice('Invitation copied.'); } catch { address.select(); notice('Press Ctrl+C to copy the link.'); }
  }

  let leaving = false;
  const box = openBox('share-box',
    h('header', {}, h('div', {}, h('h2', {}, 'Your quiz code is ready'), h('p', {}, game.title)),
      h('button', { class: 'icon-button', 'aria-label': 'Close', onclick: () => box.close() }, glyph('close'))),
    h('div', { class: 'share-main' },
      h('div', { class: 'share-left' }, digits, joined,
        h('div', { class: 'share-link' }, address, h('button', { class: 'button quiet', onclick: copy }, glyph('copy'), 'Copy invitation')),
        change, problem),
      qr),
    h('footer', {}, h('p', {}, 'People can join now. Keep this page open so the code stays active.'),
      h('button', { class: 'button', onclick: () => { leaving = true; box.close(); onOpenLobby(game.code); } }, 'Open the lobby')));
  box.addEventListener('close', () => { if (!leaving) onClose(); });
  paint();
  return { update, close: () => box.close(), get code() { return game.code; } };
}
