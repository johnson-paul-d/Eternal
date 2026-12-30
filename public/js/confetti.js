const COLOURS = ['#ff9a3c', '#3fe0a8', '#ff8dc7', '#ffe45c', '#ffffff'];

/** Drops confetti over the whole screen for a few seconds. Returns a function that stops it. */
export function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
  const canvas = document.createElement('canvas');
  canvas.className = 'confetti';
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  document.body.append(canvas);
  const pen = canvas.getContext('2d');
  const size = innerHeight / 60;
  const pieces = Array.from({ length: 220 }, () => ({
    depth: 0.5 + Math.random() ** 3 * 2.4, // A few pieces fall close to the audience.
    x: Math.random() * canvas.width,
    y: -Math.random() * canvas.height * 1.4,
    speed: canvas.height * (0.22 + Math.random() * 0.25),
    sway: Math.random() * 7,
    spin: Math.random() * 6,
    colour: COLOURS[Math.floor(Math.random() * COLOURS.length)],
  })).sort((a, b) => a.depth - b.depth);
  const began = performance.now();
  let frame;
  const stop = () => { cancelAnimationFrame(frame); canvas.remove(); };
  const draw = (now) => {
    const t = (now - began) / 1000;
    if (t > 6) return stop();
    pen.clearRect(0, 0, canvas.width, canvas.height);
    pen.globalAlpha = Math.min(1, 6 - t);
    for (const p of pieces) {
      pen.save();
      pen.translate(p.x + Math.sin(t * 2 + p.sway) * size * 2, p.y + p.speed * p.depth ** 0.5 * t);
      pen.rotate(t * p.spin);
      pen.scale(p.depth, p.depth * Math.cos(t * 5 + p.sway));
      pen.fillStyle = p.colour;
      pen.fillRect(-size / 2, -size / 3, size, size / 1.5);
      pen.restore();
    }
    frame = requestAnimationFrame(draw);
  };
  frame = requestAnimationFrame(draw);
  return stop;
}
