// Keeps the quizzes in this browser and the ones saved online the same, so they are there wherever
// the host signs in. Every change is kept in the browser first and sent a moment later. If that does
// not work, it is tried again until it does.
import { asQuiz, mergeQuizzes, newId, setApart, takeOver } from './merge.js';
import { linkOf } from './picture-links.js';
import { checkQuiz, imagesIn, mapImages } from './quiz-format.js';
import { getQuiz, listQuizzes, replaceQuizzes, storeQuizzes, watchQuizzes } from './quizzes.js';
import { sampleQuiz } from './sample-quiz.js';
import { sendQuiz } from './send-quiz.js';
import { storage } from './ui.js';

const AFTER_A_CHANGE = 1000;
const TRY_AGAIN = 15_000;
const SAVING = 'Saving';
const NO_ANSWER = 'The server does not answer right now.';
const DELETED = 'quiz.deleted'; // ids whose deletion the server has not confirmed yet
const BROWSER = 'quiz.browser'; // tells this browser's own changes from those made elsewhere
const PLACE = 'quiz.library'; // which online storage the quizzes here were saved in

/** A text that is the same for the same quiz, whichever way its pictures are kept. */
async function describe(source) {
  const { quiz } = checkQuiz(source, { draft: true });
  const links = new Map(await Promise.all([...new Set(quiz.questions.flatMap(imagesIn))].map(async (image) => [image, await linkOf(image)])));
  return JSON.stringify({ ...quiz, questions: quiz.questions.map((question) => mapImages(question, (image) => links.get(image))) });
}

/**
 * onList() is called when quizzes came, went or changed. onQuiz(quiz, what) is about one of them:
 * 'changed' or 'gone' on another computer, 'apart' if both sides changed it, or 'lost' if some of its
 * photos do not exist any more. onStatus() is called when saving starts, ends or fails.
 */
export function openOnline({ ask, onList, onQuiz, onStatus }) {
  let mode = 'unknown'; // then 'on', or 'off' if this server has no online storage
  let problem = ''; // why saving online does not work right now
  let syncing = null;
  let missed = []; // heard while comparing
  let retry;
  const timers = new Map(); // quiz -> when to send it
  const sending = new Map(); // quiz -> how far that is
  const again = new Set(); // quizzes that should be sent once more right after
  const edits = new WeakMap(); // quiz -> number of changes, to notice one made while sending
  const by = storage.get(BROWSER) ?? newId();
  storage.set(BROWSER, by);
  const deleted = () => storage.get(DELETED) ?? [];
  const waiting = () => listQuizzes().filter((quiz) => quiz.unsaved);

  // ---- Sending ----

  function later(quiz, ms) {
    clearTimeout(timers.get(quiz));
    timers.set(quiz, setTimeout(send, ms, quiz));
  }

  async function send(quiz) {
    clearTimeout(timers.get(quiz));
    timers.delete(quiz);
    if (mode !== 'on' || !quiz.unsaved || getQuiz(quiz.id) !== quiz) return;
    if (sending.has(quiz)) { again.add(quiz); return; }
    sending.set(quiz, SAVING);
    onStatus();
    const edit = edits.get(quiz);
    const reply = await sendQuiz(ask, 'host:keep', quiz, {
      draft: true,
      wait: 45_000,
      extra: { id: quiz.id, created: quiz.created, base: quiz.version, by },
      onProgress(done, total) { sending.set(quiz, `Saving photo ${Math.min(done + 1, total)} of ${total}`); onStatus(); },
    });
    sending.delete(quiz);
    if (getQuiz(quiz.id) !== quiz) { forget(quiz.id); return; } // Deleted in the meantime.
    if (reply.ok) {
      problem = '';
      quiz.version = reply.version;
      if (edits.get(quiz) === edit) delete quiz.unsaved;
      if (reply.lost.length) quiz.questions = quiz.questions.map((question) => mapImages(question, (image) => (reply.lost.includes(image) ? '' : image)));
      storeQuizzes();
      if (reply.lost.length) { onList(); onQuiz(quiz, 'lost', reply.lost.length); }
    } else if (reply.conflict) {
      const theirs = asQuiz(reply.conflict);
      setApart(quiz);
      const list = [...listQuizzes()];
      list.splice(list.indexOf(quiz), 0, theirs);
      replaceQuizzes(list);
      onList();
      onQuiz(quiz, 'apart');
    } else if (!reply.signedOut) problem = reply.offline ? NO_ANSWER : reply.error;
    // Without a sign-in there is no point in trying. Signing in again compares everything anyway.
    const soon = again.delete(quiz) || reply.ok || reply.conflict;
    if (quiz.unsaved && (soon || !reply.signedOut)) later(quiz, soon ? 0 : TRY_AGAIN);
    onStatus();
  }

  async function forget(id) {
    storage.set(DELETED, [...new Set([...deleted(), id])]);
    if (mode !== 'on') return;
    const reply = await ask('host:forget', { id }, 45_000);
    if (reply.ok) storage.set(DELETED, deleted().filter((other) => other !== id));
  }

  watchQuizzes({
    changed(quiz) {
      edits.set(quiz, (edits.get(quiz) ?? 0) + 1);
      later(quiz, AFTER_A_CHANGE);
    },
    deleted: forget,
  });

  // ---- Comparing with the server ----

  /** Fetches the quizzes saved online and brings both sides together. Call after signing in or reconnecting. */
  const sync = () => (syncing ??= compare().finally(() => { syncing = null; }));
  async function compare() {
    clearTimeout(retry);
    const reply = await ask('host:library', {}, 30_000);
    if (reply.off) { mode = 'off'; problem = ''; onStatus(); return; }
    if (!reply.ok) {
      if (!reply.signedOut) problem = reply.offline ? NO_ANSWER : reply.error;
      if (!reply.signedOut) retry = setTimeout(sync, TRY_AGAIN * 2);
      onStatus();
      return;
    }
    const prints = new Map();
    for (const quiz of [...listQuizzes(), ...reply.quizzes.map((entry) => entry.quiz), sampleQuiz]) prints.set(quiz, await describe(quiz));
    const { list, changed, gone, apart } = mergeQuizzes({
      here: listQuizzes(), online: reply.quizzes, deleted: deleted(), by, printOf: (quiz) => prints.get(quiz), sample: prints.get(sampleQuiz),
      isNewPlace: storage.get(PLACE) !== reply.library,
    });
    storage.set(PLACE, reply.library);
    mode = 'on';
    problem = '';
    replaceQuizzes(list);
    onList();
    for (const [quizzes, what] of [[changed, 'changed'], [gone, 'gone'], [apart, 'apart']]) quizzes.forEach((quiz) => onQuiz(quiz, what));
    deleted().forEach(forget);
    missed.splice(0).forEach(heard);
    waiting().forEach(send);
    onStatus();
  }

  /** The server passes on what was changed on another computer. */
  function heard(change) {
    if (syncing && mode !== 'on') missed.push(change);
    if (mode !== 'on') return;
    const quiz = getQuiz(change.id);
    if (change.gone) {
      if (!quiz || quiz.unsaved) return; // Changed here since, so it stays and is saved again.
      replaceQuizzes(listQuizzes().filter((other) => other !== quiz));
      onQuiz(quiz, 'gone');
    } else if (!quiz) {
      if (deleted().includes(change.id)) return;
      replaceQuizzes([...listQuizzes(), asQuiz(change)].sort((a, b) => a.created - b.created));
    } else {
      if (quiz.version === change.version || quiz.unsaved) return; // Sending ours finds out that both changed.
      takeOver(quiz, change);
      storeQuizzes();
      onQuiz(quiz, 'changed');
    }
    onList();
  }

  // Leaving the page right after a change: send it now, and let the browser ask first if photos still have to go.
  const sendAll = () => [...timers.keys()].forEach(send);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') sendAll(); });
  window.addEventListener('beforeunload', (event) => {
    const busy = timers.size > 0 || [...sending.values()].some((text) => text !== SAVING);
    sendAll();
    if (mode === 'on' && !problem && busy) event.preventDefault();
  });

  return {
    sync,
    heard,
    get isOff() { return mode === 'off'; },
    get isLooking() { return mode === 'unknown' && !problem; },
    get problem() { return mode === 'off' ? '' : problem; },
    get unsaved() { return mode === 'on' ? waiting().length : 0; },
    /** What to say about one quiz: { text, bad }. */
    status(quiz) {
      if (mode === 'on' && quiz.version && !quiz.unsaved) return { text: 'Saved online' };
      if (problem) return { text: `Saved in this browser only. ${problem}`, bad: true };
      if (mode !== 'on') return { text: 'Saved in this browser' };
      return { text: sending.get(quiz) ?? SAVING };
    },
    /** Signing out. Quizzes that are safe online leave this browser, so nobody can read the answers here. */
    async leave() {
      sendAll();
      for (let i = 0; i < 40 && mode === 'on' && !problem && waiting().length; i++) await new Promise((resolve) => setTimeout(resolve, 100));
      if (mode === 'on') await replaceQuizzes(waiting());
      mode = 'unknown';
      await ask('host:logout', {}, 2000);
    },
  };
}
