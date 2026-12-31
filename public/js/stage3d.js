// The stage behind every game screen, drawn with WebGL: dark satin, one lamp in the quiz's accent
// colour, and the Eternal mark as a real 3D object in polished chrome (black lacquer on the light
// theme). When a question closes, the lamp takes the colour of the right answer.
// Without WebGL, the stylesheet's plain backdrop shows instead.

const ANSWER_COLOURS = [[0.24, 0.4, 0.95], [0.05, 0.62, 0.56], [0.86, 0.42, 0.1], [0.78, 0.16, 0.42]];
const BASES = { onyx: [0.05, 0.053, 0.062], porcelain: [0.93, 0.935, 0.945], midnight: [0.035, 0.06, 0.125], evergreen: [0.03, 0.078, 0.064], bordeaux: [0.09, 0.032, 0.054] };

// glow: null means the quiz's accent colour.
const MOODS = {
  show: { glow: null, power: 1 },
  calm: { glow: null, power: 0.5 },
  podium: { glow: null, power: 1.25 },
  alarm: { glow: [0.95, 0.2, 0.28], power: 0.9, pulse: true },
};
for (const [index, glow] of ANSWER_COLOURS.entries()) MOODS[`answer-${index}`] = { glow, power: 1.7 };

const ROOM_VERTEX = 'attribute vec2 a; varying vec2 v; void main(){ v = a * .5 + .5; gl_Position = vec4(a, 0., 1.); }';
const ROOM_FRAGMENT = `
precision highp float;
varying vec2 v;
uniform vec2 uSize; uniform float uTime, uBright, uPower; uniform vec3 uBase, uGlow; uniform vec4 uShadow;
float grain(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
// Height of the satin: a few long, slow folds.
float cloth(vec2 p){
  float t = uTime * .045;
  p = mat2(.86, -.5, .5, .86) * p;
  p.x += .42 * sin(p.y * 1.6 + t * 1.4);
  p.y += .26 * sin(p.x * 1.9 - t);
  return .6 * sin(p.x * 2.3 + t * 2.) + .27 * sin(p.x * 4.9 + p.y * 1.4 - t * 1.7 + 1.7) + .1 * sin(p.x * 9.3 - p.y * 2.2 + t);
}
void main(){
  float aspect = uSize.x / uSize.y;
  vec2 p = vec2((v.x - .5) * aspect, v.y - .5);
  float line = (uShadow.y - .02);
  float onFloor = smoothstep(line + .05, line - .05, p.y) * uShadow.w;
  vec2 q = p;
  q.y = mix(p.y, line + (line - p.y) * 1.6, onFloor);
  vec2 e = vec2(.004, 0.);
  float h = cloth(q);
  vec3 n = normalize(vec3((h - cloth(q + e.xy)) / e.x * .3, (h - cloth(q + e.yx)) / e.x * .3, 1.));
  vec3 lamp = normalize(vec3(-.55, .7, .62));
  float lit = max(dot(n, lamp), 0.);
  float shine = pow(max(dot(reflect(-lamp, n), vec3(.12, .1, .985)), 0.), 14.);
  vec2 d = (q - vec2(.16 * aspect, .12)) / vec2(max(.62 * aspect, .5), .62);
  float pool = exp(-dot(d, d) * 1.25);
  vec3 dark = uBase * (.4 + 1.25 * lit) + uGlow * (shine * .3 + lit * lit * .1) * pool * uPower + uGlow * pool * .022 * uPower;
  vec3 light = uBase * (.985 + .055 * lit) + vec3(1.) * shine * .03;
  light = mix(light, light * (uGlow * .75 + .25), clamp((uPower - .4) * .16 * pool, 0., .3));
  vec3 colour = mix(dark, light, uBright);
  colour *= 1. - .3 * onFloor * (1. - uBright) * smoothstep(0., .5, line - p.y);
  vec2 s = (p - uShadow.xy) / vec2(uShadow.z, uShadow.z * .15);
  colour *= 1. - mix(.75, .3, uBright) * uShadow.w * exp(-dot(s, s) * 1.5);
  colour *= 1. - .22 * (1. - uBright) * dot(v - .5, v - .5) * 2.;
  gl_FragColor = vec4(colour + (grain(gl_FragCoord.xy) - .5) / 120., 1.);
}`;

const MARK_VERTEX = `
attribute vec3 aPosition, aNormal;
uniform mat3 uTurn; uniform vec3 uPlace; uniform float uScale, uAspect, uFlip, uFloor;
varying vec3 vNormal, vPosition; varying vec2 vLocal; varying float vHeight;
void main(){
  vec3 p = uTurn * aPosition * uScale;
  p.xy += uPlace.xy;
  if (uFlip > .5) p.y = 2. * uFloor - p.y;
  vHeight = (uFloor - p.y) / max(uScale, .01);
  vNormal = aNormal; vLocal = aPosition.xy; vPosition = p;
  gl_Position = vec4(p.x * 4. / uAspect, p.y * 4., (4. - p.z) * .5 - 1., 4. - p.z);
}`;
const MARK_FRAGMENT = `
precision highp float;
uniform mat3 uTurn; uniform vec3 uGlow; uniform float uPower, uBright, uOpacity, uFlip, uFade;
varying vec3 vNormal, vPosition; varying vec2 vLocal; varying float vHeight;
float band(float x, float at, float half_, float soft){ return smoothstep(half_ + soft, half_, abs(x - at)); }
// A photo studio to reflect: a dark room with long softboxes, and one lamp in the accent colour.
vec3 studio(vec3 d){
  vec3 c = mix(vec3(.012), vec3(.1), smoothstep(-.4, 1., d.y));
  c += vec3(1.) * band(d.x, -.5, .1, .16) * smoothstep(-.5, .35, d.y) * .95;
  c += vec3(1.) * band(d.y, .78, .1, .16) * .9;
  c += vec3(.8) * band(d.x, .72, .035, .06) * smoothstep(-.2, .3, d.y);
  c += uGlow * band(d.x, .32, .16, .3) * smoothstep(.35, -.55, d.y) * .75 * min(uPower, 1.3);
  c += vec3(.22) * band(d.y, -.55, .1, .25);
  return c;
}
void main(){
  vec3 n = normalize(uTurn * normalize(vNormal + vec3(-vLocal * .95, 0.) * vNormal.z));
  vec3 eye = normalize(vec3(0., 0., 4.) - vPosition);
  // At the outline a smoothed normal can point slightly away. Lean it back instead of flipping it,
  // or the edge sparkles.
  if (!gl_FrontFacing && dot(n, eye) < -.35) n = -n;
  n = normalize(n - eye * min(dot(n, eye) - .02, 0.));
  vec3 r = reflect(-eye, n);
  float edge = pow(1. - max(dot(n, eye), 0.), 4.);
  vec3 seen = studio(r);
  vec3 chrome = seen * (.86 + .5 * edge) + vec3(.035);
  vec3 lacquer = vec3(.016) + seen * (.24 + .7 * edge);
  float alpha = uOpacity * (uFlip > .5 ? mix(.34, .2, uBright) * clamp(1. - vHeight * uFade, 0., 1.) : 1.);
  gl_FragColor = vec4(mix(chrome, lacquer, uBright) * alpha, alpha);
}`;

// ---- Turning the flat logo outline into a solid object --------------------------------------------

/** Splits a simple polygon into triangles by cutting off one corner ("ear") at a time. */
function triangulate(points) {
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const left = points.map((_, i) => i);
  const triangles = [];
  let guard = points.length * points.length;
  while (left.length > 3 && guard-- > 0) {
    const cut = left.findIndex((index, i) => {
      const a = points[left[(i || left.length) - 1]];
      const b = points[index];
      const c = points[left[(i + 1) % left.length]];
      if (cross(a, b, c) <= 1e-12) return false;
      return !left.some((other) => {
        const p = points[other];
        return p !== a && p !== b && p !== c && cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0;
      });
    });
    const i = cut === -1 ? 0 : cut; // Never expected; keeps going rather than hanging.
    triangles.push(left[(i || left.length) - 1], left[i], left[(i + 1) % left.length]);
    left.splice(i, 1);
  }
  return [...triangles, ...left];
}

/** Builds a bevelled, slightly dished solid from the logo's SVG path. Returns [x y z, nx ny nz] per corner. */
function buildMark(svg) {
  const outlines = svg.match(/ d="([^"]+)"/)[1].split('Z').filter(Boolean)
    .map((part) => part.slice(1).split('L').map((pair) => pair.split(' ').map(Number)));
  const all = outlines.flat();
  const [x0, x1] = [Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[0]))];
  const [y0, y1] = [Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[1]))];
  const size = Math.max(x1 - x0, y1 - y0) / 2;
  const DEPTH = 0.13;
  const BEVEL = 0.022;
  const out = [];

  outlines.forEach((outline, layer) => {
    let points = outline.map(([x, y]) => [(x - (x0 + x1) / 2) / size, -(y - (y0 + y1) / 2) / size]);
    const area = points.reduce((sum, p, i) => { const q = points[(i + 1) % points.length]; return sum + p[0] * q[1] - q[0] * p[1]; }, 0);
    if (area < 0) points = points.reverse();
    const count = points.length;
    const normals = points.map((_, i) => {
      const [a, b] = [points[(i + count - 1) % count], points[(i + 1) % count]];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const length = Math.hypot(dx, dy) || 1;
      return [dy / length, -dx / length];
    });
    // Strokes sit at slightly different depths and curve like a dish, so they part as the mark turns.
    const lift = (layer - (outlines.length - 1) / 2) * 0.075;
    const put = (i, inset, z, nz) => {
      const x = points[i][0] - normals[i][0] * inset;
      const y = points[i][1] - normals[i][1] * inset;
      const flat = Math.sqrt(1 - nz * nz);
      out.push(x, y, z + lift + 0.42 * (x * x + y * y) - 0.2, normals[i][0] * flat, normals[i][1] * flat, nz);
    };
    // Cross-section from the front face, round the bevel, to the back face.
    const profile = [[BEVEL, DEPTH, 0.94], [BEVEL * 0.3, DEPTH - BEVEL * 0.3, 0.7], [0, DEPTH - BEVEL, 0.2],
      [0, -DEPTH + BEVEL, -0.2], [BEVEL * 0.3, -DEPTH + BEVEL * 0.3, -0.7], [BEVEL, -DEPTH, -0.94]];
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      for (let k = 0; k < profile.length - 1; k++) {
        const [a, b] = [profile[k], profile[k + 1]];
        put(i, ...a); put(i, ...b); put(j, ...b);
        put(i, ...a); put(j, ...b); put(j, ...a);
      }
    }
    for (const i of triangulate(points)) { put(i, BEVEL, DEPTH, 1); }
    for (const i of triangulate(points)) { put(i, BEVEL, -DEPTH, -1); }
  });
  return new Float32Array(out);
}

// ---- The stage --------------------------------------------------------------------------------------

function program(gl, vertex, fragment) {
  const made = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(made, shader);
  }
  gl.linkProgram(made);
  if (!gl.getProgramParameter(made, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(made));
  const names = {};
  for (let i = 0; i < gl.getProgramParameter(made, gl.ACTIVE_UNIFORMS); i++) {
    const { name } = gl.getActiveUniform(made, i);
    names[name.replace('[0]', '')] = gl.getUniformLocation(made, name);
  }
  return { made, at: names };
}

/**
 * Starts the stage on the page's <canvas id="stage">.
 * mood(name, slot): changes the lighting. `slot` is an element the 3D mark should float inside, or null to hide it.
 */
function createStage() {
  const canvas = document.getElementById('stage');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let current = 'show';
  const plain = { mood() {} };

  const gl = canvas?.getContext('webgl', { antialias: true, alpha: false, powerPreference: 'low-power' });
  if (!gl) { canvas?.remove(); return plain; }
  let room;
  let mark;
  try {
    room = program(gl, ROOM_VERTEX, ROOM_FRAGMENT);
    mark = program(gl, MARK_VERTEX, MARK_FRAGMENT);
  } catch (error) {
    console.warn('3D stage is off:', error.message);
    canvas.remove();
    return plain;
  }

  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const solid = gl.createBuffer();
  let corners = 0;
  fetch('/brand/eternal-mark.svg').then((r) => r.text()).then((svg) => {
    const data = buildMark(svg);
    gl.bindBuffer(gl.ARRAY_BUFFER, solid);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    corners = data.length / 6;
    document.documentElement.classList.add('has-3d'); // Hides the flat stand-in logo.
    start();
  }).catch(() => {});

  const now = { base: BASES.onyx, glow: [0.9, 0.9, 0.92], power: 0.6, bright: 0, x: 0, y: 0, size: 0.3, opacity: 0 };
  let slot = null;
  let ownGlow = null;
  let quality = 1;
  let frame = 0;
  let last = 0;
  let time = 20;
  let slow = 0;
  let theme = { base: BASES.onyx, accent: [0.9, 0.9, 0.92], bright: 0 };
  /** Reads the current theme from the page, so the stage always matches the stylesheet. */
  function readTheme() {
    const page = document.documentElement;
    const hex = getComputedStyle(page).getPropertyValue('--accent').trim();
    const accent = /^#[0-9a-f]{6}$/i.test(hex) ? [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) : [0.9, 0.9, 0.92];
    const preset = page.dataset.theme in BASES ? page.dataset.theme : 'onyx';
    theme = { base: BASES[preset], accent, bright: preset === 'porcelain' ? 1 : 0 };
  }
  const pointer = { x: 0, y: 0, dx: 0, dy: 0 };
  addEventListener('pointermove', (event) => {
    pointer.x = event.clientX / innerWidth - 0.5;
    pointer.y = event.clientY / innerHeight - 0.5;
  }, { passive: true });

  function step(seconds) {
    const target = MOODS[current];
    const ease = still.matches ? 1 : 1 - Math.exp(-seconds * 4);
    let moving = false;
    const glide = (from, to) => {
      const next = from + (to - from) * ease;
      if (Math.abs(to - next) < 0.002) return to;
      moving = true;
      return next;
    };
    now.base = now.base.map((value, i) => glide(value, theme.base[i]));
    now.glow = now.glow.map((value, i) => glide(value, (ownGlow ?? target.glow ?? theme.accent)[i]));
    now.power = glide(now.power, target.power);
    now.bright = glide(now.bright, theme.bright);
    const box = slot?.isConnected ? slot.getBoundingClientRect() : null;
    if (box?.width) {
      const place = [(box.left + box.width / 2) / innerHeight * 2 - innerWidth / innerHeight, 1 - (box.top + box.height / 2) / innerHeight * 2, Math.min(box.width, box.height) / innerHeight * 0.92];
      if (now.opacity < 0.02) [now.x, now.y, now.size] = [place[0], place[1], place[2] * 0.7];
      [now.x, now.y, now.size] = [glide(now.x, place[0]), glide(now.y, place[1]), glide(now.size, place[2])];
      now.opacity = glide(now.opacity, 1);
    } else now.opacity = Math.max(0, now.opacity - seconds * 4);
    if (!box?.width && now.opacity > 0) moving = true;
    pointer.dx += (pointer.x - pointer.dx) * Math.min(1, seconds * 3);
    pointer.dy += (pointer.y - pointer.dy) * Math.min(1, seconds * 3);
    return moving;
  }

  function draw() {
    // Chrome has very sharp highlights, so draw it a little larger than the screen and scale down.
    const density = Math.min(Math.max(devicePixelRatio || 1, 1.25), 1.5) * quality;
    const [width, height] = [Math.round(innerWidth * density), Math.round(innerHeight * density)];
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    const aspect = width / height;
    const pulse = MOODS[current].pulse && !still.matches ? 0.72 + 0.28 * Math.cos(time * Math.PI * 2) : 1;
    const floor = Math.max(-0.86, now.y - now.size * 1.12);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(room.made);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    for (let i = 0; i < 2; i++) gl.disableVertexAttribArray(i);
    const a = gl.getAttribLocation(room.made, 'a');
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(room.at.uSize, width, height);
    gl.uniform1f(room.at.uTime, time);
    gl.uniform1f(room.at.uBright, now.bright);
    gl.uniform3fv(room.at.uBase, now.base);
    gl.uniform3fv(room.at.uGlow, now.glow);
    gl.uniform1f(room.at.uPower, now.power * pulse);
    gl.uniform4f(room.at.uShadow, now.x / 2, floor / 2, now.size * 0.42, now.opacity * (corners ? 1 : 0));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!corners || now.opacity < 0.01) return;

    // Sways rather than spins, so the logo always reads the right way round.
    const yaw = Math.sin(time * 0.5) * 0.5 + pointer.dx * 0.5;
    const pitch = Math.sin(time * 0.37) * 0.1 + pointer.dy * 0.3;
    const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
    const turn = [cy, sp * sy, -cp * sy, 0, cp, sp, sy, -sp * cy, cp * cy];
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(mark.made);
    gl.bindBuffer(gl.ARRAY_BUFFER, solid);
    const [ap, an] = [gl.getAttribLocation(mark.made, 'aPosition'), gl.getAttribLocation(mark.made, 'aNormal')];
    gl.enableVertexAttribArray(ap);
    gl.enableVertexAttribArray(an);
    gl.vertexAttribPointer(ap, 3, gl.FLOAT, false, 24, 0);
    gl.vertexAttribPointer(an, 3, gl.FLOAT, false, 24, 12);
    gl.uniformMatrix3fv(mark.at.uTurn, false, turn);
    gl.uniform3f(mark.at.uPlace, now.x, now.y + Math.sin(time * 0.8) * now.size * 0.03, 0);
    gl.uniform1f(mark.at.uScale, now.size);
    gl.uniform1f(mark.at.uAspect, aspect);
    gl.uniform1f(mark.at.uFloor, floor);
    gl.uniform3fv(mark.at.uGlow, now.glow);
    gl.uniform1f(mark.at.uPower, now.power);
    gl.uniform1f(mark.at.uBright, now.bright);
    gl.uniform1f(mark.at.uOpacity, now.opacity);
    gl.uniform1f(mark.at.uFade, aspect < 1 ? 6 : now.size < 0.3 ? 3.4 : 1); // Keep the reflection short when words sit just below.
    for (const flip of [1, 0]) { // The reflection first, then the mark itself.
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.uniform1f(mark.at.uFlip, flip);
      gl.drawArrays(gl.TRIANGLES, 0, corners);
    }
  }

  function loop(at) {
    const seconds = Math.min(0.1, (at - last) / 1000 || 0.016);
    // On a slow computer, draw fewer pixels before anything starts to stutter.
    slow = slow * 0.95 + (at - last > 34 ? 0.05 : 0);
    if (slow > 0.6 && quality > 0.4) { quality *= 0.75; slow = 0; }
    last = at;
    if (!still.matches) time += seconds;
    const moving = step(seconds);
    draw();
    // Once the lights settle and the mark is off stage, stop. Question screens cost no battery.
    const alive = !document.hidden && (moving || (!still.matches && (now.opacity > 0.01 || MOODS[current].pulse)));
    frame = alive ? requestAnimationFrame(loop) : 0;
  }
  function start() {
    if (frame || document.hidden || canvas.hidden) return;
    last = performance.now();
    slow = 0;
    frame = requestAnimationFrame(loop);
  }
  addEventListener('resize', start);
  document.addEventListener('visibilitychange', start);
  canvas.addEventListener('webglcontextlost', () => { cancelAnimationFrame(frame); canvas.remove(); document.documentElement.classList.remove('has-3d'); });
  start();

  return {
    /** Changes the light. `slot` is where the mark floats, and `colour` replaces the light's usual colour. */
    mood(name, nextSlot = null, colour = '') {
      canvas.hidden = name === 'off'; // The admin pages are plain, so nothing is drawn behind them.
      slot = nextSlot;
      if (canvas.hidden) { cancelAnimationFrame(frame); frame = 0; return; }
      current = name;
      ownGlow = colour ? [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16) / 255) : null;
      readTheme();
      start();
    },
  };
}

/**
 * The stage for this page. Getting the 3D ready keeps a slow phone busy for a moment, so the page itself
 * is shown first. Until then, only the latest mood is remembered.
 */
let real = null;
let wanted = ['show'];
requestAnimationFrame(() => setTimeout(() => { real = createStage(); real.mood(...wanted); }));
export const stage = { mood(...mood) { wanted = mood; real?.mood(...mood); } };
