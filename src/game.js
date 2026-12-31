import { defaultSettings, defaultTheme, imagesIn, isInfoSlide, slideHeading } from '../public/js/quiz-format.js';
import { cleanNickname, nicknameKey } from './nickname.js';
import { pointsFor, rankPlayers } from './scoring.js';

export const DISCONNECT_GRACE_MS = 3000;
export const MAX_PLAYERS = 100;

/**
 * One live game. This class owns all timing, scoring and state, and knows nothing about sockets.
 *
 * Phases: lobby -> intro -> answering -> reveal -> leaderboard -> (next intro ...) -> podium
 * A slide without answers has a single phase of its own, called slide.
 *
 * `clock` supplies now(), setTimeout() and clearTimeout(), so tests can control time.
 * `onChange(audience)` is called with 'host' or 'all' whenever that audience needs a fresh view.
 */
export class Game {
  constructor({ code, quiz, clock, newId, onChange }) {
    this.code = code;
    this.quiz = quiz;
    this.clock = clock;
    this.newId = newId;
    this.onChange = onChange;
    this.players = new Map();
    this.locked = false;
    this.joinCount = 0;
    this.round = 1;
    this.timer = null;
    this.graceTimer = null;
    this.lastActivity = clock.now();
    this.#enter('lobby');
    this.index = -1;
  }

  // ---- Players -------------------------------------------------------------------------------

  /** Adds a player. Sending the same secret again returns the same player, so retries are safe. */
  join(rawName, secret) {
    const existing = this.findBySecret(secret);
    if (existing) return { player: existing };
    if (this.locked) return { error: 'This game is locked. Ask the host to unlock it.' };
    if (this.players.size >= MAX_PLAYERS) return { error: 'This game is full.' };
    const { name, error } = cleanNickname(rawName);
    if (error) return { error };
    const key = nicknameKey(name);
    for (const player of this.players.values()) {
      if (nicknameKey(player.name) === key) return { error: 'That nickname is taken. Try another one.' };
    }
    const player = {
      id: this.newId(),
      secret,
      name,
      order: this.joinCount++,
      connected: true,
      leftAt: null,
      // A player who joins while a question is open can still answer it.
      firstIndex: this.phase === 'intro' || this.phase === 'answering' ? this.index : this.index + 1,
      ...freshScore(),
    };
    this.players.set(player.id, player);
    this.#touch();
    this.onChange('host');
    return { player };
  }

  findBySecret(secret) {
    for (const player of this.players.values()) if (player.secret === secret) return player;
    return null;
  }

  setConnected(playerId, connected) {
    const player = this.players.get(playerId);
    if (!player || player.connected === connected) return;
    player.connected = connected;
    this.#touch();
    this.onChange('host');
    if (!connected) {
      player.leftAt = this.clock.now();
      this.#closeIfEveryoneAnswered();
    }
  }

  removePlayer(playerId) {
    if (!this.players.delete(playerId)) return false;
    this.#touch();
    this.onChange('host');
    this.#closeIfEveryoneAnswered();
    return true;
  }

  /** Records a tap. The first answer is final. The reply never says whether it was right. */
  answer(playerId, questionId, choice) {
    const player = this.players.get(playerId);
    if (!player) return { error: 'You are not in this game.' };
    if (this.phase !== 'answering' || questionId !== this.questionId) return { error: 'This question is closed.' };
    const given = player.answers.get(this.index);
    if (given) return { choice: given.choice };
    if (!Number.isInteger(choice) || choice < 0 || choice >= this.question.answers.length) {
      return { error: 'That is not one of the answers.' };
    }
    const limitMs = this.question.timeLimit * 1000;
    const responseMs = Math.round(this.clock.now() - this.phaseStarted);
    if (responseMs > limitMs) return { error: 'This question is closed.' };
    player.answers.set(this.index, { choice, responseMs: Math.max(0, responseMs), points: 0 });
    this.#touch();
    this.onChange('host');
    this.#closeIfEveryoneAnswered();
    return { choice };
  }

  // ---- Host controls -------------------------------------------------------------------------

  /** `seen` is the phase id the host was looking at, so a double click cannot skip a screen. */
  control(type, seen) {
    if (type === 'lock' || type === 'unlock') {
      this.locked = type === 'lock';
      this.#touch();
      this.onChange('host');
      return {};
    }
    if (seen !== this.phaseId) return { error: 'The game has already moved on.' };
    if (type === 'start' && this.phase === 'lobby') {
      if (this.players.size === 0) return { error: 'Wait for at least one player to join.' };
      this.#advance();
      return {};
    }
    if (type === 'skip' && this.phase === 'answering') {
      this.#closeQuestion();
      return {};
    }
    if (type === 'next' && this.phase === 'reveal') {
      // After the last question there is no leaderboard, so it cannot give away the winner.
      if (this.isLastQuestion || !this.settings.leaderboard) {
        this.#advance();
        return {};
      }
      this.#enter('leaderboard');
      this.onChange('all');
      return {};
    }
    if (type === 'next' && (this.phase === 'leaderboard' || this.phase === 'slide')) {
      this.#advance();
      return {};
    }
    return { error: 'You cannot do that right now.' };
  }

  /** Back to the lobby with the same players and code. A different quiz can be supplied. */
  playAgain(seen, quiz) {
    if (seen !== this.phaseId || this.phase !== 'podium') return { error: 'Finish this game first.' };
    if (quiz) this.quiz = quiz;
    this.round += 1;
    this.index = -1;
    for (const player of this.players.values()) Object.assign(player, freshScore(), { firstIndex: 0 });
    this.#enter('lobby');
    this.onChange('all');
    return {};
  }

  dispose() {
    this.clock.clearTimeout(this.timer);
    this.clock.clearTimeout(this.graceTimer);
  }

  // ---- Question cycle ------------------------------------------------------------------------

  get settings() { return { ...defaultSettings(), ...this.quiz.settings }; }
  get question() { return this.quiz.questions[this.index]; }
  /** True once no question is left to answer. Slides without answers may still follow. */
  get isLastQuestion() { return this.#countQuestions(this.index + 1) === this.#countQuestions(); }
  #countQuestions(end = this.quiz.questions.length) {
    return this.quiz.questions.slice(0, end).filter((question) => !isInfoSlide(question)).length;
  }
  get questionId() { return `${this.round}-${this.index}`; }
  get phaseId() { return `${this.questionId}-${this.phase}`; }

  /** Moves on to the next question or slide, or to the podium after the last one. */
  #advance() {
    if (this.index >= this.quiz.questions.length - 1) {
      this.#enter('podium');
    } else {
      this.index += 1;
      if (isInfoSlide(this.question)) this.#enter('slide');
      else {
        this.#enter('intro', this.settings.readingSeconds * 1000, () => {
          this.#enter('answering', this.question.timeLimit * 1000, () => this.#closeQuestion());
          this.onChange('all');
        });
      }
    }
    this.onChange('all');
  }

  #closeQuestion() {
    if (this.phase !== 'answering') return;
    const before = rankPlayers(this.players.values()).sorted;
    before.forEach((player, position) => {
      player.previous = { score: player.score, position };
    });
    const { correct, timeLimit, double } = this.question;
    for (const player of this.players.values()) {
      const given = player.answers.get(this.index);
      if (!given || given.choice !== correct) continue;
      given.points = pointsFor({ correct: true, responseMs: given.responseMs, limitMs: timeLimit * 1000, double });
      player.score += given.points;
      player.correctMs += given.responseMs;
      player.correctCount += 1;
    }
    this.#enter('reveal');
    this.onChange('all');
  }

  /**
   * Closes the question once everyone connected has answered. Someone who dropped out in the last
   * few seconds may only be refreshing, so they get a moment to come back first.
   */
  #closeIfEveryoneAnswered() {
    if (this.phase !== 'answering') return;
    this.clock.clearTimeout(this.graceTimer);
    const players = [...this.players.values()];
    const missing = players.filter((player) => !player.answers.has(this.index));
    if (!players.some((player) => player.connected) || missing.some((player) => player.connected)) return;
    const wait = Math.max(0, ...missing.map((player) => player.leftAt + DISCONNECT_GRACE_MS - this.clock.now()));
    if (wait > 0) this.graceTimer = this.clock.setTimeout(() => this.#closeIfEveryoneAnswered(), wait);
    else this.#closeQuestion();
  }

  #enter(phase, durationMs = null, onTimeout = null) {
    this.clock.clearTimeout(this.timer);
    this.clock.clearTimeout(this.graceTimer);
    this.phase = phase;
    this.phaseStarted = this.clock.now();
    this.durationMs = durationMs;
    this.timer = onTimeout ? this.clock.setTimeout(onTimeout, durationMs) : null;
    this.#touch();
  }

  #touch() { this.lastActivity = this.clock.now(); }

  #remainingMs() {
    if (this.durationMs === null) return null;
    return Math.max(0, Math.round(this.durationMs - (this.clock.now() - this.phaseStarted)));
  }

  // ---- Views: exactly what each audience is allowed to see ------------------------------------

  #commonView() {
    const view = {
      code: this.code,
      theme: this.quiz.theme ?? defaultTheme(),
      phase: this.phase,
      phaseId: this.phaseId,
      questionId: this.questionId,
      questionNumber: this.#countQuestions(this.index + 1),
      questionCount: this.#countQuestions(),
      remainingMs: this.#remainingMs(),
      elapsedMs: Math.round(this.clock.now() - this.phaseStarted),
    };
    if (this.index >= 0 && this.phase !== 'podium') view.question = this.#questionView();
    return view;
  }

  /** What everyone may see of the current question. The right answer is never added here. */
  #questionView() {
    const { text, timeLimit, double, answers, pictures = [], colours = [], fit } = this.question;
    if (this.phase === 'slide') return { text };
    const view = { text, timeLimit, double };
    if (this.phase === 'intro') {
      return view; // The answers stay back until the reading time is over.
    }
    view.answers = [...answers];
    if (pictures.some(Boolean)) Object.assign(view, { pictures: [...pictures], fit });
    if (colours.some(Boolean)) view.colours = [...colours];
    return view;
  }

  /**
   * The question whose pictures every screen should fetch now. 40 phones on one connection need a while,
   * so that starts early: in the lobby, and then during the results of the question before. Otherwise
   * the clock would run while people still wait for photos. The right answer plays no part in this.
   */
  get #upNext() {
    if (this.phase === 'answering' || this.phase === 'podium') return null;
    return this.quiz.questions[this.phase === 'intro' ? this.index : this.index + 1] ?? null;
  }

  playerView(player) {
    const view = { ...this.#commonView(), name: player.name, score: player.score, playerCount: this.players.size };
    const soon = this.#upNext?.pictures?.filter(Boolean) ?? [];
    if (soon.length) view.preload = soon;
    const given = player.answers.get(this.index);
    if (this.phase === 'answering') {
      view.yourAnswer = given ? given.choice : null;
      // `score` has not changed yet, so nothing here hints at right or wrong.
    }
    if (this.phase === 'reveal' || this.phase === 'leaderboard') {
      const { correct, answers, pictures } = this.question;
      view.result = {
        outcome: given ? (given.choice === correct ? 'right' : 'wrong') : player.firstIndex > this.index ? 'joined-late' : 'no-answer',
        points: given ? given.points : 0,
        responseMs: given ? given.responseMs : null,
        rightAnswer: answers[correct],
        rightPicture: pictures?.[correct] ?? '',
        rightIndex: correct,
      };
    }
    if (this.phase === 'reveal' || this.phase === 'leaderboard' || this.phase === 'podium') {
      view.rank = rankPlayers(this.players.values()).ranks.get(player.id);
      view.correctCount = player.correctCount;
    }
    return view;
  }

  hostView() {
    const players = [...this.players.values()];
    const view = {
      ...this.#commonView(),
      title: this.quiz.title,
      welcome: this.settings.welcome,
      locked: this.locked,
      isLastQuestion: this.isLastQuestion,
      players: players.map(({ id, name, connected }) => ({ id, name, connected })),
      connectedCount: players.filter((player) => player.connected).length,
    };
    const soon = this.#upNext ? imagesIn(this.#upNext) : [];
    if (soon.length) view.preload = soon;
    if (view.question) {
      const { kind = 'choice', image, elements, background } = this.question;
      if (kind === 'custom') {
        // Phones may have their own wording. The big screen keeps to what is on the slide.
        Object.assign(view.question, { kind, elements, background, text: slideHeading(elements) || view.question.text });
      } else Object.assign(view.question, { kind, image });
    }
    if (this.phase === 'answering' || this.phase === 'reveal') {
      view.answeredCount = players.filter((player) => player.answers.has(this.index)).length;
    }
    if (this.phase === 'reveal') {
      view.votes = this.question.answers.map((_, choice) =>
        players.filter((player) => player.answers.get(this.index)?.choice === choice).length);
      view.rightIndex = this.question.correct;
    }
    if (this.phase === 'leaderboard') view.leaderboard = this.#leaderboard();
    if (this.phase === 'podium') view.ranking = this.#ranking();
    return view;
  }

  /** Everyone who is in the top 5 now or was before this question, so rows can move in and out. */
  #leaderboard() {
    const { sorted, ranks } = rankPlayers(this.players.values());
    return sorted
      .map((player, position) => ({
        id: player.id,
        name: player.name,
        rank: ranks.get(player.id),
        score: player.score,
        position,
        previousScore: player.previous?.score ?? 0,
        previousPosition: player.previous?.position ?? sorted.length,
      }))
      .filter((row) => row.position < 5 || row.previousPosition < 5);
  }

  #ranking() {
    const { sorted, ranks } = rankPlayers(this.players.values());
    return sorted.map((player) => ({
      id: player.id,
      name: player.name,
      rank: ranks.get(player.id),
      score: player.score,
      correctCount: player.correctCount,
      correctMs: player.correctMs,
      points: this.quiz.questions.flatMap((question, index) => (isInfoSlide(question) ? [] : [player.answers.get(index)?.points ?? 0])),
    }));
  }
}

function freshScore() {
  return { score: 0, correctMs: 0, correctCount: 0, answers: new Map(), previous: null };
}
