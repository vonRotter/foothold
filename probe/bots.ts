// Scripted players for the balance probe. They only use what a player can see and do.
import {
  beaconDue,
  buildBlocked,
  buildPointsLeft,
  canDrop,
  dropBuilding,
  learn,
  material,
  placeWall,
  repairBuilding,
  setJob,
} from '../src/sim/campaign';
import {
  beginBattle,
  bodyTiles,
  burnNest,
  burnProblem,
  canDeployAt,
  canStabilize,
  canTarget,
  canThrow,
  deploy,
  endTurn,
  fire,
  hillDanger,
  inCloud,
  isAlone,
  draggedAlone,
  liveCreatures,
  lureLane,
  moveRange,
  moveUnit,
  nearestBody,
  nestTiles,
  overwatch,
  patchBuilding,
  plated,
  pointOut,
  pointProblem,
  predictFirstWave,
  raiseWall,
  runBlocked,
  runHits,
  runLanes,
  shout,
  shoutProblem,
  shotBreakdown,
  sporeDamage,
  stabilize,
  startBattle,
  targetProblem,
  throwArea,
  unitStats,
  wallProblem,
} from '../src/sim/combat';
import { HEARING, SHOUT_TILES, SPECIES, WEAPONS } from '../src/sim/data';
import { CENTER, adjacent, chebyshev, coverAgainst, dist, samePos, tileAt } from '../src/sim/map';
import { goalTiles, rankApproaches } from '../src/sim/mind';
import { reach } from '../src/sim/path';
import type { BodyPart, Campaign, Creature, UnitState, Vec, WeaponId } from '../src/sim/types';

export type Bot = (c: Campaign) => void;

// What a player does in a mission, counted: the probe uses it to see whether missions ask for different play.
export const tally = { shots: 0, legs: 0, sides: 0, thrown: 0, watch: 0, fires: 0, walls: 0, shouts: 0, steps: 0, turns: 0, people: 0, apart: 0, out: 0 };
export function resetTally() {
  for (const k of Object.keys(tally) as (keyof typeof tally)[]) tally[k] = 0;
}
const do_fire: typeof fire = (c, id, w, k, part) => {
  tally.shots += 1;
  if (part === 'legs') tally.legs += 1;
  const q = c.battle!.creatures.find((x) => x.id === k)!;
  if (q.species === 'thornback' && !plated(q, c.battle!.units.find((u) => u.colonistId === id)!.pos)) tally.sides += 1;
  return fire(c, id, w, k, part);
};
const do_throwArea: typeof throwArea = (...a) => ((tally.thrown += 1), throwArea(...a));
const do_overwatch: typeof overwatch = (...a) => ((tally.watch += 1), overwatch(...a));
const do_burnNest: typeof burnNest = (...a) => ((tally.fires += 1), burnNest(...a));
const do_moveUnit: typeof moveUnit = (c, id, to) => {
  tally.steps += dist(c.battle!.units.find((u) => u.colonistId === id)!.pos, to);
  return moveUnit(c, id, to);
};
/** Where the squad stands when the player ends the turn. */
function noteTurn(c: Campaign) {
  const up = c.battle!.units.filter((u) => !u.downed && !u.carriedBy);
  tally.turns += 1;
  for (const u of up) {
    tally.people += 1;
    tally.out += dist(u.pos, CENTER);
    tally.apart += up.length > 1 ? Math.min(...up.filter((o) => o !== u).map((o) => chebyshev(o.pos, u.pos))) : 0;
  }
}

export function turns(c: Campaign, act: (colonistId: string) => void, before?: () => void) {
  let guardN = 0;
  while (c.battle!.phase !== 'over' && guardN++ < 200) {
    before?.();
    for (const u of [...c.battle!.units]) {
      if (c.battle!.phase !== 'player' || u.downed || u.carriedBy || u.actions === 0) continue;
      act(u.colonistId);
    }
    if (c.battle!.phase === 'player') {
      noteTurn(c);
      endTurn(c);
    }
  }
}

/** Stays where it deployed, shoots the first thing it can at the torso, otherwise overwatches. */
export function stationary(c: Campaign) {
  startBattle(c);
  beginBattle(c);
  turns(c, (u) => {
    const b = c.battle!;
    const st = unitStats(c.colonists.find((x) => x.id === u)!);
    for (const w of st.weapons) {
      const t = liveCreatures(b).find((k) => !k.burrowed && canTarget(c, u, w, k.id));
      if (t) return void do_fire(c, u, w, t.id, 'torso');
    }
    do_overwatch(c, u);
  });
}

/** Deploys next to the target, takes the best expected shot (any part), prioritises rootcrawlers. */
export function guard(c: Campaign) {
  const b0 = startBattle(c);
  const goals = goalTiles(c, b0.intent).filter((p) => canDeployAt(c, p));
  b0.units.forEach((u, i) => {
    const g = goals[(i * 3) % Math.max(1, goals.length)];
    if (g) deploy(c, u.colonistId, g);
  });
  beginBattle(c);
  turns(c, (u) => {
    const b = c.battle!;
    const unit = b.units.find((x) => x.colonistId === u)!;
    const st = unitStats(c.colonists.find((x) => x.id === u)!);
    const ts = liveCreatures(b).filter((k) => !k.burrowed);
    let best: { w: WeaponId; k: string; part: BodyPart; ev: number } | null = null;
    for (const w of st.weapons)
      for (const k of ts) {
        if (!canTarget(c, u, w, k.id)) continue;
        for (const part of ['torso', 'head', 'legs'] as BodyPart[]) {
          const bd = shotBreakdown(c, u, w, k.id, part);
          const ev = ((bd.chance / 100) * Math.min(bd.damage, k.hp)) / k.hp + (k.species === 'rootcrawler' ? 0.2 : 0);
          if (!best || ev > best.ev) best = { w, k: k.id, part, ev };
        }
      }
    if (best) return void do_fire(c, u, best.w, best.k, best.part);
    const near = ts.sort((p, q) => dist(p.pos, unit.pos) - dist(q.pos, unit.pos))[0];
    if (near && dist(near.pos, unit.pos) > 10) {
      const d = moveRange(c, u).walk.sort((p, q) => dist(p, near.pos) - dist(q, near.pos))[0];
      if (d) do_moveUnit(c, u, d);
    }
    do_overwatch(c, u);
  });
}

// ---------------------------------------------------------------- the bot that plays with sense

/** Which answers the bot knows. Each can be turned off, to measure what the habit it replaces costs. */
export interface Sense {
  /** While something digs, stays near what it wants, and ends the turn on Overwatch: it can only be shot once it comes up. */
  watch: boolean;
  /** Against Rootcrawlers: one colonist makes a little noise among friends who wait in silence ('one'), nobody does (undefined), or everyone moves about all the time ('all'). */
  noise?: 'one' | 'all';
  /** Legs, sides, and explosives against Thornbacks; otherwise always the body. */
  flank: boolean;
  /** Stands next to someone while there are Skimmers about. */
  pairs: boolean;
  /** Hits a Thornback's legs before it runs, stays out of its way, and shoots it while it is stunned. */
  runs: boolean;
  /** Against Skimmers: stands so that no one can be dragged away from the others. */
  braced: boolean;
  /** Steps out of spores, keeps apart, and walks up to Sporecasters; otherwise the squad sticks together and stays put in them. */
  spread: boolean;
  /** Goes for the Hill's legs, then its heart. */
  kneel: boolean;
  /** Puts a low wall in the way of a run that no one has stopped, if there is a store for it. */
  wall: boolean;
  /** Shouts to turn a run on themselves, from a spot where it ends in a rock or a wall, or runs past. */
  shout: boolean;
  /** Moves at all, for a better shot or a safer place. */
  moves: boolean;
}
export const FULL: Sense = { watch: true, noise: 'one', flank: true, pairs: true, runs: true, braced: true, spread: true, kneel: true, wall: true, shout: true, moves: true };

/**
 * An average player: knows the goal, moves, takes cover, and picks good shots, but remembers what
 * to do about the new creature only every other time a colonist acts.
 */
export const average: Bot = (c) => forgetful()(c);

/**
 * The same, with some answers never learned (`never`), or with a better memory for runs while one is shown in
 * red (`heeds`: how often, 0 to 1): what the clearer warnings are meant to do. How far they do it, only people can show.
 */
export function forgetful(never: Partial<Sense> = {}, heeds = 0): Bot {
  return (c) => forgetfulTurns(c, { ...FULL, ...never }, heeds);
}
function forgetfulTurns(c: Campaign, KNOWS: Sense, heeds: number) {
  let n = c.seed * 7919 + c.attack;
  const remembers = () => {
    n = (Math.imul(n, 1103515245) + 12345) >>> 0;
    return ((n >>> 16) & 1) === 1;
  };
  // A second coin, so that the first falls the same way whether it is used or not.
  let m = c.seed * 104729 + c.attack;
  const heeded = () => {
    if (!heeds || !runLanes(c).length) return false;
    m = (Math.imul(m, 1103515245) + 12345) >>> 0;
    return ((m >>> 16) & 1023) / 1024 < heeds;
  };
  startBattle(c);
  deployWell(c, remembers() ? KNOWS : NONE);
  beginBattle(c);
  turns(c, (id) => play(c, id, remembers() ? KNOWS : heeded() ? { ...NONE, flank: true, runs: true, wall: KNOWS.wall, shout: KNOWS.shout } : NONE));
}
export const NONE: Sense = { watch: false, flank: false, pairs: false, runs: false, braced: false, spread: false, kneel: false, wall: false, shout: false, moves: true };

const WORTH: Record<Creature['species'], number> = { grazer: 1, rootcrawler: 1.5, thornback: 1.7, skimmer: 1.4, sporecaster: 1.4, hill: 3 };

export function sensible(sense: Partial<Sense> = {}): Bot {
  const S = { ...FULL, ...sense };
  return (c) => {
    const b0 = startBattle(c);
    deployWell(c, S);
    beginBattle(c);
    void b0;
    turns(c, (id) => play(c, id, S));
  };
}

function targetCentre(c: Campaign): Vec {
  const b = c.battle!;
  if (b.nest) return { x: b.nest.pos.x, y: b.nest.pos.y };
  if (b.intent.kind === 'building') {
    const id = b.intent.buildingId;
    const x = c.buildings.find((q) => q.id === id)!;
    return { x: x.pos.x + (x.size - 1) / 2, y: x.pos.y + (x.size - 1) / 2 };
  }
  return CENTER;
}

function deployWell(c: Campaign, S: Sense) {
  const b = c.battle!;
  const from = b.waves[0].at;
  const mid = targetCentre(c);
  const spots: Vec[] = [];
  for (let y = CENTER.y - 10; y <= CENTER.y + 10; y++) for (let x = CENTER.x - 10; x <= CENTER.x + 10; x++) if (canDeployAt(c, { x, y })) spots.push({ x, y });
  const taken: Vec[] = [];
  b.units.forEach((u) => {
    let best: Vec | null = null;
    let score = -Infinity;
    for (const p of spots) {
      if (taken.some((q) => samePos(p, q))) continue;
      let s = 0;
      if (b.goal.kind === 'nest') s -= dist(p, b.nest!.pos) * 1.0;
      else s -= Math.abs(dist(p, mid) - 4) * 0.5 + dist(p, from) * 0.06;
      s += coverAgainst(c.map, p, from) * 0.8;
      const near = Math.min(...taken.map((q) => chebyshev(p, q)), 99);
      if (b.goal.kind === 'people') s += S.pairs ? (near === 1 ? 6 : taken.length ? -4 : 0) : near >= 4 ? 4 : 0;
      else s += near === 1 ? (b.goal.kind === 'nest' ? -2 : 0) : near <= 4 ? 0.8 : 0;
      if (s > score) {
        score = s;
        best = p;
      }
    }
    if (best) {
      taken.push(best);
      deploy(c, u.colonistId, best);
    }
  });
}

/** What a shot is worth: how much of the creature it takes, how much that matters, and side effects. */
function worthOf(c: Campaign, id: string, w: WeaponId, k: Creature, part: BodyPart, S: Sense, at?: Vec): number {
  const bd = shotBreakdown(c, id, w, k.id, part, false, at);
  const p = bd.chance / 100;
  if (k.species === 'hill') {
    if (!S.kneel) return part === 'torso' ? p * 0.5 : -1;
    if (part === 'head') return k.kneeling ? (p * bd.damage) / 6 : -1;
    if (part === 'legs') return k.kneeling ? p * 0.3 : (p * bd.damage) / 5;
    return p * 0.3;
  }
  if (k.species === 'thornback' && !S.flank && part !== 'torso') return -1;
  let v = ((p * Math.min(bd.damage, k.hp)) / k.hp) * WORTH[k.species];
  if (bd.damage >= k.hp) v += p * 0.4;
  if (k.carrying) v *= 3;
  if (bd.effect === 'lets go') v += p * (S.pairs ? 4.5 : 1);
  if (k.species === 'thornback' && (bd.effect === 'slows' || bd.effect === 'breaks its run') && !k.slowed) v += p * 1.1;
  if (S.runs && k.run && part === 'legs') v += p * 2.5;
  return v;
}

function bestShot(c: Campaign, id: string, S: Sense, at?: Vec) {
  const st = unitStats(c.colonists.find((x) => x.id === id)!);
  let best: { w: WeaponId; k: string; part: BodyPart; v: number } | null = null;
  for (const k of liveCreatures(c.battle!)) {
    if (k.burrowed) continue;
    for (const w of st.weapons) {
      if (WEAPONS[w].area || targetProblem(c, id, w, k.id, at)) continue;
      for (const part of ['torso', 'legs', 'head'] as BodyPart[]) {
        const v = worthOf(c, id, w, k, part, S, at);
        if (v > 0 && (!best || v > best.v)) best = { w, k: k.id, part, v };
      }
    }
  }
  return best;
}

function bestThrow(c: Campaign, id: string, S: Sense) {
  const b = c.battle!;
  const st = unitStats(c.colonists.find((x) => x.id === id)!);
  let best: { w: WeaponId; at: Vec; v: number } | null = null;
  for (const w of st.weapons) {
    if (!WEAPONS[w].area) continue;
    for (const k of liveCreatures(b)) {
      if (k.burrowed) continue;
      for (const t of [k.pos, { x: k.pos.x + 1, y: k.pos.y }, { x: k.pos.x - 1, y: k.pos.y }, { x: k.pos.x, y: k.pos.y + 1 }, { x: k.pos.x, y: k.pos.y - 1 }]) {
        if (!canThrow(c, id, w, t)) continue;
        if (b.units.some((u) => chebyshev(u.pos, t) <= 1)) continue;
        let v = -0.5;
        for (const q of liveCreatures(b)) {
          if (q.burrowed || !bodyTiles(q).some((p) => chebyshev(p, t) <= 1)) continue;
          const dmg = WEAPONS[w].damage + (w === 'flamer' ? 1 : 0);
          v += q.species === 'hill' ? (S.kneel ? 1.6 : 0.3) : (Math.min(dmg, q.hp) / q.hp) * WORTH[q.species] + (dmg >= q.hp ? 0.4 : 0);
        }
        if (v > 0 && (!best || v > best.v)) best = { w, at: t, v };
      }
    }
  }
  return best;
}

/** Where Skimmers come from: the ones on the map, or the next wave's way in. */
function flyersFrom(c: Campaign): Vec[] {
  const b = c.battle!;
  const here = liveCreatures(b).filter((k) => k.species === 'skimmer' && !k.carrying).map((k) => k.pos);
  if (here.length) return here;
  const w = b.waves.find((x) => !x.arrived);
  return w ? [w.at] : [];
}

/** How good a tile is to end the turn on. */
function placeValue(c: Campaign, u: UnitState, p: Vec, S: Sense, walkTo: Map<number, number> | null): number {
  const b = c.battle!;
  let s = 0;
  if (S.spread && inCloud(b, p)) s -= 0.3 + 0.6 * sporeDamage(b, u, p);
  if (hillDanger(c).some((q) => samePos(p, q))) s -= 2;
  const live = liveCreatures(b);
  for (const k of live) {
    if (k.burrowed || k.species === 'hill') continue;
    const d = dist(p, k.pos);
    if (k.species === 'grazer' && d <= 9) s -= 0.12 * (2 - coverAgainst(c.map, p, k.pos));
    if (k.species === 'thornback' && d <= (k.slowed ? 2.5 : 4.5)) s -= 0.5;
    if (k.species === 'rootcrawler' && d <= 3) s -= 0.4;
  }
  const flyers = live.some((k) => k.species === 'skimmer') || (b.goal.kind === 'people' && b.waves.some((w) => !w.arrived));
  if (flyers && S.pairs && isAlone(b, u, p)) s -= 1.6;
  if (flyers && S.braced && !isAlone(b, u, p)) {
    const from = flyersFrom(c);
    s -= (0.6 * from.filter((q) => draggedAlone(c, q, { id: u.colonistId, pos: p })).length) / Math.max(1, from.length);
  }
  if (S.runs && runLanes(c).some((q) => samePos(p, q))) s -= 1.2;
  if (b.goal.kind === 'nest' && !S.spread) s += 0.5 * b.units.filter((o) => o !== u && !o.downed && chebyshev(o.pos, p) <= 1).length;
  if (live.some((k) => k.species === 'sporecaster') && S.spread) {
    s -= 0.35 * b.units.filter((o) => o !== u && !o.downed && chebyshev(o.pos, p) <= 2).length;
    if (!walkTo) s -= 0.05 * Math.min(...live.filter((k) => k.species === 'sporecaster').map((k) => dist(k.pos, p)));
  }
  if (S.watch && live.some((k) => k.burrowed)) s -= 0.25 * Math.max(0, dist(p, targetCentre(c)) - 3);
  if (walkTo) s -= 0.3 * (walkTo.get(p.y * 1000 + p.x) ?? 60);
  else s -= 0.05 * Math.max(0, dist(p, targetCentre(c)) - 5);
  return s;
}

/**
 * A run that will hit something of ours, and the certain ways to stop it: a low wall in the red, or a shout. Both
 * cost something, so they wait until the friends who still have a shot at its legs have had it.
 * True if this colonist has done one of them.
 */
function stopRun(c: Campaign, id: string, S: Sense): boolean {
  if (!S.wall && !S.shout) return false;
  const b = c.battle!;
  const u = b.units.find((x) => x.colonistId === id)!;
  const col = c.colonists.find((x) => x.id === id)!;
  const runs = liveCreatures(b).filter((k) => k.run && !runBlocked(c, k) && runHits(c, k));
  if (!runs.length) return false;
  const later = b.units.filter((x) => x !== u && !x.downed && !x.carriedBy && x.actions > 0).length;
  if (later >= 2 * runs.length) return false;
  // A good shot at the legs is worth more than a wall: it stops the run for good.
  const legs = (at?: Vec) => Math.max(0, ...runs.flatMap((k) => unitStats(col).weapons.filter((w) => !WEAPONS[w].area && !targetProblem(c, id, w, k.id, at)).map((w) => shotBreakdown(c, id, w, k.id, 'legs', false, at).chance)));
  if (later > 0 && legs() >= 65) return false;
  const spots = [u.pos, ...(u.actions === 2 ? moveRange(c, id).walk : [])];
  const near = (p: Vec) => dist(p, u.pos);
  if (S.wall && (c.stores ?? 0) > 0) {
    let best: { to: Vec; at: Vec; v: number } | null = null;
    for (const to of spots)
      for (const k of runs)
        for (const at of k.run!) {
          const t = tileAt(c.map, at.x, at.y);
          if (!adjacent(to, at) || t.growth || t.structure || t.base === 'ford' || b.units.some((x) => x !== u && samePos(x.pos, at)) || (samePos(at, u.pos) && samePos(to, u.pos))) continue;
          if (runs.some((q) => q.run!.some((p) => samePos(p, to)))) continue;
          const v = runs.filter((q) => q.run!.some((p) => samePos(p, at))).length * 5 - near(to) * 0.1 - (dist(to, k.pos) < 2 ? 1 : 0);
          if (!best || v > best.v) best = { to, at, v };
        }
    if (best) {
      if (!samePos(best.to, u.pos)) do_moveUnit(c, id, best.to);
      if (!wallProblem(c, id, best.at)) {
        tally.walls += 1;
        raiseWall(c, id, best.at);
        return true;
      }
      return false;
    }
  }
  if (S.shout) {
    let best: { to: Vec; v: number } | null = null;
    for (const to of spots) {
      let v = -near(to) * 0.05;
      for (const k of liveCreatures(b).filter((x) => x.run && chebyshev(x.pos, to) <= SHOUT_TILES)) {
        const { lane, into } = lureLane(c, k, to);
        const wall = lane.findIndex((p) => tileAt(c.map, p.x, p.y).structure);
        const me = lane.findIndex((p) => samePos(p, to));
        const building = wall < 0 && !!into && !!tileAt(c.map, into.x, into.y).buildingId;
        const stuns = wall >= 0 || (!!into && !building);
        const reached = me >= 0 && (wall < 0 || wall > me);
        // Whoever shouts from where they stand can still step aside.
        const hurt = reached && !samePos(to, u.pos);
        v += building ? -5 : (stuns ? 3 : 2) - (hurt ? (col.hp > 4 ? 1.5 : 6) : 0) - 3 * b.units.filter((x) => x !== u && lane.some((p) => samePos(p, x.pos))).length;
      }
      if (!best || v > best.v) best = { to, v };
    }
    if (best && best.v > 0.8) {
      if (!samePos(best.to, u.pos)) do_moveUnit(c, id, best.to);
      if (!shoutProblem(c, id)) {
        tally.shouts += 1;
        shout(c, id);
        // Out of the way, if there is still a step to take.
        if (u.actions > 0 && runLanes(c).some((p) => samePos(p, u.pos))) {
          const d = moveRange(c, id).walk.filter((p) => !runLanes(c).some((q) => samePos(p, q))).sort((p, q) => near(p) - near(q))[0];
          if (d) do_moveUnit(c, id, d);
        }
        return true;
      }
    }
  }
  return false;
}

function play(c: Campaign, id: string, S: Sense) {
  const b = c.battle!;
  const u = b.units.find((x) => x.colonistId === id)!;
  const col = c.colonists.find((x) => x.id === id)!;
  const isUp = () => b.phase === 'player' && b.units.includes(u) && !u.downed && !u.carriedBy && u.actions > 0;
  // The way to the nest, once per call.
  let walkTo: Map<number, number> | null = null;
  if (b.nest && b.nest.hp > 0) {
    walkTo = new Map();
    for (const t of nestTiles(b.nest)) {
      const r = reach(c.map, t, 40, { mover: 'creature', blocked: new Set(), occupied: new Set() });
      for (const [k, v] of r.cost) walkTo.set(k, Math.min(v, walkTo.get(k) ?? Infinity));
    }
    while (isUp() && !burnProblem(c, id)) do_burnNest(c, id);
    if (!isUp()) return;
  }
  // Someone bleeding within reach comes first.
  const down = b.units.filter((x) => x.downed && !x.stabilized).sort((p, q) => dist(p.pos, u.pos) - dist(q.pos, u.pos))[0];
  if (down) {
    if (canStabilize(c, id, down.colonistId)) stabilize(c, id, down.colonistId);
    else if (S.moves && u.actions === 2) {
      const spot = moveRange(c, id).walk.filter((p) => adjacent(p, down.pos)).sort((p, q) => placeValue(c, u, q, S, null) - placeValue(c, u, p, S, null))[0];
      if (spot) {
        do_moveUnit(c, id, spot);
        if (canStabilize(c, id, down.colonistId)) stabilize(c, id, down.colonistId);
      }
    }
    if (!isUp()) return;
  }
  if (typeof patchBuilding === 'function' && b.intent.kind === 'building') patchBuilding(c, id);
  if (!isUp()) return;
  if (col.perks?.includes('point_out') && u.actions === 2) {
    const k = liveCreatures(b).filter((q) => !pointProblem(c, id, q.id)).sort((p, q) => WORTH[q.species] * Math.min(8, q.hp) - WORTH[p.species] * Math.min(8, p.hp))[0];
    if (k && k.hp > 3) pointOut(c, id, k.id);
  }
  if (stopRun(c, id, S) && !isUp()) return;
  if (!isUp()) return;
  // Move and shoot, or shoot from here: whichever is worth most.
  const here = placeValue(c, u, u.pos, S, walkTo);
  let plan: { to: Vec | null; v: number } = { to: null, v: here + Math.max(bestShot(c, id, S)?.v ?? 0, bestThrow(c, id, S)?.v ?? 0) };
  if (S.moves && u.actions === 2) {
    const r = moveRange(c, id);
    const cands = r.walk.map((p) => ({ p, v: placeValue(c, u, p, S, walkTo) })).sort((p, q) => q.v - p.v);
    for (const q of cands.slice(0, 14)) {
      const v = q.v + (bestShot(c, id, S, q.p)?.v ?? 0) - 0.05;
      if (v > plan.v) plan = { to: q.p, v };
    }
    // On the way to the nest, running is worth a turn without a shot while it is far.
    if (walkTo) {
      const far = walkTo.get(u.pos.y * 1000 + u.pos.x) ?? 60;
      if (far > 11) {
        const d = r.dash.map((p) => ({ p, v: placeValue(c, u, p, S, walkTo) })).sort((p, q) => q.v - p.v)[0];
        if (d && d.v > plan.v) return void do_moveUnit(c, id, d.p);
      }
    }
  }
  if (plan.to) do_moveUnit(c, id, plan.to);
  if (!isUp()) return;
  while (isUp() && b.nest && !burnProblem(c, id)) do_burnNest(c, id);
  if (!isUp()) return;
  const shot = bestShot(c, id, S);
  const thr = bestThrow(c, id, S);
  // Something digs, or stands there in its closed shell: whoever knows better keeps quiet, and waits for it.
  if (S.watch && (shot?.v ?? 0) < 0.35 && (thr?.v ?? 0) < 0.35 && liveCreatures(b).some((k) => k.species === 'rootcrawler')) {
    const bait = b.units.find((x) => !x.downed && !x.carriedBy && c.colonists.find((q) => q.id === x.colonistId)!.hp > 3);
    if (S.noise && u.actions === 2 && !u.noise && (S.noise === 'all' || bait === u) && liveCreatures(b).some((k) => k.burrowed && dist(k.pos, u.pos) <= HEARING + 4)) {
      // a short walk to where most friends can cover the spot, and not on top of what they want
      const worth = (p: Vec) => placeValue(c, u, p, S, walkTo) + 0.5 * b.units.filter((o) => o !== u && !o.downed && dist(o.pos, p) <= 7).length + 0.15 * Math.min(6, dist(p, targetCentre(c)));
      const d = moveRange(c, id).walk.sort((p, q) => worth(q) - worth(p))[0];
      if (d) do_moveUnit(c, id, d);
    }
    return void do_overwatch(c, id);
  }
  if (thr && thr.v > (shot?.v ?? 0) + 0.2) do_throwArea(c, id, thr.w, thr.at);
  else if (shot && (shot.v > 0.12 || !walkTo)) do_fire(c, id, shot.w, shot.k, shot.part);
  if (!isUp()) return;
  // An action left after shooting (shoot and move), or nothing to shoot.
  if (S.moves) {
    const d = moveRange(c, id).walk.map((p) => ({ p, v: placeValue(c, u, p, S, walkTo) })).sort((p, q) => q.v - p.v)[0];
    if (d && d.v > placeValue(c, u, u.pos, S, walkTo) + 0.2 && (u.shot || walkTo || u.actions === 2)) do_moveUnit(c, id, d.p);
  }
  if (!isUp()) return;
  while (isUp() && b.nest && !burnProblem(c, id)) do_burnNest(c, id);
  if (isUp() && S.watch) do_overwatch(c, id);
}

// ---------------------------------------------------------------- between missions

/**
 * The beacon has to be put down before the last mission. Without much thought: near the middle.
 * With an eye for what the dialog says (`clever`): where the Hill would start furthest away.
 */
export function putBeacon(c: Campaign, clever = false) {
  if (!beaconDue(c) || c.buildings.some((b) => b.kind === 'beacon')) return;
  const spots: Vec[] = [];
  for (let y = 15; y <= 32; y++) for (let x = 15; x <= 32; x++) if (canDrop(c, 'beacon', { x, y })) spots.push({ x, y });
  spots.sort((p, q) => dist(p, CENTER) - dist(q, CENTER));
  let best = spots[0];
  if (clever) {
    let far = -Infinity;
    for (const p of spots.filter((q) => dist(q, CENTER) <= 4)) {
      const t = structuredClone(c);
      if (!dropBuilding(t, 'beacon', p)) continue;
      const d = dist(predictFirstWave(t).at, p);
      if (d > far) {
        far = d;
        best = p;
      }
    }
  }
  if (best) dropBuilding(c, 'beacon', best);
}

/** Take the first or the second thing on offer. */
export function pickPerk(c: Campaign, which: 0 | 1) {
  if (c.offer) learn(c, c.offer.options[which]);
}

export const built = { walls: [0, 0, 0, 0, 0, 0], infirmary: [0, 0, 0, 0, 0, 0], storesLeft: [0, 0, 0, 0, 0, 0] };
export function resetBuilt() {
  for (const k of ['walls', 'infirmary', 'storesLeft'] as const) built[k].fill(0);
}

/**
 * A careful new player's build phase: hurt colonists heal, the habitat is repaired, the
 * infirmary is dropped as soon as it is affordable, and the stores left go on low walls around
 * the habitat, nearest the side the first wave comes from.
 */
export function carefulBuild(c: Campaign) {
  const phaseN = c.history.length;
  for (const col of c.colonists) if (col.status === 'active' && col.hp + 1 < col.maxHp && col.role !== 'engineer') setJob(c, col.id, { kind: 'heal' });
  while (repairBuilding(c, 'habitat') === null);
  if (!c.buildings.some((b) => b.kind === 'infirmary')) {
    outer: for (let r = 4; r <= 9; r++)
      for (let y = 24 - r; y <= 24 + r; y++)
        for (let x = 24 - r; x <= 24 + r; x++)
          if (canDrop(c, 'infirmary', { x, y })) {
            dropBuilding(c, 'infirmary', { x, y });
            built.infirmary[phaseN] += 1;
            break outer;
          }
  }
  const hab = c.buildings.find((b) => b.kind === 'habitat')!;
  const mid = { x: hab.pos.x + 1, y: hab.pos.y + 1 };
  const ap = c.map.approaches.find((a) => a.id === predictFirstWave(c).approach)!;
  const from = ap.entry[Math.floor(ap.entry.length / 2)];
  const spots: Vec[] = [];
  for (let y = mid.y - 5; y <= mid.y + 5; y++)
    for (let x = mid.x - 5; x <= mid.x + 5; x++) {
      const d = chebyshev({ x, y }, mid);
      if (d >= 4 && d <= 5 && buildBlocked(c, { x, y }, 'lowwall') === null && !c.map.tiles[y * c.map.w + x].structure) spots.push({ x, y });
    }
  spots.sort((p, q) => dist(p, from) - dist(q, from));
  for (const p of spots) {
    if (material(c) < 1 || buildPointsLeft(c) < 1) break;
    if (placeWall(c, p, 'lowwall') === null) built.walls[phaseN] += 1;
  }
  built.storesLeft[phaseN] += material(c);
}

/** For pictures: the careful bot's deployment, and one turn of its play. */
export const deployLike = (c: Campaign) => deployWell(c, FULL);
export function playTurn(c: Campaign) {
  for (const u of [...c.battle!.units]) if (c.battle!.phase === 'player' && !u.downed && !u.carriedBy && u.actions > 0) play(c, u.colonistId, FULL);
}

export { SPECIES, nearestBody, rankApproaches };
