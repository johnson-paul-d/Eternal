// Composes the keepsake: decides what goes on which page, and where. It draws nothing.
// All measurements are in millimetres on A4 landscape. Type sizes are in points.
import { polish, wrap } from './text.js';

export const PAGE = { width: 297, height: 210 };
const PT = 0.352778;
const EDGE = 17; // left and right margin
const TOP = 18;
const BOTTOM = 183; // the running line sits below this
const GUTTER = 6;
const CAPTION = 8.8;
const LARGEST_FEATURE = 40;
const COLUMN = (PAGE.width - EDGE * 2 - GUTTER * 11) / 12;
const across = (columns) => columns * COLUMN + (columns - 1) * GUTTER;
const columnLeft = (index) => EDGE + index * (COLUMN + GUTTER);

export const STYLES = {
  name: { face: 'display', weight: 400, tracking: -0.022 },
  statement: { face: 'display', weight: 400, tracking: -0.014 },
  feature: { face: 'display', weight: 400, tracking: -0.008 },
  body: { face: 'text', weight: 400, tracking: 0 },
  caption: { face: 'sans', weight: 600, tracking: 0.012 },
};

/**
 * messages: [{ id, author, text }]. measure(text, styleName, points) returns millimetres.
 * Returns { pages } where each page is { kind, items: [...] }.
 */
export function compose({ name, headline, date, messages: raw, measure }) {
  const set = typesetter(measure);
  const messages = raw.map((message) => ({ ...message, text: polish(message.text) }));
  let inside = { pages: [], large: 34 }; // `large` is the size of big messages. The cover headline shares it.
  if (messages.length === 1) inside.pages = [statementPage(messages[0], set, statementSize(messages, set))];
  else if (messages.length > 1 && messages.length <= 4) inside = sparsePage(messages, set);
  else if (messages.length > 4) inside = fullPages(messages, set);
  const pages = [coverPage({ name: polish(name), headline: polish(headline), date, large: inside.large }, set), ...inside.pages];
  pages.forEach((page, index) => {
    if (index === 0) return;
    const y = PAGE.height - 9.5;
    page.items.push({ kind: 'text', role: 'running', style: 'caption', size: CAPTION, tone: 'quiet', x: EDGE, y, lines: [{ text: polish(name) }], width: across(8) });
    if (page.items.some((item) => item.kind === 'photo')) return; // The picture runs to the edge here.
    page.items.push({ kind: 'text', role: 'running', style: 'caption', size: CAPTION, tone: 'quiet', x: PAGE.width - EDGE, y, align: 'right', lines: [{ text: String(index + 1) }], width: across(1) });
  });
  return { pages };
}

function typesetter(measure) {
  const cache = new Map();
  return (text, style, size, width, options) => {
    const key = `${style}|${size}|${width}|${options?.balance ? 1 : 0}|${text}`;
    if (!cache.has(key)) cache.set(key, wrap(text, width, (part) => measure(part, style, size), options));
    return cache.get(key);
  };
}

// ---- Cover ------------------------------------------------------------------------------------------

function coverPage({ name, headline, date, large }, set) {
  const photo = { kind: 'photo', x: 0, y: 0, width: 168, height: 210 };
  const left = photo.width + 15;
  const width = PAGE.width - left - 14;
  // A name that is one very long word has to be set small. The headline must stay smaller still.
  let unbroken = 122;
  while (unbroken > 22 && set(name, 'name', unbroken, width).some((l) => l.glued)) unbroken -= 1;
  let line = Math.min(large, Math.max(15, Math.floor(unbroken * 0.62)));
  let headlineLines = set(headline, 'feature', line, width, { balance: true });
  while (headlineLines.length > 4 && line > 15) headlineLines = set(headline, 'feature', line -= 1, width, { balance: true });
  const headlineLead = line * PT * 1.16;
  const headlineTop = PAGE.height - 36 - (headlineLines.length - 1) * headlineLead;
  const ruleTop = headlineTop - line * PT * 0.8 - 7;

  // The largest size at which no word breaks and the name still leaves room to breathe.
  let size = 122;
  let lines;
  for (; size > 22; size -= 1) {
    lines = set(name, 'name', size, width);
    if (!lines.some((line) => line.glued) && lines.length * size * PT * 0.94 <= ruleTop - 19 - 12) break;
  }
  const lead = size * PT * 0.94;
  const top = 19 + size * PT * 0.7;
  return {
    kind: 'cover',
    items: [
      photo,
      { kind: 'text', role: 'name', style: 'name', size, tone: 'ink', x: left - size * PT * 0.03, y: top, lead, lines, width },
      { kind: 'rule', x: left, y: ruleTop, width: 14, weight: 0.9, tone: 'accent' },
      { kind: 'text', role: 'headline', style: 'feature', size: line, tone: 'accent', x: left, y: headlineTop, lead: headlineLead, lines: headlineLines, width },
      { kind: 'text', role: 'date', style: 'caption', size: CAPTION, tone: 'quiet', x: left, y: PAGE.height - 18, lines: [{ text: date }], width: width * 0.55 },
      { kind: 'logo', x: PAGE.width - 14 - 27, y: PAGE.height - 18 - 5.1, width: 27 },
    ],
  };
}

// ---- One message that fills a page --------------------------------------------------------------------

const STATEMENT_WIDTH = across(10);

function statementSize(messages, set) {
  for (let size = 88; size > 26; size -= 2) {
    if (messages.every(({ text }) => {
      const lines = set(text, 'statement', size, STATEMENT_WIDTH, { balance: true });
      return lines.length * size * PT * 1.06 <= 136 && !lines.some((line) => line.glued);
    })) return size;
  }
  return 26;
}

function statementPage(message, set, size) {
  const lines = set(message.text, 'statement', size, STATEMENT_WIDTH, { balance: true });
  const lead = size * PT * 1.06;
  const height = lines.length * lead;
  const x = columnLeft(1);
  const y = Math.max(TOP + 6, (PAGE.height - height - 22) / 2) + size * PT * 0.76;
  return {
    kind: 'statement',
    items: [
      { kind: 'mark', x: columnLeft(0), y: y + size * PT * 0.02, size: size * 1.0, tone: 'accent' },
      { kind: 'text', role: 'message', id: message.id, style: 'statement', size, tone: 'ink', x, y, lead, lines, width: STATEMENT_WIDTH },
      { kind: 'text', role: 'author', id: message.id, style: 'caption', size: CAPTION, tone: 'quiet', x: x + 0.6, y: y + (lines.length - 1) * lead + size * PT * 0.3 + 9, lines: set(message.author, 'caption', CAPTION, across(8)), lead: 4.6, width: across(8) },
    ],
  };
}

/** The portrait returns once in a longer keepsake, in a single colour, beside one message. */
function portraitPage(message, set, size) {
  const width = PAGE.width - 168 - EDGE - 12;
  const lines = set(message.text, 'feature', size, width, { balance: true });
  const lead = size * PT * 1.2;
  const bottom = BOTTOM - size * PT * 0.3 - 7;
  return {
    kind: 'statement',
    items: [
      { kind: 'photo', toned: true, x: PAGE.width - 168, y: 0, width: 168, height: 210 },
      { kind: 'text', role: 'message', id: message.id, style: 'feature', size, tone: 'ink', x: EDGE, y: bottom - (lines.length - 1) * lead, lead, lines, width },
      { kind: 'text', role: 'author', id: message.id, style: 'caption', size: CAPTION, tone: 'quiet', x: EDGE, y: BOTTOM, lead: 4.6, lines: set(message.author, 'caption', CAPTION, width), width },
    ],
  };
}

// ---- Two to four messages ------------------------------------------------------------------------------

function sparsePage(messages, set) {
  const places = {
    2: [{ column: 0, span: 6, at: 'top' }, { column: 6, span: 6, at: 'bottom' }],
    3: [{ column: 0, span: 4, at: 'top' }, { column: 4, span: 4, at: 'middle' }, { column: 8, span: 4, at: 'bottom' }],
    4: [{ column: 0, span: 6, at: 'top' }, { column: 6, span: 6, at: 'top' }, { column: 0, span: 6, at: 'bottom' }, { column: 6, span: 6, at: 'bottom' }],
  }[messages.length];
  const room = messages.length === 4 ? (BOTTOM - TOP - 14) / 2 : BOTTOM - TOP - (messages.length === 3 ? 12 : 0);
  for (let size = 34; ; size -= 1) {
    const type = scale(size, true);
    const blocks = messages.map((message, i) => block(message, type, across(places[i].span) - 6, set));
    if (size > 13 && blocks.some((b) => b.height > room || b.broken)) continue;
    const items = blocks.flatMap((b, i) => {
      const y = { top: TOP, middle: (TOP + BOTTOM - b.height) / 2, bottom: BOTTOM - b.height }[places[i].at];
      return b.place(columnLeft(places[i].column), y);
    });
    return { pages: [{ kind: 'messages', items }], large: size };
  }
}

// ---- Five or more ----------------------------------------------------------------------------------------

/** All sizes on message pages come from the body size, so every page shares one vertical rhythm. */
function scale(body, large = false) {
  const unit = body * PT * (large ? 0.63 : 0.72); // Half a line. Everything stacks in whole units.
  return { body, unit, style: large ? 'feature' : 'body', caption: CAPTION, large: Math.min(LARGEST_FEATURE, Math.round(body * 6) / 2) };
}

/** One message as it stands in a column: a fine rule, the words, then who wrote them. */
function block(message, { body, unit, style, caption }, width, set) {
  const lines = set(message.text, style, body, width, { balance: style === 'feature' });
  const names = set(message.author, 'caption', caption, width);
  const above = 1.5 * unit;
  const height = above + lines.length * 2 * unit + 1.5 * unit + (names.length - 1) * 1.5 * unit;
  return {
    height,
    broken: lines.some((line) => line.glued),
    place: (x, y) => [
      { kind: 'rule', x, y, width, weight: 0.22, tone: 'ink', id: message.id },
      { kind: 'text', role: 'message', id: message.id, style, size: body, tone: 'ink', x, y: y + above + 1.45 * unit, lead: 2 * unit, lines, width, box: { x, y, width, height } },
      { kind: 'text', role: 'author', id: message.id, style: 'caption', size: caption, tone: 'quiet', x, y: y + height, lead: 1.5 * unit, lines: names, width },
    ],
  };
}

/** A short message set large across several columns. */
function feature(message, { large: size, caption, unit: small }, width, set) {
  const unit = Math.max(1, Math.ceil(size * PT * 1.17 / 5 / small * 20) / 20) * small;
  const lines = set(message.text, 'feature', size, width - 6, { balance: true });
  const names = set(message.author, 'caption', caption, width);
  const height = lines.length * 5 * unit + 1.5 * unit + (names.length - 1) * 1.5 * unit;
  return {
    height,
    lines: lines.length,
    broken: lines.some((line) => line.glued),
    place: (x, y) => [
      { kind: 'text', role: 'message', id: message.id, style: 'feature', size, tone: 'accent', x: x - size * PT * 0.02, y: y + 3.1 * unit, lead: 5 * unit, lines, width, box: { x, y, width, height } },
      { kind: 'text', role: 'author', id: message.id, style: 'caption', size: caption, tone: 'quiet', x, y: y + height, lead: 1.5 * unit, lines: names, width },
    ],
  };
}

/** Large type flatters a plain sentence. Code, links and strings of symbols are better left small. */
const plain = ({ text }) => !/[<>{}[\]\\/|_=#@*~^]|https?:|\d{4,}/.test(text) && !/\p{Extended_Pictographic}/u.test(text) && !text.split(' ').some((word) => word.length > 16);
const byCloseness = (ideal) => (a, b) => Math.abs(a.text.length - ideal) - Math.abs(b.text.length - ideal) || (a.id < b.id ? -1 : 1);

function fullPages(messages, set) {
  const total = messages.length;
  const statementCount = total < 9 ? 0 : 1 + Math.floor(total / 32);
  const statements = messages.filter((m) => plain(m) && m.text.length >= 12 && m.text.length <= 80).sort(byCloseness(44)).slice(0, statementCount);
  const beside = total < 18 ? null : messages.filter((m) => plain(m) && !statements.includes(m) && m.text.length >= 30 && m.text.length <= 130).sort(byCloseness(85))[0] ?? null;
  const rest = messages.filter((m) => !statements.includes(m) && m !== beside);
  const plan = choosePlan(rest, set);
  const { large } = plan.type;

  // Dark pages give the book its pauses. Spread out, so two never sit side by side.
  const size = statementSize(statements, set);
  const pauses = statements.map((message) => statementPage(message, set, size));
  if (beside) pauses.splice(1, 0, portraitPage(beside, set, large));
  const pages = [];
  const slots = Math.max(plan.pages.length + (pauses.length > plan.pages.length ? 1 : 0), pauses.length);
  let next = 0;
  plan.pages.forEach((page, i) => {
    if (next < pauses.length && i >= Math.floor(next * slots / pauses.length)) pages.push(pauses[next++]);
    pages.push(page);
  });
  pages.push(...pauses.slice(next));
  return { pages, large };
}

/** Tries many combinations of type size, columns and page count, and keeps the best-filled one. */
function choosePlan(messages, set) {
  const n = messages.length;
  const idealBody = n <= 6 ? 18 : n <= 9 ? 16 : n <= 14 ? 14.5 : n <= 28 ? 13 : n <= 60 ? 12 : 11.5;
  const height = BOTTOM - TOP;
  const options = [];
  for (const body of [10.5, 11, 11.5, 12, 12.5, 13, 13.5, 14, 15, 16, 17, 18, 19, 20, 22]) {
    const type = scale(body);
    for (const columns of [2, 3, 4]) {
      const span = 12 / columns;
      const width = across(span) - (columns === 2 ? 10 : 1);
      const perLine = width / (body * PT * 0.47);
      if (perLine < 24 || perLine > 74) continue;
      const wide = across(span * 2) - (columns === 2 ? across(3) : 0);
      const featured = messages.filter((m) => plain(m) && m.text.length >= 8 && m.text.length <= 80).sort(byCloseness(46))
        .map((message) => ({ message, ...feature(message, type, wide, set) })).filter((f) => f.lines <= 4 && !f.broken);
      const gap = 3 * type.unit;
      for (let pages = 1; pages <= 24; pages++) {
        const heads = featured.slice(0, Math.min(pages, Math.max(0, n - pages * columns)));
        const used = new Set(heads.map((f) => f.message));
        const others = messages.filter((m) => !used.has(m)).map((message) => ({ message, ...block(message, type, width, set) }));
        if (others.length < pages * columns - (pages === 1 ? 1 : 0)) break;
        const space = pages * columns * height - heads.reduce((sum, f) => sum + 2 * (f.height + 2 * gap), 0);
        const need = others.reduce((sum, b) => sum + b.height + gap, 0) - pages * columns * gap;
        const full = need / space;
        if (full > 0.95) continue;
        if (full < 0.45) break;
        const score = Math.abs(full - 0.84) * 3.2 + Math.abs(body - idealBody) / idealBody * 1.6
          + Math.max(0, 32 - perLine) / 40 + Math.max(0, perLine - 62) / 40 + (heads.length < pages ? 0.12 : 0) + others.filter((o) => o.broken).length * 0.15;
        options.push({ score, type, columns, span, width, wide, gap, pages, heads, others });
      }
    }
  }
  options.sort((a, b) => a.score - b.score);
  let best = null;
  for (const option of options.slice(0, 14)) {
    const placed = distribute(option, height);
    if (!placed) continue;
    const total = option.score + placed.unevenness;
    if (!best || total < best.total) best = { total, option, placed };
  }
  if (!best) return { type: scale(11), pages: overflowPages(messages, set) };
  return { type: best.option.type, pages: build(best.option, best.placed.bins, height) };
}

/** Shares messages out between columns so that every column ends up about equally full. */
function distribute({ columns, gap, pages, heads, others }, height) {
  const bins = [];
  for (let page = 0; page < pages; page++) {
    const head = heads[page];
    const headLeft = page % 2 === 0;
    for (let column = 0; column < columns; column++) {
      const shared = head && (headLeft ? column < 2 : column >= columns - 2);
      bins.push({ page, column, shared: Boolean(shared), room: shared ? height - head.height - 2 * gap : height, blocks: [] });
    }
  }
  const stacked = (bin) => bin.blocks.reduce((sum, b) => sum + b.height, 0);
  const space = (bin) => (bin.room - stacked(bin)) / Math.max(1, bin.blocks.length - 1);
  for (const item of [...others].sort((a, b) => b.height - a.height)) {
    bins.reduce((a, b) => (b.room - stacked(b) - b.blocks.length * gap > a.room - stacked(a) - a.blocks.length * gap ? b : a)).blocks.push(item);
  }
  const ideal = gap * 1.7;
  const cost = (bin) => {
    if (!bin.blocks.length) return 1e6;
    const over = stacked(bin) + (bin.blocks.length - 1) * gap - bin.room;
    if (over > 0) return 1e4 + over * 1e3;
    if (bin.blocks.length === 1) return ((bin.room - stacked(bin)) / bin.room) * 60;
    return (space(bin) - ideal) ** 2;
  };
  // Swap and move messages while it helps. The "random" order is fixed, so results repeat exactly.
  let seed = 7;
  const pick = (limit) => { seed = (seed * 48271) % 2147483647; return seed % limit; };
  for (let i = 0; i < 9000; i++) {
    const [a, b] = [bins[pick(bins.length)], bins[pick(bins.length)]];
    if (a === b || !a.blocks.length) continue;
    const before = cost(a) + cost(b);
    const from = pick(a.blocks.length);
    const to = b.blocks.length && pick(3) ? pick(b.blocks.length) : -1;
    const [mine] = a.blocks.splice(from, 1);
    const theirs = to >= 0 ? b.blocks.splice(to, 1)[0] : null;
    if (theirs) a.blocks.splice(from, 0, theirs);
    b.blocks.splice(to >= 0 ? to : b.blocks.length, 0, mine);
    if (cost(a) + cost(b) < before) continue;
    b.blocks.splice(b.blocks.indexOf(mine), 1);
    if (theirs) { a.blocks.splice(from, 1); b.blocks.splice(to, 0, theirs); }
    a.blocks.splice(from, 0, mine);
  }
  if (bins.some((bin) => cost(bin) >= 1e4)) return null;
  const spread = bins.filter((bin) => bin.blocks.length > 1).map(space);
  const unevenness = spread.length ? (Math.max(...spread) - Math.min(...spread)) / 40 : 0.2;
  return { bins, unevenness };
}

function build({ type, span, columns, gap, pages, heads }, bins, height) {
  return Array.from({ length: pages }, (_, index) => {
    const items = [];
    const head = heads[index];
    const headLeft = index % 2 === 0;
    const headLow = index % 4 >= 2; // The large message moves around: top left, top right, bottom left, bottom right.
    if (head) items.push(...head.place(columnLeft(headLeft ? 0 : (columns - 2) * span), headLow ? BOTTOM - head.height : TOP));
    for (const bin of bins.filter((b) => b.page === index)) {
      const used = bin.blocks.reduce((sum, b) => sum + b.height, 0);
      const top = bin.shared && !headLow ? BOTTOM - bin.room : TOP;
      const between = bin.blocks.length > 1 ? (bin.room - used) / (bin.blocks.length - 1) : 0;
      // A few messages spread to fill the column. Many keep an even beat and hang from the top.
      const step = bin.blocks.length > 2 ? Math.min(between, gap * 3) : between;
      let y = bin.blocks.length === 1 && bin.shared && !headLow ? BOTTOM - used : top;
      for (const b of bin.blocks) {
        items.push(...b.place(columnLeft(bin.column * span), y));
        y += b.height + step;
      }
    }
    return { kind: 'messages', items };
  });
}

/** Plain columns, used only if no balanced plan exists. Nothing is ever left out. */
function overflowPages(messages, set) {
  const type = scale(11);
  const pages = [];
  let [column, y] = [3, BOTTOM];
  for (const message of messages) {
    const b = block(message, type, across(4), set);
    if (y + b.height > BOTTOM) {
      column += 1;
      y = TOP;
      if (column > 2) { column = 0; pages.push({ kind: 'messages', items: [] }); }
    }
    pages.at(-1).items.push(...b.place(columnLeft(column * 4), y));
    y += b.height + 4 * type.unit;
  }
  return pages;
}
