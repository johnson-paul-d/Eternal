// All sound is made here with the Web Audio API. There are no audio files.
import { storage } from './ui.js';

const MUTED = 'quiz.muted';
let context = null;
let master = null;
let muted = storage.get(MUTED) === true;
let music = null;

const noteHz = (midi) => 440 * 2 ** ((midi - 69) / 12);

// Browsers only allow sound after a click or key press, so start (or wake) it then.
function wake() {
  if (!context) {
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (!Audio) return;
    context = new Audio();
    master = context.createGain();
    master.gain.value = muted ? 0 : 1;
    master.connect(context.destination);
  }
  if (context.state === 'suspended') context.resume();
}
for (const event of ['pointerdown', 'keydown']) document.addEventListener(event, wake);

const ready = () => context && context.state === 'running';

function tone({ midi, at = 0, length = 0.2, type = 'triangle', volume = 0.2, slideTo, out = master }) {
  const start = context.currentTime + at;
  const osc = context.createOscillator();
  const gain = context.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(noteHz(midi), start);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(noteHz(slideTo), start + length);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  osc.connect(gain).connect(out);
  osc.start(start);
  osc.stop(start + length + 0.05);
}

function noise({ at = 0, length = 0.05, volume = 0.1, highpass = 5000, out = master }) {
  const start = context.currentTime + at;
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * length), context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  const source = context.createBufferSource();
  source.buffer = buffer;
  const filter = context.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.value = highpass;
  const gain = context.createGain();
  gain.gain.value = volume;
  source.connect(filter).connect(gain).connect(out);
  source.start(start);
}

// Lobby loop: an original 4-bar tune in D mixolydian. Each entry is an eighth note; 0 is a rest.
const STEP = 60 / 112 / 2;
const MELODY = [74, 0, 78, 81, 0, 78, 76, 0, 72, 0, 76, 79, 0, 76, 74, 0, 71, 0, 74, 79, 0, 78, 74, 0, 76, 78, 76, 73, 0, 69, 0, 0];
const BASS = [38, 0, 0, 38, 45, 0, 38, 0, 36, 0, 0, 36, 43, 0, 36, 0, 43, 0, 0, 43, 38, 0, 43, 0, 45, 0, 0, 45, 40, 0, 45, 47];

export const sound = {
  get muted() { return muted; },
  setMuted(value) {
    muted = value;
    storage.set(MUTED, value);
    if (master) master.gain.setTargetAtTime(value ? 0 : 1, context.currentTime, 0.02);
  },

  startLobby() {
    if (music) return;
    const loop = { step: 0, next: null, out: null };
    // Look slightly ahead and queue notes, so the beat stays steady even when the page is busy.
    loop.timer = setInterval(() => {
      if (!ready()) return;
      if (!loop.out) {
        loop.out = context.createGain();
        loop.out.gain.value = 0.6;
        loop.out.connect(master);
      }
      if (loop.next === null || loop.next < context.currentTime) loop.next = context.currentTime + 0.05;
      while (loop.next < context.currentTime + 0.3) {
        const at = loop.next - context.currentTime;
        const i = loop.step % MELODY.length;
        if (MELODY[i]) tone({ midi: MELODY[i], at, length: 0.24, type: 'triangle', volume: 0.13, out: loop.out });
        if (BASS[i]) tone({ midi: BASS[i], at, length: 0.26, type: 'sawtooth', volume: 0.07, out: loop.out });
        if (i % 4 === 2) noise({ at, length: 0.06, volume: 0.09, out: loop.out });
        loop.step += 1;
        loop.next += STEP;
      }
    }, 80);
    music = loop;
  },
  stopLobby() {
    if (!music) return;
    clearInterval(music.timer);
    music.out?.gain.setTargetAtTime(0, context.currentTime, 0.08);
    music = null;
  },

  question() { if (ready()) [62, 69, 74].forEach((midi, i) => tone({ midi, at: i * 0.11, length: 0.3, volume: 0.18 })); },
  answersOpen() { if (ready()) tone({ midi: 62, slideTo: 86, length: 0.28, type: 'square', volume: 0.07 }); },
  tick(secondsLeft) {
    if (!ready()) return;
    if (secondsLeft <= 5) tone({ midi: secondsLeft % 2 ? 84 : 79, length: 0.12, type: 'square', volume: 0.09 });
    else tone({ midi: 67, length: 0.05, volume: 0.06 });
  },
  result() {
    if (!ready()) return;
    tone({ midi: 50, length: 0.5, type: 'sawtooth', volume: 0.1 });
    [74, 78, 81, 86].forEach((midi, i) => tone({ midi, at: 0.05 + i * 0.07, length: 0.5, volume: 0.16 }));
  },
  leaderboard() { if (ready()) [69, 71, 73, 74, 76].forEach((midi, i) => tone({ midi, at: i * 0.09, length: 0.16, type: 'square', volume: 0.06 })); },
  drumroll(seconds) {
    if (!ready()) return;
    for (let at = 0; at < seconds; at += 0.055) noise({ at, length: 0.05, volume: 0.05 + 0.13 * (at / seconds), highpass: 900 });
  },
  place(place) {
    if (!ready()) return;
    const chord = { 3: [62, 66, 69], 2: [67, 71, 74], 1: [74, 78, 81, 86] }[place];
    chord.forEach((midi) => tone({ midi, length: place === 1 ? 1.6 : 0.6, volume: 0.15 }));
    if (place === 1) {
      [74, 74, 74, 78, 81, 86].forEach((midi, i) => tone({ midi, at: 0.15 + [0, .13, .26, .45, .62, .8][i], length: i === 5 ? 1.2 : 0.18, type: 'square', volume: 0.08 }));
      noise({ length: 1.2, volume: 0.16, highpass: 3000 });
    }
  },
};
