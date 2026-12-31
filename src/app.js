import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import QRCode from 'qrcode';
import { Server } from 'socket.io';
import { LIMITS, checkQuiz, imagesIn, isImageData, mapImages } from '../public/js/quiz-format.js';
import { mountBoard } from './board-server.js';
import { Game } from './game.js';
import { StorageProblem, openRepository } from './github.js';
import { Library } from './library.js';
import { PictureStore, isPictureLink, keyOf } from './pictures.js';
import { prepareQuiz } from './prepare.js';
import { mountVote } from './vote-server.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));
const MAX_GAMES = 20;
const IDLE_GAME_MS = 3 * 60 * 60 * 1000;
const HOST_SESSION_MS = 24 * 60 * 60 * 1000;
const MAX_BAD_PASSWORDS_PER_MINUTE = 60;
const HOSTS = 'hosts'; // Everyone signed in as host, on any computer.

export const systemClock = {
  now: () => performance.now(), // Unaffected by changes to the computer's clock.
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (timer) => clearTimeout(timer),
};

/**
 * Builds the web server and the live game server. Call `listen` on the returned httpServer.
 * `storage` ({ key, name }) says where to save quizzes online. Without it, each browser keeps its own.
 */
export function createApp({ hostPassword, clock = systemClock, storage = null }) {
  const games = new Map(); // code -> Game
  const hostSessions = new Map(); // token -> expiry time
  const pictures = new PictureStore({ now: clock.now });
  const library = storage && new Library({
    ...storage, pictures, repository: openRepository(storage), onChange: (change) => io.to(HOSTS).emit('library', change),
  });
  let badPasswords = [];

  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; "
        + "connect-src 'self' ws: wss:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    next();
  });
  app.get('/healthz', (req, res) => res.type('text').send('ok'));
  const photoBoard = mountBoard(app, { hostPassword, clock, storage });
  const voting = mountVote(app, { hostPassword, clock, storage });
  app.get(['/admin', '/host'], (req, res) => res.sendFile('host.html', { root: PUBLIC_DIR }));
  app.get('/picture/:key', async (req, res) => {
    let picture = pictures.get(req.params.key);
    try { picture ??= await library?.picture(req.params.key); } catch { res.status(503).set('Cache-Control', 'no-store').end(); return; }
    if (!picture) { res.status(404).set('Cache-Control', 'no-store').end(); return; }
    // The link belongs to these exact contents, so phones never need to ask again.
    res.writeHead(200, { 'Content-Type': picture.type, 'Content-Length': picture.data.length, 'Cache-Control': 'private, max-age=604800, immutable' });
    res.end(picture.data);
  });
  app.use(express.static(PUBLIC_DIR, { maxAge: 0 }));
  app.use((req, res) => res.redirect('/'));

  const httpServer = createServer(app);
  // Short heartbeats, so a phone that silently drops off is noticed quickly.
  const io = new Server(httpServer, { pingInterval: 10_000, pingTimeout: 8_000, maxHttpBufferSize: 2_500_000 });
  photoBoard.attach(io);
  voting.attach(io);

  // ---- Sending views ---------------------------------------------------------------------------

  const hostRoom = (code) => `host:${code}`;
  const playerRoom = (code, id) => `player:${code}:${id}`;

  function broadcast(game, audience) {
    io.to(hostRoom(game.code)).emit('state', game.hostView());
    if (audience !== 'all') return;
    for (const player of game.players.values()) {
      if (player.connected) io.to(playerRoom(game.code, player.id)).emit('state', game.playerView(player));
    }
  }

  function endGame(game) {
    game.dispose();
    pictures.release(game);
    games.delete(game.code);
    io.to(hostRoom(game.code)).emit('ended', { code: game.code });
    for (const player of game.players.values()) io.to(playerRoom(game.code, player.id)).emit('ended');
    io.socketsLeave(hostRoom(game.code));
  }

  /**
   * Checks a quiz and gets it ready to play. Pictures normally arrive first, with host:picture. Any
   * that are still inside the quiz are taken out here.
   */
  function readyQuiz(raw) {
    const { quiz, errors } = checkQuiz(raw);
    if (errors.length) return { error: errors[0] };
    const questions = quiz.questions.map((question) => mapImages(question, (image) => (image.startsWith('data:') ? pictures.add(image).link ?? '' : image)));
    return { quiz: prepareQuiz({ ...quiz, questions }), images: questions.flatMap(imagesIn) };
  }
  const missing = { error: 'Some pictures did not arrive. Try again.', missingPictures: true };
  /** Brings pictures that are only in the online storage into memory, so a game never has to wait for them. */
  const bring = (images) => Promise.all(images.filter(isPictureLink).map((link) => library?.picture(keyOf(link)).catch(() => null)));

  /** Uses the host's own code if they set one and it is free. Otherwise makes a random one. */
  function pickCode(wanted) {
    if (wanted && games.has(wanted)) return { error: `Code ${wanted} is already in use. Find that game under Live games, or pick another code.` };
    if (wanted) return { code: wanted };
    let code;
    do code = String(randomInt(100_000, 1_000_000)); while (games.has(code));
    return { code };
  }

  // ---- Host sign-in ----------------------------------------------------------------------------

  const digest = (value) => createHash('sha256').update(String(value)).digest();

  function checkPassword(password) {
    if (!hostPassword) return 'The server has no host password yet. Set HOST_PASSWORD and restart it.';
    const now = clock.now();
    badPasswords = badPasswords.filter((time) => now - time < 60_000);
    if (badPasswords.length >= MAX_BAD_PASSWORDS_PER_MINUTE) return 'Too many wrong passwords. Wait a minute and try again.';
    if (typeof password === 'string' && timingSafeEqual(digest(password), digest(hostPassword))) return null;
    badPasswords.push(now);
    return 'That password is not right.';
  }

  const openGames = () => [...games.values()].map((game) => ({
    code: game.code, title: game.quiz.title, playerCount: game.players.size, phase: game.phase,
  }));

  // ---- Socket messages -------------------------------------------------------------------------

  io.on('connection', (socket) => {
    /** Registers a handler that always replies and can never crash the server. */
    const on = (event, handler) => socket.on(event, async (payload, reply) => {
      const respond = typeof reply === 'function' ? reply : () => {};
      try {
        const result = await handler(payload && typeof payload === 'object' ? payload : {});
        respond({ ...result, ok: !result.error });
      } catch (error) {
        if (error instanceof StorageProblem) { respond({ ok: false, error: error.message, storage: true }); return; }
        console.error(`Problem handling "${event}":`, error);
        respond({ ok: false, error: 'Something went wrong. Try again.' });
      }
    });

    /** Same, but refuses anyone who has not signed in as host. */
    const onHost = (event, handler) => on(event, (payload) => {
      if (!(hostSessions.get(socket.data.hostToken) > clock.now())) return { error: 'Sign in as host first.', signedOut: true };
      return handler(payload);
    });

    const onHostGame = (event, handler) => onHost(event, (payload) => {
      const game = games.get(payload.code);
      if (!game) return { error: 'That game has ended.' };
      return handler(game, payload);
    });

    // Host

    on('host:login', ({ password }) => {
      const error = checkPassword(password);
      if (error) return { error };
      const token = randomBytes(32).toString('hex');
      hostSessions.set(token, clock.now() + HOST_SESSION_MS);
      socket.data.hostToken = token;
      socket.join(HOSTS);
      return { token, games: openGames() };
    });

    on('host:resume', ({ token }) => {
      if (typeof token !== 'string' || !(hostSessions.get(token) > clock.now())) return { error: 'Sign in again.' };
      socket.data.hostToken = token;
      socket.join(HOSTS);
      return { games: openGames() };
    });

    // Only this page signs out. A game on another screen carries on.
    on('host:logout', () => {
      socket.data.hostToken = null;
      for (const room of socket.rooms) if (room === HOSTS || room.startsWith('host:')) socket.leave(room);
      return {};
    });

    // Saved quizzes. Changes are passed on to every other page where a host is signed in.

    onHost('host:library', async () => (library ? { quizzes: await library.list(), library: library.id } : { off: true }));
    const onLibrary = (event, handler) => onHost(event, async (payload) => {
      if (!library) return { error: 'Quizzes are not saved online here.', off: true };
      const { change, stored, ...reply } = await handler(payload);
      if (change) socket.to(HOSTS).emit('library', change);
      await stored;
      return reply;
    });
    onLibrary('host:keep', (payload) => library.save(payload));
    onLibrary('host:forget', ({ id }) => library.remove(id));

    /** Which of these pictures still have to be sent. */
    onHost('host:missing', async ({ links }) => {
      await library?.ready(); // Otherwise every stored picture would seem to be missing.
      return { missing: (Array.isArray(links) ? links.slice(0, 1000) : []).filter((link) => !isPictureLink(link) || !(library ?? pictures).has(keyOf(link))) };
    });

    // Games

    onHost('host:create', async ({ quiz: rawQuiz }) => {
      const { quiz, images, error: problem } = readyQuiz(rawQuiz);
      if (problem) return { error: problem };
      await bring(images);
      if (games.size >= MAX_GAMES) return { error: 'Too many games are open. End one first.' };
      const { code, error } = pickCode(quiz.settings.code);
      if (error) return { error };
      const game = new Game({
        code,
        quiz,
        clock,
        newId: () => randomBytes(6).toString('hex'),
        onChange: (audience) => broadcast(game, audience),
      });
      if (!pictures.claim(images, game)) return missing;
      games.set(game.code, game);
      socket.join(hostRoom(game.code));
      return { state: game.hostView() };
    });

    onHost('host:picture', ({ data }) => {
      if (typeof data !== 'string' || data.length > LIMITS.imageData || !isImageData(data)) return { error: 'One of the pictures cannot be used. Replace it and try again.' };
      return pictures.add(data);
    });

    onHostGame('host:open', (game) => {
      socket.join(hostRoom(game.code));
      return { state: game.hostView() };
    });

    // A new code is only possible before anyone has joined with the old one.
    onHostGame('host:recode', (game, { wanted }) => {
      const own = String(wanted ?? '').replace(/\s/g, '');
      if (own && !/^\d{6}$/.test(own)) return { error: 'Your own game code must be exactly 6 digits.' };
      if (own === game.code) return { state: game.hostView() };
      if (game.phase !== 'lobby' || game.players.size > 0) return { error: 'People have already joined with this code, so it cannot change.' };
      const { code, error } = pickCode(own);
      if (error) return { error };
      const old = game.code;
      games.delete(old);
      game.code = code;
      games.set(code, game);
      io.in(hostRoom(old)).socketsJoin(hostRoom(code));
      io.in(hostRoom(old)).socketsLeave(hostRoom(old));
      broadcast(game, 'host');
      return { state: game.hostView() };
    });

    onHostGame('host:control', (game, { type, phaseId }) => game.control(type, phaseId));

    onHostGame('host:remove', (game, { playerId }) => {
      if (typeof playerId !== 'string' || !game.removePlayer(playerId)) return { error: 'That player has already left.' };
      const room = playerRoom(game.code, playerId);
      io.to(room).emit('removed');
      io.socketsLeave(room);
      return {};
    });

    onHostGame('host:again', async (game, { phaseId, quiz: rawQuiz }) => {
      const { quiz, images, error } = readyQuiz(rawQuiz);
      if (error) return { error };
      await bring(images);
      if (games.get(game.code) !== game) return { error: 'That game has ended.' };
      if (!pictures.claim(images, game)) return missing;
      return game.playAgain(phaseId, quiz);
    });

    onHostGame('host:end', (game) => {
      endGame(game);
      return {};
    });

    onHost('host:qr', async ({ url }) => {
      if (typeof url !== 'string' || url.length > 300 || !/^https?:\/\//.test(url)) return { error: 'That address cannot be turned into a QR code.' };
      return { image: await QRCode.toDataURL(url, { width: 640, margin: 2, errorCorrectionLevel: 'M' }) };
    });

    // Player

    const seat = (game, player) => {
      leaveSeat(game, player);
      const room = playerRoom(game.code, player.id);
      // The newest screen wins. An older tab is told, so it does not fight to reconnect.
      socket.to(room).emit('replaced');
      io.in(room).socketsLeave(room);
      socket.join(room);
      socket.data.seat = { code: game.code, playerId: player.id };
      player.socketId = socket.id;
      game.setConnected(player.id, true);
      return { state: game.playerView(player) };
    };

    const leaveSeat = (nextGame, nextPlayer) => {
      const old = socket.data.seat;
      if (!old || (old.code === nextGame?.code && old.playerId === nextPlayer?.id)) return;
      socket.data.seat = null;
      socket.leave(playerRoom(old.code, old.playerId));
      const game = games.get(old.code);
      const player = game?.players.get(old.playerId);
      if (player?.socketId === socket.id) game.setConnected(player.id, false);
    };

    const validSecret = (secret) => typeof secret === 'string' && /^[0-9a-f]{32}$/.test(secret);

    on('player:join', ({ code, name, secret }) => {
      const game = games.get(String(code ?? '').replace(/\s/g, ''));
      if (!game) return { error: 'No game has that code. Check the code on the big screen.' };
      if (!validSecret(secret)) return { error: 'Refresh this page and try again.' };
      const { player, error } = game.join(name, secret);
      return error ? { error } : seat(game, player);
    });

    on('player:rejoin', ({ code, secret }) => {
      const game = games.get(code);
      const player = game && validSecret(secret) ? game.findBySecret(secret) : null;
      return player ? seat(game, player) : { error: 'That game has ended.' };
    });

    on('player:answer', ({ questionId, choice }) => {
      const current = socket.data.seat;
      const game = current && games.get(current.code);
      if (!game) return { error: 'You are not in this game.' };
      return game.answer(current.playerId, questionId, choice);
    });

    on('ping:check', () => ({}));

    socket.on('disconnect', () => leaveSeat(null, null));
  });

  // ---- Housekeeping ----------------------------------------------------------------------------

  const sweeper = setInterval(() => {
    const now = clock.now();
    for (const game of games.values()) if (now - game.lastActivity > IDLE_GAME_MS) endGame(game);
    for (const [token, expires] of hostSessions) if (expires <= now) hostSessions.delete(token);
    for (const socket of io.sockets.sockets.values()) if (!hostSessions.has(socket.data.hostToken)) socket.leave(HOSTS);
    pictures.sweep();
  }, 10 * 60 * 1000);
  sweeper.unref();

  async function close() {
    clearInterval(sweeper);
    await library?.finish();
    for (const game of games.values()) game.dispose();
    await io.close();
  }

  library?.start();
  return { httpServer, io, games, pictures, library, close };
}
