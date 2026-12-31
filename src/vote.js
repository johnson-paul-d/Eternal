// The rules of one voting game: everyone picks a colleague for each question, and nobody learns who is
// ahead until the host reveals it. Nothing here knows about sockets, HTTP or the quiz.
import { lengthOf, tidy } from './board.js';

export const VOTE_LIMITS = { title: 80, name: 40, names: 100, question: 200, questions: 40, phones: 200 };
const SHOWN = 3; // Names in second and third place. In first place everyone is shown.

const alphabet = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
// Lists are often pasted with numbers or bullets in front. The page counts by itself.
const BULLET = /^(?:\d{1,3}[.)]|[-*\u2022])\s+/;
const lines = (list) => (Array.isArray(list) ? list : []).slice(0, 2000).map((line) => tidy(tidy(line).replace(BULLET, ''))).filter(Boolean);

/** Checks what the host typed. Returns { title, names, questions }, or { error } in words for the host. */
export function checkSetup({ title: rawTitle, names: rawNames, questions: rawQuestions }) {
  const title = tidy(rawTitle);
  const names = lines(rawNames).sort(alphabet.compare);
  const questions = lines(rawQuestions);
  if (!title) return { error: 'Enter a title.' };
  if (lengthOf(title) > VOTE_LIMITS.title) return { error: `Use ${VOTE_LIMITS.title} characters or fewer for the title.` };
  if (names.length < 2) return { error: 'Paste at least 2 names, one per line.' };
  if (names.length > VOTE_LIMITS.names) return { error: `There is room for ${VOTE_LIMITS.names} names. You have ${names.length}.` };
  const long = names.find((name) => lengthOf(name) > VOTE_LIMITS.name);
  if (long) return { error: `"${long.slice(0, 30)}..." is too long. Use ${VOTE_LIMITS.name} characters or fewer for a name.` };
  const keys = names.map((name) => name.toLowerCase());
  const twice = names.find((_, i) => keys.indexOf(keys[i]) !== i);
  if (twice) return { error: `"${twice}" is in the list twice. Delete one, or add an initial if they are two people.` };
  if (!questions.length) return { error: 'Paste at least 1 question, one per line.' };
  if (questions.length > VOTE_LIMITS.questions) return { error: `There is room for ${VOTE_LIMITS.questions} questions. You have ${questions.length}.` };
  const wordy = questions.findIndex((question) => lengthOf(question) > VOTE_LIMITS.question);
  if (wordy !== -1) return { error: `Question ${wordy + 1} is too long. Use ${VOTE_LIMITS.question} characters or fewer.` };
  return { title, names, questions };
}

/** First, second and third place. People with the same number of votes share a place. */
export function podiumOf(names, totals) {
  const best = [...new Set(totals)].filter((votes) => votes > 0).sort((a, b) => b - a).slice(0, 3);
  // Often many people have a single vote. That is no second place worth a stage.
  return best.filter((votes, i) => i === 0 || votes > 1).map((votes, i) => {
    const everyone = names.filter((_, person) => totals[person] === votes);
    const shown = i === 0 ? everyone : everyone.slice(0, SHOWN);
    return { place: i + 1, votes, names: shown, more: everyone.length - shown.length };
  });
}

/**
 * One voting game. The host goes through these steps with a single button:
 * lobby -> voting (each question) -> voted -> question, podium (each question) -> star -> starPodium
 *
 * `onChange(vote, audience)` is called with 'host' or 'all' whenever that audience needs a fresh view.
 */
export class Vote {
  #totals; // For each question, how many votes each name got. Filled when the question closes.
  #votes = new Map(); // phone -> name, for the open question only
  #since;

  constructor({ code, title, names, questions, clock, onChange }) {
    Object.assign(this, { code, title, names, questions, clock, onChange });
    this.phones = new Map(); // secret -> { id, screens }
    this.phase = 'lobby';
    this.index = -1;
    this.#totals = questions.map(() => names.map(() => 0));
    this.#since = clock.now();
    this.#touch();
  }

  get step() { return `${this.phase}-${this.index + 1}`; }

  // ---- Phones --------------------------------------------------------------------------------

  /** The same secret always gets the same phone back, so a refresh is not a second vote. */
  join(secret) {
    let phone = this.phones.get(secret);
    if (!phone) {
      if (this.phones.size >= VOTE_LIMITS.phones) return { error: 'This vote is full.' };
      phone = { id: this.phones.size + 1, screens: 0 };
      this.phones.set(secret, phone);
    }
    return { phone };
  }

  /** Counts the pages a phone has open. Without any, it is away. */
  arrive(phone) { this.#screens(phone, 1); }
  leave(phone) { this.#screens(phone, -1); }
  #screens(phone, change) {
    phone.screens += change;
    this.#touch();
    this.onChange(this, 'host');
  }

  /** A vote for the open question. A phone can change it until the question closes. */
  vote(phone, step, choice) {
    if (this.phase !== 'voting' || step !== this.step) return { error: 'This question is closed.' };
    if (!Number.isInteger(choice) || !this.names[choice]) return { error: 'That name is not in the list.' };
    this.#votes.set(phone, choice);
    this.#touch();
    this.onChange(this, 'host');
    return { choice };
  }

  // ---- The host's button ---------------------------------------------------------------------

  /** `seen` is the step the host was looking at, so a double click cannot skip one. */
  next(seen) {
    if (seen !== this.step) return { error: 'The vote has already moved on.', late: true };
    if (this.phase === 'lobby' && !this.#present()) return { error: 'Wait for at least one phone to join.' };
    const following = this.#following();
    if (!following) return { error: 'This was the last step.' };
    if (this.phase === 'voting') this.#close();
    [this.phase, this.index] = following;
    this.#since = this.clock.now();
    this.#touch();
    this.onChange(this, 'all');
    return {};
  }

  #following() {
    const isLast = this.index === this.questions.length - 1;
    switch (this.phase) {
      case 'lobby': return ['voting', 0];
      case 'voting': return isLast ? ['voted', -1] : ['voting', this.index + 1];
      case 'voted': return ['question', 0];
      case 'question': return ['podium', this.index];
      case 'podium': return isLast ? ['star', -1] : ['question', this.index + 1];
      case 'star': return ['starPodium', -1];
      default: return null;
    }
  }

  /** From here on only the totals exist. Who voted for whom is gone. */
  #close() {
    for (const choice of this.#votes.values()) this.#totals[this.index][choice] += 1;
    this.#votes.clear();
  }

  // ---- Views: exactly what each audience is allowed to see ------------------------------------

  #view() {
    const { code, title, step, phase, index, questions } = this;
    return { code, title, step, phase, number: index + 1, count: questions.length, question: questions[index] ?? '' };
  }

  /** What phones see. No result is ever part of it. */
  phoneView(phone = null) {
    return { ...this.#view(), names: this.names, yourVote: this.#votes.get(phone) ?? null };
  }

  /** What the big screen sees. The podium is added only once the host has asked for it. */
  hostView() {
    const view = { ...this.#view(), phones: this.#present(), voted: this.#votes.size, elapsedMs: Math.round(this.clock.now() - this.#since) };
    if (this.phase === 'podium') view.podium = podiumOf(this.names, this.#totals[this.index]);
    if (this.phase === 'starPodium') view.podium = podiumOf(this.names, this.names.map((_, person) => this.#totals.reduce((sum, votes) => sum + votes[person], 0)));
    return view;
  }

  /** Phones that are here now, or have voted on this question before they went to sleep. */
  #present() {
    return [...this.phones.values()].filter((phone) => phone.screens > 0 || this.#votes.has(phone)).length;
  }

  // ---- Surviving a restart -------------------------------------------------------------------

  /** Everything needed to carry on elsewhere. It holds the totals, so it has to be sealed before it leaves the server. */
  backup() {
    const { code, title, names, questions, phase, index } = this;
    return { version: 1, code, title, names, questions, phase, index, totals: this.#totals };
  }

  static restore({ code, title, names, questions, phase, index, totals }, { clock, onChange }) {
    const vote = new Vote({ code, title, names, questions, clock, onChange });
    Object.assign(vote, { phase, index });
    vote.#totals = totals;
    vote.#since -= 60_000; // A podium that was already shown does not play again.
    return vote;
  }

  #touch() { this.lastActivity = this.clock.now(); }
}
