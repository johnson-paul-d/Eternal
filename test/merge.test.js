// Bringing the quizzes of one browser and the ones online together.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeQuizzes } from '../public/js/merge.js';

const quiz = (title) => ({ title, questions: [], theme: {}, settings: { code: '123456' } });
const here = (id, title, more) => ({ id, created: Number(id), ...quiz(title), ...more });
const there = (id, title, version = 'v1', by = 'other') => ({ id, created: Number(id), version, by, quiz: quiz(title) });
const merge = (mine, online, more) => mergeQuizzes({ here: mine, online, by: 'me', printOf: ({ title, settings }) => title + settings.code, sample: 'Example123456', ...more });
const titles = ({ list }) => list.map(({ title }) => title);

test('a new browser gets the quizzes online, without its own example quiz', () => {
  const result = merge([here('9', 'Example')], [there('2', 'B'), there('1', 'A')]);
  assert.deepEqual(titles(result), ['A', 'B']);
  assert.ok(result.list.every(({ unsaved, version }) => !unsaved && version === 'v1'));
});

test('quizzes made before online saving existed are all sent, in the same order', () => {
  const result = merge([here('1', 'Example'), here('2', 'Mine'), here('3', 'Mine too')], []);
  assert.deepEqual(titles(result), ['Example', 'Mine', 'Mine too']);
  assert.ok(result.list.every(({ unsaved }) => unsaved));
});

test('a quiz that was moved with Export and Import does not end up there twice', () => {
  assert.deepEqual(titles(merge([here('5', 'Party'), here('6', 'Only here')], [there('1', 'Party')])), ['Party', 'Only here']);
});

test('a quiz changed or deleted elsewhere follows, unless it was changed here too', () => {
  const [old, stale, busy] = [here('1', 'Old', { version: 'v0' }), here('2', 'Deleted elsewhere', { version: 'v1' }), here('3', 'Deleted elsewhere, but changed here', { version: 'v1', unsaved: true })];
  const result = merge([old, stale, busy], [there('1', 'New')]);
  assert.deepEqual(titles(result), ['New', 'Deleted elsewhere, but changed here']);
  assert.equal(result.list[0], old, 'still the same object, because the builder may have it open');
  assert.deepEqual([result.changed, result.gone], [[old], [stale]]);
});

test('changed on both sides: both versions stay', () => {
  const mine = here('1', 'My words', { version: 'v0', unsaved: true });
  const result = merge([mine], [there('1', 'Their words')]);
  assert.deepEqual(titles(result), ['Their words', 'My words (my version)']);
  assert.deepEqual([result.list[0].id, result.list[0].version, result.list[0].unsaved], ['1', 'v1', undefined]);
  assert.deepEqual([mine.id === '1', mine.version, mine.unsaved, mine.settings.code], [false, undefined, true, '']);
  assert.deepEqual(result.apart, [mine]);
  assert.equal(merge([here('1', 'Same words', { version: 'v0', unsaved: true })], [there('1', 'Same words')]).list.length, 1, 'the same change twice is one quiz');
});

test('if only the answer from the server got lost, there is no second copy', () => {
  const mine = here('1', 'Newest', { version: 'v0', unsaved: true });
  const result = merge([mine], [there('1', 'One step older', 'v1', 'me')]);
  assert.deepEqual(result.list, [mine]);
  assert.equal(mine.unsaved, true, 'it still has to be sent');
});

test('a quiz deleted here does not come back before the server knows', () => {
  assert.deepEqual(titles(merge([], [there('1', 'Deleted here'), there('2', 'B')], { deleted: ['1'] })), ['B']);
});

test('if the online storage was replaced by a new, empty one, nothing disappears and everything is sent there', () => {
  const list = [here('1', 'Saved before', { version: 'v1' }), here('2', 'Changed since', { version: 'v1', unsaved: true })];
  const result = merge(list, [], { isNewPlace: true });
  assert.deepEqual(titles(result), ['Saved before', 'Changed since']);
  assert.ok(result.list.every(({ version, unsaved }) => !version && unsaved));
  // Another browser was here first and has sent the same quiz already.
  assert.deepEqual(titles(merge([here('1', 'Saved before', { version: 'old' })], [there('1', 'Saved before', 'new')], { isNewPlace: true })), ['Saved before']);
});
