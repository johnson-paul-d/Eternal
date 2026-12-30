// Quizzes live in this browser only. Export and import move them between browsers.
// They are kept in the browser's database (IndexedDB), because pictures soon fill the 5 MB that
// localStorage allows. Quizzes saved there by earlier versions are brought over automatically.
import { checkQuiz, defaultSettings, defaultTheme } from './quiz-format.js';
import { sampleQuiz } from './sample-quiz.js';
import { storage } from './ui.js';

const OLD_KEY = 'quiz.quizzes';
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');

let database = null; // Stays null when the browser has no database to offer, for example in some private windows.
let quizzes = [];

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('eternal-quiz', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('saved');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('The quiz database is busy.'));
  });
}

/** Runs one read or write, and resolves once it is safely finished. */
function use(mode, work) {
  return new Promise((resolve, reject) => {
    const change = database.transaction('saved', mode);
    const request = work(change.objectStore('saved'));
    change.oncomplete = () => resolve(request.result);
    change.onabort = () => reject(change.error);
  });
}

/** Brings a saved quiz up to date: adds newer settings, and drops empty answer slots older versions kept. */
function upgrade(quiz) {
  quiz.theme = { ...defaultTheme(), ...quiz.theme };
  quiz.settings = { ...defaultSettings(), ...quiz.settings };
  for (const question of quiz.questions) {
    question.kind ??= 'choice';
    if (question.kind !== 'choice') continue;
    while (question.answers.length > 2 && !question.answers.at(-1).trim() && question.correct < question.answers.length - 1) question.answers.pop();
  }
  return quiz;
}

/** Reads the saved quizzes. Call once, before anything else here. */
export async function loadQuizzes() {
  let saved;
  try {
    database = await openDatabase();
    saved = await use('readonly', (all) => all.get('quizzes'));
  } catch (error) {
    console.warn('Saving in localStorage instead:', error?.message);
    database = null;
  }
  const moving = !Array.isArray(saved);
  if (moving) saved = storage.get(OLD_KEY);
  quizzes = Array.isArray(saved) ? saved : [{ id: newId(), ...structuredClone(sampleQuiz) }];
  quizzes.forEach(upgrade);
  if (moving) await saveQuizzes(); // The old copy is left alone, as a spare.
}

/** Resolves to false if the browser refused to save, usually because it is full. */
export async function saveQuizzes() {
  if (!database) return storage.set(OLD_KEY, quizzes);
  try {
    await use('readwrite', (all) => all.put(quizzes, 'quizzes'));
    return true;
  } catch {
    return false;
  }
}

export const listQuizzes = () => quizzes;
export const getQuiz = (id) => quizzes.find((quiz) => quiz.id === id);
export function addQuiz(data, afterId) {
  const quiz = upgrade({ id: newId(), ...structuredClone(data) });
  const at = afterId ? quizzes.findIndex(({ id }) => id === afterId) + 1 : quizzes.length;
  quizzes.splice(at, 0, quiz);
  saveQuizzes();
  return quiz;
}
export function copyQuiz(id) {
  const { title, questions, theme, settings } = getQuiz(id);
  // Two open games cannot share a code, so the copy starts without one.
  return addQuiz({ title: `${title} (copy)`.slice(0, 80), questions, theme, settings: { ...settings, code: '' } }, id);
}
export function deleteQuiz(id) {
  quizzes = quizzes.filter((quiz) => quiz.id !== id);
  saveQuizzes();
}

export const exportText = (list) => JSON.stringify({
  quizzes: list.map(({ title, questions, theme, settings }) => ({ title, questions, theme, settings })),
}, null, 2);

/** Adds every quiz in an exported file. Throws an Error with a clear message if it is not usable. */
export function importText(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('That file is not a quiz export. Choose a .json file made with Export.'); }
  const list = Array.isArray(data?.quizzes) ? data.quizzes : Array.isArray(data) ? data : [data];
  if (list.length === 0) throw new Error('That file has no quizzes in it.');
  const checked = list.map((item) => {
    const { quiz, errors } = checkQuiz(item);
    // Unfinished quizzes can be imported and fixed in the builder, but not files that are something else.
    if (!quiz.title && quiz.questions.length === 0) throw new Error('That file is not a quiz export. Choose a .json file made with Export.');
    const tooBig = errors.find((e) => e.startsWith('Use no more') || e.startsWith('The pictures'));
    if (tooBig) throw new Error(tooBig);
    return quiz;
  });
  return checked.map((quiz) => addQuiz(quiz));
}
