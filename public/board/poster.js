// Composes the hand-painted poster: where the person stands, and where every word and doodle goes.
// It draws nothing. Measurements are in millimetres on A3 portrait. Type sizes are in points.
import { pickDoodles } from './doodles.js';
import { polish, wrap } from './text.js';

export const PAGE = { width: 297, height: 420 };
const PT = 0.352778;
const EDGE = 15;
const FLOOR = 309; // below this the painted floor gets too dark to write on
const AIR = 7; // space kept between the person and the writing

export const STYLES = {
  title: { face: 'brush', tracking: -0.005 },
  shout: { face: 'hand', tracking: 0 },
  words: { face: 'hand', tracking: 0.002 },
  name: { face: 'hand', tracking: 0.01 },
  footer: { face: 'sans', weight: 600, tracking: 0.22 },
};

/** When no person can be cut out, the whole photo is taped to the wall as a print. */
const PRINT = { aspect: 0.8, outline: Array.from({ length: 100 }, () => [0, 1]), box: { top: 0, bottom: 1, left: 0, right: 1 } };

/**
 * person: { aspect, outline, box } from cutOut(), where aspect is the photo's width / height.
 * messages: [{ id, author, text }]. measure(text, styleName, points) returns millimetres.
 */
export function composePoster({ name, headline, date, messages: raw, person, measure }) {
  if (!person) person = { ...PRINT, framed: true };
  const cache = new Map();
  const set = (text, style, size, width, balance = false) => {
    const key = `${style}|${size}|${width}|${balance}|${text}`;
    if (!cache.has(key)) cache.set(key, wrap(text, width, (part) => measure(part, style, size), { balance }));
    return cache.get(key);
  };
  const messages = raw.map((message) => ({ ...message, text: polish(message.text) }));
  const title = setTitle(polish(name), set, measure);
  const shout = setShout(polish(headline), set, measure);
  const lead = pickLead(messages);
  const rest = messages.filter((message) => message !== lead);

  let best = null;
  // The more there is to say, the narrower the person stands, so the writing never gets lost.
  const n = rest.length;
  for (const widest of [212, 198, 184, 170, 156, 142, 128, 114, 100, 86]) {
    const figure = stand(person, title.bottom, widest);
    const cry = lead ? setLead(lead, figure, title, set) : null;
    const fit = n ? place(rest, figure, title, cry, set) : { size: 30, blocks: [] };
    // Weigh the size of the writing against the size of the person: both should be as large as they can.
    const worth = fit ? Math.min(fit.size, 25) ** (fit.size < 13 ? 1.8 : 1.25) * figure.height * (fit.size < 13 ? 13 ** -0.55 : 1) : 0;
    if (fit && (!best || worth > best.worth)) best = { figure, cry, fit, worth };
  }
  if (!best) throw new Error('There are too many words for one poster.');
  return arrange({ ...best, title, shout, lead, name: polish(name), date });
}

/** The person stands on the floor, as tall as the space under the title allows. */
function stand({ aspect, outline, box, framed = false }, titleBottom, widest) {
  const base = framed ? 322 : 357;
  const over = framed ? -21 : 9; // a head may break into the name, a taped photo may not
  const height = Math.min((base - (titleBottom - over)) / (box.bottom - box.top), (framed ? widest * 0.78 : widest) / ((box.right - box.left) * aspect));
  const width = height * aspect;
  const x = PAGE.width / 2 - ((box.left + box.right) / 2) * width;
  const y = base - box.bottom * height;
  /** Left and right edge of the person between two heights on the poster, or null where there is nobody. */
  const edges = (from, to) => {
    let [left, right] = [Infinity, -Infinity];
    for (let row = Math.max(0, Math.floor(((from - y) / height) * outline.length)); row <= Math.min(outline.length - 1, Math.floor(((to - y) / height) * outline.length)); row++) {
      if (outline[row]) { left = Math.min(left, x + outline[row][0] * width); right = Math.max(right, x + outline[row][1] * width); }
    }
    return right < 0 ? null : [left, right];
  };
  // Looked up once for every 2 mm, because the layout asks for these edges many thousands of times.
  const table = Array.from({ length: Math.ceil(PAGE.height / 2) + 2 }, (_, i) => edges(i * 2 - 2, i * 2 + 4));
  return { x, y, width, height, framed, top: y + box.top * height, edges, near: (at) => table[Math.round(at / 2)] ?? null };
}

function setTitle(name, set, measure) {
  const text = name.toLocaleUpperCase();
  const words = text.split(' ');
  const widest = (lines, size) => Math.max(...lines.map((line) => measure(line, 'title', size)));
  const fit = (lines, most) => { let size = 400; while (size > 30 && (widest(lines, size) > 236 || lines.length * size * PT * 0.8 > most)) size -= 4; return { lines, size }; };
  // One line if it is big enough. Otherwise stack the words, choosing the split that sets largest.
  let best = fit([text], 74);
  for (let i = 1; i < words.length; i++) {
    const two = fit([words.slice(0, i).join(' '), words.slice(i).join(' ')], 98);
    if (two.size > best.size * 1.25) best = two;
  }
  const lead = best.size * PT * 0.8;
  const top = 31;
  return { ...best, lead, top, bottom: top + best.lines.length * lead, width: widest(best.lines, best.size), tilt: -6 };
}

/** The big line at the bottom: two rows, the second one larger and brighter. */
function setShout(headline, set, measure) {
  const words = headline.split(' ');
  let rows = [headline];
  if (words.length > 1) {
    const splits = words.slice(1).map((_, i) => [words.slice(0, i + 1).join(' '), words.slice(i + 1).join(' ')]);
    rows = splits.sort((a, b) => Math.abs(a[0].length - a[1].length * 1.0) - Math.abs(b[0].length - b[1].length * 1.0))[0];
  }
  const sizes = rows.map((row, i) => { let size = rows.length > 1 && i === 0 ? 84 : 104; while (size > 16 && measure(row, 'shout', size) > (i ? 206 : 178)) size -= 1; return size; });
  return { rows, sizes, widths: rows.map((row, i) => measure(row, 'shout', sizes[i])) };
}

/** One short line is called out big beside the title. */
function pickLead(messages) {
  if (messages.length < 4) return null;
  return messages.filter(({ text }) => text.length >= 6 && text.length <= 26 && !/[<>{}\\/|_=#@*~^]|https?:/.test(text))
    .sort((a, b) => Math.abs(a.text.length - 14) - Math.abs(b.text.length - 14) || (a.id < b.id ? -1 : 1))[0] ?? null;
}

function setLead(message, figure, title, set) {
  const width = 96;
  let size = 48;
  while (size > 18 && (set(message.text, 'shout', size, width).length > 2 || set(message.text, 'shout', size, width).some((l) => l.glued))) size -= 1;
  const lines = set(message.text, 'shout', size, width, true);
  const step = size * PT * 0.98;
  const top = title.bottom + 3;
  return { lines, size, lead: step, top, height: lines.length * step + (message.author ? 6 : 0) + 6, width };
}

/** Free columns beside the person. Each runs from under the title down to where the person gets in the way. */
function openColumns(figure, title, cry, width, gutter) {
  const columns = [];
  for (const side of ['left', 'right']) {
    for (let i = 0; ; i++) {
      const offset = EDGE + i * (width + gutter);
      const x = side === 'left' ? offset : PAGE.width - offset - width;
      if (side === 'left' ? x + width > PAGE.width / 2 - 8 : x < PAGE.width / 2 + 8) break;
      // The title climbs to the right, so there is more room under it on that side.
      const slope = (x + width / 2 - PAGE.width / 2) * Math.tan(6 * Math.PI / 180);
      let start = title.bottom + 15 - slope;
      if (cry && side === 'right') start = Math.max(start, cry.top + cry.height + 5);
      const free = (y) => { const e = figure.near(y); return !e || (side === 'left' ? e[0] - AIR >= x + width : e[1] + AIR <= x); };
      let run = null;
      for (let y = start; y <= FLOOR - 4; y += 2) {
        if (free(y)) { run ??= { side, index: i, x, width, top: y, bottom: y }; run.bottom = y; } else if (run) { columns.push(run); run = null; }
      }
      if (run) columns.push(run);
    }
  }
  return columns.filter((c) => c.bottom - c.top >= 14);
}

function place(messages, figure, title, cry, set) {
  const doodles = pickDoodles(messages);
  for (let size = 38; size >= 3.5; size -= size > 16 ? 1 : 0.5) {
    const lead = size * PT * 1.02;
    const small = Math.max(Math.min(6.5, size), size * 0.68);
    const icon = size >= 9.5 ? size * PT * 1.9 : 0;
    const gap = lead * (size > 18 ? 0.95 : 0.72);
    for (const width of [100, 88, 78, 70, 63, 57, 51, 45, 40, 35, 31, 27, 23]) {
      const room = width - (icon ? icon + size * PT * 0.45 : 0);
      const letters = room / (size * PT * 0.4);
      if (letters < 8.5 || letters > (size < 6 ? 80 : size < 9 ? 36 : 27)) continue;
      const blocks = messages.map((message, i) => {
        const lines = set(message.text, 'words', size, room);
        const names = message.author ? set(message.author, 'name', small, room) : [];
        const text = lines.length * lead + names.length * small * PT * 1.15;
        return { message, doodle: doodles[i], lines, names, height: Math.max(text, icon), split: lines.some((l) => l.glued) && message.text.split(' ').some((word) => word.length <= 16 && set(word, 'words', size, room).length > 1) };
      });
      if (size > 6 && blocks.some((b) => b.split)) continue; // Only a giant word may be broken in two.
      const columns = openColumns(figure, title, cry, width, Math.max(5, size * PT * 0.8)).map((c) => ({ ...c, blocks: [], used: 0 }));
      const space = columns.reduce((sum, c) => sum + c.bottom - c.top + gap, 0);
      if (blocks.reduce((sum, b) => sum + b.height + gap, 0) > space) continue;
      let fits = true;
      for (const block of [...blocks].sort((a, b) => b.height - a.height)) {
        // Fill evenly: the column with the most room left takes the next one, outer columns first.
        const column = columns.filter((c) => c.used + block.height <= c.bottom - c.top)
          .sort((a, b) => (b.bottom - b.top - b.used) * (b.index ? 0.8 : 1) - (a.bottom - a.top - a.used) * (a.index ? 0.8 : 1))[0];
        if (!column) { fits = false; break; }
        column.blocks.push(block);
        column.used += block.height + gap;
      }
      if (!fits) continue;
      for (const block of blocks) { const even = set(block.message.text, 'words', size, room, true); if (even.length === block.lines.length) block.lines = even; }
      return { size, small, lead, icon, gap, room, width, columns };
    }
  }
  return null;
}

function arrange({ figure, cry, fit, title, shout, lead, name, date }) {
  const items = [];
  const doodles = [];
  let turn = 0;
  for (const column of fit.columns ?? []) {
    const height = column.bottom - column.top;
    const used = column.blocks.reduce((sum, b) => sum + b.height, 0);
    const count = column.blocks.length;
    const between = count > 1 ? Math.min((height - used) / (count - 1), fit.gap * 2.6) : 0;
    let y = column.top + Math.max(0, height - used - between * (count - 1)) * (column.index ? 0.1 : 0.3);
    // Long and short take turns down the column.
    const order = column.blocks.map((block, i) => ({ block, key: (i * 37 + block.message.text.length * 13) % 23 })).sort((a, b) => a.key - b.key).map((o) => o.block);
    for (const block of order) {
      const tilt = -6.5 + [0.8, -0.9, 0.2, -0.4, 1.1][turn++ % 5];
      const text = block.lines.length * fit.lead + block.names.length * fit.small * PT * 1.15;
      const x = column.x + (fit.icon ? fit.icon + fit.size * PT * 0.45 : 0);
      const pivot = { x: column.x + column.width / 2, y: y + block.height / 2, tilt };
      const start = y + (block.height - text) / 2;
      if (fit.icon) doodles.push({ kind: block.doodle, x: column.x, y: y + (block.height - fit.icon) / 2, size: fit.icon, pivot });
      items.push({ role: 'message', id: block.message.id, style: 'words', size: fit.size, tone: 'ink', align: 'left', x, y: start + fit.lead * 0.76, lead: fit.lead, lines: block.lines, pivot, box: { x: column.x, y, width: column.width, height: block.height } });
      if (block.names.length) items.push({ role: 'author', id: block.message.id, style: 'name', size: fit.small, tone: 'paint', align: 'left', x, y: start + block.lines.length * fit.lead + fit.small * PT * 0.75, lead: fit.small * PT * 1.15, lines: block.names, pivot });
      y += block.height + between;
    }
  }

  if (cry) {
    const x = PAGE.width - EDGE - cry.width / 2 + 2;
    const pivot = { x, y: cry.top + cry.height / 2, tilt: -10 };
    items.push({ role: 'message', id: lead.id, style: 'shout', size: cry.size, tone: 'ink', x, y: cry.top + cry.lead * 0.78, lead: cry.lead, lines: cry.lines, pivot, box: { x: x - cry.width / 2, y: cry.top, width: cry.width, height: cry.height } });
    if (lead.author) items.push({ role: 'author', id: lead.id, style: 'name', size: 12, tone: 'paint', x, y: cry.top + cry.lines.length * cry.lead + 6.5, lead: 0, lines: [{ text: lead.author }], pivot });
  }

  let total = shout.sizes.reduce((sum, size) => sum + size * PT * 0.9, 0);
  if (total > 46) { shout = { ...shout, sizes: shout.sizes.map((s) => s * 46 / total), widths: shout.widths.map((w) => w * 46 / total) }; total = 46; }
  let y = 367 - total / 2;
  shout.rows.forEach((row, i) => {
    y += shout.sizes[i] * PT * 0.9;
    const last = i === shout.rows.length - 1;
    items.push({ role: 'headline', style: 'shout', size: shout.sizes[i], tone: last ? 'pop' : 'chalk', x: PAGE.width / 2 + (shout.rows.length > 1 ? (i ? 5 : -8) : 0), y: y - shout.sizes[i] * PT * 0.12, lead: 0, lines: [{ text: row }], pivot: { x: PAGE.width / 2, y: 366, tilt: -5 } });
  });
  items.push({ role: 'footer', style: 'footer', size: 9.5, tone: 'chalk', align: 'left', x: 29, y: PAGE.height - 14.5, lines: [{ text: `${name.toLocaleUpperCase()}  |  ${date.toLocaleUpperCase()}` }] });
  // Three strokes beside the head, and arrows from the writing towards the person where there is room.
  const head = figure.edges(figure.top + 8, figure.top + 30) ?? [130, 167];
  const burst = [[[head[1] + 7, figure.top + 9], [head[1] + 13, figure.top - 2]], [[head[1] + 10, figure.top + 15], [head[1] + 21, figure.top + 8]], [[head[1] + 11, figure.top + 22], [head[1] + 23, figure.top + 21]]];
  const taken = items.filter((i) => i.box).map((i) => i.box);
  const clear = (x1, y1, x2, y2) => !taken.some((b) => b.x < x2 && b.x + b.width > x1 && b.y - 3 < y2 && b.y + b.height + 3 > y1);
  const arrows = [];
  const burstBox = [head[1] + 4, figure.top - 6, head[1] + 26, figure.top + 26];
  // The burst needs open wall: not over the name, and not over anyone's words.
  const showBurst = !figure.framed && figure.top > title.bottom + 6 && burstBox[2] < PAGE.width - 12 && clear(...burstBox);
  for (let y = Math.max(figure.top + 12, title.bottom + 27); y < 288 && arrows.length < 5; y += 7) {
    const e = figure.edges(y - 9, y + 9);
    if (!e) continue;
    for (const side of [-1, 1]) {
      if (arrows.some((a) => a.side === side && Math.abs(a.y - y) < 46)) continue;
      const near = side < 0 ? e[0] - 5 : e[1] + 5;
      const far = near + side * 21;
      const [x1, x2] = [Math.min(near, far), Math.max(near, far)];
      if (x1 < 12 || x2 > PAGE.width - 12 || !clear(x1, y - 10, x2, y + 10)) continue;
      if (showBurst && side > 0 && x1 < burstBox[2] && x2 > burstBox[0] && y - 10 < burstBox[3] && y + 10 > burstBox[1]) continue;
      arrows.push({ side, y, from: [far, y + 7], bend: [far - side * 5, y - 8], to: [near, y - 4] });
    }
  }
  return { figure, title, items, doodles, arrows, burst: showBurst ? burst : [], shout: { width: Math.max(...shout.widths), last: shout.widths.at(-1), y }, size: fit.size, columns: fit.columns ?? [], lead: cry && { x: PAGE.width - EDGE - cry.width / 2 + 2, y: cry.top + cry.lines.length * cry.lead + 2.5, tilt: -10, pivotY: cry.top + cry.height / 2, width: Math.min(cry.width, 74) } };
}
