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
  beaconOf,
  board,
  carry,
  carrySpots,
  comingBites,
  hillRace,
  loads,
  nestHeat,
  raceIfCarried,
  reachesNest,
  turnBack,
  turnBackProblem,
  giveOrder,
  kitsLeft,
  laySnare,
  mend,
  mendTargets,
  orderProblem,
  snareTiles,
  snaresLeft,
  type BattleEvent,
} from '../src/sim/combat';
import { CARRY_DELAY, CARRY_WEAR, HEARING, SHOUT_TILES, SPECIES, WEAPONS } from '../src/sim/data';
import { CENTER, adjacent, chebyshev, coverAgainst, dist, inColony, samePos, tileAt, touchesBuilding } from '../src/sim/map';
import { goalTiles, rankApproaches } from '../src/sim/mind';
import { pathTo, reach } from '../src/sim/path';
import type { BodyPart, Campaign, Creature, UnitState, Vec, WeaponId } from '../src/sim/types';

export type Bot = (c: Campaign) => void;

// What a player does in a mission, counted: the probe uses it to see whether missions ask for different play.
export const tally = { shots: 0, legs: 0, sides: 0, thrown: 0, watch: 0, fires: 0, walls: 0, shouts: 0, carried: 0, beacon: 0, steps: 0, turns: 0, people: 0, apart: 0, out: 0, snares: 0, mends: 0, orders: 0 };
export function resetTally() {
  for (const k of Object.keys(tally) as (keyof typeof tally)[]) tally[k] = 0;
}
/** Who would be bitten with someone on a tile: asked for the same tile again and again, so kept until something changes. */
const bitten = new Map<string, ReturnType<typeof comingBites>[number] | undefined>();
function bitesAt(c: Campaign, u: UnitState, pos: Vec) {
  const k = `${u.colonistId} ${pos.x} ${pos.y}`;
  if (!bitten.has(k)) bitten.set(k, comingBites(c, { id: u.colonistId, pos }).find((x) => x.id === u.colonistId));
  return bitten.get(k);
}
const do_fire: typeof fire = (c, id, w, k, part) => {
  bitten.clear();
  tally.shots += 1;
  if (part === 'legs') tally.legs += 1;
  const q = c.battle!.creatures.find((x) => x.id === k)!;
  if (q.species === 'thornback' && !plated(q, c.battle!.units.find((u) => u.colonistId === id)!.pos)) tally.sides += 1;
  return fire(c, id, w, k, part);
};
const do_throwArea: typeof throwArea = (...a) => (bitten.clear(), (tally.thrown += 1), throwArea(...a));
const do_overwatch: typeof overwatch = (...a) => ((tally.watch += 1), overwatch(...a));
const do_burnNest: typeof burnNest = (...a) => ((tally.fires += 1), burnNest(...a));
const do_moveUnit: typeof moveUnit = (c, id, to) => {
  bitten.clear();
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

/** Whoever wants to look over the players' shoulders: called with what happened in each of the world's turns. */
export const onlooker: { turn: ((c: Campaign, events: BattleEvent[]) => void) | null } = { turn: null };

export function turns(c: Campaign, act: (colonistId: string) => void, before?: () => void) {
  let guardN = 0;
  while (c.battle!.phase !== 'over' && guardN++ < 200) {
    before?.();
    // Whoever gives orders goes last: everyone else has shot by then.
    const last = (u: UnitState) => (c.colonists.find((x) => x.id === u.colonistId)!.role === 'signaller' ? 1 : 0);
    for (const u of [...c.battle!.units].sort((p, q) => last(p) - last(q))) {
      if (c.battle!.phase !== 'player' || u.downed || u.carriedBy || u.actions === 0) continue;
      act(u.colonistId);
    }
    if (c.battle!.phase === 'player') {
      noteTurn(c);
      const events = endTurn(c);
      onlooker.turn?.(c, events);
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
  /** Reads who will be bitten next turn, and does not stand where it would put them down. */
  prey: boolean;
  /** Uses the flamer and grenades on the nest, too. */
  scorch: boolean;
  /** Gives the nest up, and goes back inside, when it cannot be done any more. */
  back: boolean;
  /** Carries the beacon out of the Hill's way. */
  carry: boolean;
  /** Goes for the Hill's legs, then its heart. */
  kneel: boolean;
  /** Puts a low wall in the way of a run that no one has stopped, if there is a store for it. */
  wall: boolean;
  /** Shouts to turn a run on themselves, from a spot where it ends in a rock or a wall, or runs past. */
  shout: boolean;
  /** Moves at all, for a better shot or a safer place. */
  moves: boolean;
}
export const FULL: Sense = { watch: true, noise: 'one', flank: true, pairs: true, runs: true, braced: true, spread: true, prey: true, scorch: true, back: true, carry: true, kneel: true, wall: true, shout: true, moves: true };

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
export const NONE: Sense = { watch: false, flank: false, pairs: false, runs: false, braced: false, spread: false, prey: false, scorch: false, back: false, carry: false, kneel: false, wall: false, shout: false, moves: true };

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
  if (k.species === 'thornback' && /slows|breaks its run/.test(bd.effect) && !k.slowed) v += p * 1.1;
  if (/throws/.test(bd.effect)) v += p * 0.5;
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
        if (S.scorch && reachesNest(c, w, t)) v += 0.75 * nestHeat(w);
        if (v > 0 && (!best || v > best.v)) best = { w, at: t, v };
      }
    }
    if (S.scorch && b.nest)
      for (const t of nestTiles(b.nest)) {
        if (!canThrow(c, id, w, t) || b.units.some((u) => chebyshev(u.pos, t) <= 1)) continue;
        const v = 0.75 * nestHeat(w) - 0.3;
        if (v > 0 && (!best || v > best.v)) best = { w, at: t, v };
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

const PORTER = 2.5;
/** Turns that carrying it has to win, after the one the ship loses. */
const GAIN = 1.5;
/** Within how many turns of the Hill's first blow someone goes to stand by the beacon. */
const SOON = 2;
/** Who stays beside the beacon to carry it: whoever shoots worst. */
function porter(c: Campaign): string | null {
  const b = c.battle!;
  if (b.goal.kind !== 'ship' || b.ship || (beaconOf(c)?.hp ?? 0) <= CARRY_WEAR) return null;
  // Only when it is close, and would be there too soon: until then everyone is better used elsewhere.
  const race = hillRace(c);
  if (!race || race.falls > b.goal.until || race.strikes > b.turn + SOON) return null;
  const order = ['xenobiologist', 'medic', 'signaller', 'engineer', 'pathfinder', 'breacher', 'rifleman', 'marksman'];
  const rank = (id: string) => order.indexOf(c.colonists.find((x) => x.id === id)!.role);
  return b.units.filter((u) => !u.downed && !u.carriedBy).sort((p, q) => rank(p.colonistId) - rank(q.colonistId))[0]?.colonistId ?? null;
}

/** How good a tile is to end the turn on. */
function placeValue(c: Campaign, u: UnitState, p: Vec, S: Sense, walkTo: Map<number, number> | null): number {
  const b = c.battle!;
  let s = 0;
  if (S.spread && inCloud(b, p)) s -= 0.3 + 0.6 * sporeDamage(b, u, p);
  if (hillDanger(c).some((q) => samePos(p, q))) s -= 2;
  if (S.carry && u.colonistId === porter(c)) s += touchesBuilding(p, beaconOf(c)!) ? PORTER : -0.25 * dist(p, targetCentre(c));
  if (S.prey) {
    const bites = bitesAt(c, u, p);
    const hp = c.colonists.find((x) => x.id === u.colonistId)!.hp;
    if (bites && bites.damage >= hp) s -= 0.7;
  }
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

/** Mission 5: is it past saving? Half of them are down or gone, and there is more left to burn than they can. */
function gaveUp(c: Campaign, S: Sense): boolean {
  const b = c.battle!;
  if (!S.back || !b.nest) return false;
  const up = b.units.filter((u) => !u.downed && !u.carriedBy);
  return up.length <= b.startCount / 2 && b.nest.hp > 2 * up.length;
}

/** Back inside, with whoever lies next to them. True if there is nothing else to do for this colonist. */
function goHome(c: Campaign, id: string) {
  const b = c.battle!;
  const u = b.units.find((x) => x.colonistId === id)!;
  if (!turnBackProblem(c)) return void turnBack(c);
  if (inColony(u.pos) && dist(u.pos, CENTER) < 8) return;
  const home = (p: Vec) => dist(p, CENTER);
  const load = loads(c, id).find((x) => x.kind === 'person');
  const spots = load ? carrySpots(c, id, load).map((x) => x.at) : [];
  if (load && spots.length) {
    tally.carried += 1;
    carry(c, id, load, spots.sort((p, q) => home(p) - home(q))[0]);
  } else {
    const r = moveRange(c, id);
    const d = [...r.walk, ...r.dash].sort((p, q) => home(p) - home(q))[0];
    if (d && home(d) < home(u.pos)) do_moveUnit(c, id, d);
  }
  if (!turnBackProblem(c)) turnBack(c);
}

/** The ship is down: to the beacon, and on board, taking along whoever is down. */
function goBoard(c: Campaign, id: string) {
  const b = c.battle!;
  const u = b.units.find((x) => x.colonistId === id)!;
  const beacon = beaconOf(c)!;
  const to = (p: Vec) => dist(p, { x: beacon.pos.x + 0.5, y: beacon.pos.y + 0.5 });
  const load = loads(c, id).find((x) => x.kind === 'person');
  // Bring someone who is down closer first, if there is no danger of losing everyone.
  if (load && touchesBuilding(u.pos, beacon)) return void board(c, id);
  if (load && u.actions === 2) {
    const s = carrySpots(c, id, load).sort((p, q) => to(p.at) - to(q.at))[0];
    if (s && to(s.at) < to(u.pos)) return void ((tally.carried += 1), carry(c, id, load, s.at));
  }
  if (board(c, id)) return;
  const r = moveRange(c, id);
  const near = r.walk.filter((p) => touchesBuilding(p, beacon))[0] ?? [...r.walk, ...r.dash].sort((p, q) => to(p) - to(q))[0];
  if (near && to(near) < to(u.pos)) do_moveUnit(c, id, near);
  if (b.phase === 'player' && u.actions > 0) board(c, id);
}

/** Carry the beacon out of the Hill's way, if it is about to get there too soon and this wins time. */
function moveBeacon(c: Campaign, id: string): boolean {
  const b = c.battle!;
  const race = hillRace(c);
  if (!race || b.goal.kind !== 'ship' || race.falls > b.goal.until + 1 || race.strikes > b.turn + 1) return false;
  const spots = carrySpots(c, id, { kind: 'beacon' });
  if (!spots.length) return false;
  let best: { at: Vec; v: number } | null = null;
  for (const s of spots) {
    const v = (raceIfCarried(c, s.at)?.falls ?? 99) - CARRY_DELAY - 0.02 * dist(s.at, CENTER);
    if (!best || v > best.v) best = { at: s.at, v };
  }
  if (!best || best.v < race.falls + GAIN) return false;
  tally.beacon += 1;
  return !!carry(c, id, { kind: 'beacon' }, best.at);
}

/** The moves only one of them has: a dressing for someone hurt, a snare in the way of what walks, an order to whoever shoots best. */
function ownMove(c: Campaign, id: string, S: Sense): void {
  const b = c.battle!;
  const u = b.units.find((x) => x.colonistId === id)!;
  const role = c.colonists.find((x) => x.id === id)!.role;
  const hpOf = (x: UnitState) => c.colonists.find((q) => q.id === x.colonistId)!;
  if (role === 'medic' && kitsLeft(c, id) > 0) {
    const needs = (x: UnitState) => !x.downed && hpOf(x).maxHp - hpOf(x).hp >= 3;
    const now = () => mendTargets(c, id).filter((t) => t.downed || needs(t)).sort((p, q) => hpOf(p).hp - hpOf(q).hp)[0];
    if (!now() && S.moves && u.actions === 2) {
      const t = b.units.filter((x) => x !== u && needs(x) && !x.carriedBy && hpOf(x).hp <= 3).sort((p, q) => dist(p.pos, u.pos) - dist(q.pos, u.pos))[0];
      const spot = t && moveRange(c, id).walk.filter((p) => adjacent(p, t.pos)).sort((p, q) => placeValue(c, u, q, S, null) - placeValue(c, u, p, S, null))[0];
      if (spot) do_moveUnit(c, id, spot);
    }
    const t = now();
    if (t && mend(c, id, t.colonistId)) tally.mends += 1;
  }
  if (role === 'pathfinder' && u.actions === 2 && snaresLeft(c, id) > 0) {
    const mid = targetCentre(c);
    const hot = new Map<number, number>();
    for (const k of liveCreatures(b)) {
      if (k.burrowed || k.held || !['grazer', 'thornback', 'sporecaster'].includes(k.species)) continue;
      const way = k.run ?? towards(c, k.pos, mid);
      way.slice(1, 9).forEach((p) => hot.set(p.y * 1000 + p.x, (hot.get(p.y * 1000 + p.x) ?? 0) + WORTH[k.species] * (k.run ? 2 : 1)));
    }
    const at = snareTiles(c, id).map((p) => ({ p, v: hot.get(p.y * 1000 + p.x) ?? 0 })).sort((p, q) => q.v - p.v)[0];
    if (at && at.v > 0 && laySnare(c, id, at.p)) tally.snares += 1;
  }
  if (role === 'signaller' && !orderProblem(c, id)) {
    const own = bestShot(c, id, S)?.v ?? 0;
    const t = b.units.filter((x) => !orderProblem(c, id, x.colonistId)).map((x) => ({ x, v: bestShot(c, x.colonistId, S)?.v ?? 0 })).sort((p, q) => q.v - p.v)[0];
    if (t && t.v > own && t.v > 0.15 && giveOrder(c, id, t.x.colonistId)) {
      tally.orders += 1;
      play(c, t.x.colonistId, S);
    }
  }
}

/** The way a walking creature would take from here to there. */
function towards(c: Campaign, from: Vec, to: Vec): Vec[] {
  const r = reach(c.map, from, 60, { mover: 'creature', blocked: new Set(), occupied: new Set() });
  let best: Vec | null = null;
  for (const k of r.cost.keys()) {
    const p = { x: k % 1000, y: Math.floor(k / 1000) };
    if (!best || dist(p, to) < dist(best, to)) best = p;
  }
  return best ? pathTo(r, best) : [];
}

function play(c: Campaign, id: string, S: Sense) {
  bitten.clear();
  const b = c.battle!;
  const u = b.units.find((x) => x.colonistId === id)!;
  const col = c.colonists.find((x) => x.id === id)!;
  const isUp = () => b.phase === 'player' && b.units.includes(u) && !u.downed && !u.carriedBy && u.actions > 0;
  if (b.ship) return goBoard(c, id);
  if (gaveUp(c, S)) goHome(c, id);
  if (!isUp()) return;
  if (S.carry && b.goal.kind === 'ship' && u.actions === 2 && moveBeacon(c, id)) return;
  // The way to the nest, once per call.
  let walkTo: Map<number, number> | null = null;
  if (b.nest && b.nest.hp > 0 && !gaveUp(c, S)) {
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
  if (col.perks?.includes('point_out') && u.actions === 2 && !(S.carry && id === porter(c) && !touchesBuilding(u.pos, beaconOf(c)!))) {
    const k = liveCreatures(b).filter((q) => !pointProblem(c, id, q.id)).sort((p, q) => WORTH[q.species] * Math.min(8, q.hp) - WORTH[p.species] * Math.min(8, p.hp))[0];
    if (k && k.hp > 3) pointOut(c, id, k.id);
  }
  if (S.moves) ownMove(c, id, S);
  if (!isUp()) return;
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
