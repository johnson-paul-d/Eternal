// Connects Photo Boards to the web. It shares the quiz's web server and nothing else: boards have
// their own addresses (/board), socket namespace, codes, sign-in and memory.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import QRCode from 'qrcode';
import { BOARD_LIMITS, Board, checkDetails } from './board.js';
import { StorageProblem, openRepository } from './github.js';
import { PosterShelf, isPosterId } from './posters.js';

const PAGES = fileURLToPath(new URL('../public/board', import.meta.url));
const CUTOUT = fileURLToPath(new URL('.', import.meta.resolve('@mediapipe/selfie_segmentation')));
const MAX_BOARDS = 5;
const MAX_WAITING_PHOTOS = 5;
const MAX_PHOTO = '3mb';
const MAX_POSTER = '20mb';
const MAX_PREVIEW = 150_000; // bytes
const IDLE_BOARD_MS = 3 * 60 * 60 * 1000;
const WAITING_PHOTO_MS = 15 * 60 * 1000;
const SESSION_MS = 24 * 60 * 60 * 1000;
const MAX_WRONG_PASSWORDS = 30; // per minute
const MAX_REQUESTS = 40; // per connection, every 10 seconds

/** Goes by the file's own first bytes, not by what the sender calls it. */
export function photoType(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 64) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/**
 * Adds the board pages to `app`. Call it before any catch-all route.
 * `storage` ({ key, name }) says where to keep finished posters. Without it, they are only downloaded.
 * Returns { attach(io), boards, sweep } where attach() adds the live connection.
 */
export function mountBoard(app, { hostPassword, clock, storage = null }) {
  const boards = new Map(); // code -> Board
  const photos = new Map(); // key -> { key, type, bytes, waitingSince }
  const sessions = new Map(); // host token -> expiry
  const shelf = storage && new PosterShelf({
    retryMs: storage.retryMs,
    files: openRepository(storage).attachments({ tag: 'saved-posters', title: 'Saved posters', about: 'Finished posters from the Photo Board. The app looks after these files. Keep this repository private.' }),
  });
  let wrongPasswords = [];
  const newKey = (size = 16) => randomBytes(size).toString('hex');
  const signedIn = (token) => typeof token === 'string' && sessions.get(token) > clock.now();

  // ---- Pages and photos ----

  const router = express.Router();
  // Cutting the person out of the photo runs as WebAssembly in the host's own browser. Only this page may do so.
  router.use((req, res, next) => {
    const policy = res.get('Content-Security-Policy');
    if (policy && req.path === '/host') res.set('Content-Security-Policy', policy.replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'"));
    next();
  });
  router.use('/cutout', express.static(CUTOUT, { maxAge: '7d', index: false }));
  router.get('/', (req, res) => res.sendFile('index.html', { root: PAGES }));
  router.get('/host', (req, res) => res.sendFile('host.html', { root: PAGES }));

  const hostOnly = (req, res, next) => {
    if (!signedIn(req.get('authorization')?.replace(/^Bearer /, ''))) return res.status(401).json({ error: 'Sign in as host first.' });
    return next();
  };
  router.post('/photo', hostOnly, express.raw({ type: () => true, limit: MAX_PHOTO }), (req, res) => {
    const type = photoType(req.body);
    if (!type) return res.status(415).json({ error: 'Choose a JPG, PNG or WebP photo.' });
    sweepPhotos();
    const waiting = [...photos.values()].filter((photo) => photo.waitingSince !== null);
    if (waiting.length >= MAX_WAITING_PHOTOS) photos.delete(waiting[0].key);
    const photo = { key: newKey(), type, bytes: req.body, waitingSince: clock.now() };
    photos.set(photo.key, photo);
    return res.json({ photoKey: photo.key });
  });

  // The long random key is only ever sent to people who have joined the board, and to the host.
  router.get('/photo/:key', (req, res) => {
    const photo = photos.get(req.params.key);
    if (!photo) return res.status(404).type('text').send('Not found');
    return res.set('Cache-Control', 'no-store').type(photo.type).send(photo.bytes);
  });

  // ---- Saved posters, for the host only ----

  router.use('/posters', hostOnly, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!shelf) return res.status(404).json({ off: true, error: 'Posters are not saved online here.' });
    return next();
  });
  router.param('poster', (req, res, next, id) => (isPosterId(id) ? next() : res.status(404).json({ error: 'There is no such poster.' })));

  router.get('/posters', async (req, res) => res.json({ posters: await shelf.list() }));
  router.get('/posters/:poster', async (req, res) => {
    const pdf = await shelf.pdf(req.params.poster);
    if (!pdf) return res.status(404).json({ error: 'That poster is no longer saved.' });
    return res.type('application/pdf').set('Content-Disposition', 'attachment').send(pdf);
  });
  router.put('/posters/:poster', express.raw({ type: () => true, limit: MAX_POSTER }), async (req, res) => {
    let form;
    try { form = await new Response(req.body, { headers: { 'Content-Type': req.get('content-type') } }).formData(); } catch { form = new FormData(); }
    const bytes = async (part) => (form.get(part) instanceof Blob ? Buffer.from(await form.get(part).arrayBuffer()) : Buffer.alloc(0));
    const [pdf, picture] = [await bytes('pdf'), await bytes('picture')];
    const details = checkDetails({ name: form.get('name'), headline: form.get('headline') });
    if (details.error) return res.status(400).json(details);
    if (pdf.toString('latin1', 0, 5) !== '%PDF-' || photoType(picture) !== 'image/jpeg' || picture.length > MAX_PREVIEW) return res.status(415).json({ error: 'That is not a finished poster.' });
    const messages = Math.min(BOARD_LIMITS.messages, Math.max(0, Math.trunc(Number(form.get('messages'))) || 0));
    await shelf.add({ id: req.params.poster, ...details, messages, picture, pdf });
    return res.json({ saved: true });
  });
  router.delete('/posters/:poster', async (req, res) => { await shelf.remove(req.params.poster); res.json({ deleted: true }); });

  router.use((error, req, res, next) => {
    if (error.type === 'entity.too.large') return res.status(413).json({ error: req.method === 'PUT' ? 'This poster is too large to save. Download it instead.' : 'That photo is too large. Choose one under 3 MB.' });
    if (error instanceof StorageProblem) return res.status(503).json({ error: error.message });
    return next(error);
  });
  app.use('/board', router);

  // ---- Clearing up ----

  function sweepPhotos() {
    for (const photo of photos.values()) {
      if (photo.waitingSince !== null && clock.now() - photo.waitingSince > WAITING_PHOTO_MS) photos.delete(photo.key);
    }
  }
  let endBoard = (board) => { boards.delete(board.code); photos.delete(board.photo.key); };

  function sweep() {
    sweepPhotos();
    for (const board of boards.values()) if (clock.now() - board.lastActivity > IDLE_BOARD_MS) endBoard(board);
    for (const [token, expires] of sessions) if (expires <= clock.now()) sessions.delete(token);
  }
  setInterval(sweep, 5 * 60 * 1000).unref();

  // ---- Live connection ----

  function attach(server) {
    const io = server.of('/board');
    const hostRoom = (board) => `host:${board.code}`;
    const personRoom = (board, person) => `person:${board.code}:${person.id}`;
    const forget = endBoard;
    endBoard = (board) => {
      forget(board);
      const rooms = [hostRoom(board), ...[...board.people.values()].map((person) => personRoom(board, person))];
      io.to(rooms).emit('ended');
      io.in(rooms).socketsLeave(rooms);
    };

    const digest = (value) => createHash('sha256').update(String(value)).digest();
    function wrongPassword(password) {
      if (!hostPassword) return 'The server has no host password yet. Set HOST_PASSWORD and restart it.';
      wrongPasswords = wrongPasswords.filter((time) => clock.now() - time < 60_000);
      if (wrongPasswords.length >= MAX_WRONG_PASSWORDS) return 'Too many wrong passwords. Wait a minute and try again.';
      if (typeof password === 'string' && timingSafeEqual(digest(password), digest(hostPassword))) return null;
      wrongPasswords.push(clock.now());
      return 'That password is not right.';
    }
    const openBoards = () => [...boards.values()].map(({ code, name, headline, messages }) => ({ code, name, headline, messageCount: messages.size }));

    io.on('connection', (socket) => {
      let requests = 0;
      let since = clock.now();
      const on = (event, handler) => socket.on(event, async (payload, reply) => {
        const respond = typeof reply === 'function' ? reply : () => {};
        try {
          if (clock.now() - since > 10_000) { requests = 0; since = clock.now(); }
          requests += 1;
          if (requests > MAX_REQUESTS) { respond({ ok: false, error: 'That was too fast. Wait a few seconds.' }); return; }
          const result = await handler(payload && typeof payload === 'object' ? payload : {});
          respond(result.error ? { ok: false, error: result.error } : { ok: true, ...result });
        } catch (error) {
          console.error(`Photo Board problem in "${event}": ${error.name}`); // Never the message itself.
          respond({ ok: false, error: 'Something went wrong. Try again.' });
        }
      });
      const onHost = (event, handler) => on(event, (payload) => (signedIn(socket.data.token) ? handler(payload) : { error: 'Sign in as host first.' }));
      const onHostBoard = (event, handler) => onHost(event, (payload) => {
        const board = boards.get(payload.code);
        return board ? handler(board, payload) : { error: 'That board has ended.' };
      });

      // Host

      on('host:login', ({ password }) => {
        const error = wrongPassword(password);
        if (error) return { error };
        const token = newKey(32);
        sessions.set(token, clock.now() + SESSION_MS);
        socket.data.token = token;
        return { token, boards: openBoards(), keeps: Boolean(shelf) };
      });
      on('host:resume', ({ token }) => {
        if (!signedIn(token)) return { error: 'Sign in again.' };
        socket.data.token = token;
        return { boards: openBoards(), keeps: Boolean(shelf) };
      });
      onHost('host:create', ({ name, headline, photoKey }) => {
        const details = checkDetails({ name, headline });
        if (details.error) return details;
        const photo = photos.get(photoKey);
        if (!photo || photo.waitingSince === null) return { error: 'Add a photo first.' };
        if (boards.size >= MAX_BOARDS) return { error: `Only ${MAX_BOARDS} boards can be open at once. End one first.` };
        let code;
        do code = String(randomInt(100_000, 1_000_000)); while (boards.has(code));
        const board = new Board({
          code, ...details, photo, clock,
          newId: () => newKey(8),
          onChange: () => io.to(hostRoom(board)).emit('state', board.hostView()),
        });
        photo.waitingSince = null;
        boards.set(code, board);
        socket.join(hostRoom(board));
        return { state: board.hostView() };
      });
      onHostBoard('host:open', (board) => { socket.join(hostRoom(board)); return { state: board.hostView() }; });
      onHostBoard('host:remove', (board, { id }) => {
        const owner = board.messages.get(id)?.owner;
        const result = board.remove(id);
        const person = [...board.people.values()].find((p) => p.id === owner);
        if (person) io.to(personRoom(board, person)).emit('state', board.personView(person));
        return result;
      });
      onHostBoard('host:lock', (board, { locked }) => {
        board.setLocked(locked);
        for (const person of board.people.values()) io.to(personRoom(board, person)).emit('state', board.personView(person));
        return {};
      });
      onHostBoard('host:end', (board) => { endBoard(board); return {}; });
      onHost('host:qr', async ({ url }) => {
        if (typeof url !== 'string' || url.length > 300 || !/^https?:\/\//.test(url)) return { error: 'That address cannot be turned into a QR code.' };
        return { image: await QRCode.toDataURL(url, { width: 720, margin: 0, errorCorrectionLevel: 'M', color: { dark: '#111111', light: '#0000' } }) };
      });

      // Colleagues

      on('person:join', ({ code, secret }) => {
        const board = boards.get(String(code ?? '').replace(/\s/g, ''));
        if (!board) return { error: 'No board has that code. Check the code on the big screen.' };
        if (typeof secret !== 'string' || !/^[0-9a-f]{32}$/.test(secret)) return { error: 'Refresh this page and try again.' };
        const { person, error } = board.join(secret);
        if (error) return { error };
        if (socket.data.seat) socket.leave(personRoom(socket.data.seat.board, socket.data.seat.person));
        socket.data.seat = { board, person };
        socket.join(personRoom(board, person));
        return { state: board.personView(person) };
      });
      const onPerson = (event, handler) => on(event, (payload) => {
        const { board, person } = socket.data.seat ?? {};
        if (!board || boards.get(board.code) !== board) return { error: 'This board has ended.' };
        const result = handler(board, person, payload);
        if (result.error) return result;
        const state = board.personView(person);
        socket.to(personRoom(board, person)).emit('state', state); // The same person on another tab.
        return { ...result, state };
      });
      onPerson('person:post', (board, person, payload) => board.post(person, payload));
      onPerson('person:edit', (board, person, payload) => board.edit(person, payload.id, payload));
      onPerson('person:delete', (board, person, payload) => board.withdraw(person, payload.id));
    });
  }

  return { attach, boards, photos, sweep: () => sweep() };
}
