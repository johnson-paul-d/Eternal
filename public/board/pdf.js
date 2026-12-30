// Writes the poster as a one-page A3 PDF by hand: the picture as a JPG, and the words in front of it
// as a separate, lossless layer, so type stays crisp at any zoom.
import { PAGE } from './poster.js';
import { drawScene, drawWords } from './draw.js';

const POINTS_PER_MM = 72 / 25.4;
const PICTURE_DOTS = 200 / 25.4;
const WORD_DOTS = 300 / 25.4;
const text = new TextEncoder();
const pause = () => new Promise((resolve) => setTimeout(resolve));

async function squeeze(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Splits a canvas into its colours and its transparency, the way PDF stores them. */
function layers(canvas) {
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  const colour = new Uint8Array(canvas.width * canvas.height * 3);
  const alpha = new Uint8Array(canvas.width * canvas.height);
  for (let i = 0, c = 0, a = 0; i < data.length; i += 4) {
    colour[c++] = data[i]; colour[c++] = data[i + 1]; colour[c++] = data[i + 2];
    alpha[a++] = data[i + 3];
  }
  return { colour, alpha };
}

/** PDF text strings allow any language when written as UTF-16. */
const pdfString = (value) => `<FEFF${[...Array(value.length).keys()].map((i) => value.charCodeAt(i).toString(16).padStart(4, '0')).join('')}>`;

/** onProgress(words) is called as each part is made. Returns a Blob. */
export async function makePdf({ poster, person, palette, title, onProgress = () => {} }) {
  onProgress('Painting the poster');
  await pause();
  const scene = drawScene({ person, poster, palette, dotsPerMm: PICTURE_DOTS });
  const jpeg = new Uint8Array(await (await new Promise((resolve) => scene.toBlob(resolve, 'image/jpeg', 0.9))).arrayBuffer());
  const picture = { width: scene.width, height: scene.height };
  scene.width = 0; // Hands the memory back at once.

  onProgress('Writing the messages');
  await pause();
  const canvas = document.createElement('canvas');
  await drawWords(canvas, poster, { palette, dotsPerMm: WORD_DOTS });
  const { colour, alpha } = layers(canvas);
  const words = { width: canvas.width, height: canvas.height };
  canvas.width = 0;
  const [colourBytes, alphaBytes] = [await squeeze(colour), await squeeze(alpha)];

  onProgress('Finishing the PDF');
  const parts = [];
  const offsets = [];
  let length = 0;
  const write = (chunk) => { const bytes = typeof chunk === 'string' ? text.encode(chunk) : chunk; parts.push(bytes); length += bytes.length; };
  const object = (id, dictionary, stream) => {
    offsets[id] = length;
    write(`${id} 0 obj\n${dictionary}\n`);
    if (stream) { write('stream\n'); write(stream); write('\nendstream\n'); }
    write('endobj\n');
  };
  const [w, h] = [PAGE.width, PAGE.height].map((v) => Number((v * POINTS_PER_MM).toFixed(3)));
  const image = (size, space, filter, bytes, extra = '') => `<< /Type /XObject /Subtype /Image /Width ${size.width} /Height ${size.height} /ColorSpace /${space} /BitsPerComponent 8 /Filter /${filter} /Length ${bytes.length} ${extra}>>`;
  const content = text.encode(`q ${w} 0 0 ${h} 0 0 cm /Scene Do Q\nq ${w} 0 0 ${h} 0 0 cm /Words Do Q\n`);
  write('%PDF-1.5\n');
  write(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  object(1, '<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /DisplayDocTitle true >> >>');
  object(2, '<< /Type /Pages /Count 1 /Kids [4 0 R] >>');
  object(3, `<< /Title ${pdfString(title)} /Creator ${pdfString('Eternal Photo Board')} >>`);
  object(4, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Contents 5 0 R /Resources << /XObject << /Scene 6 0 R /Words 7 0 R >> >> >>`);
  object(5, `<< /Length ${content.length} >>`, content);
  object(6, image(picture, 'DeviceRGB', 'DCTDecode', jpeg), jpeg);
  object(7, image(words, 'DeviceRGB', 'FlateDecode', colourBytes, '/SMask 8 0 R '), colourBytes);
  object(8, image(words, 'DeviceGray', 'FlateDecode', alphaBytes), alphaBytes);
  const start = length;
  write(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`);
  write(`trailer\n<< /Size ${offsets.length} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
