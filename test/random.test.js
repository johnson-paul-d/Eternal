// Random quizzes, slides and games, checked against rules that must always hold. The same ones every run.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkQuestion, checkQuiz, isInfoSlide } from '../public/js/quiz-format.js';
import { LAYOUTS, applyLayout, customise } from '../public/js/slide-layouts.js';
import { Game } from '../src/game.js';
import { prepareQuiz } from '../src/prepare.js';
import { FakeClock, secretFor } from './helpers.js';

function dice(seed) {
  const roll = () => { seed = (seed * 48_271) % 2_147_483_647; return seed / 2_147_483_647; };
  const upTo = (n) => Math.floor(roll() * n);
  const pick = (list) => list[upTo(list.length)];
  const some = (n, make) => Array.from({ length: upTo(n) }, make);
  return { roll, upTo, pick, some };
}
const PHOTO = `data:image/webp;base64,${'Q'.repeat(40)}`;
const WORDS = ['', 'A', 'Pune', 'Kochi', 'a longer answer with words', '  spaced  ', '<b>x</b>', 'same', 'same'];

function randomQuestion({ upTo, pick, some, roll }) {
  const thing = () => ({
    id: pick(['a1', 'b2', '', 'x!', undefined]), type: pick(['text', 'picture', 'shape', 'answer', 'timer', 'counter', 'odd']),
    x: roll() * 120 - 10, y: roll() * 60 - 5, w: roll() * 50, h: roll() * 30, text: pick(WORDS), image: pick(['', PHOTO, 'javascript:1']), answer: upTo(5), size: roll() * 10, colour: pick(['', '#ff0000', 'red', 5]),
  });
  return {
    kind: pick(['choice', 'choice', 'pictures', 'custom', 'custom', undefined, 'odd']), text: pick(WORDS), answers: some(6, () => pick(WORDS)), pictures: some(6, () => pick(['', PHOTO])),
    colours: pick([undefined, ['#123456', '', '#abcdef']]), correct: upTo(6) - 1, timeLimit: pick([10, 20, 30, 60, 15, '20', undefined]), double: roll() < 0.3, image: pick(['', PHOTO]),
    elements: some(9, thing), background: pick([undefined, { colour: '#101114', image: PHOTO, dim: 30 }]), phoneText: pick(WORDS), fit: pick(['cover', 'contain', 'x']),
  };
}

test('checking a quiz never fails, whatever is in it, and checking it again changes nothing', () => {
  const chance = dice(11);
  const { roll, pick, some } = chance;
  const junk = () => pick([null, undefined, 5, 'x', [], {}, true, NaN, { questions: 5 }]);
  for (let i = 0; i < 1500; i++) {
    const raw = roll() < 0.2 ? junk() : { title: pick(WORDS), questions: roll() < 0.1 ? junk() : some(5, () => (roll() < 0.15 ? junk() : randomQuestion(chance))), theme: junk(), settings: junk() };
    for (const draft of [false, true]) {
      const { quiz, errors } = checkQuiz(raw, { draft });
      assert.deepEqual(checkQuiz(structuredClone(quiz), { draft }).quiz, quiz);
      if (draft || errors.length) continue;
      for (const question of quiz.questions.filter((q) => !isInfoSlide(q))) {
        assert.ok(question.answers.length >= 2 && question.answers[question.correct] !== undefined, 'an accepted question can be answered');
        if (question.kind === 'custom') assert.deepEqual(question.elements.filter(({ type }) => type === 'answer').map(({ answer }) => answer).sort(), question.answers.map((_, n) => n), 'every answer has its tile');
      }
    }
  }
});

test('changing the layout or customising never loses an answer or moves the right one', () => {
  const chance = dice(12);
  for (let i = 0; i < 1500; i++) {
    const { question } = checkQuestion(randomQuestion(chance), { draft: true });
    const right = question.answers[question.correct];
    if (question.kind !== 'custom') {
      if (question.answers.length < 2 || question.answers.length > 4) continue;
      const slide = customise(structuredClone(question));
      assert.deepEqual(slide.answers, question.answers);
      if (right !== undefined) assert.equal(slide.correct, question.correct);
      continue;
    }
    const before = question.answers.filter(Boolean);
    const layout = chance.pick(LAYOUTS);
    applyLayout(question, layout);
    assert.deepEqual(question.elements.filter(({ type }) => type === 'answer').map(({ answer }) => answer).sort(), question.answers.map((_, n) => n));
    assert.deepEqual([question.pictures.length, question.colours.length], [question.answers.length, question.answers.length]);
    if (!layout.answers) continue;
    for (const words of before) assert.ok(question.answers.includes(words), `${layout.name} keeps "${words}"`);
    if (right) assert.equal(question.answers[question.correct], right);
  }
});

test('any game can be finished, never gives an answer away, and scores everyone correctly', () => {
  const chance = dice(13);
  const { roll, upTo, pick } = chance;
  for (let round = 0; round < 250; round++) {
    const questions = [];
    while (questions.length < 1 + upTo(4) || questions.every(isInfoSlide)) {
      const { question, errors } = checkQuestion(randomQuestion(chance));
      if (!errors.length) questions.push(question);
    }
    const { quiz } = checkQuiz({ title: 'Random', questions, settings: { leaderboard: roll() < 0.7, shuffleAnswers: roll() < 0.5, shuffleQuestions: roll() < 0.5 } });
    const clock = new FakeClock();
    let ids = 0;
    const game = new Game({ code: '123456', quiz: prepareQuiz(quiz, upTo), clock, newId: () => `p${++ids}`, onChange() {} });
    const taps = new Map(); // player id -> what they really answered

    const act = (step) => {
      const player = pick([...game.players.values()]);
      const chosen = roll();
      if (chosen < 0.12 || !player) {
        const { player: joined } = game.join(`Player ${step}`, secretFor(step + 1));
        if (joined) taps.set(joined.id, []);
      } else if (chosen < 0.4 && game.phase === 'answering') {
        const isFirst = !player.answers.has(game.index);
        const { choice } = game.answer(player.id, game.questionId, upTo(5));
        if (choice !== undefined && isFirst) taps.get(player.id).push({ index: game.index, question: game.question, choice, ms: player.answers.get(game.index).responseMs });
      } else if (chosen < 0.47) game.setConnected(player.id, roll() < 0.5);
      else if (chosen < 0.49) game.removePlayer(player.id);
      else if (chosen < 0.6) clock.tick(upTo(4000));
      else if (chosen < 0.62) clock.tick(70_000);
      else game.control(pick(['start', 'next', 'next', 'next', 'skip', 'lock', 'unlock']), game.phaseId);
    };
    for (let step = 0; step < 90; step++) {
      act(step);
      game.hostView();
      for (const player of game.players.values()) {
        const view = game.playerView(player);
        if (['lobby', 'intro', 'answering', 'slide'].includes(game.phase)) assert.ok(!('result' in view || 'rightIndex' in view || 'votes' in view), 'nothing is given away early');
        const done = taps.get(player.id).filter(({ index }) => index < game.index || !['intro', 'answering'].includes(game.phase));
        const right = done.filter(({ choice, question }) => choice === question.correct);
        const score = right.reduce((sum, { ms, question }) => sum + Math.round(1000 * (1 - ms / (question.timeLimit * 2000))) * (question.double ? 2 : 1), 0);
        assert.deepEqual([player.score, player.correctCount], [score, right.length]);
      }
    }
    game.control('unlock');
    if (!game.players.size) game.join('Last one', secretFor(999));
    for (let i = 0; i < 60 && game.phase !== 'podium'; i++) {
      if (game.control(game.phase === 'lobby' ? 'start' : 'next', game.phaseId).error) clock.tick(61_000);
    }
    assert.equal(game.phase, 'podium', 'the host can always get to the end');
  }
});
