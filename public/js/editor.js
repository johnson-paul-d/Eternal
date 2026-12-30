import { LIMITS, TIME_LIMITS, checkQuestion, newQuestion, parseBulk } from './quiz-format.js';
import { getQuiz, saveQuizzes } from './quizzes.js';
import { confirmBox, h, notice, plural, shape, shapeName } from './ui.js';

const LETTERS = ['A', 'B', 'C', 'D'];

/** Opens the quiz editor inside `root`. Every change is saved straight away. */
export function openEditor({ root, quizId, onDone }) {
  const quiz = getQuiz(quizId);
  // Always four slots on screen. Empty ones are dropped when the game starts.
  for (const question of quiz.questions) while (question.answers.length < 4) question.answers.push('');

  const saved = h('span', { class: 'saved', role: 'status' }, 'All changes saved in this browser');
  const save = () => {
    const ok = saveQuizzes();
    saved.textContent = ok ? 'All changes saved in this browser' : 'This browser is blocking saving. Export the quiz to keep it.';
    count.textContent = plural(quiz.questions.length, 'question');
  };

  const count = h('span', { class: 'count' });
  const list = h('ol', { class: 'question-list' });
  const title = h('input', {
    id: 'quiz-title', value: quiz.title, maxLength: LIMITS.title, placeholder: 'Quiz title',
    oninput: () => { quiz.title = title.value; save(); },
  });

  const bulk = h('textarea', { id: 'bulk', rows: 6, spellcheck: false, placeholder: 'How many bits are in a byte? | 4 | *8 | 16 | 32' });
  const bulkProblems = h('ul', { class: 'problems', role: 'alert' });
  function addBulk() {
    const { questions, problems } = parseBulk(bulk.value);
    const room = LIMITS.questions - quiz.questions.length;
    if (questions.length > room) { bulkProblems.replaceChildren(h('li', {}, `A quiz can have ${LIMITS.questions} questions. There is room for ${room} more.`)); return; }
    for (const question of questions) {
      while (question.answers.length < 4) question.answers.push('');
      quiz.questions.push(question);
    }
    if (questions.length) { save(); drawList(); notice(`${plural(questions.length, 'question')} added`); }
    // Lines with problems stay in the box so they can be fixed.
    bulk.value = problems.map((p) => p.source).join('\n');
    bulkProblems.replaceChildren(...problems.map((p, i) => h('li', {}, `Line ${i + 1}: ${p.message}`)));
  }

  function drawList(focus) {
    list.replaceChildren(...quiz.questions.map(questionCard));
    if (focus) list.children[focus.index]?.querySelector(focus.selector)?.focus();
  }

  function move(index, by) {
    const [question] = quiz.questions.splice(index, 1);
    quiz.questions.splice(index + by, 0, question);
    save();
    const selector = by < 0 ? '.move-up' : '.move-down';
    drawList({ index: index + by, selector: `${selector}:not(:disabled), .move-up:not(:disabled), .move-down` });
  }

  function questionCard(question, index) {
    const label = `Question ${index + 1}`;
    const hint = h('p', { class: 'hint', role: 'status' });
    const changed = () => { save(); check(); };
    const check = () => { hint.textContent = checkQuestion(question).errors.join(' '); };
    check();
    const text = h('textarea', {
      class: 'question-text', rows: 2, value: question.text, maxLength: LIMITS.question, 'aria-label': `${label} text`, placeholder: 'Type the question',
      oninput: () => { question.text = text.value; changed(); },
    });
    const answers = LETTERS.map((letter, slot) => {
      const input = h('input', {
        value: question.answers[slot], maxLength: LIMITS.answer, 'aria-label': `${label} answer ${letter}`,
        placeholder: slot < 2 ? `Answer ${letter}` : `Answer ${letter} (optional)`,
        oninput: () => { question.answers[slot] = input.value; changed(); },
      });
      const radio = h('input', {
        type: 'radio', name: `right-${index}`, checked: question.correct === slot, 'aria-label': `Answer ${letter} (${shapeName(slot)}) is right`,
        onchange: () => { question.correct = slot; changed(); },
      });
      return h('div', { class: `answer-slot colour-${slot}` }, h('span', { class: 'swatch slab' }, shape(slot)), input, h('label', { class: 'right-mark' }, radio, 'Right'));
    });
    const time = h('select', { onchange: () => { question.timeLimit = Number(time.value); changed(); } },
      TIME_LIMITS.map((seconds) => h('option', { value: String(seconds), selected: seconds === question.timeLimit }, `${seconds} seconds`)));
    const double = h('input', { type: 'checkbox', checked: question.double, onchange: () => { question.double = double.checked; changed(); } });
    const image = h('input', {
      type: 'url', value: question.image, maxLength: LIMITS.imageUrl, placeholder: 'https://',
      oninput: () => { question.image = image.value; changed(); },
    });
    return h('li', { class: 'question-card' },
      h('div', { class: 'card-head' },
        h('h2', {}, label),
        h('button', { class: 'tool move-up', disabled: index === 0, 'aria-label': `Move ${label} up`, onclick: () => move(index, -1) }, 'Move up'),
        h('button', { class: 'tool move-down', disabled: index === quiz.questions.length - 1, 'aria-label': `Move ${label} down`, onclick: () => move(index, 1) }, 'Move down'),
        h('button', {
          class: 'tool', 'aria-label': `Delete ${label}`,
          onclick: async () => {
            if (question.text.trim() && !(await confirmBox(`Delete "${question.text.trim()}"?`, 'Delete'))) return;
            quiz.questions.splice(index, 1);
            save();
            drawList();
          },
        }, 'Delete')),
      text,
      h('div', { class: 'answer-slots' }, answers),
      h('div', { class: 'settings' },
        h('label', {}, 'Time limit', time),
        h('label', { class: 'check' }, double, 'Double points'),
        h('label', { class: 'grow' }, 'Image address (optional)', image)),
      hint);
  }

  root.className = 'desk';
  root.replaceChildren(
    h('div', { class: 'desk-head glass' },
      h('div', { class: 'grow' }, h('label', { htmlFor: 'quiz-title' }, 'Quiz title'), title),
      h('button', { class: 'button', onclick: onDone }, 'Done')),
    h('p', { class: 'desk-note' }, count, saved),
    list,
    h('button', {
      class: 'button add-question',
      onclick: () => {
        if (quiz.questions.length >= LIMITS.questions) { notice(`A quiz can have ${LIMITS.questions} questions.`); return; }
        quiz.questions.push(newQuestion());
        save();
        drawList({ index: quiz.questions.length - 1, selector: '.question-text' });
      },
    }, 'Add question'),
    h('section', { class: 'bulk' },
      h('h2', {}, 'Paste several questions'),
      h('label', { htmlFor: 'bulk' }, 'One question per line. Separate the answers with | and put a star before the right one.'),
      bulk, bulkProblems,
      h('button', { class: 'button quiet', onclick: addBulk }, 'Add these questions')));
  save();
  drawList();
}
