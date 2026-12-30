// Saved posters: kept in the private repository, and only for the host.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, test } from 'node:test';
import { io } from 'socket.io-client';
import { createApp } from '../src/app.js';
import { startGitHub } from './fake-github.js';

const PASSWORD = 'test-host';
const ID = 'a1b2c3d4e5f60718';
const OTHER = '00000000000000ff';
const jpeg = (size = 900) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size, 7)]);
const pdf = (words = 'one') => Buffer.concat([Buffer.from(`%PDF-1.7\n${words}\n`), Buffer.alloc(5000, 0xe9)]);
const cleanups = [];
after(async () => { for (const clean of cleanups.reverse()) await clean(); });

async function gitHub(options) {
  const github = await startGitHub(options);
  cleanups.push(() => github.stop());
  return github;
}
/** Starts the app, signs in as host, and returns a way to ask for posters. */
async function start(storage) {
  const app = createApp({ hostPassword: PASSWORD, storage });
  app.httpServer.listen(0);
  await once(app.httpServer, 'listening');
  const url = `http://localhost:${app.httpServer.address().port}`;
  const socket = io(`${url}/board`, { transports: ['websocket'], forceNew: true });
  cleanups.push(async () => { socket.disconnect(); await app.close(); });
  const login = await socket.emitWithAck('host:login', { password: PASSWORD });
  const call = async (path = '', { token = login.token, ...options } = {}) => {
    const response = await fetch(`${url}/board/posters${path}`, { ...options, headers: { ...(token && { authorization: `Bearer ${token}` }), ...options.headers } });
    return { status: response.status, headers: response.headers, ...(/json/.test(response.headers.get('content-type')) ? { body: await response.json() } : { bytes: Buffer.from(await response.arrayBuffer()) }) };
  };
  const form = (changes = {}) => {
    const data = new FormData();
    const parts = { name: 'Priya Raman', headline: 'Farewell and thank you', messages: '38', pdf: new Blob([pdf()]), picture: new Blob([jpeg()]), ...changes };
    for (const [key, value] of Object.entries(parts)) if (value !== undefined) data.set(key, value);
    return data;
  };
  const save = (id = ID, changes = {}, options = {}) => call(`/${id}`, { method: 'PUT', body: form(changes), ...options });
  return { app, url, socket, login, call, save, form };
}

test('a saved poster is still there after a restart, exactly as it was', async () => {
  const github = await gitHub();
  const before = await start(github.storage);
  assert.equal(before.login.keeps, true);
  assert.deepEqual((await before.call()).body, { posters: [] });
  assert.deepEqual((await before.save(ID, { name: 'நன்றி 🎉 "Priya"' })).body, { saved: true });

  const later = await start(github.storage);
  const { body: { posters: [poster, ...rest] } } = await later.call();
  assert.equal(rest.length, 0);
  assert.deepEqual({ ...poster, made: 0 }, { id: ID, name: 'நன்றி 🎉 "Priya"', headline: 'Farewell and thank you', messages: 38, made: 0, picture: `data:image/jpeg;base64,${jpeg().toString('base64')}` });
  assert.ok(Math.abs(Date.now() - poster.made) < 20_000);
  const file = await later.call(`/${ID}`);
  assert.equal(file.headers.get('content-type'), 'application/pdf');
  assert.equal(file.headers.get('cache-control'), 'no-store');
  assert.deepEqual(file.bytes, pdf());
});

test('only the host can see, download, save or delete posters', async () => {
  const github = await gitHub();
  const { call, save, url } = await start(github.storage);
  await save();
  const guest = io(`${url}/board`, { transports: ['websocket'], forceNew: true });
  cleanups.push(() => guest.disconnect());
  assert.equal((await guest.emitWithAck('host:login', { password: 'guess' })).ok, false);
  const seen = github.calls.length;
  for (const token of [null, 'f'.repeat(64), 'undefined']) {
    for (const reply of [await call('', { token }), await call(`/${ID}`, { token }), await call(`/${ID}`, { token, method: 'DELETE' }), await save(OTHER, {}, { token })]) {
      assert.equal(reply.status, 401);
      assert.deepEqual(reply.body, { error: 'Sign in as host first.' });
    }
  }
  assert.equal(github.calls.length, seen, 'nobody else even reaches the storage');
  assert.equal((await call()).body.posters.length, 1);
});

test('another colour replaces the same poster, and new messages make another', async () => {
  const github = await gitHub();
  const { call, save } = await start(github.storage);
  await save(ID, { pdf: new Blob([pdf('yellow')]) });
  await save(ID, { pdf: new Blob([pdf('blue')]) });
  assert.equal(github.attachments.size, 2, 'the first colour is cleared away');
  assert.deepEqual((await call(`/${ID}`)).bytes, pdf('blue'));
  await save(OTHER, { messages: '39' });
  assert.deepEqual((await call()).body.posters.map(({ id, messages }) => [id, messages]), [[OTHER, 39], [ID, 38]], 'the newest comes first');
});

test('a deleted poster is really gone, and nothing about posters enters the history', async () => {
  const github = await gitHub();
  const { call, save } = await start(github.storage);
  await save();
  await save(OTHER);
  assert.deepEqual((await call(`/${ID}`, { method: 'DELETE' })).body, { deleted: true });
  assert.deepEqual((await call()).body.posters.map(({ id }) => id), [OTHER]);
  assert.equal((await call(`/${ID}`)).status, 404);
  assert.equal(github.attachments.size, 2);
  assert.equal(github.commits.length, 1, 'only the one that prepared the empty repository');
  assert.deepEqual((await call(`/${ID}`, { method: 'DELETE' })).body, { deleted: true }, 'twice is fine');
});

test('a poster survives GitHub having a bad moment', async () => {
  const github = await gitHub();
  const { call, save } = await start(github.storage);
  await save();
  github.fail({ status: 502, times: 2, only: (request) => request.startsWith('POST') });
  assert.equal((await save(ID, { pdf: new Blob([pdf('second')]) })).status, 200);
  github.loseAnswers = 1; // Saved, but the app never hears so.
  assert.equal((await save(ID, { pdf: new Blob([pdf('third')]) })).status, 200);
  assert.deepEqual((await call(`/${ID}`)).bytes, pdf('third'));
  assert.equal(github.attachments.size, 2, 'no leftovers');

  github.fail({ status: 502 });
  const failed = await save(ID, { pdf: new Blob([pdf('fourth')]) });
  assert.equal(failed.status, 503);
  assert.match(failed.body.error, /GitHub has a problem/);
  github.fail(null);
  assert.deepEqual((await call(`/${ID}`)).bytes, pdf('third'), 'the earlier poster is untouched');
});

test('half an upload never replaces a whole poster', async () => {
  const github = await gitHub();
  const { call, save } = await start(github.storage);
  await save();
  github.fail({ status: 502, only: (request) => request.startsWith('POST') && request.includes('.json') });
  assert.equal((await save(ID, { pdf: new Blob([pdf('half')]) })).status, 503);
  github.fail(null);
  const later = await start(github.storage);
  assert.equal((await later.call()).body.posters.length, 1);
  assert.deepEqual((await later.call(`/${ID}`)).bytes, pdf());
  await later.save(ID, { pdf: new Blob([pdf('whole')]) });
  assert.equal(github.attachments.size, 2, 'the halves are cleared away');
  assert.deepEqual((await call(`/${ID}`)).bytes, pdf('whole'), 'the first copy of the app finds the new one too');
});

test('a public repository, a refused key or a missing permission is explained, and nothing is saved', async () => {
  const open = await gitHub();
  const first = await start(open.storage);
  await first.save();
  open.isPrivate = false;
  assert.match((await first.save(OTHER)).body.error, /is public, so anyone could see the posters/);
  assert.equal(open.attachments.size, 2);

  const refused = await start({ ...open.storage, key: 'old-key' });
  assert.match((await refused.save()).body.error, /does not accept the storage key/);
  const strict = await gitHub({ files: { 'README.md': 'Ready' } });
  strict.canWrite = false;
  assert.match((await (await start(strict.storage)).save()).body.error, /"Contents", set to "Read and write"/);
  assert.equal(strict.attachments.size, 0);
});

test('it starts afresh when someone deletes the posters on GitHub', async () => {
  const github = await gitHub();
  const { call, save } = await start(github.storage);
  await save();
  github.releases.length = 0;
  github.attachments.clear();
  assert.deepEqual((await call()).body.posters, []);
  assert.equal((await save()).status, 200);
  assert.equal((await call()).body.posters.length, 1);
});

test('long lists are read in full', async () => {
  const github = await gitHub();
  const { call, save } = await start(github.storage);
  await save();
  const [details] = [...github.attachments.values()].filter(({ name }) => name.endsWith('.json'));
  for (let i = 1; i <= 120; i++) {
    const id = i.toString(16).padStart(16, '0');
    for (const kind of ['pdf', 'json']) github.attachments.set(i * 10 + kind.length, { id: i * 10 + kind.length, name: `${id}.abc.${kind}`, data: details.data });
  }
  assert.equal((await call()).body.posters.length, 121);
});

test('only finished posters are accepted', async () => {
  const github = await gitHub();
  const { call, save, url, login } = await start(github.storage);
  assert.equal((await save(ID, { pdf: new Blob(['<html>']) })).status, 415);
  assert.equal((await save(ID, { pdf: undefined })).status, 415);
  assert.equal((await save(ID, { pdf: 'text' })).status, 415);
  assert.equal((await save(ID, { picture: new Blob(['<svg onload=alert(1)>'.repeat(9)]) })).status, 415);
  assert.equal((await save(ID, { picture: new Blob([jpeg(200_000)]) })).status, 415);
  assert.equal((await save(ID, { name: ' ' })).status, 400);
  assert.equal((await save(ID, { pdf: new Blob([pdf(), Buffer.alloc(21 * 1024 * 1024)]) })).status, 413);
  for (const id of ['x', '..%2f..%2fuser', 'A1B2C3D4E5F60718', `${ID}0`]) assert.equal((await call(`/${id}`)).status, 404);
  const broken = await fetch(`${url}/board/posters/${ID}`, { method: 'PUT', body: 'nonsense', headers: { authorization: `Bearer ${login.token}` } });
  assert.equal(broken.status, 400);
  assert.equal(github.attachments.size, 0);
});

test('without a storage key everything else still works', async () => {
  const { login, call, save } = await start(null);
  assert.equal(login.keeps, false);
  for (const reply of [await call(), await save(), await call(`/${ID}`)]) { assert.equal(reply.status, 404); assert.equal(reply.body.off, true); }
});
