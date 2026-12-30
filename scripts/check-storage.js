// Tries out online saving with your real GitHub repository: saves a small test quiz with a photo, reads
// it back the way another computer would, and deletes it again. Then the same with a test poster. Your
// own quizzes and posters are not touched.
//   npm run check-storage
import assert from 'node:assert/strict';
import { openRepository } from '../src/github.js';
import { Library } from '../src/library.js';
import { PictureStore, keyOf } from '../src/pictures.js';
import { POSTER_FILES, PosterShelf } from '../src/posters.js';

const ID = 'storage-check';
const PHOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const key = process.env.QUIZ_STORAGE_KEY?.trim();
const name = process.env.QUIZ_STORAGE_REPO?.trim() || 'eternal-quizzes';
const api = process.env.QUIZ_STORAGE_API; // Only for trying this script itself.

if (!key) {
  console.error('There is no storage key yet. Paste it into the file .env, right after QUIZ_STORAGE_KEY=, and save.');
  process.exit(1);
}

/** A fresh copy of what the server uses. It knows nothing yet, like after a restart. */
function open() {
  const pictures = new PictureStore({ now: () => performance.now() });
  return { pictures, library: new Library({ repository: openRepository({ key, name, api }), pictures, gapMs: 0, gatherMs: 0 }) };
}
const done = async ({ stored, error, conflict }) => { assert.ok(!error && !conflict, error); await stored; };
let step = Date.now();
const say = (text) => { console.log(`  ok  ${text} (${((Date.now() - step) / 1000).toFixed(1)} s)`); step = Date.now(); };

try {
  const first = open();
  const before = (await first.library.list()).filter(({ id }) => id !== ID).length;
  say(`The key opens the repository "${name}". Quizzes in it: ${before}.`);

  const { link } = first.pictures.add(PHOTO);
  const question = { kind: 'pictures', text: 'Does saving work?', answers: ['Yes', 'No'], pictures: [link, link], correct: 0, timeLimit: 20 };
  await done(await first.library.save({ id: ID, by: 'check', quiz: { title: 'Storage check', questions: [question] } }));
  say('A test quiz with a photo was saved.');

  const second = open();
  const found = (await second.library.list()).find(({ id }) => id === ID);
  assert.ok(found, 'The test quiz was saved, but it could not be found again.');
  assert.equal(found.quiz.questions[0].text, question.text);
  const picture = await second.library.picture(keyOf(link));
  assert.equal(picture?.data.toString('base64'), PHOTO.split(',')[1], 'The photo came back different.');
  say('It came back unchanged, photo included.');

  await done(await second.library.save({ id: ID, by: 'check', base: found.version, quiz: { title: 'Storage check, changed', questions: [question] } }));
  await done(await second.library.remove(ID));
  const left = await open().library.list();
  assert.equal(left.length, before);
  say('It was changed, then deleted again. Nothing is left behind.');

  const shelf = () => new PosterShelf({ files: openRepository({ key, name, api }).attachments(POSTER_FILES) });
  const poster = { id: '00000000c4ec0000', name: 'Storage check', headline: 'Does saving work?', messages: 1, picture: Buffer.from('test'), pdf: Buffer.from('%PDF-1.7 test') };
  const posters = (await shelf().list()).filter(({ id }) => id !== poster.id).length;
  await shelf().add(poster);
  assert.equal((await shelf().list()).length, posters + 1);
  assert.deepEqual(await shelf().pdf(poster.id), poster.pdf, 'The poster came back different.');
  await shelf().remove(poster.id);
  assert.equal((await shelf().list()).length, posters);
  say(`A test poster was saved, read back and deleted again. Saved posters: ${posters}.`);
  console.log('\nPASSED: online saving works with your repository.');
} catch (error) {
  console.error(`\nFAILED: ${error.message}`);
  process.exitCode = 1;
}
