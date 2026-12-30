// Breaking text into lines the way a careful typesetter would.

const letters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * Splits text into lines no wider than `width`. `measure(string)` returns a width in the same unit.
 * Each line is { text, glued, hyphen }. glued: it continues a word that was too long for one line.
 * hyphen: show a hyphen after it. The hyphen is never part of the text itself.
 * balance: make the lines similar in length, for large type.
 */
export function wrap(text, width, measure, { balance = false } = {}) {
  let lines = fill(text, width, measure);
  if (balance && lines.length > 1) {
    // Find the narrowest measure that still needs the same number of lines.
    let [low, high] = [width * 0.4, width];
    for (let i = 0; i < 9; i++) {
      const middle = (low + high) / 2;
      const tried = fill(text, middle, measure);
      if (tried.length === lines.length && !tried.some((line, n) => line.glued && !lines[n].glued)) high = middle;
      else low = middle;
    }
    lines = fill(text, high, measure);
  }
  return noLoneWord(lines, width, measure);
}

function fill(text, width, measure) {
  const lines = [];
  let line = '';
  let glued = false;
  const push = (hyphen = false) => { lines.push({ text: line, glued, hyphen }); line = ''; glued = false; };
  for (const word of text.split(' ')) {
    const longer = line ? `${line} ${word}` : word;
    if (measure(longer) <= width) { line = longer; continue; }
    if (line) push();
    if (measure(word) <= width) { line = word; continue; }
    // One very long word: break it between letters, never inside one. Web addresses get no hyphen.
    const hyphen = /^[\p{L}\p{M}\p{P}]+$/u.test(word) && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}/@]/u.test(word) ? '-' : '';
    for (const { segment } of letters.segment(word)) {
      if (line && measure(`${line}${segment}${hyphen}`) > width) { push(Boolean(hyphen)); glued = true; }
      line += segment;
    }
  }
  if (line) push();
  return lines;
}

/** Brings a word down when the last line would hold a single word. */
function noLoneWord(lines, width, measure) {
  const last = lines.at(-1);
  const before = lines.at(-2);
  if (!before || last.glued || last.text.includes(' ')) return lines;
  const cut = before.text.lastIndexOf(' ');
  if (cut < 0 || before.text.indexOf(' ') === cut) return lines;
  const moved = `${before.text.slice(cut + 1)} ${last.text}`;
  if (measure(moved) > width) return lines;
  return [...lines.slice(0, -2), { ...before, text: before.text.slice(0, cut) }, { ...last, text: moved }];
}

/** Puts lines back together, to prove that nothing was lost. */
export const unwrap = (lines) => lines.reduce((whole, line, i) => whole + (i && !line.glued ? ' ' : '') + line.text, '');

/** Turns typewriter quotes into proper ones. Anything that looks like code is left exactly as typed. */
export function polish(text) {
  if (/[<>{}\\=]|https?:/.test(text)) return text;
  return text
    .replace(/(^|[\s([\u2014-])"/g, '$1\u201c').replace(/"/g, '\u201d')
    .replace(/(^|[\s([\u2014\u201c-])'(?!\d0s)/g, '$1\u2018').replace(/'/g, '\u2019');
}
