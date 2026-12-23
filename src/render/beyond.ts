// The country beyond the map: the same ground, river, and cliffs, carried on past the last tile and
// lost in the mist. Nobody can go there. A belt of rock and growth stands along the border, so that
// the end of the map is something to see, with gaps where the creatures come in.

import * as THREE from 'three';
import { inBounds, tileAt } from '../sim/map';
import type { Campaign } from '../sim/types';
import { groundMaterial, misty } from './look';

/** How far the country goes on, in tiles, and where it has turned to mist. */
export const BEYOND = 40;
const MIST_FROM = 9;
const MIST_TO = 34;

export interface BorderSpot {
  x: number;
  y: number;
  z: number;
  /** Tiles outside the map. */
  d: number;
  kind: 'rock' | 'tree' | 'plant';
  r: number;
}

const frac = (v: number) => v - Math.floor(v);
const rand = (a: number, b: number) => frac(Math.sin(a * 127.1 + b * 311.7) * 43758.5453);
const smooth = THREE.MathUtils.smoothstep;

/** Soft hills: four sines that do not line up. */
const hills = (x: number, z: number) => 0.5 + 0.22 * Math.sin(x * 0.21 + z * 0.13) + 0.18 * Math.sin(z * 0.27 - x * 0.09 + 2) + 0.1 * Math.sin(x * 0.51 + 1) * Math.sin(z * 0.43);

/** How many tiles outside the map a point lies (0 on it). */
function outside(w: number, h: number, x: number, z: number): number {
  return Math.max(0, -0.5 - x, x - (w - 0.5), -0.5 - z, z - (h - 0.5));
}

export class Beyond {
  readonly w: number;
  readonly h: number;

  /** Which map this was made for: the shape of the land never changes, so it is worked out once for each map. */
  readonly map: Campaign['map'];
  private shape: { pos: number[]; mist: number[]; land: number[]; river: number[] } | null = null;
  private from: Int32Array | null = null;
  private standing: { low: boolean; spots: BorderSpot[] } | null = null;

  constructor(private c: Campaign, private elev: number, private water: number) {
    this.map = c.map;
    this.w = c.map.w;
    this.h = c.map.h;
  }

  /** The border tile that a point outside carries on. The river and the cliffs wind a little on their way. */
  private source(x: number, z: number, d: number): [number, number] {
    const bend = 3 * Math.sin(d * 0.17) * smooth(d, 0, 6);
    const cx = THREE.MathUtils.clamp(Math.round(x + (x < -0.5 || x > this.w - 0.5 ? 0 : bend)), 0, this.w - 1);
    const cy = THREE.MathUtils.clamp(Math.round(z + (z < -0.5 || z > this.h - 0.5 ? 0 : bend)), 0, this.h - 1);
    return [cx, cy];
  }

  private topOf(x: number, y: number): number {
    const t = tileAt(this.c.map, x, y);
    return t.base === 'water' ? -0.5 : t.base === 'ford' ? -0.2 : t.elevation * this.elev;
  }

  private height(x: number, z: number): number {
    const d = outside(this.w, this.h, x, z);
    const [sx, sy] = this.source(x, z, d);
    const here = this.topOf(sx, sy);
    if (here < 0) return here;
    return here + smooth(d, 1.5, 22) * hills(x, z) * 3.2 * this.dry(x, z, d);
  }

  /** 0 by the river, 1 a few tiles from it: the hills stand back from the water. */
  private dry(x: number, z: number, d: number): number {
    let near = 5;
    for (let k = -4; k <= 4; k++) {
      const [ax, ay] = this.source(x + k, z, d);
      const [bx, by] = this.source(x, z + k, d);
      if (this.topOf(ax, ay) < 0 || this.topOf(bx, by) < 0) near = Math.min(near, Math.abs(k));
    }
    return smooth(near, 0, 5);
  }

  /** The tile whose colour the ground outside takes. Rough, or the last row would smear outwards in stripes. */
  private colourFrom(x: number, y: number): [number, number] {
    const d = outside(this.w, this.h, x, y);
    const [sx, sy] = this.source(x, y, d);
    if (this.topOf(sx, sy) < 0) return [sx, sy];
    const j = Math.round((rand(x, y) - 0.5) * Math.min(6, d));
    const inX = x >= 0 && x < this.w;
    const inY = y >= 0 && y < this.h;
    const jx = THREE.MathUtils.clamp(sx + (inX || !inY ? j : 0), 0, this.w - 1);
    const jy = THREE.MathUtils.clamp(sy + (inY || !inX ? j : 0), 0, this.h - 1);
    const t = tileAt(this.c.map, jx, jy);
    return this.topOf(jx, jy) < 0 || t.burned ? [sx, sy] : [jx, jy];
  }

  /** Grid lines along one side: two to a tile by the map (so that a cliff stays a cliff), wider further out. */
  private lines(n: number): number[] {
    const out: number[] = [];
    for (let d = BEYOND, step = 5; d > 0.01; d -= step) {
      step = d > 24 ? 4 : d > 10 ? 2 : 1;
      out.push(-0.5 - d);
    }
    const a = [...out];
    for (let i = 0; i < n; i++) a.push(i - 0.5 + 0.001, i + 0.5 - 0.001);
    for (let i = out.length - 1; i >= 0; i--) a.push(n - 1 - out[i]);
    return a;
  }

  /** For every pixel of the ground picture, the number of the map tile whose colour it takes. */
  colours(): Int32Array {
    if (this.from) return this.from;
    const wide = this.w + BEYOND * 2;
    const out = new Int32Array(wide * (this.h + BEYOND * 2));
    for (let i = 0; i < out.length; i++) {
      let x = (i % wide) - BEYOND;
      let y = Math.floor(i / wide) - BEYOND;
      if (!inBounds(this.map, x, y)) [x, y] = this.colourFrom(x, y);
      out[i] = y * this.w + x;
    }
    return (this.from = out);
  }

  private grid() {
    if (this.shape) return this.shape;
    const xs = this.lines(this.w);
    const zs = this.lines(this.h);
    const pos: number[] = [];
    const mist: number[] = [];
    const land: number[] = [];
    const river: number[] = [];
    const at = (i: number, j: number) => j * xs.length + i;
    for (const z of zs)
      for (const x of xs) {
        const d = outside(this.w, this.h, x, z);
        pos.push(x, this.height(x, z), z);
        mist.push(smooth(d, MIST_FROM, MIST_TO));
      }
    for (let j = 0; j + 1 < zs.length; j++)
      for (let i = 0; i + 1 < xs.length; i++) {
        const mx = (xs[i] + xs[i + 1]) / 2;
        const mz = (zs[j] + zs[j + 1]) / 2;
        if (outside(this.w, this.h, mx, mz) <= 0) continue;
        const q = [at(i, j), at(i, j + 1), at(i + 1, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)];
        land.push(...q);
        if (q.some((v) => pos[v * 3 + 1] < this.water)) river.push(...q);
      }
    return (this.shape = { pos, mist, land, river });
  }

  /** The ground, and the water in the river bed. */
  build(picture: THREE.DataTexture, wet: boolean, low: boolean, waterColour: number): THREE.Mesh[] {
    const { pos, mist, land, river } = this.grid();
    const ground = new THREE.BufferGeometry();
    ground.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    ground.setAttribute('aMist', new THREE.Float32BufferAttribute(mist, 1));
    ground.setAttribute('aSurface', new THREE.Float32BufferAttribute(new Float32Array(mist.length), 1));
    ground.setIndex(land);
    ground.computeVertexNormals();
    const mesh = new THREE.Mesh(ground, groundMaterial(picture, this.w, this.h, wet, low, BEYOND, true));
    mesh.receiveShadow = true;
    const out = [mesh];
    if (river.length) {
      const flat = new THREE.BufferGeometry();
      flat.setAttribute('position', new THREE.Float32BufferAttribute(pos.map((v, i) => (i % 3 === 1 ? this.water : v)), 3));
      flat.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
      flat.setAttribute('aMist', new THREE.Float32BufferAttribute(mist, 1));
      flat.setIndex(river);
      const m = new THREE.MeshStandardMaterial({ color: waterColour, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.82 });
      m.onBeforeCompile = misty;
      m.customProgramCacheKey = () => 'fhMistyWater';
      out.push(new THREE.Mesh(flat, m));
    }
    return out;
  }

  /** What stands outside: shoulder to shoulder along the border, then thinner, and nothing where creatures come in. */
  spots(low: boolean): BorderSpot[] {
    if (this.standing?.low === low) return this.standing.spots;
    const out: BorderSpot[] = [];
    const gaps = this.c.map.approaches.flatMap((a) => a.entry);
    const ends = (g: number, n: number, v: number) => (g === 0 && v < 0) || (g === n - 1 && v >= n);
    const deep = low ? 1 : 13;
    for (let y = -deep; y < this.h + deep; y++)
      for (let x = -deep; x < this.w + deep; x++) {
        if (inBounds(this.c.map, x, y)) continue;
        const d = Math.ceil(outside(this.w, this.h, x, y));
        const r = rand(x, y);
        const chance = d === 1 ? 0.88 : d === 2 ? 0.5 : d < 6 ? 0.13 : 0.05;
        if (r > chance) continue;
        // The gap is as wide as the way in, and widens slowly behind it.
        const wide = Math.floor(d / 4);
        if (gaps.some((g) => (ends(g.x, this.w, x) && Math.abs(g.y - y) <= wide) || (ends(g.y, this.h, y) && Math.abs(g.x - x) <= wide))) continue;
        const px = x + (rand(x + 9, y) - 0.5) * 0.5;
        const pz = y + (rand(x, y + 9) - 0.5) * 0.5;
        const top = this.height(px, pz);
        if (top < 0) continue;
        const k = rand(x + 31, y + 17);
        out.push({ x: px, y: top, z: pz, d, r: rand(x + 5, y + 71), kind: d === 1 ? (k < 0.6 ? 'rock' : k < 0.8 ? 'tree' : 'plant') : k < 0.3 ? 'rock' : k < 0.8 ? 'tree' : 'plant' });
      }
    this.standing = { low, spots: out };
    return out;
  }
}
