// The rules of a voting game, with a clock that only moves when told to.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VOTE_LIMITS, Vote, checkSetup, podiumOf } from '../src/vote.js';
import { FakeClock, secretFor } from './helpers.js';

const NAMES = ['Asha', 'Bala', 'Chitra', 'Dev', 'Esther'];

function makeVote({ names = NAMES, questions = ['One?', 'Two?', 'Three?'], phones = 3 } = {}) {
  const clock = new FakeClock();
  const vote = new Vote({ code: '123456', title: 'Test vote', names, questions, clock, onChange: () => {} });
  const arrive = (n) => { const { phone } = vote.join(secretFor(n)); vote.arrive(phone); return phone; };
  const crowd = Array.from({ length: phones }, (_, i) => arrive(i + 1));
  const next = () => assert.deepEqual(vote.next(vote.step), {});
  /** Everyone votes in turn. null means this phone does not vote. */
  const ballot = (...choices) => choices.forEach((choice, i) => { if (choice !== null) assert.deepEqual(vote.vote(crowd[i], vote.step, choice), { choice }); });
  return { vote, clock, crowd, arrive, next, ballot };
}
const places = (podium) => podium.map(({ place, votes, names, more }) => [place, votes, names.join('+'), more]);

test('one button leads through the whole vote, and then stops', () => {
  const { vote, next } = makeVote({ questions: ['One?', 'Two?'] });
  const steps = [vote.step];
  while (vote.next(vote.step).error === undefined) steps.push(vote.step);
  assert.deepEqual(steps, ['lobby-0', 'voting-1', 'voting-2', 'voted-0', 'question-1', 'podium-1', 'question-2', 'podium-2', 'star-0', 'starPodium-0']);
  assert.throws(next);
});

test('a double click never skips a step', () => {
  const { vote } = makeVote();
  const seen = vote.step;
  assert.deepEqual(vote.next(seen), {});
  assert.equal(vote.next(seen).late, true);
  assert.equal(vote.step, 'voting-1');
});

test('voting starts only once a phone is there', () => {
  const { vote, arrive } = makeVote({ phones: 0 });
  assert.match(vote.next(vote.step).error, /at least one phone/);
  arrive(1);
  assert.deepEqual(vote.next(vote.step), {});
});

test('the winner is whoever got the most votes, and a changed vote counts once', () => {
  const { vote, crowd, next, ballot } = makeVote({ questions: ['One?'], phones: 6 });
  next();
  ballot(0, 0, 1, 1, 1, 2);
  vote.vote(crowd[4], vote.step, 0); // Changes from Bala to Asha.
  assert.equal(vote.hostView().voted, 6);
  next(); next(); next();
  assert.deepEqual(places(vote.hostView().podium), [[1, 3, 'Asha', 0], [2, 2, 'Bala', 0]]);
});

test('people with the same number of votes share a place', () => {
  const names = Array.from({ length: 12 }, (_, i) => `P${i}`);
  assert.deepEqual(places(podiumOf(names, [5, 5, 3, 3, 3, 3, 3, 2, 1, 1, 0, 0])), [[1, 5, 'P0+P1', 0], [2, 3, 'P2+P3+P4', 2], [3, 2, 'P7', 0]]);
  assert.deepEqual(places(podiumOf(names, [4, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0])), [[1, 4, 'P0', 0]], 'single votes are no second place');
  assert.deepEqual(places(podiumOf(names, names.map(() => 1))), [[1, 1, names.join('+'), 0]], 'every joint winner is named');
  assert.deepEqual(podiumOf(names, names.map(() => 0)), [], 'nobody voted');
});

test('the star of the night has the most votes across all questions', () => {
  const { vote, next, ballot } = makeVote({ phones: 4 });
  next(); ballot(0, 0, 0, 3); // Asha wins the first
  next(); ballot(1, 1, 1, 3); // Bala the second
  next(); ballot(3, 3, 3, 2); // Dev the third, and has 5 in all
  for (let i = 0; i < 9; i++) next();
  assert.equal(vote.phase, 'starPodium');
  assert.deepEqual(places(vote.hostView().podium), [[1, 5, 'Dev', 0], [2, 3, 'Asha+Bala', 0]]);
});

test('one phone has one vote, also after a refresh', () => {
  const { vote, crowd, next, ballot } = makeVote({ questions: ['One?'] });
  next(); ballot(0);
  vote.leave(crowd[0]);
  const { phone } = vote.join(secretFor(1));
  vote.arrive(phone);
  assert.equal(phone, crowd[0]);
  assert.equal(vote.phoneView(phone).yourVote, 0, 'it still knows its vote');
  vote.vote(phone, vote.step, 1);
  assert.equal(vote.hostView().voted, 1);
});

test('only the open question takes votes, and only for names on the list', () => {
  const { vote, crowd, next } = makeVote();
  assert.match(vote.vote(crowd[0], vote.step, 0).error, /closed/, 'in the lobby');
  next();
  const first = vote.step;
  for (const choice of [-1, 5, 1.5, '1', null, undefined, NaN, {}]) assert.match(vote.vote(crowd[0], first, choice).error, /not in the list/, String(choice));
  next();
  assert.match(vote.vote(crowd[0], first, 0).error, /closed/, 'a late vote for the question before');
  assert.equal(vote.hostView().voted, 0);
});

test('someone who joins late starts with the open question', () => {
  const { vote, arrive, next, ballot } = makeVote({ questions: ['One?', 'Two?'], phones: 1 });
  next(); ballot(0); next();
  const late = arrive(9);
  assert.equal(vote.phoneView(late).question, 'Two?');
  assert.deepEqual(vote.vote(late, vote.step, 4), { choice: 4 });
  assert.equal(vote.hostView().phones, 2);
});

test('the count covers phones that are here, or voted before they went to sleep', () => {
  const { vote, crowd, next, ballot } = makeVote();
  next(); ballot(0, 1);
  vote.leave(crowd[0]); vote.leave(crowd[2]);
  assert.deepEqual([vote.hostView().voted, vote.hostView().phones], [2, 2]);
  next();
  assert.deepEqual([vote.hostView().voted, vote.hostView().phones], [0, 1]);
});

test('no view holds a result before its podium, and a closed question forgets who voted', () => {
  const { vote, crowd, next, ballot } = makeVote({ phones: 3 });
  for (;;) {
    const [host, phone] = [vote.hostView(), vote.phoneView(crowd[0])];
    assert.equal('podium' in host, /podium/i.test(vote.phase), vote.step);
    assert.deepEqual(Object.keys(phone).sort(), ['code', 'count', 'names', 'number', 'phase', 'question', 'step', 'title', 'yourVote'], vote.step);
    if (vote.phase === 'voting') ballot(1, 1, 2);
    if (vote.next(vote.step).error) break;
    assert.equal(vote.phoneView(crowd[0]).yourVote, null);
  }
});

test('a restored vote carries on with the same totals', () => {
  const { vote, clock, next, ballot } = makeVote({ phones: 3 });
  next(); ballot(2, 2, 1); next(); ballot(4, 4, 4);
  const copy = Vote.restore(JSON.parse(JSON.stringify(vote.backup())), { clock, onChange: () => {} });
  assert.equal(copy.step, 'voting-2');
  assert.equal(copy.hostView().voted, 0, 'votes on the open question come again from the phones');
  const { phone } = copy.join(secretFor(1));
  copy.arrive(phone);
  copy.vote(phone, copy.step, 4);
  for (let i = 0; i < 4; i++) copy.next(copy.step);
  assert.equal(copy.step, 'podium-1');
  assert.deepEqual(places(copy.hostView().podium), [[1, 2, 'Chitra', 0]]);
  copy.next(copy.step); copy.next(copy.step);
  assert.deepEqual(places(copy.hostView().podium), [[1, 1, 'Esther', 0]]);
});

test('random votes always match an independent count', () => {
  let seed = 7;
  const random = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  for (let round = 0; round < 60; round++) {
    const names = Array.from({ length: 2 + random(44) }, (_, i) => `N${String(i).padStart(2, '0')}`);
    const questions = Array.from({ length: 1 + random(6) }, (_, i) => `Q${i}`);
    const { vote, crowd, next } = makeVote({ names, questions, phones: 1 + random(40) });
    const tally = questions.map(() => names.map(() => 0));
    next();
    for (const counts of tally) {
      for (const phone of crowd) {
        if (random(8) === 0) continue; // Did not vote.
        let choice = random(names.length);
        vote.vote(phone, vote.step, choice);
        if (random(5) === 0) { choice = random(names.length); vote.vote(phone, vote.step, choice); }
        counts[choice] += 1;
      }
      next();
    }
    const check = (counts) => {
      const top = Math.max(...counts);
      const [first, ...others] = vote.hostView().podium;
      if (top === 0) { assert.equal(first, undefined); return; }
      assert.deepEqual([first.votes, first.names], [top, names.filter((_, i) => counts[i] === top)]);
      let above = top;
      for (const { votes, names: shown, more } of others) {
        assert.equal(votes, Math.max(...counts.filter((n) => n < above)));
        assert.equal(shown.length + more, counts.filter((n) => n === votes).length);
        above = votes;
      }
    };
    for (const counts of tally) { next(); next(); check(counts); }
    next(); next();
    check(names.map((_, i) => tally.reduce((sum, counts) => sum + counts[i], 0)));
  }
});

test('the set-up is tidied, and problems are explained', () => {
  const good = { title: ' Awards ', names: ['  bala ', '', 'Asha\u202e', 'chitra  k'], questions: ['Who  sings best?', '   '] };
  assert.deepEqual(checkSetup(good), { title: 'Awards', names: ['bala', 'Asha', 'chitra k'], questions: ['Who sings best?'] }, 'in the order they were typed');
  const pasted = checkSetup({ title: 'A', names: ['1. Asha', '2) Bala', '\u2022 Chitra', '- Dev'], questions: ['10. Who sings best?', '2 truths and a lie: who wins?'] });
  assert.deepEqual([pasted.names, pasted.questions], [['Asha', 'Bala', 'Chitra', 'Dev'], ['Who sings best?', '2 truths and a lie: who wins?']], 'numbers and bullets from a pasted list');
  const bad = (change, words) => assert.match(checkSetup({ ...good, ...change }).error, words);
  bad({ title: ' ' }, /Enter a title/);
  bad({ title: 'x'.repeat(81) }, /80 characters/);
  bad({ names: ['Asha'] }, /at least 2 names/);
  bad({ names: 'Asha\nBala' }, /at least 2 names/);
  bad({ names: ['Asha', 'Bala', 'ASHA'] }, /"ASHA" is in the list twice/);
  bad({ names: ['Asha', 'B'.repeat(41)] }, /too long/);
  bad({ names: Array.from({ length: VOTE_LIMITS.names + 1 }, (_, i) => `N${i}`) }, /room for 100 names. You have 101/);
  bad({ questions: [] }, /at least 1 question/);
  bad({ questions: ['ok', 'x'.repeat(201)] }, /Question 2 is too long/);
  bad({ questions: Array.from({ length: 41 }, (_, i) => `Q${i}`) }, /room for 40 questions/);
  for (const junk of [{}, { title: {}, names: {}, questions: 7 }]) assert.ok(checkSetup(junk).error);
});
