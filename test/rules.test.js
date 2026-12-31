// The rules at their edges: limits, late answers, timers, and exactly what each screen gets to see.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkQuiz, readElement } from '../public/js/quiz-format.js';
import { Game, MAX_PLAYERS } from '../src/game.js';
import { FakeClock, makeGame, makeQuiz, secretFor } from './helpers.js';

test('a game takes 100 players and no more, and someone who is in stays in', () => {
  const { game, join } = makeGame();
  for (let i = 1; i <= 100; i++) assert.ok(join(`Player ${i}`).player);
  assert.equal(MAX_PLAYERS, 100);
  assert.deepEqual(join('One too many'), { error: 'This game is full.' });
  assert.equal(game.join('Anything', secretFor(1)).player.name, 'Player 1', 'coming back is always possible');
});

test('an answer after the time is up never counts, even if a busy server has not closed the question yet', () => {
  const { game, clock, join, open } = makeGame([{}, {}]);
  const [ana, ben] = ['Ana', 'Ben'].map((name) => join(name).player);
  join('Cy');
  open();
  clock.lag(10_000);
  assert.deepEqual(game.answer(ana.id, game.questionId, 0), { choice: 0 }, 'on the last millisecond is still in time');
  clock.lag(1);
  assert.deepEqual(game.answer(ben.id, game.questionId, 0), { error: 'This question is closed.' });
  clock.tick(0);
  assert.deepEqual([game.phase, ana.score, ben.score], ['reveal', 500, 0]);
});

test('removing the last player who has not answered closes the question', () => {
  const { game, clock, join, open, answerAfter } = makeGame([{}]);
  const [ana, ben, cy] = ['Ana', 'Ben', 'Cy'].map((name) => join(name).player);
  open();
  answerAfter(1000, ana, 0);
  game.removePlayer(ben.id);
  assert.equal(game.phase, 'answering', 'Cy still has to answer');
  game.removePlayer(cy.id);
  assert.equal(game.phase, 'reveal');
  assert.equal(game.removePlayer('nobody'), false);
  clock.tick(60_000);
  assert.equal(game.phase, 'reveal', 'and it is closed only once');
});

test('the time of an earlier question never cuts the next one short', () => {
  const { game, clock, join, go, open } = makeGame([{}, {}]);
  join('Ana');
  open();
  clock.tick(3000);
  go('skip'); go('next'); go('next');
  clock.tick(4000); // The second question opens 7 seconds after the first one did.
  assert.equal(game.phase, 'answering');
  clock.tick(3500); // By now the first question would have run out.
  assert.deepEqual([game.phase, game.hostView().remainingMs], ['answering', 6500]);
  clock.tick(6499);
  assert.equal(game.phase, 'answering');
  clock.tick(1);
  assert.equal(game.phase, 'reveal');
});

test('a game that was closed does nothing any more', () => {
  const { game, clock, join, open } = makeGame([{}]);
  join('Ana');
  open();
  game.dispose();
  clock.tick(60_000);
  assert.equal(game.phase, 'answering');
});

test('play again is only possible from the podium, and gives everyone a fresh start', () => {
  const { game, clock, join, go, open } = makeGame([{}]);
  const ana = join('Ana').player;
  assert.deepEqual(game.playAgain(game.phaseId), { error: 'Finish this game first.' });
  open();
  const ben = join('Ben').player;
  game.answer(ana.id, game.questionId, 0);
  go('skip');
  const cy = join('Cy').player; // Too late for the only question.
  assert.equal(game.playerView(cy).result.outcome, 'joined-late');
  go('next');
  assert.equal(game.phase, 'podium');
  assert.deepEqual(game.playAgain('1-0-reveal'), { error: 'Finish this game first.' }, 'a click on an old screen is ignored');
  assert.deepEqual(game.playAgain(game.phaseId), {});
  assert.deepEqual([game.phase, game.phaseId, game.players.size], ['lobby', '2--1-lobby', 3]);
  open(); clock.tick(10_000);
  for (const player of [ana, ben, cy]) assert.deepEqual([game.playerView(player).result.outcome, player.score], ['no-answer', 0]);
});

test('the right screens are told about each change, and a game in use never counts as idle', () => {
  const clock = new FakeClock();
  const told = [];
  let ids = 0;
  const game = new Game({ code: '123456', quiz: makeQuiz([{}, {}]), clock, newId: () => `p${++ids}`, onChange: (audience) => told.push(audience) });
  const after = (what, action, expected) => {
    told.length = 0;
    clock.tick(500);
    const result = action();
    assert.deepEqual(told, expected, what);
    assert.equal(game.lastActivity, clock.now(), `${what} counts as activity`);
    return result;
  };
  const ana = after('joining', () => game.join('Ana', secretFor(1)), ['host']).player;
  const ben = after('joining', () => game.join('Ben', secretFor(2)), ['host']).player;
  after('leaving', () => game.setConnected(ben.id, false), ['host']);
  after('coming back', () => game.setConnected(ben.id, true), ['host']);
  told.length = 0;
  game.setConnected(ben.id, true);
  game.setConnected('nobody', false);
  assert.deepEqual(told, [], 'nothing changed, so nobody is told');
  after('locking', () => game.control('lock', ''), ['host']);
  after('starting', () => game.control('start', game.phaseId), ['all']);
  told.length = 0;
  clock.tick(3500 + 500);
  assert.deepEqual([game.phase, told], ['answering', ['all']]);
  after('answering', () => game.answer(ana.id, game.questionId, 0), ['host']);
  after('the last answer', () => game.answer(ben.id, game.questionId, 0), ['host', 'all']);
  after('moving on', () => game.control('next', game.phaseId), ['all']);
  after('removing someone', () => game.removePlayer(ben.id), ['host']);
});

test('what the big screen and the phones get, in every phase', () => {
  const { game, clock, join, go } = makeGame([{}, { correct: 1, double: true, image: 'https://a.test/x.png' }]);
  const [ana, ben] = ['Ana', 'Ben'].map((name) => join(name).player);
  const theme = { preset: 'onyx', accent: '' };
  const people = [{ id: 'p1', name: 'Ana', connected: true }, { id: 'p2', name: 'Ben', connected: true }];
  const host = { title: 'Test quiz', welcome: '', locked: false, players: people, connectedCount: 2 };
  const common = (phase, index, more) => ({ code: '123456', theme, phase, phaseId: `1-${index}-${phase}`, questionId: `1-${index}`, questionNumber: index + 1, questionCount: 2, remainingMs: null, elapsedMs: 0, ...more });
  const first = { text: 'Question 1', timeLimit: 10, double: false };
  const answers = ['A', 'B', 'C', 'D'];

  clock.tick(500);
  assert.deepEqual(game.hostView(), { ...common('lobby', -1, { elapsedMs: 500 }), ...host, isLastQuestion: false });
  assert.deepEqual(game.playerView(ana), { ...common('lobby', -1, { elapsedMs: 500 }), name: 'Ana', score: 0, playerCount: 2 });

  go('start'); clock.tick(1000);
  const intro = common('intro', 0, { remainingMs: 3000, elapsedMs: 1000 });
  assert.deepEqual(game.hostView(), { ...intro, ...host, isLastQuestion: false, question: { ...first, kind: 'choice', image: '' } });
  assert.deepEqual(game.playerView(ana), { ...intro, question: first, name: 'Ana', score: 0, playerCount: 2 }, 'the answers stay back for now');

  clock.tick(3000 + 2000);
  game.answer(ana.id, game.questionId, 0);
  clock.tick(500);
  const open = common('answering', 0, { remainingMs: 7500, elapsedMs: 2500 });
  assert.deepEqual(game.hostView(), { ...open, ...host, isLastQuestion: false, question: { ...first, answers, kind: 'choice', image: '' }, answeredCount: 1 });
  assert.deepEqual(game.playerView(ana), { ...open, question: { ...first, answers }, name: 'Ana', score: 0, playerCount: 2, yourAnswer: 0 });
  assert.equal(game.playerView(ben).yourAnswer, null);

  clock.tick(1500);
  game.answer(ben.id, game.questionId, 1);
  const result = { rightAnswer: 'A', rightPicture: '', rightIndex: 0 };
  assert.deepEqual(game.hostView(), { ...common('reveal', 0), ...host, preload: ['https://a.test/x.png'], isLastQuestion: false, question: { ...first, answers, kind: 'choice', image: '' }, answeredCount: 2, votes: [1, 1, 0, 0], rightIndex: 0 });
  assert.deepEqual(game.playerView(ana), { ...common('reveal', 0), question: { ...first, answers }, name: 'Ana', score: 900, playerCount: 2, result: { outcome: 'right', points: 900, responseMs: 2000, ...result }, rank: 1, correctCount: 1 });
  assert.deepEqual(game.playerView(ben), { ...common('reveal', 0), question: { ...first, answers }, name: 'Ben', score: 0, playerCount: 2, result: { outcome: 'wrong', points: 0, responseMs: 4000, ...result }, rank: 2, correctCount: 0 });

  go('next');
  assert.deepEqual(game.hostView().leaderboard, [
    { id: 'p1', name: 'Ana', rank: 1, score: 900, position: 0, previousScore: 0, previousPosition: 0 },
    { id: 'p2', name: 'Ben', rank: 2, score: 0, position: 1, previousScore: 0, previousPosition: 1 }]);
  assert.deepEqual([game.playerView(ben).result.outcome, game.playerView(ben).rank], ['wrong', 2]);

  go('next'); clock.tick(4000 + 1000);
  assert.equal(game.hostView().isLastQuestion, true);
  assert.equal(game.hostView().question.image, 'https://a.test/x.png');
  assert.equal('image' in game.playerView(ana).question, false, 'phones do not need the picture');
  game.answer(ben.id, game.questionId, 1);
  go('skip'); go('next');
  assert.deepEqual(game.hostView(), { ...common('podium', 1), ...host, isLastQuestion: true, ranking: [
    { id: 'p2', name: 'Ben', rank: 1, score: 1900, correctCount: 1, correctMs: 1000, points: [0, 1900] },
    { id: 'p1', name: 'Ana', rank: 2, score: 900, correctCount: 1, correctMs: 2000, points: [900, 0] }] });
  assert.deepEqual(game.playerView(ben), { ...common('podium', 1), name: 'Ben', score: 1900, playerCount: 2, rank: 1, correctCount: 1 });
});

test('photos are announced well before they are needed, because 40 phones on one line need a while', () => {
  const link = (n) => `/picture/${String(n).repeat(32)}`;
  const { game, clock, join, go } = makeGame([
    { kind: 'pictures', answers: ['', ''], pictures: [link(1), link(2)] },
    { kind: 'custom', answers: [], elements: [{ type: 'text', text: 'Break' }, { type: 'picture', image: link(3) }], background: { colour: '', image: link(4), dim: 0 } },
    { image: link(5) },
    { kind: 'pictures', answers: ['', ''], pictures: [link(6), link(7)] },
  ]);
  const ana = join('Ana').player;
  const phone = () => game.playerView(ana).preload;
  const screen = () => game.hostView().preload;
  const see = (phase, onPhone, onScreen) => assert.deepEqual([game.phase, phone(), screen()], [phase, onPhone, onScreen]);
  see('lobby', [link(1), link(2)], [link(1), link(2)]);
  go('start');
  see('intro', [link(1), link(2)], [link(1), link(2)]);
  clock.tick(4000);
  see('answering', undefined, undefined);
  go('skip');
  see('reveal', undefined, [link(3), link(4)]); // The break has pictures on the big screen only.
  go('next');
  see('leaderboard', undefined, [link(3), link(4)]);
  go('next');
  see('slide', undefined, [link(5)]);
  go('next'); clock.tick(4000); go('skip');
  see('reveal', [link(6), link(7)], [link(6), link(7)]);
  assert.equal(JSON.stringify(game.playerView(ana)).includes('Question 4'), false, 'only the pictures are announced, not the question');
  go('next'); go('next'); clock.tick(4000); go('skip'); go('next');
  see('podium', undefined, undefined);
});

test('quiz limits: exactly at the limit is fine, one more is not', () => {
  const x = (n) => 'x'.repeat(n);
  const errors = (change, question = {}) => checkQuiz({ ...makeQuiz([question]), ...change }).errors;
  const address = (n) => `https://a.test/${x(n - 15)}`;
  const slide = (n) => ({ kind: 'custom', answers: [], elements: Array.from({ length: n }, () => ({ type: 'text', text: 'hi' })) });
  for (const [what, good, bad, message] of [
    ['title', [{ title: x(80) }], [{ title: x(81) }], /title to 80/],
    ['welcome line', [{ settings: { welcome: x(90) } }], [{ settings: { welcome: x(91) } }], /welcome line to 90/],
    ['question', [{}, { text: x(200) }], [{}, { text: x(201) }], /question to 200/],
    ['answer', [{}, { answers: [x(80), 'b'] }], [{}, { answers: [x(81), 'b'] }], /answer to 80/],
    ['number of answers', [{}, { answers: ['a', 'b', 'c', 'd'] }], [{}, { answers: ['a', 'b', 'c', 'd', 'e'] }], /more than 4 answers/],
    ['number of questions', [makeQuiz(Array(100).fill({}))], [makeQuiz(Array(101).fill({}))], /more than 100 questions/],
    ['picture address', [{}, { image: address(1000) }], [{}, { image: address(1001) }], /Use a picture file/],
    ['things on a slide', [makeQuiz([{}, slide(40)])], [makeQuiz([{}, slide(41)])], /more than 40 things/],
  ]) {
    assert.deepEqual(errors(...good), [], `${what}: at the limit`);
    assert.match(errors(...bad).join(), message, `${what}: over the limit`);
  }
  const photo = (n) => `data:image/webp;base64,${'A'.repeat(n - 23)}`;
  assert.deepEqual(errors({}, { image: photo(700_000) }), []);
  assert.match(errors({}, { image: photo(700_001) })[0], /Use a picture file/);
  const many = (n) => makeQuiz(Array.from({ length: n }, () => ({ image: photo(600_000) })));
  assert.deepEqual(errors(many(50)), [], '30 million characters of pictures');
  assert.match(errors(many(51))[0], /pictures add up to too much/);
});

test('quiz settings: everything the host chose is kept, everything else becomes the standard', () => {
  const chosen = {
    theme: { preset: 'evergreen', accent: '#AABBCC' },
    settings: { code: '12 34 56', welcome: '  Hello   team ', readingSeconds: 8, leaderboard: false, shuffleQuestions: true, shuffleAnswers: true },
  };
  const { quiz } = checkQuiz({ ...makeQuiz([{}]), ...chosen });
  assert.deepEqual(quiz.theme, { preset: 'evergreen', accent: '#aabbcc' });
  assert.deepEqual(quiz.settings, { code: '123456', welcome: 'Hello team', readingSeconds: 8, leaderboard: false, shuffleQuestions: true, shuffleAnswers: true });
  const standard = { code: '', welcome: '', readingSeconds: 4, leaderboard: true, shuffleQuestions: false, shuffleAnswers: false };
  for (const settings of [undefined, null, 'x', { readingSeconds: 5, leaderboard: 'no', shuffleQuestions: 'yes', shuffleAnswers: 1, code: 7, welcome: 7 }]) {
    assert.deepEqual(checkQuiz({ ...makeQuiz([{}]), settings }).quiz.settings, standard);
  }
  for (const seconds of [3, 4, 6, 8, 10]) assert.equal(checkQuiz({ settings: { readingSeconds: seconds } }).quiz.settings.readingSeconds, seconds);
  for (const timeLimit of [10, 20, 30, 60]) assert.deepEqual(checkQuiz(makeQuiz([{ timeLimit }])).errors, []);
  for (const timeLimit of [0, 15, 90, 'soon']) assert.match(checkQuiz(makeQuiz([{ timeLimit }])).errors[0], /10, 20, 30 or 60/);
});

test('things on a slide: missing values get the standard, silly ones the nearest that works', () => {
  const place = { id: '', x: 10, y: 10, w: 20, h: 10 };
  assert.deepEqual(readElement({ type: 'text' }), { ...place, type: 'text', turn: 0, round: 0, text: '', size: 2.4, weight: 400, align: 'left', font: 'modern', colour: '', fill: '' });
  assert.deepEqual(readElement({ type: 'picture' }), { ...place, type: 'picture', turn: 0, round: 0, opacity: 100, image: '', fit: 'cover' });
  assert.deepEqual(readElement({ type: 'shape' }), { ...place, type: 'shape', turn: 0, round: 0, opacity: 100, shape: 'rectangle', colour: '', outline: false, line: 0.4 });
  assert.deepEqual(readElement({ type: 'answer', answer: 1 }), { ...place, type: 'answer', answer: 1, size: 2.5 });
  assert.deepEqual(readElement({ type: 'timer' }), { ...place, type: 'timer', colour: '' });
  assert.deepEqual(readElement({ type: 'counter', colour: '#ABCDEF' }), { ...place, type: 'counter', colour: '#abcdef' });
  const ends = (n) => { const { x, y, w, h, turn, round, opacity, line } = readElement({ type: 'shape', x: n, y: n, w: n, h: n, turn: n, round: n, opacity: n, line: n }); return [x, y, w, h, turn, round, opacity, line]; };
  assert.deepEqual(ends(-9999), [-100, -50, 0.5, 0.1, -180, 0, 5, 0.1]);
  assert.deepEqual(ends(9999), [100, 50, 200, 100, 180, 50, 100, 5]);
  assert.deepEqual([-9, 99].map((size) => readElement({ type: 'text', size }).size), [0.8, 20]);
  assert.deepEqual([-9, 99].map((size) => readElement({ type: 'answer', answer: 0, size }).size), [0.8, 8]);
  assert.equal(readElement({ type: 'text', text: 'x'.repeat(700) }).text.length, 600);
  assert.equal(readElement({ type: 'text', x: 3.14159 }).x, 3.14, 'positions are kept to two decimals');
  assert.equal(readElement({ type: 'shape', outline: true }).outline, true);
  const twins = { kind: 'custom', answers: [], elements: [{ id: 'a', type: 'text', text: '1' }, { id: 'a', type: 'text', text: '2' }, { id: 'a', type: 'text', text: '3' }] };
  assert.equal(new Set(checkQuiz(makeQuiz([twins])).quiz.questions[0].elements.map(({ id }) => id)).size, 3, 'no two things share an id');
});
