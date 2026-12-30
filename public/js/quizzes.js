// The list of quizzes. This browser always keeps a copy, and online.js keeps the list the same on
// every computer. The copy is in the browser's database (IndexedDB), because pictures soon fill the
// 5 MB that localStorage allows. Quizzes saved there by earlier versions are brought over automatically.
import { newId } from './merge.js';
import { pictureFrom } from './picture-links.js';
import { checkQuiz, defaultSettings, defaultTheme, imagesIn, mapImages } from './quiz-format.js';
import { sampleQuiz } from './sample-quiz.js';
import { storage } from './ui.js';

const OLD_KEY = 'quiz.quizzes';

let database = null; // Stays null when the browser has no database to offer, for example in some private windows.
let quizzes = [];
let watcher = null; // online.js, which hears about every change
export const watchQuizzes = (next) => { watcher = next; };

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
  quizzes.forEach((quiz, i) => { upgrade(quiz).created ??= Date.now() - quizzes.length + i; }); // Keeps their order.
  if (moving) await storeQuizzes(); // The old copy is left alone, as a spare.
}

/** Writes the list to this browser. Resolves to false if it refused, usually because it is full. */
export async function storeQuizzes() {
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
/** Takes over a whole new list, after comparing it with the quizzes online. */
export function replaceQuizzes(list) {
  quizzes = list;
  return storeQuizzes();
}
/** Call after changing a quiz. Resolves to false if this browser has no room for it. */
export function keepQuiz(quiz) {
  quiz.unsaved = true; // The newest version is not online yet.
  watcher?.changed(quiz);
  return storeQuizzes();
}
export function addQuiz(data, after) {
  const quiz = upgrade({ id: newId(), created: after ? after.created + 1 : Date.now(), ...structuredClone(data) });
  quizzes.splice(after ? quizzes.indexOf(after) + 1 : quizzes.length, 0, quiz);
  keepQuiz(quiz);
  return quiz;
}
export function copyQuiz(id) {
  const original = getQuiz(id);
  const { title, questions, theme, settings } = original;
  // Two open games cannot share a code, so the copy starts without one.
  return addQuiz({ title: `${title} (copy)`.slice(0, 80), questions, theme, settings: { ...settings, code: '' } }, original);
}
export function deleteQuiz(id) {
  quizzes = quizzes.filter((quiz) => quiz.id !== id);
  watcher?.deleted(id);
  storeQuizzes();
}

/** The contents of an export file. All pictures are inside, so the file is complete on its own. */
export async function exportText(list) {
  const links = [...new Set(list.flatMap(({ questions }) => questions.flatMap(imagesIn)))].filter((image) => image.startsWith('/picture/'));
  let pictures;
  try {
    pictures = new Map(await Promise.all(links.map(async (link) => [link, await pictureFrom(link)])));
  } catch { throw new Error('Some pictures could not be loaded, so nothing was exported. Try again in a moment.'); }
  const inside = (question) => mapImages(question, (image) => (pictures.has(image) ? pictures.get(image) ?? '' : image));
  return JSON.stringify({
    quizzes: list.map(({ title, questions, theme, settings }) => ({ title, questions: questions.map(inside), theme, settings })),
  }, null, 2);
}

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
