import type { SiteId } from '../sim/types';

import { int, makeRng } from '../sim/rng';

// Two visual languages. Human things: straight lines, right angles, warm whites and
// signal orange. The world: curves and growth, bruise purples and deep greens.

export const PAL = {
  sky: 0x1d2126,
  fog: 0x1d2126,
  ground: 0x7a6e50,
  groundHigh: 0x857a58,
  groundTop: 0x908463,
  groundPeak: 0x9c9070,
  cliff: 0x4d463f,
  riverbed: 0x3d3a30,
  water: 0x2c5a6b,
  ford: 0x86c4c8,
  crate: 0x9a8f7a,
  sand: 0xa38f66,
  pad: 0x8c9196,
  padLine: 0xb9bec2,
  burned: 0x2e2a26,
  rock: 0x5b524a,
  trunk: 0x4a3a2a,
  canopy: 0x3e5a3a,
  canopyDark: 0x2f4a30,
  thorn: 0x8a2f63,
  thornTip: 0xc04a8a,

  wall: 0xd2cdc1,
  wallOvergrown: 0xa3889a,
  building: 0xdcd6c8,
  buildingTrim: 0xe07a2e,
  buildingDark: 0x3a3d42,
  rubble: 0x8d8a83,

  rifleman: 0xe07a2e,
  marksman: 0x4aa3d8,
  engineer: 0xe0c22e,
  xenobiologist: 0x7bd88f,
  breacher: 0xd8503f,
  pathfinder: 0x9a8f3c,
  medic: 0xf0ece2,
  signaller: 0x9d7be0,
  retired: 0x8a8a8a,
  skin: 0xcfc6b8,

  grazer: 0xb0447a,
  rootcrawler: 0x8c5a32,
  senseGlow: 0x66ffee,
  mound: 0x5a4632,

  walk: 0x4aa3d8,
  dash: 0xe0b22e,
  zone: 0x7bd88f,
  danger: 0xe0443a,
  select: 0xffffff,
} as const;

/** Skin and hair tones for colonists, shared by the portraits and the figures. */
export const SKIN = ['#d9b89a', '#b98d6a', '#8a5f42', '#e6c9ad', '#6b4630'];
export const HAIR = ['#1d1a17', '#4a3423', '#8a6a3e', '#b8b0a2', '#2c2a2e'];

/** A colonist's skin and hair: the first two draws of their portrait seed, as in the portrait. */
export function lookOf(portraitSeed: number): { skin: string; hair: string } {
  const r = makeRng(portraitSeed);
  const skin = SKIN[int(r, SKIN.length)];
  const hair = HAIR[int(r, HAIR.length)];
  return { skin, hair };
}

/** The ground of each landing site, low to high: the valley's own, a wetter green by the river, and dark earth in the thicket. */
export const SITE_GROUND: Record<SiteId, number[]> = {
  valley: [PAL.ground, PAL.groundHigh, PAL.groundTop, PAL.groundPeak],
  island: [0x6f7750, 0x7f8458, 0x908f64, 0x9c9a72],
  thicket: [0x6b5647, 0x7b6652, 0x8a775f, 0x98876c],
};
