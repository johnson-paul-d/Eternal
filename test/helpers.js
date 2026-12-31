import { once } from 'node:events';
import { io as connect } from 'socket.io-client';
import { createApp } from '../src/app.js';
import { Game } from '../src/game.js';

/** A clock that only moves when told to. */
export class FakeClock {
  #time = 0;
  #timers = new Map();
  #nextId = 1;
  now = () => this.#time;
  setTimeout = (fn, ms) => { this.#timers.set(this.#nextId, { fn, at: this.#time + ms }); return this.#nextId++; };
  clearTimeout = (id) => { this.#timers.delete(id); };
  tick(ms) {
    const end = this.#time + ms;
    for (;;) {
      const due = [...this.#timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      this.#timers.delete(due[0]);
      this.#time = due[1].at;
      due[1].fn();
    }
    this.#time = end;
  }
  /** Time passes, but the server is too busy to notice: timers run late. */
  lag(ms) { this.#time += ms; }
}

export const secretFor = (n) => n.toString(16).padStart(32, '0');

export const makeQuiz = (questions) => ({
  title: 'Test quiz',
  questions: questions.map((question, index) => ({
    text: `Question ${index + 1}`, answers: ['A', 'B', 'C', 'D'], correct: 0, timeLimit: 10, double: false, image: '', ...question,
  })),
});

export function makeGame(questions = [{}, {}, {}]) {
  const clock = new FakeClock();
  let id = 0;
  const game = new Game({ code: '123456', quiz: makeQuiz(questions), clock, newId: () => `p${++id}`, onChange: () => {} });
  let joined = 0;
  const join = (name) => game.join(name, secretFor(++joined));
  const go = (type) => game.control(type, game.phaseId);
  const open = () => { go(game.phase === 'lobby' ? 'start' : 'next'); clock.tick(4000); };
  const answerAfter = (ms, player, choice) => { clock.tick(ms); return game.answer(player.id, game.questionId, choice); };
  return { game, clock, join, go, open, answerAfter };
}

/** Starts a real server on a spare port, with helpers to connect real clients. */
export async function startServer(options = {}) {
  const app = createApp({ hostPassword: 'test-only-password', ...options });
  app.httpServer.listen(0);
  await once(app.httpServer, 'listening');
  const url = `http://localhost:${app.httpServer.address().port}`;
  const sockets = [];
  const client = async () => {
    const socket = connect(url, { transports: ['websocket'], forceNew: true, reconnection: false });
    sockets.push(socket);
    socket.log = [];
    socket.onAny((event, ...args) => socket.log.push({ event, args }));
    socket.ask = async (event, payload) => {
      const reply = await socket.timeout(3000).emitWithAck(event, payload);
      socket.log.push({ event: `reply:${event}`, args: [reply] });
      return reply;
    };
    await once(socket, 'connect');
    return socket;
  };
  const host = async (quiz) => {
    const socket = await client();
    const { token } = await socket.ask('host:login', { password: 'test-only-password' });
    const { state } = await socket.ask('host:create', { quiz });
    return { socket, token, code: state.code };
  };
  const stop = async () => { sockets.forEach((s) => s.disconnect()); await app.close(); };
  return { ...app, url, client, host, stop };
}
