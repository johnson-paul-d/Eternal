// Quiz rules shared by the server and the browser editor: limits, validation and bulk paste.

export const TIME_LIMITS = [10, 20, 30, 60];
export const READING_TIMES = [3, 4, 6, 8, 10];
export const THEMES = ['onyx', 'porcelain', 'midnight', 'evergreen', 'bordeaux'];
/** choice: words as answers. pictures: photos as answers. custom: a slide where everything is placed by hand. */
export const KINDS = ['choice', 'pictures', 'custom'];
/** Custom slides are measured in these units, so they look the same on every screen. */
export const SLIDE = { width: 100, height: 50 };
export const LIMITS = {
  title: 80, question: 200, answer: 80, answers: 4, questions: 100, welcome: 90, slideText: 600, elements: 40,
  imageUrl: 1000, imageData: 700_000, allImages: 30_000_000,
};

export const defaultTheme = () => ({ preset: 'onyx', accent: '' }); // No accent means the theme's own.
export const defaultSettings = () => ({ code: '', welcome: '', readingSeconds: 4, leaderboard: true, shuffleQuestions: false, shuffleAnswers: false });

const text = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');
const colour = (value) => (/^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : '');
const oneOf = (value, options) => (options.includes(value) ? value : options[0]);
const within = (value, low, high, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(high, Math.max(low, Math.round(n * 100) / 100)) : fallback;
};

export function newQuestion(kind = 'choice') {
  const question = { kind, text: '', answers: ['', '', '', ''], correct: 0, timeLimit: 20, double: false, image: '' };
  if (kind === 'pictures') Object.assign(question, { pictures: ['', '', '', ''], fit: 'cover' });
  if (kind === 'custom') {
    Object.assign(question, { answers: [], correct: -1, pictures: [], colours: [], fit: 'cover', phoneText: '', elements: [], background: { colour: '', image: '', dim: 35 } });
  }
  return question;
}

/** A custom slide without answers only shows something. It is not a question and nobody scores. */
export const isInfoSlide = (question) => question.kind === 'custom' && question.answers.length === 0;

/** The words phones show for a custom slide, unless the host wrote their own: the largest text on it. */
export function slideHeading(elements) {
  const [largest] = elements.filter((item) => item.type === 'text' && item.text.trim()).sort((a, b) => b.size - a.size || a.y - b.y);
  return largest ? text(largest.text).slice(0, LIMITS.question) : '';
}

// ---- Checking one question -----------------------------------------------------------------------

/**
 * Checks one question. Returns { question, errors }: a cleaned copy and a list of plain-English problems.
 * With `draft`, empty answers stay where they are, so an unfinished question can be saved as it is.
 */
export function checkQuestion(raw, { draft = false } = {}) {
  const errors = [];
  const source = raw && typeof raw === 'object' ? raw : {};
  const kind = oneOf(source.kind, KINDS);
  const question = {
    kind,
    text: text(source.text),
    answers: [],
    correct: -1,
    timeLimit: source.timeLimit === undefined ? 20 : Number(source.timeLimit),
    double: source.double === true,
    image: kind === 'choice' ? text(source.image) : '',
  };
  if (kind !== 'choice') Object.assign(question, { pictures: [], fit: oneOf(source.fit, ['cover', 'contain']) });

  if (kind === 'custom') {
    readSlide(source, question, errors);
  } else {
    if (!question.text) errors.push('Write the question.');
    readAnswers(source, question, (words, picture) => draft || words || picture);
  }
  if (question.text.length > LIMITS.question) errors.push(`Shorten the question to ${LIMITS.question} characters.`);
  if (!isInfoSlide(question)) checkAnswers(source, question, errors);
  if (!TIME_LIMITS.includes(question.timeLimit)) errors.push('Set the time limit to 10, 20, 30 or 60 seconds.');
  if (imagesIn(question).some((image) => !isImageUrl(image))) errors.push('Use a picture file, or an address that starts with https://');
  return { question, errors };
}

/** Copies the answers that `keep` allows. Others are dropped, so the right answer's position has to follow along. */
function readAnswers(source, question, keep) {
  const words = Array.isArray(source.answers) ? source.answers : [];
  const pictures = question.pictures && Array.isArray(source.pictures) ? source.pictures : [];
  const moved = new Map(); // old position -> new position
  for (let i = 0; i < Math.max(words.length, pictures.length); i++) {
    const [answer, picture] = [text(words[i]), text(pictures[i])];
    if (!keep(answer, picture, i)) continue;
    moved.set(i, question.answers.length);
    question.answers.push(answer);
    question.pictures?.push(picture);
  }
  question.correct = moved.get(source.correct) ?? -1;
  return moved;
}

function checkAnswers(source, question, errors) {
  const { kind, answers, pictures = [] } = question;
  if (answers.length < 2) errors.push({ choice: 'Add at least 2 answers.', pictures: 'Add at least 2 pictures.', custom: 'Add one more answer, or remove the one you have.' }[kind]);
  if (answers.length > LIMITS.answers) errors.push(`Use no more than ${LIMITS.answers} answers.`);
  if (answers.some((a) => a.length > LIMITS.answer)) errors.push(`Shorten each answer to ${LIMITS.answer} characters.`);
  const named = answers.filter(Boolean).map((a) => a.toLowerCase());
  if (new Set(named).size !== named.length) errors.push('Two answers are the same.');
  if (kind === 'pictures' && pictures.some((picture) => !picture)) errors.push('Add a picture to every answer.');
  if (kind === 'custom' && answers.some((answer, i) => !answer && !pictures[i])) errors.push('Write something in every answer, or remove it.');
  if (question.correct === -1 && answers.length > 1) {
    const marked = Number.isInteger(source.correct) && source.correct >= 0 && source.correct < (source.answers?.length ?? 0);
    errors.push(marked ? 'The answer marked as right is empty.' : 'Mark which answer is right.');
  }
}

/** Every picture a question uses, wherever it sits. */
export const imagesIn = ({ image, pictures = [], elements = [], background }) =>
  [image, ...pictures, ...elements.map((item) => item.image), background?.image].filter(Boolean);

/** A copy of a question with every picture replaced by what `change` returns for it. */
export function mapImages(question, change) {
  const swap = (image) => (image ? change(image) : image);
  const copy = { ...question, image: swap(question.image) };
  if (question.pictures) copy.pictures = question.pictures.map(swap);
  if (question.elements) copy.elements = question.elements.map((item) => (item.image ? { ...item, image: swap(item.image) } : item));
  if (question.background) copy.background = { ...question.background, image: swap(question.background.image) };
  return copy;
}

// ---- Custom slides -------------------------------------------------------------------------------

/** Reads one thing on a slide, keeping only known settings with sensible values. Slides can come from imported files. */
export function readElement(raw) {
  const box = {
    id: typeof raw?.id === 'string' && /^[a-z0-9]{1,16}$/.test(raw.id) ? raw.id : '',
    x: within(raw?.x, -SLIDE.width, SLIDE.width, 10),
    y: within(raw?.y, -SLIDE.height, SLIDE.height, 10),
    w: within(raw?.w, 0.5, SLIDE.width * 2, 20),
    h: within(raw?.h, 0.1, SLIDE.height * 2, 10),
  };
  const turn = within(raw?.turn, -180, 180, 0);
  const round = within(raw?.round, 0, 50, 0);
  const opacity = within(raw?.opacity, 5, 100, 100);
  switch (raw?.type) {
    case 'text': return {
      ...box, type: 'text', turn, round,
      text: typeof raw.text === 'string' ? raw.text.replace(/\r\n?/g, '\n').trimEnd().slice(0, LIMITS.slideText) : '',
      size: within(raw.size, 0.8, 20, 2.4),
      weight: oneOf(raw.weight, [400, 600, 700]),
      align: oneOf(raw.align, ['left', 'center', 'right']),
      font: oneOf(raw.font, ['modern', 'classic', 'condensed']),
      colour: colour(raw.colour),
      fill: colour(raw.fill),
    };
    case 'picture': return { ...box, type: 'picture', turn, round, opacity, image: text(raw.image), fit: oneOf(raw.fit, ['cover', 'contain']) };
    case 'shape': return {
      ...box, type: 'shape', turn, round, opacity,
      shape: oneOf(raw.shape, ['rectangle', 'ellipse', 'line']),
      colour: colour(raw.colour),
      outline: raw.outline === true,
      line: within(raw.line, 0.1, 5, 0.4),
    };
    case 'answer': return { ...box, type: 'answer', answer: raw.answer, size: within(raw.size, 0.8, 8, 2.5) };
    case 'timer': return { ...box, type: 'timer', colour: colour(raw.colour) };
    case 'counter': return { ...box, type: 'counter', colour: colour(raw.colour) };
    default: return null;
  }
}

function readSlide(source, question, errors) {
  const given = Array.isArray(source.elements) ? source.elements : [];
  if (given.length > LIMITS.elements) errors.push(`Use no more than ${LIMITS.elements} things on one slide.`);

  // Each answer has exactly one tile, and there is one countdown and one answer count at most.
  const taken = new Set();
  const items = given.slice(0, LIMITS.elements).map(readElement).filter((item) => {
    if (!item) return false;
    const once = item.type === 'answer' ? `answer-${item.answer}` : ['timer', 'counter'].includes(item.type) ? item.type : null;
    if (once && taken.has(once)) return false;
    if (once) taken.add(once);
    return true;
  });
  const moved = readAnswers(source, question, (words, picture, i) => taken.has(`answer-${i}`));
  const ids = new Set();
  question.elements = items.filter((item) => item.type !== 'answer' || moved.has(item.answer)).map((item, i) => {
    const id = item.id && !ids.has(item.id) ? item.id : `item${i}`;
    ids.add(id);
    return { ...item, id, ...(item.type === 'answer' ? { answer: moved.get(item.answer) } : {}) };
  });
  question.colours = [...moved.keys()].map((i) => colour(source.colours?.[i]));
  question.background = {
    colour: colour(source.background?.colour),
    image: text(source.background?.image),
    dim: within(source.background?.dim, 0, 90, 35),
  };
  question.phoneText = text(source.phoneText);
  question.text = question.phoneText || slideHeading(question.elements);

  const shows = (item) => (item.type === 'text' ? item.text.trim() : item.type === 'picture' ? item.image : true);
  if (!question.elements.some(shows) && !question.background.image && !question.background.colour) errors.push('This slide is empty. Add something to it, or delete it.');
}

// ---- Pictures ------------------------------------------------------------------------------------

export const isImageData = (value) => /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(value);

// The builder checks every question as you type, and pictures are long. Remember the good ones there.
// The server checks each quiz once, so it keeps nothing.
const known = typeof document === 'undefined' ? null : new Set();

function isImageUrl(value) {
  if (value.startsWith('data:')) {
    if (known?.has(value)) return true;
    const good = value.length <= LIMITS.imageData && isImageData(value);
    if (good && known) {
      if (known.size > 600) known.clear();
      known.add(value);
    }
    return good;
  }
  if (/^\/picture\/[0-9a-f]{32}$/.test(value)) return true; // A picture that was already sent to the server.
  if (value.length > LIMITS.imageUrl) return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

// ---- Checking a whole quiz -----------------------------------------------------------------------

/** Fills in anything missing or unusable, so quizzes saved by older versions keep working. */
function cleanTheme(raw) {
  const theme = defaultTheme();
  if (THEMES.includes(raw?.preset)) theme.preset = raw.preset;
  theme.accent = colour(raw?.accent);
  return theme;
}

function cleanSettings(raw) {
  const settings = defaultSettings();
  if (typeof raw?.code === 'string') settings.code = raw.code.replace(/\s/g, '');
  settings.welcome = text(raw?.welcome);
  if (READING_TIMES.includes(Number(raw?.readingSeconds))) settings.readingSeconds = Number(raw.readingSeconds);
  if (raw?.leaderboard === false) settings.leaderboard = false;
  settings.shuffleQuestions = raw?.shuffleQuestions === true;
  settings.shuffleAnswers = raw?.shuffleAnswers === true;
  return settings;
}

/** Checks a whole quiz. Returns { quiz, errors }. For `draft`, see checkQuestion. */
export function checkQuiz(raw, options) {
  const errors = [];
  const source = raw && typeof raw === 'object' ? raw : {};
  const quiz = { title: text(source.title), questions: [], theme: cleanTheme(source.theme), settings: cleanSettings(source.settings) };

  if (!quiz.title) errors.push('Give the quiz a title.');
  if (quiz.title.length > LIMITS.title) errors.push(`Shorten the title to ${LIMITS.title} characters.`);

  if (quiz.settings.code && !/^\d{6}$/.test(quiz.settings.code)) errors.push('Your own game code must be exactly 6 digits.');
  if (quiz.settings.welcome.length > LIMITS.welcome) errors.push(`Shorten the welcome line to ${LIMITS.welcome} characters.`);

  const questions = Array.isArray(source.questions) ? source.questions : [];
  if (questions.length === 0) errors.push('Add at least 1 question.');
  if (questions.length > LIMITS.questions) {
    errors.push(`Use no more than ${LIMITS.questions} questions.`);
    return { quiz, errors };
  }
  questions.forEach((item, index) => {
    const checked = checkQuestion(item, options);
    quiz.questions.push(checked.question);
    checked.errors.forEach((message) => errors.push(`${checked.question.kind === 'custom' ? 'Slide' : 'Question'} ${index + 1}: ${message}`));
  });
  if (quiz.questions.length && quiz.questions.every(isInfoSlide)) errors.push('Add at least 1 question with answers.');
  const pictures = quiz.questions.flatMap(imagesIn).reduce((sum, image) => sum + (image.startsWith('data:') ? image.length : 0), 0);
  if (pictures > LIMITS.allImages) errors.push('The pictures add up to too much for one quiz. Remove a few, or split the quiz in two.');
  return { quiz, errors };
}

/**
 * Reads bulk-pasted questions, one per line:
 *   How many bits are in a byte? | 4 | *8 | 16 | 32
 * Returns { questions, problems } where each problem is { line, source, message }.
 */
export function parseBulk(input) {
  const questions = [];
  const problems = [];
  String(input ?? '').split(/\r?\n/).forEach((source, index) => {
    if (!source.trim()) return;
    const line = index + 1;
    const [questionText, ...parts] = source.split('|').map((part) => part.trim());
    const starred = parts.filter((part) => part.startsWith('*'));
    if (starred.length !== 1) {
      const message = starred.length === 0
        ? 'Put a star (*) before the right answer.'
        : 'Only one answer can have a star.';
      problems.push({ line, source, message });
      return;
    }
    const { question, errors } = checkQuestion({
      text: questionText,
      answers: parts.map((part) => part.replace(/^\*\s*/, '')),
      correct: parts.indexOf(starred[0]),
    });
    if (errors.length) problems.push({ line, source, message: errors.join(' ') });
    else questions.push(question);
  });
  return { questions, problems };
}
