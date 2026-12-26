// Synthesized sound effects (Web Audio, no files). Short, dry, and quiet under the tactical
// interface: the colony's sounds are clicks and square waves, the world's are low and organic.
// The browser only allows audio after the player has pressed something, so the context starts on
// the first key, click or gamepad button.

export type Sfx =
  | 'click' | 'select' | 'deny' | 'move' | 'shot' | 'shotHeavy' | 'knife' | 'throw' | 'blast'
  | 'hit' | 'miss' | 'kill' | 'hurt' | 'downed' | 'bite' | 'gnaw' | 'arrive' | 'surface'
  | 'turn' | 'world' | 'place' | 'remove' | 'drop' | 'win' | 'lose' | 'aim' | 'cursor' | 'cargo' | 'shout' | 'charge';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let volume = 0.7;
/** How many sounds have played: read by the browser test to see that events make sound. */
export const played: Record<string, number> = {};

export function setVolume(v: number) {
  volume = Math.max(0, Math.min(1, v));
  if (master) master.gain.value = volume * 0.5;
}

export function getVolume() {
  return volume;
}

/** The audio context, once the player has pressed something. */
export const audio = () => ctx;

/** Start the audio context. Safe to call on every input; it only does work once. */
export function unlockAudio() {
  if (ctx) {
    if (ctx.state === 'suspended') void ctx.resume();
    return;
  }
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return;
  try {
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = volume * 0.5;
    master.connect(ctx.destination);
  } catch {
    ctx = null;
  }
}

function tone(type: OscillatorType, f0: number, f1: number, dur: number, gain: number, delay = 0) {
  if (!ctx || !master) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

let noiseBuf: AudioBuffer | null = null;
function noise(dur: number, gain: number, lp: number, hp = 40, delay = 0) {
  if (!ctx || !master) return;
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const t = ctx.currentTime + delay;
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = lp;
  const h = ctx.createBiquadFilter();
  h.type = 'highpass';
  h.frequency.value = hp;
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f).connect(h).connect(g).connect(master);
  s.start(t, Math.random() * 0.5);
  s.stop(t + dur + 0.02);
}

export function sfx(name: Sfx) {
  played[name] = (played[name] ?? 0) + 1;
  if (!ctx || volume <= 0) return;
  switch (name) {
    case 'click': tone('square', 1400, 1100, 0.03, 0.05); break;
    case 'cursor': tone('sine', 900, 900, 0.02, 0.025); break;
    case 'select': tone('square', 660, 660, 0.04, 0.05); tone('square', 990, 990, 0.05, 0.04, 0.045); break;
    case 'aim': tone('square', 520, 780, 0.07, 0.045); break;
    case 'deny': tone('square', 220, 180, 0.09, 0.06); tone('square', 180, 150, 0.1, 0.05, 0.1); break;
    case 'move': noise(0.07, 0.08, 900, 200); noise(0.07, 0.07, 900, 200, 0.16); break;
    case 'shot': noise(0.12, 0.35, 3200, 300); tone('square', 180, 60, 0.08, 0.12); break;
    case 'shotHeavy': noise(0.22, 0.45, 2400, 120); tone('sawtooth', 120, 40, 0.18, 0.16); break;
    case 'knife': noise(0.08, 0.2, 7000, 2500); break;
    case 'throw': tone('sine', 500, 900, 0.18, 0.05); break;
    case 'blast': noise(0.6, 0.6, 900, 30); tone('sine', 90, 30, 0.5, 0.35); break;
    case 'hit': tone('triangle', 300, 120, 0.12, 0.14); noise(0.06, 0.12, 1500, 300); break;
    case 'miss': tone('sine', 1500, 600, 0.14, 0.05); break;
    case 'kill': tone('triangle', 220, 50, 0.4, 0.18); noise(0.3, 0.15, 600, 60); break;
    case 'hurt': tone('square', 330, 160, 0.16, 0.1); break;
    case 'downed': tone('square', 440, 220, 0.18, 0.09); tone('square', 330, 110, 0.35, 0.09, 0.18); break;
    case 'bite': noise(0.1, 0.25, 1200, 200); tone('sawtooth', 140, 70, 0.12, 0.08); break;
    case 'gnaw': noise(0.25, 0.18, 700, 100); break;
    case 'arrive': tone('sawtooth', 70, 55, 0.7, 0.12); tone('sine', 140, 110, 0.7, 0.1); break;
    case 'surface': noise(0.5, 0.25, 400, 40); tone('sine', 60, 90, 0.4, 0.15); break;
    case 'turn': tone('square', 880, 880, 0.05, 0.04); tone('square', 1320, 1320, 0.07, 0.04, 0.06); break;
    case 'world': tone('sine', 110, 82, 0.5, 0.12); break;
    case 'place': tone('square', 300, 300, 0.04, 0.06); noise(0.05, 0.1, 1200, 200); break;
    case 'remove': tone('square', 260, 200, 0.05, 0.05); break;
    case 'drop': tone('sine', 1200, 200, 0.6, 0.06); noise(0.5, 0.5, 700, 30, 0.6); tone('sine', 70, 35, 0.5, 0.35, 0.6); break;
    case 'cargo': [660, 880].forEach((f, i) => tone('triangle', f, f, 0.12, 0.07, i * 0.09)); break;
    case 'shout': tone('sawtooth', 300, 520, 0.16, 0.12); tone('sawtooth', 520, 380, 0.26, 0.13, 0.14); break;
    // Hooves: three heavy beats, quickening.
    case 'charge': [0, 0.3, 0.52].forEach((d, i) => { tone('sine', 95, 42, 0.2, 0.26 + i * 0.05, d); noise(0.12, 0.16, 500, 40, d); }); break;
    case 'win': [523, 659, 784].forEach((f, i) => tone('square', f, f, 0.16, 0.05, i * 0.13)); break;
    case 'lose': [392, 330, 262].forEach((f, i) => tone('triangle', f, f * 0.98, 0.3, 0.07, i * 0.22)); break;
  }
}
