import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import { FakeClock, makeQuiz, secretFor, startServer } from './helpers.js';

let server;
before(async () => { server = await startServer(); });
after(() => server.stop());

const until = async (check) => {
  for (let i = 0; i < 300; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail('timed out waiting');
};

test('health check and pages are served', async () => {
  const health = await fetch(`${server.url}/healthz`);
  assert.equal(health.status, 200);
  assert.equal(await health.text(), 'ok');
  assert.equal((await fetch(`${server.url}/`)).status, 200);
  assert.equal((await fetch(`${server.url}/host`)).status, 200);
});

test('only a signed-in host can create or control a game', async () => {
  const { code } = await server.host(makeQuiz([{}]));
  const stranger = await server.client();
  for (const [event, payload] of [
    ['host:create', { quiz: makeQuiz([{}]) }], ['host:open', { code }], ['host:control', { code, type: 'lock' }],
    ['host:remove', { code, playerId: 'x' }], ['host:again', { code }], ['host:end', { code }], ['host:qr', { url: 'https://x.test' }],
  ]) {
    const reply = await stranger.ask(event, payload);
    assert.equal(reply.ok, false, event);
    assert.match(reply.error, /Sign in/, event);
  }
  assert.equal((await stranger.ask('host:login', { password: 'wrong' })).ok, false);
  assert.equal((await stranger.ask('host:login', { password: { length: 1 } })).ok, false);
  assert.equal((await stranger.ask('host:resume', { token: 'nope' })).ok, false);
  assert.equal(server.games.get(code).locked, false);
});

test('with no HOST_PASSWORD set, nobody can sign in', async () => {
  const bare = await startServer({ hostPassword: undefined });
  const socket = await bare.client();
  for (const password of [undefined, '', 'undefined', null]) assert.equal((await socket.ask('host:login', { password })).ok, false);
  await bare.stop();
});

test('wrong codes and junk messages get a clear error and do not crash the server', async () => {
  const socket = await server.client();
  assert.match((await socket.ask('player:join', { code: '000000', name: 'Ana', secret: secretFor(1) })).error, /No game has that code/);
  for (const event of ['player:join', 'player:rejoin', 'player:answer', 'host:login', 'host:resume']) {
    for (const junk of [null, 'x', 7, [], { code: {} }, { code: ['1'], secret: {} }]) assert.equal((await socket.ask(event, junk)).ok, false);
  }
  socket.emit('player:join'); // no reply function at all
  assert.equal((await fetch(`${server.url}/healthz`)).status, 200);
});

test('a player who drops off rejoins with the same name and score', async () => {
  const { socket: host, code } = await server.host(makeQuiz([{ correct: 1 }, {}]));
  const game = server.games.get(code);
  const ana = await server.client();
  const ben = await server.client();
  await ana.ask('player:join', { code, name: 'Ana', secret: secretFor(1) });
  await ben.ask('player:join', { code, name: 'Ben', secret: secretFor(2) });
  await host.ask('host:control', { code, type: 'start', phaseId: game.phaseId });
  await until(() => game.phase === 'answering' || game.phase !== 'intro');
  await ana.ask('player:answer', { questionId: game.questionId, choice: 1 });
  ana.disconnect();
  await until(() => game.hostView().connectedCount === 1);
  await ben.ask('player:answer', { questionId: game.questionId, choice: 0 });
  await until(() => game.phase === 'reveal');
  const back = await server.client();
  const { ok, state } = await back.ask('player:rejoin', { code, secret: secretFor(1) });
  assert.equal(ok, true);
  assert.equal(state.name, 'Ana');
  assert.ok(state.score > 900);
  assert.equal(state.result.outcome, 'right');
  assert.equal((await back.ask('player:rejoin', { code, secret: secretFor(99) })).ok, false);
});

test('a host refresh keeps the game going, from any signed-in browser', async () => {
  const { socket: host, code, token } = await server.host(makeQuiz([{}]));
  const ana = await server.client();
  await ana.ask('player:join', { code, name: 'Ana', secret: secretFor(1) });
  host.disconnect();
  const again = await server.client();
  const resumed = await again.ask('host:resume', { token });
  assert.ok(resumed.games.some((g) => g.code === code));
  const { state } = await again.ask('host:open', { code });
  assert.deepEqual(state.players.map((p) => p.name), ['Ana']);
  assert.equal((await again.ask('host:control', { code, type: 'start', phaseId: state.phaseId })).ok, true);
});

test('a second tab takes over from the first, and a removed player is told', async () => {
  const { socket: host, code } = await server.host(makeQuiz([{}]));
  const first = await server.client();
  await first.ask('player:join', { code, name: 'Ana', secret: secretFor(1) });
  const second = await server.client();
  const replaced = once(first, 'replaced');
  await second.ask('player:rejoin', { code, secret: secretFor(1) });
  await replaced;
  first.disconnect();
  await new Promise((resolve) => setTimeout(resolve, 100));
  const [player] = server.games.get(code).hostView().players;
  assert.equal(player.connected, true, 'closing the old tab does not mark the player as gone');
  const removed = once(second, 'removed');
  await host.ask('host:remove', { code, playerId: player.id });
  await removed;
  assert.equal(server.games.get(code).players.size, 0);
});

/** Takes out what is random in every game: the code and the picture links. */
const tidy = (text, code) => text.replaceAll(code, 'CODE').replace(/\/picture\/[0-9a-f]{32}/g, '/picture/KEY');

/**
 * Plays the same game on a real server and returns every byte each player received before the
 * question closed. Only the position of the right answer differs between runs.
 */
async function recordPlayerTraffic(correct, change = {}) {
  const clock = new FakeClock();
  const run = await startServer({ clock });
  try {
    const { socket: host, code } = await run.host(makeQuiz([{ correct, double: true, image: 'https://example.com/a.png', ...change }]));
    const game = run.games.get(code);
    const players = await Promise.all([run.client(), run.client(), run.client()]);
    for (const [i, player] of players.entries()) await player.ask('player:join', { code, name: `P${i}`, secret: secretFor(i + 1) });
    await host.ask('host:control', { code, type: 'start', phaseId: game.phaseId });
    clock.tick(4000);
    await until(() => players.every((p) => p.log.at(-1).args[0].phase === 'answering'));
    clock.tick(1500);
    await players[0].ask('player:answer', { questionId: game.questionId, choice: 0 });
    await players[1].ask('player:answer', { questionId: game.questionId, choice: 1 });
    await players[1].ask('player:answer', { questionId: game.questionId, choice: 2 });
    // Reconnecting, joining late and poking at host messages must not reveal it either.
    players[0].disconnect();
    const back = await run.client();
    await back.ask('player:rejoin', { code, secret: secretFor(1) });
    const late = await run.client();
    await late.ask('player:join', { code, name: 'Late', secret: secretFor(9) });
    await late.ask('host:open', { code });
    assert.equal(game.phase, 'answering');
    const all = [...players, back, late];
    const beforeClose = all.map((p) => tidy(JSON.stringify(p.log), code));
    clock.tick(8500);
    await until(() => late.log.at(-1).args[0].phase === 'reveal');
    return { beforeClose, afterClose: tidy(JSON.stringify(late.log.at(-1)), code) };
  } finally {
    await run.stop();
  }
}

test('no message to a player contains the right answer before the question closes', async () => {
  const runs = await Promise.all([0, 1, 2, 3].map((correct) => recordPlayerTraffic(correct)));
  // If anything sent early depended on the right answer, these recordings would differ.
  for (const run of runs.slice(1)) assert.deepEqual(run.beforeClose, runs[0].beforeClose);
  for (const text of runs[0].beforeClose) assert.doesNotMatch(text, /correct|right|votes|points/i);
  // Proof that the comparison works: once closed, the messages do differ.
  assert.equal(new Set(runs.map((run) => run.afterClose)).size, 4);
});

test('picture answers and custom slides do not give away the right answer either', async () => {
  const pixel = (n) => `data:image/png;base64,iVBORw0KGgo${'A'.repeat(20 + n)}`;
  const kinds = {
    pictures: { kind: 'pictures', answers: ['Red', '', '', 'Blue'], pictures: [0, 1, 2, 3].map(pixel) },
    custom: {
      kind: 'custom', answers: ['One', 'Two', '', 'Four'], pictures: ['', '', pixel(9), ''], colours: ['#112233', '', '', '#abcdef'],
      elements: [{ type: 'text', text: 'Pick one', size: 5 }, { type: 'timer' }, ...[0, 1, 2, 3].map((answer) => ({ type: 'answer', answer, x: answer * 20 }))],
    },
  };
  for (const [kind, change] of Object.entries(kinds)) {
    const runs = await Promise.all([0, 1, 2, 3].map((correct) => recordPlayerTraffic(correct, change)));
    for (const run of runs.slice(1)) assert.deepEqual(run.beforeClose, runs[0].beforeClose, kind);
    for (const text of runs[0].beforeClose) assert.doesNotMatch(text, /correct|right|votes|points|elements|base64/i, kind);
    assert.equal(new Set(runs.map((run) => run.afterClose)).size, 4, kind);
  }
});
