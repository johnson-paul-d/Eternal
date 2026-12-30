// The host's live game screens. Each phase gets a scene that is built once, then updated.
import { confetti } from './confetti.js';
import { download, resultsCsv } from './results.js';
import { sound } from './sound.js';
import { stage as studio } from './stage3d.js';
import { TICK, confirmBox, h, icon, logo, markSlot, notice, number, ordinal, plural, shape, sizeClass } from './ui.js';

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
  const mainButton = h('button', { class: 'button main-action' });
  const stage = h('section', { class: 'stage' });
  root.replaceChildren(h('header', { class: 'top-bar glass' }, logo(), joinHint, h('div', { class: 'tools' }, playersButton, lockButton, muteButton, endButton), mainButton), stage);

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
    const box = h('dialog', { class: 'box players-box' },
      h('h2', {}, plural(state.players.length, 'player')),
      h('ul', {}, state.players.map((player) => h('li', {},
        h('span', {}, player.name, !player.connected && h('small', {}, ' (reconnecting)')),
        h('button', { class: 'link', onclick: () => { box.close(); removePlayer(player); } }, 'Remove')))),
      h('div', { class: 'row' }, h('button', { class: 'button', onclick: () => box.close() }, 'Close')));
    box.addEventListener('close', () => box.remove());
    document.body.append(box);
    box.showModal();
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
    const crowd = h('div', { class: 'crowd' }, slot, h('p', { class: 'quiz-title' }, state.title), count, names);
    const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
    stage.replaceChildren(
      h('div', { class: 'ticket glass' },
        h('p', {}, 'Go to'),
        h('p', { class: `address ${sizeClass(location.host, 18, 30)}` }, location.host),
        h('p', {}, 'Enter this code'),
        h('p', { class: 'code', 'aria-label': state.code }, [...state.code].map((digit, i) => h('span', { style: { '--i': i } }, digit))),
        qr,
        h('p', {}, 'or scan to join'),
        isLocal && h('p', { class: 'warning' }, 'Other phones cannot open this address. See "Backup" in README.md.')),
      crowd);
    studio.mood('show', slot);
    setMain('Start', () => control('start'));
    const shown = new Map();
    let colourCount = 0;
    return () => {
      count.textContent = state.players.length ? plural(state.players.length, 'player') : 'Waiting for players';
      mainButton.disabled = state.players.length === 0;
      crowd.dataset.crowd = state.players.length > 24 ? 'large' : state.players.length > 3 ? 'medium' : 'small';
      const present = new Set(state.players.map((p) => p.id));
      for (const [id, el] of shown) if (!present.has(id)) { el.remove(); shown.delete(id); }
      for (const player of state.players) {
        if (!shown.has(player.id)) {
          const chip = h('li', { class: `colour-${colourCount++ % 4}` }, h('button', { title: `Remove ${player.name}`, onclick: () => removePlayer(player) }, player.name));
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
    state.question.double && h('span', { class: 'double slab' }, 'Double points'),
    extra);

  function intro() {
    sound.question();
    const fill = h('div', { class: 'fill' });
    fill.animate([{ transform: `scaleX(${state.elapsedMs / 4000})` }, { transform: 'scaleX(1)' }], { duration: state.remainingMs, fill: 'forwards' });
    studio.mood('show');
    stage.replaceChildren(h('div', { class: 'board-card glass' }, questionMeta(), questionTitle(), h('div', { class: 'time-bar' }, fill)));
    setMain(null);
  }

  const answerTiles = (right = null) => h('ol', { class: 'answers' }, state.question.answers.map((answer, index) =>
    h('li', { class: `slab colour-${index} ${sizeClass(answer, 26, 52)} ${right === null ? '' : right === index ? 'is-right' : 'is-wrong'}`, style: { '--i': index } },
      shape(index), h('span', {}, answer), right === index && icon(TICK, 'tick'))));

  function answering() {
    sound.answersOpen();
    const endsAt = performance.now() + state.remainingMs;
    const totalMs = state.question.timeLimit * 1000;
    const seconds = h('strong', {});
    const clock = h('div', { class: 'clock', role: 'timer' }, seconds);
    const answered = h('strong', {});
    const answeredLabel = h('span', {});
    const bulbs = h('div', { class: 'bulbs', 'aria-hidden': 'true' });
    studio.mood('calm');
    const image = state.question.image
      ? h('img', { class: 'picture', src: state.question.image, alt: '', referrerPolicy: 'no-referrer', onerror: () => { image.remove(); stage.classList.remove('has-picture'); } })
      : null;
    stage.classList.toggle('has-picture', Boolean(image));
    stage.replaceChildren(questionMeta(),
      h('div', { class: 'middle' }, clock, h('div', { class: 'centre glass' }, questionTitle(), image), h('div', { class: 'answered' }, answered, answeredLabel, bulbs)),
      answerTiles());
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
      const wanted = Math.min(total, 100);
      while (bulbs.children.length > wanted) bulbs.lastChild.remove();
      while (bulbs.children.length < wanted) bulbs.append(h('i'));
      const across = Math.ceil(Math.sqrt(wanted * 1.4)) || 1;
      bulbs.style.setProperty('--across', across);
      bulbs.style.setProperty('--bulb', Math.min(1.5, 13.4 / across - 0.42));
      [...bulbs.children].forEach((bulb, i) => bulb.classList.toggle('is-lit', i < state.answeredCount));
    };
  }

  function reveal() {
    sound.result();
    const most = Math.max(1, ...state.votes);
    const rightVotes = state.votes[state.rightIndex];
    studio.mood(`answer-${state.rightIndex}`);
    const chart = h('ol', { class: 'votes', 'aria-label': 'Votes for each answer' }, state.votes.map((votes, index) =>
      h('li', { class: `colour-${index} ${index === state.rightIndex ? 'is-right' : 'is-wrong'}` },
        h('strong', {}, String(votes)),
        h('div', { class: 'bar', style: { '--height': votes / most, '--i': index } }),
        h('span', { class: 'foot' }, shape(index), index === state.rightIndex && icon(TICK, 'tick')))));
    chart.append(h('li', { class: 'plinth', 'aria-hidden': 'true' }));
    stage.replaceChildren(questionMeta(h('span', { class: 'tally' }, `${rightVotes} of ${state.players.length} got it right`)), questionTitle(),
      h('div', { class: 'chart' }, chart), answerTiles(state.rightIndex));
    setMain('Next', () => control('next'));
  }

  function leaderboard() {
    sound.leaderboard();
    studio.mood('show');
    const best = Math.max(1, ...state.leaderboard.map((row) => row.score));
    const colours = [3, 1, 0, 2]; // First, second and third match the podium.
    const place = (position) => Math.min(position, 5.4); // Past 5th waits just below the list, faded out.
    const rows = state.leaderboard.map((row) => {
      const score = h('span', { class: 'score' }, number(row.previousScore));
      const rank = h('span', { class: 'rank' }, String(row.previousPosition + 1));
      const el = h('li', {
        class: `colour-${colours[row.position % 4]} ${row.previousPosition >= 5 ? 'is-out' : ''}`,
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
    studio.mood('dark', slot);
    const steps = [2, 1, 3].map((slot) => {
      const player = winners[slot - 1];
      return player && h('li', { class: `step step-${slot} colour-${{ 1: 3, 2: 1, 3: 0 }[slot]}` },
        h('div', { class: 'winner' }, h('strong', { class: sizeClass(player.name, 11, 16) }, player.name), h('span', {}, `${number(player.score)} pts`)),
        h('div', { class: 'block' }, ordinal(player.rank)));
    });
    const podiumView = h('div', { class: 'podium-view' }, slot, h('ol', { class: 'podium' }, steps));
    const columns = state.ranking.length > 26 ? 3 : 2;
    const rankingView = h('div', { class: 'ranking-view', hidden: true },
      h('h1', {}, 'Final ranking'),
      h('div', { class: 'panel glass' }, h('ol', { class: 'ranking', 'data-size': columns === 3 ? 'large' : 'small', style: { '--rows': Math.ceil(state.ranking.length / columns) } }, state.ranking.map((p) =>
        h('li', { class: p.rank <= 3 ? 'is-top' : '' },
          h('span', { class: 'rank' }, String(p.rank)), h('span', { class: 'name' }, p.name), h('span', { class: 'score' }, number(p.score)))))));

    const again = h('select', { 'aria-label': 'Quiz for the next game' }, quizzes().map((quiz) =>
      h('option', { value: quiz.id, selected: quiz.title === state.title }, quiz.title)));
    const swap = h('button', { class: 'button quiet', onclick: () => showRanking(rankingView.hidden) });
    const footer = h('footer', { class: 'finish is-waiting' },
      swap,
      h('button', { class: 'button quiet', onclick: () => download(`quiz-results-${localDate()}.csv`, `\ufeff${resultsCsv(state.ranking)}`, 'text/csv;charset=utf-8') }, 'Download results'),
      again.options.length > 0 && h('div', { class: 'again' }, again,
        h('button', { class: 'button', onclick: () => send('host:again', { quiz: quizzes().find((quiz) => quiz.id === again.value) }) }, 'Play again')));
    function showRanking(visible) {
      rankingView.hidden = !visible;
      podiumView.hidden = visible;
      studio.mood('dark', visible ? null : slot);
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

  const scenes = { lobby, intro, answering, reveal, leaderboard, podium };

  function leaveScene() {
    timers.forEach(clearInterval);
    timers = [];
    scene?.stopConfetti?.();
    if (scene?.phase === 'lobby') sound.stopLobby();
  }

  function update(next) {
    state = next;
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
      stage.classList.remove('has-picture');
      scene = { phaseId: state.phaseId, phase: state.phase };
      scene.refresh = scenes[state.phase]();
      if (!mainButton.disabled && !document.querySelector('dialog[open]')) mainButton.focus({ focusVisible: false });
    }
    scene.refresh?.();
  }

  // Keeps free hosting awake while a game is waiting or paused.
  const keepAwake = setInterval(() => fetch('/healthz').catch(() => {}), 5 * 60 * 1000);

  function close() {
    leaveScene();
    clearInterval(keepAwake);
    document.querySelectorAll('dialog').forEach((box) => box.remove());
    onLeave();
  }
  return { update, close, get code() { return state?.code; } };
}

function localDate() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
}
