// Prepared votes: kept in the private repository, the same for every host, and never with a result.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { io as connect } from 'socket.io-client';
import { startGitHub } from './fake-github.js';
import { secretFor, startServer } from './helpers.js';

const PASSWORD = 'test-only-password';
// On purpose not in alphabetical order.
const VOTE = { title: 'Awards', names: ['Zoya', 'Asha', 'தமிழ்', 'Mehul', 'Bala'], questions: ['Who says "on it"?', 'Who sings best?', 'Who is always early?'] };

async function gitHub(t) {
  const github = await startGitHub();
  t.after(() => github.stop());
  return github;
}
/** Starts the app. `host()` signs in, like opening the page on one more computer. */
async function start(t, storage) {
  const server = await startServer({ storage });
  const sockets = [];
  let stopped;
  const stop = () => { sockets.forEach((socket) => socket.disconnect()); return (stopped ??= server.stop()); };
  t.after(stop);
  const page = async () => {
    const socket = connect(`${server.url}/vote`, { transports: ['websocket'], forceNew: true, reconnection: false });
    sockets.push(socket);
    socket.ask = (event, payload = {}) => socket.timeout(5000).emitWithAck(event, payload);
    await once(socket, 'connect');
    return socket;
  };
  const host = async () => { const socket = await page(); await socket.ask('host:login', { password: PASSWORD }); return socket; };
  return { page, host, stop };
}
const content = ({ title, names, questions }) => ({ title, names, questions });
const list = async (host) => (await host.ask('host:votes')).saved.map(content);
const files = (github) => [...github.attachments.values()].map(({ name, data }) => ({ name, vote: JSON.parse(data) }));

test('a vote saved in one session is there in every other one, and after a restart, in the same order', async (t) => {
  const github = await gitHub(t);
  const first = await start(t, github.storage);
  const [laptop, phone] = [await first.host(), await first.host()];
  assert.deepEqual(await laptop.ask('host:votes'), { ok: true, open: [], saved: [], isOnline: true });
  const told = once(phone, 'votes');
  const { ok, vote } = await laptop.ask('host:save', { ...VOTE, names: ['  Zoya ', '', ...VOTE.names.slice(1)] });
  assert.equal(ok, true);
  assert.match(vote.id, /^[0-9a-f]{16}$/);
  await told;
  assert.deepEqual(await list(phone), [VOTE], 'on another computer that is signed in');
  await first.stop();
  const second = await start(t, github.storage);
  assert.deepEqual(await list(await second.host()), [VOTE], 'after a restart');
});

test('changing a vote replaces it, and deleting removes it everywhere', async (t) => {
  const github = await gitHub(t);
  const { host } = await start(t, github.storage);
  const [one, two] = [await host(), await host()];
  const { vote: { id } } = await one.ask('host:save', VOTE);
  const { vote: other } = await one.ask('host:save', { ...VOTE, title: 'Another' });
  const changed = { ...VOTE, title: 'Awards 2026', names: [...VOTE.names].reverse() };
  assert.equal((await two.ask('host:save', { id, ...changed })).vote.id, id);
  assert.deepEqual(await list(one), [changed, { ...VOTE, title: 'Another' }], 'the newest first');
  assert.equal(github.attachments.size, 2, 'nothing is left over');
  const told = once(one, 'votes');
  assert.equal((await two.ask('host:discard', { id })).ok, true);
  await told;
  assert.deepEqual((await one.ask('host:votes')).saved.map((vote) => vote.id), [other.id]);
  assert.equal((await one.ask('host:discard', { id })).ok, true, 'deleting twice does no harm');
});

test('only a signed-in host can see, save or delete votes, and mistakes are explained', async (t) => {
  const github = await gitHub(t);
  const { page, host } = await start(t, github.storage);
  const owner = await host();
  const { vote: { id } } = await owner.ask('host:save', VOTE);
  const stranger = await page();
  for (const [event, payload] of [['host:votes', {}], ['host:save', VOTE], ['host:discard', { id }]]) {
    assert.deepEqual(await stranger.ask(event, payload), { error: 'Sign in as host first.', signedOut: true, ok: false });
  }
  assert.match((await owner.ask('host:save', { ...VOTE, names: ['Asha'] })).error, /at least 2 names/);
  for (const bad of ['x', '../../secrets', 7, null, {}]) assert.match((await owner.ask('host:save', { ...VOTE, id: bad })).error, /cannot be saved/);
  assert.deepEqual(await list(owner), [VOTE]);
});

test('a short problem at GitHub is bridged, and a longer one is explained while open votes stay in reach', async (t) => {
  const github = await gitHub(t);
  const { host } = await start(t, github.storage);
  const owner = await host();
  github.fail({ status: 502, times: 2, only: (call) => /assets/.test(call) });
  assert.equal((await owner.ask('host:save', VOTE)).ok, true, 'after trying again');
  github.loseAnswers = 1; // GitHub saves it, but the app never hears that.
  assert.equal((await owner.ask('host:save', { ...VOTE, title: 'Second' })).ok, true);
  assert.deepEqual((await list(owner)).map(({ title }) => title), ['Second', 'Awards']);
  assert.equal(github.attachments.size, 2, 'and not twice');
  const { state } = await owner.ask('host:create', VOTE);
  github.fail({ status: 503 });
  const reply = await owner.ask('host:votes');
  assert.deepEqual([reply.ok, reply.saved, reply.open.map(({ code }) => code)], [true, null, [state.code]]);
  assert.match(reply.trouble, /GitHub has a problem/);
  assert.match((await owner.ask('host:save', VOTE)).error, /GitHub has a problem/);
  github.fail(null);
  assert.equal((await list(owner)).length, 2);
});

test('results are never saved, and other files are left alone', async (t) => {
  const github = await gitHub(t);
  const { page, host } = await start(t, github.storage);
  const owner = await host();
  await owner.ask('host:save', VOTE);
  github.attachments.set(1, { id: 1, name: 'a1b2c3d4e5f60718.abc.json', data: Buffer.from('{}') });
  github.attachments.set(2, { id: 2, name: 'vote-a1b2c3d4e5f60718.abc.json', data: Buffer.from('not a vote') });
  const { state } = await owner.ask('host:create', VOTE);
  const voter = await page();
  await voter.ask('phone:join', { code: state.code, secret: secretFor(1) });
  let step = state.step;
  owner.on('state', (next) => { step = next.step; });
  for (let i = 0; i < 12; i++) {
    if (step.startsWith('voting')) await voter.ask('phone:vote', { step, choice: 1 });
    const before = step;
    if (!(await owner.ask('host:next', { code: state.code, step })).ok) break;
    while (step === before) await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(step, 'starPodium-0');
  await owner.ask('host:end', { code: state.code });
  assert.deepEqual(await list(owner), [VOTE], 'the vote is ready for another round, and broken files are skipped');
  github.attachments.delete(2);
  github.attachments.delete(1);
  assert.deepEqual(files(github).map(({ vote }) => vote), [VOTE]);
});

test('without online storage votes last until the app restarts, and the host is told', async (t) => {
  const first = await start(t, null);
  await (await first.host()).ask('host:save', VOTE);
  const reply = await (await first.host()).ask('host:votes');
  assert.deepEqual([reply.isOnline, reply.saved.map(content)], [false, [VOTE]]);
  await first.stop();
  assert.deepEqual((await (await (await start(t, null)).host()).ask('host:votes')).saved, []);
});
