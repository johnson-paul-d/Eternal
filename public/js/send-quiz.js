// Sends a quiz to the server. Pictures go first, a few at a time, and the quiz follows with links to
// them. One big message would be cut off on a slow connection.
import { checkQuiz, imagesIn, mapImages } from './quiz-format.js';

const AT_ONCE = 3;
const TRIES = 4;
const sent = new Map(); // picture -> link, so a second game does not send everything again
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
 * Sends a quiz with `event`, adding `extra` to the message. onProgress(done, total) follows the pictures.
 * Resolves to the server's reply.
 */
export async function sendQuiz(ask, event, source, extra = {}, onProgress = () => {}) {
  const { quiz } = checkQuiz(source);
  const pictures = [...new Set(quiz.questions.flatMap(imagesIn))].filter((image) => image.startsWith('data:'));
  let reply;
  for (const attempt of [1, 2]) {
    const waiting = pictures.filter((picture) => !sent.has(picture));
    const total = waiting.length;
    let failed = null;
    let done = 0;
    if (total) onProgress(0, total);
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      while (waiting.length && !failed) {
        const picture = waiting.shift();
        const answer = await sendPicture(ask, picture);
        if (!answer.ok) { failed = answer; return; }
        sent.set(picture, answer.link);
        onProgress(done += 1, total);
      }
    }));
    if (failed) return failed;
    const questions = quiz.questions.map((question) => mapImages(question, (image) => sent.get(image) ?? image));
    reply = await ask(event, { ...extra, quiz: { ...quiz, questions } }, 20_000);
    // The server forgets pictures when it restarts. Then they all have to go again.
    if (!reply.missingPictures || attempt === 2) break;
    sent.clear();
  }
  return reply;
}
