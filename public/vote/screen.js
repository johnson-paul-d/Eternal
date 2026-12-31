// The big screen of one vote: the lobby, the questions, and the winners. Each step gets a scene that is
// built once, and then updated.
import { confetti } from '/js/confetti.js';
import { sound } from '/js/sound.js';
import { stage as studio } from '/js/stage3d.js';
import { confirmBox, h, logo, markSlot, notice, number, ordinal, plural, sizeClass } from '/js/ui.js';
import { spaced } from './common.js';

const PAUSE = 2000; // between third and second place
const SUSPENSE = 2800; // before the winner
const DRUMS = 1900; // how much of that has a drum roll

/** Runs the big screen inside `root`. Returns { update, close }. */
export function openScreen({ root, ask }) {
  let state = null;
  let refresh = null; // brings the current scene up to date
  let timers = [];
  let stopConfetti = null;
  let busy = false;
  let pressedAt = -Infinity;
  let action = next;

  const later = (ms, fn) => timers.push(setTimeout(fn, Math.max(0, ms)));
  const topLine = h('p', { class: 'join-hint' });
  const muteButton = h('button', { class: 'tool', onclick: () => { sound.setMuted(!sound.muted); paintMute(); } });
  const mainButton = h('button', {
    class: 'button main-action',
    onclick: press,
    onkeydown: (event) => { if (event.repeat) event.preventDefault(); }, // A key that is held down is one press.
  });
  const stage = h('section', { class: 'stage' });
  root.replaceChildren(h('header', { class: 'top-bar' }, logo(), topLine, h('div', { class: 'tools' }, muteButton, h('button', { class: 'tool', onclick: end }, 'End vote')), mainButton), stage);
  function paintMute() {
    muteButton.textContent = sound.muted ? 'Sound off' : 'Sound on';
    muteButton.setAttribute('aria-pressed', String(sound.muted));
  }
  paintMute();

  // ---- The one button ----

  function setMain(label, run = next) {
    mainButton.textContent = label;
    action = run;
  }
  /** A double click is still only one press, and so is a key that is hit twice. */
  function press(event) {
    const now = performance.now();
    if (event.detail > 1 || (event.detail === 0 && now - pressedAt < 400)) return;
    pressedAt = now;
    action();
  }
  async function next() {
    if (busy) return;
    busy = true;
    const reply = await ask('host:next', { code: state.code, step: state.step });
    busy = false;
    if (!reply.ok && !reply.late) notice(reply.error);
  }
  async function end() {
    const message = state.phase === 'starPodium' ? 'End this vote? The results are deleted for good.' : 'End this vote for everyone? All votes are deleted.';
    if (!(await confirmBox(message, 'End vote'))) return;
    const reply = await ask('host:end', { code: state.code });
    if (!reply.ok) notice(reply.error);
  }

  // ---- Before and during the vote ----

  const counter = () => h('p', { class: 'meta' }, `Question ${state.number} of ${state.count}`);
  const question = () => h('h1', { class: `question ${sizeClass(state.question, 60, 120)}` }, state.question);

  function lobby() {
    const address = `${location.host}/vote`;
    const qr = h('img', { class: 'qr', alt: 'QR code to join the vote' });
    ask('host:qr', { url: `${location.origin}/vote?code=${state.code}` }).then((reply) => { if (reply.ok) qr.src = reply.image; });
    const count = h('h2', {});
    const slot = markSlot();
    const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
    stage.replaceChildren(
      h('div', { class: 'ticket glass' },
        h('p', {}, 'Vote at'), h('p', { class: `address ${sizeClass(address, 16, 24)}` }, address),
        h('p', {}, 'Code'), h('p', { class: 'code', 'aria-label': state.code }, [...state.code].map((digit) => h('span', {}, digit))),
        qr),
      h('div', { class: 'crowd' }, slot, h('p', { class: 'quiz-title' }, state.title), count, h('p', { class: 'plan' }, `${plural(state.count, 'question')}. Pick one colleague for each.`)),
      ...(isLocal ? [h('p', { class: 'warning' }, 'Phones cannot open a localhost address. See "Backup" in README.md.')] : []));
    studio.mood('show', slot);
    setMain('Start');
    return () => {
      count.textContent = state.phones ? `${plural(state.phones, 'phone')} joined` : 'Waiting for phones';
      mainButton.disabled = state.phones === 0;
    };
  }

  function voting() {
    sound.question();
    studio.mood('calm');
    const fill = h('div', { class: 'fill' });
    const count = h('p', { role: 'status' });
    stage.replaceChildren(h('div', { class: 'asking' }, counter(), question(), h('div', { class: 'turnout' }, h('div', { class: 'time-bar' }, fill), count)));
    setMain(state.number === state.count ? 'Finish voting' : 'Next question');
    return () => {
      const { voted, phones } = state;
      fill.style.transform = `scaleX(${phones ? voted / phones : 0})`;
      count.textContent = phones > 0 && voted === phones ? `All ${number(phones)} have voted` : `${number(voted)} of ${number(phones)} have voted`;
    };
  }

  function voted() {
    sound.leaderboard();
    const slot = markSlot();
    stage.replaceChildren(h('div', { class: 'asking has-mark' }, slot, h('h1', { class: 'question' }, 'All votes are in'), h('p', { class: 'meta' }, `${plural(state.count, 'question')}, ${plural(state.count, 'winner')}. Let's meet them.`)));
    studio.mood('show', slot);
    setMain('Start the reveal');
  }

  // ---- The winners ----

  function asked() {
    sound.question();
    studio.mood('show');
    stage.replaceChildren(h('div', { class: 'asking' }, counter(), question()));
    setMain('Reveal');
  }

  function star() {
    sound.question();
    const slot = markSlot();
    stage.replaceChildren(h('div', { class: 'asking has-mark' }, slot, h('p', { class: 'meta' }, 'One last award'), h('h1', { class: 'question' }, 'Star of the night'), h('p', { class: 'meta' }, `The most votes across all ${plural(state.count, 'question')}`)));
    studio.mood('show', slot);
    setMain('Reveal');
  }

  function podium() {
    studio.mood('podium');
    const isStar = state.phase === 'starPodium';
    const title = isStar ? 'Star of the night' : state.question;
    const heading = h('h1', { class: `award ${sizeClass(title, 60, 120)}` }, title);
    const goOn = () => {
      if (isStar) setMain('End vote', end);
      else setMain(state.number === state.count ? 'One last award' : 'Next winner');
    };
    const places = state.podium;
    if (!places.length) {
      stage.replaceChildren(h('div', { class: 'reveal' }, heading, h('p', { class: 'nobody' }, 'Nobody voted on this one.')));
      goOn();
      return;
    }

    const votes = ({ votes: count, names, more }) => `${plural(count, 'vote')}${names.length + more > 1 ? ' each' : ''}`;
    const [first] = places;
    const crowdSize = first.names.length > 8 ? 'many' : first.names.length > 3 ? 'some' : String(first.names.length);
    const champion = h('div', { class: 'champion', 'data-names': crowdSize },
      h('p', { class: 'who' }, first.names.map((name) => h('strong', { class: sizeClass(name, 20, 28) }, name))), h('p', { class: 'tally' }, votes(first)));
    const steps = new Map(places.map((entry) => [entry.place, h('li', { class: `step step-${entry.place}` },
      entry.place > 1 && h('div', { class: 'winner' },
        entry.names.map((name) => h('strong', { class: sizeClass(name, 15, 24) }, name)), entry.more > 0 && h('em', {}, `and ${entry.more} more`), h('span', {}, votes(entry))),
      h('div', { class: 'block' }, h('b', {}, ordinal(entry.place))))]));
    // The winner stands in the middle, so an empty place keeps its space.
    const row = places.length === 1 ? [steps.get(1)] : [2, 1, 3].map((place) => steps.get(place) ?? h('li', { class: 'step' }));
    stage.replaceChildren(h('div', { class: 'reveal' }, heading, champion, h('ol', { class: 'podium' }, row)));

    const show = (place, isLive) => {
      steps.get(place).classList.add('is-shown');
      if (place === 1) { champion.classList.add('is-shown'); goOn(); }
      if (!isLive) return; // It was already on the screen before a refresh.
      sound.place(place);
      if (place === 1) stopConfetti = confetti();
    };
    setMain('Show the winner', () => {
      timers.splice(0).forEach(clearTimeout);
      for (const place of [3, 2, 1]) if (steps.has(place)) show(place, place === 1);
    });
    let at = 800 - PAUSE - state.elapsedMs;
    for (const { place } of [...places].reverse()) {
      at += place === 1 ? SUSPENSE : PAUSE;
      if (at <= 0) show(place, false);
      else later(at, () => show(place, true));
      if (place === 1 && at > 0) later(at - DRUMS, () => sound.drumroll(Math.min(at, DRUMS) / 1000 - 0.1));
    }
  }

  // ---- Showing the right scene ----

  const scenes = { lobby, voting, voted, question: asked, podium, star, starPodium: podium };

  function update(nextState) {
    const isNew = nextState.step !== state?.step;
    state = nextState;
    if (isNew) {
      timers.splice(0).forEach(clearTimeout);
      stopConfetti?.();
      stopConfetti = null;
      mainButton.disabled = false;
      root.className = `live phase-${state.phase === 'lobby' ? 'lobby' : 'vote'}`;
      if (state.phase === 'voting') topLine.replaceChildren('Vote at ', h('strong', {}, `${location.host}/vote`), ' with ', h('strong', {}, spaced(state.code)));
      else topLine.replaceChildren(h('strong', {}, state.phase === 'lobby' ? '' : state.title));
      refresh = scenes[state.phase]();
    }
    refresh?.();
  }

  return {
    update,
    close() {
      timers.splice(0).forEach(clearTimeout);
      stopConfetti?.();
    },
  };
}
