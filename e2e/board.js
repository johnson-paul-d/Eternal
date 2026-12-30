// Runs a whole Photo Board in a real browser: one host at 1920x1080, two phones at 390x844, and 38
// more colleagues posting at once. Checks every screen, then downloads and checks the poster.
//   npm run e2e:board
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { io as connect } from 'socket.io-client';
import { createApp } from '../src/app.js';
import { startGitHub } from '../test/fake-github.js';
import { drawPortrait, WORDS } from './portrait.js';

const SHOTS = fileURLToPath(new URL('./screenshots-board/', import.meta.url));
await rm(SHOTS, { recursive: true, force: true });
await mkdir(SHOTS, { recursive: true });
const PASSWORD = 'e2e-only-password';
const github = await startGitHub(); // A stand-in, so nothing real is touched.
const server = createApp({ hostPassword: PASSWORD, storage: github.storage });
server.httpServer.listen(0);
await once(server.httpServer, 'listening');
const url = `http://localhost:${server.httpServer.address().port}`;
const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch({ channel: 'msedge' }));
const problems = [];
const PHONE = { width: 390, height: 844 };

async function open(name, viewport, extra = {}) {
  const page = await (await browser.newContext({ viewport, acceptDownloads: true, ...extra })).newPage();
  page.on('pageerror', (error) => problems.push(`${name}: script error: ${error.message}`));
  page.on('console', (message) => { if (message.type() === 'error') problems.push(`${name}: console: ${message.text()}`); });
  page.on('dialog', (dialog) => { problems.push(`${name}: a script ran an alert`); dialog.dismiss(); });
  return page;
}

/** Finds text that is cut off, overlapping, over the portrait, or too faint against what is really behind it. */
const lab = await (await browser.newContext()).newPage();
async function shot(page, name, { hides = false } = {}) {
  const texts = await page.evaluate(() => {
    const front = document.querySelector('#connecting:not([hidden])') ?? [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body; // The one in front.
    return [...front.querySelectorAll('*')].filter((el) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && !el.closest('.remove, :disabled, .is-waiting')
      && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())).map((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const { left, top, right, bottom } = range.getBoundingClientRect();
      const style = getComputedStyle(el);
      const group = el.closest('.note, .spot, .join, header, article')?.outerHTML.length ?? 0;
      return { text: el.textContent.trim().slice(0, 40), left, top, right, bottom, colour: style.color, size: parseFloat(style.fontSize), group, note: Boolean(el.closest('.note')) };
    });
  });
  const spills = await page.evaluate(() => [...document.querySelectorAll('.note')].filter((note) => note.scrollWidth > note.clientWidth + 2).map((note) => note.textContent.slice(0, 40)));
  spills.forEach((text) => problems.push(`${name}: "${text}" is wider than its column`));
  const view = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, wide: document.documentElement.scrollWidth, tall: document.documentElement.scrollHeight, board: Boolean(document.querySelector('.board')), portrait: document.querySelector('.wall .portrait')?.getBoundingClientRect().toJSON() }));
  const png = await page.screenshot({ path: `${SHOTS}${name}.png` });
  if (view.wide > view.width + 1) problems.push(`${name}: the page is wider than the screen`);
  if (view.board && view.tall > view.height + 1) problems.push(`${name}: the wall scrolls`);
  const meets = (a, b, slack) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > slack;
  texts.forEach((t, i) => {
    if (t.left < -1 || t.right > view.width + 1) problems.push(`${name}: "${t.text}" runs off the side`);
    if (view.board && !hides && (t.top < -1 || t.bottom > view.height + 1)) problems.push(`${name}: "${t.text}" runs off the top or bottom`);
    if (t.note && view.portrait && meets(t, view.portrait, 1)) problems.push(`${name}: "${t.text}" covers the portrait`);
    for (const other of texts.slice(i + 1)) if (meets(t, other, Math.max(t.size, other.size) * 0.35)) problems.push(`${name}: "${t.text}" overlaps "${other.text}"`);
  });
  const faint = await lab.evaluate(async ({ data, texts, view }) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const pen = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', { willReadFrequently: true });
    pen.drawImage(bitmap, 0, 0);
    const light = (rgb) => rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    return texts.flatMap((t) => {
      if (t.bottom > view.height || t.top < 0 || t.right - t.left < 4) return [];
      const scale = bitmap.width / view.width;
      const { data: px } = pen.getImageData(t.left * scale, t.top * scale, Math.max(1, (t.right - t.left) * scale), Math.max(1, (t.bottom - t.top) * scale));
      const mine = light(t.colour.match(/[\d.]+/g).slice(0, 3).map(Number));
      const ratios = [];
      for (let i = 0; i < px.length; i += 4) { const other = light([px[i], px[i + 1], px[i + 2]]); ratios.push((Math.max(mine, other) + 0.05) / (Math.min(mine, other) + 0.05)); }
      ratios.sort((a, b) => a - b);
      const contrast = ratios[Math.floor(ratios.length * 0.6)];
      return contrast < 4.5 ? [`"${t.text}" is hard to read (contrast ${contrast.toFixed(1)})`] : [];
    });
  }, { data: png.toString('base64'), texts, view });
  faint.forEach((problem) => problems.push(`${name}: ${problem}`));
}

try {
  const host = await open('host', { width: 1920, height: 1080 });
  await host.goto(`${url}/board/host`);
  await host.getByLabel('Host password').fill('wrong');
  await host.getByRole('button', { name: 'Sign in' }).click();
  await host.getByText('That password is not right.').waitFor();
  await host.waitForTimeout(350); // The button fades back in.
  await shot(host, '01-host-sign-in');
  await host.getByLabel('Host password').fill(PASSWORD);
  await host.getByRole('button', { name: 'Sign in' }).click();
  await host.getByText('Who is it for?').waitFor();
  await shot(host, '02-host-new-board');

  // Set up: a file that is not a photo first, then crop a real one.
  await host.getByRole('button', { name: 'Create board' }).click();
  await host.getByText("Enter the person's name.").waitFor();
  await host.getByLabel('Name', { exact: true }).fill('Priya Raman');
  await host.getByLabel('Headline').fill('Farewell and thank you');
  await host.locator('#photo').setInputFiles({ name: 'x.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
  await host.getByText('Choose a JPG, PNG or WebP photo.').waitFor();
  const portrait = Buffer.from(await host.evaluate(drawPortrait), 'base64');
  await host.locator('#photo').setInputFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: portrait });
  await host.locator('.frame canvas:not([hidden])').waitFor();
  await host.getByLabel('Zoom').fill('1.15');
  const frame = await host.locator('.frame canvas').boundingBox();
  await host.mouse.move(frame.x + 200, frame.y + 200);
  await host.mouse.down();
  await host.mouse.move(frame.x + 230, frame.y + 190, { steps: 4 });
  await host.mouse.up();
  await host.waitForTimeout(350);
  await shot(host, '03-host-photo-crop');
  await host.getByRole('button', { name: 'Create board' }).click();
  await host.locator('.wall .qr').waitFor();
  await host.waitForTimeout(500);
  await shot(host, '04-wall-empty');
  const code = (await host.locator('.code').innerText()).replace(/\s/g, '');

  // Phone 1 types the code. Phone 2 arrives by QR link.
  const ana = await open('phone 1', PHONE, { hasTouch: true, isMobile: true });
  await ana.goto(`${url}/board`);
  await ana.getByLabel('Board code').fill('111111');
  await ana.getByRole('button', { name: 'Open board' }).tap();
  await ana.getByText('No board has that code').waitFor();
  await shot(ana, '05-phone-code');
  await ana.getByLabel('Board code').fill(code);
  await ana.getByRole('button', { name: 'Open board' }).tap();
  await ana.getByLabel('Your words for Priya').waitFor();
  await ana.waitForTimeout(400);
  await shot(ana, '06-phone-write');
  await ana.getByLabel('Your words for Priya').fill('x'.repeat(65));
  await ana.getByText('5 too many').waitFor();
  await ana.getByLabel('Your words for Priya').fill('You made Mondays worth turning up fr.');
  await ana.reload(); // An unsent draft survives a refresh.
  assert.equal(await ana.getByLabel('Your words for Priya').inputValue(), 'You made Mondays worth turning up fr.');
  // No name given: the message must stay anonymous on the phone, the wall and the poster.
  await ana.getByRole('button', { name: 'Send to the board' }).tap();
  await ana.getByText('Your message is on the board.').waitFor();
  await host.locator('.note').waitFor();
  assert.equal(await host.locator('.note .author').isVisible(), false, 'no name on the wall');
  await ana.locator('.yours .author', { hasText: 'Anonymous' }).waitFor();
  await ana.getByRole('button', { name: 'Edit' }).tap();
  await ana.getByLabel('Edit your message').fill('You made Mondays worth turning up for.');
  await ana.getByRole('button', { name: 'Save changes' }).tap();
  await ana.getByText('Your message has been updated.').waitFor();
  await host.locator('.note', { hasText: 'turning up for.' }).waitFor();
  await ana.waitForTimeout(500);
  await shot(ana, '07-phone-sent');
  await ana.setViewportSize({ width: 320, height: 568 });
  await shot(ana, '08-phone-small');
  await ana.setViewportSize(PHONE);

  const ben = await open('phone 2', PHONE, { hasTouch: true, isMobile: true });
  await ben.goto(`${url}/board?code=${code}`);
  await ben.getByLabel('Your words for Priya').fill('Rude joke');
  await ben.getByLabel('Your name').fill('Ben');
  await ben.getByRole('button', { name: 'Send to the board' }).tap();
  const rude = host.locator('.note', { hasText: 'Rude joke' });
  await rude.waitFor();
  await host.waitForTimeout(600);
  await rude.hover();
  await rude.getByRole('button', { name: /Remove/ }).click();
  await host.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await rude.waitFor({ state: 'detached' });
  await ben.getByRole('heading', { name: 'Your messages' }).waitFor({ state: 'detached' });
  await ben.getByLabel('Your words for Priya').fill('Thank you for everything, always.');
  await ben.getByRole('button', { name: 'Send to the board' }).tap();
  await host.locator('.note').nth(1).waitFor();
  await host.mouse.move(960, 1070);
  await host.waitForTimeout(700);
  await shot(host, '09-wall-2');

  // Everyone else posts at the same moment.
  const crowd = await Promise.all(WORDS.map(async (_, i) => {
    const socket = connect(`${url}/board`, { forceNew: true, transports: ['websocket'] });
    await socket.emitWithAck('person:join', { code, secret: (i + 10).toString(16).padStart(32, '0') });
    return socket;
  }));
  const post = async (i, words) => {
    const reply = await crowd[i % crowd.length].emitWithAck('person:post', { author: i % 4 === 1 ? words[0] : '', text: words[1], requestId: `${i}` });
    assert.equal(reply.ok, true, reply.error);
  };
  await Promise.all(WORDS.slice(0, 10).map((words, i) => post(i, words)));
  await host.getByText('12 messages').waitFor();
  await host.waitForTimeout(800);
  await shot(host, '10-wall-12');
  await Promise.all(WORDS.slice(10).map((words, i) => post(i + 10, words)));
  await host.getByText('40 messages').waitFor();
  await host.waitForTimeout(1300);
  await shot(host, '11-wall-40');
  assert.equal(await host.locator('.note').count(), 40, 'all 40 fit on one screen');

  // Close to new messages, refresh the host, and make the poster.
  await host.getByRole('button', { name: 'Close to new messages' }).click();
  await ben.getByText('This board is closed to new messages.').waitFor();
  await shot(ben, '12-phone-closed');
  await host.reload();
  await host.getByText('40 messages').waitFor();
  await host.getByRole('button', { name: 'Reopen board' }).click();
  await host.getByRole('button', { name: 'Generate poster' }).click();
  const save = host.getByRole('button', { name: 'Download PDF' });
  await save.waitFor({ timeout: 60_000 });
  await host.waitForTimeout(1200);
  await shot(host, '13-host-poster', { hides: true });
  assert.equal(await host.evaluate(() => window.lastPoster.framed), false, 'the person was cut out');
  await host.getByText('Saved. Download it now').waitFor();
  await host.getByRole('radio', { name: 'Sky' }).check({ force: true });
  await host.locator('.sheet[aria-label^="Sky"]').waitFor();
  await save.waitFor({ timeout: 60_000 });
  await host.getByText('Saved. Download it now').waitFor();
  await shot(host, '13b-host-poster-sky', { hides: true });
  assert.equal(github.attachments.size, 2, 'the new colour replaced the first one');
  const [download] = await Promise.all([host.waitForEvent('download'), save.click()]);
  assert.match(download.suggestedFilename(), /^priya-raman-farewell-and-thank-you-poster-\d{4}-\d\d-\d\d\.pdf$/);
  const pdf = await readFile(await download.path());
  assert.equal(pdf.toString('latin1', 0, 5), '%PDF-');
  const report = await host.evaluate(async () => {
    const { polish, unwrap } = await import('/board/text.js');
    const { poster, messages } = window.lastPoster;
    const set = poster.items.filter((item) => item.role === 'message');
    const names = poster.items.filter((item) => item.role === 'author');
    return {
      sent: messages.length, placed: set.length, signed: messages.filter((m) => m.author).length, names: names.length,
      wrong: messages.filter((m) => set.filter((i) => i.id === m.id && unwrap(i.lines) === polish(m.text)).length !== 1
        || names.filter((i) => i.id === m.id).map((i) => unwrap(i.lines)).join() !== m.author).map((m) => m.text),
    };
  });
  assert.deepEqual([report.sent, report.placed, report.wrong], [40, 40, []], 'every message is on the poster exactly once');
  assert.equal(report.names, report.signed, 'only signed messages show a name');
  assert.ok(report.signed > 5 && report.signed < 15);
  const raw = pdf.toString('latin1');
  assert.equal((raw.match(/\/Type \/Page /g) ?? []).length, 1, 'one page');
  assert.match(raw, /\/MediaBox \[0 0 841\.89 1190\.551\]/, 'A3 portrait');
  // Nobody's skin is lightened or darkened on the way to the poster. Tried from very light to very dark.
  const skin = await host.evaluate(async () => {
    const { drawScene, PALETTES } = await import('/board/draw.js');
    const { poster } = window.lastPoster;
    return ['#f1d3bd', '#d9a27e', '#b07850', '#8a5738', '#5f3a25', '#432718'].map((tone) => {
      const person = Object.assign(document.createElement('canvas'), { width: 400, height: 500 });
      const pen = person.getContext('2d');
      pen.fillStyle = tone; pen.fillRect(0, 0, 400, 500);
      const scene = drawScene({ person, poster, palette: PALETTES[0], dotsPerMm: 1.5 }).getContext('2d');
      const { data } = scene.getImageData((poster.figure.x + poster.figure.width / 2) * 1.5 - 10, (poster.figure.y + poster.figure.height * 0.4) * 1.5 - 10, 20, 20);
      const after = [0, 1, 2].map((c) => data.filter((_, i) => i % 4 === c).reduce((s, v) => s + v, 0) / (data.length / 4));
      const before = [1, 3, 5].map((i) => parseInt(tone.slice(i, i + 2), 16));
      return { tone, change: Math.max(...after.map((v, c) => Math.abs(v - before[c]))) };
    });
  });
  for (const { tone, change } of skin) assert.ok(change < 6, `skin ${tone} changed by ${change.toFixed(1)}`);

  // A photo with nobody in it still makes a poster, as a print taped to the wall.
  const empty = await host.evaluate(async () => {
    const { cutOut } = await import('/board/cutout.js');
    const blank = Object.assign(document.createElement('canvas'), { width: 400, height: 500 });
    blank.getContext('2d').fillRect(0, 0, 400, 500);
    return cutOut(blank).then(() => 'found someone', (error) => error.message);
  });
  assert.match(empty, /No person/);

  // When saving fails, the page says so and one press tries again.
  github.fail({ status: 502 });
  await host.getByRole('radio', { name: 'Mint' }).check({ force: true });
  await host.getByText('Not saved. GitHub has a problem').waitFor({ timeout: 60_000 });
  await shot(host, '13c-host-poster-not-saved', { hides: true });
  github.fail(null);
  await host.getByRole('button', { name: 'Try again' }).click();
  await host.getByText('Saved. Download it now').waitFor();
  const [mint] = await Promise.all([host.waitForEvent('download'), save.click()]);
  const mintPdf = await readFile(await mint.path());
  await host.getByRole('button', { name: 'Back to the board' }).click();

  // 60 messages still fit on one screen. More than that turn over like pages.
  await Promise.all(Array.from({ length: 20 }, (_, i) => post(100 + i, WORDS[(i * 5 + 3) % WORDS.length])));
  await host.getByText('60 messages').waitFor();
  await host.waitForTimeout(1300);
  await shot(host, '14-wall-60');
  assert.equal(await host.locator('.note').count(), 60, 'all 60 fit on one screen');
  await host.setViewportSize({ width: 1366, height: 768 });
  await host.waitForTimeout(1300);
  await shot(host, '15-wall-60-small-laptop');
  await host.setViewportSize({ width: 1920, height: 1080 });

  await host.getByRole('button', { name: 'End board' }).click();
  await shot(host, '16-host-end');
  await host.getByRole('dialog').getByRole('button', { name: 'End board' }).click();
  await host.getByText('Who is it for?').waitFor();
  await ana.getByText('This board has ended').waitFor();
  await shot(ana, '17-phone-ended');

  // The board is gone, but its poster can still be downloaded, exactly as it was made.
  for (const [i, name] of ['Mohan Das', 'Alexandrina Montgomery-Featherstonehaugh', 'நந்தினி', 'Lakshmi', 'Deva'].entries()) {
    const [{ data: pdfFile }, { data: details }] = ['pdf', 'json'].map((kind) => [...github.attachments.values()].find((file) => file.name.endsWith(`.${kind}`)));
    const copy = { ...JSON.parse(details), name, headline: i % 2 ? 'Keep dreaming, keep winning! You are one of a kind, friend' : 'Farewell and thank you', messages: 9 + i, made: Date.now() - (i + 1) * 40 * 86_400_000 };
    for (const [kind, data] of [['pdf', pdfFile], ['json', Buffer.from(JSON.stringify(copy))]]) github.attachments.set(9000 + i * 2 + (kind === 'pdf'), { id: 9000 + i * 2 + (kind === 'pdf'), name: `${String(i).padStart(16, '0')}.abc.${kind}`, data });
  }
  await host.getByRole('button', { name: 'Saved posters' }).click();
  await host.getByText('6 posters').waitFor();
  await host.waitForTimeout(400);
  await shot(host, '18-host-saved-posters', { hides: true });
  const [again] = await Promise.all([host.waitForEvent('download'), host.getByRole('button', { name: 'poster for Priya Raman' }).first().click()]);
  assert.match(again.suggestedFilename(), /^priya-raman-farewell-and-thank-you-poster-\d{4}-\d\d-\d\d\.pdf$/);
  assert.ok(mintPdf.equals(await readFile(await again.path())), 'the saved poster is the one that was made');
  await host.setViewportSize(PHONE);
  await shot(host, '19-host-saved-posters-phone', { hides: true });
  await host.setViewportSize({ width: 1920, height: 1080 });
  await host.getByRole('button', { name: 'Delete the poster for Deva' }).click();
  await shot(host, '20-host-delete-poster', { hides: true });
  await host.getByRole('button', { name: 'Delete poster', exact: true }).click();
  await host.getByText('5 posters').waitFor();
  assert.equal(github.attachments.size, 10, 'its files are really gone');
  await host.keyboard.press('Escape');

  // Someone without the password gets nothing.
  assert.deepEqual(await ana.evaluate(async () => { const reply = await fetch('/board/posters'); return [reply.status, await reply.json()]; }), [401, { error: 'Sign in as host first.' }]);
  problems.splice(0, problems.length, ...problems.filter((problem) => !/Failed to load resource: the server responded with a status of (401|503)/.test(problem)));
  crowd.forEach((socket) => socket.disconnect());
} catch (error) {
  problems.push(error.stack);
  for (const [i, context] of browser.contexts().entries()) for (const page of context.pages()) await page.screenshot({ path: `${SHOTS}failed-${i}.png` }).catch(() => {});
}
await browser.close();
await server.close();
await github.stop();
if (problems.length) { console.error(`FAILED\n- ${[...new Set(problems)].slice(0, 40).join('\n- ')}`); process.exit(1); }
console.log('PASSED: full Photo Board, every screen checked and the poster verified. Screenshots are in e2e/screenshots-board.');
process.exit(0);
