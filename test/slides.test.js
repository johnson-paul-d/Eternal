import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkQuestion, checkQuiz, imagesIn, isInfoSlide, mapImages, newQuestion } from '../public/js/quiz-format.js';
import { prepareQuiz } from '../src/prepare.js';
import { makeGame, makeQuiz } from './helpers.js';

const photo = (n) => `data:image/webp;base64,${'Q'.repeat(40 + n)}`;
const say = (text, more) => ({ type: 'text', text, size: 3, ...more });
const info = (text = 'Welcome') => ({ ...newQuestion('custom'), elements: [say(text)] });
const tiles = (n) => Array.from({ length: n }, (_, answer) => ({ type: 'answer', answer, x: 5, y: 5 + answer * 9, w: 40, h: 8 }));

test('picture answers: every answer needs a picture, captions are optional, empty slots are dropped', () => {
  const base = { kind: 'pictures', text: 'Which is ours?', timeLimit: 20 };
  const good = checkQuestion({ ...base, answers: ['', 'Old', '', ''], pictures: [photo(1), photo(2), '', photo(4)], correct: 3, image: photo(9) });
  assert.deepEqual(good.errors, []);
  assert.deepEqual(good.question.answers, ['', 'Old', '']);
  assert.deepEqual(good.question.pictures, [photo(1), photo(2), photo(4)]);
  assert.equal(good.question.correct, 2, 'the right answer follows when an empty slot is dropped');
  assert.equal(good.question.image, '', 'there is no centre picture in this template');
  const problems = (change) => checkQuestion({ ...base, answers: ['', ''], pictures: [photo(1), photo(2)], correct: 0, ...change }).errors;
  assert.deepEqual(problems({}), []);
  assert.deepEqual(problems({ answers: ['', 'Only words'], pictures: [photo(1), ''] }), ['Add a picture to every answer.']);
  assert.deepEqual(problems({ pictures: [photo(1), ''] }), ['Add at least 2 pictures.']);
  assert.match(problems({ pictures: [photo(1), 'http://example.com/a.png'] })[0], /https/);
  assert.match(problems({ pictures: [photo(1), 'javascript:alert(1)'] })[0], /https/);
});

test('custom slides: nothing on it, one answer, or a blank answer gets a clear message', () => {
  const problems = (change) => checkQuestion({ ...newQuestion('custom'), ...change }).errors;
  assert.deepEqual(problems({}), ['This slide is empty. Add something to it, or delete it.']);
  assert.deepEqual(problems({ elements: [say('Hello')] }), []);
  assert.deepEqual(problems({ background: { image: photo(1) } }), []);
  assert.deepEqual(problems({ elements: tiles(1), answers: ['A'], correct: 0 }), ['Add one more answer, or remove the one you have.']);
  assert.deepEqual(problems({ elements: tiles(2), answers: ['A', ''], correct: 0 }), ['Write something in every answer, or remove it.']);
  assert.deepEqual(problems({ elements: tiles(2), answers: ['A', ''], pictures: ['', photo(1)], correct: 0 }), []);
  assert.deepEqual(problems({ elements: Array(41).fill(say('x')) }), ['Use no more than 40 things on one slide.']);
});

test('custom slides: phones get the largest text, unless the host wrote something else', () => {
  const slide = { ...newQuestion('custom'), elements: [say('small', { size: 2 }), say('Which  year\nwas it?', { size: 6 })] };
  assert.equal(checkQuestion(slide).question.text, 'Which year was it?');
  assert.equal(checkQuestion({ ...slide, phoneText: 'Pick the year' }).question.text, 'Pick the year');
  const again = checkQuestion(checkQuestion(slide).question).question;
  assert.equal(again.phoneText, '', 'an export and import does not freeze the automatic text');
});

test('custom slides: values from an imported file are cleaned, not trusted', () => {
  const { question } = checkQuestion({
    ...newQuestion('custom'),
    elements: [
      { type: 'text', id: '"><script>', text: 'Hi', size: 9e9, weight: 'url(x)', align: 'x;y', font: '../a', colour: 'red;background:url(x)', x: 'NaN', w: -5, turn: 9999, onclick: 'alert(1)' },
      { type: 'script', text: 'no' }, null, 'junk', { type: 'timer' }, { type: 'timer' },
      { type: 'answer', answer: 7 }, { type: 'answer', answer: '0' },
      { type: 'shape', shape: 'star', opacity: 0 },
    ],
    background: { colour: 'expression(1)', dim: 400 },
  });
  const [words, timer, shape, ...rest] = question.elements;
  assert.deepEqual(rest, []);
  assert.deepEqual([words.id, words.size, words.weight, words.align, words.font, words.colour, words.x, words.w, words.turn, words.onclick],
    ['item0', 20, 400, 'left', 'modern', '', 10, 0.5, 180, undefined]);
  assert.equal(timer.type, 'timer');
  assert.deepEqual([shape.shape, shape.opacity], ['rectangle', 5]);
  assert.deepEqual(question.background, { colour: '', image: '', dim: 90 });
  assert.ok(isInfoSlide(question));
});

test('custom slides: removed answers leave no gaps, and tiles, colours and the right answer follow', () => {
  const [a, , c, d] = tiles(4);
  const { question, errors } = checkQuestion({
    ...newQuestion('custom'), elements: [d, a, c], answers: ['A', 'B', 'C', 'D'], colours: ['#000001', '#000002', '#000003', ''], correct: 3,
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(question.answers, ['A', 'C', 'D']);
  assert.deepEqual(question.colours, ['#000001', '#000003', '']);
  assert.equal(question.answers[question.correct], 'D');
  assert.deepEqual(question.elements.map((item) => question.answers[item.answer]), ['D', 'A', 'C']);
});

test('a quiz needs at least one question that can be answered', () => {
  assert.deepEqual(checkQuiz(makeQuiz([info(), info('Thanks')])).errors, ['Add at least 1 question with answers.']);
  assert.deepEqual(checkQuiz(makeQuiz([info(), {}, info('Thanks')])).errors, []);
  assert.match(checkQuiz(makeQuiz([{}, newQuestion('custom')])).errors[0], /^Slide 2: This slide is empty/);
});

test('slides in a game: they wait for Next, are not counted, and cannot be answered', () => {
  const { game, clock, join, go, answerAfter } = makeGame([info(), {}, info('Half way'), { correct: 1 }, info('Thanks')]);
  const ana = join('Ana').player;
  go('start');
  assert.equal(game.phase, 'slide');
  assert.equal(game.playerView(ana).question.answers, undefined);
  assert.ok(game.answer(ana.id, game.questionId, 0).error);
  assert.equal(game.hostView().question.elements[0].text, 'Welcome');
  assert.equal(game.playerView(ana).question.elements, undefined, 'phones only get the words');
  clock.tick(10 * 60_000);
  assert.equal(game.phase, 'slide', 'a slide stays until the host moves on');
  go('next'); clock.tick(4000);
  assert.deepEqual([game.phase, game.hostView().questionNumber, game.hostView().questionCount], ['answering', 1, 2]);
  answerAfter(0, ana, 0); go('next');
  assert.equal(game.phase, 'leaderboard');
  const seen = game.phaseId;
  go('next');
  assert.equal(game.phase, 'slide');
  assert.ok(game.control('next', seen).error, 'a double click cannot jump over a slide');
  go('next'); clock.tick(4000);
  assert.equal(game.hostView().questionNumber, 2);
  answerAfter(0, ana, 1); go('next');
  assert.equal(game.phase, 'slide', 'no leaderboard after the last question, even with a slide to come');
  go('next');
  assert.equal(game.phase, 'podium');
  const [row] = game.hostView().ranking;
  assert.deepEqual([row.score, row.points, game.playerView(ana).questionCount], [2000, [1000, 1000], 2]);
});

test('slides in a game: someone who joins during a slide has missed nothing they could answer', () => {
  const { game, clock, join, go, answerAfter } = makeGame([info(), {}]);
  join('Ana');
  go('start');
  const ben = join('Ben').player;
  go('next'); clock.tick(4000);
  answerAfter(1000, ben, 0);
  assert.equal(ben.answers.size, 1);
});

test('every picture on every kind of question is found and replaced, and the original is left alone', () => {
  const { quiz } = checkQuiz(makeQuiz([
    { image: photo(5) },
    { kind: 'pictures', answers: ['', ''], pictures: [photo(1), photo(2)] },
    { ...newQuestion('custom'), background: { image: photo(1) }, elements: [{ type: 'picture', image: photo(3) }, say('Hi'), ...tiles(2)], answers: ['A', ''], pictures: ['', photo(4)], correct: 0 },
  ]));
  assert.deepEqual(quiz.questions.flatMap(imagesIn), [5, 1, 2, 4, 3, 1].map(photo));
  const changed = quiz.questions.map((question) => mapImages(question, (image) => `https://x.test/${image.length}`));
  assert.doesNotMatch(JSON.stringify(changed), /base64/);
  assert.equal(changed[1].pictures[0], changed[2].background.image);
  assert.equal(changed[2].pictures[0], '', 'answers without a picture stay without');
  assert.match(quiz.questions[1].pictures[0], /base64/);
});

test('shuffling: pictures follow their answers, and slides stay where they were put', () => {
  const { quiz } = checkQuiz({
    ...makeQuiz([info('First'), { text: 'P', kind: 'pictures', answers: ['a', 'b', 'c'], pictures: ['https://x.test/a', 'https://x.test/b', 'https://x.test/c'], correct: 1 }, { text: 'Q' }, info('Middle'), { text: 'R' }]),
    settings: { shuffleQuestions: true, shuffleAnswers: true },
  });
  const orders = new Set();
  for (let i = 0; i < 60; i++) {
    const { questions } = prepareQuiz(quiz);
    assert.deepEqual([questions[0].text, questions[3].text], ['First', 'Middle']);
    const p = questions.find((q) => q.text === 'P');
    p.answers.forEach((words, n) => assert.equal(p.pictures[n], `https://x.test/${words}`));
    assert.equal(p.answers[p.correct], 'b');
    orders.add(questions.map((q) => q.text).join() + p.answers.join(''));
  }
  assert.ok(orders.size > 8, 'the order really changes');
});
