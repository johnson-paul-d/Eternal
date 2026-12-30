import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkQuestion, checkQuiz, parseBulk } from '../public/js/quiz-format.js';

test('bulk paste: reads the example line', () => {
  const { questions, problems } = parseBulk('How many bits are in a byte? | 4 | *8 | 16 | 32');
  assert.deepEqual(problems, []);
  assert.deepEqual(questions, [{
    kind: 'choice', text: 'How many bits are in a byte?', answers: ['4', '8', '16', '32'], correct: 1, timeLimit: 20, double: false, image: '',
  }]);
});

test('bulk paste: keeps good lines and explains bad ones', () => {
  const { questions, problems } = parseBulk('Good? | *Yes | No\r\n\r\nNo star | a | b\nTwo stars | *a | *b\nOne answer | *a\nFive | *a | b | c | d | e');
  assert.equal(questions.length, 1);
  assert.deepEqual(problems.map((p) => p.line), [3, 4, 5, 6]);
  assert.match(problems[0].message, /star/);
  assert.match(problems[1].message, /Only one/);
});

test('questions: blank slots are dropped and the right answer follows', () => {
  const { question, errors } = checkQuestion({ text: 'Q', answers: ['', 'A', '', 'B'], correct: 3, timeLimit: 30 });
  assert.deepEqual(errors, []);
  assert.deepEqual([question.answers, question.correct], [['A', 'B'], 1]);
});

test('questions: the messages match what the host sees', () => {
  const problems = (change) => checkQuestion({ text: 'Q', answers: ['A', 'B', '', ''], correct: 0, timeLimit: 20, ...change }).errors;
  assert.deepEqual(problems({}), []);
  assert.deepEqual(problems({ answers: ['', '', '', ''] }), ['Add at least 2 answers.'], 'A is ticked, so do not ask to mark one');
  assert.deepEqual(problems({ correct: 3 }), ['The answer marked as right is empty.']);
  assert.deepEqual(problems({ correct: -1 }), ['Mark which answer is right.']);
});

test('questions: bad input is refused', () => {
  const base = { text: 'Q', answers: ['A', 'B'], correct: 0, timeLimit: 20 };
  const bad = [{ text: '' }, { answers: ['A'] }, { answers: ['A', 'a'] }, { correct: 5 }, { timeLimit: 15 },
    { image: 'http://example.com/a.png' }, { image: 'javascript:alert(1)' }, { text: 'x'.repeat(201) }, { answers: ['', 'B'] }];
  for (const change of bad) assert.notEqual(checkQuestion({ ...base, ...change }).errors.length, 0, JSON.stringify(change));
  for (const junk of [null, 'x', 5, [], {}]) assert.notEqual(checkQuiz(junk).errors.length, 0);
});
