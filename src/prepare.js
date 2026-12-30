import { randomBytes, randomInt } from 'node:crypto';

/** Returns the numbers 0 to n-1 in a random order. */
function shuffled(n, random) {
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = random(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/**
 * Gets a checked quiz ready to play: applies the shuffle settings, and moves uploaded pictures out
 * of the quiz so they are fetched once instead of being sent with every update.
 * Returns { quiz, pictures } where pictures maps an unguessable key to { type, data }.
 */
export function prepareQuiz(source, random = randomInt) {
  const pictures = new Map();
  let questions = source.questions.map((question) => {
    let { answers, correct, image } = question;
    if (source.settings.shuffleAnswers) {
      const order = shuffled(answers.length, random);
      answers = order.map((i) => question.answers[i]);
      correct = order.indexOf(question.correct);
    }
    if (image.startsWith('data:')) {
      const [, type, data] = image.match(/^data:(image\/[a-z]+);base64,(.*)$/);
      const key = randomBytes(16).toString('hex');
      pictures.set(key, { type, data: Buffer.from(data, 'base64') });
      image = `/picture/${key}`;
    }
    return { ...question, answers, correct, image };
  });
  if (source.settings.shuffleQuestions) questions = shuffled(questions.length, random).map((i) => questions[i]);
  return { quiz: { ...source, questions }, pictures };
}
