// Composes the one-page poster: how large the portrait is, and where every word goes. It draws nothing.
// Measurements are in millimetres on A3 portrait. Type sizes are in points.
import { polish, wrap } from './text.js';

export const PAGE = { width: 297, height: 420 };
const PT = 0.352778;
const EDGE = 20;
const WORDS_END = 385; // the footer sits below this
const MIDDLE = PAGE.width / 2;
const CHIN = 0.66; // a face normally ends above this share of the photo's height

export const STYLES = {
  title: { face: 'title', weight: 300, tracking: 0.07 },
  tagline: { face: 'sans', weight: 600, tracking: 0.3 },
  lead: { face: 'display', weight: 400, tracking: -0.004, italic: true },
  words: { face: 'text', weight: 400, tracking: 0.004 },
  name: { face: 'sans', weight: 600, tracking: 0.04 },
};

/**
 * messages: [{ id, author, text }]. measure(text, styleName, points) returns millimetres.
 * Returns { photo: { x, y, width, height }, items, wordsTop, titleY }.
 */
export function composePoster({ name, headline, date, messages: raw, measure }) {
  const cache = new Map();
  const set = (text, style, size, width, balance = false) => {
    const key = `${style}|${size}|${width}|${balance}|${text}`;
    if (!cache.has(key)) cache.set(key, wrap(text, width, (part) => measure(part, style, size), { balance }));
    return cache.get(key);
  };
  const messages = raw.map((message) => ({ ...message, text: polish(message.text) }));
  const lead = pickLead(messages);
  const rest = messages.filter((message) => message !== lead);
  const title = setTitle(polish(name), set);
  const tagline = setTagline(polish(headline), set);

  // Film posters give the portrait the room. The more there is to say, the further it steps back.
  const n = rest.length;
  const ideal = n <= 1 ? 27 : n <= 3 ? 23 : n <= 6 ? 19 : n <= 10 ? 16.5 : n <= 16 ? 13.5 : n <= 28 ? 11.5 : n <= 45 ? 9.5 : n <= 70 ? 8.5 : 7.5;
  let best = null;
  for (const scale of [1.132, 1.06, 1, 0.94, 0.88, 0.82, 0.76, 0.7, 0.64, 0.58, 0.5, 0.42]) {
    const photo = { width: PAGE.width * scale, height: PAGE.width * scale / 0.8, y: 0 };
    photo.x = (PAGE.width - photo.width) / 2;
    const open = photo.height * CHIN; // nothing is written above this line
    for (const [style, size] of lead ? [['lead', 30], ['lead', 26], ['lead', 22], ['lead', 18]] : [[null, 0]]) {
      const leadLines = lead ? set(lead.text, style, size, 215, true) : [];
      const leadHeight = lead ? leadLines.length * size * PT * 1.22 + (lead.author ? 6 : 0) : 0;
      const above = tagline.height + 7 + title.height + (lead ? 9 + leadHeight : 0) + (n ? 13 : 0);
      const room = WORDS_END - open - above;
      const words = n ? fitWords(rest, room, ideal, set) : { size: ideal, height: 0, blocks: [] };
      if (!words) continue;
      const option = { photo, words, leadLines, leadSize: size, leadHeight, above };
      if (!best || words.size > best.words.size * 1.04) best = option;
      break;
    }
    if (best && best.words.size >= ideal * 0.96) break;
  }
  if (!best) throw new Error('There are too many words for one poster.');
  return arrange({ ...best, title, tagline, lead, date, set });
}

/** One short, plain line is set large under the title, the way a film poster quotes a review. */
function pickLead(messages) {
  if (messages.length < 5) return null;
  const plain = messages.filter(({ text }) => text.length >= 14 && text.length <= 72
    && !/[<>{}[\]\\/|_=#@*~^]|https?:|\d{4,}|\p{Extended_Pictographic}/u.test(text) && !text.split(' ').some((word) => word.length > 16));
  return plain.sort((a, b) => Math.abs(a.text.length - 42) - Math.abs(b.text.length - 42) || (a.id < b.id ? -1 : 1))[0] ?? null;
}

function setTitle(name, set) {
  const text = name.toLocaleUpperCase();
  const width = PAGE.width - EDGE * 2 + 6;
  const fits = (size, lines) => { const set_ = set(text, 'title', size, width, true); return set_.length <= lines && !set_.some((line) => line.glued) ? set_ : null; };
  let size = 92;
  while (size > 50 && !fits(size, 1)) size -= 1;
  if (!fits(size, 1)) { size = 74; while (size > 24 && !fits(size, 2)) size -= 1; }
  const lines = fits(size, 2) ?? set(text, 'title', size, width, true);
  return { lines, size, lead: size * PT * 1.04, height: size * PT * 0.72 + (lines.length - 1) * size * PT * 1.04 };
}

function setTagline(headline, set) {
  const text = headline.toLocaleUpperCase();
  let size = 14;
  while (size > 8 && set(text, 'tagline', size, PAGE.width - EDGE * 2).length > 1) size -= 0.5;
  const lines = set(text, 'tagline', size, PAGE.width - EDGE * 2, true);
  return { lines, size, height: size * PT * 0.72 + (lines.length - 1) * size * PT * 1.6 };
}

/** The largest type at which every message fits in evenly filled columns. */
function fitWords(messages, room, ideal, set) {
  if (room < 12) return null;
  const n = messages.length;
  for (let size = ideal; size >= 3.5; size -= size > 12 ? 0.5 : 0.25) {
    const lead = size * PT * 1.42;
    const small = Math.max(Math.min(5.5, size), size * 0.7);
    const gap = lead * (n > 60 ? 0.62 : 0.82);
    for (const columns of n <= 3 ? [1] : n <= 5 ? [1, 2] : [2, 3, 4, 5, 6, 7]) {
      if (columns > n) continue;
      const gutter = columns > 1 ? Math.max(7, size * PT * 2) : 0;
      const width = columns === 1 ? 176 : (PAGE.width - EDGE * 2 - gutter * (columns - 1)) / columns;
      const letters = width / (size * PT * 0.48);
      if (letters < 25 || (letters > 48 && columns > 1 && columns < 7)) continue;
      const blocks = messages.map((message) => {
        const lines = set(message.text, 'words', size, width); // Evened out later: that never changes the number of lines.
        const names = message.author ? set(message.author, 'name', small, width) : [];
        return { message, lines, names, height: lines.length * lead + names.length * small * PT * 1.5 };
      });
      const share = blocks.reduce((sum, b) => sum + b.height + gap, 0) / columns - gap;
      if (share > room || Math.max(...blocks.map((b) => b.height)) > room) continue;
      const stacks = share_out(blocks, columns, gap);
      const height = Math.max(...stacks.map((stack) => stack.reduce((sum, b) => sum + b.height + gap, -gap)));
      if (height > room) continue;
      for (const block of blocks) {
        const even = set(block.message.text, 'words', size, width, true);
        if (even.length === block.lines.length) block.lines = even;
      }
      return { size, small, lead, gap, width, gutter, stacks, height, columns };
    }
  }
  return null;
}

/** Puts blocks into columns of nearly equal height. The same words always give the same poster. */
function share_out(blocks, columns, gap) {
  const stacks = Array.from({ length: columns }, () => []);
  const tall = (stack) => stack.reduce((sum, b) => sum + b.height + gap, 0);
  for (const block of [...blocks].sort((a, b) => b.height - a.height)) stacks.reduce((a, b) => (tall(b) < tall(a) ? b : a)).push(block);
  let seed = 11;
  const pick = (limit) => { seed = (seed * 48271) % 2147483647; return seed % limit; };
  const spread = (a, b) => (tall(a) - tall(b)) ** 2;
  for (let i = 0; i < 4000 && columns > 1; i++) {
    const [a, b] = [stacks[pick(columns)], stacks[pick(columns)]];
    if (a === b || !a.length || !b.length) continue;
    const before = spread(a, b);
    const [x, y] = [pick(a.length), pick(b.length)];
    [a[x], b[y]] = [b[y], a[x]];
    if (spread(a, b) >= before) [a[x], b[y]] = [b[y], a[x]];
  }
  // Mix long and short down each column, so the block has an even grain.
  return stacks.map((stack) => stack.map((block, i) => ({ block, key: (i * 7919 + block.message.text.length * 31) % 101 })).sort((a, b) => a.key - b.key).map(({ block }) => block));
}

function arrange({ photo, words, leadLines, leadSize, leadHeight, title, tagline, lead, date }) {
  const items = [];
  const top = WORDS_END - words.height;
  words.stacks?.forEach((stack, i) => {
    const x = MIDDLE + (i - (words.columns - 1) / 2) * (words.width + words.gutter);
    const used = stack.reduce((sum, b) => sum + b.height, 0);
    const between = stack.length > 1 ? (words.height - used) / (stack.length - 1) : 0;
    let y = stack.length > 1 ? top : top + (words.height - used) / 2;
    for (const block of stack) {
      const box = { x: x - words.width / 2, y, width: words.width, height: block.height };
      // Neighbours differ slightly in tone, so it is clear where one voice ends and the next begins.
      const tone = (stack.indexOf(block) + i) % 2 ? 'soft' : 'light';
      items.push({ role: 'message', id: block.message.id, style: 'words', size: words.size, tone, x, y: y + words.lead * 0.74, lead: words.lead, lines: block.lines, box });
      if (block.names.length) items.push({ role: 'author', id: block.message.id, style: 'name', size: words.small, tone: 'pale', x, y: y + block.lines.length * words.lead + words.small * PT * 0.95, lead: words.small * PT * 1.5, lines: block.names });
      y += block.height + between;
    }
  });

  let y = top - (words.height ? 13 : 0);
  if (lead) {
    const step = leadSize * PT * 1.22;
    const first = y - leadHeight;
    items.push({ role: 'message', id: lead.id, style: 'lead', size: leadSize, tone: 'light', x: MIDDLE, y: first + step * 0.76, lead: step, lines: leadLines, box: { x: MIDDLE - 107, y: first, width: 214, height: leadHeight } });
    if (lead.author) items.push({ role: 'author', id: lead.id, style: 'name', size: 9, tone: 'pale', x: MIDDLE, y: y - 0.6, lead: 0, lines: [{ text: lead.author }] });
    y = first - 9;
  }
  const titleTop = y - title.height;
  items.push({ role: 'title', style: 'title', size: title.size, tone: 'title', x: MIDDLE, y: titleTop + title.size * PT * 0.72, lead: title.lead, lines: title.lines });
  const taglineTop = titleTop - 7 - tagline.height;
  items.push({ role: 'tagline', style: 'tagline', size: tagline.size, tone: 'pale', x: MIDDLE, y: taglineTop + tagline.size * PT * 0.72, lead: tagline.size * PT * 1.6, lines: tagline.lines });
  items.push({ role: 'date', style: 'name', size: 8.5, tone: 'pale', x: EDGE, y: PAGE.height - 17, align: 'left', lines: [{ text: date }] });
  items.push({ role: 'logo', x: PAGE.width - EDGE - 31, y: PAGE.height - 17 - 5.4, width: 31 });
  return { photo, items, titleTop: taglineTop, wordsTop: top, columns: words.columns ?? 0, size: words.size };
}
