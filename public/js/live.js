// The host's live game screens. Each phase gets a scene that is built once, then updated.
import { confetti } from './confetti.js';
import { download, resultsCsv } from './results.js';
import { sendQuiz } from './send-quiz.js';
import { drawSlide, fitAnswers, slideBackdrop } from './slide.js';
import { sound } from './sound.js';
import { stage as studio } from './stage3d.js';
import { answerFace, applyTheme, confirmBox, fetchSoon, glyph, h, logo, markSlot, notice, number, openBox, ordinal, plural, shape, sizeClass, tileStyle } from './ui.js';

const PODIUM_AT = { 3: 800, 2: 2800, 1: 5600 };
const FULL_RANKING_AT = 12_000;

/**
 * Runs one live game inside `root`. `quizzes()` lists the saved quizzes for "play again" and
 * `onLeave()` is called once the game is over. Returns { update, close }.
 */
export function openLiveGame({ root, ask, quizzes, onLeave }) {
  let state = null;
  let scene = null;
  let timers = [];
  let busy = false;

  const every = (ms, fn) => { fn(); timers.push(setInterval(fn, ms)); };
  const later = (ms, fn) => timers.push(setTimeout(fn, Math.max(0, ms)));

  // ---- Frame around every scene ----

  const joinHint = h('p', { class: 'join-hint' });
  const playersButton = h('button', { class: 'tool', onclick: showPlayers });
  const lockButton = h('button', { class: 'tool', onclick: () => control(state.locked ? 'unlock' : 'lock') });
  const muteButton = h('button', { class: 'tool', onclick: () => { sound.setMuted(!sound.muted); paintMute(); } });
  const endButton = h('button', { class: 'tool', onclick: endGame }, 'End game');
  const adminButton = h('button', { class: 'tool', title: 'Leave the big screen. The game stays open.', onclick: () => close() }, 'Admin');
  const mainButton = h('button', { class: 'button main-action' });
  const stage = h('section', { class: 'stage' });
  root.replaceChildren(h('header', { class: 'top-bar' }, logo(), joinHint, h('div', { class: 'tools' }, playersButton, lockButton, muteButton, adminButton, endButton), mainButton), stage);

  function paintMute() {
    muteButton.textContent = sound.muted ? 'Sound off' : 'Sound on';
    muteButton.setAttribute('aria-pressed', String(sound.muted));
  }
  paintMute();

  function setMain(label, action, disabled = false) {
    // Keeps its space when unused, so "End game" never slides under a double click on "Next".
    mainButton.classList.toggle('is-unused', !label);
    mainButton.textContent = label ?? 'Next';
    mainButton.disabled = disabled || !label;
    mainButton.onclick = action;
  }

  async function send(event, payload = {}) {
    if (busy) return null;
    busy = true;
    const reply = await ask(event, { code: state.code, phaseId: state.phaseId, ...payload });
    busy = false;
    if (!reply.ok) notice(reply.error);
    return reply;
  }
  const control = (type) => send('host:control', { type });
  async function playAgain(quiz, button) {
    if (busy) return;
    busy = true;
    button.disabled = true;
    const reply = await sendQuiz(ask, 'host:again', quiz, {
      extra: { code: state.code, phaseId: state.phaseId },
      onProgress(done, total) { button.textContent = `Sending photo ${Math.min(done + 1, total)} of ${total}`; },
    });
    busy = false;
    button.disabled = false;
    button.textContent = 'Play again';
    if (!reply.ok) notice(reply.error);
  }

  async function endGame() {
    const finished = state.phase === 'podium';
    const agreed = finished
      ? await confirmBox('Close this game? Download the results first if you want to keep them.', 'Close game')
      : await confirmBox('End this game for everyone? Scores will be lost.', 'End game');
    if (agreed) await send('host:end');
  }

  async function removePlayer(player) {
    if (await confirmBox(`Remove ${player.name} from the game?`, 'Remove')) await send('host:remove', { playerId: player.id });
  }

  function showPlayers() {
    const box = openBox('players-box',
      h('h2', {}, plural(state.players.length, 'player')),
      h('ul', {}, state.players.map((player) => h('li', {},
        h('span', {}, player.name, !player.connected && h('small', {}, ' (reconnecting)')),
        h('button', { class: 'link', onclick: () => { box.close(); removePlayer(player); } }, 'Remove')))),
      h('div', { class: 'row' }, h('button', { class: 'button', onclick: () => box.close() }, 'Close')));
  }

  // ---- Scenes ----

  function lobby() {
    sound.startLobby();
    const joinUrl = `${location.origin}/?code=${state.code}`;
    const qr = h('img', { class: 'qr', alt: 'QR code to join the game' });
    ask('host:qr', { url: joinUrl }).then((reply) => { if (reply.ok) qr.src = reply.image; });
    const count = h('h2', {});
    const names = h('ul', { class: 'names' });
    const slot = markSlot();
    const crowd = h('div', { class: 'crowd' }, slot, h('p', { class: 'quiz-title' }, state.welcome || state.title), count, names);
    const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
    stage.replaceChildren(
      h('div', { class: 'ticket glass' },
        h('p', {}, 'Join at'),
        h('p', { class: `address ${sizeClass(location.host, 18, 30)}` }, location.host),
        h('p', {}, 'Game code'),
        h('p', { class: 'code', 'aria-label': state.code }, [...state.code].map((digit) => h('span', {}, digit))),
        qr),
      crowd, ...(isLocal ? [h('p', { class: 'warning' }, 'Phones cannot open a localhost address. See "Backup" in README.md.')] : []));
    studio.mood('show', slot);
    setMain('Start', () => control('start'));
    const shown = new Map();
    return () => {
      count.textContent = state.players.length ? plural(state.players.length, 'player') : 'Waiting for players';
      mainButton.disabled = state.players.length === 0;
      crowd.dataset.crowd = state.players.length > 24 ? 'large' : state.players.length > 3 ? 'medium' : 'small';
      const present = new Set(state.players.map((p) => p.id));
      for (const [id, el] of shown) if (!present.has(id)) { el.remove(); shown.delete(id); }
      for (const player of state.players) {
        if (!shown.has(player.id)) {
          const chip = h('li', {}, h('button', { title: `Remove ${player.name}`, onclick: () => removePlayer(player) }, h('span', { class: 'avatar', 'aria-hidden': 'true' }, [...player.name][0].toUpperCase()), player.name));
          shown.set(player.id, chip);
          names.append(chip);
        }
        shown.get(player.id).classList.toggle('is-away', !player.connected);
      }
    };
  }

  const questionTitle = (medium = 60, long = 120) =>
    h('h1', { class: `question ${sizeClass(state.question.text, medium, long)}` }, state.question.text);
  const questionMeta = (extra = null) => h('p', { class: 'meta' },
    h('span', {}, `Question ${state.questionNumber} of ${state.questionCount}`),
    state.question.double && h('span', { class: 'double' }, 'Double points'),
    extra);

  function intro() {
    sound.question();
    const fill = h('div', { class: 'fill' });
    fill.animate([{ transform: `scaleX(${state.elapsedMs / (state.elapsedMs + state.remainingMs)})` }, { transform: 'scaleX(1)' }], { duration: state.remainingMs, fill: 'forwards' });
    const bar = h('div', { class: 'time-bar' }, fill);
    if (state.question.kind === 'custom') {
      studio.mood('calm');
      showSlide({ hide: ['answer', 'timer', 'counter'] }, bar);
    } else {
      studio.mood('show');
      stage.replaceChildren(h('div', { class: 'board-card glass' }, questionMeta(), questionTitle(), bar));
    }
    setMain(null);
  }

  /** Fills the stage with a custom slide, exactly as it was built. */
  function showSlide(options, ...extras) {
    stage.classList.add('is-free');
    stage.replaceChildren(slideBackdrop(state.question), drawSlide(state.question, options), ...extras);
    fitAnswers(stage);
  }

  /** A slide without answers. It stays until the host presses Next. */
  function slide() {
    sound.question();
    studio.mood('calm');
    showSlide({ hide: ['timer', 'counter'] });
    setMain('Next', () => control('next'));
  }

  /** Pictures get a row of tall tiles. When only some answers have one, it sits beside the words. */
  const allPictures = () => Boolean(state.question.pictures?.every(Boolean));
  function answerTiles(right = null) {
    const { answers, pictures = [], colours = [], fit } = state.question;
    const tall = allPictures();
    return h('ol', { class: `answers ${tall ? 'is-pictures' : ''}`, style: { '--count': answers.length } }, answers.map((words, index) => h('li', {
      class: `slab colour-${index} ${tall ? 'has-picture' : ''} ${sizeClass(words, 26, 52)} ${right === null ? '' : right === index ? 'is-right' : 'is-wrong'}`,
      style: { '--i': index, ...tileStyle(colours[index]) },
    }, answerFace(index, { words, picture: pictures[index], fit, small: !tall, mark: right === index && glyph('check', 'tick') }))));
  }

  function showQuestion(clock, dial) {
    const { image } = state.question;
    const picture = image && h('img', { class: 'picture', src: image, alt: '', referrerPolicy: 'no-referrer', onerror: () => { picture.remove(); stage.classList.remove('has-picture'); } });
    stage.classList.toggle('has-picture', Boolean(image));
    stage.classList.toggle('has-photos', allPictures());
    stage.replaceChildren(questionMeta(),
      h('div', { class: 'middle' }, clock, h('div', { class: 'centre glass' }, questionTitle(), picture || null), dial),
      answerTiles());
  }

  function answering() {
    sound.answersOpen();
    const endsAt = performance.now() + state.remainingMs;
    const totalMs = state.question.timeLimit * 1000;
    const seconds = h('strong', {});
    const clock = h('div', { class: 'dial clock', role: 'timer' }, seconds, h('span', {}, 'seconds'));
    const answered = h('strong', {});
    const answeredLabel = h('span', {});
    const dial = h('div', { class: 'dial answered' }, answered, answeredLabel);
    studio.mood('calm');
    if (state.question.kind === 'custom') showSlide({ timer: clock, counter: dial });
    else showQuestion(clock, dial);
    setMain('Skip', () => control('skip'));
    let last = null;
    every(100, () => {
      const left = Math.max(0, endsAt - performance.now());
      const whole = Math.ceil(left / 1000);
      clock.style.setProperty('--left', left / totalMs);
      if (whole === last) return;
      if (last !== null && whole > 0) sound.tick(whole);
      last = whole;
      seconds.textContent = whole;
      if (whole <= 5 && !clock.classList.contains('is-urgent')) studio.mood('alarm');
      clock.classList.toggle('is-urgent', whole <= 5);
    });
    return () => {
      answered.textContent = state.answeredCount;
      const total = Math.max(state.connectedCount, state.answeredCount);
      answeredLabel.textContent = `of ${total} answered`;
      dial.style.setProperty('--left', total ? state.answeredCount / total : 0);
    };
  }

  function reveal() {
    sound.result();
    const most = Math.max(1, ...state.votes);
    const rightVotes = state.votes[state.rightIndex];
    const { colours = [] } = state.question;
    studio.mood(`answer-${state.rightIndex}`, null, colours[state.rightIndex]);
    const chart = h('ol', { class: 'votes', 'aria-label': 'Votes for each answer' }, state.votes.map((votes, index) =>
      h('li', { class: `colour-${index} ${index === state.rightIndex ? 'is-right' : 'is-wrong'}`, style: index === state.rightIndex ? tileStyle(colours[index]) : {} },
        h('strong', {}, String(votes)),
        h('div', { class: 'bar', style: { '--height': votes / most, '--i': index } }),
        h('span', { class: 'foot' }, shape(index), index === state.rightIndex && glyph('check', 'tick')))));
    chart.append(h('li', { class: 'plinth', 'aria-hidden': 'true' }));
    stage.replaceChildren(questionMeta(h('span', { class: 'tally' }, `${rightVotes} of ${state.players.length} got it right`)), ...(state.question.text ? [questionTitle()] : []),
      h('div', { class: 'chart' }, chart), answerTiles(state.rightIndex));
    setMain('Next', () => control('next'));
  }

  function leaderboard() {
    sound.leaderboard();
    studio.mood('show');
    const best = Math.max(1, ...state.leaderboard.map((row) => row.score));
    const place = (position) => Math.min(position, 5.4); // Past 5th waits just below the list, faded out.
    const rows = state.leaderboard.map((row) => {
      const score = h('span', { class: 'score' }, number(row.previousScore));
      const rank = h('span', { class: 'rank' }, String(row.previousPosition + 1));
      const el = h('li', {
        class: row.previousPosition >= 5 ? 'is-out' : '',
        style: { '--row': place(row.previousPosition), '--share': row.previousScore / best },
      }, rank, h('span', { class: 'name' }, row.name), score);
      return { ...row, el, rankEl: rank, scoreEl: score };
    });
    stage.replaceChildren(h('h1', {}, 'Leaderboard'), h('ol', { class: 'board' }, rows.map((row) => row.el)));
    setMain('Next', () => control('next'));

    const COUNT_MS = 1100;
    later(500, () => {
      for (const row of rows) row.el.style.setProperty('--share', row.score / best);
      const began = performance.now();
      every(30, () => {
        const t = Math.min(1, (performance.now() - began) / COUNT_MS);
        for (const row of rows) row.scoreEl.textContent = number(Math.round(row.previousScore + (row.score - row.previousScore) * t));
      });
    });
    later(500 + COUNT_MS, () => {
      for (const row of rows) {
        const [from, to] = [place(row.previousPosition), place(row.position)];
        const climb = from - to;
        // Climbers lift towards the audience as they overtake. Everyone else sinks back a little.
        const at = (y, z) => ({ transform: `translateY(calc(${y} * var(--step))) translateZ(calc(var(--u) * ${z}))` });
        const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (climb && !calm) row.el.animate([at(from, 0), at(from - climb / 2, climb > 0 ? 9 : -5), at(to, 0)], { duration: 950, easing: 'ease-in-out' });
        row.el.style.setProperty('--row', to);
        row.rankEl.textContent = row.rank;
        row.el.classList.toggle('is-out', row.position >= 5);
        row.el.classList.toggle('is-first', row.position === 0);
      }
    });
  }

  function podium() {
    const began = performance.now() - state.elapsedMs;
    const untilReveal = (ms) => began + ms - performance.now();
    const winners = state.ranking.slice(0, 3);
    const slot = markSlot();
    studio.mood('podium', slot);
    const steps = [2, 1, 3].map((slot) => {
      const player = winners[slot - 1];
      return player && h('li', { class: `step step-${slot}` },
        h('div', { class: 'winner' }, h('strong', { class: sizeClass(player.name, 11, 16) }, player.name), h('span', {}, `${number(player.score)} pts`)),
        h('div', { class: 'block' }, h('b', {}, ordinal(player.rank))));
    });
    const podiumView = h('div', { class: 'podium-view' }, slot, h('ol', { class: 'podium' }, steps));
    const columns = state.ranking.length > 26 ? 3 : 2;
    const rankingView = h('div', { class: 'ranking-view', hidden: true },
      h('h1', {}, 'Final ranking'),
      h('div', { class: 'panel glass' }, h('ol', { class: 'ranking', 'data-size': columns === 3 ? 'large' : 'small', style: { '--rows': Math.ceil(state.ranking.length / columns) } }, state.ranking.map((p) =>
        h('li', { class: p.rank <= 3 ? 'is-top' : '' },
          h('span', { class: 'rank' }, String(p.rank)), h('span', { class: 'name' }, p.name), h('span', { class: 'score' }, number(p.score)))))));

    const again = h('select', { 'aria-label': 'Quiz for the next game' });
    const offer = () => again.replaceChildren(...quizzes().map((quiz) => h('option', { value: quiz.id, selected: quiz.title === state.title }, quiz.title)));
    offer();
    function startAgain({ currentTarget }) {
      const quiz = quizzes().find(({ id }) => id === again.value);
      if (quiz) { playAgain(quiz, currentTarget); return; }
      offer(); // It was deleted on another computer while the winners were celebrated.
      notice('That quiz is not there any more. Choose another one.');
    }
    const swap = h('button', { class: 'button quiet', onclick: () => showRanking(rankingView.hidden) });
    const footer = h('footer', { class: 'finish is-waiting' },
      swap,
      h('button', { class: 'button quiet', onclick: () => download(`quiz-results-${localDate()}.csv`, `\ufeff${resultsCsv(state.ranking)}`, 'text/csv;charset=utf-8') }, 'Download results'),
      again.options.length > 0 && h('div', { class: 'again' }, again,
        h('button', { class: 'button', onclick: startAgain }, 'Play again')));
    function showRanking(visible) {
      rankingView.hidden = !visible;
      podiumView.hidden = visible;
      studio.mood('podium', visible ? null : slot);
      swap.textContent = visible ? 'Show podium' : 'Show full ranking';
    }
    showRanking(false);
    stage.replaceChildren(podiumView, rankingView, footer);
    setMain(null);

    for (const slot of [3, 2, 1]) {
      const step = stage.querySelector(`.step-${slot}`);
      if (!step) continue;
      const wait = untilReveal(PODIUM_AT[slot]);
      later(wait, () => {
        step.classList.add('is-shown');
        if (wait <= 0) return; // Already revealed before a refresh.
        sound.place(slot);
        if (slot === 1) scene.stopConfetti = confetti();
      });
    }
    if (untilReveal(PODIUM_AT[1]) > 0) later(untilReveal(PODIUM_AT[1] - 1900), () => sound.drumroll(1.8));
    later(untilReveal(PODIUM_AT[1] + 1500), () => footer.classList.remove('is-waiting'));
    let choseView = false;
    swap.addEventListener('click', () => { choseView = true; });
    later(untilReveal(FULL_RANKING_AT), () => { if (!choseView) showRanking(true); });
  }

  // ---- Putting it together ----

  const scenes = { lobby, slide, intro, answering, reveal, leaderboard, podium };

  function leaveScene() {
    timers.forEach(clearInterval);
    timers = [];
    scene?.stopConfetti?.();
    if (scene?.phase === 'lobby') sound.stopLobby();
  }

  function update(next) {
    state = next;
    applyTheme(document.documentElement, state.theme);
    fetchSoon(state.preload);
    root.className = `live phase-${state.phase}`;
    // The podium needs the height, so the quiz title moves up here.
    if (state.phase === 'podium') joinHint.replaceChildren(h('strong', {}, state.title));
    else joinHint.replaceChildren('Join at ', h('strong', {}, location.host), ' with code ', h('strong', {}, `${state.code.slice(0, 3)} ${state.code.slice(3)}`));
    joinHint.hidden = state.phase === 'lobby';
    playersButton.textContent = plural(state.connectedCount, 'player');
    playersButton.title = 'See or remove players';
    lockButton.textContent = state.locked ? 'Unlock game' : 'Lock game';
    lockButton.hidden = state.phase === 'podium';
    endButton.textContent = state.phase === 'podium' ? 'Close game' : 'End game';
    if (scene?.phaseId !== state.phaseId) {
      leaveScene();
      document.querySelector('.notice')?.remove();
      stage.className = 'stage';
      scene = { phaseId: state.phaseId, phase: state.phase };
      scene.refresh = scenes[state.phase]();
      if (!mainButton.disabled && !document.querySelector('dialog[open]')) mainButton.focus({ focusVisible: false });
    }
    scene.refresh?.();
  }

  function close() {
    leaveScene();
    document.querySelectorAll('dialog').forEach((box) => box.remove());
    onLeave();
  }
  return { update, close, get code() { return state?.code; } };
}

function localDate() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
}
