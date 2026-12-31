// Plays a whole vote in a real browser: the host at 1920x1080, two phones at 390x844 and 360x640, and 38
// more over plain connections. In the middle of it the server restarts, and prepared votes have to be
// there on every computer. Saves a screenshot of every screen, and fails if a winner is wrong or anything
// is cut off, covered, too small or hard to read.
//   npm run e2e:vote
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { io as connect } from 'socket.io-client';
import { createApp } from '../src/app.js';
import { startGitHub } from '../test/fake-github.js';

const SHOTS = fileURLToPath(new URL('./screenshots-vote/', import.meta.url));
await rm(SHOTS, { recursive: true, force: true });
await mkdir(SHOTS, { recursive: true });
const PASSWORD = 'e2e-only-password';
const CROWD = 40;

const github = await startGitHub(); // A stand-in, so nothing real is touched.
async function start(port = 0) {
  const app = createApp({ hostPassword: PASSWORD, storage: github.storage });
  app.httpServer.listen(port);
  await once(app.httpServer, 'listening');
  return app;
}
let app = await start();
const { port } = app.httpServer.address();
const url = `http://localhost:${port}`;

// ---- The vote: invented names, and votes that lead to every kind of result ----

const ATTACK = '<img src=x onerror=alert(1)>';
const LONG = ['Alexandrina Montgomery-Featherstonehaugh', 'Maximiliane Wallraffenstein-Oberhuber', 'Venkatanarasimha Subramaniam Krishnan', 'Christopher Wolfeschlegelsteinhausen', 'Lakshmi Narayanan Thiruvenkatachari', 'Bartholomew Cholmondeley-Warrington', 'Wilhelmina Mammootty-Wommelsdorff', 'Thirunavukkarasu Balasubramaniam', 'Genevieve Hammersmith-Willoughby', 'Emmanuelle Rosenkrantz-Lindqvist'];
const NAMES = [ATTACK, ...LONG, 'தமிழ்ச்செல்வி இளங்கோவன்', 'José Teixeira', 'Asha Raman', 'Bala Krishnan', 'Chitra Iyer', 'Dev Malhotra', 'Esther Paul', 'Farhan Ali', 'Gita Menon', 'Hari Prasad', 'Indu Nair', 'Jaya Suresh', 'Kiran Rao', 'Latha Mohan', 'Murali Pillai', 'Nila Sekar', 'Omar Sheikh', 'Priya Das', 'Qadir Khan', 'Ravi Kumar', 'Sana Mirza', 'Tara Bose', 'Uma Devi', 'Vikram Sethi', 'Wafa Hassan', 'Xavier Dias', 'Yamini Roy', 'Zoya Qureshi', 'Arun', 'Bina', 'Carl', 'Ed', 'Faye', 'Gus'];
const QUESTIONS = [
  'Who always brings the best snacks?',
  'If the whole office must survive on a desert island for a month with nothing but a coffee machine and one stapler, who would have built a working boat and a small library by the end of the first day?',
  'Who sends emails at three in the morning?', 'Who would win a cooking show?', 'Who knows everybody?', 'Who has never been late?', 'Who could talk their way out of anything?',
  'Who has the best laugh?', 'Who would you call from prison?', 'Who is secretly a superhero?', 'Who tells the longest stories?', 'Who keeps the plants alive?',
  'Who would forget their own birthday?', 'Who explains things best?', 'Who has the tidiest desk?', 'Who dances first at every party?', 'Who makes Monday bearable?',
];
let seed = 5;
const random = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const shuffled = (list) => list.map((item) => [random(1e6), item]).sort(([a], [b]) => a - b).map(([, item]) => item);
/** 40 votes: this many for these people, and a single one for as many others as it takes. */
function votesFor(wanted) {
  const list = Object.entries(wanted).flatMap(([name, votes]) => Array(votes).fill(name));
  const others = NAMES.filter((name) => !(name in wanted));
  return shuffled([...list, ...others.slice(0, CROWD - list.length)]);
}
const BALLOTS = [
  votesFor({ 'Asha Raman': 9, 'Bala Krishnan': 5, 'Chitra Iyer': 5, 'Dev Malhotra': 5, 'Esther Paul': 5, 'Farhan Ali': 3, 'Gita Menon': 3 }),
  votesFor({ [LONG[0]]: 10, [LONG[1]]: 4, [LONG[2]]: 4, [LONG[3]]: 4, [LONG[4]]: 4, [LONG[5]]: 2, [LONG[6]]: 2, [LONG[7]]: 2, [LONG[8]]: 2, [LONG[9]]: 2 }),
  votesFor({ [LONG[0]]: 8, [LONG[2]]: 8, 'Priya Das': 7 }),
  votesFor({ [LONG[1]]: 6, 'Kiran Rao': 6, 'Uma Devi': 6, [LONG[4]]: 4, [LONG[5]]: 4, [LONG[7]]: 4, 'Ed': 4, 'Arun': 2, 'Bina': 2, 'Carl': 2 }),
  shuffled(NAMES).slice(0, CROWD), // Everyone gets one vote.
  Array(CROWD).fill(null), // Nobody votes.
  votesFor({ [ATTACK]: 12, 'தமிழ்ச்செல்வி இளங்கோவன்': 6, 'José Teixeira': 3 }),
  ...QUESTIONS.slice(7).map(() => { const liked = shuffled(NAMES).slice(0, 7); return Array.from({ length: CROWD }, () => liked[Math.min(random(7), random(7))]); }),
];
/** Counts the votes again, independently of the app: [names, votes, how many more] for each place. */
function expected(votes) {
  const counts = new Map();
  for (const name of votes) if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...new Set(counts.values())].sort((a, b) => b - a).slice(0, 3).filter((n, i) => i === 0 || n > 1)
    .map((n) => ({ votes: n, names: [...counts].filter(([, count]) => count === n).map(([name]) => name).sort() }));
}

// ---- The browser ----

const options = { args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'] }; // The 3D stage needs the graphics card.
const browser = await chromium.launch({ channel: 'chrome', ...options }).catch(() => chromium.launch({ channel: 'msedge', ...options }));
const problems = [];
let isDown = false; // While the server restarts, the browser may complain about the connection.
let shots = 0;

async function open(name, viewport, extra = {}) {
  const page = await (await browser.newContext({ viewport, ...extra })).newPage();
  page.on('pageerror', (error) => problems.push(`${name}: script error: ${error.message}`));
  page.on('console', (message) => { if (message.type() === 'error' && !(isDown && /WebSocket|ERR_|Failed to load/.test(message.text()))) problems.push(`${name}: console: ${message.text()}`); });
  page.on('dialog', (dialog) => { problems.push(`${name}: a script ran an alert`); dialog.dismiss(); });
  page.setDefaultTimeout(15_000);
  return page;
}

/** Finds text that is cut off, covered, lying on other text, or too small for the back of the room. */
const inspect = (page) => page.evaluate(() => {
  const found = [];
  const front = document.querySelector('#connecting:not([hidden])') ?? document.querySelector('dialog[open]') ?? document.body;
  const isBig = Boolean(document.querySelector('.live')) && front === document.body;
  const root = document.documentElement;
  if (root.scrollWidth > innerWidth + 1) found.push(`the page is ${root.scrollWidth}px wide on a ${innerWidth}px screen`);
  if (isBig && root.scrollHeight > innerHeight + 1) found.push('the big screen scrolls');
  const texts = [...front.querySelectorAll('*')].filter((el) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && !el.closest('svg, .confetti, .notice') && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())).map((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const { left, top, right, bottom } = range.getBoundingClientRect();
    return { el, left, top, right, bottom, size: parseFloat(getComputedStyle(el).fontSize), label: `"${el.textContent.trim().slice(0, 40)}"` };
  }).filter(({ el, top, bottom }) => {
    // Names in the list may be scrolled away, or below the bars that stay on the screen.
    const list = el.closest('.people');
    if (!list) return true;
    const bars = [...document.querySelectorAll('.search, .cast')].map((bar) => bar.getBoundingClientRect());
    return top >= bars[0].bottom && bottom <= bars[1].top;
  });
  for (const { el, left, top, right, bottom, size, label } of texts) {
    if (left < -1 || right > innerWidth + 1) found.push(`${label} runs off the side`);
    if ((isBig || el.closest('.cast')) && (top < -1 || bottom > innerHeight + 1)) found.push(`${label} runs off the top or bottom`);
    const holder = el.closest('button, .person, .ticket, .winner, .champion')?.getBoundingClientRect();
    if (holder && (right > holder.right + 1 || left < holder.left - 1 || bottom > holder.bottom + size * 0.3 || top < holder.top - size * 0.3)) found.push(`${label} spills out of its box`);
    if (isBig && innerWidth === 1920) {
      const least = el.matches('.asking .question') ? 64 : el.matches('.champion:not([data-names]) strong, .champion[data-names="1"] strong') && el.textContent.length <= 20 ? 96 : 28;
      if (size < least) found.push(`${label} is ${size.toFixed(0)}px, and should be at least ${least}px`);
    }
  }
  texts.forEach((a, i) => texts.slice(i + 1).forEach((b) => {
    if (a.el.contains(b.el) || b.el.contains(a.el)) return;
    const wide = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    const high = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    if (wide > 2 && high > Math.max(a.size, b.size) * 0.3) found.push(`${a.label} overlaps ${b.label}`);
  }));
  for (const mark of front.querySelectorAll('.mark-slot img, .logo')) {
    if (!mark.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue; // Where the 3D mark takes its place, it is hidden.
    const box = mark.getBoundingClientRect();
    for (const { left, top, right, bottom, size, label } of texts) if (Math.min(right, box.right) - Math.max(left, box.left) > 2 && Math.min(bottom, box.bottom) - Math.max(top, box.top) > size * 0.3) found.push(`the logo runs into ${label}`);
  }
  if (document.querySelector('.vote-setup footer')?.getBoundingClientRect().bottom > innerHeight) found.push('"Save vote" is below the edge of the screen');
  for (const row of document.querySelectorAll('.person')) if (row.offsetHeight && row.offsetHeight < 48) found.push(`the row of "${row.textContent}" is only ${row.offsetHeight}px high`);
  const plain = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
  const paint = (colour) => { plain.clearRect(0, 0, 1, 1); plain.fillStyle = colour; plain.fillRect(0, 0, 1, 1); return [...plain.getImageData(0, 0, 1, 1).data]; };
  const colours = texts.filter(({ el }) => !el.closest(':disabled')).map(({ el, left, top, right, bottom, size, label }) => ({ label, left, top, right, bottom, size, colour: paint(getComputedStyle(el).color) }));
  return { found, colours: colours.filter(({ colour }) => colour[3] > 0) }; // Metallic numerals have no plain colour.
});

/** Measures the contrast in the screenshot itself, because the 3D light changes what is behind the words. */
const lab = await (await browser.newContext()).newPage();
const faint = (png, texts) => lab.evaluate(async ({ data, texts }) => {
  const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
  const pen = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', { willReadFrequently: true });
  pen.drawImage(bitmap, 0, 0);
  const light = (rgb) => rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  return texts.flatMap(({ label, left, top, right, bottom, size, colour }) => {
    const [x, y] = [Math.max(0, left), Math.max(0, top)];
    const [w, h] = [Math.min(right, bitmap.width) - x, Math.min(bottom, bitmap.height) - y];
    if (w < 4 || h < 4) return [];
    const { data: px } = pen.getImageData(x, y, w, h);
    const mine = light(colour.slice(0, 3));
    const ratios = [];
    for (let i = 0; i < px.length; i += 4) { const other = light([px[i], px[i + 1], px[i + 2]]); ratios.push((Math.max(mine, other) + 0.05) / (Math.min(mine, other) + 0.05)); }
    ratios.sort((a, b) => a - b);
    const contrast = ratios[Math.floor(ratios.length * 0.6)];
    return contrast < (size >= 24 ? 3 : 4.5) ? [`${label} is hard to read (contrast ${contrast.toFixed(1)})`] : [];
  });
}, { data: png.toString('base64'), texts });

async function shot(page, name, { settle = name.startsWith('host') ? 750 : 450 } = {}) {
  shots += 1;
  const number = String(shots).padStart(2, '0');
  await page.waitForTimeout(settle); // Entrances are over by then.
  const { found, colours } = await inspect(page);
  const png = await page.screenshot({ path: `${SHOTS}${number}-${name}.png` });
  for (const problem of [...found, ...await faint(png, colours)]) problems.push(`${name}: ${problem}`);
}

// ---- Everyone else in the room: 38 phones that behave like the page, without drawing it ----

function voter(n, code) {
  const socket = connect(`${url}/vote`, { transports: ['websocket'], forceNew: true, reconnectionDelay: 200, reconnectionDelayMax: 400 });
  const vote = async (state) => {
    const name = state.phase === 'voting' && state.yourVote === null ? BALLOTS[state.number - 1][n] : null;
    if (name) await socket.emitWithAck('phone:vote', { step: state.step, choice: state.names.indexOf(name) });
  };
  const join = async () => {
    const reply = await socket.emitWithAck('phone:join', { code, secret: (n + 1).toString(16).padStart(32, '0') });
    if (reply.ok) await vote(reply.state); else setTimeout(join, 200);
  };
  socket.on('connect', join);
  socket.on('state', vote);
  return socket;
}

const crowd = [];
try {
  // ---- Setting up ----
  const host = await open('host', { width: 1920, height: 1080 });
  const press = (name) => host.locator('.main-action', { hasText: name }).click();
  await host.goto(`${url}/vote/host`);
  await host.getByLabel('Host password').fill('wrong');
  await host.getByRole('button', { name: 'Sign in' }).click();
  await host.getByText('That password is not right.').waitFor();
  await shot(host, 'host-sign-in');
  const signIn = async () => { await host.getByLabel('Host password').fill(PASSWORD); await host.getByRole('button', { name: 'Sign in' }).click(); };
  await signIn();
  await host.getByText('No votes yet').waitFor();
  await shot(host, 'host-votes-empty');
  await host.getByRole('button', { name: 'New vote' }).click();
  await shot(host, 'host-set-up-empty');
  await host.getByRole('button', { name: 'Save vote' }).click();
  await host.getByText('Enter a title.').waitFor();
  await host.getByLabel('Title').fill('Eternal Awards');
  await host.getByLabel('Names, one per line').fill(`${NAMES.join('\n')}\n\n  asha raman `);
  await host.getByLabel('Questions, one per line').fill(QUESTIONS.map((question, i) => `${i + 1}. ${question}`).join('\n'));
  await host.getByText('"asha raman" is in the list twice.').waitFor();
  await shot(host, 'host-set-up-duplicate');
  await host.getByLabel('Names, one per line').fill(NAMES.join('\n'));
  await host.reload();
  await host.getByRole('button', { name: 'New vote' }).click();
  await host.getByText(`${NAMES.length} names`).waitFor();
  await host.getByText('17 questions').waitFor();
  assert.equal(await host.getByLabel('Title').inputValue(), 'Eternal Awards', 'what was typed survives a refresh');
  await shot(host, 'host-set-up');
  await host.getByRole('button', { name: 'Save vote' }).click();
  await host.getByText('"Eternal Awards" is saved.').waitFor();
  await shot(host, 'host-votes');

  // ---- The same votes on another computer, with a smaller screen ----
  const second = await open('second host', { width: 1366, height: 700 });
  await second.goto(`${url}/vote/host`);
  await second.getByLabel('Host password').fill(PASSWORD);
  await second.getByRole('button', { name: 'Sign in' }).click();
  await second.getByText('17 questions, 45 names').waitFor();
  await second.getByRole('button', { name: 'Edit' }).click();
  assert.deepEqual((await second.getByLabel('Names, one per line').inputValue()).split('\n'), NAMES, 'in the order they were typed');
  assert.deepEqual((await second.getByLabel('Questions, one per line').inputValue()).split('\n'), QUESTIONS);
  await second.getByLabel('Title').fill('Eternal Awards 2026');
  await second.getByText('Not saved yet.').waitFor();
  await shot(second, 'host-second-edit');
  await second.getByRole('button', { name: 'Undo changes' }).click();
  assert.equal(await second.getByLabel('Title').inputValue(), 'Eternal Awards');
  await second.getByLabel('Title').fill('Eternal Awards 2026');
  await second.getByRole('button', { name: 'Save vote' }).click();
  await host.getByRole('heading', { name: 'Eternal Awards 2026' }).waitFor(); // The first computer sees it by itself.
  await host.getByRole('button', { name: 'Open the lobby' }).click();
  await host.getByText('Waiting for phones').waitFor();
  await host.locator('.qr[src^="data:"]').waitFor();
  await shot(host, 'host-lobby-empty');
  const code = await host.locator('.ticket .code').getAttribute('aria-label');

  // ---- Joining ----
  const phone = { isMobile: true, hasTouch: true, deviceScaleFactor: 1 };
  const [tall, small] = [await open('phone', { width: 390, height: 844 }, phone), await open('small phone', { width: 360, height: 640 }, phone)];
  await small.goto(`${url}/vote`);
  await small.getByLabel('Code on the big screen').fill('12');
  await small.getByRole('button', { name: 'Join' }).tap();
  await small.getByText('The code has 6 digits.').waitFor();
  await small.getByLabel('Code on the big screen').fill(code === '111111' ? '222222' : '111111');
  await small.getByRole('button', { name: 'Join' }).tap();
  await small.getByText('No vote has that code.').waitFor();
  assert.notEqual(await small.getByLabel('Code on the big screen').inputValue(), '', 'a mistyped code can be corrected');
  await shot(small, 'phone-wrong-code');
  await small.getByLabel('Code on the big screen').fill(`${code.slice(0, 3)} ${code.slice(3)}`);
  await small.getByRole('button', { name: 'Join' }).tap();
  await tall.goto(`${url}/vote?code=${code}`); // What the QR code opens.
  await Promise.all([small, tall].map((page) => page.getByText('You are in').waitFor()));
  await shot(tall, 'phone-lobby');
  for (let n = 2; n < CROWD; n++) crowd.push(voter(n, code));
  await host.getByText('40 phones joined').waitFor();
  await shot(host, 'host-lobby-full');

  // ---- Voting ----
  const pages = [tall, small];
  /** Votes by hand: one phone searches, the other scrolls. */
  async function voteOn(page, name) {
    if (page === tall) await page.getByLabel('Search a name').fill(name.slice(0, 5).toLowerCase());
    await page.locator('.person', { has: page.getByText(name, { exact: true }) }).tap();
    await page.getByRole('button', { name: `Vote for ${name}`, exact: true }).tap();
    await page.locator('.mine h1', { hasText: name }).waitFor();
  }
  for (const [q, question] of QUESTIONS.entries()) {
    const ballot = BALLOTS[q];
    const isLast = q === QUESTIONS.length - 1;
    if (q === 0) await press('Start');
    await host.getByText(`Question ${q + 1} of 17`).waitFor();
    await Promise.all(pages.map((page) => page.locator('.ballot .question', { hasText: question }).waitFor()));
    if (ballot[0]) await host.getByText('38 of 40 have voted').waitFor();
    if (q < 2) await Promise.all([shot(host, `host-question-${q + 1}`), shot(tall, `phone-question-${q + 1}`), shot(small, `small-phone-question-${q + 1}`)]);
    if (q === 0) {
      // Finding a name, changing one's mind, and coming back after a refresh.
      assert.deepEqual(await tall.locator('.person .name').allTextContents(), NAMES, 'the names in the order of the host');
      await tall.getByLabel('Search a name').fill('jose');
      assert.deepEqual(await tall.locator('.people li:visible .name').allTextContents(), ['José Teixeira'], 'without the accent');
      await tall.getByLabel('Search a name').press('Enter');
      await shot(tall, 'phone-found');
      await tall.getByLabel('Search a name').fill('zzz');
      await tall.getByText('No name matches.').waitFor();
      await tall.getByLabel('Search a name').fill('');
      await tall.getByRole('button', { name: 'Vote for José Teixeira' }).tap();
      await tall.getByText('You voted for').waitFor();
      await host.getByText('39 of 40 have voted').waitFor();
      await shot(tall, 'phone-voted');
      await tall.reload();
      await tall.getByRole('button', { name: 'Change my vote' }).tap();
      await shot(tall, 'phone-changing');
    }
    if (ballot[0]) {
      await Promise.all(pages.map((page, i) => voteOn(page, ballot[i])));
      await host.getByText('All 40 have voted').waitFor();
    }
    if (q === 0) await Promise.all([shot(small, 'small-phone-voted'), shot(host, 'host-all-voted')]);
    if (q === 1) await shot(small, 'small-phone-voted-long');
    if (q === 3) {
      await host.reload();
      await host.getByText('All 40 have voted').waitFor();
      // The laptop dies: the other computer takes over.
      await second.reload();
      await second.getByText('Voting on question 4 of 17, 40 phones').waitFor();
      await shot(second, 'host-second-computer');
      await second.getByRole('button', { name: 'Open big screen' }).click();
      await second.getByText('All 40 have voted').waitFor();
      await shot(second, 'host-second-screen');
      await second.context().close();
    }
    if (q === 8) {
      // The server restarts while question 9 is open. The host signs in again, and the phones come back by themselves.
      isDown = true;
      await app.close();
      app = await start(port);
      await host.getByText('The app restarted. Sign in again').waitFor();
      await tall.getByText('One moment').waitFor();
      await Promise.all([shot(host, 'host-after-restart'), shot(tall, 'phone-after-restart')]);
      await signIn();
      await host.getByText('Question 9 of 17').waitFor();
      await host.getByText('All 40 have voted').waitFor(); // Nobody had to vote again.
      await Promise.all(pages.map((page, i) => page.locator('.mine h1', { hasText: ballot[i] }).waitFor()));
      isDown = false;
    }
    const button = host.locator('.main-action', { hasText: isLast ? 'Finish voting' : 'Next question' });
    if (q === 4) await button.dblclick(); // One step, not two.
    else if (q === 6) { // A key that is held down, a moment after the last click.
      await host.waitForTimeout(450);
      await button.focus();
      for (let i = 0; i < 5; i++) { await host.keyboard.down('Enter'); await host.waitForTimeout(120); }
      await host.keyboard.up('Enter');
    }
    else await button.click();
  }
  await host.getByText('All votes are in').waitFor();
  await Promise.all([shot(host, 'host-all-votes-in'), shot(tall, 'phone-all-votes-in')]);

  // ---- The reveal ----
  async function checkPodium(votes, what) {
    const [first, second, third] = expected(votes);
    const read = async (selector) => (await host.locator(selector).allTextContents()).sort();
    if (!first) { await host.getByText('Nobody voted on this one.').waitFor(); return; }
    await host.locator('.champion.is-shown').waitFor();
    assert.deepEqual(await read('.champion strong'), first.names, `${what}: the winner`);
    assert.match(await host.locator('.tally').textContent(), new RegExp(`^${first.votes} votes?( each)?$`), `${what}: the winner's votes`);
    for (const [place, entry] of [[2, second], [3, third]]) {
      const shown = await read(`.step-${place} .winner strong`);
      assert.equal(shown.length, Math.min(3, entry?.names.length ?? 0), `${what}: names in place ${place}`);
      for (const name of shown) assert.ok(entry.names.includes(name), `${what}: ${name} in place ${place}`);
      if (entry) assert.match(await host.locator(`.step-${place} .winner span`).textContent(), new RegExp(`^${entry.votes} votes`), `${what}: votes in place ${place}`);
      if (entry?.names.length > 3) assert.equal(await host.locator(`.step-${place} em`).textContent(), `and ${entry.names.length - 3} more`);
    }
  }
  await press('Start the reveal');
  for (const [q, question] of QUESTIONS.entries()) {
    await host.locator('.asking .question', { hasText: question }).waitFor();
    assert.equal(await host.locator('.champion').count(), 0);
    if (q < 2) await shot(host, `host-award-${q + 1}`);
    await press('Reveal');
    if (q < 2) {
      // In full: third place, second place, then the winner.
      await host.locator('.step-3.is-shown').waitFor();
      assert.equal(await host.locator('.champion.is-shown').count(), 0, 'the winner comes last');
      if (q === 0) await shot(host, 'host-third-place');
      await host.locator('.step-2.is-shown').waitFor();
      assert.equal(await host.locator('.champion.is-shown').count(), 0, 'the winner comes last');
    } else if (BALLOTS[q][0]) await press('Show the winner');
    await checkPodium(BALLOTS[q], `question ${q + 1}`);
    if (q < 8) await shot(host, `host-winner-${q + 1}`, { settle: 1300 });
    if (q === 0) {
      const mine = BALLOTS[q][0];
      await tall.getByText(`You voted for ${mine}`).waitFor();
      assert.equal(await tall.getByText('9 votes').count(), 0, 'phones do not show results');
      await shot(tall, 'phone-reveal');
      await host.reload(); // The podium stands there at once, without playing again.
      await checkPodium(BALLOTS[q], 'after a refresh');
      assert.equal(await host.locator('.confetti').count(), 0);
    }
    if (q === 5) { await small.getByText('You did not vote on this one.').waitFor(); await shot(small, 'small-phone-reveal'); }
    await press(q === QUESTIONS.length - 1 ? 'One last award' : 'Next winner');
  }

  // ---- The star of the night, and the end ----
  await host.getByRole('heading', { name: 'Star of the night' }).waitFor();
  await shot(host, 'host-star');
  await press('Reveal');
  await press('Show the winner');
  await checkPodium(BALLOTS.flat(), 'the star of the night');
  await shot(host, 'host-star-winner', { settle: 1300 });
  await press('End vote');
  await host.getByText('The results are deleted for good.').waitFor();
  await shot(host, 'host-end');
  await host.getByRole('dialog').getByRole('button', { name: 'End vote' }).click();
  await Promise.all(pages.map((page) => page.getByText('Thank you for voting').waitFor()));
  await shot(tall, 'phone-end');
  assert.equal(await host.evaluate(() => localStorage.getItem('vote.backup')), null, 'the backup is gone as well');
  await host.getByText('17 questions, 45 names').waitFor(); // Ready for another round, also after the restart.
  assert.equal(await host.getByText('Open now').count(), 0);
  await host.getByRole('button', { name: 'Delete Eternal Awards 2026' }).click();
  await host.getByText('It is deleted on every computer.').waitFor();
  await shot(host, 'host-delete');
  await host.getByRole('dialog').getByRole('button', { name: 'Delete vote' }).click();
  await host.getByText('No votes yet').waitFor();
  assert.equal(github.attachments.size, 0);
} catch (error) {
  problems.push(error.stack);
  for (const [i, page] of browser.contexts().flatMap((context) => context.pages()).entries()) await page.screenshot({ path: `${SHOTS}failed-${i}.png`, timeout: 5000 }).catch(() => {});
}

crowd.forEach((socket) => socket.disconnect());
await browser.close();
await app.close();
await github.stop();
if (problems.length) {
  console.error(`FAILED\n- ${[...new Set(problems)].join('\n- ')}`);
  process.exit(1);
}
console.log(`PASSED: 17 questions, 40 phones, ${shots} screens checked. Screenshots are in e2e/screenshots-vote.`);
process.exit(0);
