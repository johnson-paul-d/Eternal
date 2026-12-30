// The rules of one Photo Board: who may write, how much, and what each audience can see.
// Nothing here knows about sockets, HTTP or the quiz.

export const BOARD_LIMITS = {
  name: 40, headline: 60, author: 40, message: 200, perPerson: 5, messages: 150, people: 200,
};

// Invisible direction marks and control characters could garble the wall and the PDF.
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
const letters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Counts what a person would call characters, so an emoji or a Tamil letter counts once. */
export const lengthOf = (text) => [...letters.segment(text)].length;

export function tidy(value) {
  if (typeof value !== 'string' || value.length > 5000) return '';
  const text = value.normalize('NFC').replace(HIDDEN, '').replace(/\s+/g, ' ').trim();
  return text.replace(/[\u200c\u200d\ufe0f]/g, '') ? text : '';
}

function field(value, limit, empty, long) {
  const text = tidy(value);
  if (!text) return { error: empty };
  if (lengthOf(text) > limit || text.length > limit * 12) return { error: long };
  return { text };
}

export function checkDetails({ name, headline }) {
  const who = field(name, BOARD_LIMITS.name, "Enter the person's name.", `Use ${BOARD_LIMITS.name} characters or fewer for the name.`);
  if (who.error) return who;
  const line = field(headline, BOARD_LIMITS.headline, 'Enter a headline.', `Use ${BOARD_LIMITS.headline} characters or fewer for the headline.`);
  if (line.error) return line;
  return { name: who.text, headline: line.text };
}

export class Board {
  constructor({ code, name, headline, photo, clock, newId, onChange }) {
    Object.assign(this, { code, name, headline, photo, clock, newId, onChange });
    this.locked = false;
    this.people = new Map(); // secret -> { id, requests }
    this.messages = new Map(); // id -> { id, owner, author, text, order }
    this.sent = 0;
    this.#touch();
  }

  /** The same secret always gets the same person back, so a refresh keeps their messages. */
  join(secret) {
    let person = this.people.get(secret);
    if (!person) {
      if (this.people.size >= BOARD_LIMITS.people) return { error: 'This board is full.' };
      person = { id: this.newId(), requests: new Map() };
      this.people.set(secret, person);
      this.#touch();
    }
    return { person };
  }

  /** `requestId` makes retries safe: sending the same one twice adds one message. */
  post(person, { author, text, requestId }) {
    if (person.requests.has(requestId)) return { id: person.requests.get(requestId) };
    if (this.locked) return { error: 'The host has closed this board to new messages.' };
    const checked = this.#check(author, text);
    if (checked.error) return checked;
    if (this.ownedBy(person).length >= BOARD_LIMITS.perPerson) return { error: `You can write up to ${BOARD_LIMITS.perPerson} messages. Edit or delete one instead.` };
    if (this.messages.size >= BOARD_LIMITS.messages) return { error: 'This board is full.' };
    const message = { id: this.newId(), owner: person.id, order: this.sent++, ...checked };
    this.messages.set(message.id, message);
    if (typeof requestId === 'string' && requestId.length <= 64) person.requests.set(requestId, message.id);
    this.#changed();
    return { id: message.id };
  }

  edit(person, id, { author, text }) {
    const message = this.#own(person, id);
    if (message.error) return message;
    const checked = this.#check(author, text);
    if (checked.error) return checked;
    Object.assign(message, checked);
    this.#changed();
    return { id };
  }

  withdraw(person, id) {
    const message = this.#own(person, id);
    if (message.error) return message;
    this.messages.delete(id);
    this.#changed();
    return {};
  }

  // ---- Host only ----

  remove(id) {
    if (!this.messages.delete(id)) return { error: 'That message has already gone.' };
    this.#changed();
    return {};
  }

  setLocked(locked) {
    this.locked = locked === true;
    this.#changed();
    return {};
  }

  // ---- Views ----

  ownedBy(person) { return [...this.messages.values()].filter((message) => message.owner === person.id); }

  #details() {
    return { code: this.code, name: this.name, headline: this.headline, photoUrl: `/board/photo/${this.photo.key}`, locked: this.locked };
  }

  personView(person) {
    return { ...this.#details(), yours: this.ownedBy(person).map(({ id, author, text }) => ({ id, author, text })) };
  }

  hostView() {
    return { ...this.#details(), messages: [...this.messages.values()].map(({ id, author, text, order }) => ({ id, author, text, order })) };
  }

  #check(author, text) {
    // A name is optional. Without one, nobody can tell who wrote the message, the host included.
    const who = tidy(author) ? field(author, BOARD_LIMITS.author, '', `Use ${BOARD_LIMITS.author} characters or fewer for your name.`) : { text: '' };
    if (who.error) return who;
    const words = field(text, BOARD_LIMITS.message, 'Write a message first.', `Keep your message to ${BOARD_LIMITS.message} characters.`);
    if (words.error) return words;
    return { author: who.text, text: words.text };
  }

  #own(person, id) {
    if (this.locked) return { error: 'The host has closed this board, so messages can no longer be changed.' };
    const message = this.messages.get(id);
    return message && message.owner === person.id ? message : { error: 'That message is no longer on the board.' };
  }

  #touch() { this.lastActivity = this.clock.now(); }
  #changed() { this.#touch(); this.onChange(); }
}
