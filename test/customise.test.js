import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { checkQuiz } from '../public/js/quiz-format.js';
import { prepareQuiz } from '../src/prepare.js';
import { makeGame, makeQuiz, secretFor, startServer } from './helpers.js';

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
let server;
before(async () => { server = await startServer(); });
after(() => server.stop());

test('quizzes from older versions get default theme and settings', () => {
  const { quiz, errors } = checkQuiz(makeQuiz([{}]));
  assert.deepEqual(errors, []);
  assert.deepEqual(quiz.theme, { preset: 'onyx', accent: '' });
  assert.equal(quiz.settings.readingSeconds, 4);
  assert.equal(quiz.settings.leaderboard, true);
});

test('bad themes, settings and pictures are cleaned or refused', () => {
  const { quiz } = checkQuiz({ ...makeQuiz([{}]), theme: { preset: 'x"><script>', accent: 'red;}' }, settings: { readingSeconds: 999, leaderboard: 'no' } });
  assert.deepEqual(quiz.theme, { preset: 'onyx', accent: '' });
  assert.equal(quiz.settings.readingSeconds, 4);
  for (const code of ['12345', '1234567', 'abcdef']) assert.match(checkQuiz({ ...makeQuiz([{}]), settings: { code } }).errors[0], /6 digits/);
  assert.equal(checkQuiz(makeQuiz([{ image: PIXEL }])).errors.length, 0);
  for (const image of ['data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html;base64,PGI+', `data:image/png;base64,${'A'.repeat(700_001)}`]) {
    assert.equal(checkQuiz(makeQuiz([{ image }])).errors.length, 1, image.slice(0, 30));
  }
});

test('shuffling keeps every question and follows the right answer', () => {
  const { quiz } = checkQuiz({ ...makeQuiz([{ correct: 0 }, { correct: 3 }, { correct: 1 }]), settings: { shuffleQuestions: true, shuffleAnswers: true } });
  const right = (q) => `${q.text}: ${q.answers[q.correct]}`;
  const orders = new Set();
  for (let i = 0; i < 40; i++) {
    const ready = prepareQuiz(quiz).quiz;
    assert.deepEqual(ready.questions.map(right).sort(), ['Question 1: A', 'Question 2: D', 'Question 3: B']);
    orders.add(ready.questions.map((q) => q.text + q.answers.join('')).join());
  }
  assert.ok(orders.size > 10, 'the order really changes');
});

test('reading time and the leaderboard setting change how a game runs', () => {
  const { game, clock, join, go } = makeGame([{}, {}]);
  game.quiz.settings = { readingSeconds: 8, leaderboard: false };
  join('Ana');
  go('start');
  clock.tick(7999);
  assert.equal(game.phase, 'intro');
  clock.tick(1);
  assert.equal(game.phase, 'answering');
  go('skip');
  go('next');
  assert.equal(game.phase, 'intro', 'goes straight to the next question');
  clock.tick(8000);
  go('skip');
  go('next');
  assert.equal(game.phase, 'podium');
});

test('the host can choose a code, change it, and generate a random one until people join', async () => {
  const quiz = { ...makeQuiz([{}]), settings: { code: '202700' } };
  const { socket: host, code } = await server.host(quiz);
  assert.equal(code, '202700');
  const second = await host.ask('host:create', { quiz });
  assert.match(second.error, /202700 is already in use/);
  const changed = await host.ask('host:recode', { code, wanted: '123 123' });
  assert.equal(changed.state.code, '123123');
  assert.match((await host.ask('host:recode', { code: '123123', wanted: '12' })).error, /6 digits/);
  const random = (await host.ask('host:recode', { code: '123123' })).state.code;
  assert.match(random, /^\d{6}$/);
  const ana = await server.client();
  assert.equal((await ana.ask('player:join', { code: '123123', name: 'Ana', secret: secretFor(1) })).ok, false, 'the old code stops working');
  assert.equal((await ana.ask('player:join', { code: random, name: 'Ana', secret: secretFor(1) })).ok, true);
  assert.ok(host.log.some((m) => m.event === 'state' && m.args[0].players.length === 1), 'the host still gets updates');
  assert.match((await host.ask('host:recode', { code: random })).error, /already joined/);
  assert.match((await ana.ask('host:recode', { code: random })).error, /Sign in/);
});

test('uploaded pictures are served by link and never sent inside updates', async () => {
  const { socket: host, code } = await server.host(makeQuiz([{ image: PIXEL }]));
  const ana = await server.client();
  await ana.ask('player:join', { code, name: 'Ana', secret: secretFor(1) });
  const game = server.games.get(code);
  await host.ask('host:control', { code, type: 'start', phaseId: game.phaseId });
  const { image } = game.hostView().question;
  assert.match(image, /^\/picture\/[0-9a-f]{32}$/);
  const response = await fetch(server.url + image);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await response.arrayBuffer()).toString('base64'), PIXEL.split(',')[1]);
  assert.equal((await fetch(`${server.url}/picture/${'0'.repeat(32)}`)).status, 404);
  assert.doesNotMatch(JSON.stringify([host.log.filter((m) => m.event === 'state'), ana.log]), /base64/);
});
