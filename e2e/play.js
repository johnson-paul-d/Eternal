// Plays a full game in a real browser: one host at 1920x1080 and two players at 390x844.
// Saves a screenshot of every screen and fails if anything overflows, overlaps or is cut off.
//   npm run e2e
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { io as connect } from 'socket.io-client';
import { createApp } from '../src/app.js';

const SHOTS = fileURLToPath(new URL('./screenshots/', import.meta.url));
const PASSWORD = 'e2e-only-password';
await rm(SHOTS, { recursive: true, force: true });
await mkdir(SHOTS, { recursive: true });

const server = createApp({ hostPassword: PASSWORD });
server.httpServer.listen(0);
await once(server.httpServer, 'listening');
const url = `http://localhost:${server.httpServer.address().port}`;

// Uses the Chrome or Edge already on this computer, so no extra browser download is needed.
const options = { args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'] }; // The 3D stage needs the graphics card.
const browser = await chromium.launch({ channel: 'chrome', ...options }).catch(() => chromium.launch({ channel: 'msedge', ...options }));
const problems = [];

async function open(name, viewport, extra = {}) {
  const context = await browser.newContext({ viewport, ...extra });
  // Stand-in for a picture on the internet.
  await context.route('https://example.com/**', (route) => (route.request().url().includes('missing')
    ? route.fulfill({ status: 404 })
    : route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="800" height="500"><rect width="800" height="500" fill="#7ec8ff"/><circle cx="620" cy="130" r="70" fill="#ffe14d"/><path d="M0 500 260 180 430 380 540 260 800 500Z" fill="#2f6b4f"/></svg>' })));
  const page = await context.newPage();
  page.on('pageerror', (error) => problems.push(`${name}: script error: ${error.message}`));
  page.on('console', (message) => { if (message.type() === 'error' && !/404/.test(message.text())) problems.push(`${name}: console: ${message.text()}`); });
  page.on('dialog', (dialog) => { problems.push(`${name}: a script ran an alert: ${dialog.message()}`); dialog.dismiss(); });
  return page;
}

/** Looks for text or controls that are cut off, off screen, or lying on top of each other. */
const inspect = (page) => page.evaluate(() => {
  const found = [];
  const visible = (el) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const root = document.documentElement;
  if (root.scrollWidth > innerWidth + 1) found.push(`page is ${root.scrollWidth}px wide on a ${innerWidth}px screen`);
  if (document.querySelector('.live') && root.scrollHeight > innerHeight + 1) found.push('host screen scrolls');
  // Everything behind the "Connecting..." cover is blurred on purpose.
  // The same goes for anything behind an open dialog.
  const front = document.querySelector('#connecting:not([hidden])') ?? document.querySelector('dialog[open]') ?? document.body;
  const leaves = [...front.querySelectorAll('*')].filter((el) => visible(el) && !el.closest('svg, [hidden], option, .confetti')
    && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));
  const boxes = leaves.map((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return { el, box: range.getBoundingClientRect(), slack: parseFloat(getComputedStyle(el).fontSize) * 0.3, label: `"${el.textContent.trim().slice(0, 40)}"` };
  });
  for (const { el, box, label, slack } of boxes) {
    if (box.left < -1 || box.right > innerWidth + 1) found.push(`${label} runs off the side`);
    if (document.querySelector('.live') && !el.closest('.names, .ranking, dialog') && (box.top < -1 || box.bottom > innerHeight + 1)) found.push(`${label} runs off the top or bottom`);
    const holder = el.closest('li, button, .ticket, .stage, .clock, .join, .totals > div');
    if (holder && holder.tagName !== 'OL') {
      const outer = holder.getBoundingClientRect();
      if (box.right > outer.right + 1 || box.left < outer.left - 1 || box.bottom > outer.bottom + slack || box.top < outer.top - slack) found.push(`${label} spills out of its box`);
    }
  }
  for (const list of document.querySelectorAll('.names, .ranking')) {
    if (visible(list) && (list.scrollHeight > list.clientHeight + 1 || list.scrollWidth > list.clientWidth + 1)) found.push(`some of ${list.className} is hidden`);
  }
  if (!document.querySelector('dialog[open]')) {
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const [a, b] = [boxes[i], boxes[j]];
      if (a.el.contains(b.el) || b.el.contains(a.el) || a.el.closest('.notice') || b.el.closest('.notice')) continue;
      const wide = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
      const high = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
      // Text boxes include empty space above and below the letters, so a sliver of overlap is not visible.
      if (wide > 2 && high > Math.max(a.slack, b.slack)) found.push(`${a.label} overlaps ${b.label}`);
    }
  }
  return found;
});

/** Every piece of visible text, with its colour and place on screen. */
const listText = (page) => page.evaluate(() => [...document.querySelectorAll('body *')]
  .filter((el) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && !el.closest('svg, option, .confetti, :disabled')
    && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))
  .map((el) => {
    const range = document.createRange();
    const words = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim());
    range.setStartBefore(words[0]);
    range.setEndAfter(words.at(-1));
    const { left, top, width, height } = range.getBoundingClientRect();
    const style = getComputedStyle(el);
    const covered = document.querySelector('dialog[open]') && !el.closest('dialog');
    const middle = document.elementFromPoint(left + width / 2, top + height / 2);
    const list = el.closest('.players-box ul')?.getBoundingClientRect();
    const scrolledAway = list && (top < list.top || top + height > list.bottom);
    const hidden = covered || scrolledAway || (middle?.closest('.notice') && !el.closest('.notice'));
    return { text: el.textContent.trim().slice(0, 40), left, top, width, height, colour: style.color, size: parseFloat(style.fontSize), hidden: Boolean(hidden) };
  }).filter((t) => !t.hidden && t.width > 4));

/** Measures real contrast from the screenshot, because glass and 3D lighting change what is behind the words. */
const lab = await (await browser.newContext()).newPage();
async function lowContrast(png, texts, scale) {
  return lab.evaluate(async ({ data, texts, scale }) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const pen = canvas.getContext('2d', { willReadFrequently: true });
    pen.drawImage(bitmap, 0, 0);
    const light = (r, g, b) => [r, g, b].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const found = [];
    for (const t of texts) {
      const mine = light(...t.colour.match(/[\d.]+/g).slice(0, 3).map(Number));
      let worst = 99;
      const slices = Math.max(1, Math.min(8, Math.floor(t.width / (t.size * 1.5))));
      for (let s = 0; s < slices; s++) {
        const x = Math.max(0, (t.left + t.width * s / slices) * scale);
        const y = Math.max(0, t.top * scale);
        const w = Math.min(t.width / slices * scale, bitmap.width - x);
        const h = Math.min(t.height * scale, bitmap.height - y);
        if (w < 2 || h < 2) continue;
        const { data: px } = pen.getImageData(x, y, w, h);
        const ratios = [];
        for (let i = 0; i < px.length; i += 4) {
          const other = light(px[i], px[i + 1], px[i + 2]);
          ratios.push((Math.max(mine, other) + 0.05) / (Math.min(mine, other) + 0.05));
        }
        ratios.sort((a, b) => a - b);
        worst = Math.min(worst, ratios[Math.floor(ratios.length * 0.6)]); // Mostly background, past the letters themselves.
      }
      if (worst < (t.size >= 24 ? 3 : 4.5)) found.push(`"${t.text}" is hard to read (contrast ${worst.toFixed(1)})`);
    }
    return found;
  }, { data: png.toString('base64'), texts, scale });
}

const measuring = [];
let shotNumber = 0;
const began = Date.now();
async function shot(page, name) {
  shotNumber += 1;
  if (process.env.TIMES) console.log(`${((Date.now() - began) / 1000).toFixed(1)}s ${name}`);
  const file = `${SHOTS}${String(shotNumber).padStart(2, '0')}-${name}.png`;
  const texts = await listText(page);
  const png = await page.screenshot({ path: file });
  const note = (found) => found.forEach((problem) => problems.push(`${name}: ${problem}`));
  note(await inspect(page));
  measuring.push(lowContrast(png, texts, 1).then(note)); // Runs on while the game continues.
}

const PHONE = { width: 390, height: 844 };
const NASTY = '<img src=x onerror=1>'.slice(0, 20); // Looks like code; must show as plain text.
const LONG_NAME = 'Wilhelmina Featherst'; // 20 characters
const longText = 'Which of these very long answers is the one that tests how text wraps on screen';
const quizFile = {
  title: 'Friday team quiz',
  questions: [
    { text: 'Which mountain range is this?', answers: ['The Alps', 'The Andes', 'The Rockies', 'The Himalayas'], correct: 1, timeLimit: 20, double: false, image: 'https://example.com/pic.png' },
    { text: 'Sound travels faster in water than in air.', answers: ['True', 'False'], correct: 0, timeLimit: 10, double: false, image: 'https://example.com/missing.png' },
  ],
};
const longQuiz = {
  title: 'Long text quiz',
  questions: [
    { text: `<b>Long one:</b> ${'this question is as long as the editor allows, to check that every word still fits on the big screen and on a small phone. '.repeat(2)}`.slice(0, 199) + '?', answers: [`${longText} A`, `${longText} B`, `${longText} C`, `${longText} D`].map((t) => t.slice(-80).trim()), correct: 2, timeLimit: 30, double: true, image: '' },
    { text: 'A second question, so there is a leaderboard.', answers: ['Yes', 'No'], correct: 0, timeLimit: 10, double: false, image: '' },
  ],
};

async function signIn(page) {
  await page.goto(`${url}/host`);
  await page.getByLabel('Host password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('Office general knowledge').waitFor();
}
const importFile = (page, name, data) => page.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });

async function checkEditor() {
  const host = await open('editor', { width: 1920, height: 1080 });
  await host.goto(`${url}/host`);
  await host.getByLabel('Host password').fill('wrong');
  await host.getByRole('button', { name: 'Sign in' }).click();
  await host.getByText('That password is not right.').waitFor();
  await host.waitForTimeout(1000);
  await shot(host, 'host-sign-in');
  await signIn(host);
  await host.waitForTimeout(1500); // Let the 3D mark finish leaving the stage.
  await shot(host, 'host-quiz-list');

  // Editor: add by hand, bulk paste, reorder, and check it survives a refresh.
  await host.getByRole('button', { name: 'New quiz' }).click();
  await host.getByLabel('Quiz title').fill('Made in the editor');
  await host.getByRole('button', { name: 'Add question' }).click();
  await host.getByLabel('Question 1 text').fill('What colour is a ripe banana?');
  await host.getByLabel('Question 1 answer A', { exact: true }).fill('Blue');
  await host.getByLabel('Question 1 answer B', { exact: true }).fill('Yellow');
  await host.getByLabel('Answer B (moon) is right').check();
  await host.getByLabel('Time limit').selectOption('60');
  await host.getByLabel('Double points').check();
  await host.locator('#bulk').fill('How many bits are in a byte? | 4 | *8 | 16 | 32\nThis line has no star | a | b');
  await host.getByRole('button', { name: 'Add these questions' }).click();
  await host.getByText('Line 1: Put a star').waitFor();
  await host.getByRole('button', { name: 'Move Question 2 up' }).click();
  assert.equal(await host.getByLabel('Question 1 text').inputValue(), 'How many bits are in a byte?');
  assert.equal(await host.getByLabel('Answer B (moon) is right').nth(1).isChecked(), true);
  await host.waitForTimeout(400);
  await shot(host, 'host-editor');
  await host.screenshot({ path: `${SHOTS}host-editor-full.png`, fullPage: true });
  await host.reload();
  await host.getByText('Made in the editor').waitFor();

  // Export, then import a quiz file.
  const [exported] = await Promise.all([host.waitForEvent('download'), host.locator('li', { hasText: 'Made in the editor' }).getByRole('button', { name: 'Export' }).click()]);
  assert.equal(exported.suggestedFilename(), 'made-in-the-editor.json');
  await importFile(host, 'bad.json', { nope: 1 });
  await host.getByText('That file is not a quiz export').waitFor();
  await host.context().close();
}

/** Background players who join and answer by themselves. */
function joinCrowd(code, first, last) {
  return Array.from({ length: last - first + 1 }, (_, n) => {
    const i = first + n;
    const socket = connect(url, { forceNew: true, transports: ['websocket'] });
    socket.emitWithAck('player:join', { code, name: i % 4 ? `Colleague ${i}` : `Bartholomew Smith ${i}`, secret: i.toString(16).padStart(32, '0') });
    socket.on('state', (state) => {
      if (state.phase !== 'answering' || state.yourAnswer !== null || socket.busy) return;
      socket.busy = true;
      setTimeout(() => { socket.busy = false; socket.emit('player:answer', { questionId: state.questionId, choice: (i * 7) % state.question.answers.length }); }, 200 + i * 25);
    });
    return socket;
  });
}

async function createGame(host, quiz) {
  await signIn(host);
  await importFile(host, 'quiz.json', { quizzes: [quiz] });
  await host.locator('li', { hasText: quiz.title }).getByRole('button', { name: 'Create game' }).click();
  return (await host.locator('.ticket .code').innerText()).replace(/\s/g, '');
}

/** A very full lobby: removing a player, and the same screen on a small laptop. */
async function checkLobby() {
  const host = await open('lobby host', { width: 1920, height: 1080 });
  const crowd = joinCrowd(await createGame(host, quizFile), 1, 41);
  await host.locator('.crowd h2', { hasText: '41 players' }).waitFor();
  await host.getByRole('button', { name: 'Colleague 41' }).click();
  await host.waitForTimeout(500);
  await shot(host, 'host-remove-player');
  await host.getByRole('button', { name: 'Remove', exact: true }).click();
  await host.locator('.crowd h2', { hasText: '40 players' }).waitFor();
  await host.setViewportSize({ width: 1366, height: 768 });
  await host.mouse.move(5, 500);
  await host.waitForTimeout(900);
  await shot(host, 'host-lobby-small-laptop');
  crowd.forEach((socket) => socket.disconnect());
  await host.context().close();
}

/** The longest text the editor allows, on every screen that shows it, with a host refresh in the middle. */
async function checkLongText() {
  const host = await open('long text host', { width: 1920, height: 1080 });
  const code = await createGame(host, longQuiz);
  const phone = await open('long text phone', PHONE, { hasTouch: true, isMobile: true });
  await phone.goto(`${url}/?code=${code}`);
  await phone.getByLabel('Nickname').fill(LONG_NAME);
  await phone.getByRole('button', { name: 'Join game' }).tap();
  const crowd = joinCrowd(code, 2, 40);
  await host.locator('.crowd h2', { hasText: '40 players' }).waitFor();
  await host.locator('.main-action').click();
  await phone.locator('.screen-intro').waitFor();
  await host.waitForTimeout(1100);
  await shot(host, 'host-intro-long');
  await shot(phone, 'phone-intro-long');
  await host.locator('.phase-answering .answers').waitFor({ timeout: 10_000 });
  await host.waitForTimeout(1000);
  await shot(host, 'host-answers-long');
  await shot(phone, 'phone-answers-long');
  await host.reload();
  await host.getByRole('button', { name: 'Skip' }).click();
  await host.locator('.phase-reveal .votes').waitFor();
  await host.waitForTimeout(1300);
  await shot(host, 'host-result-long');
  await phone.getByText('No answer sent').waitFor();
  await shot(phone, 'phone-no-answer');
  await host.getByRole('button', { name: 'Next' }).click();
  await host.locator('.phase-leaderboard .board').waitFor();
  await host.getByRole('button', { name: /players$/ }).click();
  await host.waitForTimeout(500);
  await shot(host, 'host-player-list');
  crowd.forEach((socket) => socket.disconnect());
  await Promise.all([host.context().close(), phone.context().close()]);
}

/** A phone loses its signal during a question and comes back by itself. The host here is a plain connection. */
async function checkSignalLoss() {
  const host = connect(url, { forceNew: true, transports: ['websocket'] });
  await host.emitWithAck('host:login', { password: PASSWORD });
  const { state } = await host.emitWithAck('host:create', { quiz: quizFile });
  const phone = await open('phone 3', PHONE, { hasTouch: true, isMobile: true });
  await phone.goto(`${url}/?code=${state.code}`);
  await phone.getByLabel('Nickname').fill('Traveller');
  await phone.getByRole('button', { name: 'Join game' }).tap();
  await phone.getByText("You're in").waitFor();
  await host.emitWithAck('host:control', { code: state.code, type: 'start', phaseId: state.phaseId });
  await phone.locator('.screen-answers').waitFor({ timeout: 10_000 });
  await phone.context().setOffline(true);
  await phone.locator('#connecting').waitFor({ timeout: 25_000 });
  await phone.waitForTimeout(400);
  await shot(phone, 'phone-connecting');
  await phone.context().setOffline(false);
  await phone.locator('#connecting').waitFor({ state: 'hidden', timeout: 15_000 });
  assert.equal(await phone.locator('.status .who').innerText(), 'Traveller');
  host.disconnect();
  await phone.context().close();
}

async function playGame() {
  const host = await open('host', { width: 1920, height: 1080 });
  const main = host.locator('.main-action');
  const phase = (page, name) => page.locator(name).waitFor({ timeout: 45_000 });
  await signIn(host);
  await host.locator('html.has-3d').waitFor({ timeout: 5000 });
  await importFile(host, 'quiz.json', { quizzes: [quizFile] });
  await host.getByText('1 quiz imported').waitFor();

  // Lobby
  await host.locator('li', { hasText: 'Friday team quiz' }).getByRole('button', { name: 'Create game' }).click();
  await phase(host, '.phase-lobby .code');
  await host.locator('.qr[src^="data:"]').waitFor();
  await host.waitForTimeout(1500);
  await shot(host, 'host-lobby-empty');
  const code = (await host.locator('.ticket .code').innerText()).replace(/\s/g, '');

  const ana = await open('phone 1', PHONE, { hasTouch: true, isMobile: true });
  const ben = await open('phone 2', PHONE, { hasTouch: true, isMobile: true });
  await ana.goto(url);
  await ana.getByLabel('Game code').fill('111111');
  await ana.getByLabel('Nickname').fill(LONG_NAME);
  await ana.getByRole('button', { name: 'Join game' }).tap();
  await ana.getByText('No game has that code').waitFor();
  await shot(ana, 'phone-join-wrong-code');
  await ana.getByLabel('Game code').fill(code);
  await ana.getByRole('button', { name: 'Join game' }).tap();
  await ana.getByText("You're in").waitFor();
  await ana.waitForTimeout(1000);
  await shot(ana, 'phone-lobby');
  await ben.goto(`${url}/?code=${code}`);
  assert.equal(await ben.getByLabel('Game code').inputValue(), code, 'the QR link fills in the code');
  await ben.waitForTimeout(900);
  await shot(ben, 'phone-join-from-qr');
  await ben.getByLabel('Nickname').fill(LONG_NAME.toUpperCase());
  await ben.getByRole('button', { name: 'Join game' }).tap();
  await ben.getByText('That nickname is taken').waitFor();
  await ben.getByLabel('Nickname').fill(NASTY);
  await ben.getByRole('button', { name: 'Join game' }).tap();
  await ben.getByText("You're in").waitFor();
  await host.getByRole('button', { name: LONG_NAME }).waitFor();

  // Fill the game to 40 with background players, to see the screens at full size.
  const crowd = joinCrowd(code, 3, 40);
  await host.locator('.crowd h2', { hasText: '40 players' }).waitFor();
  await host.waitForTimeout(900);
  await shot(host, 'host-lobby-40-players');
  await host.reload();
  await host.locator('.crowd h2', { hasText: '40 players' }).waitFor();

  // Question 1, with a picture
  await host.getByRole('button', { name: 'Lock game' }).click();
  await host.getByRole('button', { name: 'Unlock game' }).waitFor();
  await main.click();
  await phase(host, '.phase-intro .question');
  await phase(ana, '.screen-intro');
  await host.waitForTimeout(1100);
  await shot(host, 'host-question-intro');
  await shot(ana, 'phone-question-intro');
  await phase(host, '.phase-answering .picture');
  await phase(ana, '.screen-answers');
  await host.waitForTimeout(1000);
  await shot(host, 'host-answers-picture');
  await shot(ana, 'phone-answers');
  await ana.getByRole('button', { name: 'The Andes' }).tap();
  await ana.getByText('Locked in').waitFor();
  await ana.waitForTimeout(300);
  await shot(ana, 'phone-locked-in');
  await ana.reload();
  await ana.getByText('Locked in').waitFor();
  assert.equal(await ana.locator('.answer.is-chosen').innerText(), 'The Andes', 'the answer survives a refresh');
  await ben.getByRole('button', { name: 'The Alps' }).tap();
  await phase(host, '.phase-reveal .votes');
  await host.waitForTimeout(900);
  await shot(host, 'host-result');
  await ana.getByText('Right!').waitFor();
  await ana.waitForTimeout(900);
  await shot(ana, 'phone-right');
  await ben.getByText('Not this time').waitFor();
  await shot(ben, 'phone-wrong');
  await main.click();
  await phase(host, '.phase-leaderboard .board');
  await host.waitForTimeout(2050);
  await host.screenshot({ path: `${SHOTS}host-leaderboard-moving.png` });
  await host.waitForTimeout(700);
  await shot(host, 'host-leaderboard');

  // Question 2: two answers and a picture that fails to load
  await main.click();
  await phase(host, '.phase-answering .answers');
  await phase(ana, '.screen-answers');
  await host.waitForTimeout(900);
  await shot(host, 'host-answers-two');
  await shot(ana, 'phone-answers-two');
  await ana.setViewportSize({ width: 320, height: 568 });
  await shot(ana, 'phone-answers-small');
  await ana.setViewportSize(PHONE);
  await ana.getByRole('button', { name: 'True' }).tap();
  await host.locator('.clock.is-urgent').waitFor();
  await shot(host, 'host-last-seconds');
  await ben.getByRole('button', { name: 'True' }).tap();
  await phase(host, '.phase-reveal .votes');
  await main.dblclick(); // An eager double click must not close the podium.

  // Podium
  await phase(host, '.phase-podium .podium');
  await ana.getByText('Who won?').waitFor();
  await ana.waitForTimeout(1000);
  await shot(ana, 'phone-who-won');
  await host.locator('.step-3.is-shown').waitFor();
  await host.locator('.step-1.is-shown').waitFor();
  await host.waitForTimeout(1900);
  await shot(host, 'host-podium');
  await ana.locator('.screen-final').waitFor();
  await ana.waitForTimeout(900);
  await shot(ana, 'phone-final');
  await host.locator('.ranking-view').waitFor({ timeout: 15_000 });
  await host.waitForTimeout(700);
  await shot(host, 'host-full-ranking');
  const [csv] = await Promise.all([host.waitForEvent('download'), host.getByRole('button', { name: 'Download results' }).click()]);
  await host.getByRole('button', { name: 'Show podium' }).click();
  const chunks = [];
  for await (const chunk of await csv.createReadStream()) chunks.push(chunk);
  const lines = Buffer.concat(chunks).toString('utf8').split('\r\n');
  assert.equal(lines.length, 41);
  assert.match(lines[0], /"Rank","Nickname","Score"/);

  // Play again with the same players, then close the game.
  await host.getByLabel('Quiz for the next game').selectOption({ label: 'Office general knowledge' });
  await host.getByRole('button', { name: 'Play again' }).click();
  await host.locator('.crowd h2', { hasText: '40 players' }).waitFor();
  await ana.getByText("You're in").waitFor();
  assert.equal(await ben.locator('.name-tag').innerText(), NASTY, 'code in a nickname shows as plain text');
  await host.getByRole('button', { name: 'End game' }).click();
  await host.locator('dialog').getByRole('button', { name: 'End game' }).click();
  await host.getByText('Your quizzes').waitFor();
  await ana.getByText('The host ended the game.').waitFor();
  await shot(ana, 'phone-game-ended');
  crowd.forEach((socket) => socket.disconnect());
}

try {
  await Promise.all([playGame(), checkEditor(), checkLobby(), checkLongText(), checkSignalLoss()]);
  await Promise.all(measuring);
} catch (error) {
  problems.push(error.stack);
  for (const [i, context] of browser.contexts().entries()) {
    for (const page of context.pages()) await page.screenshot({ path: `${SHOTS}failed-${i}.png` }).catch(() => {});
  }
}

await browser.close();
await server.close();
if (problems.length) {
  console.error(`FAILED\n- ${[...new Set(problems)].join('\n- ')}`);
  process.exit(1);
}
console.log(`PASSED: full game played, ${shotNumber} screens checked. Screenshots are in e2e/screenshots.`);
process.exit(0);
