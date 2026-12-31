// A quick check that a deployed copy works: pages, files, live connection, and doors that must stay shut.
// Needs no password and changes nothing. Run it after an update, and on the morning of your event.
//   npm run smoke -- --url https://YOUR-APP.onrender.com
import { parseArgs } from 'node:util';
import { io as connect } from 'socket.io-client';

const { values: { url } } = parseArgs({ options: { url: { type: 'string' } } });
if (!url || !/^https?:\/\//.test(url)) {
  console.error('Add the address of your app: npm run smoke -- --url https://YOUR-APP.onrender.com');
  process.exit(1);
}
const site = url.replace(/\/+$/, '');
const slowest = { page: 5000, message: 2000 }; // milliseconds
let failed = 0;
async function check(what, work) {
  const began = Date.now();
  try {
    const detail = await work();
    console.log(`  ok    ${what}${detail ? `: ${detail}` : ''} (${Date.now() - began} ms)`);
  } catch (error) {
    failed += 1;
    console.log(`  FAIL  ${what}: ${error.message}`);
  }
}
const get = async (path) => {
  const response = await fetch(site + path, { redirect: 'manual', signal: AbortSignal.timeout(90_000) });
  if (response.status !== 200) throw new Error(`${path} answers with ${response.status}`);
  return response;
};

await check('The app is awake', async () => { if ((await (await get('/healthz')).text()) !== 'ok') throw new Error('it gives a strange answer'); });
for (const [name, path] of [['Join page', '/'], ['Admin page', '/admin'], ['Photo Board', '/board'], ['Photo Board for the host', '/board/host']]) {
  await check(name, async () => {
    const began = Date.now();
    const page = await (await get(path)).text();
    const took = Date.now() - began;
    if (took > slowest.page) throw new Error(`it takes ${took} ms`);
    const files = [...page.matchAll(/(?:href|src)="(\/[^"]+)"/g)].map(([, file]) => file);
    await Promise.all(files.map(async (file) => {
      const type = (await get(file)).headers.get('content-type');
      if (/text\/html/.test(type)) throw new Error(`${file} is missing`);
    }));
    return `${files.length} files`;
  });
}

const socket = connect(site, { transports: ['websocket'], reconnection: false, timeout: 20_000 });
const ask = (event, payload) => socket.timeout(10_000).emitWithAck(event, payload);
await check('Live connection', async () => {
  await new Promise((resolve, reject) => { socket.on('connect', resolve); socket.on('connect_error', () => reject(new Error('phones cannot connect'))); });
  const began = Date.now();
  await ask('ping:check', {});
  const took = Date.now() - began;
  if (took > slowest.message) throw new Error(`a message takes ${took} ms`);
  return `a message takes ${took} ms`;
});
await check('A wrong game code gets a friendly answer', async () => {
  const { ok, error } = await ask('player:join', { code: '000000', name: 'Smoke test', secret: '0'.repeat(32) });
  if (ok || !/No game has that code/.test(error)) throw new Error(`it says "${error}"`);
});
await check('Quizzes and games stay closed without the password', async () => {
  for (const event of ['host:library', 'host:create', 'host:control', 'host:keep', 'host:forget']) {
    const reply = await ask(event, { code: '000000' });
    if (reply.ok || !/Sign in/.test(reply.error)) throw new Error(`${event} answers a stranger`);
  }
});
socket.disconnect();
console.log(failed ? `\nFAILED: ${failed} of the checks. Do not start a game before this is fixed.` : '\nPASSED: the app is ready.');
process.exit(failed ? 1 : 0);
