import assert from 'node:assert/strict';
import { test } from 'node:test';
import { composePoster, PAGE } from '../public/board/poster.js';
import { polish, unwrap, wrap } from '../public/board/text.js';
import { WORDS } from '../e2e/portrait.js';

// Close to the real typefaces, so the poster can be tested without a browser.
const WIDTHS = { title: 0.76, tagline: 0.9, lead: 0.45, words: 0.5, name: 0.56 };
const measure = (text, style, points) => [...text].length * WIDTHS[style] * points * 0.352778;
const sample = (count, signed = false) => Array.from({ length: count }, (_, i) => ({ id: `m${i}`, author: signed ? WORDS[i % WORDS.length][0] : '', text: WORDS[i % WORDS.length][1] }));
const make = (messages, extra = {}) => composePoster({ name: 'Priya Raman', headline: 'Farewell and thank you', date: '31 December 2026', messages, measure, ...extra });

function check(poster, messages, label) {
  const placed = poster.items.filter((item) => item.role === 'message');
  assert.equal(placed.length, messages.length, `${label}: every message once`);
  for (const message of messages) {
    const mine = placed.filter((item) => item.id === message.id);
    assert.equal(mine.length, 1);
    assert.equal(unwrap(mine[0].lines), polish(message.text), `${label}: nothing cut`);
    const names = poster.items.filter((item) => item.role === 'author' && item.id === message.id);
    assert.equal(names.length, message.author ? 1 : 0, `${label}: a name appears only if one was given`);
    if (message.author) assert.equal(unwrap(names[0].lines), message.author);
  }
  for (const item of poster.items.filter((i) => i.lines)) {
    const half = Math.max(...item.lines.map((l) => measure(l.text, item.style, item.size))) / 2;
    const [left, right] = item.align === 'left' ? [item.x, item.x + half * 2] : [item.x - half, item.x + half];
    assert.ok(left >= 14 && right <= PAGE.width - 14, `${label}: "${item.lines[0].text}" keeps its side margins`);
    assert.ok(item.y + (item.lines.length - 1) * (item.lead ?? 0) <= PAGE.height - 14, `${label}: "${item.lines[0].text}" stays on the page`);
    if (item.role !== 'date') assert.ok(item.y - item.size * 0.27 >= poster.photo.height * 0.66 - 0.5, `${label}: "${item.lines[0].text}" leaves the face clear`);
  }
  const boxes = placed.map((item) => item.box);
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
    const wide = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
    const high = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
    assert.ok(wide < 0.1 || high < 0.1, `${label}: messages overlap`);
  }));
  const title = poster.items.find((i) => i.role === 'title');
  assert.ok(Math.min(...boxes.map((b) => b.y)) >= title.y + (title.lines.length - 1) * title.lead, `${label}: words start below the title`);
}

test('poster: one page holds every message, clear of the face and each other, from 0 to 150', () => {
  for (const count of [1, 2, 3, 4, 5, 6, 7, 9, 12, 16, 20, 28, 33, 40, 55, 70, 100, 150]) {
    for (const signed of [false, true]) check(make(sample(count, signed)), sample(count, signed), `${count} messages, ${signed ? 'signed' : 'anonymous'}`);
  }
  assert.equal(make([]).items.filter((i) => i.role === 'message').length, 0);
});

test('poster: copes when every message is as long, or as short, as possible', () => {
  for (const count of [1, 4, 5, 23, 60, 150]) {
    for (const text of [WORDS[3][1], 'Yes!', 'W'.repeat(200)]) {
      const messages = Array.from({ length: count }, (_, i) => ({ id: `m${i}`, author: '', text }));
      check(make(messages), messages, `${count} x "${text.slice(0, 6)}"`);
    }
  }
});

test('poster: type stays readable for normal boards, and the portrait stays large', () => {
  assert.ok(make(sample(12)).size >= 12);
  assert.ok(make(sample(40)).size >= 8.5);
  assert.ok(make(sample(12)).photo.width >= 220);
  assert.ok(make(sample(40)).photo.width >= 170);
});

test('poster: long names and headlines fit, and the same words always give the same poster', () => {
  for (const name of ['Li', 'Venkatanarasimharajuvaripeta', 'Maria Fernanda de la Cruz Santos Oliveira']) {
    check(make(sample(12), { name, headline: 'Congratulations on twenty-five wonderful years with all of us' }), sample(12), name);
  }
  assert.deepEqual(make(sample(40)), make(sample(40)));
});

test('text: wrapping never loses a letter, and avoids a lone last word', () => {
  const width = (text) => [...text].length;
  for (const [, text] of WORDS) for (const size of [12, 20, 33]) {
    assert.equal(unwrap(wrap(text, size, width)), text);
    assert.equal(unwrap(wrap(text, size, width, { balance: true })), text);
  }
  assert.deepEqual(wrap('one two three four five', 18, width).map((l) => l.text), ['one two three', 'four five']);
  assert.equal(wrap('abcdefghijkl', 6, width)[0].hyphen, true);
  assert.equal(wrap('https://example.com/a/b', 9, width)[0].hyphen, false);
});

test('text: quotes become typographic, but code is left alone', () => {
  assert.equal(polish('You said "ship it", didn\'t you?'), 'You said \u201cship it\u201d, didn\u2019t you?');
  assert.equal(polish('<b class="x">'), '<b class="x">');
});
