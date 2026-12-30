// Draws custom slides. The builder, the small previews and the big screen all use this code, so
// what you build is what people see. Positions and sizes are in slide units (100 wide, 50 high).
import { LETTERS, answerFace, glyph, h, inkFor, shapeName, tileStyle } from './ui.js';

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => b.toString(16).padStart(2, '0')).join('');

const DEFAULTS = {
  text: { w: 40, h: 3, turn: 0, round: 0, text: '', size: 2.4, weight: 400, align: 'left', font: 'modern', colour: '', fill: '' },
  picture: { w: 34, h: 24, turn: 0, round: 3, opacity: 100, image: '', fit: 'cover' },
  shape: { w: 24, h: 14, turn: 0, round: 0, opacity: 100, shape: 'rectangle', colour: '', outline: false, line: 0.4 },
  answer: { w: 45.25, h: 7.8, answer: 0, size: 2.5 },
  timer: { w: 9, h: 9, colour: '' },
  counter: { w: 9, h: 9, colour: '' },
};
export const makeItem = (type, values = {}) => ({ id: newId(), type, x: 10, y: 10, ...structuredClone(DEFAULTS[type]), ...values });

/** The settings that decide where something sits. Used for the item and for the frame around it. */
export const placeOf = ({ x, y, w, h: height, turn = 0 }) => ({ '--x': x, '--y': y, '--w': w, '--h': height, '--turn': `${turn}deg` });

const corner = (item) => `calc(var(--u) * ${(Math.min(item.w, item.h) * item.round) / 100})`;

/** How each type looks. Runs when something is drawn, and again whenever a setting changes. */
const STYLE = {
  text(node, item) {
    for (const font of ['modern', 'classic', 'condensed']) node.classList.toggle(`font-${font}`, item.font === font);
    Object.assign(node.style, { fontWeight: item.weight, textAlign: item.align, color: item.colour, background: item.fill, borderRadius: item.round ? corner(item) : '' });
    node.style.setProperty('--size', item.size);
    node.classList.toggle('is-filled', Boolean(item.fill));
    node.querySelector('.el-words').dataset.hint = item.size >= 3.4 ? 'Add a heading' : 'Add some text';
  },
  picture(node, item) {
    node.style.borderRadius = corner(item);
    const photo = node.querySelector('img');
    if (!photo) return;
    photo.style.opacity = item.opacity / 100;
    photo.classList.toggle('is-whole', item.fit === 'contain');
  },
  shape(node, item) {
    const form = node.firstElementChild;
    const colour = item.colour || 'var(--accent)';
    const outline = item.outline && item.shape !== 'line';
    Object.assign(form.style, {
      background: outline ? 'none' : colour, border: outline ? `calc(var(--u) * ${item.line}) solid ${colour}` : 'none',
      opacity: item.opacity / 100, borderRadius: item.shape === 'ellipse' ? '50%' : corner(item),
    });
  },
  answer(node, item) {
    node.style.setProperty('--size', item.size);
    node.dataset.size = item.size;
  },
  timer: styleDial,
  counter: styleDial,
};

function styleDial(node, item) {
  const dial = node.firstElementChild;
  dial.style.setProperty('--dial', `calc(var(--u) * ${Math.min(item.w, item.h)})`);
  dial.style.color = item.colour;
  for (const name of ['--own-ring', '--dial-words']) {
    if (item.colour) dial.style.setProperty(name, item.colour);
    else dial.style.removeProperty(name);
  }
}
const sampleDial = (big, small, share) => h('div', { class: 'dial', style: { '--left': share } }, h('strong', {}, big), h('span', {}, small));

/** What each type is made of. */
const BUILD = {
  text: (item) => [h('div', { class: 'el-words' }, item.text)],
  picture(item) {
    if (!item.image) return [h('div', { class: 'picture-hint' }, glyph('picture'), h('span', {}, 'Double-click to add a picture'))];
    const photo = h('img', { src: item.image, alt: '', referrerPolicy: 'no-referrer', onerror: () => photo.classList.add('is-missing') });
    return [photo];
  },
  shape: () => [h('div', { class: 'el-form' })],
  answer: (item, question) => answerFace(item.answer, { words: question.answers?.[item.answer], picture: question.pictures?.[item.answer], fit: question.fit }),
  timer: (item, question, { timer }) => [timer ?? sampleDial(String(question.timeLimit ?? 20), 'seconds', 0.75)],
  counter: (item, question, { counter }) => [counter ?? sampleDial('12', 'of 40 answered', 0.3)],
};

/** Updates the place, size and look of something already drawn, without rebuilding it. */
export function styleItem(node, item) {
  for (const [name, value] of Object.entries(placeOf(item))) node.style.setProperty(name, value);
  STYLE[item.type](node, item);
}

/**
 * Draws one thing. `timer` and `counter` are the live dials on the big screen; without them an
 * example is shown. `editing` adds the button that marks the right answer.
 */
export function drawItem(item, question, options = {}) {
  const node = h('div', { class: `el el-${item.type}`, 'data-id': item.id }, BUILD[item.type](item, question, options));
  if (item.type === 'answer') {
    const picture = question.pictures?.[item.answer];
    node.classList.add('slab', `colour-${item.answer}`, ...(picture ? ['has-picture'] : []));
    for (const [name, value] of Object.entries(tileStyle(question.colours?.[item.answer]))) node.style.setProperty(name, value);
    node.querySelector('.tile-words').dataset.hint = picture ? 'Caption' : `Answer ${LETTERS[item.answer]}`;
    if (options.editing) (node.querySelector('.tile-label') ?? node).append(rightToggle(item.answer, question));
  }
  styleItem(node, item);
  return node;
}

/** The round button that marks an answer as the right one. */
export function rightToggle(index, question, onclick) {
  const right = question.correct === index;
  return h('button', {
    class: 'right-toggle', 'aria-pressed': String(right), title: right ? 'This is the right answer' : 'Mark as the right answer',
    'aria-label': `Answer ${LETTERS[index]} (${shapeName(index)}) is right`, onclick,
  }, glyph('check'));
}

/** Words that suit the background: light on a picture, light or dark on a colour, the theme's own otherwise. */
function wordColours({ colour, image }) {
  if (!image && !colour) return {};
  const ink = image ? '#ffffff' : inkFor(colour);
  return { '--text': ink, '--muted': `color-mix(in srgb, ${ink} 78%, ${colour || '#404040'})`, '--line': `color-mix(in srgb, ${ink} 28%, transparent)` };
}

/** Draws everything on a slide except its background. `hide` lists types to leave out. */
export function drawSlide(question, { hide = [], ...options } = {}) {
  return h('div', { class: 'slide', style: wordColours(question.background) },
    question.elements.filter((item) => !hide.includes(item.type)).map((item) => drawItem(item, question, options)));
}

export const slideBackdrop = ({ background }) => h('div', { class: 'slide-back', style: { background: background.colour || 'none', '--dim': background.dim / 100 } },
  background.image && h('img', { src: background.image, alt: '', referrerPolicy: 'no-referrer' }));

/** Steps the words of an answer down until they fit its tile without breaking inside a word. The slide has to be on the page first. */
export function fitAnswers(root) {
  for (const tile of root.querySelectorAll('.el-answer')) {
    const words = tile.querySelector('.tile-words');
    const label = tile.querySelector('.tile-label');
    words.style.overflowWrap = 'normal'; // While measuring, a word that is too long sticks out instead of breaking.
    let fits = false;
    for (let size = Number(tile.dataset.size); size >= 0.8 && !fits; size -= 0.1) {
      tile.style.setProperty('--size', size.toFixed(2));
      const low = label ? label.offsetHeight <= tile.clientHeight * 0.45 : words.offsetHeight <= tile.clientHeight * 0.94;
      fits = low && words.scrollWidth <= words.clientWidth + 1;
    }
    if (!fits) words.style.overflowWrap = '';
  }
}
