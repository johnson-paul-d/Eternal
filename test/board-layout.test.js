import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compose, PAGE } from '../public/board/layout.js';
import { polish, unwrap, wrap } from '../public/board/text.js';
import { WORDS } from '../e2e/portrait.js';

// Close to the real typefaces, so the layout can be tested without a browser.
const WIDTHS = { name: 0.47, statement: 0.47, feature: 0.47, body: 0.5, caption: 0.52 };
const measure = (text, style, points) => [...text].length * WIDTHS[style] * points * 0.352778;
const sample = (count) => Array.from({ length: count }, (_, i) => ({ id: `m${i}`, author: WORDS[i % WORDS.length][0], text: WORDS[i % WORDS.length][1] }));
const make = (messages, extra = {}) => compose({ name: 'Priya Raman', headline: 'Farewell and thank you', date: '31 December 2026', messages, measure, ...extra }).pages;

function check(pages, messages, label) {
  const placed = pages.flatMap((page) => page.items.filter((item) => item.role === 'message'));
  assert.equal(placed.length, messages.length, `${label}: every message once`);
  for (const message of messages) {
    const [item, ...more] = placed.filter((p) => p.id === message.id);
    assert.equal(more.length, 0);
    assert.equal(unwrap(item.lines), polish(message.text), `${label}: nothing cut from "${message.text.slice(0, 30)}"`);
    const author = pages.flatMap((page) => page.items).filter((i) => i.role === 'author' && i.id === message.id);
    assert.equal(unwrap(author[0].lines), message.author);
  }
  pages.forEach((page, number) => {
    for (const item of page.items.filter((i) => i.kind === 'text')) {
      const last = item.y + (item.lines.length - 1) * (item.lead ?? 0);
      const right = item.align === 'right' ? item.x : item.x + Math.max(...item.lines.map((l) => measure(l.text, item.style, item.size)));
      assert.ok(item.x >= 13 && right <= PAGE.width - 12, `${label}, page ${number + 1}: "${item.lines[0].text}" keeps its side margins`);
      assert.ok(item.y - item.size * 0.25 >= 13 && last <= PAGE.height - 9, `${label}, page ${number + 1}: "${item.lines[0].text}" keeps its top and bottom margins`);
      if (item.role === 'message') assert.ok(item.size >= 10, `${label}: message text is at least 10 pt`);
    }
    const boxes = page.items.filter((i) => i.box).map((i) => i.box);
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
      const wide = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const high = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      assert.ok(wide < 0.1 || high < 0.1, `${label}, page ${number + 1}: messages overlap`);
    }));
  });
}

test('keepsake: nothing is lost, cut, overlapping or outside the margins, from 0 to 150 messages', () => {
  for (const count of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 18, 19, 25, 33, 40, 50, 64, 80, 100, 125, 150]) {
    const messages = sample(count);
    check(make(messages), messages, `${count} messages`);
  }
});

test('keepsake: copes when every message is as long, or as short, as possible', () => {
  const long = WORDS[3][1];
  for (const count of [1, 2, 3, 4, 5, 9, 23, 60, 150]) {
    for (const text of [long, 'Yes!', 'W'.repeat(200), '🎉'.repeat(200)]) {
      const messages = Array.from({ length: count }, (_, i) => ({ id: `m${i}`, author: 'A very long name that is forty letters ok', text }));
      check(make(messages), messages, `${count} x "${text.slice(0, 6)}"`);
    }
  }
});

test('keepsake: at most five type sizes, and never two dark pages side by side', () => {
  for (const count of [1, 5, 12, 20, 40, 100, 150]) {
    const pages = make(sample(count));
    const sizes = new Set(pages.flatMap((page) => page.items.filter((i) => i.kind === 'text').map((i) => i.size)));
    assert.ok(sizes.size <= 5, `${count} messages use ${[...sizes].join(', ')}`);
    pages.forEach((page, i) => assert.ok(!(page.kind === 'statement' && pages[i + 1]?.kind === 'statement'), `${count} messages, page ${i + 1}`));
  }
});

test('keepsake: the same messages always give the same pages', () => {
  assert.deepEqual(make(sample(40)), make(sample(40)));
});

test('keepsake: long names and headlines stay on the cover, with the name larger', () => {
  for (const name of ['Li', 'Venkatanarasimharajuvaripeta', 'Maria Fernanda de la Cruz Santos Oliveira']) {
    const [cover] = make(sample(12), { name, headline: 'Congratulations on twenty-five wonderful years with all of us' });
    const find = (role) => cover.items.find((i) => i.role === role);
    assert.ok(find('name').size > find('headline').size);
    const nameEnds = find('name').y + (find('name').lines.length - 1) * find('name').lead;
    assert.ok(nameEnds < cover.items.find((i) => i.kind === 'rule').y - 4, name);
  }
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
