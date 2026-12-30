// Quiz rules shared by the server and the browser editor: limits, validation and bulk paste.

export const TIME_LIMITS = [10, 20, 30, 60];
export const READING_TIMES = [3, 4, 6, 8, 10];
export const THEMES = ['onyx', 'porcelain', 'midnight', 'evergreen', 'bordeaux'];
export const LIMITS = { title: 80, question: 200, answer: 80, questions: 100, welcome: 90, imageUrl: 1000, imageData: 700_000, allImages: 6_000_000 };

export const defaultTheme = () => ({ preset: 'onyx', accent: '' }); // No accent means the theme's own.
export const defaultSettings = () => ({ code: '', welcome: '', readingSeconds: 4, leaderboard: true, shuffleQuestions: false, shuffleAnswers: false });

const text = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

export function newQuestion() {
  return { text: '', answers: ['', '', '', ''], correct: 0, timeLimit: 20, double: false, image: '' };
}

/** Checks one question. Returns { question, errors }: a cleaned copy and a list of plain-English problems. */
export function checkQuestion(raw) {
  const errors = [];
  const source = raw && typeof raw === 'object' ? raw : {};
  const question = {
    text: text(source.text),
    answers: [],
    correct: -1,
    timeLimit: source.timeLimit === undefined ? 20 : Number(source.timeLimit),
    double: source.double === true,
    image: text(source.image),
  };

  if (!question.text) errors.push('Write the question.');
  if (question.text.length > LIMITS.question) errors.push(`Shorten the question to ${LIMITS.question} characters.`);

  // Blank answer slots are dropped, so the right answer's position has to follow along.
  const slots = Array.isArray(source.answers) ? source.answers : [];
  slots.forEach((slot, index) => {
    const answer = text(slot);
    if (!answer) return;
    if (index === source.correct) question.correct = question.answers.length;
    question.answers.push(answer);
  });

  if (question.answers.length < 2) errors.push('Add at least 2 answers.');
  if (question.answers.length > 4) errors.push('Use no more than 4 answers.');
  if (question.answers.some((a) => a.length > LIMITS.answer)) errors.push(`Shorten each answer to ${LIMITS.answer} characters.`);
  if (new Set(question.answers.map((a) => a.toLowerCase())).size !== question.answers.length) errors.push('Two answers are the same.');
  if (question.correct === -1) errors.push('Mark which answer is right.');
  if (!TIME_LIMITS.includes(question.timeLimit)) errors.push('Set the time limit to 10, 20, 30 or 60 seconds.');
  if (question.image && !isImageUrl(question.image)) errors.push('Use a picture file, or an address that starts with https://');

  return { question, errors };
}

export const isImageData = (value) => /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(value);

function isImageUrl(value) {
  if (value.startsWith('data:')) return value.length <= LIMITS.imageData && isImageData(value);
  if (value.length > LIMITS.imageUrl) return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

/** Fills in anything missing or unusable, so quizzes saved by older versions keep working. */
function cleanTheme(raw) {
  const theme = defaultTheme();
  if (THEMES.includes(raw?.preset)) theme.preset = raw.preset;
  if (/^#[0-9a-f]{6}$/i.test(raw?.accent)) theme.accent = raw.accent.toLowerCase();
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

/** Checks a whole quiz. Returns { quiz, errors }. */
export function checkQuiz(raw) {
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
    const checked = checkQuestion(item);
    quiz.questions.push(checked.question);
    checked.errors.forEach((message) => errors.push(`Question ${index + 1}: ${message}`));
  });
  const pictures = quiz.questions.reduce((sum, { image }) => sum + (image.startsWith('data:') ? image.length : 0), 0);
  if (pictures > LIMITS.allImages) errors.push('The pictures add up to too much. Remove a few, or use web addresses for some.');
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
