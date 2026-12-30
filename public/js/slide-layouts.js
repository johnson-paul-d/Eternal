// Ready-made arrangements for custom slides. Everything in them can still be moved, changed or removed.
import { newQuestion } from './quiz-format.js';
import { makeItem } from './slide.js';

const heading = (values) => makeItem('text', { size: 4.4, weight: 600, h: 5.2, ...values });
const words = (values) => makeItem('text', { size: 2.1, h: 2.5, ...values });
const photo = (values) => makeItem('picture', values);
const answers = (places) => places.map(([x, y, w, h], answer) => makeItem('answer', { answer, x, y, w, h }));

export const LAYOUTS = [
  { id: 'heading', name: 'Heading', items: () => [heading({ x: 10, y: 17, w: 80, size: 6.2, h: 7.3, align: 'center' }), words({ x: 20, y: 27, w: 60, align: 'center' })] },
  { id: 'photo-left', name: 'Photo left', items: () => [photo({ x: 0, y: 0, w: 46, h: 50, round: 0 }), heading({ x: 52, y: 14, w: 42 }), words({ x: 52, y: 26, w: 40 })] },
  { id: 'photo-right', name: 'Photo right', items: () => [heading({ x: 6, y: 14, w: 42 }), words({ x: 6, y: 26, w: 40 }), photo({ x: 54, y: 0, w: 46, h: 50, round: 0 })] },
  {
    id: 'full-photo', name: 'Full photo',
    items: () => [
      photo({ x: 0, y: 0, w: 100, h: 50, round: 0 }), makeItem('shape', { x: 0, y: 0, w: 100, h: 50, colour: '#101114', opacity: 50 }),
      heading({ x: 6, y: 32, w: 84, size: 5.6, h: 6.6, colour: '#ffffff' }), words({ x: 6, y: 41, w: 70, colour: '#ffffff' })],
  },
  {
    id: 'photo-row', name: 'Three photos',
    items: () => [
      heading({ x: 10, y: 4, w: 80, size: 3.6, h: 4.3, align: 'center' }),
      ...[6, 36.35, 66.7].flatMap((x) => [photo({ x, y: 12, w: 27.3, h: 26 }), words({ x, y: 40, w: 27.3, size: 1.8, h: 2.2, align: 'center' })])],
  },
  {
    id: 'quote', name: 'Quote',
    items: () => [
      makeItem('shape', { shape: 'line', x: 12, y: 11, w: 10, h: 0.35 }), heading({ x: 12, y: 15, w: 76, size: 4.6, h: 5.5, weight: 400, font: 'classic' }),
      words({ x: 12, y: 38, w: 60, size: 2 })],
  },
  {
    id: 'question', name: 'Question', answers: true,
    items: () => [
      heading({ x: 16, y: 9, w: 68, size: 4, h: 4.7, align: 'center' }), makeItem('timer', { x: 4, y: 4 }), makeItem('counter', { x: 87, y: 4 }),
      ...answers([[4, 30, 45.25, 8], [50.75, 30, 45.25, 8], [4, 39.4, 45.25, 8], [50.75, 39.4, 45.25, 8]])],
  },
  {
    id: 'photo-question', name: 'Photo question', answers: true,
    items: () => [
      photo({ x: 4, y: 4, w: 38, h: 30 }), makeItem('timer', { x: 9, y: 36.5, w: 10, h: 10 }), makeItem('counter', { x: 27, y: 36.5, w: 10, h: 10 }),
      heading({ x: 46, y: 5, w: 50, size: 3.4, h: 4 }),
      ...answers([[46, 18.4, 50, 6.4], [46, 25.6, 50, 6.4], [46, 32.8, 50, 6.4], [46, 40, 50, 6.4]])],
  },
  {
    id: 'photo-answers', name: 'Photo answers', answers: true,
    items: () => [
      heading({ x: 16, y: 7, w: 68, size: 3.6, h: 4.3, align: 'center' }), makeItem('timer', { x: 4, y: 4 }), makeItem('counter', { x: 87, y: 4 }),
      ...answers([[4, 17, 21.9, 29], [27.37, 17, 21.9, 29], [50.73, 17, 21.9, 29], [74.1, 17, 21.9, 29]])],
  },
  { id: 'blank', name: 'Blank', items: () => [] },
];

const byImportance = (a, b) => b.size - a.size || a.y - b.y || a.x - b.x;

/**
 * Rearranges a slide. Its words, pictures and answers move into the new layout, largest text first.
 * A slide that already is a question keeps its number of answers.
 */
export function applyLayout(question, layout) {
  const old = question.elements;
  const texts = old.filter((item) => item.type === 'text' && item.text.trim()).sort(byImportance).map((item) => item.text);
  const photos = old.filter((item) => item.type === 'picture' && item.image).map((item) => item.image);
  let items = layout.items();
  for (const item of items.filter(({ type }) => type === 'text').sort(byImportance)) {
    item.text = texts.shift() ?? '';
    // Long headings start out smaller, so they do not run into what is below them.
    if (item.size >= 3.4 && item.text.length > 60) item.size = Math.round(item.size * (item.text.length > 120 ? 6.4 : 8)) / 10;
  }
  for (const item of items.filter(({ type }) => type === 'picture')) item.image = photos.shift() ?? '';

  const tiles = items.filter(({ type }) => type === 'answer');
  const places = tiles.length && question.answers.length > 1 ? question.answers.length : tiles.length;
  const bottom = (list) => Math.max(0, ...list.map((item) => item.y + item.h));
  const drop = bottom(tiles) - bottom(tiles.slice(0, places)); // Fewer answers still sit at the bottom.
  items = items.filter((item) => item.type !== 'answer' || item.answer < places);
  for (const tile of tiles) tile.y += drop;
  for (const [list, blank] of [[question.answers, ''], [question.pictures, ''], [question.colours, '']]) {
    list.length = Math.min(list.length, places);
    while (list.length < places) list.push(blank);
  }
  question.correct = places ? Math.min(Math.max(question.correct, 0), places - 1) : -1;
  question.elements = items;
}

/** Turns a normal question into a custom slide that starts out looking much the same. */
export function customise({ kind, text, image, answers: old, pictures = [], correct, timeLimit, double, fit = 'cover' }) {
  const photos = kind === 'pictures';
  const question = {
    ...newQuestion('custom'), answers: [...old], pictures: old.map((_, i) => (photos && pictures[i]) || ''), colours: old.map(() => ''),
    correct, timeLimit, double, fit, elements: [makeItem('text', { text, size: 4 }), ...(image && !photos ? [makeItem('picture', { image })] : [])],
  };
  const name = photos ? 'photo-answers' : image ? 'photo-question' : 'question';
  applyLayout(question, LAYOUTS.find(({ id }) => id === name));
  return question;
}

export function newSlide() {
  const question = newQuestion('custom');
  applyLayout(question, LAYOUTS[0]);
  return question;
}
