import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickDoodles } from '../public/board/doodles.js';
import { composePoster, PAGE } from '../public/board/poster.js';
import { polish, unwrap, wrap } from '../public/board/text.js';
import { WORDS } from '../e2e/portrait.js';

// Close to the real typefaces, so the poster can be tested without a browser.
const WIDTHS = { title: 0.5, shout: 0.42, words: 0.42, name: 0.42, footer: 0.8 };
const measure = (text, style, points) => [...text].length * WIDTHS[style] * points * 0.352778;
const sample = (count, signed = false) => Array.from({ length: count }, (_, i) => ({ id: `m${i}`, author: signed ? WORDS[i % WORDS.length][0] : '', text: WORDS[i % WORDS.length][1] }));

// Three ways people stand in photos: head and shoulders, sitting with wide knees, and standing tall.
const shape = (edge, box) => ({ aspect: 0.8, box, outline: Array.from({ length: 100 }, (_, i) => (i / 100 < box.top ? null : edge(i / 100))) });
const PEOPLE = {
  portrait: shape((y) => (y < 0.6 ? [0.3, 0.7] : [0.1, 0.9]), { top: 0.12, bottom: 1, left: 0.1, right: 0.9 }),
  sitting: shape((y) => (y < 0.3 ? [0.36, 0.58] : y < 0.65 ? [0.24, 0.8] : [0.02, 0.84]), { top: 0.02, bottom: 1, left: 0.02, right: 0.84 }),
  standing: shape((y) => (y < 0.2 ? [0.42, 0.58] : [0.33, 0.67]), { top: 0.03, bottom: 0.99, left: 0.33, right: 0.67 }),
  none: null,
};
const make = (messages, person, extra = {}) => composePoster({ name: 'Priya Raman', headline: 'Farewell and thank you', date: '31 December 2026', messages, person, measure, ...extra });

function check(poster, messages, label) {
  const placed = poster.items.filter((item) => item.role === 'message');
  assert.equal(placed.length, messages.length, `${label}: every message once`);
  for (const message of messages) {
    const mine = placed.filter((item) => item.id === message.id);
    assert.equal(mine.length, 1);
    assert.equal(unwrap(mine[0].lines), polish(message.text), `${label}: nothing cut`);
    const names = poster.items.filter((item) => item.role === 'author' && item.id === message.id);
    assert.equal(names.length, message.author ? 1 : 0, `${label}: a name appears only if one was given`);
  }
  const boxes = placed.map((item) => item.box);
  boxes.forEach((a, i) => {
    assert.ok(a.x >= 9 && a.x + a.width <= PAGE.width - 9, `${label}: "${placed[i].lines[0].text}" stays on the page`);
    assert.ok(a.y + a.height <= 322, `${label}: "${placed[i].lines[0].text}" stays above the dark floor`);
    const body = poster.figure.edges(a.y + 2, a.y + a.height - 2);
    if (body && placed[i].style === 'words') assert.ok(a.x + a.width <= body[0] + 1 || a.x >= body[1] - 1, `${label}: "${placed[i].lines[0].text}" does not cover the person`);
    boxes.slice(i + 1).forEach((b) => {
      const wide = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const high = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      assert.ok(wide < 0.1 || high < 0.1, `${label}: messages overlap`);
    });
  });
  for (const [x1, y1, x2, y2] of poster.arrows.map((a) => [Math.min(a.from[0], a.to[0]), a.y - 8, Math.max(a.from[0], a.to[0]), a.y + 8])) {
    assert.ok(!boxes.some((b) => b.x < x2 && b.x + b.width > x1 && b.y < y2 && b.y + b.height > y1), `${label}: an arrow crosses a message`);
  }
}

for (const [who, person] of Object.entries(PEOPLE)) {
  test(`poster (${who}): holds every message, clear of the person and each other, from 1 to 150`, () => {
    for (const count of [0, 1, 2, 3, 4, 5, 7, 9, 14, 24, 40, 60, 100, 150]) check(make(sample(count, count % 2 === 0), person), sample(count, count % 2 === 0), `${who}, ${count} messages`);
  });
}

test('poster: copes when every message is as long, or as short, as possible', () => {
  for (const count of [1, 5, 40, 150]) for (const text of ['You taught me to ask better questions, and to laugh at work.', 'Yes', 'W'.repeat(60)]) {
    const messages = Array.from({ length: count }, (_, i) => ({ id: `m${i}`, author: '', text }));
    check(make(messages, PEOPLE.portrait), messages, `${count} x "${text.slice(0, 6)}"`);
  }
});

test('poster: writing stays large for normal boards, and so does the person', () => {
  for (const who of ['portrait', 'sitting', 'standing']) {
    assert.ok(make(sample(9), PEOPLE[who]).size >= 18, `${who}, 9 messages`);
    assert.ok(make(sample(40), PEOPLE[who]).size >= 11, `${who}, 40 messages`);
    assert.ok(make(sample(40), PEOPLE[who]).figure.height >= 150, `${who}, 40 messages`);
  }
});

test('poster: ordinary words are never split in two', () => {
  for (const who of ['portrait', 'sitting', 'standing']) for (const count of [5, 9, 16, 24, 40, 60]) {
    const messages = sample(count);
    for (const item of make(messages, PEOPLE[who]).items.filter((i) => i.role === 'message')) {
      const pieces = item.lines.flatMap((line) => line.text.split(' '));
      const words = polish(messages.find((m) => m.id === item.id).text).split(' ').filter((word) => word.length <= 16);
      for (const word of words) assert.ok(pieces.includes(word), `${who}, ${count} messages: "${word}" was split`);
    }
  }
});

test('poster: long names and headlines fit, and the same words always give the same poster', () => {
  for (const name of ['Li', 'Venkatanarasimharajuvaripeta', 'Maria Fernanda de la Cruz Santos Oliveira']) {
    const poster = make(sample(12), PEOPLE.portrait, { name, headline: 'Congratulations on twenty-five wonderful years with all of us' });
    check(poster, sample(12), name);
    assert.ok(poster.title.width <= 240 && poster.title.bottom < 145, name);
    assert.ok(poster.shout.width <= 225);
  }
  assert.deepEqual(make(sample(40), PEOPLE.sitting).items, make(sample(40), PEOPLE.sitting).items);
});

test('doodles: chosen by meaning, and not repeated while others are free', () => {
  assert.deepEqual(pickDoodles([{ text: 'Coffee soon' }, { text: 'Rider at heart' }, { text: 'Big dreams' }]), ['coffee', 'heart', 'rocket']);
  const picked = pickDoodles(Array.from({ length: 8 }, () => ({ text: 'Coffee' })));
  assert.equal(new Set(picked).size, 8);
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
