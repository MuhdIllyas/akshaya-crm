// Sounds for the hidden Ludo game, made with the Web Audio API: no sound files
// to download. All of them are short and quiet (this is an office). The speaker
// button in the game room switches them off; the choice is kept on this computer.

const KEY = "ludo_sound";
let ctx = null;
let muted = localStorage.getItem(KEY) === "off";

export const isMuted = () => muted;
export const setMuted = (value) => {
  muted = !!value;
  localStorage.setItem(KEY, muted ? "off" : "on");
};

const audio = () => {
  if (muted) return null;
  try {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  } catch {
    return null;
  }
};

// One note: `from` Hz gliding to `to` Hz, fading out over `length` seconds.
const tone = (ac, { from, to = from, at = 0, length = 0.15, volume = 0.12, type = "sine" }) => {
  const start = ac.currentTime + at;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, start);
  if (to !== from) osc.frequency.exponentialRampToValueAtTime(to, start + length);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  osc.connect(gain).connect(ac.destination);
  osc.start(start);
  osc.stop(start + length + 0.02);
};

// A short knock, like a die hitting the table.
const knock = (ac, { at = 0, volume = 0.2, pitch = 1800 }) => {
  const start = ac.currentTime + at;
  const length = 0.05;
  const buffer = ac.createBuffer(1, Math.ceil(ac.sampleRate * length), ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 2;
  const src = ac.createBufferSource();
  src.buffer = buffer;
  const filter = ac.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = pitch;
  filter.Q.value = 1.2;
  const gain = ac.createGain();
  gain.gain.value = volume;
  src.connect(filter).connect(gain).connect(ac.destination);
  src.start(start);
};

const SOUNDS = {
  // The die rattles, bounces three times (matching the animation) and settles.
  dice: (ac) => {
    [0, 0.07, 0.13, 0.2, 0.26].forEach((at, i) => knock(ac, { at, volume: 0.1, pitch: 2400 - i * 120 }));
    knock(ac, { at: 0.5, volume: 0.24, pitch: 1500 });
    knock(ac, { at: 0.76, volume: 0.16, pitch: 1300 });
    knock(ac, { at: 0.92, volume: 0.09, pitch: 1200 });
  },
  step: (ac) => tone(ac, { from: 620, to: 480, length: 0.07, volume: 0.09, type: "triangle" }),
  out: (ac) => { tone(ac, { from: 392, length: 0.1 }); tone(ac, { from: 587, at: 0.08, length: 0.16 }); },
  capture: (ac) => { tone(ac, { from: 520, to: 130, length: 0.32, volume: 0.13, type: "sawtooth" }); knock(ac, { at: 0.3, volume: 0.2, pitch: 700 }); },
  home: (ac) => [659, 784, 1047].forEach((f, i) => tone(ac, { from: f, at: i * 0.09, length: 0.22 })),
  turn: (ac) => { tone(ac, { from: 880, length: 0.14, volume: 0.1 }); tone(ac, { from: 1175, at: 0.12, length: 0.2, volume: 0.1 }); },
  win: (ac) => [523, 659, 784, 1047, 1319].forEach((f, i) => tone(ac, { from: f, at: i * 0.11, length: 0.3, volume: 0.13 })),
  over: (ac) => { tone(ac, { from: 523, length: 0.2 }); tone(ac, { from: 392, at: 0.18, length: 0.35 }); },
  // Kallan & Police: chits slide out, a chit turns over, Raja calls, Police right or wrong.
  deal: (ac) => [0, 0.08, 0.16, 0.24, 0.32].forEach((at) => knock(ac, { at, volume: 0.06, pitch: 3600 })),
  flip: (ac) => knock(ac, { volume: 0.1, pitch: 3000 }),
  call: (ac) => { tone(ac, { from: 523, length: 0.12, type: "square", volume: 0.06 }); tone(ac, { from: 784, at: 0.12, length: 0.25, type: "square", volume: 0.06 }); },
  caught: (ac) => [784, 988, 1175].forEach((f, i) => tone(ac, { from: f, at: i * 0.08, length: 0.2 })),
  escape: (ac) => tone(ac, { from: 700, to: 220, length: 0.45, volume: 0.1, type: "triangle" }),
};

export const play = (name) => {
  const ac = audio();
  if (ac && SOUNDS[name]) {
    try { SOUNDS[name](ac); } catch { /* sound is never worth an error */ }
  }
};

// The dice roll and the tokens' walk are the game itself, so they play even when
// the computer has animations switched off (Windows "Animation effects" off makes
// every browser ask for reduced motion, and on office PCs it very often is off).
// Someone who wants a still board switches it off in the game room instead.
const MOTION_KEY = "ludo_motion";
export const isStill = () => localStorage.getItem(MOTION_KEY) === "off";
export const setStill = (value) => localStorage.setItem(MOTION_KEY, value ? "off" : "on");
