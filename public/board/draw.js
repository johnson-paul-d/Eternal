// Paints the poster in two layers. The scene: a sunlit painted wall, the brushed name, the person and the floor.
// The writing: every message, doodle and arrow, kept sharp in front.
import { DOODLES } from './doodles.js';
import { PAGE, STYLES } from './poster.js';

export const FACES = {
  brush: '"Protest Revolution", "Permanent Marker", "Kavivanar", "Kalam", "Nirmala UI", sans-serif',
  hand: '"Caveat Brush", "Kavivanar", "Kalam", "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", "Nirmala UI", cursive',
  sans: '"Segoe UI Variable Text", "Segoe UI", "Helvetica Neue", "Nirmala UI", sans-serif',
};
const PT = 0.352778;

// wall: the big colour. paint: the brushed name. ink: handwriting. chalk: light strokes. pop: the loud line. floor: the dark base.
export const PALETTES = [
  { name: 'Marigold', wall: '#f5a51b', light: '#ffc64c', dark: '#cf7a06', paint: '#7a0b0b', ink: '#3a0d0a', chalk: '#fff4dc', pop: '#ffc60b', floor: '#170b08' },
  { name: 'Sky', wall: '#37a8f0', light: '#86d2ff', dark: '#146fbd', paint: '#0f1f66', ink: '#0a1645', chalk: '#fdfbf0', pop: '#ffd32e', floor: '#070d26' },
  { name: 'Coral', wall: '#ff7050', light: '#ffa184', dark: '#d2411f', paint: '#2b0f52', ink: '#2a0a33', chalk: '#fff3e6', pop: '#ffd23f', floor: '#170a1e' },
  { name: 'Mint', wall: '#25bd9c', light: '#7be3c9', dark: '#0a8068', paint: '#0d2f45', ink: '#07252f', chalk: '#fdfbf0', pop: '#ffd84a', floor: '#061a1f' },
  { name: 'Pink', wall: '#ff6fa3', light: '#ffa5c6', dark: '#d63c76', paint: '#4a0a4f', ink: '#3b0839', chalk: '#fff4f0', pop: '#ffe24a', floor: '#1b0719' },
];

/** Picks the wall colour that makes this person stand out: far from what they are wearing. */
export function matchPalette(person) {
  const pen = make(40, 50).getContext('2d', { willReadFrequently: true });
  pen.drawImage(person, 0, 0, 40, 50);
  const { data } = pen.getImageData(0, 0, 40, 50);
  const wear = [];
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b, a] = data.slice(i, i + 4);
    const skin = 0.5 * r - 0.4187 * g - 0.0813 * b > 5 && 0.1687 * r + 0.3313 * g - 0.5 * b > 5;
    if (a > 200 && !(skin && i / 4 < 1300)) wear.push([r, g, b]); // skin is expected: judge the clothes
  }
  if (wear.length < 20) return 0;
  const score = PALETTES.map(({ wall }, index) => {
    const colour = hex(wall);
    const gaps = wear.map((v) => Math.hypot((v[0] - colour[0]) * 0.8, v[1] - colour[1], (v[2] - colour[2]) * 0.7)).sort((a, b) => a - b);
    return gaps[Math.floor(gaps.length * 0.2)] + (index === 0 ? 25 : 0); // Marigold wins when it is close.
  });
  return score.indexOf(Math.max(...score));
}

/** Waits until the poster's own fonts are ready for this text. Canvas does not wait by itself. */
export async function loadFonts(...texts) {
  const text = texts.join(' ') || 'a';
  await Promise.all(['Protest Revolution', 'Permanent Marker', 'Caveat Brush', 'Kalam', 'Kavivanar'].map((font) => document.fonts.load(`40px "${font}"`, text + text.toLocaleUpperCase()).catch(() => {})));
}

function useStyle(pen, style, points, dotsPerMm) {
  const { face, weight = 400, tracking } = STYLES[style];
  const pixels = points * PT * dotsPerMm;
  pen.font = `${weight} ${pixels}px ${FACES[face]}`;
  pen.letterSpacing = `${tracking * pixels}px`;
  pen.fontKerning = 'normal';
}
export function textMeasure() {
  const pen = document.createElement('canvas').getContext('2d');
  return (text, style, points) => { useStyle(pen, style, points, 12); return pen.measureText(text).width / 12; };
}

const make = (width, height) => Object.assign(document.createElement('canvas'), { width: Math.round(width), height: Math.round(height) });
const hex = (colour) => [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16));
const see = (colour, alpha) => `rgb(${hex(colour).join(' ')} / ${alpha})`;
const turned = (pen, x, y, degrees, draw) => { pen.save(); pen.translate(x, y); pen.rotate(degrees * Math.PI / 180); draw(); pen.restore(); };

function randomFrom(seed) {
  let s = seed;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
}

/** A dry brush stroke along a curve: many bristles side by side, some of which run out of paint early. */
function brush(pen, [a, b, c, d], width, colour, random, { bristles = 26, dry = 0.5, taper = true } = {}) {
  pen.strokeStyle = colour;
  pen.lineCap = 'round';
  const at = (t) => [0, 1].map((k) => (1 - t) ** 3 * a[k] + 3 * (1 - t) ** 2 * t * b[k] + 3 * (1 - t) * t * t * c[k] + t ** 3 * d[k]);
  const steps = 34;
  const path = Array.from({ length: steps + 1 }, (_, i) => at(i / steps));
  for (let i = 0; i < bristles; i++) {
    const side = (i / (bristles - 1) - 0.5) * width;
    const from = random() * 0.05;
    const to = 1 - random() ** 2 * dry * 0.6;
    const wobble = random() * 6;
    pen.lineWidth = (width / bristles) * (1.3 + random() * 1.1);
    pen.globalAlpha = 0.72 + random() * 0.28;
    pen.beginPath();
    let down = false;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      if (t < from || t > to || (random() < dry * 0.055 * t * 2)) { down = false; continue; }
      const [p, q] = [path[Math.max(0, s - 1)], path[Math.min(steps, s + 1)]];
      const length = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const thin = taper ? 0.45 + 0.55 * Math.sin(Math.PI * Math.min(1, t * 1.25 + 0.12)) : 1;
      const off = side * thin + Math.sin(t * 5 + wobble) * width * 0.03;
      const [x, y] = [path[s][0] - ((q[1] - p[1]) / length) * off, path[s][1] + ((q[0] - p[0]) / length) * off];
      if (down) pen.lineTo(x, y); else pen.moveTo(x, y);
      down = true;
    }
    pen.stroke();
  }
  pen.globalAlpha = 1;
}

/** A quick marker line through some points, drawn twice so it looks done by hand. */
function marker(pen, path, x, y, size, colour, weight, random) {
  const shape = new Path2D(path);
  pen.strokeStyle = colour;
  pen.lineCap = 'round';
  pen.lineJoin = 'round';
  for (let i = 0; i < 2; i++) {
    pen.save();
    pen.translate(x + (random() - 0.5) * size * 0.025, y + (random() - 0.5) * size * 0.025);
    pen.scale(size / 100, size / 100);
    pen.rotate((random() - 0.5) * 0.035);
    pen.lineWidth = weight * (i ? 0.7 : 1);
    pen.globalAlpha = i ? 0.75 : 1;
    pen.stroke(shape);
    pen.restore();
  }
  pen.globalAlpha = 1;
}

function paintWall(pen, W, H, palette, random) {
  pen.fillStyle = palette.wall;
  pen.fillRect(0, 0, W, H);
  // Uneven plaster: big soft patches, then smaller ones.
  for (const [count, reach, strength] of [[26, 0.34, 0.16], [90, 0.11, 0.1]]) {
    for (let i = 0; i < count; i++) {
      const [x, y, r] = [random() * W, random() * H, W * reach * (0.5 + random())];
      const patch = pen.createRadialGradient(x, y, 0, x, y, r);
      const colour = random() < 0.5 ? palette.light : palette.dark;
      patch.addColorStop(0, see(colour, strength * (0.4 + random() * 0.6)));
      patch.addColorStop(1, see(colour, 0));
      pen.fillStyle = patch;
      pen.fillRect(x - r, y - r, r * 2, r * 2);
    }
  }
  // Low sun through a window, falling across the wall.
  const shafts = make(W / 8, H / 8);
  const s = shafts.getContext('2d');
  s.filter = 'blur(3px)';
  s.fillStyle = palette.light;
  for (const [from, wide, strength] of [[-0.56, 0.17, 0.75], [-0.33, 0.06, 0.55], [-0.2, 0.2, 0.85], [0.08, 0.05, 0.5], [0.2, 0.26, 0.8], [0.54, 0.07, 0.55], [0.68, 0.22, 0.75]]) {
    s.globalAlpha = strength;
    s.beginPath();
    const [w, h] = [shafts.width, shafts.height];
    s.moveTo(w * from, 0); s.lineTo(w * (from + wide), 0); s.lineTo(w * (from + wide + 0.62), h); s.lineTo(w * (from + 0.62), h);
    s.fill();
  }
  // Shade first, then light, so the sun really reads as sun.
  pen.fillStyle = see(palette.dark, 0.3);
  pen.fillRect(0, 0, W, H);
  pen.drawImage(shafts, 0, 0, W, H);
  const corner = pen.createRadialGradient(W * 0.5, H * 0.42, W * 0.35, W * 0.5, H * 0.46, W * 1.02);
  corner.addColorStop(0, see(palette.dark, 0)); corner.addColorStop(1, see(palette.dark, 0.72));
  pen.fillStyle = corner;
  pen.fillRect(0, 0, W, H);
}

/** Large brushed lettering, with streaks where the bristles ran dry and a few splashes. */
function paintTitle(pen, title, palette, dotsPerMm, random) {
  const mm = (v) => v * dotsPerMm;
  const [w, h] = [mm(PAGE.width), mm(title.bottom - title.top + 60)];
  const sheet = make(w, h);
  const t = sheet.getContext('2d');
  t.fillStyle = palette.paint;
  t.strokeStyle = palette.paint;
  t.textAlign = 'center';
  t.lineJoin = 'round';
  title.lines.forEach((line, i) => {
    useStyle(t, 'title', title.size, dotsPerMm);
    const y = mm(30 + (i + 1) * title.lead - title.size * PT * 0.04);
    // Scripts without a brush font are thickened, so every name lands with the same weight.
    const plain = /^[\u0000-\u024f\s\p{P}]*$/u.test(line);
    t.lineWidth = mm(title.size * PT * (plain ? 0.012 : 0.06));
    t.fillText(line, w / 2, y);
    t.strokeText(line, w / 2, y);
  });
  t.globalCompositeOperation = 'destination-out';
  t.lineCap = 'round';
  for (let i = 0; i < 230; i++) {
    const [x, y] = [random() * w, random() * h];
    const long = mm(6 + random() * 30);
    t.globalAlpha = 0.2 + random() * 0.5;
    t.lineWidth = mm(0.08 + random() ** 4 * 0.7);
    t.beginPath(); t.moveTo(x, y); t.lineTo(x + long, y - long * (0.02 + random() * 0.1)); t.stroke();
  }
  t.globalAlpha = 1;
  t.globalCompositeOperation = 'source-over';
  for (let i = 0; i < 26; i++) {
    const [x, y] = [w / 2 + (random() - 0.5) * mm(title.width + 14), mm(27) + random() * mm(title.bottom - title.top)];
    t.beginPath(); t.arc(x, y, mm(0.2 + random() ** 5 * 1.1), 0, 7); t.fill();
  }
  turned(pen, w / 2, mm((title.top + title.bottom) / 2), title.tilt, () => pen.drawImage(sheet, -w / 2, -mm(30 + (title.bottom - title.top) / 2)));
}

const CROWN = 'M8 84 2 30 28 58 46 8 63 54 96 20 90 76M6 98 96 88';

/** person: the cut-out canvas. Returns the finished scene. */
export function drawScene({ person, poster, palette, dotsPerMm }) {
  const mm = (v) => v * dotsPerMm;
  const [W, H] = [mm(PAGE.width), mm(PAGE.height)];
  const canvas = make(W, H);
  const pen = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  const random = randomFrom(21);
  const { figure, title } = poster;
  paintWall(pen, W, H, palette, random);

  // Name, crown and underline go behind the person, so the head breaks into the title.
  paintTitle(pen, title, palette, dotsPerMm, random);
  const middle = [W / 2, mm((title.top + title.bottom) / 2)];
  const half = (title.bottom - title.top) / 2;
  turned(pen, ...middle, title.tilt, () => {
    const firstHalf = Math.min(title.width / 2, 112);
    marker(pen, CROWN, mm(-firstHalf * 0.5 - 15), mm(-half - 27), mm(31), palette.chalk, 7.5, random);
    const y = half + 5;
    brush(pen, [[mm(-title.width * 0.36), mm(y + 6)], [mm(-title.width * 0.1), mm(y - 1)], [mm(title.width * 0.1), mm(y - 1)], [mm(title.width * 0.3), mm(y + 1)]], mm(3.2), palette.chalk, random, { bristles: 16 });
    brush(pen, [[mm(-title.width * 0.2), mm(y + 11)], [mm(0), mm(y + 5)], [mm(title.width * 0.2), mm(y + 5)], [mm(title.width * 0.42), mm(y + 5)]], mm(2), palette.chalk, random, { bristles: 12 });
  });

  // The person, with a sun shadow on the wall behind them.
  const box = [mm(figure.x), mm(figure.y), mm(figure.width), mm(figure.height)];
  if (!figure.framed) {
  const shade = make(figure.width * 2, figure.height * 2);
  const s = shade.getContext('2d');
  s.drawImage(person, 0, 0, shade.width, shade.height);
  s.globalCompositeOperation = 'source-in';
  s.fillStyle = palette.ink;
  s.fillRect(0, 0, shade.width, shade.height);
  pen.save();
  pen.filter = `blur(${mm(3.4)}px)`;
  pen.globalAlpha = 0.42;
  pen.globalCompositeOperation = 'multiply';
  pen.drawImage(shade, box[0] + mm(10), box[1] + mm(7), box[2], box[3]);
  pen.restore();
  }
  pen.imageSmoothingQuality = 'high';
  if (figure.framed) {
    // No cut-out: a printed photo with a white border, held up with two strips of tape.
    turned(pen, box[0] + box[2] / 2, box[1] + box[3] / 2, -2.5, () => {
      const edge = mm(5);
      pen.save();
      pen.shadowColor = see(palette.ink, 0.45); pen.shadowBlur = mm(6); pen.shadowOffsetX = mm(4); pen.shadowOffsetY = mm(4);
      pen.fillStyle = '#fffdf7';
      pen.fillRect(-box[2] / 2 - edge, -box[3] / 2 - edge, box[2] + edge * 2, box[3] + edge * 2);
      pen.restore();
      pen.drawImage(person, -box[2] / 2, -box[3] / 2, box[2], box[3]);
      for (const side of [-1, 1]) turned(pen, side * box[2] * 0.42, -box[3] / 2 - edge * 0.6, side * 34, () => { pen.fillStyle = see(palette.chalk, 0.72); pen.fillRect(-mm(15), -mm(4.5), mm(30), mm(9)); });
    });
  } else pen.drawImage(person, ...box);

  // The floor: rolled on in dark paint, thin and streaky at the top. The person's lower edge sinks into it.
  const fade = pen.createLinearGradient(0, mm(290), 0, mm(350));
  [[0, 0], [0.4, 0.3], [0.7, 0.78], [0.88, 0.97], [1, 1]].forEach(([at, alpha]) => fade.addColorStop(at, see(palette.floor, alpha)));
  pen.fillStyle = fade;
  pen.fillRect(0, mm(290), W, mm(60) + 1);
  pen.fillStyle = palette.floor;
  pen.fillRect(0, mm(350), W, H);
  pen.lineCap = 'round';
  pen.strokeStyle = palette.floor;
  for (let i = 0; i < 260; i++) {
    // Bristle marks: sparse high up, dense lower down, all leaning the way the roller went.
    const depth = random() ** 0.55;
    const y = mm(318 + depth * 34);
    const long = W * (0.12 + random() * 0.5);
    const x = random() * (W + long) - long;
    pen.globalAlpha = 0.25 + depth * 0.65;
    pen.lineWidth = mm(0.25 + random() ** 2 * 1.5);
    pen.beginPath();
    pen.moveTo(x, y);
    pen.quadraticCurveTo(x + long / 2, y - long * 0.035, x + long, y - long * 0.05 + mm(random() - 0.5));
    pen.stroke();
  }
  pen.globalAlpha = 1;

  // A little grain ties the photo and the paint together.
  const whole = pen.getImageData(0, 0, canvas.width, canvas.height);
  const pixels = whole.data;
  let before = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const raw = random() - 0.5;
    const grain = (raw + before) * 9;
    before = raw * 0.7;
    pixels[i] += grain; pixels[i + 1] += grain; pixels[i + 2] += grain;
  }
  pen.putImageData(whole, 0, 0);
  return canvas;
}

let logo;
/** Everything written by hand, on a clear background. With `over`, draws on top of an existing scene. */
export async function drawWords(canvas, poster, { palette, dotsPerMm, over = false }) {
  const mm = (v) => v * dotsPerMm;
  if (!over) { canvas.width = Math.round(mm(PAGE.width)); canvas.height = Math.round(mm(PAGE.height)); }
  logo ??= fetch('/brand/eternal-logo.svg').then((r) => r.text()).then((svg) => ({ box: svg.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number), shape: new Path2D(svg.match(/ d="([^"]+)"/)[1]) }));
  const { box, shape } = await logo;
  const pen = canvas.getContext('2d');
  const random = randomFrom(4);

  for (const item of poster.items) {
    const draw = () => {
      useStyle(pen, item.style, item.size, dotsPerMm);
      pen.fillStyle = palette[item.tone];
      pen.textAlign = item.align ?? 'center';
      const [ox, oy] = item.pivot ? [item.pivot.x, item.pivot.y] : [0, 0];
      item.lines.forEach((line, i) => pen.fillText(line.hyphen ? `${line.text}-` : line.text, mm(item.x - ox), mm(item.y + i * (item.lead ?? 0) - oy)));
    };
    if (item.pivot) turned(pen, mm(item.pivot.x), mm(item.pivot.y), item.pivot.tilt, draw); else draw();
  }
  for (const { kind, x, y, size, pivot } of poster.doodles) {
    turned(pen, mm(pivot.x), mm(pivot.y), pivot.tilt, () => marker(pen, DOODLES[kind], mm(x - pivot.x), mm(y - pivot.y), mm(size), palette.ink, 6.5, random));
  }

  // Underlines, arrows towards the person, and a burst beside the head.
  if (poster.lead) {
    const { x, y, tilt, pivotY, width } = poster.lead;
    turned(pen, mm(x), mm(pivotY), tilt, () => { const d = mm(y - pivotY); brush(pen, [[-mm(width / 2), d + mm(1.5)], [-mm(width / 6), d - mm(1)], [mm(width / 6), d - mm(1)], [mm(width / 2), d + mm(0.5)]], mm(1.7), palette.ink, random, { bristles: 10 }); });
  }
  turned(pen, mm(PAGE.width / 2), mm(366), -5, () => {
    const half = Math.min(poster.shout.last * 0.42, 74);
    const y = mm(poster.shout.y - 366 + 4);
    brush(pen, [[mm(6 - half), y + mm(2)], [mm(0), y - mm(1)], [mm(half * 0.5), y - mm(1)], [mm(half + 8), y]], mm(2.6), palette.pop, random, { bristles: 14 });
  });
  for (const arrow of poster.arrows ?? []) {
    const [a, b, c] = [arrow.from, arrow.bend, arrow.to].map((p) => p.map(mm));
    brush(pen, [a, [a[0] + (b[0] - a[0]) * 0.66, a[1] + (b[1] - a[1]) * 0.66], [c[0] + (b[0] - c[0]) * 0.66, c[1] + (b[1] - c[1]) * 0.66], c], mm(1.25), palette.chalk, random, { bristles: 7, dry: 0.1, taper: false });
    const angle = Math.atan2(c[1] - b[1], c[0] - b[0]);
    for (const side of [2.5, -2.5]) { const tip = [c[0] + Math.cos(angle + side) * mm(5), c[1] + Math.sin(angle + side) * mm(5)]; brush(pen, [c, c, tip, tip], mm(1.2), palette.chalk, random, { bristles: 6, dry: 0.1, taper: false }); }
  }
  for (const ray of poster.burst ?? []) { const [a, b] = ray.map((p) => p.map(mm)); brush(pen, [a, a, b, b], mm(2.1), palette.chalk, random, { bristles: 9, dry: 0.15, taper: false }); }

  // Footer.
  const line = (x1, x2) => { pen.fillStyle = see(palette.chalk, 0.6); pen.fillRect(mm(x1), mm(PAGE.height - 15.9), mm(x2 - x1), Math.max(1, mm(0.3))); };
  line(EDGE_LINE, 26);
  useStyle(pen, 'footer', 9.5, dotsPerMm);
  const footer = poster.items.find((i) => i.role === 'footer');
  const end = 29 + pen.measureText(footer.lines[0].text).width / dotsPerMm;
  line(end + 1, Math.min(end + 12, 215));
  const scale = mm(34) / box[2];
  pen.save();
  pen.translate(mm(PAGE.width - 15 - 34), mm(PAGE.height - 14.5 - 6.2));
  pen.scale(scale, scale);
  pen.translate(-box[0], -box[1]);
  pen.fillStyle = palette.chalk;
  pen.fill(shape, 'evenodd');
  pen.restore();
}
const EDGE_LINE = 15;
