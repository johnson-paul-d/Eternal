// Draws composed pages onto a canvas. The same code makes the preview and the print pages.
import { STYLES } from './layout.js';

export const FACES = {
  display: '"Sitka Banner", "Sitka Display", "Hoefler Text", "Iowan Old Style", Georgia, "Nirmala UI", serif',
  text: '"Sitka Subheading", "Sitka Text", "Iowan Old Style", Georgia, "Nirmala UI", serif',
  sans: '"Segoe UI Variable Text", "Segoe UI", "Helvetica Neue", "Nirmala UI", sans-serif',
};
const PT = 0.352778;

function useStyle(pen, style, points, dotsPerMm) {
  const { face, weight, tracking } = STYLES[style];
  const pixels = points * PT * dotsPerMm;
  pen.font = `${weight} ${pixels}px ${FACES[face]}`;
  pen.letterSpacing = `${tracking * pixels}px`;
  pen.fontKerning = 'normal';
  pen.textRendering = 'geometricPrecision';
}

/** Returns the measure() function that compose() needs. */
export function textMeasure() {
  const pen = document.createElement('canvas').getContext('2d');
  const dots = 12;
  return (text, style, points) => { useStyle(pen, style, points, dots); return pen.measureText(text).width / dots; };
}

let logo;
async function loadLogo() {
  logo ??= fetch('/brand/eternal-logo.svg').then((r) => r.text()).then((svg) => ({
    box: svg.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number),
    shape: new Path2D(svg.match(/ d="([^"]+)"/)[1]),
  }));
  return logo;
}

/**
 * page: from compose(). photo: { plain, toned } pictures, or null to leave their place empty.
 * colours: from accentFrom(). dotsPerMm: 300 DPI is 11.811.
 */
export async function drawPage(canvas, page, { photo, colours, dotsPerMm, width, height }) {
  canvas.width = Math.round(width * dotsPerMm);
  canvas.height = Math.round(height * dotsPerMm);
  const pen = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  const dark = page.kind === 'statement';
  const tones = dark
    ? { ink: '#ffffff', accent: colours.pale, quiet: colours.pale }
    : { ink: '#141414', accent: colours.accent, quiet: '#5c5c5c' };
  pen.fillStyle = dark ? colours.deep : '#ffffff';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  const mm = (value) => value * dotsPerMm;

  for (const item of page.items) {
    pen.fillStyle = tones[item.tone] ?? tones.ink;
    if (item.kind === 'photo') {
      const picture = item.toned ? photo?.toned : photo?.plain;
      if (picture) { pen.imageSmoothingQuality = 'high'; pen.drawImage(picture, mm(item.x), mm(item.y), mm(item.width), mm(item.height)); }
    } else if (item.kind === 'rule') {
      pen.fillRect(mm(item.x), mm(item.y), mm(item.width), Math.max(1, mm(item.weight)));
    } else if (item.kind === 'logo') {
      const { box, shape } = await loadLogo();
      const scale = mm(item.width) / box[2];
      pen.save();
      pen.translate(mm(item.x), mm(item.y));
      pen.scale(scale, scale);
      pen.translate(-box[0], -box[1]);
      pen.fill(shape, 'evenodd');
      pen.restore();
    } else if (item.kind === 'mark') {
      useStyle(pen, 'statement', item.size, dotsPerMm);
      pen.textAlign = 'left';
      pen.fillText('\u201c', mm(item.x), mm(item.y));
    } else {
      useStyle(pen, item.style, item.size, dotsPerMm);
      pen.textAlign = item.align ?? 'left';
      item.lines.forEach((line, i) => pen.fillText(line.hyphen ? `${line.text}-` : line.text, mm(item.x), mm(item.y + i * (item.lead ?? 0))));
    }
  }
}

/** The photo in one colour, from the deep shade in the shadows to the pale one in the light. */
export function tonePhoto(photo, { deep, pale }) {
  const canvas = Object.assign(document.createElement('canvas'), { width: 1200, height: 1500 });
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  pen.drawImage(photo, 0, 0, canvas.width, canvas.height);
  const image = pen.getImageData(0, 0, canvas.width, canvas.height);
  const [dark, light] = [deep, pale].map((colour) => colour.match(/\d+/g).map(Number));
  const { data } = image;
  for (let i = 0; i < data.length; i += 4) {
    const grey = (data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11) / 255;
    const level = Math.min(1, Math.max(0, (grey - 0.04) * 1.08));
    for (let c = 0; c < 3; c++) data[i + c] = dark[c] + (light[c] - dark[c]) * level;
  }
  pen.putImageData(image, 0, 0);
  return canvas;
}
