// Everything done to the photo happens here, in the host's browser, before it is uploaded.

export const PHOTO_SHAPE = 4 / 5; // width / height
const MAX_HEIGHT = 2000;

export async function openPhoto(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Choose a JPG, PNG or WebP photo.');
  if (file.size > 40 * 1024 * 1024) throw new Error('That photo is over 40 MB. Choose a smaller one.');
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('That photo could not be opened. Try saving it as a JPG first.');
  }
}

/** Where the crop falls on the original, given zoom (1 or more) and a centre from 0 to 1. */
export function cropBox(bitmap, { zoom, x, y }) {
  const fit = Math.min(bitmap.width / PHOTO_SHAPE, bitmap.height);
  const height = fit / zoom;
  const width = height * PHOTO_SHAPE;
  const inside = (centre, size, whole) => Math.min(Math.max(centre * whole - size / 2, 0), whole - size);
  return { left: inside(x, width, bitmap.width), top: inside(y, height, bitmap.height), width, height };
}

/** Redraws the crop as a fresh JPG. This also drops hidden details such as where it was taken. */
export async function exportCrop(bitmap, crop) {
  const box = cropBox(bitmap, crop);
  const height = Math.round(Math.min(MAX_HEIGHT, Math.max(box.height, 400)));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(height * PHOTO_SHAPE), height });
  const pen = canvas.getContext('2d');
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(bitmap, box.left, box.top, box.width, box.height, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.92, 0.84, 0.72]) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob.size < 2.9 * 1024 * 1024) return blob;
  }
  throw new Error('That photo is too detailed to upload. Choose a smaller one.');
}

// ---- One accent colour, taken from the photo ----------------------------------------------------------

const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const curved = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

function toOklch(r, g, b) {
  const [R, G, B] = [r, g, b].map((v) => linear(v / 255));
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(a, bb), (Math.atan2(bb, a) * 180 / Math.PI + 360) % 360];
}

function fromOklch(L, C, H) {
  const [a, b] = [C * Math.cos(H * Math.PI / 180), C * Math.sin(H * Math.PI / 180)];
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    .map((v) => Math.round(Math.min(1, Math.max(0, curved(Math.max(0, v)))) * 255));
}
const css = (rgb) => `rgb(${rgb.join(' ')})`;
const brightness = (rgb) => rgb.map((v) => linear(v / 255)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);

/** Finds the photo's most telling colour and returns readable versions of it. */
export function accentFrom(image) {
  const size = 72;
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  pen.drawImage(image, 0, 0, size, size);
  const { data } = pen.getImageData(0, 0, size, size);
  const hues = Array.from({ length: 24 }, () => ({ weight: 0, chroma: 0, x: 0, y: 0 }));
  for (let i = 0; i < data.length; i += 4) {
    const [L, C, H] = toOklch(data[i], data[i + 1], data[i + 2]);
    if (L < 0.14 || L > 0.96 || C < 0.028) continue;
    const skin = H > 35 && H < 80 && C < 0.13; // Most portraits are mostly skin. Look past it.
    const weight = C * (skin ? 0.22 : 1);
    const bin = hues[Math.floor(H / 15) % 24];
    bin.weight += weight; bin.chroma += C * weight;
    bin.x += Math.cos(H * Math.PI / 180) * weight; bin.y += Math.sin(H * Math.PI / 180) * weight;
  }
  const top = hues.reduce((a, b) => (b.weight > a.weight ? b : a));
  const plain = top.weight < 6;
  const hue = plain ? 70 : (Math.atan2(top.y, top.x) * 180 / Math.PI + 360) % 360;
  const chroma = plain ? 0.018 : Math.min(0.115, Math.max(0.05, top.chroma / top.weight));
  let lightness = 0.52;
  while ((1.05) / (brightness(fromOklch(lightness, chroma, hue)) + 0.05) < 5.2) lightness -= 0.01;
  return {
    accent: css(fromOklch(lightness, chroma, hue)), // text on white
    // For the poster, as [red, green, blue].
    night: fromOklch(0.13, Math.min(chroma * 0.35, 0.03), hue), // nearly black, with a hint of the photo
    glow: fromOklch(0.6, Math.min(chroma * 1.1, 0.12), hue), // stage light
    pale: fromOklch(0.86, Math.min(chroma * 0.6, 0.055), hue), // small type on the dark
  };
}
