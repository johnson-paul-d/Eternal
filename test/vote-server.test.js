// Voting games over real connections: who may do what, what every page is sent, and surviving a restart.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import { io as connect } from 'socket.io-client';
import { makeSeal } from '../src/vote-server.js';
import { FakeClock, makeQuiz, secretFor, startServer } from './helpers.js';

const PASSWORD = 'test-only-password';
const NAMES = Array.from({ length: 45 }, (_, i) => `Colleague ${String(i + 1).padStart(2, '0')}`);
const QUESTIONS = Array.from({ length: 17 }, (_, i) => `Question number ${i + 1}?`);

let server;
const sockets = [];
before(async () => { server = await startServer(); });
after(async () => { sockets.forEach((socket) => socket.disconnect()); await server.stop(); });

/** Connects a page, and keeps everything it is ever sent. */
async function page(url = server.url) {
  const socket = connect(`${url}/vote`, { transports: ['websocket'], forceNew: true, reconnection: false });
  sockets.push(socket);
  socket.log = [];
  socket.onAny((event, data) => socket.log.push({ event, data }));
  socket.ask = async (event, payload) => {
    const reply = await socket.timeout(5000).emitWithAck(event, payload);
    socket.log.push({ event: `reply:${event}`, data: reply });
    return reply;
  };
  await once(socket, 'connect');
  return socket;
}
/** Opens a vote as the host. It ends with the test, because only a few can be open at once. */
async function openVote(t, { url, names = NAMES, questions = QUESTIONS } = {}) {
  const host = await page(url);
  const { token } = await host.ask('host:login', { password: PASSWORD });
  const { state, error } = await host.ask('host:create', { title: 'Awards', names, questions });
  assert.equal(error, undefined);
  t.after(() => host.connected && host.ask('host:end', { code: state.code }).catch(() => {}));
  const phones = [];
  const join = async (n, at = url) => { const phone = await page(at); phone.joined = await phone.ask('phone:join', { code: state.code, secret: secretFor(n) }); phones.push(phone); return phone; };
  return { host, token, code: state.code, join, phones };
}
/** Presses the host's button and returns the new view of the big screen. */
async function press(host, code) {
  const { data } = host.log.findLast(({ event, data: seen }) => event === 'state' || seen?.state);
  const { step } = data.state ?? data;
  const moved = new Promise((resolve) => {
    const look = (state) => { if (state.step !== step) { host.off('state', look); resolve(state); } };
    host.on('state', look);
  });
  assert.equal((await host.ask('host:next', { code, step })).ok, true, step);
  return moved;
}
/** A server of its own for one test. It also stops if the test fails. */
async function ownServer(t) {
  const own = await startServer();
  let stopped;
  own.end = () => (stopped ??= own.stop());
  t.after(own.end);
  return own;
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

test('voting pages are served, and other addresses still behave as before', async () => {
  for (const path of ['/vote', '/vote/host', '/', '/admin', '/board', '/board/host']) assert.equal((await fetch(server.url + path)).status, 200, path);
});

test('only the host can create, open, move on, end or restore a vote', async (t) => {
  const { code } = await openVote(t);
  const stranger = await page();
  for (const event of ['host:create', 'host:open', 'host:next', 'host:end', 'host:restore', 'host:qr']) {
    assert.equal((await stranger.ask(event, { code, step: 'lobby-0', title: 'x', names: ['a', 'b'], questions: ['q'] })).signedOut, true, event);
  }
  assert.match((await stranger.ask('host:login', { password: 'wrong' })).error, /not right/);
  assert.equal((await stranger.ask('host:resume', { token: 'x' })).ok, false);
});

/** Plays all questions with these votes, and returns the podiums and everything each page was sent. */
async function playAll(t, ballots) {
  const { host, code, join } = await openVote(t);
  const phones = [];
  for (let i = 0; i < ballots[0].length; i++) phones.push(await join(i + 1));
  let state = await press(host, code);
  for (const ballot of ballots) {
    assert.equal(state.phase, 'voting');
    await Promise.all(phones.map((phone, i) => phone.ask('phone:vote', { step: state.step, choice: ballot[i] }).then((reply) => assert.equal(reply.ok, true))));
    state = await press(host, code);
  }
  const podiums = [];
  while (podiums.length <= ballots.length) {
    state = await press(host, code);
    if (state.podium) podiums.push(state.podium);
  }
  await settle();
  return { podiums, host: host.log, phones: phones.map((phone) => phone.log) };
}

test('40 phones and 17 questions: the winners are right, and nothing gives them away before their podium', async (t) => {
  let seed = 11;
  const random = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const make = (first) => QUESTIONS.map((_, q) => Array.from({ length: 40 }, (_, phone) => (phone === 0 ? first[q] : random(random(2) ? 6 : NAMES.length))));
  const own = QUESTIONS.map(() => random(NAMES.length)); // The first phone votes the same both times. Everyone else does not.
  const [one, two] = [make(own), make(own)];
  const [a, b] = [await playAll(t, one), await playAll(t, two)];

  // The winners match a count made here.
  for (const [ballots, { podiums }] of [[one, a], [two, b]]) {
    [...ballots, ballots.flat()].forEach((votes, i) => {
      const counts = NAMES.map((_, person) => votes.filter((choice) => choice === person).length);
      const top = Math.max(...counts);
      assert.deepEqual([podiums[i][0].votes, podiums[i][0].names], [top, NAMES.filter((_, person) => counts[person] === top)], `podium ${i + 1}`);
    });
  }

  // Two votes with different results have to look exactly the same to every page. Whatever differs would be a leak.
  // The backup is made in the background, so only its number and its contents are checked, not the moment it arrives.
  const backups = (log) => log.filter(({ event }) => event === 'backup');
  const plain = (log) => log.filter(({ event }) => event !== 'backup').map(({ event, data }) => {
    const { token, votes, ...rest } = data ?? {};
    const view = rest.state ?? rest;
    if (view.podium) assert.match(view.phase, /^(podium|starPodium)$/);
    const { code, podium, elapsedMs, ...seen } = view;
    return { event, seen };
  });
  assert.deepEqual(plain(a.host), plain(b.host), 'the big screen');
  assert.deepEqual(plain(a.phones[0]), plain(b.phones[0]), 'a phone');
  for (const { phones } of [a, b]) for (const log of phones) assert.doesNotMatch(JSON.stringify(log), /"(podium|totals|voted)":/, 'phones never get a result');
  // The backup is the one thing that holds the totals. It has to be unreadable.
  assert.equal(backups(a.host).length, backups(b.host).length);
  for (const { data } of backups(a.host)) {
    assert.deepEqual(Object.keys(data).sort(), ['code', 'sealed']);
    assert.doesNotMatch(Buffer.from(data.sealed, 'base64').toString('latin1'), /Colleague|totals|Question/);
  }
});

test('a restart in the middle loses nothing: same code, same totals, and phones come back', async (t) => {
  const first = await ownServer(t);
  const { host, code, join } = await openVote(t, { url: first.url });
  const phones = await Promise.all(Array.from({ length: 12 }, (_, i) => join(i + 1)));
  const ballots = QUESTIONS.map((_, q) => phones.map((_, i) => (q * 5 + i * i) % 9));
  const voteOn = (crowd, state) => Promise.all(crowd.map((phone, i) => phone.ask('phone:vote', { step: state.step, choice: ballots[state.number - 1][i] })));
  let state = await press(host, code);
  for (let q = 0; q < 9; q++) { await voteOn(phones, state); state = await press(host, code); }
  await voteOn(phones.slice(0, 5), state); // The tenth question is open, and some have voted already.
  await settle();
  const { sealed } = host.log.findLast(({ event }) => event === 'backup').data;
  await first.end();

  const second = await ownServer(t);
  const back = await page(second.url);
  assert.equal((await back.ask('host:restore', { sealed })).signedOut, true, 'not without signing in');
  await back.ask('host:login', { password: PASSWORD });
  const early = await page(second.url);
  assert.equal((await early.ask('phone:join', { code, secret: secretFor(1) })).unknown, true, 'phones may be back before the host');
  ({ state } = await back.ask('host:restore', { sealed }));
  assert.deepEqual([state.code, state.step, state.voted], [code, 'voting-10', 0]);
  const again = await Promise.all(phones.map(async (_, i) => { const phone = await page(second.url); assert.equal((await phone.ask('phone:join', { code, secret: secretFor(i + 1) })).state.yourVote, null); return phone; }));
  while (state.phase === 'voting') { await voteOn(again, state); state = await press(back, code); }
  const podiums = [];
  while (podiums.length < 18) { state = await press(back, code); if (state.podium) podiums.push(state.podium); }
  [...ballots, ballots.flat()].forEach((votes, i) => {
    const counts = NAMES.map((_, person) => votes.filter((choice) => choice === person).length);
    assert.equal(podiums[i][0].votes, Math.max(...counts), `podium ${i + 1}`);
    assert.deepEqual(podiums[i][0].names, NAMES.filter((_, person) => counts[person] === Math.max(...counts)), `podium ${i + 1}`);
  });
  // A second page that still has an older backup must not turn back the clock.
  assert.equal((await back.ask('host:restore', { sealed })).state.phase, 'starPodium');
});

test('a backup opens only with the same password, and only if nobody changed it', async (t) => {
  const seal = makeSeal('one');
  const sealed = await seal.close({ version: 1, totals: [[1, 2]] });
  assert.deepEqual(await seal.open(sealed), { version: 1, totals: [[1, 2]] });
  assert.equal(await makeSeal('two').open(sealed), null);
  const bytes = Buffer.from(sealed, 'base64');
  bytes[bytes.length - 1] ^= 1;
  assert.equal(await seal.open(bytes.toString('base64')), null);
  for (const junk of ['', 'x', null, 7, {}, sealed.slice(0, 20)]) assert.equal(await seal.open(junk), null);
  const { host } = await openVote(t);
  assert.match((await host.ask('host:restore', { sealed })).error, /cannot be opened/);
});

test('the same phone in two tabs has one vote, and both show it', async (t) => {
  const { host, code, join } = await openVote(t);
  const [tab, other] = [await join(1), await join(1)];
  const state = await press(host, code);
  assert.equal(state.phones, 1);
  await tab.ask('phone:vote', { step: state.step, choice: 3 });
  await settle();
  assert.equal(other.log.at(-1).data.yourVote, 3);
  tab.disconnect();
  await settle();
  assert.deepEqual((({ phones, voted }) => [phones, voted])((await host.ask('host:open', { code })).state), [1, 1]);
});

test('ending a vote tells everyone, and phones that come later as well', async (t) => {
  const { host, code, join } = await openVote(t);
  const phone = await join(1);
  const told = [once(phone, 'ended'), once(host, 'ended')];
  await host.ask('host:end', { code });
  await Promise.all(told);
  assert.match((await phone.ask('phone:vote', { step: 'voting-1', choice: 1 })).error, /ended/);
  assert.equal((await (await page()).ask('phone:join', { code, secret: secretFor(1) })).over, true);
  const { sealed } = host.log.find(({ event }) => event === 'backup').data;
  assert.match((await host.ask('host:restore', { sealed })).error, /ended/, 'an old backup does not bring it back');
});

test('a vote waits 12 hours for the host, and then ends', async (t) => {
  const clock = new FakeClock();
  const { mountVote } = await import('../src/vote-server.js');
  const { Server } = await import('socket.io');
  const { default: express } = await import('express');
  const app = express();
  const own = mountVote(app, { hostPassword: PASSWORD, clock });
  const http = app.listen(0);
  await once(http, 'listening');
  const io = new Server(http);
  t.after(() => io.close());
  own.attach(io);
  await openVote(t, { url: `http://localhost:${http.address().port}` });
  clock.tick(11.9 * 3_600_000); own.sweep();
  assert.equal(own.votes.size, 1);
  clock.tick(0.2 * 3_600_000); own.sweep();
  assert.equal(own.votes.size, 0);
});

test('junk never crashes it, one connection cannot flood it, and guessing passwords gets slow', async (t) => {
  const socket = await page();
  for (const event of ['phone:join', 'phone:vote', 'host:login', 'host:next']) {
    for (const junk of [null, 'x', [], { code: {}, step: {}, choice: {} }]) assert.equal((await socket.ask(event, junk)).ok, false, event);
  }
  socket.emit('phone:join');
  const replies = await Promise.all(Array.from({ length: 60 }, () => socket.ask('phone:join', { code: '1' })));
  assert.match(replies.at(-1).error, /too fast/);
  const lone = await ownServer(t);
  const guesser = await page(lone.url);
  for (let i = 0; i < 30; i++) await guesser.ask('host:login', { password: 'guess' });
  assert.match((await guesser.ask('host:login', { password: PASSWORD })).error, /Too many/);
});

test('a vote and a quiz run side by side without touching each other', async (t) => {
  const { socket: quizHost, code: quizCode } = await server.host(makeQuiz([{ correct: 1 }]));
  const game = server.games.get(quizCode);
  const { host, code, join } = await openVote(t);
  await join(1);
  const player = await server.client();
  await player.ask('player:join', { code: quizCode, name: 'Ana', secret: secretFor(1) });
  await quizHost.ask('host:control', { code: quizCode, type: 'start', phaseId: game.phaseId });
  const state = await press(host, code);
  assert.equal(state.phase, 'voting');
  while (game.phase === 'intro') await settle();
  assert.equal((await player.ask('player:answer', { questionId: game.questionId, choice: 1 })).ok, true);
  assert.equal(game.phase, 'reveal');
  await host.ask('host:end', { code });
  assert.equal(server.games.has(quizCode), true);
  assert.ok([...game.players.values()][0].score > 900);
});
