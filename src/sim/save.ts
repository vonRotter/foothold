// Saving is a snapshot of the campaign: all of its state is plain data (including the
// random generator's state), so a restored campaign continues exactly as the original would.

import { fillPayers, nextOffer, startBuildPhase, startingPods } from './campaign';
import { TOTAL_ATTACKS } from './data';
import { siteOf } from './sites';
import type { AdaptationId, Campaign } from './types';

/** Bump when the shape of Campaign changes in a way old saves cannot be read into. */
export const SAVE_VERSION = 2;
/** Saves this old can still be read: `upgrade` fills in what they do not have. */
const OLDEST = 1;

export interface SaveFile {
  version: number;
  savedAt: string;
  campaign: Campaign;
  /** Adaptations the player has learned about (interface state worth keeping). */
  known: AdaptationId[];
}

export function serialize(c: Campaign, known: Iterable<AdaptationId>): string {
  const file: SaveFile = { version: SAVE_VERSION, savedAt: new Date().toISOString(), campaign: c, known: [...known] };
  return JSON.stringify(file);
}

/** Parse a save, or null if it is missing, damaged, or from an incompatible version. */
export function deserialize(text: string | null): SaveFile | null {
  if (!text) return null;
  try {
    const f = JSON.parse(text) as SaveFile;
    if (typeof f.version !== 'number' || f.version < OLDEST || f.version > SAVE_VERSION) return null;
    const c = f.campaign;
    if (!c || !c.map?.tiles?.length || !Array.isArray(c.colonists) || typeof c.rng?.state !== 'number') return null;
    // Saves from before the cargo pods: the pods are still lying where they landed.
    if (!Array.isArray(c.pods)) c.pods = startingPods();
    // Saves from before stores became the one resource: salvage joins the stores.
    if (c.salvage > 0) {
      c.stores += c.salvage;
      c.salvage = 0;
    }
    // Saves from before build points had owners: say who paid for what was placed.
    fillPayers(c);
    if (f.version < 2) upgrade(c);
    return { ...f, version: SAVE_VERSION, known: Array.isArray(f.known) ? f.known : [] };
  } catch {
    return null;
  }
}

/**
 * Version 1 was the three-mission prototype. Its map, colonists, and rules are all still here, so
 * a campaign from then goes on where it was: three more missions follow the ones it knew.
 */
function upgrade(c: Campaign): void {
  c.totalAttacks = TOTAL_ATTACKS;
  c.offer ??= null;
  for (const col of c.colonists) col.perks ??= [];
  // The old last mission had been played: there is a fourth to prepare for now.
  if (!c.battle && !c.build && c.history.length && c.colonists.some((x) => x.status === 'active')) {
    c.offer = nextOffer(c);
    startBuildPhase(c);
  }
  const b = c.battle;
  if (!b) return;
  // A mission under way is finished by the rules it began with: hold the target.
  b.goal ??= { kind: 'defend' };
  b.clouds ??= [];
  b.nest ??= null;
  b.taken ??= [];
  b.freed ??= [];
  for (const w of b.waves) {
    const entry = c.map.approaches.find((a) => a.id === w.approach)?.entry;
    w.at ??= entry?.length ? { ...entry[Math.floor(entry.length / 2)] } : { x: 24, y: 0 };
  }
  for (const k of b.creatures) k.facing ??= { x: 0, y: 1 };
}

/** A short line for the title screen: where the saved campaign stands. */
export function describeSave(f: SaveFile): string {
  const c = f.campaign;
  const alive = c.colonists.filter((x) => x.status === 'active').length;
  const where = c.battle
    ? c.battle.phase === 'deploy'
      ? `Mission ${c.battle.attack} of ${c.totalAttacks}, deployment`
      : `Mission ${c.battle.attack} of ${c.totalAttacks}, turn ${c.battle.turn}`
    : `Building before mission ${c.attack} of ${c.totalAttacks}`;
  const site = c.site && c.site !== 'valley' ? `${siteOf(c).name} · ` : '';
  return `${site}${where} · ${alive} of ${c.colonists.length} colonists · seed ${c.seed}`;
}
