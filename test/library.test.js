// Quizzes saved online: what is written to GitHub, who gets to see it, and what happens when things go wrong.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newQuestion } from '../public/js/quiz-format.js';
import { startGitHub } from './fake-github.js';
import { makeQuiz, secretFor, startServer } from './helpers.js';

const photo = (n, size = 60) => `data:image/webp;base64,${Buffer.alloc(size, n).toString('base64')}`;
const photoQuiz = (title, ...links) => ({ ...makeQuiz([]), title, questions: [{ ...newQuestion('pictures'), text: 'Which one is ours?', answers: links.map(() => ''), pictures: links, correct: 0 }] });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (check, what = 'something') => {
  for (let i = 0; i < 300; i++) { if (await check()) return; await pause(10); }
  assert.fail(`timed out waiting for ${what}`);
};

/** Starts the stand-in GitHub and an app that uses it, and stops both after the test. */
async function setUp(t, options) {
  const github = await startGitHub(options);
  const servers = [];
  t.after(async () => { for (const server of servers) await server.stop(); await github.stop(); });
  const start = async () => { const server = await startServer({ storage: github.storage }); servers.push(server); return server; };
  const signIn = async (server, by) => {
    const socket = await server.client();
    await socket.ask('host:login', { password: 'test-only-password' });
    socket.by = by;
    socket.keep = (id, quiz, base) => socket.ask('host:keep', { id, quiz, base, by, created: 1000 });
    socket.list = async () => (await socket.ask('host:library')).quizzes;
    socket.news = () => socket.log.filter(({ event }) => event === 'library').map(({ args }) => args[0]);
    return socket;
  };
  return { github, start, signIn };
}

test('without a storage key nothing is saved online, and the app says so', async (t) => {
  const server = await startServer();
  t.after(() => server.stop());
  const socket = await server.client();
  await socket.ask('host:login', { password: 'test-only-password' });
  assert.deepEqual(await socket.ask('host:library'), { off: true, ok: true });
  assert.equal((await socket.ask('host:keep', { id: 'a', quiz: makeQuiz([{}]) })).off, true);
});

test('a quiz saved in one browser is there in the next one, and after a restart', async (t) => {
  const { github, start, signIn } = await setUp(t);
  const server = await start();
  const ana = await signIn(server, 'ana');
  assert.deepEqual(await ana.list(), []);
  assert.equal(github.commits.length, 1, 'an empty repository is prepared first');
  assert.match(github.files.get('README.md').toString(), /Keep this repository private/);
  const saved = await ana.keep('first', makeQuiz([{}, { correct: 2 }]));
  assert.equal(saved.ok, true);
  assert.equal(github.quizzes().first.questions[1].correct, 2, 'it was on GitHub before the app called it saved');
  assert.equal(github.commits.at(-1).message, 'Save "Test quiz"');

  const ben = await signIn(server, 'ben');
  const [seen] = await ben.list();
  assert.deepEqual([seen.id, seen.version, seen.created, seen.quiz.title, seen.quiz.questions.length], ['first', saved.version, 1000, 'Test quiz', 2]);

  const [after] = await (await signIn(await start(), 'cleo')).list();
  assert.deepEqual(after, seen, 'exactly the same after a restart');

  // Browsers can tell when the repository is not the same one any more.
  const { library } = await ben.ask('host:library');
  assert.equal(library, String(github.id));
  github.startOver();
  const later = await (await signIn(await start(), 'dan')).ask('host:library');
  assert.deepEqual([later.quizzes, later.library === library], [[], false]);
});

test('other signed-in pages hear about changes at once. Strangers and signed-out pages never do', async (t) => {
  const { start, signIn } = await setUp(t);
  const server = await start();
  const [ana, ben, gone, stranger] = [await signIn(server, 'ana'), await signIn(server, 'ben'), await signIn(server, 'gone'), await server.client()];
  await gone.ask('host:logout');
  const player = await server.client();
  await ana.keep('q1', makeQuiz([{}]));
  await until(() => ben.news().length === 1, 'news of the new quiz');
  assert.equal(ben.news()[0].quiz.title, 'Test quiz');
  await ana.ask('host:forget', { id: 'q1' });
  await until(() => ben.news().length === 2, 'news of the deletion');
  assert.deepEqual(ben.news()[1], { id: 'q1', gone: true });
  assert.equal(ana.news().length, 0, 'the page that made the change is not told');
  for (const socket of [stranger, gone, player]) {
    assert.equal(socket.log.some(({ event }) => event === 'library'), false);
    for (const [event, payload] of [['host:library', {}], ['host:keep', { id: 'x', quiz: makeQuiz([{}]) }], ['host:forget', { id: 'q1' }], ['host:missing', { links: [] }]]) {
      assert.match((await socket.ask(event, payload)).error, /Sign in as host/, event);
    }
  }
});

test('unfinished quizzes are kept exactly as they are', async (t) => {
  const { github, start, signIn } = await setUp(t);
  const ana = await signIn(await start(), 'ana');
  const quiz = { title: '', questions: [{ ...newQuestion(), text: 'Half done', answers: ['', 'B', '', ''], correct: 1 }, newQuestion('pictures'), newQuestion('custom')] };
  assert.equal((await ana.keep('draft', quiz)).ok, true);
  const [entry] = await ana.list();
  assert.deepEqual(entry.quiz.questions[0].answers, ['', 'B', '', '']);
  assert.equal(entry.quiz.questions[0].correct, 1);
  assert.equal(entry.quiz.questions[1].pictures.length, 4);
  assert.equal(github.commits.at(-1).message, 'Save "Untitled quiz"');
});

test('photos are stored once as real picture files, loaded back after a restart, and tidied up', async (t) => {
  const { github, start, signIn } = await setUp(t);
  const server = await start();
  const ana = await signIn(server, 'ana');
  const links = [];
  for (const n of [1, 2, 3]) links.push((await ana.ask('host:picture', { data: photo(n) })).link);
  assert.deepEqual((await ana.ask('host:missing', { links: [...links, `/picture/${'0'.repeat(32)}`, 5] })).missing, [`/picture/${'0'.repeat(32)}`, 5]);
  await ana.keep('one', photoQuiz('One', links[0], links[1]));
  await ana.keep('two', photoQuiz('Two', links[1], links[2]));
  assert.equal(github.photos().length, 3, 'the shared photo is there once');
  assert.deepEqual(github.files.get(`pictures/${links[0].slice(9)}.webp`), Buffer.alloc(60, 1), 'the file is the picture itself');
  assert.equal((await ana.keep('bad', photoQuiz('Bad', links[0], `/picture/${'1'.repeat(32)}`))).missingPictures, true);

  const later = await start();
  const ben = await signIn(later, 'ben');
  await ben.list();
  assert.deepEqual((await ben.ask('host:missing', { links })).missing, [], 'nothing has to be sent again');
  const response = await fetch(`${later.url}${links[2]}`);
  assert.equal(response.headers.get('content-type'), 'image/webp');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.alloc(60, 3));

  // A game started from the stored quiz has its photos at hand, also for phones.
  const { state } = await ben.ask('host:create', { quiz: (await ben.list())[0].quiz });
  assert.ok(state, 'the game starts');
  const calls = github.calls.length;
  for (const link of links.slice(0, 2)) assert.equal((await fetch(`${later.url}${link}`)).status, 200);
  assert.equal(github.calls.length, calls, 'phones never have to wait for GitHub');

  await ben.ask('host:forget', { id: 'one' });
  assert.deepEqual(github.photos().sort(), links.slice(1).map((link) => `pictures/${link.slice(9)}.webp`).sort(), 'only the photo nobody else uses is removed');
  assert.deepEqual(Object.keys(github.quizzes()), ['two']);
});

test('two people changing the same quiz never overwrite each other', async (t) => {
  const { github, start, signIn } = await setUp(t);
  const server = await start();
  const [ana, ben] = [await signIn(server, 'ana'), await signIn(server, 'ben')];
  const titled = (title) => ({ ...makeQuiz([{}]), title });
  const { version } = await ana.keep('q', titled('Version 1'));
  const second = await ben.keep('q', titled('Ben changed it'), version);
  assert.equal(second.ok, true);
  const clash = await ana.keep('q', titled('Ana changed it too'), version);
  assert.equal(clash.ok, false);
  assert.equal(clash.conflict.quiz.title, 'Ben changed it', 'Ana gets the other version to keep beside hers');
  assert.equal(github.quizzes().q.title, 'Ben changed it');
  assert.equal((await ana.keep('q', titled('Ben changed it'), version)).version, second.version, 'the same words are not a clash');
  // The reply to Ben got lost, so his browser still thinks its version is the old one.
  assert.equal((await ben.keep('q', titled('Ben again'), version)).ok, true);
  // Deleted elsewhere while Ana was still changing it: her version is kept.
  await ben.ask('host:forget', { id: 'q' });
  assert.equal((await ana.keep('q', titled('Ana keeps it'), version)).ok, true);
  assert.equal(github.quizzes().q.title, 'Ana keeps it');
});

test('saving is grouped, and saving the same thing again writes nothing', async (t) => {
  const { github, start, signIn } = await setUp(t);
  const ana = await signIn(await start(), 'ana');
  await ana.list();
  const before = github.commits.length;
  await Promise.all(Array.from({ length: 12 }, (_, i) => ana.keep(`quiz${i}`, { ...makeQuiz([{}]), title: `Quiz ${i}` })));
  assert.equal(Object.keys(github.quizzes()).length, 12);
  assert.ok(github.commits.length - before <= 2, `${github.commits.length - before} commits for 12 quizzes`);
  const now = github.commits.length;
  await ana.keep('quiz3', { ...makeQuiz([{}]), title: 'Quiz 3' });
  assert.equal(github.commits.length, now);
});

test('normal changes are written right away, and a long session is spread out to respect GitHub', async (t) => {
  const { github, start, signIn } = await setUp(t);
  Object.assign(github.storage, { gapMs: 300, quick: 5 });
  const ana = await signIn(await start(), 'ana');
  await ana.list();
  const took = [];
  for (let i = 0; i < 9; i++) {
    const began = Date.now();
    assert.equal((await ana.keep('q', { ...makeQuiz([{}]), title: `Change ${i}` })).ok, true);
    took.push(Date.now() - began);
  }
  assert.ok(took.slice(0, 4).every((ms) => ms < 150), `the first ones are quick: ${took}`);
  assert.ok(took.slice(6).every((ms) => ms > 200), `later ones take turns: ${took}`);
  assert.equal(github.quizzes().q.title, 'Change 8');
});

test('a quiz with many photos is written in parts, with the quiz itself last', async (t) => {
  const { github, start, signIn } = await setUp(t);
  const ana = await signIn(await start(), 'ana');
  const links = [];
  for (let n = 1; n <= 24; n++) links.push((await ana.ask('host:picture', { data: photo(n, 450_000) })).link);
  const quiz = { title: 'Heavy', questions: Array.from({ length: 6 }, (_, i) => photoQuiz('', ...links.slice(i * 4, i * 4 + 4)).questions[0]) };
  assert.equal((await ana.keep('heavy', quiz)).ok, true);
  const parts = github.commits.filter(({ added }) => added);
  assert.equal(parts.length, 3);
  assert.deepEqual(parts.map(({ added }) => added.includes('quizzes/heavy.json')), [false, false, true]);
  assert.equal(github.photos().length, 24);
});

test('changes made on GitHub, or by another copy of the app, are picked up and never overwritten', async (t) => {
  const { github, start, signIn } = await setUp(t);
  const [here, laptop] = [await start(), await start()];
  const [ana, ben] = [await signIn(here, 'ana'), await signIn(laptop, 'ben')];
  await Promise.all([ana.list(), ben.list()]);
  await ana.keep('from-render', { ...makeQuiz([{}]), title: 'From Render' });
  // The laptop does not know about that yet. Its own save has to fit in around it.
  assert.equal((await ben.keep('from-laptop', { ...makeQuiz([{}]), title: 'From the laptop' })).ok, true);
  assert.deepEqual(Object.keys(github.quizzes()).sort(), ['from-laptop', 'from-render']);
  assert.deepEqual((await ben.list()).map(({ id }) => id).sort(), ['from-laptop', 'from-render']);

  github.edit({ 'quizzes/by-hand.json': JSON.stringify({ title: 'By hand', questions: [] }), 'quizzes/broken.json': '{ oops', 'quizzes/from-render.json': undefined, 'notes.txt': 'hello' });
  assert.equal((await ana.keep('more', { ...makeQuiz([{}]), title: 'More' })).ok, true);
  assert.deepEqual((await ana.list()).map(({ quiz }) => quiz.title).sort(), ['By hand', 'From the laptop', 'More']);
  assert.ok(github.files.has('notes.txt') && github.files.has('quizzes/broken.json'), 'files it does not know are left alone');
});

test('two copies of the app changing the same quiz at the same time: both versions stay', async (t) => {
  const { github, start, signIn } = await setUp(t);
  const [ana, ben] = [await signIn(await start(), 'ana'), await signIn(await start(), 'ben')];
  const titled = (title) => ({ ...makeQuiz([{}]), title });
  const { version } = await ana.keep('q', titled('Before'));
  await until(async () => (await ben.list()).length === 1);
  await ana.keep('q', titled('From Render'), version);
  assert.equal((await ben.keep('q', titled('From the laptop'), version)).ok, true, 'the laptop has not seen that yet');
  await until(() => Object.keys(github.quizzes()).length === 2, 'both versions');
  assert.deepEqual(Object.values(github.quizzes()).map(({ title }) => title).sort(), ['From Render (other version)', 'From the laptop']);
  assert.equal(ben.news().at(-1).quiz.title, 'From Render (other version)', 'open pages hear about it');
});

test('if GitHub saved but its answer got lost, nothing is saved twice', async (t) => {
  const { github, start, signIn } = await setUp(t);
  const ana = await signIn(await start(), 'ana');
  const titled = (title) => ({ ...makeQuiz([{}]), title });
  await ana.keep('q', titled('One'));
  github.loseAnswers = 1;
  assert.equal((await ana.keep('q', titled('Two'))).ok, false, 'the app cannot know yet');
  assert.equal(github.quizzes().q.title, 'Two');
  await until(async () => (await ana.keep('q', titled('Three'))).ok);
  assert.deepEqual(Object.values(github.quizzes()).map(({ title }) => title), ['Three']);
});

test('while GitHub is down right after a restart, no photo is taken for lost', async (t) => {
  const { github, start, signIn } = await setUp(t);
  const ana = await signIn(await start(), 'ana');
  const { link } = await ana.ask('host:picture', { data: photo(9) });
  await ana.keep('q', photoQuiz('Photos', link, link));
  github.fail({ status: 503 });
  const later = await start();
  const ben = await signIn(later, 'ben');
  const reply = await ben.ask('host:missing', { links: [link] });
  assert.deepEqual([reply.ok, reply.missing, reply.storage], [false, undefined, true]);
  github.fail(null);
  assert.deepEqual((await ben.ask('host:missing', { links: [link] })).missing, []);
  github.fail({ status: 503 });
  assert.equal((await fetch(`${later.url}${link}`)).status, 503, 'not "gone", only not available right now');
  github.fail(null);
  assert.equal((await fetch(`${later.url}${link}`)).status, 200);
  assert.equal((await fetch(`${later.url}/picture/${'0'.repeat(32)}`)).status, 404);
});

test('each kind of problem gets a message that says what to do', async (t) => {
  const { github, signIn } = await setUp(t);
  const reason = async ({ storage, ...change }) => {
    const undo = { ...github };
    Object.assign(github, change);
    const server = await startServer({ storage: { ...github.storage, ...storage } });
    const socket = await signIn(server, 'x');
    const list = await socket.ask('host:library');
    const reply = list.ok ? await socket.keep('q', makeQuiz([{}])) : list;
    await server.stop();
    Object.assign(github, { isPrivate: undo.isPrivate, canWrite: undo.canWrite });
    assert.equal(reply.ok, false);
    assert.equal(reply.storage, true);
    assert.doesNotMatch(JSON.stringify(reply), /good-key|bad-key/, 'the key is never shown');
    return reply.error;
  };
  assert.match(await reason({ storage: { key: 'bad-key' } }), /does not accept the storage key/);
  assert.match(await reason({ storage: { name: 'something-else' } }), /cannot open the repository "something-else"/);
  assert.match(await reason({ isPrivate: false }), /public.*Make it private/);
  assert.match(await reason({ canWrite: false }), /"Contents", set to "Read and write"/);
  github.edit({ 'README.md': 'hi' });
  assert.match(await reason({ canWrite: false }), /"Contents", set to "Read and write"/, 'also when the repository was prepared before');
  assert.equal(Object.keys(github.quizzes()).length, 0);
});

test('when GitHub is down the app says so at once, keeps trying, and catches up by itself', async (t) => {
  const { github, start, signIn } = await setUp(t);
  const server = await start();
  const ana = await signIn(server, 'ana');
  await ana.list();
  for (const how of [{ status: 502 }, { drop: true }, { status: 200, body: { errors: [{ message: 'Something went wrong while executing your query.' }] } }]) {
    github.fail({ ...how, only: (call) => call.startsWith('POST') });
    const quiz = { ...makeQuiz([{}]), title: `During ${how.status}` };
    const reply = await ana.keep('q', quiz);
    assert.equal(reply.ok, false);
    assert.match(reply.error, /GitHub/);
    assert.equal((await ana.list())[0].quiz.title, quiz.title, 'other pages already see it');
    github.fail(null);
    await until(async () => (await ana.keep('q', quiz)).ok, 'the save to work again');
    assert.equal(github.quizzes().q.title, quiz.title);
  }
});

test('while GitHub is down, the app waits longer between tries', async (t) => {
  const { github, start, signIn } = await setUp(t);
  const ana = await signIn(await start(), 'ana');
  await ana.list();
  const isWrite = (call) => call.startsWith('POST');
  github.fail({ status: 503, only: isWrite });
  await ana.keep('q', makeQuiz([{}]));
  await pause(700); // With 20 ms after the first failure, then 40, 80, 160 and 320, that is six tries or so.
  const tries = github.calls.filter(isWrite).length;
  assert.ok(tries >= 4 && tries <= 7, `${tries} tries`);
  github.fail(null);
  await until(() => github.quizzes().q, 'the quiz to be saved without anyone asking again');
});

test('there is room for 300 quizzes. After that, old ones can still be changed', async (t) => {
  const { github, start, signIn } = await setUp(t);
  const ana = await signIn(await start(), 'ana');
  await ana.list();
  const replies = await Promise.all(Array.from({ length: 300 }, (_, i) => ana.keep(`q${i}`, { ...makeQuiz([{}]), title: `Quiz ${i}` })));
  assert.ok(replies.every(({ ok }) => ok));
  assert.match((await ana.keep('one-more', makeQuiz([{}]))).error, /room for 300 quizzes/);
  assert.equal((await ana.keep('q7', { ...makeQuiz([{}]), title: 'Changed' })).ok, true);
  assert.deepEqual([Object.keys(github.quizzes()).length, github.quizzes().q7.title], [300, 'Changed']);
});

test('when GitHub asks for a break, the app takes one', async (t) => {
  const { github, start, signIn } = await setUp(t);
  const ana = await signIn(await start(), 'ana');
  await ana.list();
  github.fail({ status: 403, headers: { 'retry-after': '60' }, body: { message: 'You have exceeded a secondary rate limit.' }, only: (call) => call.startsWith('POST') });
  assert.match((await ana.keep('q', makeQuiz([{}]))).error, /short break/);
  const calls = github.calls.length;
  await pause(250);
  assert.equal(github.calls.length, calls, 'no more knocking for now');
});

test('stopping the server first writes what is still waiting', async (t) => {
  const { github, start, signIn } = await setUp(t);
  Object.assign(github.storage, { gapMs: 60_000, quick: 1 });
  const server = await start();
  const ana = await signIn(server, 'ana');
  await ana.keep('q', { ...makeQuiz([{}]), title: 'First' });
  ana.emit('host:keep', { id: 'q', by: 'ana', quiz: { ...makeQuiz([{}]), title: 'Just before the restart' } });
  await until(async () => (await ana.list())[0].quiz.title === 'Just before the restart');
  assert.equal(github.quizzes().q.title, 'First', 'it is waiting its turn');
  const began = Date.now();
  await server.close();
  assert.ok(Date.now() - began < 3000);
  assert.equal(github.quizzes().q.title, 'Just before the restart');
});

test('junk from a broken page cannot harm the saved quizzes', async (t) => {
  const { github, start, signIn } = await setUp(t);
  const server = await start();
  const ana = await signIn(server, 'ana');
  await ana.list();
  for (const id of ['../README', 'a/b', '', 'x'.repeat(41), null, 7, 'a.b']) assert.equal((await ana.keep(id, makeQuiz([{}]))).ok, false, String(id));
  for (const quiz of [null, 'x', { questions: 'no' }, { questions: [null, 5, { kind: 'custom', elements: [null, { type: 'text' }] }] }]) assert.equal((await ana.keep('odd', quiz)).ok, true);
  assert.equal((await ana.keep('odd', { ...makeQuiz([{ image: 'data:text/html;base64,PGI+' }]), theme: { preset: '"><script>' } })).ok, true);
  assert.equal(github.quizzes().odd.questions[0].image, '', 'only real pictures are kept');
  assert.equal(github.quizzes().odd.theme.preset, 'onyx');
  assert.equal((await fetch(`${server.url}/healthz`)).status, 200);
  const player = await server.client();
  assert.equal((await player.ask('player:join', { code: '000000', name: 'A', secret: secretFor(1) })).ok, false);
});
