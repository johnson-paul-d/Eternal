// The quiz builder: question list on the left, the question itself in the middle, options on the right.
import { dragSource, fileDrop, sortable } from './drag.js';
import { segmented, toggle } from './fields.js';
import { readPicture } from './images.js';
import { LIMITS, READING_TIMES, THEMES, TIME_LIMITS, checkQuestion, checkQuiz, isInfoSlide, newQuestion, parseBulk } from './quiz-format.js';
import { getQuiz, keepQuiz } from './quizzes.js';
import { openSlideEditor } from './slide-editor.js';
import { customise, newSlide } from './slide-layouts.js';
import { rightToggle } from './slide.js';
import { thumbnail } from './thumbnail.js';
import { LETTERS, applyTheme, glyph, gripDots, h, notice, openBox, plural, shape } from './ui.js';

const THEME_NAMES = { onyx: 'Onyx', porcelain: 'Porcelain', midnight: 'Midnight', evergreen: 'Evergreen', bordeaux: 'Bordeaux' };
const THEME_ACCENTS = { onyx: '#e4e4e8', porcelain: '#17181c', midnight: '#8fb1ff', evergreen: '#7fd6b0', bordeaux: '#f2a0b4' };

const BLOCKS = [
  { icon: 'grid', label: 'Multiple choice', make: () => newQuestion() },
  { icon: 'half', label: 'True or false', make: () => ({ ...newQuestion(), answers: ['True', 'False'] }) },
  { icon: 'picture', label: 'Picture question', make: () => newQuestion(), browse: true },
  { icon: 'photos', label: 'Picture answers', make: () => newQuestion('pictures') },
  { icon: 'canvas', label: 'Custom slide', make: newSlide },
];

/** The lists that hold one entry per answer. They always change together. */
const answerLists = (question) => [question.answers, question.pictures, question.colours].filter(Array.isArray);
const addSlot = (question) => answerLists(question).forEach((list) => list.push(''));

/**
 * Opens the builder in `root`. Every change is saved straight away. `online` tells whether it is safe
 * online too. Returns { quiz, close, refresh, paintStatus, showOutside }.
 */
export function openBuilder({ root, quizId, online, onExit, onGenerate }) {
  const quiz = getQuiz(quizId);
  /** There is always something to edit: at least one question, with at least two answers. */
  function complete() {
    if (!quiz.questions.length) quiz.questions.push(newQuestion());
    for (const question of quiz.questions) while (question.kind !== 'custom' && question.answers.length < 2) addSlot(question);
  }
  complete();
  let selected = 0;
  let tab = 'question';
  let editor = null; // The free canvas, while a custom slide is open.
  const current = () => quiz.questions[selected];

  // ---- Saving and undo ----

  // Pictures are large, so history keeps each one once and refers to it by number. The height of a
  // text box is left out: it is measured from the words, so on its own it is not a change.
  const pictures = [];
  const pack = (key, value) => {
    if (value?.type === 'text' && 'size' in value) return { ...value, h: undefined };
    if (typeof value !== 'string' || !value.startsWith('data:')) return value;
    if (!pictures.includes(value)) pictures.push(value);
    return `\u0001${pictures.indexOf(value)}`;
  };
  const unpack = (key, value) => (typeof value === 'string' && value.startsWith('\u0001') ? pictures[Number(value.slice(1))] : value);
  const snapshot = () => JSON.stringify({ title: quiz.title, questions: quiz.questions, theme: quiz.theme, settings: quiz.settings }, pack);
  let present = snapshot();
  const past = [];
  const future = [];
  let recordTimer;
  let saveTimer;
  let isChanged = false; // since it was last saved
  let fits = true; // in this browser

  function record() {
    clearTimeout(recordTimer);
    const now = snapshot();
    if (now === present) return;
    past.push({ data: present, selected });
    if (past.length > 80) past.shift();
    future.length = 0;
    present = now;
    paintHistory();
  }
  async function flush() {
    clearTimeout(saveTimer);
    if (!isChanged) return;
    isChanged = false;
    fits = await keepQuiz(quiz);
    if (!isChanged) paintStatus();
  }
  function paintStatus() {
    const { text, bad } = online.status(quiz);
    const full = !fits && (online.isOff || online.problem);
    status.textContent = full ? 'This browser is out of space. Export the quiz, or remove some pictures.' : text;
    status.classList.toggle('is-bad', Boolean(bad || full));
  }
  /** Call after any change. Typing is grouped, so one undo steps back a phrase rather than a letter. */
  function changed({ typing = false } = {}) {
    status.textContent = 'Saving';
    isChanged = true;
    quiz.unsaved = true; // From now on, a version from another computer may not replace it.
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 300);
    if (typing) { clearTimeout(recordTimer); recordTimer = setTimeout(record, 600); } else record();
    paintProblems();
  }
  function timeTravel(source, target) {
    record();
    const step = source.pop();
    if (!step) return;
    target.push({ data: present, selected });
    present = step.data;
    Object.assign(quiz, JSON.parse(present, unpack));
    selected = Math.min(step.selected, quiz.questions.length - 1);
    title.value = quiz.title;
    isChanged = true;
    flush();
    paintAll();
    paintHistory();
  }
  /** Shows a version that came from another computer. Undo goes back to what was here before. */
  function showOutside() {
    complete();
    record();
    selected = Math.min(selected, quiz.questions.length - 1);
    title.value = quiz.title;
    paintAll();
    paintStatus();
  }
  const undo = () => timeTravel(past, future);
  const redo = () => timeTravel(future, past);
  function paintHistory() {
    undoButton.disabled = !past.length;
    redoButton.disabled = !future.length;
  }

  // ---- Changing questions ----

  function addQuestion(make, at = selected + 1) {
    if (quiz.questions.length >= LIMITS.questions) { notice(`A quiz can have ${LIMITS.questions} questions.`); return false; }
    quiz.questions.splice(at, 0, make());
    selected = at;
    tab = 'question';
    changed();
    paintAll();
    rail.children[at]?.scrollIntoView({ block: 'nearest' });
    return true;
  }
  function moveQuestion(from, to, { keyboard } = {}) {
    const chosen = current();
    quiz.questions.splice(to, 0, ...quiz.questions.splice(from, 1));
    selected = quiz.questions.indexOf(chosen);
    changed();
    paintRail();
    say(`Moved to position ${to + 1} of ${quiz.questions.length}.`);
    if (keyboard) rail.children[to].querySelector('.grip').focus();
  }
  function removeQuestion(index) {
    if (quiz.questions.length === 1) { notice('A quiz needs at least one question.'); return; }
    const [gone] = quiz.questions.splice(index, 1);
    if (selected >= index && selected > 0) selected -= 1;
    changed();
    paintAll();
    notice(gone.kind === 'custom' ? 'Slide deleted.' : 'Question deleted.', { label: 'Undo', run: undo });
  }
  function moveAnswer(from, to, { keyboard } = {}) {
    const question = current();
    const order = question.answers.map((_, i) => i);
    order.splice(to, 0, ...order.splice(from, 1));
    for (const list of answerLists(question)) list.splice(0, list.length, ...order.map((i) => list[i]));
    question.correct = order.indexOf(question.correct);
    changed();
    paintCanvas();
    updateThumb();
    say(`Answer moved to position ${LETTERS[to]}.`);
    if (keyboard) canvas.querySelectorAll('.answer-tile .grip')[to].focus();
  }
  function removeAnswer(index) {
    const question = current();
    answerLists(question).forEach((list) => list.splice(index, 1));
    if (question.correct === index) question.correct = -1;
    else if (question.correct > index) question.correct -= 1;
    changed();
    paintCanvas();
    updateThumb();
  }
  function markRight(index) {
    current().correct = index;
    changed();
    paintCanvas();
    canvas.querySelectorAll('.right-toggle')[index].focus();
  }

  // ---- Pictures ----

  let onFiles = null;
  const picker = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => { const files = [...picker.files]; picker.value = ''; if (files.length) onFiles(files); } });
  function pickFiles(use, many = false) {
    onFiles = use;
    picker.multiple = many;
    picker.click();
  }
  const isHere = (question) => quiz.questions.includes(question);
  /**
   * Reads a picture for a question. That takes a moment. If undo or another computer replaced the
   * questions meanwhile, there is nothing left to put it in, so this fails with a message instead.
   */
  async function readFor(question, file, use) {
    const data = await readPicture(file, use);
    if (!isHere(question)) throw new Error('The quiz changed while that picture was loading. Please add it again.');
    return data;
  }
  /** Lets someone choose one picture, and calls onData with it once it has been made smaller. */
  const pickPicture = (question, use, onData) => pickFiles(async ([file]) => {
    try { await onData(await readFor(question, file, use)); } catch (error) { notice(error.message); }
  });
  /** Shows a question whose pictures changed. By the time one is ready, the host may be looking at another question. */
  function repaint(question) {
    updateThumb(question);
    if (question !== current()) return;
    paintCanvas();
    paintInspector();
  }
  const browse = () => { const question = current(); pickFiles(([file]) => setPicture(question, file)); };
  async function setPicture(question, file) {
    try {
      question.image = await readFor(question, file, 'picture');
      changed();
      repaint(question);
    } catch (error) { notice(error.message); }
  }
  /** Puts pictures into answer tiles: the first at `start` if given, the others wherever there is room. One batch at a time. */
  let filling = Promise.resolve();
  const fillTiles = (...batch) => { filling = filling.then(() => fill(...batch)); };
  async function fill(question, files, start = -1) {
    for (const file of files) {
      let at = start >= 0 ? start : question.pictures.indexOf('');
      start = -1;
      if (at === -1 && question.answers.length < LIMITS.answers) { addSlot(question); at = question.answers.length - 1; }
      if (at === -1) { notice(`A question can have ${LIMITS.answers} answers. Drop a picture on a tile to replace it.`); break; }
      try {
        const picture = await readFor(question, file, 'answer');
        if (at < question.answers.length) question.pictures[at] = picture; // That answer may have been removed by now.
      } catch (error) { notice(error.message); }
    }
    if (!isHere(question)) return;
    changed();
    repaint(question);
  }

  // ---- Top bar ----

  const say = (message) => { announcer.textContent = message; };
  const announcer = h('p', { class: 'visually-hidden', role: 'status' });
  const status = h('span', { class: 'save-status', role: 'status' });
  const title = h('input', { class: 'title-input', 'aria-label': 'Quiz title', value: quiz.title, maxLength: LIMITS.title, placeholder: 'Untitled quiz', oninput: () => { quiz.title = title.value; changed({ typing: true }); } });
  const undoButton = h('button', { class: 'icon-button', title: 'Undo (Ctrl+Z)', 'aria-label': 'Undo', onclick: undo }, glyph('undo'));
  const redoButton = h('button', { class: 'icon-button', title: 'Redo (Ctrl+Y)', 'aria-label': 'Redo', onclick: redo }, glyph('redo'));
  const generate = h('button', {
    class: 'button',
    onclick() {
      record();
      flush();
      const { errors } = checkQuiz(quiz);
      if (!errors.length) { onGenerate(quiz, generate); return; }
      const bad = quiz.questions.findIndex((question) => checkQuestion(question).errors.length);
      if (!quiz.title.trim()) title.focus();
      else if (bad >= 0) { selected = bad; tab = 'question'; paintAll(); rail.children[bad].scrollIntoView({ block: 'nearest' }); } else { tab = 'game'; paintInspector(); }
      notice(errors[0]);
    },
  }, 'Generate code');

  // ---- Question list ----

  const rail = h('ol', { class: 'rail', 'aria-label': 'Questions' });
  const railCount = h('h2', {});
  // Cards are kept and only updated, so pictures in a long list do not flicker.
  const cards = new WeakMap();
  function cardOf(question) {
    if (cards.has(question)) return cards.get(question);
    const place = () => quiz.questions.indexOf(question);
    const number = h('span', { class: 'rail-number' });
    const open = h('button', { class: 'card-open', onclick: () => { record(); selected = place(); tab = 'question'; paintAll(); } });
    const grip = h('button', { class: 'grip', title: 'Drag to reorder, or use the arrow keys' }, gripDots());
    const el = h('li', { class: 'rail-item' }, open, h('div', { class: 'rail-side' }, number, grip), thumbnail(question),
      h('span', { class: 'rail-warning', title: 'This is not finished' }));
    const card = {
      el,
      update() {
        const index = place();
        number.textContent = index + 1;
        open.setAttribute('aria-label', `Edit question ${index + 1}`);
        open.setAttribute('aria-current', String(index === selected));
        grip.setAttribute('aria-label', `Move question ${index + 1}`);
        el.classList.toggle('is-selected', index === selected);
        applyTheme(el, quiz.theme);
      },
    };
    cards.set(question, card);
    return card;
  }
  function paintRail() {
    rail.replaceChildren(...quiz.questions.map((question) => { const card = cardOf(question); card.update(); return card.el; }));
    const slides = quiz.questions.filter(isInfoSlide).length;
    const questions = quiz.questions.length - slides;
    railCount.textContent = [questions && plural(questions, 'question'), slides && plural(slides, 'slide')].filter(Boolean).join(', ');
    paintProblems();
  }
  const updateThumb = (question = current()) => cardOf(question).el.querySelector('.thumb').replaceWith(thumbnail(question));
  function paintProblems() {
    quiz.questions.forEach((question) => cardOf(question).el.classList.toggle('has-problem', checkQuestion(question).errors.length > 0));
    const { errors } = checkQuestion(current());
    problem.classList.toggle('is-hint', !errors.length);
    problem.textContent = errors.length ? errors.join(' ') : current().kind === 'custom' ? 'Click to select, click again to type. Drag to move, pull a corner to resize.' : '';
  }
  sortable(rail, { item: '.rail-item', grip: '.grip', wholeItem: true, onMove: moveQuestion });

  const blocks = BLOCKS.map((block) => {
    const add = (at) => { if (addQuestion(block.make, at ?? undefined) && block.browse) browse(); };
    const tile = h('button', { class: 'block', title: 'Drag into the list, or click to add', onclick: () => add() }, glyph(block.icon), h('span', {}, block.label));
    dragSource(tile, {
      list: rail, item: '.rail-item', extraTarget: () => canvas,
      makeMarker: () => h('li', { class: 'rail-item is-marker' }, h('span', {}, block.label)),
      onDrop: (index) => add(index ?? undefined),
    });
    return tile;
  });
  const pasteTile = h('button', { class: 'block', onclick: openPaste }, glyph('list'), h('span', {}, 'Paste a list'));

  function openPaste() {
    const field = h('textarea', { id: 'bulk', rows: 9, spellcheck: false, placeholder: 'How many bits are in a byte? | 4 | *8 | 16 | 32' });
    const problems = h('ul', { class: 'problems', role: 'alert' });
    const box = openBox('paste-box',
      h('h2', {}, 'Paste a list of questions'),
      h('label', { htmlFor: 'bulk' }, 'One question per line. Separate the answers with | and put a star before the right one.'),
      field, problems,
      h('div', { class: 'row' },
        h('button', { class: 'button quiet', onclick: () => box.close() }, 'Cancel'),
        h('button', {
          class: 'button',
          onclick() {
            const found = parseBulk(field.value);
            const room = LIMITS.questions - quiz.questions.length;
            if (found.questions.length > room) { problems.replaceChildren(h('li', {}, `There is room for ${room} more questions in this quiz.`)); return; }
            if (found.questions.length) {
              // An untouched first question is only a placeholder, so replace it.
              const only = quiz.questions.length === 1 && current();
              if (only && only.kind === 'choice' && !only.text && !only.image && only.answers.every((a) => !a)) quiz.questions.pop();
              quiz.questions.push(...found.questions);
              selected = quiz.questions.length - found.questions.length;
              changed();
              paintAll();
            }
            // Lines with problems stay in the box so they can be fixed.
            field.value = found.problems.map((p) => p.source).join('\n');
            problems.replaceChildren(...found.problems.map((p, i) => h('li', {}, `Line ${i + 1}: ${p.message}`)));
            if (!found.problems.length && found.questions.length) { box.close(); notice(`${plural(found.questions.length, 'question')} added.`); }
          },
        }, 'Add questions')));
    field.focus();
  }

  // ---- Canvas: the question as it will look on the big screen ----

  const canvas = h('div', { class: 'canvas' });
  const tools = h('div', { class: 'slide-tools', role: 'toolbar', 'aria-label': 'Add to the slide', hidden: true });
  const problem = h('p', { class: 'canvas-problem', role: 'status' });
  const centre = h('section', { class: 'builder-centre', 'aria-label': 'Question' }, tools, canvas, problem);
  centre.addEventListener('pointerdown', (event) => { if (event.target === centre) editor?.choose(''); });
  fileDrop(canvas, (file, drop) => {
    if (editor) editor.dropFiles(drop);
    else if (current().kind === 'pictures') fillTiles(current(), drop.files);
    else setPicture(current(), file);
  });

  /** A text box that grows with its text. */
  function growing(props, onText) {
    const field = h('textarea', { rows: 1, spellcheck: true, ...props, oninput: () => { fit(); onText(field.value); }, onkeydown: (event) => { if (event.key === 'Enter') event.preventDefault(); } });
    const fit = () => { field.style.height = 'auto'; field.style.height = `${field.scrollHeight}px`; };
    field.fit = fit;
    return field;
  }
  const questionText = (question) => growing({ class: 'canvas-question', value: question.text, maxLength: LIMITS.question, 'aria-label': 'Question text', placeholder: 'Type your question' },
    (value) => { question.text = value; updateThumb(); changed({ typing: true }); });
  const answerText = (question, index, placeholder) => growing({ value: question.answers[index], maxLength: LIMITS.answer, 'aria-label': `Answer ${LETTERS[index]}`, placeholder },
    (value) => { question.answers[index] = value; updateThumb(); changed({ typing: true }); });
  const answerGrip = (index) => h('button', { class: 'grip', title: 'Drag to reorder, or use the arrow keys', 'aria-label': `Move answer ${LETTERS[index]}` }, gripDots());
  const answerBin = (question, index) => question.answers.length > 2 && h('button', { class: 'tile-remove', title: 'Remove this answer', 'aria-label': `Remove answer ${LETTERS[index]}`, onclick: () => removeAnswer(index) }, glyph('close'));

  function meta(question) {
    const counted = quiz.questions.filter((q) => !isInfoSlide(q));
    return h('p', { class: 'canvas-meta' }, h('span', {}, `Question ${counted.indexOf(question) + 1} of ${counted.length}`), h('span', {}, `${question.timeLimit} seconds`), question.double && h('span', { class: 'double' }, 'Double points'));
  }
  const addAnswer = (question, words) => question.answers.length < LIMITS.answers && h('button', {
    class: 'add-answer',
    onclick() { addSlot(question); changed(); paintCanvas(); updateThumb(); canvas.querySelectorAll('.answer-tile textarea')[question.answers.length - 1].focus(); },
  }, glyph('plus'), words);

  function paintChoice(question) {
    const media = question.image
      ? h('figure', { class: 'canvas-picture' },
        h('img', { src: question.image, alt: 'Picture for this question', referrerPolicy: 'no-referrer' }),
        h('div', { class: 'picture-tools' },
          h('button', { class: 'chip-button', onclick: browse }, 'Replace'),
          h('button', { class: 'chip-button', onclick: () => { question.image = ''; changed(); repaint(question); } }, 'Remove')))
      : h('button', { class: 'picture-drop', onclick: browse }, glyph('picture'), h('span', {}, 'Drop a picture here, or click to choose one'));
    const list = h('ol', { class: 'canvas-answers' }, question.answers.map((_, index) =>
      h('li', { class: `answer-tile tile-edit colour-${index} ${question.correct === index ? 'is-right' : ''}` },
        answerGrip(index), shape(index), answerText(question, index, `Answer ${LETTERS[index]}`), answerBin(question, index),
        rightToggle(index, question, () => markRight(index)))));
    sortable(list, { item: '.answer-tile', grip: '.grip', grid: true, onMove: moveAnswer });
    canvas.replaceChildren(...[meta(question), questionText(question), media, list, addAnswer(question, 'Add an answer')].filter(Boolean));
  }

  /** Photos as answers. Drop one on a tile, or several at once to fill the empty ones. */
  function paintPictureAnswers(question) {
    const list = h('ol', { class: 'canvas-photos', style: { '--count': question.answers.length } }, question.answers.map((_, index) => {
      const picture = question.pictures[index];
      const choose = () => pickFiles((files) => fillTiles(question, files, index), true);
      const tile = h('li', { class: `answer-tile photo-tile colour-${index} ${question.correct === index ? 'is-right' : ''}` },
        h('div', { class: 'photo-area' }, picture
          ? [h('img', { src: picture, alt: `Picture for answer ${LETTERS[index]}`, referrerPolicy: 'no-referrer', class: question.fit === 'contain' ? 'is-whole' : '' }),
            h('div', { class: 'picture-tools' },
              h('button', { class: 'chip-button', 'aria-label': `Replace picture ${LETTERS[index]}`, onclick: choose }, 'Replace'),
              h('button', { class: 'chip-button', 'aria-label': `Remove picture ${LETTERS[index]}`, onclick: () => { question.pictures[index] = ''; changed(); paintCanvas(); updateThumb(); } }, 'Remove'))]
          : h('button', { class: 'photo-drop', 'aria-label': `Add photo ${LETTERS[index]}`, onclick: choose }, glyph('picture'), h('span', {}, 'Drop a photo, or click'))),
        h('div', { class: 'tile-label' }, answerGrip(index), shape(index), answerText(question, index, 'Caption'), answerBin(question, index),
          rightToggle(index, question, () => markRight(index))));
      fileDrop(tile, (file, { files }) => fillTiles(question, files, index));
      return tile;
    }));
    sortable(list, { item: '.answer-tile', grip: '.grip', grid: true, wholeItem: true, onMove: moveAnswer });
    canvas.replaceChildren(...[meta(question), questionText(question), list, addAnswer(question, 'Add a photo')].filter(Boolean));
  }

  function paintCanvas() {
    const question = current();
    const chosen = editor?.chosen; // Stays selected after an undo.
    editor?.close();
    editor = null;
    applyTheme(canvas, quiz.theme);
    canvas.className = `canvas is-${question.kind}`;
    tools.hidden = question.kind !== 'custom';
    setUnit();
    if (question.kind === 'custom') {
      editor = openSlideEditor({
        canvas, tools, question, chosen, theme: quiz.theme, changed, say,
        pickPicture: (use, onData) => pickPicture(question, use, onData),
        readPicture: (file, use) => readFor(question, file, use),
        updateThumb: () => updateThumb(question),
        paintPanel: () => { tab = 'question'; paintInspector(); },
        slideButtons: () => questionButtons(question),
      });
      editor.paint();
    } else {
      (question.kind === 'pictures' ? paintPictureAnswers : paintChoice)(question);
      canvas.querySelectorAll('textarea').forEach((field) => field.fit());
    }
    paintProblems();
  }
  // The canvas is a scale model of the big screen, so its sizes follow its width.
  let width = 0;
  function setUnit() {
    width = canvas.getBoundingClientRect().width;
    canvas.style.setProperty('--u', `${width / 100}px`);
  }
  const resizer = new ResizeObserver(() => {
    if (Math.abs(canvas.getBoundingClientRect().width - width) < 0.5) return;
    setUnit();
    canvas.querySelectorAll('textarea').forEach((field) => field.fit?.());
    editor?.resized();
  });
  resizer.observe(canvas);

  // ---- Options ----

  const inspector = h('div', { class: 'inspector-body', role: 'tabpanel' });
  const tabs = h('div', { class: 'tabs', role: 'tablist' });

  const questionButtons = (question) => h('div', { class: 'field split' },
    h('button', { class: 'button quiet', onclick: () => addQuestion(() => structuredClone(question)) }, glyph('copy'), question.kind === 'custom' ? 'Copy slide' : 'Duplicate'),
    h('button', { class: 'button quiet', onclick: () => removeQuestion(selected) }, glyph('trash'), question.kind === 'custom' ? 'Delete slide' : 'Delete'));

  /** Switches between words and pictures as answers. Nothing is thrown away, so switching back works. */
  function setKind(kind) {
    const question = current();
    question.kind = kind;
    question.fit ??= 'cover';
    question.pictures ??= question.answers.map(() => '');
    changed();
    repaint(question);
  }

  function customiseQuestion() {
    quiz.questions[selected] = customise(current());
    changed();
    paintAll();
    notice('Now a custom slide. Everything on it can be moved, changed or removed.', { label: 'Undo', run: undo });
  }

  const panels = {
    question() {
      if (editor) return editor.panel();
      const question = current();
      const withPictures = question.kind === 'pictures';
      const address = h('input', { type: 'url', id: 'picture-address', value: question.image.startsWith('data:') ? '' : question.image, maxLength: LIMITS.imageUrl, placeholder: 'https://', onchange: () => { question.image = address.value.trim(); changed(); paintCanvas(); updateThumb(); } });
      return [
        segmented('Time to answer', 'time', TIME_LIMITS.map((s) => [s, `${s}s`]), question.timeLimit, (s) => { question.timeLimit = s; changed(); paintCanvas(); }),
        segmented('Points', 'points', [[false, 'Standard'], [true, 'Double']], question.double, (d) => { question.double = d; changed(); paintCanvas(); }),
        segmented('Answers', 'kind', [['choice', 'Words'], ['pictures', 'Pictures']], question.kind, setKind),
        withPictures && segmented('Photos', 'fit', [['cover', 'Fill the tile'], ['contain', 'Whole photo']], question.fit, (fit) => { question.fit = fit; changed(); paintCanvas(); }),
        !withPictures && h('div', { class: 'field' }, h('label', { htmlFor: 'picture-address' }, 'Picture'),
          h('button', { class: 'button quiet wide', onclick: browse }, glyph('picture'), question.image ? 'Replace picture' : 'Choose a picture'),
          h('label', { class: 'sub', htmlFor: 'picture-address' }, 'Or use a web address'), address),
        h('div', { class: 'field' }, h('button', { class: 'button quiet wide', onclick: customiseQuestion }, glyph('canvas'), 'Customise freely'),
          h('p', { class: 'sub' }, 'Turns this into a slide where you can move, change or remove everything.')),
        questionButtons(question),
      ].filter(Boolean);
    },
    design() {
      const { theme } = quiz;
      const accent = h('input', {
        type: 'color', id: 'accent', value: theme.accent || THEME_ACCENTS[theme.preset],
        oninput: () => { theme.accent = accent.value; changed({ typing: true }); applyTheme(canvas, theme); quiz.questions.forEach((question) => applyTheme(cardOf(question).el, theme)); reset.hidden = false; },
      });
      const reset = h('button', { class: 'link', hidden: !theme.accent, onclick: () => { theme.accent = ''; changed(); paintAll(); } }, 'Use the theme colour');
      return [
        h('fieldset', { class: 'field' }, h('legend', {}, 'Theme'),
          h('div', { class: 'themes' }, THEMES.map((preset) => h('label', { class: 'theme-card' },
            h('input', { type: 'radio', name: 'theme', value: preset, checked: theme.preset === preset, onchange: () => { theme.preset = preset; changed(); paintAll(); } }),
            h('span', { class: 'theme-swatch', 'data-theme': preset }, h('b', {}, 'Aa'), h('i')), h('span', {}, THEME_NAMES[preset]))))),
        h('div', { class: 'field' }, h('label', { htmlFor: 'accent' }, 'Accent colour'), h('div', { class: 'accent-row' }, accent, reset),
          h('p', { class: 'sub' }, 'Used for the countdown, progress lines and stage light, on the big screen and on phones.')),
      ];
    },
    game() {
      const { settings } = quiz;
      const set = (key) => (value) => { settings[key] = value; changed(); };
      let ownCode = Boolean(settings.code);
      const code = h('input', { id: 'own-code', inputMode: 'numeric', value: settings.code, maxLength: 7, placeholder: '6 digits', oninput: () => { settings.code = code.value.replace(/\D/g, '').slice(0, 6); changed({ typing: true }); codeHint(); } });
      const hint = h('p', { class: 'sub' });
      const codeHint = () => {
        hint.textContent = !ownCode ? 'A new code is made each time you generate one.'
          : settings.code.length === 6 ? 'The code and QR code stay the same every time you run this quiz.' : 'Enter exactly 6 digits.';
      };
      codeHint();
      code.hidden = !ownCode;
      const welcome = h('input', { id: 'welcome', value: settings.welcome, maxLength: LIMITS.welcome, placeholder: 'Welcome to the team offsite', oninput: () => { settings.welcome = welcome.value; changed({ typing: true }); } });
      return [
        h('div', { class: 'field' },
          segmented('Game code', 'code-kind', [[false, 'Random'], [true, 'My own']], ownCode, (own) => { ownCode = own; code.hidden = !own; if (!own) { settings.code = ''; code.value = ''; } changed(); codeHint(); if (own) code.focus(); }),
          h('label', { class: 'visually-hidden', htmlFor: 'own-code' }, 'Your own game code'), code, hint),
        h('div', { class: 'field' }, h('label', { htmlFor: 'welcome' }, 'Welcome line'), welcome, h('p', { class: 'sub' }, 'Shown in the lobby while people join.')),
        segmented('Reading time before answers', 'reading', READING_TIMES.map((s) => [s, `${s}s`]), settings.readingSeconds, set('readingSeconds')),
        h('div', { class: 'field toggles' },
          toggle('Leaderboard after each question', null, settings.leaderboard, set('leaderboard')),
          toggle('Shuffle questions', 'A new order each game. Slides without answers stay where they are.', settings.shuffleQuestions, set('shuffleQuestions')),
          toggle('Shuffle answers', 'Avoid with answers like "All of these"', settings.shuffleAnswers, set('shuffleAnswers'))),
      ];
    },
  };
  function paintInspector() {
    tabs.replaceChildren(...[['question', current().kind === 'custom' ? 'Slide' : 'Question'], ['design', 'Design'], ['game', 'Game']].map(([id, label]) =>
      h('button', { role: 'tab', 'aria-selected': String(tab === id), onclick: () => { tab = id; paintInspector(); tabs.querySelector('[aria-selected=true]').focus(); } }, label)));
    inspector.replaceChildren(...panels[tab]());
  }

  // ---- Putting it together ----

  function paintAll() { paintRail(); paintCanvas(); paintInspector(); }

  root.className = 'builder';
  root.replaceChildren(
    h('header', { class: 'builder-bar' },
      h('button', { class: 'icon-button', title: 'Back to all quizzes', 'aria-label': 'Back to all quizzes', onclick: () => { close(); onExit(); } }, glyph('back')),
      title, status, h('div', { class: 'button-group' }, undoButton, redoButton), generate),
    h('aside', { class: 'builder-left' },
      h('section', { class: 'blocks' }, h('h2', {}, 'Add a question'), h('div', { class: 'block-grid' }, blocks, pasteTile)),
      h('section', { class: 'rail-section' }, railCount, rail)),
    centre,
    h('aside', { class: 'builder-right' }, tabs, inspector),
    picker, announcer);
  paintAll();
  paintHistory();
  paintStatus();

  function keys(event) {
    if (document.querySelector('dialog[open]')) return;
    const key = event.key.toLowerCase();
    const command = event.ctrlKey || event.metaKey;
    if (command && key === 'z' && !event.shiftKey) undo();
    else if (command && (key === 'y' || key === 'z')) redo();
    else if (!editor?.key(event)) return;
    event.preventDefault();
  }
  const listeners = [[document, 'keydown', keys], [document, 'copy', (event) => editor?.copy(event)], [document, 'paste', (event) => editor?.paste(event)], [window, 'pagehide', flush]];
  for (const [target, name, fn] of listeners) target.addEventListener(name, fn);

  function close() {
    record();
    flush();
    resizer.disconnect();
    for (const [target, name, fn] of listeners) target.removeEventListener(name, fn);
  }
  return { quiz, close, refresh: paintInspector, paintStatus, showOutside };
}
