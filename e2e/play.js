// Plays a full game in a real browser: one host at 1920x1080 and two players at 390x844.
// Saves a screenshot of every screen and fails if anything overflows, overlaps or is cut off.
//   npm run e2e
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { io as connect } from 'socket.io-client';
import { createApp } from '../src/app.js';
import { limit } from '../public/js/limit.js';
import { startGitHub } from '../test/fake-github.js';

const SHOTS = fileURLToPath(new URL('./screenshots/', import.meta.url));
const PASSWORD = 'e2e-only-password';
if (!process.env.ONLY) await rm(SHOTS, { recursive: true, force: true });
await mkdir(SHOTS, { recursive: true });

const server = createApp({ hostPassword: PASSWORD });
server.httpServer.listen(0);
await once(server.httpServer, 'listening');
const url = `http://localhost:${server.httpServer.address().port}`;

// Uses the Chrome or Edge already on this computer, so no extra browser download is needed.
const options = { args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'] }; // The 3D stage needs the graphics card.
const browser = await chromium.launch({ channel: 'chrome', ...options }).catch(() => chromium.launch({ channel: 'msedge', ...options }));
const problems = [];

/** With `mayDrop`, losing the connection is part of the plan, so the browser may complain about it. */
async function open(name, viewport, { mayDrop = false, ...extra } = {}) {
  const context = await browser.newContext({ viewport, ...extra });
  // Stand-in for a picture on the internet.
  // Not where the connection drops: then the browser's own cache matters, and this would turn it off.
  if (!mayDrop) await context.route('https://example.com/**', (route) => (route.request().url().includes('missing')
    ? route.fulfill({ status: 404 })
    : route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="800" height="500"><rect width="800" height="500" fill="#7ec8ff"/><circle cx="620" cy="130" r="70" fill="#ffe14d"/><path d="M0 500 260 180 430 380 540 260 800 500Z" fill="#2f6b4f"/></svg>' })));
  const page = await context.newPage();
  page.on('pageerror', (error) => problems.push(`${name}: script error: ${error.message}`));
  page.on('console', (message) => { if (message.type() === 'error' && !/404/.test(message.text()) && !(mayDrop && /WebSocket|net::ERR_/.test(message.text()))) problems.push(`${name}: console: ${message.text()}`); });
  page.on('dialog', (dialog) => { problems.push(`${name}: a script ran an alert: ${dialog.message()}`); dialog.dismiss(); });
  return page;
}

/** Looks for text or controls that are cut off, off screen, or lying on top of each other. */
const inspect = (page) => page.evaluate(() => {
  const found = [];
  // Words for screen readers only are kept in a box of one pixel. Nobody sees them, so they cannot be in the way.
  const visible = (el) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && !(el.offsetWidth === 1 && el.offsetHeight === 1);
  const root = document.documentElement;
  if (root.scrollWidth > innerWidth + 1) found.push(`page is ${root.scrollWidth}px wide on a ${innerWidth}px screen`);
  if (document.querySelector('.live') && root.scrollHeight > innerHeight + 1) found.push('host screen scrolls');
  // Everything behind the "Connecting..." cover is blurred on purpose.
  // The same goes for anything behind an open dialog.
  const front = document.querySelector('#connecting:not([hidden])') ?? document.querySelector('dialog[open]') ?? document.body;
  const leaves = [...front.querySelectorAll('*')].filter((el) => visible(el) && !el.closest('svg, [hidden], option, .confetti, .thumb, .rail, .inspector-body')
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
  for (const card of document.querySelectorAll('.quiz-card')) if (card.scrollWidth > card.clientWidth + 1) found.push(`something sticks out of the card "${card.querySelector('h2').textContent}"`);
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
const listText = (page) => page.evaluate(() => {
  // Colours can be written in many ways. Painting one pixel turns any of them into plain red, green and blue.
  const pen = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
  const plain = (colour) => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = colour; pen.fillRect(0, 0, 1, 1); const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data; return `rgba(${r}, ${g}, ${b}, ${a})`; };
  return [...document.querySelectorAll('body *')]
  .filter((el) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && !(el.offsetWidth === 1 && el.offsetHeight === 1) && !el.closest('svg, option, .confetti, .avatar, .drag-ghost, .thumb, :disabled')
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
    return { text: el.textContent.trim().slice(0, 40), left, top, width, height, colour: plain(style.color), size: parseFloat(style.fontSize), hidden: Boolean(hidden) };
  }).filter((t) => !t.hidden && t.width > 4 && !/, 0\)$/.test(t.colour)); // Metallic numerals have no plain text colour.
});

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
let hasFailed = false;
let shotNumber = 0;
const began = Date.now();
async function shot(page, name) {
  shotNumber += 1;
  const file = `${SHOTS}${String(shotNumber).padStart(2, '0')}-${name}.png`;
  // Buttons and messages fade in and out. Half-way through they are hard to read, but only for a moment.
  await page.evaluate(() => Promise.race([
    Promise.allSettled(document.getAnimations().filter((move) => move instanceof CSSTransition && move.effect.getTiming().duration <= 400).map((move) => move.finished)),
    new Promise((resolve) => setTimeout(resolve, 600)),
  ]).then(() => null));
  const before = await listText(page);
  const png = await page.screenshot({ path: file });
  // The game does not wait for the camera. Words that came, went or moved meanwhile may not be in the picture.
  const after = await listText(page);
  const texts = before.filter((a) => after.some((b) => a.text === b.text && Math.abs(a.left - b.left) < 2 && Math.abs(a.top - b.top) < 2));
  if (process.env.TIMES) console.log(`${((Date.now() - began) / 1000).toFixed(1)}s ${name} (${texts.length} of ${before.length} texts)`);
  const note = (found) => found.forEach((problem) => problems.push(`${name}: ${problem}`));
  note(await inspect(page));
  // Runs on while the game continues. Once the test has failed, the browser closes and this may fail too.
  measuring.push(lowContrast(png, texts, 1).then(note, (error) => { if (!hasFailed) problems.push(`${name}: ${error.message}`); }));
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
  theme: { preset: 'porcelain', accent: '' }, // Checks the light theme too.
  questions: [
    { text: `<b>Long one:</b> ${'this question is as long as the editor allows, to check that every word still fits on the big screen and on a small phone. '.repeat(2)}`.slice(0, 199) + '?', answers: [`${longText} A`, `${longText} B`, `${longText} C`, `${longText} D`].map((t) => t.slice(-80).trim()), correct: 2, timeLimit: 30, double: true, image: '' },
    { text: 'A second question, so there is a leaderboard.', answers: ['Yes', 'No'], correct: 0, timeLimit: 10, double: false, image: '' },
  ],
};

async function signIn(page) {
  await page.goto(`${url}/admin`);
  await page.getByLabel('Host password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('heading', { name: 'Office general knowledge' }).waitFor();
}
const importFile = (page, name, data) => page.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });

/** Drags with a real mouse, in small steps, the way a person would. */
async function drag(page, from, to, { x = 0.5, y = 0.5 } = {}) {
  const [a, b] = [await from.boundingBox(), await to.boundingBox()];
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * x, b.y + b.height * y, { steps: 14 });
  await page.waitForTimeout(280); // Let the others finish sliding out of the way.
  await page.mouse.move(b.x + b.width * x + 2, b.y + b.height * y + 1, { steps: 2 });
}

/** Lets go, and waits until what was dragged has landed. */
async function drop(page) {
  await page.mouse.up();
  await page.locator('.drag-ghost').waitFor({ state: 'detached' });
}

/** The builder: every kind of drag and drop, undo, themes, settings and the code panel. */
async function checkBuilder() {
  const host = await open('builder', { width: 1600, height: 900 });
  await host.goto(`${url}/host`); // The old address still works.
  await host.getByLabel('Host password').fill('wrong');
  await host.getByRole('button', { name: 'Sign in' }).click();
  await host.getByText('That password is not right.').waitFor();
  await host.waitForTimeout(1000);
  await shot(host, 'admin-sign-in');
  await signIn(host);
  await shot(host, 'admin-quizzes');

  await host.getByRole('button', { name: 'New quiz' }).click();
  await host.getByRole('button', { name: 'Generate code' }).click();
  await host.getByText('Give the quiz a title.').waitFor();
  await host.getByLabel('Quiz title').fill('Built by dragging');
  await host.getByRole('button', { name: 'Paste a list' }).click();
  await host.locator('#bulk').fill('One? | *a1 | b1 | c1 | d1\nTwo? | a2 | *b2\nThree? | a3 | b3 | *c3\nNo star here | a | b');
  await host.getByRole('button', { name: 'Add questions' }).click();
  await host.getByText('Line 1: Put a star').waitFor();
  await shot(host, 'admin-paste-list');
  await host.getByRole('button', { name: 'Cancel' }).click();
  // The floating copy glides into place after letting go, so wait for it to be gone.
  const order = async () => { await host.locator('.drag-ghost').waitFor({ state: 'detached' }); return host.locator('.rail .thumb p').allInnerTexts(); };
  assert.deepEqual(await order(), ['One?', 'Two?', 'Three?'], 'the untouched blank question was replaced');

  // Reorder questions: with the mouse, then with the keyboard.
  const cards = host.locator('.rail-item');
  await drag(host, cards.nth(0), cards.nth(2), { y: 0.8 });
  await host.screenshot({ path: `${SHOTS}admin-dragging-question.png` });
  await drop(host);
  assert.deepEqual(await order(), ['Two?', 'Three?', 'One?']);
  await host.getByRole('button', { name: 'Move question 3' }).focus();
  await host.keyboard.press('ArrowUp');
  assert.deepEqual(await order(), ['Two?', 'One?', 'Three?']);

  // Drag a new block into the list, then undo and redo it.
  await drag(host, host.getByRole('button', { name: 'True or false' }), cards.nth(1), { y: 0.1 });
  await drop(host);
  assert.deepEqual(await order(), ['Two?', 'New question', 'One?', 'Three?']);
  await host.keyboard.press('Control+z');
  assert.deepEqual(await order(), ['Two?', 'One?', 'Three?']);
  await host.keyboard.press('Control+y');
  assert.deepEqual(await order(), ['Two?', 'New question', 'One?', 'Three?']);
  await host.getByRole('button', { name: 'Edit question 2' }).click();
  await host.getByRole('button', { name: 'Generate code' }).click();
  await host.getByText('Question 2: Write the question.').waitFor();
  await host.getByRole('button', { name: 'Delete', exact: true }).click();
  assert.deepEqual(await order(), ['Two?', 'One?', 'Three?']);

  // Escape puts things back.
  await drag(host, cards.nth(0), cards.nth(2), { y: 0.8 });
  await host.keyboard.press('Escape');
  await drop(host);
  assert.deepEqual(await order(), ['Two?', 'One?', 'Three?']);

  // Reorder answers. The right answer has to follow.
  await host.getByRole('button', { name: 'Edit question 2' }).click();
  const answers = () => host.locator('.tile-edit textarea').evaluateAll((fields) => fields.map((f) => f.value));
  const right = () => host.locator('.tile-edit.is-right textarea').inputValue();
  assert.equal(await right(), 'a1');
  await drag(host, host.getByRole('button', { name: 'Move answer A', exact: true }), host.locator('.tile-edit').nth(3));
  await host.screenshot({ path: `${SHOTS}admin-dragging-answer.png` });
  await drop(host);
  assert.deepEqual(await answers(), ['b1', 'c1', 'd1', 'a1']);
  assert.equal(await right(), 'a1');
  await host.getByRole('button', { name: 'Remove answer A' }).click();
  await host.getByRole('button', { name: 'Answer B (arch) is right' }).click();
  assert.equal(await right(), 'd1');
  await host.getByLabel('Question text').fill('Which mountains are these?');

  // Drop a picture file on the question.
  const files = await host.evaluateHandle(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 2400, height: 1500 });
    const pen = canvas.getContext('2d');
    pen.fillStyle = '#9fc4dc'; pen.fillRect(0, 0, 2400, 1500);
    pen.fillStyle = '#3b5d6e'; pen.beginPath(); pen.moveTo(0, 1500); pen.lineTo(800, 450); pen.lineTo(1300, 1100); pen.lineTo(1650, 700); pen.lineTo(2400, 1500); pen.fill();
    const data = new DataTransfer();
    data.items.add(new File([await new Promise((done) => canvas.toBlob(done, 'image/png'))], 'mountains.png', { type: 'image/png' }));
    return data;
  });
  for (const type of ['dragenter', 'dragover', 'drop']) await host.locator('.canvas').dispatchEvent(type, { dataTransfer: files });
  await host.locator('.canvas-picture img').waitFor();
  await host.getByRole('radio', { name: '30s' }).check();
  await host.getByRole('radio', { name: 'Double' }).check();
  await host.waitForTimeout(300);
  await shot(host, 'admin-builder');

  // Design and game options.
  await host.getByRole('tab', { name: 'Design' }).click();
  await host.getByRole('radio', { name: 'Midnight' }).check();
  await host.getByLabel('Accent colour').fill('#e3bd63');
  await host.waitForTimeout(200);
  await shot(host, 'admin-design');
  await host.getByRole('tab', { name: 'Game' }).click();
  await host.getByRole('radio', { name: 'My own' }).check();
  await host.getByLabel('Your own game code').fill('202700');
  await host.getByLabel('Welcome line').fill('Welcome to the Eternal town hall');
  await host.getByText('Shuffle answers').click();
  await host.waitForTimeout(700);
  await shot(host, 'admin-game-options');

  // Everything survives a refresh.
  await host.waitForTimeout(400);
  await host.reload();
  const card = host.locator('.quiz-card', { hasText: 'Built by dragging' });
  const [exported] = await Promise.all([host.waitForEvent('download'), card.getByRole('button', { name: /^Export/ }).click()]);
  assert.equal(exported.suggestedFilename(), 'built-by-dragging.json');
  const chunks = [];
  for await (const chunk of await exported.createReadStream()) chunks.push(chunk);
  const [saved] = JSON.parse(Buffer.concat(chunks).toString('utf8')).quizzes;
  assert.deepEqual(saved.theme, { preset: 'midnight', accent: '#e3bd63' });
  assert.equal(saved.settings.code, '202700');
  assert.equal(saved.settings.shuffleAnswers, true);
  assert.deepEqual([saved.questions[1].timeLimit, saved.questions[1].double], [30, true]);
  assert.match(saved.questions[1].image, /^data:image\/webp;base64,/);
  assert.ok(saved.questions[1].image.length < 420_000, 'the photo was made smaller');

  // The code panel.
  await card.getByRole('button', { name: 'Generate code' }).click();
  const panel = host.locator('.share-box');
  const shown = async () => (await panel.locator('.share-code').innerText()).replace(/\s/g, '');
  await panel.locator('.share-qr[src]').waitFor();
  assert.equal(await shown(), '202700');
  await host.waitForTimeout(400);
  await shot(host, 'admin-code-ready');
  await panel.getByRole('button', { name: 'New random code' }).click();
  await host.waitForFunction(() => !document.querySelector('.share-code').innerText.replace(/\s/g, '').includes('202700'));
  assert.match(await shown(), /^\d{6}$/);
  await panel.getByLabel('Use your own code').fill('808 080');
  await panel.getByRole('button', { name: 'Set code' }).click();
  await host.waitForFunction(() => document.querySelector('.share-code').innerText.replace(/\s/g, '') === '808080');
  const [guest] = joinCrowd('808080', 7, 7);
  await panel.getByText('1 player joined so far').waitFor();
  assert.equal(await panel.locator('.share-change').isVisible(), false, 'the code is fixed once someone has joined');
  await panel.getByRole('button', { name: 'Close' }).click();
  await host.getByRole('button', { name: /Live games/ }).click();
  await host.getByText('808 080').waitFor();
  await shot(host, 'admin-live-games');
  await host.locator('.game-list li', { hasText: '808 080' }).getByRole('button', { name: 'Open big screen' }).click();
  await host.getByText('Welcome to the Eternal town hall').waitFor();
  await host.waitForTimeout(1500);
  await shot(host, 'host-lobby-custom-theme');
  await host.getByRole('button', { name: 'Admin', exact: true }).click();
  await host.getByRole('heading', { name: 'Quizzes' }).waitFor();
  await importFile(host, 'bad.json', { nope: 1 });
  await host.getByText('That file is not a quiz export').waitFor();
  guest.disconnect();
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

/** Draws photos in the page, since the tests carry no picture files. Returns them as files to choose or drop. */
async function drawPhotos(page) {
  const drawn = await page.evaluate(() => [[1500, 1000, '#5c86b8', '#2c3f4d'], [900, 1300, '#c9b8a4', '#7b4a2f'], [1100, 1100, '#b85c5c', '#4d2c2c'], [1600, 900, '#7f9c86', '#26443a']].map(([width, height, sky, ground], i) => {
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    const pen = canvas.getContext('2d');
    pen.fillStyle = sky; pen.fillRect(0, 0, width, height);
    pen.fillStyle = ground; pen.beginPath(); pen.moveTo(0, height);
    for (let x = 0; x <= 60; x++) pen.lineTo((width * x) / 60, height * (0.62 + 0.13 * Math.sin(x / (3 + i) + i)));
    pen.lineTo(width, height); pen.fill();
    pen.fillStyle = '#f4ead8'; pen.beginPath(); pen.arc(width * (0.3 + i * 0.13), height * 0.3, height * 0.1, 0, 7); pen.fill();
    return canvas.toDataURL('image/jpeg', 0.9);
  }));
  return drawn.map((data, i) => ({ name: `photo-${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(data.split(',')[1], 'base64') }));
}
/** Drops a file at the middle of an element, the way dragging it in from a folder does. */
async function dropFile(page, target, file) {
  const box = await target.boundingBox();
  const dataTransfer = await page.evaluateHandle(({ name, type, bytes }) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], name, { type }));
    return data;
  }, { name: file.name, type: file.mimeType, bytes: file.buffer.toString('base64') });
  const point = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
  for (const type of ['dragenter', 'dragover', 'drop']) await target.dispatchEvent(type, { dataTransfer, ...point });
}
/** The quiz as the browser has saved it. */
async function savedQuiz(page, title) {
  if (await page.locator('.save-status').count()) await page.getByText('Saved in this browser').waitFor();
  return (await storedQuizzes(page)).find((quiz) => quiz.title === title);
}
function storedQuizzes(page) {
  return page.evaluate(() => new Promise((resolve) => {
    const request = indexedDB.open('eternal-quiz');
    request.onsuccess = () => {
      const read = request.result.transaction('saved').objectStore('saved').get('quizzes');
      read.onsuccess = () => { request.result.close(); resolve(read.result); };
    };
  }));
}
/** Waits until these pictures are really there, for five seconds at most. */
async function shows(images) {
  const loaded = () => images.evaluateAll((all) => all.length > 0 && all.every((image) => image.complete && image.naturalWidth > 0));
  for (let i = 0; i < 100 && !(await loaded()); i++) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(await loaded(), `these pictures are shown: ${images}`);
}

/** Photos as answers: filling, dropping, reordering and playing them on the big screen and a phone. */
async function checkPictureAnswers() {
  const host = await open('picture answers', { width: 1440, height: 810 });
  await signIn(host);
  const photos = await drawPhotos(host);
  await host.getByRole('button', { name: 'New quiz' }).click();
  await host.getByLabel('Quiz title').fill('Photo round');
  await host.getByRole('button', { name: 'Picture answers' }).click();
  await host.getByRole('button', { name: 'Edit question 1' }).click();
  await host.getByRole('button', { name: 'Delete', exact: true }).click();
  assert.equal(await host.locator('.picture-drop, .canvas-picture').count(), 0, 'no centre picture in this template');
  await host.getByText('Write the question. Add at least 2 pictures.').waitFor();
  await host.waitForTimeout(300);
  await shot(host, 'admin-photo-answers-empty');
  await host.getByLabel('Question text').fill('Which view is from our roof?');

  // Choose three files at once from tile B: the first goes there, the others fill the empty tiles.
  const [chooser] = await Promise.all([host.waitForEvent('filechooser'), host.getByRole('button', { name: 'Add photo B' }).click()]);
  await chooser.setFiles(photos.slice(0, 3));
  await host.waitForFunction(() => document.querySelectorAll('.photo-area img').length === 3);
  await dropFile(host, host.locator('.photo-tile').nth(3), photos[3]);
  await host.waitForFunction(() => document.querySelectorAll('.photo-area img').length === 4);
  let [question] = (await savedQuiz(host, 'Photo round')).questions;
  const [b, a, c, d] = [1, 0, 2, 3].map((i) => question.pictures[i]);
  assert.equal(new Set([a, b, c, d]).size, 4, 'four different photos');
  assert.ok(question.pictures.every((picture) => picture.startsWith('data:image/webp') && picture.length < 220_000), 'answer photos are kept small, because phones load them too');

  await host.getByLabel('Answer A', { exact: true }).fill('Old office');
  await host.getByLabel('Answer D', { exact: true }).fill('A longer caption that needs a second line');
  await host.getByRole('button', { name: 'Answer A (hexagon) is right' }).click();
  // Drag the photo itself, not just the dots. Its caption and the right answer have to come along.
  await drag(host, host.locator('.photo-area').nth(0), host.locator('.photo-tile').nth(2));
  await host.screenshot({ path: `${SHOTS}admin-dragging-photo.png` });
  await drop(host);
  [question] = (await savedQuiz(host, 'Photo round')).questions;
  assert.deepEqual(question.pictures, [b, c, a, d]);
  assert.deepEqual([question.answers[2], question.correct], ['Old office', 2]);

  // Words and back again keeps the photos.
  await host.getByRole('radio', { name: 'Words' }).check();
  await host.locator('.picture-drop').waitFor();
  await host.getByRole('radio', { name: 'Pictures' }).check();
  assert.equal(await host.locator('.photo-area img').count(), 4);
  await host.mouse.move(700, 780);
  await host.waitForTimeout(400);
  await shot(host, 'admin-photo-answers');

  // Play it.
  await host.setViewportSize({ width: 1920, height: 1080 });
  await host.getByRole('button', { name: 'Generate code' }).click();
  await host.getByRole('button', { name: 'Open the lobby' }).click();
  const code = (await host.locator('.ticket .code').innerText()).replace(/\s/g, '');
  const phone = await open('picture phone', PHONE, { hasTouch: true, isMobile: true });
  await phone.goto(`${url}/?code=${code}`);
  await phone.getByLabel('Nickname').fill('Priya');
  await phone.getByRole('button', { name: 'Join game' }).tap();
  const crowd = joinCrowd(code, 2, 39);
  const silent = connect(url, { forceNew: true, transports: ['websocket'] }); // Never answers, so the question stays open.
  await silent.emitWithAck('player:join', { code, name: 'Thinking', secret: 'f'.repeat(32) });
  await host.locator('.crowd h2', { hasText: '40 players' }).waitFor();
  await host.locator('.main-action').click();
  await phone.locator('.answers.is-pictures').waitFor({ timeout: 10_000 });
  await host.waitForTimeout(900);
  await shows(host.locator('.answers .tile-picture'));
  await shows(phone.locator('.answers .tile-picture'));
  await shot(host, 'host-photo-answers');
  await shot(phone, 'phone-photo-answers');
  await answersFit(phone, 'photo answers');
  await phone.locator('.answer').nth(0).tap();
  await phone.waitForTimeout(300);
  await shot(phone, 'phone-photo-locked-in');
  await host.getByRole('button', { name: 'Skip' }).click();
  await host.locator('.phase-reveal .votes').waitFor();
  await host.waitForTimeout(1300);
  await shot(host, 'host-photo-result');
  await phone.getByText('Not this time').waitFor();
  await shows(phone.locator('.right-answer .tile-picture'));
  await phone.waitForTimeout(700);
  await shot(phone, 'phone-photo-result');
  [...crowd, silent].forEach((socket) => socket.disconnect());
  await Promise.all([host.context().close(), phone.context().close()]);
}

/** A custom slide: everything placed by hand, then checked against the big screen. */
async function checkCustomSlide() {
  const host = await open('custom slide', { width: 1600, height: 900 });
  await signIn(host);
  const photos = await drawPhotos(host);
  await host.getByRole('button', { name: 'New quiz' }).click();
  await host.getByLabel('Quiz title').fill('Made by hand');
  await host.getByRole('button', { name: 'Custom slide' }).click();
  await host.getByRole('button', { name: 'Edit question 1' }).click();
  await host.getByRole('button', { name: 'Delete', exact: true }).click();
  await host.getByText('This slide is empty').waitFor();
  const canvas = host.locator('.canvas');
  const items = host.locator('.canvas .el');
  const at = async (x, y) => { const box = await canvas.boundingBox(); return [box.x + (x * box.width) / 100, box.y + (y * box.width) / 100]; };
  const write = async (item, words) => { await item.focus(); await host.keyboard.press('Enter'); await host.keyboard.type(words); await host.keyboard.press('Escape'); };

  // An information slide: a layout, words typed in place, and a photo dropped in.
  await host.getByRole('button', { name: 'Photo left' }).click();
  await write(items.nth(1), 'Welcome to the town hall');
  await write(items.nth(2), 'Two rounds, then the winners.');
  await dropFile(host, items.nth(0), photos[0]);
  await host.locator('.canvas .el-picture img').waitFor();
  await host.keyboard.press('Escape');
  await host.getByRole('button', { name: 'Shape', exact: true }).click();
  await host.getByRole('radio', { name: 'Line', exact: true }).check();
  await host.getByRole('button', { name: 'Colour: Gold' }).click();
  const [from, to] = [await at(50, 18.2), await at(64, 11)];
  await host.mouse.move(...from);
  await host.mouse.down();
  await host.mouse.move(...to, { steps: 8 });
  assert.equal(await host.locator('.guide.is-vertical').isVisible(), true, 'shows a guide when it lines up with the heading');
  await host.screenshot({ path: `${SHOTS}admin-slide-lining-up.png` });
  await host.mouse.up();
  await host.waitForTimeout(300);
  await shot(host, 'admin-slide-item');
  await host.keyboard.press('Escape');

  // A question slide, starting from a normal question.
  await host.getByRole('button', { name: 'Multiple choice' }).click();
  await host.getByLabel('Question text').fill('Where was the first office?');
  for (const [letter, words] of [['A', 'Pune'], ['B', 'Kochi'], ['C', 'Chennai'], ['D', 'Mysuru']]) await host.getByLabel(`Answer ${letter}`, { exact: true }).fill(words);
  await host.getByRole('button', { name: 'Answer C (cross) is right' }).click();
  await host.getByRole('button', { name: 'Customise freely' }).click();
  await canvas.locator('.el-answer').first().waitFor();
  assert.equal(await canvas.locator('.el-answer').count(), 4);
  // Move the heading, recolour one answer, give another a photo, and remove one.
  await canvas.locator('.el-answer').nth(3).focus();
  await host.keyboard.press('Delete');
  await canvas.locator('.el-answer').nth(0).focus();
  await host.getByRole('button', { name: 'Tile colour: Gold' }).click();
  await dropFile(host, canvas.locator('.el-answer').nth(1), photos[2]);
  await canvas.locator('.el-answer img').waitFor();
  await canvas.locator('.el-text').first().focus();
  for (let i = 0; i < 3; i++) await host.keyboard.press('Shift+ArrowUp');
  await host.getByRole('button', { name: 'Back to the slide' }).click();
  await host.getByLabel('Words on phones').fill('The very first office?');
  await host.waitForTimeout(400);
  await shot(host, 'admin-slide-question');

  const saved = await savedQuiz(host, 'Made by hand');
  assert.deepEqual(saved.questions.map((q) => q.kind), ['custom', 'custom']);
  assert.deepEqual([saved.questions[1].answers, saved.questions[1].correct, saved.questions[1].colours], [['Pune', 'Kochi', 'Chennai'], 2, ['#e3bd63', '', '']]);
  await host.getByText('1 question, 1 slide').waitFor();

  // Where everything sits, in slide units: the same in the builder and on the big screen.
  const places = (page, slide) => page.evaluate((selector) => {
    const box = document.querySelector(selector).getBoundingClientRect();
    return [...document.querySelectorAll(`${selector} .el`)].map((el) => {
      const own = el.getBoundingClientRect();
      return [own.left - box.left, own.top - box.top, own.width, own.height].map((n) => (n / box.width) * 100);
    });
  }, slide);
  const same = (built, live, name) => built.forEach((place, i) => place.forEach((n, side) => assert.ok(Math.abs(n - live[i][side]) < 0.45, `${name}: item ${i + 1} sits at ${live[i]} instead of ${place}`)));
  const questionPlaces = await places(host, '.canvas .slide');
  await host.getByRole('button', { name: 'Edit question 1' }).click();
  const slidePlaces = await places(host, '.canvas .slide');

  await host.setViewportSize({ width: 1920, height: 1080 });
  await host.getByRole('button', { name: 'Generate code' }).click();
  await host.getByRole('button', { name: 'Open the lobby' }).click();
  const code = (await host.locator('.ticket .code').innerText()).replace(/\s/g, '');
  const phone = await open('custom phone', PHONE, { hasTouch: true, isMobile: true });
  await phone.goto(`${url}/?code=${code}`);
  await phone.getByLabel('Nickname').fill('Rahul');
  await phone.getByRole('button', { name: 'Join game' }).tap();
  const crowd = joinCrowd(code, 2, 40);
  await host.locator('.crowd h2', { hasText: '40 players' }).waitFor();
  const main = host.locator('.main-action');
  await main.click();
  await host.locator('.phase-slide .slide').waitFor();
  await host.waitForTimeout(900);
  same(slidePlaces, await places(host, '.stage .slide'), 'information slide');
  await shot(host, 'host-info-slide');
  await phone.getByText('Welcome to the town hall').waitFor();
  await phone.waitForTimeout(700);
  await shot(phone, 'phone-info-slide');
  await main.click();
  await host.locator('.phase-intro .slide').waitFor();
  assert.equal(await host.locator('.stage .el-answer').count(), 0, 'answers stay hidden while people read');
  await host.locator('.phase-answering .el-answer').first().waitFor({ timeout: 10_000 });
  await host.waitForTimeout(700);
  same(questionPlaces, await places(host, '.stage .slide'), 'question slide');
  const secondsLeft = async () => Number((await host.locator('.stage .el-timer strong').innerText()));
  const [before] = [await secondsLeft(), await host.waitForTimeout(1300)];
  const after = await secondsLeft();
  assert.ok(after < before && before <= 20 && after > 5, `the countdown on the slide is live (${before}, then ${after})`);
  assert.match(await host.locator('.stage .el-counter').innerText(), /of 40 answered/);
  await shot(host, 'host-custom-question');
  await phone.getByText('The very first office?').waitFor();
  assert.equal(await phone.locator('.answer').nth(0).evaluate((el) => getComputedStyle(el).color), 'rgb(16, 17, 20)', 'dark words on the gold answer');
  await shot(phone, 'phone-custom-question');
  await answersFit(phone, 'custom question');
  await phone.locator('.answer').nth(2).tap();
  await host.locator('.phase-reveal .votes').waitFor();
  await host.waitForTimeout(1300);
  await shot(host, 'host-custom-result');
  await phone.getByText('Correct', { exact: true }).waitFor();
  crowd.forEach((socket) => socket.disconnect());
  await Promise.all([host.context().close(), phone.context().close()]);
}

/** Holds photos back while they are being read, so "still loading" lasts exactly as long as a check needs it. */
const holdPhotos = (page) => page.evaluate(() => {
  const read = window.createImageBitmap;
  let go;
  const gate = new Promise((resolve) => { go = resolve; });
  window.createImageBitmap = async (...given) => { await gate; return read(...given); };
  window.letPhotosGo = () => { window.createImageBitmap = read; go(); };
});
const letPhotosGo = (page) => page.evaluate(() => window.letPhotosGo());
async function choosePhotos(page, button, photos) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()]);
  await chooser.setFiles(photos);
}

/** Photos from a phone take a moment to load. Whatever the host does meanwhile, nothing goes wrong or missing. */
async function checkSlowPhotos() {
  const host = await open('slow photos', { width: 1440, height: 900 });
  await signIn(host);
  const photos = await drawPhotos(host);
  const preview = (index) => host.locator('.rail-item').nth(index).locator('.thumb img');
  const select = (index) => host.locator('.rail-item').nth(index).locator('.card-open').click();
  const slideTool = (name) => host.locator('.slide-tools').getByRole('button', { name, exact: true });
  const count = async (images, wanted, what) => {
    for (let i = 0; i < 40 && await images.count() !== wanted; i++) await host.waitForTimeout(50);
    assert.equal(await images.count(), wanted, what);
  };
  await host.getByRole('button', { name: 'New quiz' }).click();
  await host.getByLabel('Quiz title').fill('Slow photos');
  await host.getByLabel('Question text').fill('First question');

  // The list on the left always shows what a question looks like now.
  await choosePhotos(host, host.locator('.picture-drop'), photos[0]);
  await host.locator('.canvas-picture img').waitFor();
  await count(preview(0), 1, 'a new picture shows in the list');
  await host.locator('.canvas-picture').hover();
  await host.locator('.canvas-picture').getByRole('button', { name: 'Remove' }).click();
  await count(preview(0), 0, 'a removed picture leaves the list');
  await host.getByRole('radio', { name: 'Pictures' }).check();
  await count(host.locator('.rail-item').first().locator('.thumb-photos'), 1, 'the list follows a switch to picture answers');
  await host.getByRole('radio', { name: 'Words' }).check();
  await count(host.locator('.rail-item').first().locator('.thumb-photos'), 0, 'and back');

  // A photo for a custom slide is still loading when the host opens another question.
  await host.getByRole('button', { name: 'Custom slide' }).click();
  await host.locator('.canvas.is-custom .slide').waitFor();
  await holdPhotos(host);
  await choosePhotos(host, slideTool('Picture'), photos[1]);
  await select(0);
  await host.getByLabel('Question text').waitFor();
  await letPhotosGo(host);
  await count(preview(1), 1, 'the photo still lands on its own slide');
  assert.equal(await host.getByLabel('Question text').inputValue(), 'First question', 'the question that was opened stays open');
  assert.equal(await host.locator('.canvas .slide').count(), 0, 'and the slide does not cover it');

  // The same with photos as answers.
  await host.getByRole('button', { name: 'Picture answers' }).click();
  await host.locator('.photo-drop').first().waitFor();
  await holdPhotos(host);
  await choosePhotos(host, host.locator('.photo-drop').first(), photos);
  await host.locator('.rail-item', { hasText: 'First question' }).locator('.card-open').click();
  await letPhotosGo(host);
  await count(host.locator('.thumb-photos img'), 4, 'all four photos show in the list');

  // Undo while a photo is loading. It cannot be added to what is not there any more, so the host has to know.
  await host.locator('.canvas-answers').waitFor();
  await host.getByLabel('Question text').fill('First question, changed');
  await savedQuiz(host, 'Slow photos');
  await holdPhotos(host);
  await choosePhotos(host, host.locator('.picture-drop'), photos[2]);
  await host.keyboard.press('Control+z');
  await letPhotosGo(host);
  await host.getByText('The quiz changed while that picture was loading. Please add it again.').waitFor();
  assert.equal(await host.locator('.canvas-picture').count(), 0);
  await host.context().close();
}

/** The clock is running, so every answer has to be on the screen without scrolling, however the phone is held. */
async function answersFit(page, name, sizes = [[844, 340], [667, 331], [320, 460], [360, 560]]) {
  const usual = page.viewportSize();
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    const hidden = await page.locator('.answers .answer').evaluateAll((all) => all.filter((el) => { const box = el.getBoundingClientRect(); return box.bottom > innerHeight + 1 || box.top < 0; }).length);
    if (hidden) problems.push(`${name}: on a phone of ${width} by ${height}, ${hidden} answers are off the screen`);
  }
  await page.setViewportSize(usual);
}

async function openLobby(host, title) {
  await host.locator('.quiz-card', { hasText: title }).getByRole('button', { name: 'Generate code' }).click();
  await host.getByRole('button', { name: 'Open the lobby' }).click();
  await host.locator('.phase-lobby .code').waitFor();
}

async function createGame(host, quiz) {
  await signIn(host);
  await importFile(host, 'quiz.json', { quizzes: [quiz] });
  await openLobby(host, quiz.title);
  return (await host.locator('.ticket .code').innerText()).replace(/\s/g, '');
}

/** Quizzes made with earlier versions were kept in localStorage. They have to appear, and stay. */
async function checkOldQuizzes() {
  const host = await open('old quizzes', { width: 1366, height: 768 });
  await host.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', 'yes');
    localStorage.setItem('quiz.quizzes', JSON.stringify([
      { id: 'a1', title: 'From the first version', questions: [{ text: 'Old question?', answers: ['Yes', 'No', '', ''], correct: 1, timeLimit: 20, double: false, image: '' }] },
      { id: 'b2', title: 'From the second version', theme: { preset: 'evergreen', accent: '' }, settings: { code: '123321' }, questions: [{ text: 'Newer?', answers: ['A', 'B', 'C'], correct: 0, timeLimit: 30, double: true, image: '' }] },
    ]));
  });
  await host.goto(`${url}/admin`);
  await host.getByLabel('Host password').fill(PASSWORD);
  await host.getByRole('button', { name: 'Sign in' }).click();
  await host.getByRole('heading', { name: 'From the second version' }).waitFor();
  assert.equal(await host.locator('.quiz-card').count(), 2);
  await host.locator('.quiz-card', { hasText: 'From the first version' }).getByRole('button', { name: 'Edit', exact: true }).click();
  assert.deepEqual(await host.locator('.tile-edit textarea').evaluateAll((fields) => fields.map((f) => f.value)), ['Yes', 'No']);
  assert.equal(await host.locator('.tile-edit.is-right textarea').inputValue(), 'No');
  await host.getByLabel('Question text').fill('Old question, new words?');
  await savedQuiz(host, 'From the first version');
  // From here on the old copy is no longer needed.
  await host.evaluate(() => localStorage.removeItem('quiz.quizzes'));
  await host.reload();
  await host.locator('.quiz-card', { hasText: 'From the second version' }).waitFor();
  const kept = await savedQuiz(host, 'From the first version').catch(() => null);
  assert.equal(kept?.questions[0].text, 'Old question, new words?');
  await host.context().close();
}

/** Quizzes saved online: made on one computer, there on the next, and safe through restarts and outages. */
async function checkEverywhere() {
  const github = await startGitHub();
  const start = async (port, storage) => {
    const app = createApp({ hostPassword: PASSWORD, storage });
    app.httpServer.listen(port);
    await once(app.httpServer, 'listening');
    return app;
  };
  let app = await start(0, null); // First without online saving, the way it was before.
  const { port } = app.httpServer.address();
  const site = `http://localhost:${port}`;
  const restart = async (storage = github.storage) => { await app.close(); app = await start(port, storage); };
  const signInTo = async (page) => {
    if (!page.url().startsWith(site)) await page.goto(`${site}/admin`);
    await page.getByLabel('Host password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('heading', { name: 'Quizzes', exact: true }).waitFor();
  };
  const card = (page, title) => page.locator('.quiz-card', { has: page.getByRole('heading', { name: title, exact: true }) });
  const titles = (page) => page.locator('.quiz-card h2').allTextContents();
  const edit = (page, title) => card(page, title).getByRole('button', { name: 'Edit', exact: true }).click();
  const online = (page) => page.locator('.save-status', { hasText: 'Saved online' }).waitFor();
  const saved = (title) => Object.values(github.quizzes()).find((quiz) => quiz.title === title);

  // The laptop has a quiz with photos from before.
  const laptop = await open('laptop', { width: 1440, height: 900 }, { mayDrop: true });
  await signInTo(laptop);
  const photos = (await drawPhotos(laptop)).map((photo) => `data:${photo.mimeType};base64,${photo.buffer.toString('base64')}`);
  await importFile(laptop, 'tour.json', { quizzes: [{
    title: 'Office tour',
    questions: [
      { kind: 'pictures', text: 'Which view is from our roof?', answers: ['', '', 'Old office', ''], pictures: photos.slice(0, 4), correct: 2, timeLimit: 20 },
      { kind: 'custom', answers: [], elements: [{ type: 'text', text: 'Half time', size: 6, x: 10, y: 18, w: 40, h: 8 }, { type: 'picture', image: photos[1], x: 60, y: 5, w: 35, h: 40 }] },
    ],
  }] });
  await laptop.getByText('Quizzes are saved in this browser only').waitFor();

  // Online saving is switched on. What was only on the laptop goes online by itself.
  await restart();
  await laptop.getByLabel('Host password').waitFor();
  await signInTo(laptop);
  await laptop.getByText('Quizzes are saved online').waitFor();
  assert.deepEqual(await titles(laptop), ['Office general knowledge', 'Office tour']);
  assert.equal(github.photos().length, 4);
  await shot(laptop, 'admin-saved-online');

  // Another computer: the same quizzes, with their photos, and no second example quiz.
  const desk = await open('desk', { width: 1440, height: 900 }, { mayDrop: true });
  await signInTo(desk);
  assert.deepEqual(await titles(desk), ['Office general knowledge', 'Office tour']);
  await shows(card(desk, 'Office tour').locator('.thumb-photos img'));
  await edit(desk, 'Office tour');
  await online(desk);
  await shows(desk.locator('.canvas .photo-area img'));
  await desk.getByLabel('Question text').fill('Which photo is from our own roof?');
  await desk.getByLabel('Quiz title').fill('Office tour 2027');
  await online(desk);
  assert.equal(saved('Office tour 2027').questions[0].text, 'Which photo is from our own roof?');
  assert.match(saved('Office tour 2027').questions[0].pictures[2], /^\/picture\/[0-9a-f]{32}$/, 'photos are kept as links');

  // The laptop follows by itself, in the list and in the builder. Undo works there too.
  await card(laptop, 'Office tour 2027').waitFor();
  await edit(laptop, 'Office tour 2027');
  assert.equal(await laptop.getByLabel('Question text').inputValue(), 'Which photo is from our own roof?');
  await desk.getByLabel('Question text').fill('Which one is our roof?');
  await laptop.getByText('This quiz was changed on another computer. You see the newest version.').waitFor();
  assert.equal(await laptop.getByLabel('Question text').inputValue(), 'Which one is our roof?');
  await shot(laptop, 'admin-changed-elsewhere');
  await laptop.getByRole('button', { name: 'Undo' }).click();
  assert.equal(await laptop.getByLabel('Question text').inputValue(), 'Which photo is from our own roof?');
  await online(laptop);

  // Both change it while the laptop has no connection. Nobody's work is lost.
  await laptop.context().setOffline(true);
  await laptop.getByLabel('Question text').fill('Changed on the train');
  await laptop.locator('#connecting').waitFor({ timeout: 25_000 });
  await desk.getByLabel('Question text').fill('Changed at the desk');
  await online(desk);
  await laptop.context().setOffline(false);
  await laptop.locator('#connecting').waitFor({ state: 'hidden', timeout: 15_000 });
  await laptop.getByText('Both versions are kept').waitFor();
  assert.equal(await laptop.getByLabel('Question text').inputValue(), 'Changed on the train');
  await online(laptop);
  assert.equal(saved('Office tour 2027').questions[0].text, 'Changed at the desk');
  assert.equal(saved('Office tour 2027 (my version)').questions[0].text, 'Changed on the train');

  // GitHub is down for a while. The builder says so, keeps the change, and saves it later.
  github.fail({ status: 503, only: (call) => call.startsWith('POST') });
  await desk.getByLabel('Question text').fill('Changed during the outage');
  await desk.locator('.save-status.is-bad', { hasText: 'Saved in this browser only. GitHub has a problem at the moment (503).' }).waitFor();
  await shot(desk, 'admin-not-online');
  await desk.getByRole('button', { name: 'Back to all quizzes' }).click();
  await desk.getByText('Quizzes are saved in this browser only for now.').waitFor();
  await shot(desk, 'admin-not-online-list');
  github.fail(null);
  await desk.getByText('Quizzes are saved online').waitFor({ timeout: 25_000 });
  assert.equal(saved('Office tour 2027').questions[0].text, 'Changed during the outage');

  // After a restart a third browser starts a game. Phones get the photos.
  await restart();
  const hall = await open('hall', { width: 1920, height: 1080 });
  await signInTo(hall);
  await openLobby(hall, 'Office tour 2027 (my version)');
  const code = (await hall.locator('.ticket .code').innerText()).replace(/\s/g, '');
  const phone = await open('phone 6', PHONE, { hasTouch: true, isMobile: true });
  await phone.goto(`${site}/?code=${code}`);
  await phone.getByLabel('Nickname').fill('Maya');
  await phone.getByRole('button', { name: 'Join game' }).tap();
  await phone.getByText("You're in").waitFor();
  await hall.locator('.main-action').click();
  await phone.locator('.screen-answers').waitFor({ timeout: 10_000 });
  await shows(phone.locator('.screen-answers img'));
  await shows(hall.locator('.live img[src^="/picture/"]'));
  // On to the podium, where "Play again" is offered.
  await phone.locator('.answer').first().tap();
  await hall.locator('.phase-reveal .votes').waitFor();
  await hall.locator('.main-action').click();
  await hall.locator('.phase-slide').waitFor();
  await hall.locator('.main-action').click();
  await hall.locator('.phase-podium .podium').waitFor();

  // An export made on a computer that never had the photos still has them inside.
  await signInTo(desk);
  const [file] = await Promise.all([desk.waitForEvent('download'), card(desk, 'Office tour 2027').getByRole('button', { name: /^Export/ }).click()]);
  const exported = JSON.parse(await readFile(await file.path(), 'utf8')).quizzes[0];
  assert.deepEqual(exported.questions[0].pictures, photos.slice(0, 4), 'exactly the photos that were put in');

  // Deleted on one computer, gone on the other. After signing out nothing is left in the browser.
  await signInTo(laptop);
  await card(desk, 'Office tour 2027 (my version)').getByRole('button', { name: /^Delete/ }).click();
  await desk.getByText('It is deleted on every computer.').waitFor();
  await desk.getByRole('button', { name: 'Delete quiz' }).click();
  await card(laptop, 'Office tour 2027 (my version)').waitFor({ state: 'detached' });
  // The hall still offers it for another game.
  await hall.locator('.finish:not(.is-waiting)').waitFor();
  await hall.locator('.again select').selectOption({ label: 'Office tour 2027 (my version)' });
  await hall.getByRole('button', { name: 'Play again' }).click();
  await hall.getByText('That quiz is not there any more. Choose another one.').waitFor();
  assert.deepEqual(await hall.locator('.again option').allTextContents(), ['Office general knowledge', 'Office tour 2027'], 'only quizzes that exist are offered now');
  assert.equal(saved('Office tour 2027 (my version)'), undefined);
  await desk.getByRole('button', { name: 'Sign out' }).click();
  await desk.getByLabel('Host password').waitFor();
  assert.deepEqual(await storedQuizzes(desk), []);
  await signInTo(desk);
  assert.deepEqual(await titles(desk), ['Office general knowledge', 'Office tour 2027']);

  // Somebody deleted the repository and made a new one. The quizzes go there from any browser that has them.
  github.startOver();
  await restart();
  await signInTo(laptop);
  await laptop.getByText('Quizzes are saved online').waitFor();
  assert.deepEqual(await titles(laptop), ['Office general knowledge', 'Office tour 2027']);
  assert.deepEqual(Object.values(github.quizzes()).map(({ title }) => title).sort(), ['Office general knowledge', 'Office tour 2027']);
  assert.equal(github.photos().length, 4);

  // One photo is gone for good. The rest of the quiz is still saved, and the host hears what is missing.
  github.edit({ [`pictures/${saved('Office tour 2027').questions[0].pictures[3].slice(9)}.${photos[3].match(/image\/(\w+)/)[1]}`]: undefined });
  assert.equal(github.photos().length, 3);
  await restart();
  const cafe = await open('cafe', { width: 1440, height: 900 }, { mayDrop: true });
  await signInTo(cafe);
  await edit(cafe, 'Office tour 2027');
  await cafe.getByLabel('Question text').fill('Which of these is our roof?');
  await cafe.getByText('1 photo in "Office tour 2027" could not be found any more. Please add it again.').waitFor();
  await online(cafe);
  assert.equal(await cafe.getByRole('button', { name: 'Add photo D' }).count(), 1, 'an empty place to drop it again');
  assert.deepEqual(saved('Office tour 2027').questions[0].pictures.map(Boolean), [true, true, true, false]);
  assert.equal(saved('Office tour 2027').questions[0].text, 'Which of these is our roof?');

  await Promise.all([cafe, laptop, desk, hall, phone].map((page) => page.context().close()));
  await app.close();
  await github.stop();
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
  await answersFit(phone, 'very long answers', [[844, 340], [390, 664]]);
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
  const phone = await open('phone 3', PHONE, { hasTouch: true, isMobile: true, mayDrop: true });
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
  await openLobby(host, 'Friday team quiz');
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
  await answersFit(ana, 'normal answers');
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
  await ana.getByText('Correct', { exact: true }).waitFor();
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
  await ana.getByRole('button', { name: 'True' }).tap(); // First, because there are only 10 seconds.
  await shot(ben, 'phone-answers-two');
  await ben.setViewportSize({ width: 320, height: 568 });
  await shot(ben, 'phone-answers-small');
  await ben.setViewportSize(PHONE);
  await host.locator('.clock.is-urgent').waitFor();
  await shot(host, 'host-last-seconds');
  await phase(host, '.phase-reveal .votes'); // Ben never answers, so the time runs out.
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
  await host.getByRole('heading', { name: 'Quizzes' }).waitFor();
  await ana.getByText('The host ended the game.').waitFor();
  await ana.waitForTimeout(1200);
  await shot(ana, 'phone-game-ended');
  crowd.forEach((socket) => socket.disconnect());
}

try {
  const parts = { playGame, checkEverywhere, checkCustomSlide, checkBuilder, checkPictureAnswers, checkSlowPhotos, checkLongText, checkSignalLoss, checkLobby, checkOldQuizzes };
  // ONLY=checkBuilder runs a single part while working on it. Separate several with commas.
  const only = process.env.ONLY?.split(',');
  const chosen = Object.entries(parts).filter(([name]) => !only || only.includes(name));
  // The full game takes the longest and runs beside the others. They take turns, because too many pages
  // drawing 3D at once make the browser itself stall.
  const inTurn = limit(3);
  await Promise.all(chosen.map(([, run]) => (run === playGame ? run() : inTurn(run))));
  await Promise.all(measuring);
} catch (error) {
  hasFailed = true;
  problems.push(error.stack);
  for (const [i, context] of browser.contexts().entries()) {
    for (const page of context.pages()) {
      // Where each page was when it happened. The one that is stuck usually stands out.
      const state = page.evaluate(() => {
        const loading = performance.getEntriesByType('resource').filter((entry) => !entry.responseEnd).map((entry) => entry.name);
        return [document.readyState, document.getElementById('app')?.className || 'nothing shown', document.querySelector('#connecting')?.hidden ? 'connected' : 'not connected', ...loading].join(', ');
      });
      const words = await Promise.race([state, new Promise((resolve) => setTimeout(resolve, 3000, 'does not respond'))]).catch((problem) => problem.message.split('\n')[0]);
      problems.push(`page ${i}, ${page.url().replace(/^http:\/\/localhost:\d+/, '')}: ${words}`);
      await page.screenshot({ path: `${SHOTS}failed-${i}.png`, timeout: 5000 }).catch(() => {});
    }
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
