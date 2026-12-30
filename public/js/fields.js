// Form controls for the builder's side panel.
import { glyph, h } from './ui.js';

/** A row of options where one is chosen. Each option is [value, words] or [value, icon, name]. */
export function segmented(label, name, options, value, onPick) {
  return h('fieldset', { class: 'field' }, h('legend', {}, label),
    h('div', { class: 'segments' }, options.map(([key, words, hint]) => h('label', { title: hint },
      h('input', { type: 'radio', name, value: String(key), checked: key === value, 'aria-label': hint, onchange: () => onPick(key) }), h('span', {}, words)))));
}

export function toggle(label, hint, value, onChange) {
  const box = h('input', { type: 'checkbox', role: 'switch', checked: value, onchange: () => onChange(box.checked) });
  return h('label', { class: 'toggle' }, h('span', {}, label, hint && h('small', {}, hint)), box);
}

/** A slider with its value beside the name. `show` turns the number into words. */
export function range(label, { min, max, step = 1, show = String }, value, onInput) {
  const output = h('output', {}, show(value));
  const slider = h('input', {
    type: 'range', min, max, step, value, 'aria-label': label,
    oninput: () => { output.textContent = show(Number(slider.value)); onInput(Number(slider.value)); },
  });
  return h('div', { class: 'field range' }, h('div', { class: 'range-head' }, h('span', {}, label), output), slider);
}

export function numberField(label, name, value, onPick) {
  const field = h('input', { type: 'number', step: 0.5, value: Math.round(value * 10) / 10, 'aria-label': name, onchange: () => { if (Number.isFinite(field.valueAsNumber)) onPick(field.valueAsNumber); } });
  return h('label', { class: 'number' }, h('span', { 'aria-hidden': 'true' }, label), field);
}

// Colours that sit well on every theme. Any other colour is one click further.
const SWATCHES = [['#ffffff', 'White'], ['#101114', 'Black'], ['#2f55d4', 'Blue'], ['#0b6e67', 'Teal'], ['#a94c0c', 'Copper'], ['#96194f', 'Plum'], ['#e3bd63', 'Gold']];

/**
 * A choice of colours. The first one is empty: the theme's own colour, or none at all.
 * onPick(colour, sliding) is called with sliding = true while someone moves around in the colour picker.
 */
export function colourField(label, value, first, onPick) {
  const buttons = [['', first], ...SWATCHES].map(([colour, name]) => h('button', {
    type: 'button', class: `swatch-button ${colour ? '' : first === 'None' ? 'is-none' : 'is-theme'}`, title: name, 'aria-label': `${label}: ${name}`,
    style: colour ? { background: colour } : {}, onclick: () => { mark(colour); onPick(colour, false); },
  }));
  const any = h('input', { type: 'color', value: value || '#e3bd63', 'aria-label': `${label}: any colour`, oninput: () => { mark(any.value); onPick(any.value, true); } });
  const own = h('label', { class: 'swatch-any', title: 'Any colour' }, any, glyph('plus'));
  function mark(colour) {
    const known = ['', ...SWATCHES.map(([c]) => c)].indexOf(colour);
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === known)));
    own.classList.toggle('is-chosen', known === -1);
    own.style.background = known === -1 ? colour : '';
  }
  mark(value);
  return h('div', { class: 'field', role: 'group', 'aria-label': label }, h('span', { class: 'field-name' }, label), h('div', { class: 'swatches' }, buttons, own));
}
