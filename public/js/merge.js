// Brings the quizzes in this browser and the ones saved online together. Nothing that somebody made
// is ever lost: if both sides changed, both versions stay.

export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');

/** A quiz that came from the online storage, in the form the rest of the app uses. */
export const asQuiz = ({ id, created, version, quiz }) => ({ id, created, version, ...structuredClone(quiz) });

/** Puts the online version into a quiz that is already here. It stays the same object, because the builder may have it open. */
export function takeOver(quiz, entry) {
  delete quiz.unsaved;
  return Object.assign(quiz, asQuiz(entry));
}

/** Turns a quiz into one of its own, beside the version that somebody else made. */
export function setApart(quiz) {
  delete quiz.version;
  return Object.assign(quiz, {
    id: newId(),
    created: quiz.created + 1,
    title: `${quiz.title.slice(0, 67)} (my version)`,
    settings: { ...quiz.settings, code: '' }, // Two open games cannot share a code.
    unsaved: true,
  });
}

/**
 * here: the quizzes in this browser. `version` is the online version each one came from, and `unsaved`
 * means it was changed since. online: what the server sent. deleted: ids deleted here. by: this browser.
 * printOf(quiz) gives a text that is the same for the same quiz. isNewPlace: the online storage is not
 * the one these quizzes were saved in before, so what is missing there was not deleted by anyone.
 * Returns { list, changed, gone, apart }: the new list, and which quizzes were replaced, removed or set
 * apart on the way.
 */
export function mergeQuizzes({ here, online, deleted = [], by, printOf, sample, isNewPlace = false }) {
  if (isNewPlace) for (const quiz of here) delete quiz.version;
  const there = new Map(online.filter(({ id }) => !deleted.includes(id)).map((entry) => [entry.id, entry]));
  const prints = new Set([...there.values()].map(({ quiz }) => printOf(quiz)));
  const result = { list: [], changed: [], gone: [], apart: [] };

  for (const quiz of here) {
    const entry = there.get(quiz.id);
    there.delete(quiz.id);
    if (!entry) {
      const print = printOf(quiz);
      // It was online before and is not any more, so somebody deleted it.
      const removed = quiz.version && !quiz.unsaved;
      // It was never online, but the same quiz is, for example after Export and Import. The example
      // quiz that every new browser starts with is not needed either once there are others.
      const extra = !quiz.version && (prints.has(print) || (print === sample && online.length > 0));
      if (removed || extra) { result.gone.push(quiz); continue; }
      quiz.unsaved = true;
      result.list.push(quiz);
    } else if (entry.version === quiz.version || (quiz.unsaved && entry.by === by)) {
      result.list.push(quiz); // Up to date, or changed here only.
    } else if (!quiz.unsaved || printOf(quiz) === printOf(entry.quiz)) {
      result.changed.push(takeOver(quiz, entry));
      result.list.push(quiz);
    } else {
      result.apart.push(setApart(quiz));
      result.list.push(asQuiz(entry), quiz);
    }
  }
  result.list.push(...[...there.values()].map(asQuiz));
  result.list.sort((a, b) => a.created - b.created);
  return result;
}
