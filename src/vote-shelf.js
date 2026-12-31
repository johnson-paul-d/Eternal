// Keeps the votes a host has prepared, so they are there wherever the host signs in. Each one is a small
// file attached to the private GitHub repository. It holds the names and the questions, never a result.
import { randomBytes } from 'node:crypto';
import { limit } from '../public/js/limit.js';
import { StorageProblem } from './github.js';

/** Where prepared votes are kept in the repository. */
export const VOTE_FILES = { tag: 'saved-votes', title: 'Saved votes', about: 'Votes prepared in the app: their names and questions, never any results. The app looks after these files. Keep this repository private.' };
const MAX_SAVED = 200;
const FILE = /^vote-([0-9a-f]{16})\.([0-9a-z]+)\.json$/; // vote . time it was saved
const TRIES = 3;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const isVoteId = (id) => typeof id === 'string' && /^[0-9a-f]{16}$/.test(id);

/** Stands in for the online storage where there is none. Votes then last until the app restarts. */
export function inMemory() {
  const kept = new Map(); // id -> { name, data }
  let last = 0;
  return {
    list: async () => [...kept].map(([id, { name }]) => ({ id, name, complete: true })),
    get: async (id) => kept.get(id)?.data ?? null,
    add: async (name, type, data) => { last += 1; kept.set(last, { name, data }); return last; },
    remove: async (id) => { kept.delete(id); },
  };
}

export class VoteShelf {
  #files;
  #retryMs;
  #known = new Map(); // id of a file -> the vote in it
  #download = limit(8);
  #last = Promise.resolve();

  /** `files` is a set of attachments, see openRepository. */
  constructor({ files, retryMs = 1500 }) {
    this.#files = files;
    this.#retryMs = retryMs;
  }

  /** Runs one change at a time, and tries again if GitHub only needs a moment. */
  #change(work) {
    const run = this.#last.then(async () => {
      for (let attempt = 1; ; attempt++) {
        try { return await work(); } catch (error) {
          if (!(error instanceof StorageProblem) || !error.retry || error.waitMs || attempt === TRIES) throw error;
          await sleep(this.#retryMs * attempt);
        }
      }
    });
    this.#last = run.catch(() => {});
    return run;
  }

  /** Every vote with its newest file, and all files it has. An older one can be left over from a change. */
  async #look() {
    const votes = new Map(); // vote -> { newest, saved, files }
    for (const file of await this.#files.list()) {
      const [, id, version] = file.name.match(FILE) ?? [];
      if (!id) continue;
      if (!votes.has(id)) votes.set(id, { newest: null, saved: 0, files: [] });
      const vote = votes.get(id);
      const saved = parseInt(version, 36);
      vote.files.push(file.id);
      if (file.complete && saved > vote.saved) Object.assign(vote, { newest: file.id, saved });
    }
    return votes;
  }

  async #read(file) {
    if (!this.#known.has(file)) {
      const data = await this.#files.get(file);
      try { this.#known.set(file, JSON.parse(data.toString())); } catch { return null; }
    }
    return this.#known.get(file);
  }

  /** Every saved vote, the newest first. */
  async list() {
    const found = await Promise.all([...await this.#look()].map(async ([id, { newest, saved }]) => {
      const vote = newest === null ? null : await this.#download(() => this.#read(newest));
      return vote && { ...vote, id, saved };
    }));
    return found.filter(Boolean).sort((a, b) => b.saved - a.saved);
  }

  /** Saves a vote. With the id of an earlier one, it replaces that, but only once the new one is safely there. */
  save({ id = randomBytes(8).toString('hex'), title, names, questions }) {
    return this.#change(async () => {
      const votes = await this.#look();
      const before = votes.get(id);
      if (!before && votes.size >= MAX_SAVED) throw new StorageProblem(`There is room for ${MAX_SAVED} saved votes. Delete some you no longer need.`);
      const saved = Math.max(Date.now(), (before?.saved ?? 0) + 1);
      const vote = { title, names, questions };
      this.#known.set(await this.#files.add(`vote-${id}.${saved.toString(36)}.json`, 'application/json', Buffer.from(JSON.stringify(vote))), vote);
      await this.#clear(before?.files ?? []).catch(() => {}); // Left over at worst. The next change tries again.
      return { ...vote, id, saved };
    });
  }

  /** Deletes a vote for good. */
  remove(id) {
    return this.#change(async () => this.#clear((await this.#look()).get(id)?.files ?? []));
  }

  async #clear(files) {
    for (const file of files) {
      await this.#files.remove(file);
      this.#known.delete(file);
    }
  }
}
