import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pointsFor, rankPlayers } from '../src/scoring.js';
import { makeGame, makeQuiz, secretFor } from './helpers.js';

test('scoring: full points instantly, half at the buzzer, rounded in between', () => {
  const points = (responseMs, extra) => pointsFor({ correct: true, responseMs, limitMs: 20_000, double: false, ...extra });
  assert.equal(points(0), 1000);
  assert.equal(points(20_000), 500);
  assert.equal(points(10_000), 750);
  assert.equal(points(3_333), 917); // 916.675
  assert.equal(points(3_333, { double: true }), 1834);
  assert.equal(points(0, { correct: false }), 0);
  assert.equal(points(0, { correct: false, double: true }), 0);
});

test('scoring: a question scores right, wrong, missing and double answers', () => {
  const { game, join, go, open, answerAfter, clock } = makeGame([{ correct: 2 }, { correct: 1, double: true }]);
  const [ana, ben, cy] = ['Ana', 'Ben', 'Cy'].map((name) => join(name).player);
  open();
  answerAfter(2000, ana, 2);
  answerAfter(1000, ben, 0);
  assert.equal(ana.score, 0, 'nothing is scored while the question is open');
  clock.tick(7000);
  assert.equal(game.phase, 'reveal');
  assert.deepEqual([ana.score, ben.score, cy.score], [900, 0, 0]);
  assert.deepEqual(game.hostView().votes, [1, 0, 1, 0]);
  assert.equal(game.playerView(cy).result.outcome, 'no-answer');
  go('next');
  open();
  answerAfter(5000, ben, 1);
  answerAfter(0, ana, 0);
  answerAfter(0, cy, 0);
  assert.equal(ben.score, 1500);
  assert.equal(game.playerView(ben).rank, 1);
});

test('answers: the first tap is final, and late or invalid taps are refused', () => {
  const { game, clock, join, open, answerAfter } = makeGame([{ correct: 1 }]);
  const ana = join('Ana').player;
  join('Ben');
  assert.ok(game.answer(ana.id, game.questionId, 1).error, 'no answering in the lobby');
  game.control('start', game.phaseId);
  assert.ok(game.answer(ana.id, game.questionId, 1).error, 'no answering during the reading time');
  clock.tick(4000);
  for (const bad of [-1, 4, 1.5, '1', null, undefined, NaN]) assert.ok(game.answer(ana.id, game.questionId, bad).error);
  assert.ok(game.answer(ana.id, '1-7', 1).error, 'an answer for another question is refused');
  assert.deepEqual(answerAfter(1000, ana, 0), { choice: 0 });
  assert.deepEqual(answerAfter(1000, ana, 1), { choice: 0 }, 'cannot change an answer');
  clock.tick(8000);
  assert.equal(game.phase, 'reveal');
  assert.equal(ana.score, 0);
});

test('ties: level scores go to the lowest total time on right answers', () => {
  const players = [
    { id: 'slow', score: 900, correctMs: 4000, order: 0 },
    { id: 'fast', score: 900, correctMs: 2000, order: 1 },
    { id: 'top', score: 1000, correctMs: 9000, order: 2 },
    { id: 'same', score: 900, correctMs: 4000, order: 3 },
    { id: 'last', score: 0, correctMs: 0, order: 4 },
  ];
  const { sorted, ranks } = rankPlayers(players);
  assert.deepEqual(sorted.map((p) => p.id), ['top', 'fast', 'slow', 'same', 'last']);
  assert.deepEqual(sorted.map((p) => ranks.get(p.id)), [1, 2, 3, 3, 5]);
});

test('ties: decided by response time in a real game, ignoring time spent on wrong answers', () => {
  // On a 60 s and a 10 s question, different times can give exactly the same score.
  const { game, join, go, open, answerAfter } = makeGame([{ timeLimit: 60 }, { timeLimit: 10 }, { timeLimit: 10 }]);
  const [ana, ben] = ['Ana', 'Ben'].map((name) => join(name).player);
  open();
  answerAfter(0, ben, 0); // 1000
  answerAfter(6000, ana, 0); // 950 after 6 s
  go('next'); open();
  answerAfter(0, ana, 0); // 1000
  answerAfter(1000, ben, 0); // 950 after 1 s
  go('next'); open();
  answerAfter(0, ana, 3);
  answerAfter(9000, ben, 3); // slow, but wrong, so it does not count
  assert.equal(ana.score, 1950);
  assert.equal(ben.score, 1950);
  go('next');
  assert.deepEqual(game.hostView().ranking.map((row) => [row.name, row.rank]), [['Ben', 1], ['Ana', 2]]);
});

test('nicknames: duplicates, long, blank and garbled names are refused with a message', () => {
  const { join } = makeGame();
  assert.ok(join('Ana').player);
  assert.match(join('Ana').error, /taken/);
  assert.match(join('  aNA ').error, /taken/);
  assert.match(join('A\u200bna').error, /taken/, 'an invisible character does not make it different');
  assert.match(join('x'.repeat(21)).error, /20 characters/);
  assert.ok(join('x'.repeat(20)).player);
  assert.ok(join('🎉'.repeat(20)).player, 'emoji count as one character');
  for (const blank of ['', '   ', '\u200b', '\u200d', null, 42, {}]) assert.match(join(blank).error, /Enter a nickname/);
});

test('nicknames: a removed player frees up the name', () => {
  const { game, join } = makeGame();
  const { player } = join('Ana');
  assert.equal(game.removePlayer(player.id), true);
  assert.ok(join('Ana').player);
});

test('late joins: allowed until locked, and score 0 for missed questions', () => {
  const { game, join, go, open, answerAfter } = makeGame([{}, {}, {}]);
  const ana = join('Ana').player;
  open();
  const ben = join('Ben').player; // joins while question 1 is open, so may still answer it
  answerAfter(1000, ana, 0);
  assert.equal(game.phase, 'answering', 'waits for the late joiner');
  answerAfter(4000, ben, 0);
  assert.equal(ben.score, 750, 'time counts from when the question opened');
  const cy = join('Cy').player; // joins after question 1 closed
  assert.equal(game.playerView(cy).result.outcome, 'joined-late');
  assert.equal(cy.score, 0);
  go('next'); open();
  answerAfter(0, cy, 0);
  assert.equal(game.playerView(cy).yourAnswer, 0);
  go('lock');
  assert.match(join('Dee').error, /locked/);
  assert.equal(game.players.size, 3);
  go('unlock');
  assert.ok(join('Dee').player);
});

test('reconnects: same secret returns the same player and score, even when locked', () => {
  const { game, join, open, go, answerAfter } = makeGame();
  const ana = join('Ana').player;
  join('Ben');
  open();
  answerAfter(1000, ana, 0);
  game.setConnected(ana.id, false);
  go('lock');
  const again = game.join('Anything', secretFor(1)).player;
  assert.equal(again, ana);
  assert.equal(again.name, 'Ana');
  assert.equal(game.playerView(again).yourAnswer, 0, 'the locked-in answer is still there');
  assert.equal(game.players.size, 2);
});

test('closing: ends early once everyone connected has answered, with a grace period for drop-outs', () => {
  const { game, clock, join, go, open, answerAfter } = makeGame([{}, {}, {}]);
  const [ana, ben] = ['Ana', 'Ben'].map((name) => join(name).player);
  open();
  answerAfter(1000, ana, 0);
  game.setConnected(ben.id, false);
  clock.tick(2000);
  assert.equal(game.phase, 'answering', 'Ben may only be refreshing');
  game.setConnected(ben.id, true);
  clock.tick(3000);
  assert.equal(game.phase, 'answering', 'Ben is back, so the question stays open');
  game.setConnected(ben.id, false);
  clock.tick(3000);
  assert.equal(game.phase, 'reveal');
  go('next'); open();
  answerAfter(10, ana, 0);
  assert.equal(game.phase, 'reveal', 'an absent player does not hold up the game');
  go('next'); open();
  game.setConnected(ana.id, false);
  clock.tick(9999);
  assert.equal(game.phase, 'answering', 'with nobody connected the timer still runs its course');
  clock.tick(1);
  assert.equal(game.phase, 'reveal');
});

test('closing: waits for a player who dropped out just before the others finished answering', () => {
  const { game, clock, join, open, answerAfter } = makeGame([{}, {}]);
  const [ana, ben] = ['Ana', 'Ben'].map((name) => join(name).player);
  open();
  game.setConnected(ben.id, false);
  answerAfter(1000, ana, 0);
  assert.equal(game.phase, 'answering', 'Ben left 1 second ago and may be on the way back');
  clock.tick(1500);
  game.setConnected(ben.id, true);
  clock.tick(2000);
  assert.equal(game.phase, 'answering', 'Ben is back in time');
  answerAfter(0, ben, 0);
  assert.equal(game.phase, 'reveal');
  assert.equal(ben.score, 775);
});

test('closing: a player who stays away is only waited for once', () => {
  const { game, clock, join, open, answerAfter } = makeGame([{}]);
  const [ana, ben] = ['Ana', 'Ben'].map((name) => join(name).player);
  open();
  game.setConnected(ben.id, false);
  answerAfter(1000, ana, 0);
  clock.tick(1999);
  assert.equal(game.phase, 'answering');
  clock.tick(1);
  assert.equal(game.phase, 'reveal', '3 seconds after Ben left, not after Ana answered');
});

test('host controls: full phase order, and a double click cannot skip a screen', () => {
  const { game, clock, join, go } = makeGame([{}, {}]);
  assert.match(go('start').error, /at least one player/);
  join('Ana');
  const seen = game.phaseId;
  assert.deepEqual(game.control('start', seen), {});
  assert.ok(game.control('start', seen).error);
  assert.ok(go('skip').error, 'cannot skip the reading time');
  clock.tick(4000);
  go('skip');
  assert.equal(game.phase, 'reveal');
  const reveal = game.phaseId;
  game.control('next', reveal);
  assert.ok(game.control('next', reveal).error);
  assert.equal(game.phase, 'leaderboard');
  go('next'); clock.tick(4000); go('skip'); go('next');
  assert.equal(game.phase, 'podium', 'the last question leads straight to the podium');
  assert.ok(go('next').error);
});

test('leaderboard: top 5 plus anyone who dropped out, with old and new positions', () => {
  const { game, join, go, open, answerAfter } = makeGame([{}, {}, {}]);
  const players = 'ABCDEF'.split('').map((name) => join(name).player);
  open();
  players.forEach((player, i) => answerAfter(i ? 1000 : 0, player, i < 5 ? 0 : 1)); // F is wrong, so 6th
  go('next');
  assert.deepEqual(game.hostView().leaderboard.map((r) => r.name), ['A', 'B', 'C', 'D', 'E']);
  open();
  players.forEach((player, i) => answerAfter(0, player, i === 4 ? 1 : 0)); // only E is wrong
  go('next');
  const rows = Object.fromEntries(game.hostView().leaderboard.map((r) => [r.name, r]));
  assert.deepEqual([rows.F.previousPosition, rows.F.position, rows.F.previousScore, rows.F.score], [5, 4, 0, 1000]);
  assert.deepEqual([rows.E.previousPosition, rows.E.position], [4, 5], 'E is included so the row can slide out');
});

test('play again: same players and code, everything else reset', () => {
  const { game, join, go, open, answerAfter } = makeGame([{}]);
  const ana = join('Ana').player;
  open(); answerAfter(0, ana, 0); go('next');
  const oldQuestion = '1-0';
  assert.deepEqual(game.playAgain(game.phaseId, makeQuiz([{ correct: 3 }, {}])), {});
  assert.equal(game.phase, 'lobby');
  assert.equal(game.code, '123456');
  assert.deepEqual([ana.score, ana.correctMs, ana.answers.size], [0, 0, 0]);
  open();
  assert.ok(game.answer(ana.id, oldQuestion, 0).error, 'a stale tap from the last game is refused');
  answerAfter(0, ana, 3);
  assert.equal(ana.score, 1000);
});
