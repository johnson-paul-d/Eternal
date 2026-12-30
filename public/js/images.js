import { LIMITS } from './quiz-format.js';

/**
 * Turns a picture file into compact text that can be saved with the quiz. Large photos are scaled
 * down, because the browser only has a few megabytes for all quizzes together.
 */
export async function readPicture(file) {
  if (!/^image\/(png|jpeg|webp|gif|avif|bmp)$/.test(file.type)) throw new Error('Choose a picture file, such as JPG, PNG or WebP.');
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error('That picture could not be opened. Try saving it as a JPG first.'); }
  for (const [width, quality] of [[1280, 0.82], [1100, 0.72], [900, 0.6]]) {
    const scale = Math.min(1, width / bitmap.width, 800 / bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    // WebP keeps see-through areas. Browsers that cannot write it hand back a PNG instead.
    const data = canvas.toDataURL('image/webp', quality);
    if (data.length <= LIMITS.imageData * 0.6) return data;
  }
  throw new Error('That picture is too detailed to store. Try a smaller one.');
}
