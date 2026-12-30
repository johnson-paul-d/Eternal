import { randomInt } from 'node:crypto';
import { isInfoSlide } from '../public/js/quiz-format.js';

/** Returns the numbers 0 to n-1 in a random order. */
function shuffled(n, random) {
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = random(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/** Gets a checked quiz ready to play by applying its shuffle settings. Returns a new quiz. */
export function prepareQuiz(source, random = randomInt) {
  const questions = source.questions.map((question) => {
    if (!source.settings.shuffleAnswers || !question.answers.length) return question;
    const order = shuffled(question.answers.length, random);
    const ready = { ...question, answers: order.map((i) => question.answers[i]), correct: order.indexOf(question.correct) };
    if (question.pictures) ready.pictures = order.map((i) => question.pictures[i]);
    return ready;
  });
  if (source.settings.shuffleQuestions) {
    // Slides without answers, such as a welcome, stay where they were put.
    const places = questions.flatMap((question, i) => (isInfoSlide(question) ? [] : [i]));
    const mixed = shuffled(places.length, random).map((i) => questions[places[i]]);
    places.forEach((place, i) => { questions[place] = mixed[i]; });
  }
  return { ...source, questions };
}
