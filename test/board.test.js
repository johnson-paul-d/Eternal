import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import { io as connect } from 'socket.io-client';
import { Board, BOARD_LIMITS, checkDetails, lengthOf, tidy } from '../src/board.js';
import { photoType } from '../src/board-server.js';
import { FakeClock, makeQuiz, secretFor, startServer } from './helpers.js';

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);

function makeBoard() {
  let id = 0;
  const changes = [];
  const board = new Board({ code: '123456', name: 'Priya', headline: 'Thank you', photo: { key: 'k' }, clock: new FakeClock(), newId: () => `id${++id}`, onChange: () => changes.push(1) });
  const person = (n) => board.join(secretFor(n)).person;
  return { board, person, changes };
}

// ---- Rules ----

test('board: messages are tidied, limited and shown with their author', () => {
  const { board, person } = makeBoard();
  const ana = person(1);
  assert.match(board.post(ana, { author: 'x'.repeat(41), text: 'Hi' }).error, /your name/);
  assert.match(board.post(ana, { author: 'Ana', text: ' \n ' }).error, /Write a message/);
  assert.match(board.post(ana, { author: 'Ana', text: 'x'.repeat(201) }).error, /200 characters/);
  assert.match(board.post(ana, { author: 'Ana', text: { a: 1 } }).error, /Write a message/);
  assert.ok(board.post(ana, { author: ' Ana ', text: 'Well\n done\u202e! ' }).id);
  assert.deepEqual(board.hostView().messages.map((m) => [m.author, m.text]), [['Ana', 'Well done!']]);
});

test('board: names are optional, and an unsigned message says nothing about who wrote it', () => {
  const { board, person } = makeBoard();
  for (const author of [undefined, '', '   ', '\u200b', null, 7]) assert.ok(board.post(person(1), { author, text: 'Thank you' }).id || true);
  assert.equal(board.hostView().messages.length, 5);
  assert.deepEqual([...new Set(board.hostView().messages.map((m) => m.author))], ['']);
  assert.deepEqual(Object.keys(board.hostView().messages[0]).sort(), ['author', 'id', 'order', 'text']);
});

test('board: emoji, Tamil and Hindi are counted as people see them, and HTML stays as text', () => {
  const { board, person } = makeBoard();
  assert.equal(lengthOf('👩‍👩‍👧‍👦'), 1);
  assert.ok(board.post(person(1), { author: 'A', text: '🎉'.repeat(200) }).id);
  assert.ok(board.post(person(1), { author: 'A', text: 'நன்றி வணக்கம்' }).id);
  assert.ok(board.post(person(1), { author: 'A', text: '<img src=x onerror=alert(1)>' }).id);
  assert.equal(board.hostView().messages[2].text, '<img src=x onerror=alert(1)>');
  assert.equal(tidy('\u200d\ufe0f'), '');
});

test('board: five messages each, and a retry never posts twice', () => {
  const { board, person } = makeBoard();
  const ana = person(1);
  const first = board.post(ana, { author: 'Ana', text: 'One', requestId: 'r1' });
  assert.deepEqual(board.post(ana, { author: 'Ana', text: 'One', requestId: 'r1' }), first);
  for (let i = 2; i <= BOARD_LIMITS.perPerson; i++) assert.ok(board.post(ana, { author: 'Ana', text: `No ${i}`, requestId: `r${i}` }).id);
  assert.match(board.post(ana, { author: 'Ana', text: 'Six', requestId: 'r6' }).error, /up to 5/);
  assert.equal(board.messages.size, 5);
});

test('board: people can change only their own messages, and nothing once locked', () => {
  const { board, person } = makeBoard();
  const [ana, ben] = [person(1), person(2)];
  const { id } = board.post(ana, { author: 'Ana', text: 'Helo' });
  assert.ok(board.edit(ben, id, { author: 'Ben', text: 'Hacked' }).error);
  assert.ok(board.withdraw(ben, id).error);
  assert.ok(board.edit(ana, id, { author: 'Ana', text: 'Hello' }).id);
  board.setLocked(true);
  assert.match(board.post(ben, { author: 'Ben', text: 'Late' }).error, /closed/);
  assert.match(board.edit(ana, id, { author: 'Ana', text: 'Later' }).error, /closed/);
  assert.match(board.withdraw(ana, id).error, /closed/);
  assert.equal(board.hostView().messages[0].text, 'Hello');
  board.setLocked(false);
  assert.deepEqual(board.withdraw(ana, id), {});
  assert.equal(board.messages.size, 0);
});

test('board: coming back with the same secret keeps your messages, and nobody sees who wrote others', () => {
  const { board, person } = makeBoard();
  board.post(person(1), { author: 'Ana', text: 'Mine' });
  board.post(person(2), { author: 'Ben', text: 'His' });
  assert.deepEqual(board.personView(person(1)).yours.map((m) => m.text), ['Mine']);
  assert.equal(board.people.size, 2);
  assert.ok(!JSON.stringify(board.hostView()).includes('owner'));
});

test('board: stops at 150 messages', () => {
  const { board, person } = makeBoard();
  for (let i = 0; i < 150; i++) assert.ok(board.post(person(Math.floor(i / 5)), { author: 'A', text: `m${i}` }).id);
  assert.match(board.post(person(99), { author: 'A', text: 'one more' }).error, /full/);
});

test('board: name and headline are required and limited', () => {
  assert.match(checkDetails({ name: '', headline: 'x' }).error, /name/);
  assert.match(checkDetails({ name: 'x', headline: '' }).error, /headline/);
  assert.match(checkDetails({ name: 'x'.repeat(41), headline: 'x' }).error, /40/);
  assert.deepEqual(checkDetails({ name: ' Priya  Raman ', headline: 'Bye' }), { name: 'Priya Raman', headline: 'Bye' });
});

test('board: only real JPG, PNG and WebP files pass', () => {
  assert.equal(photoType(JPEG), 'image/jpeg');
  assert.equal(photoType(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(80)])), 'image/png');
  assert.equal(photoType(Buffer.concat([Buffer.from('RIFF0000WEBP'), Buffer.alloc(80)])), 'image/webp');
  for (const bad of ['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'.padEnd(90), '<html>'.padEnd(90), 'GIF89a'.padEnd(90)]) assert.equal(photoType(Buffer.from(bad)), null);
  assert.equal(photoType(undefined), null);
});

// ---- Over the wire ----

let server;
before(async () => { server = await startServer(); });
after(() => server.stop());
const sockets = [];
after(() => sockets.forEach((s) => s.disconnect()));

async function client(url = server.url) {
  const socket = connect(`${url}/board`, { transports: ['websocket'], forceNew: true, reconnection: false });
  sockets.push(socket);
  socket.ask = (event, payload) => socket.timeout(3000).emitWithAck(event, payload);
  await once(socket, 'connect');
  return socket;
}
const upload = (token, body = JPEG, url = server.url) => fetch(`${url}/board/photo`, { method: 'POST', body, headers: { authorization: `Bearer ${token}`, 'content-type': 'image/jpeg' } });
async function newBoard(url = server.url) {
  const host = await client(url);
  const { token } = await host.ask('host:login', { password: 'test-only-password' });
  const { photoKey } = await (await upload(token, JPEG, url)).json();
  const { state } = await host.ask('host:create', { name: 'Priya', headline: 'Thank you', photoKey });
  return { host, token, code: state.code, state };
}

test('board server: pages are served, and other addresses still behave as before', async () => {
  for (const path of ['/board', '/board/host', '/', '/host']) assert.equal((await fetch(server.url + path)).status, 200, path);
});

test('board server: only the host can upload, create, remove, lock and end', async () => {
  const { code } = await newBoard();
  const stranger = await client();
  assert.equal((await upload('nope')).status, 401);
  for (const event of ['host:create', 'host:open', 'host:remove', 'host:lock', 'host:end', 'host:qr']) {
    assert.match((await stranger.ask(event, { code, locked: true })).error, /Sign in/, event);
  }
  assert.equal((await stranger.ask('host:login', { password: 'wrong' })).ok, false);
  assert.equal((await stranger.ask('host:resume', { token: 'x' })).ok, false);
});

test('board server: refuses files that are too large or not photos', async () => {
  const { token } = await newBoard();
  assert.equal((await upload(token, Buffer.from('<svg onload=alert(1)>'.padEnd(100)))).status, 415);
  const big = await upload(token, Buffer.concat([JPEG, Buffer.alloc(3.2 * 1024 * 1024)]));
  assert.equal(big.status, 413);
  assert.match((await big.json()).error, /3 MB/);
});

test('board server: messages reach the host live, and survive refreshes on both sides', async () => {
  const { host, token, code, state } = await newBoard();
  const ana = await client();
  const joined = await ana.ask('person:join', { code, secret: secretFor(1) });
  assert.equal(joined.state.name, 'Priya');
  assert.equal(joined.state.messages, undefined, "colleagues are not sent each other's messages");
  assert.equal((await fetch(server.url + joined.state.photoUrl)).headers.get('content-type'), 'image/jpeg');
  const live = once(host, 'state');
  await ana.ask('person:post', { author: 'Ana', text: 'Thank you!', requestId: 'a' });
  assert.equal((await live)[0].messages[0].text, 'Thank you!');
  ana.disconnect(); host.disconnect();
  const back = await client();
  assert.deepEqual((await back.ask('person:join', { code, secret: secretFor(1) })).state.yours.map((m) => m.text), ['Thank you!']);
  const again = await client();
  assert.ok((await again.ask('host:resume', { token })).boards.some((b) => b.code === code && b.messageCount === 1));
  assert.equal((await again.ask('host:open', { code })).state.photoUrl, state.photoUrl);
});

test('board server: ending a board deletes its photo and messages', async () => {
  const { host, code, state } = await newBoard();
  const ana = await client();
  await ana.ask('person:join', { code, secret: secretFor(1) });
  const told = once(ana, 'ended');
  await host.ask('host:end', { code });
  await told;
  assert.equal((await fetch(server.url + state.photoUrl)).status, 404);
  assert.match((await ana.ask('person:post', { author: 'A', text: 'x' })).error, /ended/);
  assert.match((await ana.ask('person:join', { code, secret: secretFor(1) })).error, /No board/);
});

test('board server: an idle board is deleted after 3 hours', async () => {
  const clock = new FakeClock();
  const { mountBoard } = await import('../src/board-server.js');
  const { Server } = await import('socket.io');
  const { default: express } = await import('express');
  const app = express();
  const own = mountBoard(app, { hostPassword: 'test-only-password', clock });
  const http = app.listen(0);
  await once(http, 'listening');
  const io = new Server(http);
  own.attach(io);
  const url = `http://localhost:${http.address().port}`;
  const { state } = await newBoard(url);
  clock.tick(2.9 * 3_600_000); own.sweep();
  assert.equal(own.boards.size, 1);
  clock.tick(0.2 * 3_600_000); own.sweep();
  assert.equal(own.boards.size, 0);
  assert.equal(own.photos.size, 0);
  assert.equal((await fetch(url + state.photoUrl)).status, 404);
  await io.close();
});

test('board server: junk never crashes it, and one connection cannot flood it', async () => {
  const socket = await client();
  for (const event of ['person:join', 'person:post', 'person:edit', 'person:delete', 'host:login']) {
    for (const junk of [null, 'x', [], { code: {} }]) assert.equal((await socket.ask(event, junk)).ok, false);
  }
  socket.emit('person:join');
  const replies = await Promise.all(Array.from({ length: 60 }, () => socket.ask('person:join', { code: '1' })));
  assert.match(replies.at(-1).error, /too fast/);
});

test('board and quiz run side by side without touching each other', async () => {
  const { socket: quizHost, code: quizCode } = await server.host(makeQuiz([{ correct: 1 }]));
  const game = server.games.get(quizCode);
  const { host, code } = await newBoard();
  const colleague = await client();
  const player = await server.client();
  assert.match((await colleague.ask('person:join', { code: quizCode, secret: secretFor(1) })).error ?? '', quizCode === code ? /^$/ : /No board/);
  assert.match((await player.ask('player:join', { code, name: 'Ana', secret: secretFor(1) })).error ?? '', quizCode === code ? /^$/ : /No game/);
  assert.equal((await player.ask('person:join', { code, secret: secretFor(1) }).catch(() => 'no reply')), 'no reply', 'the quiz connection does not know board messages');

  await player.ask('player:join', { code: quizCode, name: 'Ana', secret: secretFor(1) });
  await quizHost.ask('host:control', { code: quizCode, type: 'start', phaseId: game.phaseId });
  // 40 colleagues post at once while the question is on screen.
  const crowd = await Promise.all(Array.from({ length: 40 }, () => client()));
  await Promise.all(crowd.map(async (socket, i) => {
    await socket.ask('person:join', { code, secret: secretFor(100 + i) });
    assert.equal((await socket.ask('person:post', { author: `Colleague ${i}`, text: `Message ${i}`, requestId: 'x' })).ok, true);
  }));
  assert.equal((await host.ask('host:open', { code })).state.messages.length, 40);
  while (game.phase === 'intro') await new Promise((resolve) => setTimeout(resolve, 50));
  const askedAt = performance.now();
  assert.equal((await player.ask('player:answer', { questionId: game.questionId, choice: 1 })).ok, true);
  assert.ok(performance.now() - askedAt < 500);
  assert.equal(game.phase, 'reveal');
  await host.ask('host:end', { code });
  assert.equal(server.games.has(quizCode), true, 'ending the board leaves the quiz running');
  assert.ok([...game.players.values()][0].score > 900);
});
