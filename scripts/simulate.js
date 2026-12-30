// Plays a full game with 40 fake players and checks every score.
//   npm run simulate                      against a private copy of the server started here
//   npm run simulate -- --url https://... against a deployed copy (asks for the host password)
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { parseArgs } from 'node:util';
import { io as connect } from 'socket.io-client';
import { sampleQuiz } from '../public/js/sample-quiz.js';
import { askPassword } from './ask-password.js';

const PLAYERS = 40;
const REJOINERS = 5;
const SKIPPED = 7; // The host presses Skip on this question.
const TIMED_OUT = 9; // Two players never answer this one, so the clock has to run out.
const DROP_AT = 4; // Five players lose their connection during this question.
const READING_MS = 4000;
const PROMPT = 'Type your host password, then press Enter: ';

const { values: args } = parseArgs({ options: { url: { type: 'string' } } });
const quiz = sampleQuiz;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const problems = [];
const check = (ok, message) => { if (!ok) problems.push(message); };
const started = Date.now();
const log = (message) => console.log(`[${String(Math.round((Date.now() - started) / 1000)).padStart(3)}s] ${message}`);

setTimeout(() => { console.error('FAILED: the game did not finish within 8 minutes.'); process.exit(1); }, 8 * 60_000).unref();

// Repeatable random numbers, so every run makes the same choices.
let seed = 20240607;
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};

// The scoring rule, written out again here on purpose instead of using the server's code.
function expectedPoints(question, choice, responseMs) {
  if (choice !== question.correct) return 0;
  const share = 1 - responseMs / (question.timeLimit * 1000) / 2;
  return Math.round(1000 * share) * (question.double ? 2 : 1);
}

class Client {
  constructor(url, label = 'The host') {
    this.label = label;
    this.socket = connect(url, { forceNew: true, reconnection: true, timeout: 90_000 });
    this.waiting = [];
    this.socket.on('state', (state) => this.receive(state));
  }
  async ready() { if (!this.socket.connected) await once(this.socket, 'connect'); }
  receive(state) {
    this.state = state;
    this.receivedAt = performance.now();
    this.onState?.(state);
    this.waiting = this.waiting.filter(({ test, resolve }) => { if (!test(state)) return true; resolve(state); return false; });
  }
  waitFor(test) {
    if (this.state && test(this.state)) return Promise.resolve(this.state);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const at = this.state ? `question ${this.state.questionNumber}, ${this.state.phase}` : 'nothing received yet';
        reject(new Error(`${this.label} waited 45 seconds for the next screen (stuck at ${at}).`));
      }, 45_000);
      this.waiting.push({ test, resolve: (state) => { clearTimeout(timer); resolve(state); } });
    });
  }
  async ask(event, payload) {
    const reply = await this.socket.timeout(20_000).emitWithAck(event, payload);
    if (reply.state) this.receive(reply.state);
    return reply;
  }
}

class Player {
  constructor(url, index) {
    this.url = url;
    this.index = index;
    this.name = `Player ${String(index + 1).padStart(2, '0')}`;
    this.secret = randomBytes(16).toString('hex');
    this.answers = new Map(); // question number -> { choice, responseMs }
    this.results = new Map(); // question number -> what the phone was shown
    this.connect();
  }
  connect() {
    this.client = new Client(this.url, this.name);
    this.client.onState = (state) => {
      if (state.phase === 'intro' || state.phase === 'answering') {
        check(!state.result && state.rank === undefined && !/correct|right/i.test(JSON.stringify(state).replace(JSON.stringify(state.question), '')),
          `${this.name} was sent result data before question ${state.questionNumber} closed`);
      }
      if (state.phase === 'reveal') this.results.set(state.questionNumber, state.result);
    };
  }
  async answer(number, choice) {
    const { client } = this;
    const sentAt = performance.now();
    const openSeenAt = client.receivedAt;
    const startedAt = game.movedOnAt; // Read now: the host may press Skip before the reply is back.
    const reply = await client.ask('player:answer', { questionId: client.state.questionId, choice });
    if (!reply.ok) return false;
    check(reply.choice === choice, `${this.name} question ${number}: a different answer was recorded`);
    // The server's time must lie between what this player could see from both sides.
    this.answers.set(number, { choice, atLeast: sentAt - openSeenAt, atMost: performance.now() - startedAt - READING_MS });
    return true;
  }
  // Called once a question is over. The result can reach the last player before their "accepted" reply.
  checkResult(number) {
    const answer = this.answers.get(number);
    const result = this.results.get(number);
    if (!result) return; // Offline when the question closed.
    if (!answer) { check(result.points === 0, `${this.name} got points for question ${number} without answering`); return; }
    answer.responseMs = result.responseMs;
    check(result.responseMs >= answer.atLeast - 5 && result.responseMs <= answer.atMost + 5,
      `${this.name} question ${number}: server time ${result.responseMs} ms is outside ${answer.atLeast.toFixed()} to ${answer.atMost.toFixed()} ms`);
    const points = expectedPoints(quiz.questions[number - 1], answer.choice, result.responseMs);
    check(result.points === points, `${this.name} question ${number}: got ${result.points}, expected ${points}`);
  }
  expected() {
    let score = 0;
    let time = 0;
    for (const [number, { choice, responseMs }] of this.answers) {
      const question = quiz.questions[number - 1];
      check(responseMs !== undefined && responseMs !== null, `${this.name} never saw a result for question ${number}`);
      score += expectedPoints(question, choice, responseMs);
      if (choice === question.correct) time += responseMs;
    }
    return { name: this.name, score, time };
  }
  drop() { this.client.socket.disconnect(); this.before = { name: this.client.state.name, score: this.client.state.score }; }
  async rejoin(code) {
    this.connect();
    await this.client.ready();
    const reply = await this.client.ask('player:rejoin', { code, secret: this.secret });
    check(reply.ok, `${this.name} could not rejoin: ${reply.error}`);
    check(reply.state?.name === this.name, `${this.name} came back with a different name`);
    if (this.before) check(reply.state?.score >= this.before.score, `${this.name} lost points by rejoining`);
  }
}

const game = { movedOnAt: 0 };

async function main() {
  let url = args.url?.replace(/\/+$/, '').replace(/\/host$/, '');
  let password = process.env.HOST_PASSWORD;
  let server;
  let typed = false;
  if (url) {
    typed = !password;
    if (typed) password = await askPassword(PROMPT);
  } else {
    const { createApp } = await import('../src/app.js');
    password = randomBytes(12).toString('hex');
    server = createApp({ hostPassword: password });
    server.httpServer.listen(0);
    await once(server.httpServer, 'listening');
    url = `http://localhost:${server.httpServer.address().port}`;
  }

  log(`Connecting to ${url}`);
  const host = new Client(url);
  await host.ready();
  let login = await host.ask('host:login', { password });
  for (let tries = 1; typed && process.stdin.isTTY && !login.ok && tries < 3; tries++) {
    console.log(`${login.error} Try again.`);
    login = await host.ask('host:login', { password: await askPassword(PROMPT) });
  }
  if (!login.ok) throw new Error(`Could not sign in as host: ${login.error}`);
  const created = await host.ask('host:create', { quiz });
  if (!created.ok) throw new Error(`Could not create a game: ${created.error}`);
  const { code } = created.state;
  const press = async (type) => {
    game.movedOnAt = performance.now();
    const reply = await host.ask('host:control', { code, type, phaseId: host.state.phaseId });
    if (!reply.ok) throw new Error(`Host could not press ${type}: ${reply.error}`);
  };

  try {
    const players = Array.from({ length: PLAYERS }, (_, index) => new Player(url, index));
    await Promise.all(players.map(async (player) => {
      await player.client.ready();
      const reply = await player.client.ask('player:join', { code, name: player.name, secret: player.secret });
      if (!reply.ok) throw new Error(`${player.name} could not join: ${reply.error}`);
    }));
    await host.waitFor((state) => state.connectedCount === PLAYERS);
    log(`${PLAYERS} players joined game ${code}`);

    const rejoiners = players.slice(0, REJOINERS);
    await press('start');

    for (let number = 1; number <= quiz.questions.length; number++) {
      const question = quiz.questions[number - 1];
      const open = (state) => state.questionNumber === number && state.phase === 'answering';
      // On a slow line a question can close before a player is back. That counts as no answer.
      const openOrOver = (state) => state.questionNumber > number || (state.questionNumber === number && state.phase !== 'intro');
      const closed = (state) => state.questionNumber === number && state.phase === 'reveal';
      let accepted = 0;
      let missedOut = 0;

      const turns = players.map(async (player, index) => {
        // Draw the numbers first so each run is the same whatever the timing.
        const choice = random() < 0.6 ? question.correct : Math.floor(random() * question.answers.length);
        const delay = 100 + random() * 1300;
        const drops = rejoiners.includes(player);
        if (drops && number === DROP_AT + 1 && index >= 2) return; // Still offline.
        if (drops && number === DROP_AT + 2 && index >= 2) await player.rejoin(code);
        if (!open(await player.client.waitFor(openOrOver))) return;
        if (number === TIMED_OUT && index >= PLAYERS - 2) return; // Never answers.
        if (drops && number === DROP_AT) {
          await sleep(300);
          if (index >= 2) {
            // Answer, then vanish until two questions later.
            if (await player.answer(number, choice)) accepted += 1;
            player.leftAt = number;
            player.drop();
            return;
          }
          // Vanish before answering, come straight back and answer.
          player.drop();
          const leftAt = performance.now();
          await sleep(700);
          await player.rejoin(code);
          if (!open(await player.client.waitFor(openOrOver))) {
            if (performance.now() - leftAt < 2800) missedOut += 1; // The server waits 3 seconds.
            return;
          }
        }
        await sleep(delay);
        if (await player.answer(number, choice)) accepted += 1;
      });

      await host.waitFor(open);
      if (number === SKIPPED) { await sleep(700); await press('skip'); }
      await Promise.all(turns);
      const result = await host.waitFor(closed);
      const online = players.filter((player) => player.client.socket.connected);
      await Promise.all(online.map((player) => player.client.waitFor(closed)));
      players.forEach((player) => player.checkResult(number));
      const votes = result.votes.reduce((sum, n) => sum + n, 0);
      check(votes === accepted, `Question ${number}: the chart shows ${votes} votes, but ${accepted} answers were accepted`);
      check(result.rightIndex === question.correct, `Question ${number}: the host was shown the wrong right answer`);
      const how = number === SKIPPED ? 'host pressed Skip' : number === TIMED_OUT ? 'time ran out' : 'everyone connected answered';
      log(`Question ${number}: ${accepted} answers, ${online.length} online (${how})`);
      check(missedOut === 0, `Question ${number}: ${missedOut} player(s) reconnected within 3 seconds but the question had already closed`);
      await press('next');
      if (number < quiz.questions.length) {
        await host.waitFor((state) => state.phase === 'leaderboard' && state.questionNumber === number);
        await press('next');
      }
    }

    const final = await host.waitFor((state) => state.phase === 'podium');
    await Promise.all(players.map((player) => player.client.waitFor((state) => state.phase === 'podium')));

    // Players who were offline for a result only learn that question's time from the host's totals.
    for (const player of rejoiners.slice(2)) {
      const row = final.ranking.find((r) => r.name === player.name);
      const missed = player.answers.get(player.leftAt);
      const question = quiz.questions[player.leftAt - 1];
      if (missed && missed.responseMs === undefined) {
        const known = [...player.answers].filter(([number]) => number !== player.leftAt && player.answers.get(number).choice === quiz.questions[number - 1].correct);
        missed.responseMs = missed.choice === question.correct ? row.correctMs - known.reduce((sum, [, a]) => sum + a.responseMs, 0) : 0;
        if (missed.choice === question.correct) {
          check(missed.responseMs >= missed.atLeast - 5 && missed.responseMs <= missed.atMost + 5, `${player.name}: time for the question they dropped out of is not believable`);
        }
      }
    }

    const expected = players.map((player) => player.expected()).sort((a, b) => b.score - a.score || a.time - b.time);
    check(final.ranking.length === PLAYERS, `The final ranking has ${final.ranking.length} players`);
    expected.forEach((want, position) => {
      const rank = expected.findIndex((other) => other.score === want.score && other.time === want.time) + 1;
      const row = final.ranking.find((r) => r.name === want.name);
      check(row?.score === want.score, `${want.name}: final score ${row?.score}, expected ${want.score}`);
      check(row?.rank === rank, `${want.name}: final rank ${row?.rank}, expected ${rank}`);
      const listed = final.ranking[position];
      check(listed.score === want.score && listed.correctMs === want.time, `Position ${position + 1} is ${listed.name}, expected ${want.name}`);
      const phone = players.find((player) => player.name === want.name).client.state;
      check(phone.score === want.score && phone.rank === rank, `${want.name}: phone shows ${phone.score} points and rank ${phone.rank}`);
    });
    log(`Podium: ${final.ranking.slice(0, 3).map((r) => `${r.name} ${r.score}`).join(', ')}`);
    log(`Checked ${expected.length} final scores and ${expected.reduce((n, p) => n + p.score, 0)} points in total`);
    players.forEach((player) => player.client.socket.disconnect());
  } finally {
    await host.ask('host:end', { code }).catch(() => {});
    host.socket.disconnect();
    await server?.close();
  }
}

try {
  await main();
} catch (error) {
  problems.push(error.message);
}
if (problems.length) {
  console.error(`\nFAILED with ${problems.length} problem(s):\n- ${problems.slice(0, 20).join('\n- ')}`);
  process.exit(1);
}
console.log('\nPASSED: every score, rank and total matches the independent calculation.');
process.exit(0);
