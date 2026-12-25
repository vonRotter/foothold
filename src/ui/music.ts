// Plays the score (score.ts) for as long as the page is in front.

import { Score, type Mood } from './score';
import { audio } from './sound';

let level = 0.6;
let score: Score | null = null;
let ask: (() => Mood) | null = null;

const loud = () => (document.hidden ? 0 : level * 0.6);

export function setMusic(v: number) {
  level = Math.max(0, Math.min(1, v));
  const ctx = audio();
  if (score && ctx) score.out.gain.setTargetAtTime(loud(), ctx.currentTime, 0.3);
}

/** What is being played, for the browser test. */
export const playing = () => (score ? { mood: score.mood, made: { ...score.made }, gain: score.out.gain.value } : null);

/** Keeps the music going; `mood` is asked a few times a second what the game is like. */
export function conduct(mood: () => Mood) {
  ask = mood;
  window.setInterval(step, 250);
  document.addEventListener('visibilitychange', () => setMusic(level));
}

function step() {
  const ctx = audio();
  if (!ctx || ctx.state !== 'running' || level <= 0 || document.hidden || !ask) return;
  if (!score) {
    const out = ctx.createGain();
    out.gain.value = 0;
    out.connect(ctx.destination);
    score = new Score(ctx, out);
    setMusic(level);
  }
  score.mood = ask();
  score.advance(ctx.currentTime + 0.7);
}
