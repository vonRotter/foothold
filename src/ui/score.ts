// Music and weather, made on the spot (Web Audio, no files). The music is slow and thin on purpose:
// it leaves room for the tactical sounds, and it tells the player something. Between attacks it is
// warm; in a mission a pulse sets in, quicker while the world moves, and it gets fuller the more
// creatures are on the map and the closer they are. Under it lies the weather of the mission.
//
// `Score` works on any audio context, also an offline one, so that a test can listen to it.

import type { Sky } from '../sim/data';
import { campaignOver } from '../sim/campaign';
import { liveCreatures } from '../sim/combat';
import type { Campaign } from '../sim/types';

export type Scene = 'title' | 'build' | 'deploy' | 'battle' | 'after' | 'won' | 'lost';

export interface Mood {
  scene: Scene;
  sky: Sky;
  /** 0: nothing in sight. 1: many, and close. */
  danger: number;
  /** The world is moving. */
  world: boolean;
  /** Someone is down, or has been lifted. */
  grief: boolean;
  /** The Walking Hill is on the map. */
  hill: boolean;
}

export const CALM: Mood = { scene: 'title', sky: 'morning', danger: 0, world: false, grief: false, hill: false };

/** What the music should know about the campaign as it stands. */
export function moodOf(c: Campaign | null | undefined, mode: string, sky: Sky, busy: boolean): Mood {
  const scene: Scene =
    mode === 'build' || mode === 'deploy' || mode === 'battle' ? mode : mode === 'aftermath' ? 'after' : mode === 'ending' ? (c && campaignOver(c) === 'won' ? 'won' : 'lost') : 'title';
  const b = c?.battle;
  if (!b || scene !== 'battle') return { ...CALM, scene, sky: scene === 'title' || scene === 'build' ? 'morning' : sky };
  const near = liveCreatures(b).map((k) => {
    // what is underground is there too: the player knows it, and so does the music
    const d = Math.min(...b.units.filter((u) => !u.downed).map((u) => Math.max(Math.abs(u.pos.x - k.pos.x), Math.abs(u.pos.y - k.pos.y))), 40);
    return d <= 3 ? 0.34 : d <= 8 ? 0.2 : d <= 14 ? 0.1 : 0.04;
  });
  return {
    scene,
    sky,
    danger: Math.min(1, near.reduce((a, x) => a + x, 0)),
    world: busy || b.phase === 'enemy',
    grief: b.units.some((u) => (u.downed && !u.stabilized) || !!u.carriedBy),
    hill: liveCreatures(b).some((k) => k.species === 'hill'),
  };
}

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** Slow chords (MIDI notes). The colony's lean towards C major, the battle's stay on A minor. */
const CHORDS: Record<'warm' | 'dark' | 'won' | 'lost', number[][]> = {
  warm: [[45, 52, 60, 67], [41, 48, 57, 64], [48, 55, 64, 71], [43, 50, 59, 62]],
  dark: [[33, 45, 52, 55], [33, 45, 53, 57], [33, 45, 50, 53], [33, 44, 52, 57]],
  won: [[48, 55, 64, 67], [41, 53, 60, 69], [43, 55, 62, 71], [48, 60, 64, 72]],
  lost: [[45, 52, 57, 60], [41, 48, 53, 60], [38, 50, 53, 57], [40, 47, 52, 56]],
};
/** Notes for the lone voice over the warm chords: whatever comes, it fits. */
const VOICE = [60, 62, 64, 67, 69, 72, 74, 76];

interface Bed {
  gain: GainNode;
  /** Started with the bed, stopped with it. */
  run: AudioScheduledSourceNode[];
}

export class Score {
  mood: Mood = CALM;
  /** How many notes and calls have been laid out: for the tests. */
  readonly made: Record<string, number> = {};
  private readonly music: GainNode;
  private readonly echo: GainNode;
  private readonly air: GainNode;
  private nextChord = 0;
  private chord = 0;
  private nextPulse = 0;
  private beat = 0;
  private nextVoice = 0;
  private nextCall = 0;
  private danger = 0;
  private bed: Bed | null = null;
  private bedSky = '';
  private buf: AudioBuffer | null = null;

  constructor(private readonly ctx: BaseAudioContext, readonly out: GainNode, private readonly rnd: () => number = Math.random) {
    this.music = ctx.createGain();
    this.music.connect(out);
    this.air = ctx.createGain();
    this.air.connect(out);
    // one echo for everything that should sound far away
    this.echo = ctx.createGain();
    const d = ctx.createDelay(1.5);
    d.delayTime.value = 0.46;
    const back = ctx.createGain();
    back.gain.value = 0.42;
    const dull = ctx.createBiquadFilter();
    dull.type = 'lowpass';
    dull.frequency.value = 1500;
    this.echo.connect(d).connect(dull).connect(back).connect(d);
    dull.connect(out);
  }

  /** Lays out what is to be heard until `until` (seconds on the context's clock). Call it often. */
  advance(until: number) {
    const now = this.ctx.currentTime;
    const m = this.mood;
    for (const k of ['nextChord', 'nextPulse', 'nextVoice', 'nextCall'] as const) if (this[k] < now) this[k] = now + 0.05;
    this.weather();
    // danger comes fast and leaves slowly
    this.danger += (m.danger - this.danger) * (m.danger > this.danger ? 0.25 : 0.06);
    const fight = m.scene === 'battle' || m.scene === 'deploy';
    while (this.nextChord < until) {
      const set = CHORDS[fight ? 'dark' : m.scene === 'won' ? 'won' : m.scene === 'lost' ? 'lost' : 'warm'];
      const len = fight ? 7 : 9;
      this.pad(set[this.chord++ % set.length], this.nextChord, len, fight ? 0.05 + 0.02 * this.danger : 0.06, fight ? 420 + 700 * this.danger : 900);
      if (m.hill) this.low(29, this.nextChord, len, 0.13);
      if (m.grief) this.thin(76, this.nextChord + 0.5, len - 1, 0.018);
      this.nextChord += len;
    }
    while (this.nextVoice < until) {
      // the lone voice: only when nothing is trying to kill anyone
      if (!fight) {
        let n = VOICE[Math.floor(this.rnd() * VOICE.length)];
        const many = 1 + Math.floor(this.rnd() * 3);
        for (let i = 0; i < many; i++) {
          this.pluck(n, this.nextVoice + i * 0.46, m.scene === 'won' ? 0.075 : 0.05);
          n = VOICE[Math.max(0, Math.min(VOICE.length - 1, VOICE.indexOf(n) + (this.rnd() < 0.5 ? -1 : 1) * (1 + Math.floor(this.rnd() * 2))))];
        }
      }
      this.nextVoice += 3.4 + this.rnd() * 4.5;
    }
    while (this.nextPulse < until) {
      const t = this.nextPulse;
      const step = m.world ? 0.27 : 0.42;
      if (m.scene === 'battle') {
        const d = this.danger;
        const b = this.beat++ % 16;
        // the thump: every other bar at first, then every bar, then twice a bar
        if (b === 0 || (d > 0.2 && b === 8) || (d > 0.55 && b % 4 === 0)) this.thump(t, 0.16 + 0.14 * d);
        // the ticking line on top of it
        if (d > 0.12 || m.world) {
          const line = m.world ? [45, 0, 45, 46, 0, 45, 0, 43] : [45, 0, 0, 45, 0, 48, 0, 0];
          const n = line[b % 8];
          if (n) this.tick(n, t, 0.03 + 0.05 * d, 300 + 1300 * d);
          if (d > 0.7 && b % 2 === 1) this.shake(t, 0.02);
        }
      } else if (m.scene === 'deploy' && this.beat++ % 8 === 0) this.thump(t, 0.12);
      this.nextPulse += step;
    }
    while (this.nextCall < until) this.nextCall += this.call(this.nextCall);
  }

  private count(what: string) {
    this.made[what] = (this.made[what] ?? 0) + 1;
  }

  /** A gain that swells to `peak` and dies away again. */
  private swell(t: number, up: number, hold: number, down: number, peak: number, to: AudioNode): GainNode {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + up);
    g.gain.setValueAtTime(peak, t + up + hold);
    g.gain.linearRampToValueAtTime(0.0001, t + up + hold + down);
    g.connect(to);
    return g;
  }

  private osc(type: OscillatorType, f: number, t: number, len: number, to: AudioNode, detune = 0): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    o.detune.value = detune;
    o.connect(to);
    o.start(t);
    o.stop(t + len);
    return o;
  }

  private pad(notes: number[], t: number, len: number, gain: number, open: number) {
    this.count('chord');
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 0.4;
    f.frequency.setValueAtTime(open * 0.5, t);
    f.frequency.linearRampToValueAtTime(open, t + len * 0.5);
    f.frequency.linearRampToValueAtTime(open * 0.5, t + len + 2);
    f.connect(this.music);
    for (const n of notes) {
      const g = this.swell(t, 2.4, len - 2, 2.6, gain, f);
      this.osc('sawtooth', hz(n), t, len + 3, g, -6);
      this.osc('triangle', hz(n), t, len + 3, g, 6);
    }
  }

  private low(n: number, t: number, len: number, gain: number) {
    this.osc('sine', hz(n), t, len + 1, this.swell(t, 1.5, len - 2, 1.4, gain, this.music));
  }

  /** One high note that does not resolve. */
  private thin(n: number, t: number, len: number, gain: number) {
    this.count('grief');
    const g = this.swell(t, 1.5, len - 3, 1.5, gain, this.music);
    g.connect(this.echo);
    this.osc('sine', hz(n), t, len, g);
    this.osc('sine', hz(n + 1), t + 1.2, len - 1.2, g, -30);
  }

  private pluck(n: number, t: number, gain: number) {
    this.count('voice');
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
    g.connect(this.music);
    g.connect(this.echo);
    this.osc('triangle', hz(n), t, 1.7, g);
    this.osc('sine', hz(n + 12), t, 0.8, g);
  }

  private thump(t: number, gain: number) {
    this.count('thump');
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    g.connect(this.music);
    const o = this.osc('sine', 86, t, 0.55, g);
    o.frequency.exponentialRampToValueAtTime(38, t + 0.22);
  }

  private tick(n: number, t: number, gain: number, open: number) {
    this.count('tick');
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = open;
    f.Q.value = 3;
    f.connect(this.music);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
    g.connect(f);
    this.osc('sawtooth', hz(n), t, 0.26, g);
  }

  private shake(t: number, gain: number) {
    this.hiss(t, 0.07, gain, 6000, this.music);
  }

  // -- the weather

  private noise(): AudioBuffer {
    if (this.buf) return this.buf;
    const n = this.ctx.sampleRate * 3;
    this.buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
    const d = this.buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = this.rnd() * 2 - 1;
    return this.buf;
  }

  private hiss(t: number, len: number, gain: number, high: number, to: AudioNode, low = 20000) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise();
    s.loop = true;
    const h = this.ctx.createBiquadFilter();
    h.type = 'highpass';
    h.frequency.value = high;
    const l = this.ctx.createBiquadFilter();
    l.type = 'lowpass';
    l.frequency.value = low;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.1, len * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    s.connect(h).connect(l).connect(g).connect(to);
    s.start(t, this.rnd() * 2);
    s.stop(t + len + 0.05);
  }

  /** The sound that lies under everything: it fades over when the weather changes. */
  private weather() {
    if (this.mood.sky === this.bedSky) return;
    this.bedSky = this.mood.sky;
    const now = this.ctx.currentTime;
    if (this.bed) {
      this.bed.gain.gain.cancelScheduledValues(now);
      this.bed.gain.gain.setTargetAtTime(0, now, 0.8);
      for (const s of this.bed.run) s.stop(now + 5);
    }
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.setTargetAtTime(1, now, 1.2);
    gain.connect(this.air);
    const bed: Bed = { gain, run: [] };
    /** Noise in one band, rising and falling by itself. */
    const wind = (type: BiquadFilterType, f: number, q: number, level: number, swing: number, every: number) => {
      const s = this.ctx.createBufferSource();
      s.buffer = this.noise();
      s.loop = true;
      const band = this.ctx.createBiquadFilter();
      band.type = type;
      band.frequency.value = f;
      band.Q.value = q;
      const g = this.ctx.createGain();
      g.gain.value = level;
      s.connect(band).connect(g).connect(gain);
      const slow = this.ctx.createOscillator();
      slow.frequency.value = 1 / every;
      const by = this.ctx.createGain();
      by.gain.value = level * swing;
      slow.connect(by).connect(g.gain);
      const bend = this.ctx.createGain();
      bend.gain.value = f * swing * 0.35;
      slow.connect(bend).connect(band.frequency);
      s.start(now, this.rnd() * 2);
      slow.start(now);
      bed.run.push(s, slow);
    };
    const sky = this.mood.sky;
    if (sky === 'rain' || sky === 'storm') {
      wind('highpass', 2600, 0.3, sky === 'storm' ? 0.04 : 0.028, 0.15, 7);
      wind('bandpass', 700, 0.5, sky === 'storm' ? 0.07 : 0.045, 0.2, 5);
    }
    if (sky === 'storm') wind('bandpass', 240, 1.4, 0.2, 0.7, 9);
    if (sky === 'dust') {
      wind('bandpass', 420, 2.2, 0.16, 0.8, 6.5);
      wind('highpass', 3800, 0.4, 0.014, 0.7, 4.3);
    }
    if (sky === 'haze') wind('lowpass', 210, 0.6, 0.11, 0.5, 13);
    if (sky === 'night') wind('lowpass', 260, 0.5, 0.06, 0.5, 11);
    if (sky === 'morning') wind('bandpass', 330, 0.9, 0.045, 0.6, 10);
    this.bed = bed;
  }

  /** What the weather, or the land, says now and then. Returns the seconds until the next. */
  private call(t: number): number {
    const r = this.rnd;
    switch (this.mood.sky) {
      case 'storm':
        // thunder: a crack now and then, mostly far off
        if (r() < 0.28) {
          this.count('thunder');
          const near = r();
          if (near > 0.6) this.hiss(t, 0.5, 0.09 * near, 500, this.air, 3000);
          this.hiss(t + 0.15, 3.2 + r() * 2, 0.16 + 0.16 * near, 20, this.air, 130);
        }
        return 3 + r() * 3;
      case 'rain':
        // drops on tin
        this.count('drop');
        this.osc('sine', 900 + r() * 1500, t, 0.05, this.fall(t, 0.012 + r() * 0.012, 0.045, this.echo));
        return 0.15 + r() * 0.7;
      case 'night': {
        // something small, answering something small
        this.count('chirp');
        const f = r() < 0.5 ? 2900 : 3500;
        const n = 3 + Math.floor(r() * 4);
        for (let i = 0; i < n; i++) this.osc('sine', f, t + i * 0.07, 0.05, this.fall(t + i * 0.07, 0.011, 0.045, this.air));
        return 0.8 + r() * 2.6;
      }
      case 'haze': {
        // the choir in the nest: slow voices that slide towards each other
        this.count('choir');
        const n = [57, 58, 62, 64][Math.floor(r() * 4)];
        const g = this.swell(t, 1.4, 0.6, 2, 0.028, this.air);
        g.connect(this.echo);
        const o = this.osc('sine', hz(n), t, 4.1, g);
        o.frequency.linearRampToValueAtTime(hz(n - 1), t + 3.8);
        return 2.6 + r() * 3.5;
      }
      case 'dust':
        // grit on the plating
        this.count('grit');
        this.hiss(t, 0.5 + r() * 0.8, 0.02 + r() * 0.02, 4500, this.air);
        return 1.5 + r() * 3;
      default: {
        // a flyer far off: two notes, the second bent
        if (r() < 0.55) {
          this.count('bird');
          const f = 1100 + r() * 700;
          for (let i = 0; i < 2; i++) {
            const g = this.fall(t + i * 0.24, 0.016, 0.2, this.echo);
            const o = this.osc('sine', f * (i ? 1.33 : 1), t + i * 0.24, 0.22, g);
            o.frequency.exponentialRampToValueAtTime(f * (i ? 1.12 : 1.06), t + i * 0.24 + 0.2);
          }
        }
        return 3 + r() * 5;
      }
    }
  }

  private fall(t: number, gain: number, len: number, to: AudioNode): GainNode {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.01, len * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    g.connect(to);
    return g;
  }
}
