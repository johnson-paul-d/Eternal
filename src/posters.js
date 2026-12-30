// Keeps finished posters for the host, as files attached to the private GitHub repository. Each poster
// is a PDF, plus a small file with its details and a preview for the list.
import { StorageProblem } from './github.js';

/** Where posters are kept in the repository. */
export const POSTER_FILES = { tag: 'saved-posters', title: 'Saved posters', about: 'Finished posters from the Photo Board. The app looks after these files. Keep this repository private.' };
const MAX_POSTERS = 450; // GitHub takes 1000 files, and each poster needs two.
const FILE = /^([0-9a-f]{16})\.([0-9a-z]+)\.(pdf|json)$/; // poster . version . kind
const TRIES = 3;
const AT_ONCE = 8;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const isPosterId = (id) => typeof id === 'string' && /^[0-9a-f]{16}$/.test(id);

function readDetails(data) {
  let raw = null;
  try { raw = JSON.parse(data.toString()); } catch { /* The poster itself can still be downloaded. */ }
  return {
    name: String(raw?.name ?? 'Poster'), headline: String(raw?.headline ?? ''), messages: Number(raw?.messages) || 0, made: Number(raw?.made) || 0,
    picture: /^data:image\/jpeg;base64,[\w+/=]+$/.test(raw?.picture) ? raw.picture : '',
  };
}

export class PosterShelf {
  #files;
  #retryMs;
  #details = new Map(); // id of a details file -> what it says
  #known = new Map(); // poster -> { pdf, json }, the ids of its files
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

  /** Every file, grouped by poster. Only a version with both of its files counts as saved. */
  async #look() {
    const posters = new Map(); // poster -> { files, versions }
    for (const file of await this.#files.list()) {
      const [, id, version, kind] = file.name.match(FILE) ?? [];
      if (!id) continue;
      if (!posters.has(id)) posters.set(id, { files: [], versions: new Map() });
      const { files, versions } = posters.get(id);
      files.push(file.id);
      if (file.complete) versions.set(version, { ...versions.get(version), [kind]: file.id });
    }
    this.#known.clear();
    for (const [id, { versions }] of posters) {
      const whole = [...versions].filter(([, { pdf, json }]) => pdf && json).sort(([a], [b]) => parseInt(b, 36) - parseInt(a, 36))[0];
      if (whole) this.#known.set(id, whole[1]);
    }
    return posters;
  }

  /** Every saved poster, the newest first. */
  async list() {
    await this.#look();
    const known = [...this.#known];
    const unread = known.filter(([, { json }]) => !this.#details.has(json));
    for (let i = 0; i < unread.length; i += AT_ONCE) {
      await Promise.all(unread.slice(i, i + AT_ONCE).map(async ([, { json }]) => {
        const data = await this.#files.get(json);
        if (data) this.#details.set(json, readDetails(data));
      }));
    }
    return known.filter(([, { json }]) => this.#details.has(json)).map(([id, { json }]) => ({ id, ...this.#details.get(json) })).sort((a, b) => b.made - a.made);
  }

  /** Saves a poster. One with the same id is replaced, but only once the new one is safely there. */
  add({ id, name, headline, messages, picture, pdf }) {
    return this.#change(async () => {
      const posters = await this.#look();
      if (!this.#known.has(id) && this.#known.size >= MAX_POSTERS) throw new StorageProblem(`There is room for ${MAX_POSTERS} saved posters. Delete some you no longer need.`);
      const made = Date.now();
      const details = { name, headline, messages, made, picture: `data:image/jpeg;base64,${picture.toString('base64')}` };
      const version = `${id}.${made.toString(36)}`;
      const files = {
        pdf: await this.#files.add(`${version}.pdf`, 'application/pdf', pdf),
        json: await this.#files.add(`${version}.json`, 'application/json', Buffer.from(JSON.stringify(details))),
      };
      this.#known.set(id, files);
      this.#details.set(files.json, details);
      await this.#clear(posters.get(id)?.files ?? []).catch(() => {}); // Left over at worst. The next change tries again.
    });
  }

  /** The PDF, or null if there is no such poster. */
  async pdf(id) {
    const file = this.#known.get(id)?.pdf;
    const data = file && await this.#files.get(file);
    if (data) return data;
    await this.#look(); // Another copy of the app may have saved or replaced it.
    return this.#known.has(id) ? this.#files.get(this.#known.get(id).pdf) : null;
  }

  /** Deletes a poster for good. */
  remove(id) {
    return this.#change(async () => {
      await this.#clear((await this.#look()).get(id)?.files ?? []);
      this.#known.delete(id);
    });
  }

  async #clear(files) {
    for (const file of files) {
      await this.#files.remove(file);
      this.#details.delete(file);
    }
  }
}
