// Draws the poster in two layers: a graded, film-like picture, and the words in front of it.
import { PAGE, STYLES } from './poster.js';

export const FACES = {
  title: '"Perpetua Titling MT", "Sitka Banner", "Hoefler Text", "Iowan Old Style", Georgia, "Nirmala UI", serif',
  display: '"Sitka Banner", "Sitka Display", "Hoefler Text", "Iowan Old Style", Georgia, "Nirmala UI", serif',
  text: '"Sitka Subheading", "Sitka Text", "Iowan Old Style", Georgia, "Nirmala UI", serif',
  sans: '"Segoe UI Variable Text", "Segoe UI", "Helvetica Neue", "Nirmala UI", sans-serif',
};
const PT = 0.352778;
const LIGHT = '#f7f1e7'; // warm, like a projector lamp

function useStyle(pen, style, points, dotsPerMm) {
  const { face, weight, tracking, italic } = STYLES[style];
  const pixels = points * PT * dotsPerMm;
  pen.font = `${italic ? 'italic ' : ''}${weight} ${pixels}px ${FACES[face]}`;
  pen.letterSpacing = `${tracking * pixels}px`;
  pen.fontKerning = 'normal';
  pen.textRendering = 'geometricPrecision';
  return tracking * pixels;
}

/** Returns the measure() function that composePoster() needs. */
export function textMeasure() {
  const pen = document.createElement('canvas').getContext('2d');
  const dots = 12;
  return (text, style, points) => { useStyle(pen, style, points, dots); return pen.measureText(text).width / dots; };
}

const make = (width, height) => Object.assign(document.createElement('canvas'), { width: Math.round(width), height: Math.round(height) });
const rgb = (colour, alpha = 1) => `rgb(${colour.map(Math.round).join(' ')} / ${alpha})`;

function randomFrom(seed) {
  let s = seed;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
}

/**
 * The photo with everything but the skin of the face made clear, with soft edges. Skin of every tone sits
 * in the same narrow range of hue, so this works on hue and never on how light or dark someone is.
 */
function skinOnly(image, photo, dotsPerMm) {
  const [w, h] = [200, 250];
  const mask = make(w, h);
  const pen = mask.getContext('2d', { willReadFrequently: true });
  pen.drawImage(image, 0, 0, w, h);
  const picture = pen.getImageData(0, 0, w, h);
  const { data } = picture;
  const smooth = (from, to, v) => { const s = Math.min(1, Math.max(0, (v - from) / (to - from))); return s * s * (3 - 2 * s); };
  const [reds, blues] = [new Float32Array(w * h), new Float32Array(w * h)];
  let tint = 0;
  for (let i = 0, n = 0; i < data.length; i += 4, n++) {
    reds[n] = 0.5 * data[i] - 0.4187 * data[i + 1] - 0.0813 * data[i + 2];
    blues[n] = -0.1687 * data[i] - 0.3313 * data[i + 1] + 0.5 * data[i + 2];
    tint += Math.abs(reds[n]) + Math.abs(blues[n]);
  }
  const monochrome = tint / (w * h) < 4; // A black and white photo has no hue to go by: use the brighter parts.
  for (let i = 0, n = 0; i < data.length; i += 4, n++) {
    const [x, y] = [(n % w) / w, Math.floor(n / w) / h];
    const near = 1 - smooth(0.55, 1, Math.hypot((x - 0.5) / 0.44, (y - 0.4) / (y > 0.4 ? 0.29 : 0.37)));
    const skin = monochrome ? smooth(60, 110, data[i]) : smooth(3, 9, reds[n]) * smooth(2, 8, -blues[n]);
    data[i + 3] = 255 * near * skin;
  }
  pen.putImageData(picture, 0, 0);
  const soft = make(w, h);
  const softPen = soft.getContext('2d');
  softPen.filter = 'blur(2.2px)';
  softPen.drawImage(mask, 0, 0);

  const own = make(photo.width * dotsPerMm, photo.height * dotsPerMm);
  const ownPen = own.getContext('2d');
  ownPen.imageSmoothingQuality = 'high';
  ownPen.drawImage(image, 0, 0, own.width, own.height);
  ownPen.globalCompositeOperation = 'destination-in';
  ownPen.drawImage(soft, 0, 0, own.width, own.height);
  return own;
}

/**
 * The picture layer. colours: { night, deep, glow } from cinemaColours(). Returns a canvas.
 */
export function drawScene({ photo: image, poster, colours, dotsPerMm }) {
  const { night, glow } = colours;
  const [W, H] = [PAGE.width * dotsPerMm, PAGE.height * dotsPerMm];
  const canvas = make(W, H);
  const pen = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  const mm = (v) => v * dotsPerMm;
  const { photo } = poster;
  pen.fillStyle = rgb(night);
  pen.fillRect(0, 0, W, H);
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(image, mm(photo.x), mm(photo.y), mm(photo.width), mm(photo.height));

  // Film grade: less colour, deeper contrast, tinted shadows and warm highlights.
  const top = Math.max(0, Math.floor(mm(photo.y)));
  const tall = Math.min(canvas.height, Math.ceil(mm(photo.height))) - top;
  const picture = pen.getImageData(0, top, canvas.width, tall);
  const curve = Array.from({ length: 256 }, (_, i) => { const v = (i / 255) ** 1.12; return v * v * (3 - 2 * v) * 0.62 + v * 0.38; });
  const warm = [255, 238, 214];
  const grey = (data, i) => data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;

  const { data } = picture;
  for (let i = 0; i < data.length; i += 4) {
    const value = grey(data, i);
    const level = curve[Math.min(255, Math.round(value))];
    const gain = value > 1 ? (level * 255) / value : 1;
    const shadow = (1 - level) ** 2.2;
    const shine = level ** 2.4;
    for (let c = 0; c < 3; c++) {
      let v = (data[i + c] * 0.68 + value * 0.32) * gain;
      v = v * (1 - shadow * 0.5) + (night[c] * 1.5 + glow[c] * 0.06) * shadow * 0.5;
      data[i + c] = v * (1 - shine * 0.2) + warm[c] * level * shine * 0.2;
    }
  }
  pen.putImageData(picture, 0, top);

  const face = { x: W / 2, y: mm(photo.y + photo.height * 0.4) };
  const shade = (gradient, stops, mode = 'source-over') => {
    stops.forEach(([at, colour]) => gradient.addColorStop(at, colour));
    pen.globalCompositeOperation = mode;
    pen.fillStyle = gradient;
    pen.fillRect(0, 0, W, H);
    pen.globalCompositeOperation = 'source-over';
  };

  // Bloom: the bright parts of the picture spill softly into the dark.
  const small = make(W / 28, H / 28);
  const tiny = small.getContext('2d');
  tiny.filter = 'brightness(.9) contrast(1.6) blur(2px)';
  tiny.drawImage(canvas, 0, 0, small.width, small.height);
  pen.globalCompositeOperation = 'screen';
  pen.globalAlpha = 0.13;
  pen.drawImage(small, 0, 0, W, H);
  pen.globalAlpha = 1;
  pen.globalCompositeOperation = 'source-over';

  // Light falls on the face and dies away towards the edges.
  const reach = mm(photo.height) * 0.62;
  shade(pen.createRadialGradient(face.x, face.y, reach * 0.34, face.x, face.y, reach * 1.12), [[0, rgb(night, 0)], [0.22, rgb(night, 0.05)], [0.5, rgb(night, 0.36)], [0.8, rgb(night, 0.78)], [1, rgb(night, 0.95)]]);
  // When the portrait steps back, its edges melt into the dark instead of stopping.
  if (photo.width < PAGE.width) {
    const [l, r] = [photo.x / PAGE.width, (photo.x + photo.width) / PAGE.width];
    const soft = (r - l) * 0.2;
    shade(pen.createLinearGradient(0, 0, W, 0), [[0, rgb(night)], [l, rgb(night)], [l + soft * 0.5, rgb(night, 0.55)], [l + soft, rgb(night, 0)], [r - soft, rgb(night, 0)], [r - soft * 0.5, rgb(night, 0.55)], [r, rgb(night)], [1, rgb(night)]]);
  }
  shade(pen.createLinearGradient(0, 0, 0, mm(46)), [[0, rgb(night, 0.72)], [1, rgb(night, 0)]]);
  // The picture sinks into black just where the title begins.
  const dusk = mm(Math.min(poster.titleTop - 4, photo.y + photo.height * 0.86));
  const from = Math.min(mm(photo.y + photo.height * 0.57), dusk - mm(34));
  const until = Math.min(H, dusk + mm(26));
  shade(pen.createLinearGradient(0, from, 0, until), [[0, rgb(night, 0)], [0.35, rgb(night, 0.22)], [0.68, rgb(night, 0.78)], [0.88, rgb(night, 0.98)], [1, rgb(night)]]);

  // Two soft lights: one high at the side, one low behind the title.
  shade(pen.createRadialGradient(W * 0.9, H * 0.03, 0, W * 0.9, H * 0.03, W * 0.85), [[0, rgb(glow, 0.3)], [0.4, rgb(glow, 0.1)], [1, rgb(glow, 0)]], 'screen');
  pen.save();
  pen.translate(W / 2, mm(poster.titleTop + 16));
  pen.scale(1, 0.34);
  const halo = pen.createRadialGradient(0, 0, 0, 0, 0, W * 0.6);
  [[0, rgb(glow, 0.2)], [0.5, rgb(glow, 0.07)], [1, rgb(glow, 0)]].forEach(([at, colour]) => halo.addColorStop(at, colour));
  pen.globalCompositeOperation = 'screen';
  pen.fillStyle = halo;
  pen.fillRect(-W, -H * 3, W * 2, H * 6);
  pen.restore();
  pen.globalCompositeOperation = 'source-over';

  // The mood belongs to the room, not to the person: bring their own skin back exactly as photographed,
  // so nobody is lightened, darkened or bleached.
  const own = skinOnly(image, photo, dotsPerMm);
  pen.globalAlpha = 0.93;
  pen.drawImage(own, mm(photo.x), mm(photo.y), mm(photo.width), mm(photo.height));
  pen.globalAlpha = 1;

  // Dust in the projector beam.
  const random = randomFrom(5);
  pen.globalCompositeOperation = 'screen';
  for (let i = 0; i < 130; i++) {
    const side = random() < 0.5 ? random() * 0.3 : 1 - random() * 0.3;
    const [x, y] = [side * W, random() ** 1.3 * mm(poster.titleTop + 40)];
    const size = mm(0.12 + random() ** 5 * 1.5);
    const speck = pen.createRadialGradient(x, y, 0, x, y, size);
    const strength = size > mm(0.6) ? 0.07 : 0.1 + random() * 0.34;
    speck.addColorStop(0, `rgb(255 240 218 / ${strength})`);
    speck.addColorStop(0.6, `rgb(255 240 218 / ${strength * 0.6})`);
    speck.addColorStop(1, 'rgb(255 240 218 / 0)');
    pen.fillStyle = speck;
    pen.fillRect(x - size, y - size, size * 2, size * 2);
  }
  pen.globalCompositeOperation = 'source-over';

  // Film grain, which also stops the dark gradients from banding in print.
  const whole = pen.getImageData(0, 0, canvas.width, canvas.height);
  const pixels = whole.data;
  let before = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const raw = random() - 0.5;
    const grain = (raw + before) * 9;
    before = raw * 0.8;
    pixels[i] += grain; pixels[i + 1] += grain; pixels[i + 2] += grain;
  }
  pen.putImageData(whole, 0, 0);
  return canvas;
}

let logo;
/** The words layer, on a clear background. Draws onto `canvas` without wiping it when `over` is true. */
export async function drawWords(canvas, poster, { colours, dotsPerMm, over = false }) {
  if (!over) { canvas.width = Math.round(PAGE.width * dotsPerMm); canvas.height = Math.round(PAGE.height * dotsPerMm); }
  logo ??= fetch('/brand/eternal-logo.svg').then((r) => r.text()).then((svg) => ({ box: svg.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number), shape: new Path2D(svg.match(/ d="([^"]+)"/)[1]) }));
  const { box, shape } = await logo;
  const pen = canvas.getContext('2d');
  const mm = (v) => v * dotsPerMm;
  const pale = rgb(colours.pale);
  const soft = rgb(colours.pale.map((v, c) => v * 0.62 + [247, 241, 231][c] * 0.34));
  for (const item of poster.items) {
    if (item.role === 'logo') {
      const scale = mm(item.width) / box[2];
      pen.save();
      pen.translate(mm(item.x), mm(item.y));
      pen.scale(scale, scale);
      pen.translate(-box[0], -box[1]);
      pen.fillStyle = LIGHT;
      pen.fill(shape, 'evenodd');
      pen.restore();
      continue;
    }
    const tracking = useStyle(pen, item.style, item.size, dotsPerMm);
    pen.textAlign = item.align ?? 'center';
    pen.fillStyle = { pale, soft }[item.tone] ?? LIGHT;
    item.lines.forEach((line, i) => {
      const y = mm(item.y + i * (item.lead ?? 0));
      if (item.tone === 'title') {
        // Lit from above, like metal letters.
        const sheen = pen.createLinearGradient(0, y - mm(item.size * PT * 0.7), 0, y);
        sheen.addColorStop(0, '#fffdf8'); sheen.addColorStop(0.55, LIGHT); sheen.addColorStop(1, rgb(colours.pale.map((v, c) => v * 0.55 + [246, 239, 228][c] * 0.35)));
        pen.fillStyle = sheen;
      }
      // Letter spacing adds a gap after the last letter too. Half of it back keeps the line truly centred.
      pen.fillText(line.hyphen ? `${line.text}-` : line.text, mm(item.x) + (item.align ? 0 : tracking / 2), y);
    });
  }
}
