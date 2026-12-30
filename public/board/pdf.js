// Writes a PDF file by hand: one lossless picture per page, plus the photo at its own full quality.
import { PAGE } from './layout.js';
import { drawPage } from './draw.js';

const DOTS_PER_MM = 300 / 25.4;
const POINTS_PER_MM = 72 / 25.4;
const text = new TextEncoder();

async function squeeze(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function pagePixels(canvas) {
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  const rgb = new Uint8Array(canvas.width * canvas.height * 3);
  for (let from = 0, to = 0; from < data.length; from += 4) {
    rgb[to++] = data[from]; rgb[to++] = data[from + 1]; rgb[to++] = data[from + 2];
  }
  return rgb;
}

/** PDF text strings allow any language when written as UTF-16. */
const pdfString = (value) => `<FEFF${[...Array(value.length).keys()].map((i) => value.charCodeAt(i).toString(16).padStart(4, '0')).join('')}>`;
const n = (value) => Number(value.toFixed(3));

/**
 * pages: from compose(). photo: { plain, toned }, each { jpeg: Uint8Array, width, height }. toned may be left out.
 * onProgress(done, total) is called after each page. Returns a Blob.
 */
export async function makePdf({ pages, photo, colours, title, onProgress = () => {} }) {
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
  const [catalog, tree, info] = [1, 2, 3];
  const photoIds = { plain: 4, toned: 5 };
  const pageId = (i) => 6 + i * 3;
  const size = [n(PAGE.width * POINTS_PER_MM), n(PAGE.height * POINTS_PER_MM)];

  write('%PDF-1.5\n');
  write(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  object(catalog, `<< /Type /Catalog /Pages ${tree} 0 R /ViewerPreferences << /DisplayDocTitle true >> >>`);
  object(tree, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] >>`);
  object(info, `<< /Title ${pdfString(title)} /Creator ${pdfString('Eternal Photo Board')} >>`);
  for (const [kind, id] of Object.entries(photoIds)) {
    const { width, height, jpeg } = photo[kind] ?? photo.plain;
    object(id, `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`, jpeg);
  }

  const canvas = document.createElement('canvas');
  for (const [i, page] of pages.entries()) {
    await drawPage(canvas, page, { photo: null, colours, dotsPerMm: DOTS_PER_MM, ...PAGE });
    const pixels = await squeeze(pagePixels(canvas));
    const place = page.items.find((item) => item.kind === 'photo');
    const picture = place
      ? `q ${n(place.width * POINTS_PER_MM)} 0 0 ${n(place.height * POINTS_PER_MM)} ${n(place.x * POINTS_PER_MM)} ${n((PAGE.height - place.y - place.height) * POINTS_PER_MM)} cm /Photo Do Q\n` : '';
    const content = text.encode(`q ${size[0]} 0 0 ${size[1]} 0 0 cm /Page Do Q\n${picture}`);
    object(pageId(i), `<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${size.join(' ')}] /Contents ${pageId(i) + 1} 0 R /Resources << /XObject << /Page ${pageId(i) + 2} 0 R /Photo ${photoIds[place?.toned ? 'toned' : 'plain']} 0 R >> >> >>`);
    object(pageId(i) + 1, `<< /Length ${content.length} >>`, content);
    object(pageId(i) + 2, `<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${pixels.length} >>`, pixels);
    onProgress(i + 1, pages.length);
    await new Promise((resolve) => setTimeout(resolve)); // Let the progress bar move.
  }
  canvas.width = 0; // Hands the memory back at once.

  const start = length;
  write(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`);
  write(`trailer\n<< /Size ${offsets.length} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
