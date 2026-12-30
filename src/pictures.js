import { createHash } from 'node:crypto';

const linkTo = (key) => `/picture/${key}`;
const keyOf = (link) => link.slice('/picture/'.length);
export const isPictureLink = (image) => /^\/picture\/[0-9a-f]{32}$/.test(image);

/**
 * Keeps uploaded pictures in memory while games use them. Nothing is written to disk.
 * A picture's link is made from its contents, so it cannot be guessed, and the same picture is only
 * kept once.
 */
export class PictureStore {
  #pictures = new Map(); // key -> { type, data, users: the games showing it, added }
  #bytes = 0;

  constructor({ now, maxBytes = 150_000_000, spareMs = 30 * 60_000 }) {
    this.now = now;
    this.maxBytes = maxBytes;
    this.spareMs = spareMs;
  }

  /** Keeps a picture that has already been checked. Returns { link } or { error }. */
  add(dataUrl) {
    const key = createHash('sha256').update(dataUrl).digest('hex').slice(0, 32);
    const known = this.#pictures.get(key);
    if (known) {
      known.added = this.now();
      return { link: linkTo(key) };
    }
    const [, type, text] = dataUrl.match(/^data:(image\/[a-z]+);base64,(.*)$/);
    const data = Buffer.from(text, 'base64');
    if (this.#bytes + data.length > this.maxBytes) this.sweep(0);
    if (this.#bytes + data.length > this.maxBytes) return { error: 'There is no room for more pictures on the server. End a game you no longer need, then try again.' };
    this.#pictures.set(key, { type, data, users: new Set(), added: this.now() });
    this.#bytes += data.length;
    return { link: linkTo(key) };
  }

  get(key) { return this.#pictures.get(key); }
  get size() { return this.#pictures.size; }

  /** Marks pictures as used by a game, so they stay. Returns false, and marks nothing, if one is missing. */
  claim(images, game) {
    const keys = images.filter(isPictureLink).map(keyOf);
    if (keys.some((key) => !this.#pictures.has(key))) return false;
    for (const key of keys) this.#pictures.get(key).users.add(game);
    return true;
  }

  release(game) {
    for (const picture of this.#pictures.values()) picture.users.delete(game);
  }

  /** Drops pictures no game uses. New ones get some time first: their game may be about to start. */
  sweep(spareMs = this.spareMs) {
    for (const [key, { users, added, data }] of this.#pictures) {
      if (users.size || this.now() - added < spareMs) continue;
      this.#pictures.delete(key);
      this.#bytes -= data.length;
    }
  }
}
