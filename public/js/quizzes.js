// Quizzes live in this browser only (localStorage). Export and import move them between browsers.
import { checkQuiz } from './quiz-format.js';
import { sampleQuiz } from './sample-quiz.js';
import { storage } from './ui.js';

const KEY = 'quiz.quizzes';
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');

let quizzes = storage.get(KEY);
if (!Array.isArray(quizzes)) quizzes = [{ id: newId(), ...structuredClone(sampleQuiz) }];

export const listQuizzes = () => quizzes;
export const getQuiz = (id) => quizzes.find((quiz) => quiz.id === id);
/** Returns false if the browser refused to save. */
export const saveQuizzes = () => storage.set(KEY, quizzes);
export function addQuiz({ title, questions }) {
  const quiz = { id: newId(), title, questions };
  quizzes.push(quiz);
  saveQuizzes();
  return quiz;
}
export function deleteQuiz(id) {
  quizzes = quizzes.filter((quiz) => quiz.id !== id);
  saveQuizzes();
}

export const exportText = (list) => JSON.stringify({ quizzes: list.map(({ title, questions }) => ({ title, questions })) }, null, 2);

/** Adds every quiz in an exported file. Throws an Error with a clear message if it is not usable. */
export function importText(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('That file is not a quiz export. Choose a .json file made with Export.'); }
  const list = Array.isArray(data?.quizzes) ? data.quizzes : Array.isArray(data) ? data : [data];
  if (list.length === 0) throw new Error('That file has no quizzes in it.');
  const checked = list.map((item) => {
    const { quiz, errors } = checkQuiz(item);
    // Unfinished quizzes can be imported and fixed in the editor, but not files that are something else.
    if (!quiz.title && quiz.questions.length === 0) throw new Error('That file is not a quiz export. Choose a .json file made with Export.');
    if (errors.some((e) => e.startsWith('Use no more'))) throw new Error(errors.find((e) => e.startsWith('Use no more')));
    return quiz;
  });
  return checked.map(addQuiz);
}
