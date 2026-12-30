// Keeps the host's quizzes online, so they are there wherever the host signs in. The server holds
// them in memory and writes changes to GitHub in the background, several at a time, because GitHub
// limits how often an app may write.
import { createHash } from 'node:crypto';
import { limit } from '../public/js/limit.js';
import { checkQuiz, imagesIn, isImageData, mapImages } from '../public/js/quiz-format.js';
import { StorageProblem } from './github.js';
import { isPictureLink, keyOf } from './pictures.js';

const MAX_QUIZZES = 300;
const COMMIT_BYTES = 4_000_000; // Many photos are written in parts of about this size.
const QUIZ_FILE = /^quizzes\/([\w-]{1,40})\.json$/;
const PICTURE_TYPES = ['webp', 'jpeg', 'png', 'gif'];

const fileOf = (id) => `quizzes/${id}.json`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const plural = (n, word, words = `${word}s`) => `${n} ${n === 1 ? word : words}`;
/** The id GitHub gives to these contents. It doubles as the version of a quiz. */
const idOf = (data) => createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex');
const linksIn = (quiz) => [...new Set(quiz.questions.flatMap(imagesIn).filter(isPictureLink))];
/** What signed-in hosts get to see of a quiz. */
const shown = ({ id, created, by, version, quiz }) => ({ id, created, by, version, quiz });

function fileText({ created, by, quiz }) {
  const { title, theme, settings, questions } = quiz;
  return `${JSON.stringify({ title, created, by, theme, settings, questions }, null, 1)}\n`;
}
function readFile(data) {
  let raw;
  try { raw = JSON.parse(data.toString()); } catch { return null; }
  if (!Array.isArray(raw?.questions)) return null;
  return { created: Number(raw.created) || 0, by: String(raw.by ?? ''), quiz: checkQuiz(raw, { draft: true }).quiz };
}

export class Library {
  #repository;
  #pictures;
  #tell;
  #times;
  #loaded = false;
  #id = '';
  #lookedAt = 0;
  #looking = null;
  #head = null; // the newest commit
  #files = new Map(); // path -> id of its contents on GitHub
  #quizzes = new Map(); // id -> { id, created, by, version, quiz }
  #waiting = new Map(); // path -> { data, title } still to be written. No data means: delete it.
  #listeners = []; // who wants to know when everything is written
  #writing = false;
  #nextAt = 0;
  #turns; // writes that may still follow each other quickly
  #turnsAt = Date.now();
  #trouble = null; // why the last attempt to write failed
  #stopping = false;
  #wake = () => {};
  #last = Promise.resolve();
  #fetching = new Map(); // picture key -> its download
  #tried = new Set(); // versions we tried to write, in case GitHub's answer got lost
  #download = limit(8);

  /**
   * `pictures` is the store in memory. onChange(change) hears about quizzes that were changed directly
   * on GitHub, or by another copy of the app.
   */
  constructor({ repository, pictures, onChange = () => {}, gapMs = 10_000, quick = 12, gatherMs = 400, retryMs = 2000 }) {
    this.#repository = repository;
    this.#pictures = pictures;
    this.#tell = onChange;
    this.#times = { gapMs, quick, gatherMs, retryMs };
    this.#turns = quick;
  }

  /** Loads everything ahead of time, so the first sign-in is quick. */
  start() {
    this.#look(0).catch((error) => console.warn(`Quizzes cannot be saved online. ${error.message}`));
  }

  // ---- Reading ---------------------------------------------------------------------------------

  /** Tells one repository from another, also if both have the same name. */
  get id() { return this.#id; }

  /** Every quiz. */
  async list() {
    try { await this.#look(2000); } catch (error) { if (!this.#loaded) throw error; }
    return [...this.#quizzes.values()].map(shown);
  }

  /** Resolves once it is known what is stored. Fails if GitHub cannot say. */
  ready() { return this.#look(Infinity); }

  /** Looks at GitHub if the last look is older than this. Another copy of the app may have written there. */
  async #look(maxAgeMs) {
    if (this.#loaded && Date.now() - this.#lookedAt < maxAgeMs) return;
    this.#looking ??= this.#alone(() => this.#read()).finally(() => { this.#looking = null; });
    await this.#looking;
  }

  /** Runs one conversation with GitHub at a time. */
  #alone(work) {
    const run = this.#last.then(work);
    this.#last = run.catch(() => {});
    return run;
  }

  async #read() {
    const latest = await this.#repository.read(this.#head);
    if (!latest) { this.#lookedAt = Date.now(); return; }
    const { id: repositoryId, head, files } = latest;
    const changed = [...files].filter(([path, id]) => QUIZ_FILE.test(path) && this.#files.get(path) !== id);
    const found = await Promise.all(changed.map(([path, version]) => this.#download(async () => {
      const entry = readFile(await this.#repository.file(version));
      if (!entry) console.warn(`"${path}" in the quiz storage is not a quiz, so it was skipped.`);
      return entry && { id: path.match(QUIZ_FILE)[1], version, ...entry };
    })));
    const news = [];
    for (const entry of found) {
      if (!entry) continue;
      if (this.#waiting.has(fileOf(entry.id))) {
        // Ours is about to replace a version that another copy of the app wrote. That one stays too, under its own name.
        if (this.#waiting.get(fileOf(entry.id)).data && !this.#tried.has(entry.version)) news.push(this.#keepBeside(entry));
        continue;
      }
      this.#quizzes.set(entry.id, entry);
      news.push(shown(entry));
    }
    for (const id of [...this.#quizzes.keys()]) {
      if (files.has(fileOf(id)) || this.#waiting.has(fileOf(id))) continue;
      this.#quizzes.delete(id);
      news.push({ id, gone: true });
    }
    this.#id = repositoryId;
    this.#head = head;
    this.#files = files;
    this.#lookedAt = Date.now();
    if (this.#loaded) news.forEach((change) => this.#tell(change));
    this.#loaded = true;
  }

  #keepBeside({ id, created, quiz, version }) {
    const copy = { id: `${id.slice(0, 30)}-${version.slice(0, 8)}`, created: created + 1, by: '', quiz: { ...quiz, title: `${quiz.title.slice(0, 64)} (other version)` } };
    const data = Buffer.from(fileText(copy));
    copy.version = idOf(data);
    this.#quizzes.set(copy.id, copy);
    this.#waiting.set(fileOf(copy.id), { data, title: copy.quiz.title });
    return shown(copy);
  }

  // ---- Changing --------------------------------------------------------------------------------

  /**
   * Saves a quiz. `base` is the version it was made from, and `by` says which browser made it.
   * Resolves to { version, change, stored }: tell the other hosts about `change`, and wait for
   * `stored` before calling it safe. Resolves to { conflict } if another browser changed it first.
   */
  async save({ id, created, by, base, quiz: raw }) {
    if (typeof id !== 'string' || !QUIZ_FILE.test(fileOf(id))) return { error: 'This quiz cannot be saved online.' };
    await this.#look(Infinity);
    const { quiz } = checkQuiz(raw, { draft: true });
    quiz.questions = quiz.questions.map((question) => mapImages(question, (image) => {
      if (!image.startsWith('data:')) return image;
      return isImageData(image) ? this.#pictures.add(image).link ?? '' : '';
    }));
    const links = linksIn(quiz);
    // A photo that is just being deleted has to be fetched first, to be written again.
    await Promise.all(links.filter((link) => this.#leaving(keyOf(link))).map((link) => this.picture(keyOf(link))));
    if (!links.every((link) => this.has(keyOf(link)))) return { error: 'Some pictures did not arrive. Try again.', missingPictures: true };

    const now = this.#quizzes.get(id);
    if (!now && this.#quizzes.size >= MAX_QUIZZES) return { error: `There is room for ${MAX_QUIZZES} quizzes online. Delete some you no longer need.` };
    const same = now && JSON.stringify(now.quiz) === JSON.stringify(quiz);
    if (now && !same && now.version !== base && now.by !== by) return { error: 'This quiz was changed on another computer.', conflict: shown(now) };
    if (same) return { version: now.version, stored: this.#written() };

    const entry = { id, created: Number(created) || Date.now(), by: String(by ?? '').slice(0, 40), quiz };
    const data = Buffer.from(fileText(entry));
    entry.version = idOf(data);
    this.#quizzes.set(id, entry);
    for (const key of links.map(keyOf)) {
      const path = this.#pictureFile(key);
      if (path && !this.#leaving(key)) continue; // Stored already, or on its way.
      const picture = this.#pictures.get(key);
      this.#waiting.set(path ?? `pictures/${key}.${picture.type.slice('image/'.length)}`, { data: picture.data });
    }
    this.#waiting.set(fileOf(id), { data, title: quiz.title });
    return { version: entry.version, change: shown(entry), stored: this.#written() };
  }

  /** Deletes a quiz, and the photos no other quiz uses. */
  async remove(id) {
    await this.#look(Infinity);
    const entry = this.#quizzes.get(id);
    if (!entry) return { stored: this.#written() };
    this.#quizzes.delete(id);
    this.#waiting.set(fileOf(id), { data: null, title: entry.quiz.title });
    const used = new Set([...this.#quizzes.values()].flatMap(({ quiz }) => linksIn(quiz)));
    for (const link of linksIn(entry.quiz)) {
      const path = this.#pictureFile(keyOf(link));
      if (path && !used.has(link)) this.#waiting.set(path, { data: null });
    }
    return { change: { id, gone: true }, stored: this.#written() };
  }

  // ---- Pictures --------------------------------------------------------------------------------

  #pictureFile(key) {
    return PICTURE_TYPES.map((type) => `pictures/${key}.${type}`).find((path) => this.#files.has(path) || this.#waiting.get(path)?.data);
  }
  #leaving(key) {
    const change = this.#waiting.get(this.#pictureFile(key));
    return Boolean(change && !change.data);
  }

  has(key) { return this.#pictures.has(key) || Boolean(this.#pictureFile(key)); }

  /** Brings a picture into memory. Resolves to undefined if it is not stored. */
  async picture(key) {
    const kept = this.#pictures.get(key);
    if (kept) return kept;
    const path = this.#pictureFile(key);
    if (!path) return undefined;
    if (!this.#fetching.has(key)) {
      const type = `image/${path.split('.').at(-1)}`;
      this.#fetching.set(key, this.#download(async () => this.#waiting.get(path)?.data ?? this.#repository.file(this.#files.get(path)))
        .then((data) => this.#pictures.put(key, type, data))
        .finally(() => this.#fetching.delete(key)));
    }
    return this.#fetching.get(key);
  }

  // ---- Writing to GitHub -----------------------------------------------------------------------

  /** Resolves once everything that is waiting now is safely on GitHub. */
  #written() {
    if (!this.#waiting.size) return Promise.resolve();
    // While GitHub is not working, say so at once. The app keeps trying in the background.
    if (this.#trouble?.retry && !this.#stopping) return Promise.reject(this.#trouble);
    return new Promise((resolve, reject) => {
      this.#listeners.push({ resolve, reject });
      this.#write();
    });
  }

  async #write() {
    if (this.#writing) return;
    this.#writing = true;
    for (let failures = 0; this.#waiting.size;) {
      await this.#pause(Math.max(this.#times.gatherMs, this.#nextAt - Date.now()));
      const listeners = this.#listeners.splice(0);
      try {
        await this.#alone(() => this.#writeAll());
        failures = 0;
        this.#trouble = null;
        this.#takeTurn();
        for (const { resolve } of listeners) resolve();
      } catch (error) {
        failures += 1;
        this.#trouble = error instanceof StorageProblem ? error : new StorageProblem('Saving online did not work.', { retry: true });
        if (this.#trouble !== error) console.error('Problem while saving online:', error);
        for (const { reject } of [...listeners, ...this.#listeners.splice(0)]) reject(this.#trouble);
        if (!this.#trouble.retry || this.#stopping) break; // The next save tries again.
        this.#nextAt = Date.now() + Math.max(this.#trouble.waitMs, Math.min(60_000, this.#times.retryMs * 2 ** (failures - 1)));
      }
    }
    this.#writing = false;
    if (!this.#waiting.size) for (const { resolve } of this.#listeners.splice(0)) resolve();
  }

  /**
   * Decides when the next write may start. GitHub allows about 500 an hour. So a dozen may follow each
   * other right away, which is plenty for normal changes, and during long sessions they are spread out.
   */
  #takeTurn() {
    const { gapMs, quick } = this.#times;
    const now = Date.now();
    this.#turns = Math.min(quick, this.#turns + (now - this.#turnsAt) / gapMs) - 1;
    this.#turnsAt = now;
    this.#nextAt = now + Math.max(0, 1 - this.#turns) * gapMs;
  }

  #pause(ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, this.#stopping ? 0 : ms);
      this.#wake = () => { clearTimeout(timer); resolve(); };
    });
  }

  /** Writes everything that is waiting. Photos go first, so a quiz never points to one that is not there. */
  async #writeAll() {
    const batch = [...this.#waiting];
    const isNewPhoto = ([path, { data }]) => data && path.startsWith('pictures/');
    const parts = [[]];
    let size = 0;
    for (const item of batch.filter(isNewPhoto)) {
      size += item[1].data.length;
      if (size > COMMIT_BYTES && parts.at(-1).length) { parts.push([]); size = item[1].data.length; }
      parts.at(-1).push(item);
    }
    const rest = batch.filter((item) => !isNewPhoto(item));
    const last = parts.pop();
    for (const part of parts) await this.#commit(part, `Add ${plural(part.length, 'photo')}`);

    const titles = (kept) => rest.filter(([path, { data }]) => QUIZ_FILE.test(path) && Boolean(data) === kept).map(([, { title }]) => title || 'Untitled quiz');
    const say = (verb, names) => names.length && `${verb} ${names.length === 1 ? `"${names[0]}"` : plural(names.length, 'quiz', 'quizzes')}`;
    await this.#commit([...last, ...rest], [say('Save', titles(true)), say('Delete', titles(false))].filter(Boolean).join(', ') || 'Tidy up');
  }

  async #commit(changes, message) {
    const write = changes.filter(([, { data }]) => data).map(([path, { data }]) => ({ path, data }));
    for (let tries = 1; ; tries++) {
      const remove = changes.filter(([path, { data }]) => !data && this.#files.has(path)).map(([path]) => path);
      if (!write.length && !remove.length) break;
      write.forEach(({ data }) => this.#tried.add(idOf(data)));
      try {
        this.#head = await this.#repository.commit({ head: this.#head, message, write, remove });
        break;
      } catch (error) {
        if (!error.stale || tries === 4) throw error;
        await sleep(300 * tries);
        await this.#read(); // Someone else wrote there. Carry on from what they left.
      }
    }
    for (const [path, change] of changes) {
      if (change.data) this.#files.set(path, idOf(change.data));
      else this.#files.delete(path);
      if (change.data) this.#tried.delete(idOf(change.data));
      if (this.#waiting.get(path) === change) this.#waiting.delete(path);
    }
    this.#lookedAt = Date.now();
  }

  /** Writes what is still waiting straight away. For when the server is about to stop. */
  async finish(maxMs = 10_000) {
    if (!this.#waiting.size) return;
    this.#stopping = true;
    const done = this.#written().catch(() => {});
    this.#wake();
    await Promise.race([done, new Promise((resolve) => setTimeout(resolve, maxMs).unref())]);
  }
}
