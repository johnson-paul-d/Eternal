// Quizzes live in this browser only (localStorage). Export and import move them between browsers.
import { checkQuiz, defaultSettings, defaultTheme } from './quiz-format.js';
import { sampleQuiz } from './sample-quiz.js';
import { storage } from './ui.js';

const KEY = 'quiz.quizzes';
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');

/** Brings a saved quiz up to date: adds newer settings, and drops empty answer slots older versions kept. */
function upgrade(quiz) {
  quiz.theme = { ...defaultTheme(), ...quiz.theme };
  quiz.settings = { ...defaultSettings(), ...quiz.settings };
  for (const question of quiz.questions) {
    while (question.answers.length > 2 && !question.answers.at(-1).trim() && question.correct < question.answers.length - 1) question.answers.pop();
  }
  return quiz;
}

let quizzes = storage.get(KEY);
if (!Array.isArray(quizzes)) quizzes = [{ id: newId(), ...structuredClone(sampleQuiz) }];
quizzes.forEach(upgrade);

export const listQuizzes = () => quizzes;
export const getQuiz = (id) => quizzes.find((quiz) => quiz.id === id);
/** Returns false if the browser refused to save, usually because it is full. */
export const saveQuizzes = () => storage.set(KEY, quizzes);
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
