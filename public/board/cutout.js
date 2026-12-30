// Cuts the person out of the photo, in this browser. The photo is never sent anywhere for this.
// Uses MediaPipe Selfie Segmentation (Google, Apache-2.0) for a rough mask, then sharpens it against the photo.

let ready;
function load() {
  ready ??= new Promise((resolve, reject) => {
    const script = Object.assign(document.createElement('script'), { src: '/board/cutout/selfie_segmentation.js', onload: resolve, onerror: () => reject(new Error('The cut-out tool did not load.')) });
    document.head.append(script);
  }).then(() => {
    const tool = new window.SelfieSegmentation({ locateFile: (file) => `/board/cutout/${file}` });
    tool.setOptions({ modelSelection: 0, selfieMode: false });
    return tool;
  });
  return ready;
}

const make = (width, height) => Object.assign(document.createElement('canvas'), { width: Math.round(width), height: Math.round(height) });

/** Average over a square around every pixel, in one pass per direction. */
function average(source, width, height, radius) {
  const across = new Float32Array(source.length);
  const out = new Float32Array(source.length);
  for (let y = 0; y < height; y++) {
    let sum = 0;
    const row = y * width;
    for (let x = -radius; x < width; x++) {
      if (x + radius < width) sum += source[row + x + radius];
      if (x - radius - 1 >= 0) sum -= source[row + x - radius - 1];
      if (x >= 0) across[row + x] = sum / (Math.min(width - 1, x + radius) - Math.max(0, x - radius) + 1);
    }
  }
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let y = -radius; y < height; y++) {
      if (y + radius < height) sum += across[(y + radius) * width + x];
      if (y - radius - 1 >= 0) sum -= across[(y - radius - 1) * width + x];
      if (y >= 0) out[y * width + x] = sum / (Math.min(height - 1, y + radius) - Math.max(0, y - radius) + 1);
    }
  }
  return out;
}

/** Makes the rough mask follow the real edges in the photo (a guided filter). */
function followEdges(mask, guide, width, height, radius, tolerance) {
  const mul = (a, b) => a.map((v, i) => v * b[i]);
  const mean = (v) => average(v, width, height, radius);
  const [mg, mm] = [mean(guide), mean(mask)];
  const [gg, gm] = [mean(mul(guide, guide)), mean(mul(guide, mask))];
  const a = gm.map((v, i) => (v - mg[i] * mm[i]) / (gg[i] - mg[i] * mg[i] + tolerance));
  const b = mm.map((v, i) => v - a[i] * mg[i]);
  const [ma, mb] = [mean(a), mean(b)];
  return ma.map((v, i) => v * guide[i] + mb[i]);
}

/**
 * Clears bits of wall caught between an arm and the body. Close to the edge, a point that matches the plain
 * background beside it far better than it matches the person is background. Busy backgrounds are left alone.
 */
function dropBackground(mask, px, width, height) {
  const reach = 34;
  const channel = (c) => Float32Array.from({ length: mask.length }, (_, i) => px[i * 4 + c]);
  const outside = mask.map((v) => (v < 0.12 ? 1 : 0));
  const inside = mask.map((v) => (v > 0.9 ? 1 : 0));
  const [far, near] = [average(outside, width, height, reach), average(inside, width, height, reach)];
  const away = new Float32Array(mask.length);
  const home = new Float32Array(mask.length);
  const spread = new Float32Array(mask.length);
  for (let c = 0; c < 3; c++) {
    const v = channel(c);
    const back = average(v.map((x, i) => x * outside[i]), width, height, reach);
    const backSquare = average(v.map((x, i) => x * x * outside[i]), width, height, reach);
    const front = average(v.map((x, i) => x * inside[i]), width, height, reach);
    for (let i = 0; i < mask.length; i++) {
      if (far[i] < 0.03) continue;
      const mean = back[i] / far[i];
      spread[i] += Math.max(0, backSquare[i] / far[i] - mean * mean);
      away[i] += (v[i] - mean) ** 2;
      home[i] += near[i] > 0.01 ? (v[i] - front[i] / near[i]) ** 2 : 1e6;
    }
  }
  return mask.map((v, i) => {
    if (far[i] < 0.03 || spread[i] > 1500) return v;
    const same = Math.sqrt(away[i]) / (Math.sqrt(away[i]) + Math.sqrt(home[i]) + 1);
    return same < 0.3 && away[i] < 2600 ? v * Math.max(0, (same - 0.2) / 0.1) : v;
  });
}

/** Keeps the largest connected shape, so stray patches of background do not float around the person. */
function largestShape(mask, width, height) {
  const label = new Int32Array(mask.length);
  const queue = new Int32Array(mask.length);
  let [best, bestSize, next] = [0, 0, 0];
  for (let start = 0; start < mask.length; start++) {
    if (label[start] || mask[start] < 0.5) continue;
    next += 1;
    let [head, tail] = [0, 0];
    queue[tail++] = start; label[start] = next;
    while (head < tail) {
      const at = queue[head++];
      const x = at % width;
      for (const to of [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width]) {
        if (to >= 0 && to < mask.length && !label[to] && mask[to] >= 0.5) { label[to] = next; queue[tail++] = to; }
      }
    }
    if (tail > bestSize) { best = next; bestSize = tail; }
  }
  // Anything faint next to the main shape (hair, soft edges) stays. Separate patches go.
  const main = average(Float32Array.from(label, (v) => (v === best ? 1 : 0)), width, height, 6);
  return { mask: mask.map((v, i) => (main[i] > 0 ? v : 0)), share: bestSize / mask.length };
}

/**
 * Returns { canvas, outline, box, share }: the person on a clear background, the left and right edge of
 * the person on each of 100 rows (as shares of the width), and the area they fill. Throws if nobody is found.
 */
/** Loads the tool ahead of time, so the first poster does not have to wait for it. */
export const prepare = () => load().then((tool) => tool.initialize()).catch(() => {});

export async function cutOut(photo) {
  const tool = await load();
  const [W, H] = [photo.naturalWidth ?? photo.width, photo.naturalHeight ?? photo.height];
  const input = make(Math.min(W, 1024), Math.min(W, 1024) * H / W);
  input.getContext('2d').drawImage(photo, 0, 0, input.width, input.height);
  const rough = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The cut-out took too long.')), 40_000);
    tool.onResults(({ segmentationMask }) => {
      const copy = make(segmentationMask.width, segmentationMask.height);
      copy.getContext('2d').drawImage(segmentationMask, 0, 0);
      clearTimeout(timer);
      resolve(copy);
    });
    tool.send({ image: input }).catch((error) => { clearTimeout(timer); reject(error); });
  });

  const w = 640;
  const h = Math.round(w * H / W);
  const work = make(w, h);
  const pen = work.getContext('2d', { willReadFrequently: true });
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(rough, 0, 0, w, h);
  const maskPixels = pen.getImageData(0, 0, w, h).data;
  const solid = maskPixels.some((_, i) => i % 4 === 3 && maskPixels[i] < 250); // the mask may be stored as alpha or as red
  let mask = Float32Array.from({ length: w * h }, (_, i) => maskPixels[i * 4 + (solid ? 3 : 0)] / 255);
  const shape = largestShape(mask, w, h);
  if (shape.share < 0.04) throw new Error('No person was found in the photo.');
  mask = shape.mask;
  pen.clearRect(0, 0, w, h);
  pen.drawImage(photo, 0, 0, w, h);
  const px = pen.getImageData(0, 0, w, h).data;
  const guide = Float32Array.from({ length: w * h }, (_, i) => (px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114) / 255);
  let fine = followEdges(mask, guide, w, h, 5, 0.0008);
  fine = dropBackground(fine, px, w, h);
  fine = fine.map((v) => { const s = Math.min(1, Math.max(0, (v - 0.52) / 0.32)); return s * s * (3 - 2 * s); });

  // Edges of the person, row by row, so words can be placed around them.
  const rows = 100;
  const outline = Array.from({ length: rows }, (_, r) => {
    let [left, right] = [Infinity, -Infinity];
    for (let y = Math.floor(r * h / rows); y < Math.floor((r + 1) * h / rows); y++) for (let x = 0; x < w; x++) if (fine[y * w + x] > 0.4) { left = Math.min(left, x); right = Math.max(right, x); }
    return right < 0 ? null : [left / w, (right + 1) / w];
  });
  const filled = outline.map((row, i) => (row ? i : -1)).filter((i) => i >= 0);
  const box = { top: filled[0] / rows, bottom: (filled.at(-1) + 1) / rows, left: Math.min(...filled.map((i) => outline[i][0])), right: Math.max(...filled.map((i) => outline[i][1])) };

  const image = pen.createImageData(w, h);
  fine.forEach((v, i) => { image.data[i * 4 + 3] = v * 255; });
  pen.putImageData(image, 0, 0);
  const canvas = make(W, H);
  const out = canvas.getContext('2d');
  out.drawImage(photo, 0, 0, W, H);
  out.globalCompositeOperation = 'destination-in';
  out.imageSmoothingQuality = 'high';
  out.drawImage(work, 0, 0, W, H);
  return { canvas, outline, box, share: shape.share };
}
