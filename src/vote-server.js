// Connects voting games to the web. They share the quiz's web server and nothing else: they have their
// own addresses (/vote), socket namespace, codes, sign-in and memory.
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import express from 'express';
import QRCode from 'qrcode';
import { StorageProblem, openRepository } from './github.js';
import { VOTE_FILES, VoteShelf, inMemory, isVoteId } from './vote-shelf.js';
import { Vote, checkSetup } from './vote.js';

const PAGES = fileURLToPath(new URL('../public/vote', import.meta.url));
const MAX_VOTES = 5;
const IDLE_VOTE_MS = 12 * 60 * 60 * 1000; // Long enough for a dinner between the votes and the winners.
const SESSION_MS = 24 * 60 * 60 * 1000;
const MAX_WRONG_PASSWORDS = 30; // per minute
const MAX_REQUESTS = 40; // per phone, every 10 seconds
const LOCK = 'aes-256-gcm';
const HOSTS = 'hosts'; // Everyone signed in as host, on any computer.

/**
 * Seals a backup, so it can wait in the host's browser without giving away the results. The key comes
 * from the host password, so the server can open it again after a restart.
 */
export function makeSeal(password) {
  let key;
  const getKey = () => { key ??= promisify(scrypt)(password, 'eternal-vote', 32); return key; };
  return {
    async close(data) {
      const start = randomBytes(12);
      const lock = createCipheriv(LOCK, await getKey(), start);
      const hidden = Buffer.concat([lock.update(JSON.stringify(data)), lock.final()]);
      return Buffer.concat([start, lock.getAuthTag(), hidden]).toString('base64');
    },
    /** Resolves to null if it was changed, or sealed with another password. */
    async open(sealed) {
      try {
        const bytes = Buffer.from(sealed, 'base64');
        const lock = createDecipheriv(LOCK, await getKey(), bytes.subarray(0, 12), { authTagLength: 16 });
        lock.setAuthTag(bytes.subarray(12, 28));
        return JSON.parse(Buffer.concat([lock.update(bytes.subarray(28)), lock.final()]).toString());
      } catch { return null; }
    },
  };
}

/**
 * Adds the voting pages to `app`. Call it before any catch-all route. `storage` ({ key, name }) says where
 * to save prepared votes online. Without it, they last until the app restarts.
 * Returns { attach(io), votes, sweep } where attach() adds the live connection.
 */
export function mountVote(app, { hostPassword, clock, storage = null }) {
  const votes = new Map(); // code -> Vote
  const over = new Set(); // codes of votes that have ended, so phones that come back can be told
  const sessions = new Map(); // host token -> expiry
  const seal = makeSeal(hostPassword ?? '');
  const shelf = new VoteShelf({ files: storage ? openRepository(storage).attachments(VOTE_FILES) : inMemory(), retryMs: storage?.retryMs });
  let wrongPasswords = [];
  let io = null;

  const router = express.Router();
  router.get('/', (req, res) => res.sendFile('index.html', { root: PAGES }));
  router.get('/host', (req, res) => res.sendFile('host.html', { root: PAGES }));
  app.use('/vote', router);

  const signedIn = (token) => typeof token === 'string' && sessions.get(token) > clock.now();
  const hostRoom = (vote) => `host:${vote.code}`;
  const crowdRoom = (vote) => `phones:${vote.code}`;
  const phoneRoom = (vote, phone) => `phone:${vote.code}:${phone.id}`;

  /** Gives every host page the newest backup. It is unreadable there, and only this server can open it. */
  function handBackup(vote) {
    seal.close(vote.backup()).then((sealed) => io.to(hostRoom(vote)).emit('backup', { code: vote.code, sealed }))
      .catch((error) => console.error(`Voting problem in the backup: ${error.name}`));
  }
  function tell(vote, audience) {
    io.to(hostRoom(vote)).emit('state', vote.hostView());
    if (audience !== 'all') return;
    io.to(crowdRoom(vote)).emit('state', vote.phoneView());
    handBackup(vote);
  }
  function endVote(vote) {
    votes.delete(vote.code);
    over.add(vote.code);
    const rooms = [hostRoom(vote), crowdRoom(vote)];
    io.to(rooms).emit('ended', { code: vote.code });
    io.in(rooms).socketsLeave(rooms);
  }
  function sweep() {
    for (const vote of votes.values()) if (clock.now() - vote.lastActivity > IDLE_VOTE_MS) endVote(vote);
    for (const [token, expires] of sessions) if (expires <= clock.now()) sessions.delete(token);
  }

  const digest = (value) => createHash('sha256').update(String(value)).digest();
  function wrongPassword(password) {
    if (!hostPassword) return 'The server has no host password yet. Set HOST_PASSWORD and restart it.';
    wrongPasswords = wrongPasswords.filter((time) => clock.now() - time < 60_000);
    if (wrongPasswords.length >= MAX_WRONG_PASSWORDS) return 'Too many wrong passwords. Wait a minute and try again.';
    if (typeof password === 'string' && timingSafeEqual(digest(password), digest(hostPassword))) return null;
    wrongPasswords.push(clock.now());
    return 'That password is not right.';
  }
  const openVotes = () => [...votes.values()].map((vote) => {
    const { code, title, phase, number, count, phones } = vote.hostView();
    return { code, title, phase, number, count, phones };
  });

  function attach(server) {
    io = server.of('/vote');
    setInterval(sweep, 10 * 60 * 1000).unref();

    io.on('connection', (socket) => {
      let requests = 0;
      let since = clock.now();
      const on = (event, handler) => socket.on(event, async (payload, reply) => {
        const respond = typeof reply === 'function' ? reply : () => {};
        try {
          if (clock.now() - since > 10_000) { requests = 0; since = clock.now(); }
          requests += 1;
          if (requests > MAX_REQUESTS && !signedIn(socket.data.token)) { respond({ ok: false, error: 'That was too fast. Wait a few seconds.' }); return; }
          const result = await handler(payload && typeof payload === 'object' ? payload : {});
          respond({ ...result, ok: !result.error });
        } catch (error) {
          if (error instanceof StorageProblem) { respond({ ok: false, error: error.message }); return; }
          console.error(`Voting problem in "${event}": ${error.name}`); // Never what was sent.
          respond({ ok: false, error: 'Something went wrong. Try again.' });
        }
      });
      const onHost = (event, handler) => on(event, (payload) => (signedIn(socket.data.token) ? handler(payload) : { error: 'Sign in as host first.', signedOut: true }));
      const onHostVote = (event, handler) => onHost(event, (payload) => {
        const vote = votes.get(payload.code);
        return vote ? handler(vote, payload) : { error: 'That vote is not open any more.' };
      });

      // Host

      const watch = (vote) => {
        socket.join(hostRoom(vote));
        handBackup(vote);
        return { state: vote.hostView() };
      };
      on('host:login', ({ password }) => {
        const error = wrongPassword(password);
        if (error) return { error };
        const token = randomBytes(32).toString('hex');
        sessions.set(token, clock.now() + SESSION_MS);
        socket.data.token = token;
        socket.join(HOSTS);
        return { token, open: openVotes() };
      });
      on('host:resume', ({ token }) => {
        if (!signedIn(token)) return { error: 'Sign in again.' };
        socket.data.token = token;
        socket.join(HOSTS);
        return { open: openVotes() };
      });

      // Prepared votes. Other pages where a host is signed in hear that something changed, and look again.
      onHost('host:votes', async () => {
        const reply = { saved: null, isOnline: Boolean(storage) };
        try { reply.saved = await shelf.list(); } catch (error) {
          if (!(error instanceof StorageProblem)) throw error;
          reply.trouble = error.message; // The votes that are open now do not depend on the storage.
        }
        return { ...reply, open: openVotes() };
      });
      onHost('host:save', async ({ id, ...payload }) => {
        const { error, ...setup } = checkSetup(payload);
        if (error) return { error };
        if (id !== undefined && !isVoteId(id)) return { error: 'This vote cannot be saved.' };
        const vote = await shelf.save({ id, ...setup });
        socket.to(HOSTS).emit('votes');
        return { vote };
      });
      onHost('host:discard', async ({ id }) => {
        await shelf.remove(id);
        socket.to(HOSTS).emit('votes');
        return {};
      });
      onHost('host:create', (payload) => {
        const { error, ...setup } = checkSetup(payload);
        if (error) return { error };
        if (votes.size >= MAX_VOTES) return { error: `Only ${MAX_VOTES} votes can be open at once. End one first.` };
        let code;
        do code = String(randomInt(100_000, 1_000_000)); while (votes.has(code) || over.has(code));
        const vote = new Vote({ ...setup, code, clock, onChange: tell });
        votes.set(code, vote);
        return watch(vote);
      });
      onHost('host:restore', async ({ sealed }) => {
        const saved = await seal.open(sealed);
        if (saved?.version !== 1) return { error: 'This backup cannot be opened. The host password may have changed.' };
        if (over.has(saved.code)) return { error: 'This vote has ended.' };
        // If the vote is still open here, that is the newest version of it.
        if (!votes.has(saved.code)) votes.set(saved.code, Vote.restore(saved, { clock, onChange: tell }));
        return watch(votes.get(saved.code));
      });
      onHostVote('host:open', watch);
      onHostVote('host:next', (vote, { step }) => vote.next(step));
      onHostVote('host:end', (vote) => { endVote(vote); return {}; });
      onHost('host:qr', async ({ url }) => {
        if (typeof url !== 'string' || url.length > 300 || !/^https?:\/\//.test(url)) return { error: 'That address cannot be turned into a QR code.' };
        return { image: await QRCode.toDataURL(url, { width: 640, margin: 2, errorCorrectionLevel: 'M' }) };
      });

      // Phones

      const stand = () => {
        const { vote, phone } = socket.data.seat ?? {};
        if (!vote) return;
        socket.data.seat = null;
        socket.leave(phoneRoom(vote, phone));
        socket.leave(crowdRoom(vote));
        vote.leave(phone);
      };
      on('phone:join', ({ code: raw, secret }) => {
        const code = String(raw ?? '').replace(/\s/g, '');
        const vote = votes.get(code);
        if (!vote) return over.has(code) ? { error: 'This vote has ended.', over: true } : { error: 'No vote has that code. Check the code on the big screen.', unknown: true };
        if (typeof secret !== 'string' || !/^[0-9a-f]{32}$/.test(secret)) return { error: 'Refresh this page and try again.' };
        const { phone, error } = vote.join(secret);
        if (error) return { error };
        stand();
        socket.data.seat = { vote, phone };
        socket.join([phoneRoom(vote, phone), crowdRoom(vote)]);
        vote.arrive(phone);
        return { state: vote.phoneView(phone) };
      });
      on('phone:vote', ({ step, choice }) => {
        const { vote, phone } = socket.data.seat ?? {};
        if (!vote || votes.get(vote.code) !== vote) return { error: 'This vote has ended.' };
        const result = vote.vote(phone, step, choice);
        if (!result.error) socket.to(phoneRoom(vote, phone)).emit('state', vote.phoneView(phone)); // The same phone in another tab.
        return result;
      });
      on('ping:check', () => ({}));
      socket.on('disconnect', stand);
    });
  }

  return { attach, votes, sweep };
}
