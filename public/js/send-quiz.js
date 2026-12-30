// Sends a quiz to the server. Pictures go first, a few at a time, and the quiz follows with links to
// them. One big message would be cut off on a slow connection.
import { limit } from './limit.js';
import { linkOf, pictureFrom } from './picture-links.js';
import { checkQuiz, imagesIn, mapImages } from './quiz-format.js';

const TRIES = 4;
const inTurn = limit(3);
const sent = new Map(); // picture -> its link on the server
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isData = (picture) => picture.startsWith('data:');

/** Sends one picture, trying again if the connection drops. Resolves to the server's reply. */
async function sendPicture(ask, data) {
  for (let left = TRIES; ; left--) {
    const reply = await ask('host:picture', { data }, 30_000);
    // After a reconnect the page signs in again by itself, which takes a moment.
    if (reply.ok || left <= 1 || !(reply.offline || reply.signedOut)) return reply;
    await pause(1500);
  }
}

/**
 * Makes sure the server has these pictures, and sends only those it does not have. Ones that cannot be
 * found anywhere any more are added to `lost`. Resolves to the server's reply if something went wrong.
 */
async function sendPictures(ask, pictures, { draft, lost, onProgress }) {
  const unsure = pictures.filter((picture) => !sent.has(picture) && !lost.has(picture));
  if (!unsure.length) return null;
  const links = new Map(await Promise.all(unsure.map(async (picture) => [picture, await linkOf(picture)])));
  const { missing, ...answer } = await ask('host:missing', { links: [...links.values()].filter((link) => !isData(link)) });
  // Without an answer nothing is known, so nothing may count as lost. A game can still start with what is here.
  if (!missing && (draft || answer.offline || answer.signedOut)) return answer;
  const isThere = (picture) => (missing ? !isData(links.get(picture)) && !missing.includes(links.get(picture)) : !isData(picture));
  for (const picture of unsure) if (isThere(picture)) sent.set(picture, links.get(picture));

  const waiting = unsure.filter((picture) => !sent.has(picture));
  let failed = null;
  let done = 0;
  if (waiting.length) onProgress(0, waiting.length);
  await Promise.all(waiting.map((picture) => inTurn(async () => {
    if (failed) return;
    if (!sent.has(picture)) { // Another quiz may have sent it by now.
      let data = picture;
      try { if (!isData(picture)) data = await pictureFrom(picture, 'force-cache'); } catch { failed = { ok: false, offline: true, error: 'A picture could not be loaded.' }; return; }
      const reply = data ? await sendPicture(ask, data) : null;
      if (!reply) lost.add(picture);
      else if (!reply.ok) { failed = reply; return; } else sent.set(picture, reply.link);
    }
    onProgress(done += 1, waiting.length);
  })));
  return failed;
}

/**
 * Sends a quiz with `event`, adding `extra` to the message. onProgress(done, total) follows the pictures.
 * A `draft` is sent as it is, finished or not. Resolves to the server's reply, with `lost` naming any
 * pictures that had to be left out because they do not exist any more.
 */
export async function sendQuiz(ask, event, source, { extra = {}, draft = false, wait = 20_000, onProgress = () => {} } = {}) {
  const { quiz } = checkQuiz(source, { draft });
  const pictures = [...new Set(quiz.questions.flatMap(imagesIn))].filter((image) => isData(image) || image.startsWith('/picture/'));
  const lost = new Set();
  let reply;
  for (const attempt of [1, 2]) {
    const failed = await sendPictures(ask, pictures, { draft, lost, onProgress });
    if (failed) return failed;
    const swap = (image) => (lost.has(image) ? '' : sent.get(image) ?? image);
    reply = await ask(event, { ...extra, quiz: { ...quiz, questions: quiz.questions.map((question) => mapImages(question, swap)) } }, wait);
    // The server forgets pictures when it restarts. Then they have to go again.
    if (!reply.missingPictures || attempt === 2) break;
    sent.clear();
  }
  return { ...reply, lost: [...lost] };
}
