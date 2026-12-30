import { drawSlide, slideBackdrop } from './slide.js';
import { h } from './ui.js';

const picture = (src) => h('img', { src, alt: '', referrerPolicy: 'no-referrer', onerror: (event) => event.target.remove() });

/** A small picture of a question or slide, used in the question list and on the quiz cards. */
export function thumbnail(question) {
  const { kind, text, answers = ['', ''], pictures = [], image } = question ?? {};
  if (kind === 'custom') {
    const { elements, background } = question;
    const empty = !background.image && !background.colour && !elements.some((item) => (item.type === 'text' ? item.text.trim() : item.type !== 'picture' || item.image));
    if (empty) return h('div', { class: 'thumb' }, h('p', {}, 'New slide'));
    return h('div', { class: 'thumb is-custom' }, slideBackdrop(question), drawSlide(question));
  }
  if (kind === 'pictures') {
    return h('div', { class: 'thumb' }, h('p', {}, text || 'New question'),
      h('div', { class: 'thumb-photos' }, answers.map((_, i) => h('i', { class: `colour-${i}` }, pictures[i] && picture(pictures[i])))));
  }
  return h('div', { class: 'thumb' }, image && picture(image), h('p', {}, text || 'New question'),
    h('div', { class: 'thumb-answers' }, answers.map((_, i) => h('i', { class: `colour-${i}` }))));
}
