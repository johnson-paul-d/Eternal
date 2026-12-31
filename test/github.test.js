// How the app understands GitHub's answers: when to wait, for how long, and when waiting will not help.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { StorageProblem, openRepository } from '../src/github.js';
import { startGitHub } from './fake-github.js';

async function setUp(t, options) {
  const github = await startGitHub(options);
  t.after(() => github.stop());
  return { github, repository: openRepository(github.storage) };
}
const problemOf = (work) => work.then(() => assert.fail('it should not have worked'), (error) => { assert.ok(error instanceof StorageProblem); return error; });
const about = (n, near) => Math.abs(n - near) < 3000;

test('waiting: as long as GitHub asks for, at least a minute and at most an hour', async (t) => {
  const { github, repository } = await setUp(t, { files: { 'README.md': 'x' } });
  const inSeconds = (n) => String(Math.round(Date.now() / 1000) + n);
  for (const [what, answer, wait] of [
    ['a number of seconds', { status: 403, headers: { 'retry-after': '120' } }, 120_000],
    ['less than a minute', { status: 403, headers: { 'retry-after': '5' } }, 60_000],
    ['far too long', { status: 403, headers: { 'retry-after': '99999' } }, 3_600_000],
    ['the hour is used up', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': inSeconds(300) } }, 300_000],
    ['only words', { status: 403, body: { message: 'You have exceeded a secondary rate limit.' } }, 60_000],
    ['too many requests', { status: 429 }, 60_000],
  ]) {
    github.fail(answer);
    const { retry, waitMs, message } = await problemOf(repository.read());
    assert.ok(retry && about(waitMs, wait), `${what}: ${waitMs} instead of ${wait}`);
    assert.match(message, /short break/);
  }
});

test('waiting helps when GitHub is broken, but not when the key or the request is wrong', async (t) => {
  const { github, repository } = await setUp(t, { files: { 'README.md': 'x' } });
  for (const [answer, retry, message] of [
    [{ status: 500 }, true, /has a problem at the moment \(500\)/], [{ status: 503 }, true, /\(503\)/], [{ drop: true }, true, /cannot be reached/],
    [{ status: 401 }, false, /does not accept the storage key/], [{ status: 403 }, false, /"Contents"/], [{ status: 404 }, false, /cannot open the repository/], [{ status: 422 }, false, /\(422\)/],
  ]) {
    github.fail(answer);
    const problem = await problemOf(repository.read());
    assert.equal(problem.retry, retry, JSON.stringify(answer));
    assert.equal(problem.waitMs, 0);
    assert.match(problem.message, message);
  }
});

test('answers to a save: each kind of refusal is recognised', async (t) => {
  const { github, repository } = await setUp(t, { files: { 'README.md': 'x' } });
  const { head } = await repository.read();
  const save = () => repository.commit({ head, message: 'Save', write: [{ path: 'a.txt', data: Buffer.from('a') }], remove: [] });
  for (const [type, reason, expected] of [
    ['STALE_DATA', '', { stale: true, retry: true }], ['', 'Expected branch to point to "1" but it did not.', { stale: true, retry: true }],
    ['RATE_LIMITED', '', { stale: false, retry: true, waitMs: 60_000 }], ['NOT_FOUND', '', { stale: false, retry: false }],
    ['FORBIDDEN', '', { retry: false }], ['INSUFFICIENT_SCOPES', '', { retry: false }], ['', 'Resource not accessible by personal access token', { retry: false }],
    ['SOMETHING_NEW', 'who knows', { stale: false, retry: true, waitMs: 0 }],
  ]) {
    github.fail({ status: 200, body: { data: null, errors: [{ type, message: reason }] } });
    const problem = await problemOf(save());
    for (const [name, value] of Object.entries(expected)) assert.equal(problem[name], value, `${type || reason}: ${name}`);
  }
  github.fail(null);
  await save();
  assert.equal(github.files.get('a.txt').toString(), 'a');
});

test('a repository can belong to someone else, and its main branch can have another name', async (t) => {
  const { github } = await setUp(t);
  github.branch = 'trunk';
  const repository = openRepository({ ...github.storage, name: 'tester/eternal-quizzes' });
  const { head, files, id } = await repository.read();
  assert.deepEqual([[...files.keys()], id], [['README.md'], String(github.id)]);
  assert.equal(github.calls.includes('GET /user'), false, 'no need to ask whose key it is');
  const next = await repository.commit({ head, message: 'Save', write: [{ path: 'a.txt', data: Buffer.from('a') }], remove: ['README.md'] });
  assert.deepEqual([...(await repository.read()).files.keys()], ['a.txt']);
  assert.equal(await repository.read(next), null, 'nothing new since then');
});
