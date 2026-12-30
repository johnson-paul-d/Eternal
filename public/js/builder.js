// The quiz builder: question list on the left, the question itself in the middle, options on the right.
import { dragSource, fileDrop, sortable } from './drag.js';
import { readPicture } from './images.js';
import { LIMITS, READING_TIMES, THEMES, TIME_LIMITS, checkQuestion, checkQuiz, newQuestion, parseBulk } from './quiz-format.js';
import { getQuiz, saveQuizzes } from './quizzes.js';
import { applyTheme, confirmBox, glyph, gripDots, h, notice, openBox, plural, shape, shapeName } from './ui.js';

const LETTERS = ['A', 'B', 'C', 'D'];
const THEME_NAMES = { onyx: 'Onyx', porcelain: 'Porcelain', midnight: 'Midnight', evergreen: 'Evergreen', bordeaux: 'Bordeaux' };
const THEME_ACCENTS = { onyx: '#e4e4e8', porcelain: '#17181c', midnight: '#8fb1ff', evergreen: '#7fd6b0', bordeaux: '#f2a0b4' };

const BLOCKS = [
  { id: 'choice', icon: 'grid', label: 'Multiple choice', make: () => newQuestion() },
  { id: 'truefalse', icon: 'half', label: 'True or false', make: () => ({ ...newQuestion(), answers: ['True', 'False'] }) },
  { id: 'picture', icon: 'picture', label: 'Picture', make: () => newQuestion(), then: 'browse' },
];

/** A small picture of a question, used in the question list and on the quiz cards. */
export function thumbnail(question) {
  return h('div', { class: 'thumb' },
    question?.image && h('img', { src: question.image, alt: '', referrerPolicy: 'no-referrer', onerror: (event) => event.target.remove() }),
    h('p', {}, question?.text || 'New question'),
    h('div', { class: 'thumb-answers' }, (question?.answers ?? ['', '']).map((_, i) => h('i', { class: `colour-${i}` }))));
}

/** Opens the builder in `root`. Every change is saved straight away. Returns { close, refresh }. */
export function openBuilder({ root, quizId, onExit, onGenerate }) {
  const quiz = getQuiz(quizId);
  for (const question of quiz.questions) while (question.answers.length < 2) question.answers.push('');
  if (!quiz.questions.length) quiz.questions.push(newQuestion());
  let selected = 0;
  let tab = 'question';
  const current = () => quiz.questions[selected];

  // ---- Saving and undo ----

  // Pictures are large, so history keeps each one once and refers to it by number.
  const pictures = [];
  const pack = (key, value) => {
    if (key !== 'image' || !value.startsWith('data:')) return value;
    if (!pictures.includes(value)) pictures.push(value);
    return `#${pictures.indexOf(value)}`;
  };
  const unpack = (key, value) => (key === 'image' && value.startsWith('#') ? pictures[Number(value.slice(1))] : value);
  const snapshot = () => JSON.stringify({ title: quiz.title, questions: quiz.questions, theme: quiz.theme, settings: quiz.settings }, pack);
  let present = snapshot();
  const past = [];
  const future = [];
  let recordTimer;
  let saveTimer;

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
  function flush() {
    clearTimeout(saveTimer);
    const ok = saveQuizzes();
    status.textContent = ok ? 'Saved in this browser' : 'This browser is out of space. Export the quiz, or remove some pictures.';
    status.classList.toggle('is-bad', !ok);
  }
  /** Call after any change. Typing is grouped, so one undo steps back a phrase rather than a letter. */
  function changed({ typing = false } = {}) {
    status.textContent = 'Saving';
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
    flush();
    paintAll();
    paintHistory();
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
    say(`Question moved to position ${to + 1} of ${quiz.questions.length}.`);
    if (keyboard) rail.children[to].querySelector('.grip').focus();
  }
  function removeQuestion(index) {
    if (quiz.questions.length === 1) { notice('A quiz needs at least one question.'); return; }
    quiz.questions.splice(index, 1);
    if (selected >= index && selected > 0) selected -= 1;
    changed();
    paintAll();
    notice('Question deleted.', { label: 'Undo', run: undo });
  }
  function moveAnswer(from, to, { keyboard } = {}) {
    const question = current();
    const right = question.answers.map((_, i) => i === question.correct);
    question.answers.splice(to, 0, ...question.answers.splice(from, 1));
    right.splice(to, 0, ...right.splice(from, 1));
    question.correct = right.indexOf(true);
    changed();
    paintCanvas();
    paintRail();
    say(`Answer moved to position ${LETTERS[to]}.`);
    if (keyboard) canvas.querySelectorAll('.tile-edit .grip')[to].focus();
  }
  async function setPicture(file) {
    try {
      const data = await readPicture(file);
      current().image = data;
      changed();
      paintAll();
    } catch (error) { notice(error.message); }
  }
  const picker = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => { if (picker.files[0]) setPicture(picker.files[0]); picker.value = ''; } });
  const browse = () => picker.click();

  // ---- Top bar ----

  const say = (message) => { announcer.textContent = message; };
  const announcer = h('p', { class: 'visually-hidden', role: 'status' });
  const status = h('span', { class: 'save-status', role: 'status' }, 'Saved in this browser');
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
      else if (bad >= 0) { selected = bad; tab = 'question'; paintAll(); } else { tab = 'game'; paintInspector(); }
      notice(errors[0]);
    },
  }, 'Generate code');

  // ---- Question list ----

  const rail = h('ol', { class: 'rail', 'aria-label': 'Questions' });
  const railCount = h('h2', {});
  function railCard(question, index) {
    return h('li', { class: `rail-item ${index === selected ? 'is-selected' : ''}`, 'data-theme': quiz.theme.preset },
      h('button', { class: 'card-open', 'aria-label': `Edit question ${index + 1}`, 'aria-current': index === selected ? 'true' : null, onclick: () => { record(); selected = index; if (tab !== 'question') tab = 'question'; paintAll(); } }),
      h('div', { class: 'rail-side' }, h('span', { class: 'rail-number' }, String(index + 1)),
        h('button', { class: 'grip', title: 'Drag to reorder, or use the arrow keys', 'aria-label': `Move question ${index + 1}` }, gripDots())),
      thumbnail(question),
      h('span', { class: 'rail-warning', title: 'This question is not finished' }));
  }
  function paintRail() {
    rail.replaceChildren(...quiz.questions.map(railCard));
    railCount.textContent = plural(quiz.questions.length, 'question');
    paintProblems();
  }
  function paintProblems() {
    quiz.questions.forEach((question, index) => rail.children[index]?.classList.toggle('has-problem', checkQuestion(question).errors.length > 0));
    const { errors } = checkQuestion(current());
    problem.textContent = errors.join(' ');
  }
  sortable(rail, { item: '.rail-item', grip: '.grip', wholeItem: true, onMove: moveQuestion });

  const blocks = BLOCKS.map((block) => {
    const add = (at) => { if (addQuestion(block.make, at ?? undefined) && block.then === 'browse') browse(); };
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
              const blank = quiz.questions.length === 1 && !current().text && current().answers.every((a) => !a);
              if (blank) quiz.questions.pop();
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
  const problem = h('p', { class: 'canvas-problem', role: 'status' });
  fileDrop(canvas, setPicture);

  /** A text box that grows with its text. */
  function growing(props, onText) {
    const field = h('textarea', { rows: 1, spellcheck: true, ...props, oninput: () => { fit(); onText(field.value); }, onkeydown: (event) => { if (event.key === 'Enter') event.preventDefault(); } });
    const fit = () => { field.style.height = 'auto'; field.style.height = `${field.scrollHeight}px`; };
    field.fit = fit;
    return field;
  }
  const updateThumb = () => rail.children[selected]?.querySelector('.thumb')?.replaceWith(thumbnail(current()));

  let answerList;
  function paintCanvas() {
    const question = current();
    applyTheme(canvas, quiz.theme);
    const text = growing({ class: 'canvas-question', value: question.text, maxLength: LIMITS.question, 'aria-label': 'Question text', placeholder: 'Type your question' },
      (value) => { question.text = value; updateThumb(); changed({ typing: true }); });

    const media = question.image
      ? h('figure', { class: 'canvas-picture' },
        h('img', { src: question.image, alt: 'Picture for this question', referrerPolicy: 'no-referrer' }),
        h('div', { class: 'picture-tools' },
          h('button', { class: 'chip-button', onclick: browse }, 'Replace'),
          h('button', { class: 'chip-button', onclick: () => { question.image = ''; changed(); paintAll(); } }, 'Remove')))
      : h('button', { class: 'picture-drop', onclick: browse }, glyph('picture'), h('span', {}, 'Drop a picture here, or click to choose one'));

    answerList = h('ol', { class: 'canvas-answers' }, question.answers.map((answer, index) => {
      const field = growing({ value: answer, maxLength: LIMITS.answer, 'aria-label': `Answer ${LETTERS[index]}`, placeholder: `Answer ${LETTERS[index]}` },
        (value) => { question.answers[index] = value; updateThumb(); changed({ typing: true }); });
      const isRight = question.correct === index;
      return h('li', { class: `tile-edit colour-${index} ${isRight ? 'is-right' : ''}` },
        h('button', { class: 'grip', title: 'Drag to reorder, or use the arrow keys', 'aria-label': `Move answer ${LETTERS[index]}` }, gripDots()),
        shape(index), field,
        question.answers.length > 2 && h('button', {
          class: 'tile-remove', title: 'Remove this answer', 'aria-label': `Remove answer ${LETTERS[index]}`,
          onclick() {
            question.answers.splice(index, 1);
            if (question.correct === index) question.correct = -1;
            else if (question.correct > index) question.correct -= 1;
            changed();
            paintCanvas();
            updateThumb();
          },
        }, glyph('close')),
        h('button', {
          class: 'right-toggle', 'aria-pressed': String(isRight), title: isRight ? 'This is the right answer' : 'Mark as the right answer', 'aria-label': `Answer ${LETTERS[index]} (${shapeName(index)}) is right`,
          onclick() { question.correct = index; changed(); paintCanvas(); canvas.querySelectorAll('.right-toggle')[index].focus(); },
        }, glyph('check')));
    }));
    sortable(answerList, { item: '.tile-edit', grip: '.grip', grid: true, onMove: moveAnswer });

    canvas.replaceChildren(...[
      h('p', { class: 'canvas-meta' }, h('span', {}, `Question ${selected + 1} of ${quiz.questions.length}`), h('span', {}, `${question.timeLimit} seconds`), question.double && h('span', { class: 'double' }, 'Double points')),
      text, media, answerList,
      question.answers.length < 4 && h('button', { class: 'add-answer', onclick: () => { question.answers.push(''); changed(); paintCanvas(); updateThumb(); canvas.querySelectorAll('.tile-edit textarea')[question.answers.length - 1].focus(); } }, glyph('plus'), 'Add an answer')].filter(Boolean));
    canvas.querySelectorAll('textarea').forEach((field) => field.fit());
    paintProblems();
  }
  // The canvas is a scale model of the big screen, so its sizes follow its width.
  const resizer = new ResizeObserver(([entry]) => {
    canvas.style.setProperty('--u', `${entry.contentRect.width / 100}px`);
    canvas.querySelectorAll('textarea').forEach((field) => field.fit?.());
  });
  resizer.observe(canvas);

  // ---- Options ----

  const inspector = h('div', { class: 'inspector-body', role: 'tabpanel' });
  const tabs = h('div', { class: 'tabs', role: 'tablist' });

  /** A row of options where one is chosen. */
  function segmented(label, name, options, value, onPick) {
    return h('fieldset', { class: 'field' }, h('legend', {}, label),
      h('div', { class: 'segments' }, options.map(([key, words]) => h('label', {},
        h('input', { type: 'radio', name, value: String(key), checked: key === value, onchange: () => onPick(key) }), h('span', {}, words)))));
  }
  function toggle(label, hint, value, onChange) {
    const box = h('input', { type: 'checkbox', role: 'switch', checked: value, onchange: () => onChange(box.checked) });
    return h('label', { class: 'toggle' }, h('span', {}, label, hint && h('small', {}, hint)), box);
  }

  const panels = {
    question() {
      const question = current();
      const address = h('input', { type: 'url', value: question.image.startsWith('data:') ? '' : question.image, maxLength: LIMITS.imageUrl, placeholder: 'https://', onchange: () => { question.image = address.value.trim(); changed(); paintCanvas(); updateThumb(); } });
      return [
        segmented('Time to answer', 'time', TIME_LIMITS.map((s) => [s, `${s}s`]), question.timeLimit, (s) => { question.timeLimit = s; changed(); paintCanvas(); }),
        segmented('Points', 'points', [[false, 'Standard'], [true, 'Double']], question.double, (d) => { question.double = d; changed(); paintCanvas(); }),
        h('div', { class: 'field' }, h('label', { htmlFor: 'picture-address' }, 'Picture'),
          h('button', { class: 'button quiet wide', onclick: browse }, glyph('picture'), question.image ? 'Replace picture' : 'Choose a picture'),
          h('label', { class: 'sub', htmlFor: 'picture-address' }, 'Or use a web address'), Object.assign(address, { id: 'picture-address' })),
        h('div', { class: 'field split' },
          h('button', { class: 'button quiet', onclick: () => addQuestion(() => structuredClone(question)) }, glyph('copy'), 'Duplicate'),
          h('button', { class: 'button quiet', onclick: () => removeQuestion(selected) }, glyph('trash'), 'Delete')),
      ];
    },
    design() {
      const { theme } = quiz;
      const accent = h('input', { type: 'color', id: 'accent', value: theme.accent || THEME_ACCENTS[theme.preset], oninput: () => { theme.accent = accent.value; changed({ typing: true }); applyTheme(canvas, theme); reset.hidden = false; } });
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
          toggle('Shuffle questions', 'A new order each game', settings.shuffleQuestions, set('shuffleQuestions')),
          toggle('Shuffle answers', 'Avoid with answers like "All of these"', settings.shuffleAnswers, set('shuffleAnswers'))),
      ];
    },
  };
  function paintInspector() {
    tabs.replaceChildren(...[['question', 'Question'], ['design', 'Design'], ['game', 'Game']].map(([id, label]) =>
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
    h('section', { class: 'builder-centre', 'aria-label': 'Question' }, canvas, problem),
    h('aside', { class: 'builder-right' }, tabs, inspector),
    picker, announcer);
  paintAll();
  paintHistory();

  function keys(event) {
    if (document.querySelector('dialog[open]') || !(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key === 'z' && !event.shiftKey) { event.preventDefault(); undo(); }
    if (key === 'y' || (key === 'z' && event.shiftKey)) { event.preventDefault(); redo(); }
  }
  document.addEventListener('keydown', keys);
  addEventListener('pagehide', flush);

  function close() {
    record();
    flush();
    resizer.disconnect();
    document.removeEventListener('keydown', keys);
    removeEventListener('pagehide', flush);
  }
  return { close, refresh: paintInspector };
}
