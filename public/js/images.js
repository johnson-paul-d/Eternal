import { LIMITS } from './quiz-format.js';

/**
 * How large pictures are kept, by where they are used. Phones download answer pictures too, so
 * those are the smallest.
 */
const SIZES = {
  answer: { width: 720, height: 720 },
  picture: { width: 1280, height: 1000 },
  background: { width: 1920, height: 1080 },
};

/**
 * Turns a picture file into compact text that can be saved with the quiz. Large photos are scaled
 * down, and squeezed harder if they are still too big.
 */
export async function readPicture(file, use = 'picture') {
  if (!/^image\/(png|jpeg|webp|gif|avif|bmp)$/.test(file.type)) throw new Error('Choose a picture file, such as JPG, PNG or WebP.');
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error('That picture could not be opened. Try saving it as a JPG first.'); }
  const { width, height } = SIZES[use];
  for (const [part, quality] of [[1, 0.8], [0.86, 0.72], [0.7, 0.6]]) {
    const scale = Math.min(1, (width * part) / bitmap.width, (height * part) / bitmap.height);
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
