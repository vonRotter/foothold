// Tactical combat. Player actions and the enemy phase mutate the campaign's battle
// and return a list of events for the renderer to play back and the log to print.

import {
  AMBUSH_DAMAGE,
  EARS,
  FULL_BAG,
  KITS,
  KIT_HP,
  KIT_THROW,
  LONG_LINE,
  ORDER_RANGE,
  PUSH,
  SNARES,
  BLEED_TURNS,
  CARRY_SPEED,
  FLYER_AIM,
  HEART_FACTOR,
  HELP_AIM,
  HELP_BLEED,
  HIGH_VS_FLYER,
  HILL_CLEARS,
  HILL_KNEEL,
  DRAG,
  RUN_DAMAGE,
  RUN_TILES,
  HILL_KNEEL_PLATED,
  NEST_FIRES,
  NEST_FLAMER,
  NEST_GRENADE,
  CARRY_DELAY,
  CARRY_WEAR,
  PATCH_HP,
  PATCH_USES,
  POINT_OUT_AIM,
  SHIP_DELAY,
  SNATCH_CHANCE,
  FALL_DAMAGE,
  SOFT_FACTOR,
  SHOUT_TILES,
  COSTS,
  AIR,
  HEARING,
  HUNT_RANGE,
  NOISE,
  SPORE_AIM,
  SPORE_DAMAGE,
  SPORE_RANGE,
  SPORE_SHY,
  SPORE_TURNS,
  STEADY_AIM,
  GENTLE_MISSIONS,
  EARLY_TURNS,
  OVERWATCH_PENALTY,
  PARTS,
  ROLES,
  SIGHT,
  SPECIES,
  TURN_LIMIT,
  WEAPONS,
  adaptationDef,
  missionDef,
  type WaveDef,
} from './data';
import { withDare } from './dares';
import { siteOf } from './sites';
import { chooseIntent, goalTiles, nestSite, rankApproaches } from './mind';
import {
  CENTER,
  COLONY_RADIUS,
  adjacent,
  chebyshev,
  coverAgainst,
  destroyBuilding,
  dist,
  hasLos,
  inBounds,
  isSolid,
  isWater,
  sightBlocker,
  type SightBlocker,
  buildingTiles,
  canPlaceBuilding,
  inColony,
  placeBuilding,
  key,
  lineTiles,
  samePos,
  tileAt,
  touchesBuilding,
} from './map';
import { canHover, canStand, destinations, pathTo, reach, stepCost, type MoveOpts } from './path';
import { int, pick, rollPct } from './rng';
import type {
  AdaptationId,
  ApproachId,
  Intent,
  Battle,
  BodyPart,
  Building,
  Campaign,
  Colonist,
  Creature,
  Goal,
  Hurt,
  KillSource,
  PerkId,
  PositionBucket,
  UnitState,
  Vec,
  Wave,
  WeaponId,
} from './types';

// ---------------------------------------------------------------- events

export type BattleEvent =
  | { t: 'move'; id: string; path: Vec[]; fast?: boolean }
  /** A Thornback lines up a run, has it broken, or lies stunned after hitting a wall. */
  | { t: 'paw'; id: string }
  | { t: 'broken'; id: string }
  | { t: 'stunned'; id: string }
  | { t: 'ram'; id: string; at: Vec }
  /** A Skimmer drags a colonist to `at`, and ends up at `by` itself. */
  | { t: 'drag'; from: string; to: string; at: Vec; by: Vec }
  | { t: 'shot'; from: string; to: string; weapon: WeaponId; part: BodyPart; chance: number; roll: number; hit: boolean; damage: number; reaction: boolean }
  | { t: 'area'; from: string; weapon: WeaponId; at: Vec; radius: number }
  | { t: 'strike'; from: string; to: string; kind: 'bite' | 'quills' | 'slam'; chance: number; roll: number; hit: boolean; damage: number }
  | { t: 'gnaw'; from: string; building: string; damage: number }
  | { t: 'damage'; id: string; amount: number }
  | { t: 'death'; id: string }
  | { t: 'carried'; id: string }
  | { t: 'downed'; id: string }
  | { t: 'surface'; id: string; at: Vec }
  | { t: 'dig'; id: string }
  | { t: 'arrive'; id: string; at: Vec }
  | { t: 'stabilize'; from: string; to: string }
  | { t: 'pod'; id: string; by: string; stores: number }
  | { t: 'destroyed'; building: string }
  | { t: 'terrain' }
  | { t: 'smash'; id: string; at: Vec }
  | { t: 'snatch'; from: string; to: string; chance: number; roll: number; hit: boolean }
  | { t: 'dropped'; id: string; at: Vec }
  | { t: 'taken'; id: string; by: string }
  | { t: 'leave'; id: string }
  | { t: 'cast'; from: string; at: Vec }
  | { t: 'clouds' }
  | { t: 'slam'; id: string; tiles: Vec[] }
  | { t: 'kneel'; id: string }
  | { t: 'rise'; id: string }
  | { t: 'shove'; id: string; to: Vec }
  /** A shotgun throws a creature to `to`; `slam`: against something hard; `fall`: over an edge. */
  | { t: 'push'; id: string; to: Vec; end: PushEnd | null }
  /** A snare is laid, and closes on something. */
  | { t: 'snare'; from: string; at: Vec }
  | { t: 'snared'; id: string; at: Vec }
  | { t: 'mend'; from: string; to: string; hp: number; thrown: boolean }
  | { t: 'order'; from: string; to: string }
  | { t: 'burn'; from: string; left: number }
  | { t: 'nestgone'; burned: boolean }
  | { t: 'point'; from: string; to: string }
  /** A colonist puts up a low wall, or shouts, and these creatures turn. */
  | { t: 'wall'; from: string; at: Vec }
  | { t: 'shout'; from: string; turned: string[] }
  | { t: 'patch'; from: string; building: string; hp: number }
  | { t: 'revive'; id: string }
  | { t: 'sunrise' }
  /** The ship is down: whoever gets to the beacon can go on board. */
  | { t: 'ship' }
  | { t: 'boarded'; id: string }
  | { t: 'liftoff'; left: string[] }
  /** A colonist walks `path` with someone who is down, or with the beacon, and sets them down at `at`. */
  | { t: 'carry'; from: string; what: string; path: Vec[]; at: Vec }
  | { t: 'log'; text: string; tone?: 'world' | 'colony' | 'neutral' }
  | { t: 'phase'; phase: Battle['phase']; turn: number }
  | { t: 'end'; outcome: NonNullable<Battle['outcome']> };

class Out {
  events: BattleEvent[] = [];
  /** What is doing the hurting right now, for the record (see Battle.hurts). */
  cause: Hurt['by'] = 'own';
  constructor(private b: Battle) {}
  push(e: BattleEvent) {
    this.events.push(e);
    if (e.t === 'log') this.b.log.push(e.text);
  }
  log(text: string, tone: 'world' | 'colony' | 'neutral' = 'neutral') {
    this.push({ t: 'log', text, tone });
  }
  note(h: Omit<Hurt, 'turn' | 'by'>) {
    (this.b.hurts ??= []).push({ turn: this.b.turn, by: this.cause, ...h });
  }
}

// ---------------------------------------------------------------- lookups

export function battleOf(c: Campaign): Battle {
  if (!c.battle) throw new Error('no battle');
  return c.battle;
}

export function colonistOf(c: Campaign, id: string): Colonist {
  const x = c.colonists.find((k) => k.id === id);
  if (!x) throw new Error(`no colonist ${id}`);
  return x;
}

export function unitOf(b: Battle, id: string): UnitState {
  const u = b.units.find((k) => k.colonistId === id);
  if (!u) throw new Error(`no unit ${id}`);
  return u;
}

export function creatureOf(b: Battle, id: string): Creature {
  const x = b.creatures.find((k) => k.id === id);
  if (!x) throw new Error(`no creature ${id}`);
  return x;
}

/** In the first mission no loss is permanent (see GENTLE_MISSIONS). */
export function gentleMission(attack: number): boolean {
  return attack <= GENTLE_MISSIONS;
}

function has(c: Campaign, id: AdaptationId): boolean {
  return c.adaptations.some((a) => a.id === id);
}

/** Log an adaptation's battle notice the first time it matters. */
function notice(c: Campaign, out: Out, id: AdaptationId) {
  const b = battleOf(c);
  if (b.noticed.includes(id)) return;
  b.noticed.push(id);
  out.log(adaptationDef(id).notice, 'world');
}

export function nameOf(c: Campaign, id: string): string {
  const col = c.colonists.find((k) => k.id === id);
  if (col) return col.name.split(' ')[0];
  const cr = c.battle?.creatures.find((k) => k.id === id);
  if (cr) return SPECIES[cr.species].name.toLowerCase();
  return id;
}

export function liveCreatures(b: Battle): Creature[] {
  return b.creatures.filter((k) => k.alive && k.arrived);
}

/** On their feet and on the ground: not down, and not in a Skimmer's claws. */
function standingUnits(b: Battle): UnitState[] {
  return b.units.filter((u) => !u.downed && !u.carriedBy);
}

export function hasPerk(col: Colonist, id: PerkId): boolean {
  return !!col.perks?.includes(id);
}

/** All the tiles a creature stands on: one for most, nine for the Walking Hill. */
export function bodyTiles(k: Creature, at: Vec = k.pos): Vec[] {
  const half = ((SPECIES[k.species].size ?? 1) - 1) / 2;
  const out: Vec[] = [];
  for (let y = at.y - half; y <= at.y + half; y++) for (let x = at.x - half; x <= at.x + half; x++) out.push({ x, y });
  return out;
}

/** The tile of a creature nearest to `from`: what someone standing there shoots at. */
export function nearestBody(k: Creature, from: Vec): Vec {
  if ((SPECIES[k.species].size ?? 1) === 1) return k.pos;
  return bodyTiles(k).reduce((p, q) => (dist(q, from) < dist(p, from) ? q : p));
}

/** Up in the air, or taller than any wall: nothing on the ground hides it or gives it cover. */
export function standsTall(k: Creature): boolean {
  return !!SPECIES[k.species].flies || k.species === 'hill';
}

/** Is this tile inside a cloud of spores? */
export function inCloud(b: Battle, p: Vec): boolean {
  return b.clouds.some((q) => chebyshev(q.at, p) <= 1);
}

/** What this colonist breathes in if they end the turn on this tile: more, the more of you share the cloud. */
export function sporeDamage(b: Battle, u: UnitState, at: Vec = u.pos): number {
  let most = 0;
  for (const q of b.clouds) {
    if (chebyshev(q.at, at) > 1) continue;
    most = Math.max(most, 1 + standingUnits(b).filter((o) => o !== u && chebyshev(q.at, o.pos) <= 1).length);
  }
  return most * SPORE_DAMAGE;
}

/** No one standing next to this colonist: a Skimmer can lift them. */
export function isAlone(b: Battle, u: UnitState, at: Vec = u.pos): boolean {
  return !standingUnits(b).some((o) => o !== u && adjacent(o.pos, at));
}

/**
 * Do a Thornback's front plates cover this shot? They cover 60 degrees to each side of the way it
 * faces. From its side or its back, or once it has been pointed out, they do not.
 */
export function plated(k: Creature, from: Vec): boolean {
  if (k.species !== 'thornback' || k.marked || k.stunned || !k.facing) return false;
  const dx = from.x - k.pos.x;
  const dy = from.y - k.pos.y;
  const len = Math.hypot(dx, dy) * Math.hypot(k.facing.x, k.facing.y);
  return len > 0 && (dx * k.facing.x + dy * k.facing.y) / len >= 0.5;
}

/**
 * Is this Rootcrawler's shell closed? Always, but for the moment it breaks the surface (soft), or while someone
 * points out the gap. A closed shell leaves bullets and blades 1 damage; blasts and fire get under it.
 */
export function shelled(k: Creature): boolean {
  return k.species === 'rootcrawler' && !k.burrowed && !k.soft && !k.marked;
}

function face(k: Creature, to: Vec) {
  const x = Math.sign(Math.round(to.x) - k.pos.x);
  const y = Math.sign(Math.round(to.y) - k.pos.y);
  if (x || y) k.facing = { x, y };
}

// ---------------------------------------------------------------- derived stats

export interface UnitStats {
  aim: number;
  mobility: number;
  sight: number;
  overwatchMod: number;
  canDash: boolean;
  weapons: WeaponId[];
}

export function unitStats(col: Colonist): UnitStats {
  const role = ROLES[col.role];
  const s = new Set(col.scars);
  let weapons = role.weapons.filter((w) => !(s.has('nerve_damage') && WEAPONS[w].heavy));
  if (col.retired) weapons = [];
  return {
    aim: role.aim,
    mobility: role.mobility - (s.has('shattered_knee') ? 1 : 0) + (hasPerk(col, 'swift') ? 1 : 0),
    sight: SIGHT - (s.has('lost_eye') ? 4 : 0),
    overwatchMod: -OVERWATCH_PENALTY - (s.has('lost_eye') ? 10 : 0) - (s.has('tremor') ? 30 : 0),
    canDash: !s.has('burned_lungs'),
    weapons,
  };
}

/** How far this colonist reaches with a weapon. */
export function weaponRange(col: Colonist, w: WeaponId): number {
  return WEAPONS[w].range + (w === 'flamer' && hasPerk(col, 'fuel') ? 2 : 0);
}

/** Limited weapons a colonist brings to a mission. */
export function startingCharges(col: Colonist): Partial<Record<WeaponId, number>> {
  const out = { ...ROLES[col.role].charges };
  if (out.grenade !== undefined && hasPerk(col, 'grenadier')) out.grenade += 2;
  if (out.flamer !== undefined && hasPerk(col, 'fuel')) out.flamer += 3;
  return out;
}

// ---------------------------------------------------------------- occupancy

// Dead colonists are removed from b.units, so every unit occupies its tile (downed ones too).
function unitTiles(b: Battle): Set<number> {
  return new Set(b.units.filter((u) => !u.carriedBy).map((u) => key(u.pos)));
}

function creatureTiles(b: Battle, except?: string): Set<number> {
  return new Set(liveCreatures(b).filter((k) => !k.burrowed && k.id !== except).flatMap((k) => bodyTiles(k).map(key)));
}

export function colonistMoveOpts(b: Battle, col?: Colonist): MoveOpts {
  return { mover: 'colonist', blocked: creatureTiles(b), occupied: unitTiles(b), light: col?.role === 'pathfinder' };
}

export function occupiedAt(b: Battle, p: Vec): boolean {
  return unitTiles(b).has(key(p)) || creatureTiles(b).has(key(p));
}

// ---------------------------------------------------------------- setup

/**
 * Where the next mission's first wave will come from, as things stand: the same choice
 * startBattle makes. Shown in the build phase. Walls and new buildings can change it (a
 * dropped building changes what they come for; walls can change the shortest way in).
 */
export function predictFirstWave(c: Campaign): { approach: ApproachId; intent: Intent; wave: WaveDef; at: Vec } {
  const intent = chooseIntent(c);
  const wave = waveSchedule(c)[0];
  const spot = waveSpot(c, wave, intent, rankApproaches(c, intent));
  return { ...spot, intent, wave };
}

/** Which approach a wave takes, and where along it the creatures come up. */
function waveSpot(c: Campaign, w: WaveDef, intent: Intent, ranked: { id: ApproachId }[]): { approach: ApproachId; at: Vec } {
  if (w.from === 'nest') {
    const site = nestSite(c);
    return { approach: site.approach, at: { ...site.pos } };
  }
  const id = ranked[{ first: 0, second: 1, third: 2, far: ranked.length - 1 }[w.from]].id;
  const ap = c.map.approaches.find((a) => a.id === id)!;
  const entry = ap.entry[Math.floor(ap.entry.length / 2)];
  if (w.out === undefined) return { approach: id, at: { ...entry } };
  // Closer in: follow their way to the target, and stop `out` steps before the colony's edge.
  const r = reach(c.map, entry, 400, { mover: 'breaker', blocked: new Set(), occupied: new Set() });
  let best: Vec | null = null;
  for (const g of goalTiles(c, intent)) if (r.cost.has(key(g)) && (!best || r.cost.get(key(g))! < r.cost.get(key(best))!)) best = g;
  const path = best ? pathTo(r, best) : [entry];
  const edge = path.findIndex((p) => chebyshev(p, CENTER) <= COLONY_RADIUS);
  return { approach: id, at: { ...path[Math.max(0, (edge < 0 ? path.length : edge) - 1 - w.out)] } };
}

/** The mission's goal, with this campaign's own dates (a burst nest delays the ship). */
export function missionGoal(c: Campaign, attack = c.attack): Goal {
  const g = { ...missionDef(attack).goal };
  if (g.kind === 'ship' && c.history.some((h) => h.attack === 5 && h.outcome !== 'held')) g.until += SHIP_DELAY;
  return g;
}

/** How many times the nest has to be set alight: it depends on how many of you there are. */
export function nestFires(c: Campaign): number {
  return NEST_FIRES * Math.max(1, c.colonists.filter((x) => x.status === 'active').length);
}

export function startBattle(c: Campaign): Battle {
  const intent = chooseIntent(c);
  c.nextIntent = intent;
  const ranked = rankApproaches(c, intent);
  const goal = missionGoal(c);
  let nest: Battle['nest'] = null;
  if (goal.kind === 'nest') {
    const site = nestSite(c);
    nest = { pos: { ...site.pos }, size: 2, hp: nestFires(c), maxHp: nestFires(c), where: site.where };
    for (const p of nestTiles(nest)) {
      const t = tileAt(c.map, p.x, p.y);
      t.buildingId = NEST_ID;
      t.growth = false;
    }
  }

  // Default deployment: a ring around the centre.
  const ring: Vec[] = [];
  for (let r = 3; r <= COLONY_RADIUS && ring.length < 20; r++) {
    for (let y = CENTER.y - r; y <= CENTER.y + r; y++) {
      for (let x = CENTER.x - r; x <= CENTER.x + r; x++) {
        if (chebyshev({ x, y }, CENTER) !== r) continue;
        if (canStand(c.map, { x, y })) ring.push({ x, y });
      }
    }
  }
  const units: UnitState[] = [];
  const present = c.colonists.filter((k) => k.status === 'active');
  present.forEach((col, i) => {
    const pos = ring[Math.floor((i * ring.length) / Math.max(1, present.length)) % ring.length];
    units.push({
      colonistId: col.id,
      pos: { ...pos },
      actions: 2,
      overwatch: false,
      downed: false,
      bleed: 0,
      stabilized: false,
      charges: startingCharges(col),
      everDowned: false,
    });
  });

  // Creatures, wave by wave on a fixed schedule. The mind decides bodies, not numbers.
  const creatures: Creature[] = [];
  const waves: Wave[] = [];
  let n = 0;
  for (const w of waveSchedule(c)) {
    const ids: string[] = [];
    for (const group of w.creatures) {
      for (let i = 0; i < group.count; i++) {
        const def = SPECIES[group.species];
        const id = `${group.species}-${c.attack}-${n++}`;
        ids.push(id);
        creatures.push({
          id,
          species: group.species,
          pos: { x: -1, y: -1 },
          hp: def.hp,
          maxHp: def.hp,
          burrowed: def.burrows,
          ...(def.burrows ? { air: AIR } : {}),
          slowed: false,
          blinded: 0,
          burning: null,
          arrivesOn: w.turn,
          arrived: false,
          alive: true,
        });
      }
    }
    waves.push({ turn: w.turn, ...waveSpot(c, w, intent, ranked), creatureIds: ids, arrived: false });
  }

  const b: Battle = {
    attack: c.attack,
    turn: 0,
    phase: 'deploy',
    intent,
    approach: waves[0].approach,
    secondApproach: waves.find((w) => w.approach !== waves[0].approach)?.approach ?? ranked[1].id,
    units,
    startCount: units.length,
    creatures,
    waves,
    kills: [],
    outcome: null,
    log: [],
    noticed: [],
    goal,
    clouds: [],
    nest,
    taken: [],
    freed: [],
    dare: c.dare ?? null,
    lifted: false,
  };
  const ears = present.filter((x) => x.role === 'signaller' && !x.retired);
  if (ears.length) b.ears = ears.some((x) => hasPerk(x, 'long_ears')) ? TURN_LIMIT : EARS;
  c.battle = b;
  return b;
}

/**
 * This attack's arrival schedule. Fixed per attack; the time adaptations shift it, and
 * the result is shown to the player before the attack starts. Kills never change it.
 */
export function waveSchedule(c: Campaign, attack = c.attack): WaveDef[] {
  return withDare(missionDef(attack).waves, attack === c.attack ? c.dare : null).map((w, i) => {
    let turn = w.turn;
    if (i > 0 && has(c, 'staggered')) turn += i;
    if (i > 0 && has(c, 'surge')) turn = Math.max(1, turn - 1);
    return { ...w, turn };
  });
}

export function canDeployAt(c: Campaign, p: Vec, ignoreId?: string): boolean {
  const b = battleOf(c);
  if (!inBounds(c.map, p.x, p.y) || !canStand(c.map, p)) return false;
  if (chebyshev(p, CENTER) > COLONY_RADIUS) return false;
  return !b.units.some((u) => u.colonistId !== ignoreId && samePos(u.pos, p));
}

export function deploy(c: Campaign, id: string, p: Vec): boolean {
  const b = battleOf(c);
  if (b.phase !== 'deploy' || !canDeployAt(c, p, id)) return false;
  unitOf(b, id).pos = { ...p };
  return true;
}

export function beginBattle(c: Campaign): BattleEvent[] {
  const b = battleOf(c);
  const out = new Out(b);
  b.turn = 1;
  b.phase = 'player';
  const target = b.intent.kind === 'building' ? buildingName(c, b.intent.buildingId) : 'the colonists';
  if (b.nest) out.log(`Mission ${b.attack}. The nest is growing ${b.nest.where}.`, 'world');
  else out.log(`Mission ${b.attack}. They are coming from ${approachName(c, b.approach)}, for ${target}.`, 'world');
  out.log(b.intent.reason, 'world');
  arrivals(c, out);
  out.push({ t: 'phase', phase: 'player', turn: 1 });
  return out.events;
}

function approachName(c: Campaign, id: string): string {
  return c.map.approaches.find((a) => a.id === id)!.name;
}

export function buildingName(c: Campaign, id: string): string {
  if (id === NEST_ID) return 'the nest';
  const b = c.buildings.find((x) => x.id === id);
  if (!b) return id;
  return { habitat: 'the habitat', lab: 'the xeno lab', infirmary: 'the infirmary', workshop: 'the workshop', beacon: 'the beacon' }[b.kind];
}

/** What the nest's tiles are marked with on the map, in place of a building's id. */
export const NEST_ID = 'nest';

export function nestTiles(n: { pos: Vec; size: number }): Vec[] {
  const out: Vec[] = [];
  for (let y = n.pos.y; y < n.pos.y + n.size; y++) for (let x = n.pos.x; x < n.pos.x + n.size; x++) out.push({ x, y });
  return out;
}

function arrivals(c: Campaign, out: Out) {
  const b = battleOf(c);
  for (const w of b.waves) {
    if (w.arrived || w.turn > b.turn) continue;
    const ap = c.map.approaches.find((a) => a.id === w.approach)!;
    // At the map's edge they spread along the whole entry; closer in, around one spot.
    const atEdge = ap.entry.some((p) => samePos(p, w.at));
    let placed = 0;
    for (const id of w.creatureIds) {
      const k = creatureOf(b, id);
      if (k.arrived || !k.alive) continue;
      const spot = k.species === 'hill' ? hillStart(c, w.at) : freeTileNear(c, atEdge ? ap.entry : [w.at], k.burrowed);
      if (!spot) continue; // the entry is crowded: try again next turn
      k.pos = spot;
      k.arrived = true;
      face(k, CENTER);
      if (k.species === 'hill') planHill(c, k);
      placed += 1;
      out.push({ t: 'arrive', id: k.id, at: { ...spot } });
    }
    w.arrived = w.creatureIds.every((id) => creatureOf(b, id).arrived);
    if (placed && b.turn > 1) {
      if (has(c, 'staggered')) notice(c, out, 'staggered');
      out.log(`Wave: ${placed} more from ${b.nest ? 'the nest' : approachName(c, w.approach)}.`, 'world');
    }
  }
  if (b.turn === 1 && has(c, 'surge')) notice(c, out, 'surge');
}

/** The next wave still to come, if any. */
export function nextWave(b: Battle): Wave | null {
  return b.waves.find((w) => !w.arrived) ?? null;
}

/**
 * Whether the player can see where a wave will come from. The first wave is known at
 * deployment; every later wave shows its approach one turn before it arrives, or earlier with a
 * Signaller along.
 */
export function waveRevealed(b: Battle, w: Wave): boolean {
  return !w.arrived && w.turn - b.turn <= (b.ears ?? 1);
}

function freeTileNear(c: Campaign, entry: Vec[], burrowed: boolean, not: Vec[] = []): Vec | null {
  const b = battleOf(c);
  const taken = new Set([...unitTiles(b), ...liveCreatures(b).flatMap((k) => bodyTiles(k).map(key)), ...not.map(key)]);
  const queue = entry.map((p) => ({ ...p }));
  const seen = new Set(queue.map(key));
  while (queue.length) {
    const p = queue.shift()!;
    const ok = burrowed ? tileAt(c.map, p.x, p.y).base !== 'rock' : canStand(c.map, p);
    if (ok && !taken.has(key(p))) return p;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n = { x: p.x + dx, y: p.y + dy };
      if (!inBounds(c.map, n.x, n.y) || seen.has(key(n))) continue;
      seen.add(key(n));
      queue.push(n);
    }
  }
  return null;
}

// ---------------------------------------------------------------- player: movement

export interface MoveRange {
  /** Reachable with one action. */
  walk: Vec[];
  /** Reachable only with both actions. */
  dash: Vec[];
}

export function moveRange(c: Campaign, id: string): MoveRange {
  const b = battleOf(c);
  const u = unitOf(b, id);
  const col = colonistOf(c, id);
  const st = unitStats(col);
  if (u.downed || u.carriedBy || u.actions === 0) return { walk: [], dash: [] };
  const canDash = u.actions >= 2 && st.canDash;
  const opts = colonistMoveOpts(b, col);
  const r = reach(c.map, u.pos, st.mobility * (canDash ? 2 : 1), opts);
  const walk: Vec[] = [];
  const dash: Vec[] = [];
  const shellShock = col.scars.includes('shell_shock');
  for (const p of destinations(c.map, r, opts)) {
    if (samePos(p, u.pos)) continue;
    if (shellShock && liveCreatures(b).some((k) => !k.burrowed && adjacent(nearestBody(k, p), p))) continue;
    const cost = r.cost.get(key(p))!;
    (cost <= st.mobility ? walk : dash).push(p);
  }
  return { walk, dash };
}

/** Why this colonist cannot move to this tile right now, or null if they can. */
export function moveProblem(c: Campaign, id: string, to: Vec): string | null {
  const b = battleOf(c);
  if (b.phase !== 'player') return 'Wait: the world is moving.';
  const u = unitOf(b, id);
  const col = colonistOf(c, id);
  const who = col.name.split(' ')[0];
  if (u.downed) return `${who} is down and cannot move.`;
  if (u.carriedBy) return CARRIED(who);
  if (u.actions === 0) return `${who} has no actions left this turn. Shooting and overwatch end a colonist's turn.`;
  if (samePos(to, u.pos)) return `${who} is already there.`;
  if (!inBounds(c.map, to.x, to.y)) return 'No one can stand there.';
  if (tileAt(c.map, to.x, to.y).base === 'water') return `Deep water: no one can wade it. ${fordAdvice(c, u.pos)}`;
  if (!canStand(c.map, to)) return 'No one can stand there.';
  if (occupiedAt(b, to)) return 'Someone is already standing there.';
  const range = moveRange(c, id);
  if (range.walk.some((p) => samePos(p, to)) || range.dash.some((p) => samePos(p, to))) return null;
  if (col.scars.includes('shell_shock') && liveCreatures(b).some((k) => !k.burrowed && adjacent(nearestBody(k, to), to))) return `Shell shock: ${who} will not stop next to a creature.`;
  // The river between: say so, and where to cross.
  if (lineTiles(u.pos, to).some((p) => tileAt(c.map, p.x, p.y).base === 'water')) return `Out of reach: the ${siteOf(c).water} is in the way. ${fordAdvice(c, u.pos)}`;
  if (u.actions === 1) return `Out of reach with one action left. ${who} can only use the blue tiles now.`;
  if (!unitStats(col).canDash) return `Out of reach. Burned lungs: ${who} cannot dash, so only the blue tiles are in reach.`;
  return 'Out of reach. Blue tiles cost one action; yellow tiles cost both.';
}

/** Where the nearest ford is, from here, for messages about the river. */
export function fordAdvice(c: Campaign, from: Vec): string {
  let best: Vec | null = null;
  for (let y = 0; y < c.map.h; y++)
    for (let x = 0; x < c.map.w; x++)
      if (tileAt(c.map, x, y).base === 'ford' && (!best || dist(from, { x, y }) < dist(from, best))) best = { x, y };
  if (!best) return 'Go around it.';
  const dx = best.x - from.x;
  const dy = best.y - from.y;
  const ns = Math.abs(dy) >= Math.max(1, Math.abs(dx) / 2) ? (dy < 0 ? 'north' : 'south') : '';
  const ew = Math.abs(dx) >= Math.max(1, Math.abs(dy) / 2) ? (dx < 0 ? 'west' : 'east') : '';
  const n = Math.max(1, Math.round(dist(from, best)));
  return `Cross at a ford, where stepping stones mark the shallows: the nearest is ${n} tile${n === 1 ? '' : 's'} ${ns}${ew} of here.`;
}

const CARRIED = (who: string) => `${who} is in a Skimmer's claws. Hit its legs, and it sets them down. Shoot it dead, and it drops them.`;

export function moveUnit(c: Campaign, id: string, to: Vec): BattleEvent[] | null {
  const b = battleOf(c);
  if (b.phase !== 'player') return null;
  const u = unitOf(b, id);
  const range = moveRange(c, id);
  const isWalk = range.walk.some((p) => samePos(p, to));
  const isDash = range.dash.some((p) => samePos(p, to));
  if (!isWalk && !isDash) return null;
  const st = unitStats(colonistOf(c, id));
  const r = reach(c.map, u.pos, st.mobility * (isDash ? 2 : 1), colonistMoveOpts(b, colonistOf(c, id)));
  const path = pathTo(r, to);
  const out = new Out(b);
  u.pos = { ...to };
  u.actions -= isDash ? 2 : 1;
  u.moved = true;
  makeNoise(u, stepNoise(colonistOf(c, id), isDash));
  out.push({ t: 'move', id, path });
  // Walking over a cargo pod brings it in.
  for (const pod of c.pods) {
    if (pod.taken || !path.some((p, i) => i > 0 && samePos(p, pod.pos))) continue;
    pod.taken = true;
    c.stores += pod.stores;
    b.cargo = (b.cargo ?? 0) + pod.stores;
    out.push({ t: 'pod', id: pod.id, by: id, stores: pod.stores });
    out.log(`${nameOf(c, id)} brings in the cargo pod ${pod.where}: +${pod.stores} stores.`, 'colony');
  }
  return out.events;
}

/** The cargo pod still lying on this tile, if any. */
export function podAt(c: Campaign, p: Vec) {
  return c.pods.find((x) => !x.taken && samePos(x.pos, p)) ?? null;
}

// ---------------------------------------------------------------- player: shooting

export interface ShotBreakdown {
  chance: number;
  parts: { label: string; value: number }[];
  damage: number;
  effect: string;
}

function positionBucket(c: Campaign, from: Vec, to: Vec): PositionBucket {
  const ef = tileAt(c.map, from.x, from.y).elevation;
  const et = tileAt(c.map, to.x, to.y).elevation;
  const d = dist(from, to);
  if (ef > et) return 'high_ground';
  if (d <= 3) return 'close';
  if (d >= 10) return 'long';
  return 'cover';
}

/** Can this unit shoot this creature with this weapon right now (ignoring actions)? */
export function canTarget(c: Campaign, id: string, weapon: WeaponId, targetId: string): boolean {
  return targetProblem(c, id, weapon, targetId) === null;
}

/**
 * Why this colonist cannot shoot this creature with this weapon right now, or null if they
 * can. `from` asks the same question as if they stood somewhere else (for move previews).
 */
export function targetProblem(c: Campaign, id: string, weapon: WeaponId, targetId: string, from?: Vec): string | null {
  const b = battleOf(c);
  const u = unitOf(b, id);
  const at = from ?? u.pos;
  const k = creatureOf(b, targetId);
  const w = WEAPONS[weapon];
  const col = colonistOf(c, id);
  const st = unitStats(col);
  const who = col.name.split(' ')[0];
  if (!k.alive || !k.arrived) return 'There is nothing there to shoot.';
  if (k.burrowed) return 'It is underground. It can be shot once it surfaces.';
  if (u.downed) return `${who} is down.`;
  if (u.carriedBy) return CARRIED(who);
  if (col.retired) return `${who} can no longer fight.`;
  if (!st.weapons.includes(weapon)) return `${who} cannot use the ${w.name.toLowerCase()}.`;
  if (w.area) return `The ${w.name.toLowerCase()} is aimed at a tile, not a creature.`;
  const body = nearestBody(k, at);
  if (w.melee) return adjacent(at, body) ? null : 'The knife only reaches a creature on a neighbouring tile.';
  const d = dist(at, body);
  if (d > w.range) return `Out of range: it is ${Math.round(d)} tiles away and the ${w.name.toLowerCase()} reaches ${w.range}.`;
  if (d > st.sight) return `Too far for ${who} to see: ${st.sight} tiles with a lost eye.`;
  const block = standsTall(k) ? null : sightBlocker(c.map, at, k.pos);
  if (block) return blockedShot(c, block, at, k.pos, who);
  return null;
}

/** "A wall", "Rock", "The habitat": what blocks a line of sight, for messages. */
export function blockerName(c: Campaign, b: SightBlocker): string {
  if (b.kind === 'building' && b.buildingId) return capitalise(buildingName(c, b.buildingId));
  return { wall: 'A wall', rock: 'Rock', building: 'A building', thorn: 'Thorn', ground: 'Higher ground' }[b.kind];
}

/**
 * Why a shot is blocked, naming what is in the way and what to do about it. Distinct from
 * being out of range: the target is close enough, but something stands between.
 */
function blockedShot(c: Campaign, b: SightBlocker, from: Vec, to: Vec, who: string): string {
  const what = blockerName(c, b);
  const straight = b.pos.x === from.x || b.pos.y === from.y;
  if (adjacent(b.pos, from) && straight) {
    // Right in front, and still blocked: both side tiles are closed, so there is nowhere to lean out.
    return `${what} is right in front of ${who}, and both sides are closed, so ${who} cannot lean out past it. Move to a spot with an open side.`;
  }
  if (adjacent(b.pos, to)) return `No clear shot: it is right behind ${what.charAt(0).toLowerCase() + what.slice(1)}. Move to see it from another side.`;
  if (b.kind === 'ground') return `No clear shot: higher ground is in the way. Move, or get up high.`;
  const n = Math.round(dist(from, b.pos));
  return `No clear shot: ${what.charAt(0).toLowerCase() + what.slice(1)} is in the way, ${n} tiles out. Stand right next to it to lean out past it, or move around it.`;
}

export function shotBreakdown(c: Campaign, id: string, weapon: WeaponId, targetId: string, part: BodyPart, reaction = false, from?: Vec): ShotBreakdown {
  const b = battleOf(c);
  const u = unitOf(b, id);
  const at = from ?? u.pos;
  const k = creatureOf(b, targetId);
  const w = WEAPONS[weapon];
  const col = colonistOf(c, id);
  const st = unitStats(col);
  const body = nearestBody(k, at);
  const d = dist(at, body);
  const climbers = has(c, 'climbers');
  const flies = !!SPECIES[k.species].flies;
  const parts: { label: string; value: number }[] = [{ label: 'Aim', value: st.aim }];
  const rm = Math.round(w.rangeMod(d));
  if (rm) parts.push({ label: `Range (${d.toFixed(1)})`, value: rm });
  if (PARTS[part].aim) parts.push({ label: PARTS[part].name, value: PARTS[part].aim });
  const cover = w.melee || standsTall(k) ? 0 : coverAgainst(c.map, k.pos, at, { ignoreElevation: climbers });
  if (cover === 1) parts.push({ label: 'Half cover', value: -20 });
  if (cover === 2) parts.push({ label: 'Full cover', value: -40 });
  if (!climbers) {
    const up = tileAt(c.map, at.x, at.y).elevation;
    if (flies) {
      if (up > 0) parts.push({ label: 'High ground', value: HIGH_VS_FLYER });
    } else if (up > tileAt(c.map, body.x, body.y).elevation) parts.push({ label: 'Height', value: 10 });
  }
  if (part === 'legs' && has(c, 'leg_plates')) parts.push({ label: 'Leg plates', value: -15 });
  if (part === 'head' && has(c, 'sunken_head')) parts.push({ label: 'Sunken head', value: -15 });
  if (part === 'sense' && has(c, 'hooded_senses')) parts.push({ label: 'Hooded senses', value: -10 });
  if (d >= 10 && has(c, 'mottled_skin')) parts.push({ label: 'Mottled skin', value: -20 });
  if (flies && !reaction && !w.melee && !k.carrying) parts.push({ label: 'In the air', value: FLYER_AIM });
  if (reaction) {
    // Flyers come straight past the guns: no penalty for shooting in a hurry.
    const ow = st.overwatchMod + (flies ? OVERWATCH_PENALTY : 0);
    if (ow) parts.push({ label: 'Overwatch', value: ow });
  }
  if (hasPerk(col, 'steady_aim') && (reaction || (!u.moved && samePos(at, u.pos)))) parts.push({ label: 'Steady hands', value: STEADY_AIM });
  if (k.marked) parts.push({ label: 'Pointed out', value: POINT_OUT_AIM });
  if (!w.melee && inCloud(b, at)) parts.push({ label: 'Spores', value: SPORE_AIM });
  if (c.help) parts.push({ label: 'Help', value: HELP_AIM });
  const raw = parts.reduce((s, p) => s + p.value, 0);
  const chance = Math.max(0, Math.min(100, raw));
  const { damage, effect } = previewDamage(c, w.id, part, k, at);
  const more = damage < 99 && hasPerk(col, 'ambush') && (k.slowed || k.held || k.stunned || k.blinded > 0) ? AMBUSH_DAMAGE : 0;
  const push = pushFrom(c, id, weapon, k, at);
  return { chance, parts, damage: damage + more, effect: [effect, more ? 'ambush' : '', push && damage + more < k.hp && !effect.startsWith('breaks') ? PUSHED[push.end ?? 'free'] : ''].filter(Boolean).join(', ') };
}

const PUSHED: Record<PushEnd | 'free' | 'run', string> = { free: 'throws it back', slam: 'throws it against something hard', fall: 'throws it over the edge', run: 'breaks its run' };

/** How a push ends, when it is not just on open ground. */
export type PushEnd = 'slam' | 'fall' | 'run';

/**
 * Where a shotgun throws this creature when fired at it from `at`: straight away from there. It stops at whoever
 * is in the way, at a wall, a rock, or a building (`slam`), or on the far side of a drop (`fall`). A Thornback is
 * too heavy to throw, but a hard push breaks its run. Null: it stays where it is.
 */
export function pushFrom(c: Campaign, id: string, weapon: WeaponId, k: Creature, at?: Vec): { to: Vec; end: PushEnd | null } | null {
  const b = battleOf(c);
  const from = at ?? unitOf(b, id).pos;
  if (weapon !== 'shotgun' || k.burrowed || k.species === 'hill' || k.carrying || dist(from, k.pos) > PUSH.reach) return null;
  const hard = hasPerk(colonistOf(c, id), 'hard_push');
  if (k.species === 'thornback') return hard && k.run ? { to: { ...k.pos }, end: 'run' } : null;
  const n = Math.max(Math.abs(k.pos.x - from.x), Math.abs(k.pos.y - from.y));
  const taken = new Set([...unitTiles(b), ...creatureTiles(b, k.id), key(from)]);
  let to = { ...k.pos };
  let end: PushEnd | null = null;
  for (let i = 1; i <= (hard ? PUSH.hard : PUSH.tiles) && !end; i++) {
    const p = { x: Math.round(k.pos.x + ((k.pos.x - from.x) * i) / n), y: Math.round(k.pos.y + ((k.pos.y - from.y) * i) / n) };
    if (!inBounds(c.map, p.x, p.y) || taken.has(key(p))) break;
    const t = tileAt(c.map, p.x, p.y);
    const up = t.elevation - tileAt(c.map, to.x, to.y).elevation;
    if (isSolid(t) || t.structure || (up > 0 && !SPECIES[k.species].flies)) end = 'slam';
    else if (!canStand(c.map, p) && !(SPECIES[k.species].flies && canHover(c.map, p))) break;
    else {
      to = p;
      if (up <= -2 && !SPECIES[k.species].flies) end = 'fall';
    }
  }
  return samePos(to, k.pos) && !end ? null : { to, end };
}

/** A shotgun's hit throws what it hits. What it was doing is over. */
function throwBack(c: Campaign, out: Out, id: string, weapon: WeaponId, k: Creature, source: KillSource) {
  const push = pushFrom(c, id, weapon, k);
  if (!push) return;
  const what = SPECIES[k.species].name.toLowerCase();
  if (push.end === 'run') {
    k.run = null;
    k.lured = null;
    k.lame = true;
    out.push({ t: 'broken', id: k.id });
    return out.log(`The ${what} is knocked off its feet: its run is broken, and it will not try again.`, 'colony');
  }
  k.pos = { ...push.to };
  out.push({ t: 'push', id: k.id, to: { ...push.to }, end: push.end });
  const hurt = push.end === 'slam' ? PUSH.slam : push.end === 'fall' ? PUSH.fall : 0;
  out.log(push.end === 'slam' ? `It is thrown against something hard: ${hurt} more damage.` : push.end === 'fall' ? `It is thrown over the edge: ${hurt} more damage.` : `The ${what} is thrown back.`, 'colony');
  if (hurt) damageCreature(c, out, k, hurt, source);
  if (k.alive && !SPECIES[k.species].flies) spring(c, out, k);
}

function weaponDamage(c: Campaign, weapon: WeaponId): number {
  const w = WEAPONS[weapon];
  let dmg = w.damage;
  if (w.category === 'ballistic' && has(c, 'resist_ballistic')) dmg -= 1;
  if (w.category === 'fire' && has(c, 'resist_fire')) dmg -= 1;
  if (w.category === 'explosive' && has(c, 'resist_explosive')) dmg -= 2;
  if (w.category === 'blade' && has(c, 'barbed_hide')) dmg -= 1;
  return Math.max(1, dmg);
}

function previewDamage(c: Campaign, weapon: WeaponId, part: BodyPart, k: Creature, from: Vec): { damage: number; effect: string } {
  let dmg = weaponDamage(c, weapon);
  let effect = '';
  if (k.species === 'hill') {
    // A hill has no legs to slow and no head to take off: see partEffect.
    if (part === 'head') return k.kneeling ? { damage: dmg * HEART_FACTOR, effect: 'open heart' } : { damage: 1, effect: 'heart closed' };
    if (part === 'legs') return { damage: dmg, effect: `kneels at ${kneelAt(c)} (now ${k.legHurt ?? 0})` };
    if (part === 'sense') return { damage: Math.max(1, dmg - 1), effect: has(c, 'hooded_senses') ? '' : 'blinds' };
    return { damage: Math.max(1, dmg - (has(c, 'torso_plates') ? 2 : 1)), effect: 'bark' };
  }
  // A Thornback's plates: from the front, only its legs are soft.
  if (part !== 'legs' && plated(k, from)) return { damage: 1, effect: part === 'sense' && !has(c, 'hooded_senses') ? 'plates, blinds' : 'glances off' };
  if (shelled(k) && !WEAPONS[weapon].area) {
    const more = part === 'legs' && !has(c, 'leg_plates') ? ', slows' : part === 'sense' && !has(c, 'hooded_senses') ? ', blinds' : '';
    return { damage: 1, effect: `shell${more}` };
  }
  switch (part) {
    case 'torso':
      dmg += has(c, 'torso_plates') ? 0 : 1;
      if (k.soft) return { damage: Math.max(1, dmg) * SOFT_FACTOR, effect: 'soft underside' };
      break;
    case 'legs':
      dmg -= 1;
      effect = k.run ? 'breaks its run' : has(c, 'leg_plates') ? '' : k.carrying ? 'lets go' : 'slows';
      break;
    case 'sense':
      dmg -= 1;
      effect = has(c, 'hooded_senses') ? '' : 'blinds';
      break;
    case 'head':
      return { damage: 99, effect: 'kills' };
  }
  return { damage: Math.max(1, dmg), effect };
}

/** Leg damage that brings the Walking Hill to its knees. */
export function kneelAt(c: Campaign): number {
  return has(c, 'leg_plates') ? HILL_KNEEL_PLATED : HILL_KNEEL;
}

function noticeWeapon(c: Campaign, out: Out, weapon: WeaponId) {
  const cat = WEAPONS[weapon].category;
  if (cat === 'ballistic' && has(c, 'resist_ballistic')) notice(c, out, 'resist_ballistic');
  if (cat === 'fire' && has(c, 'resist_fire')) notice(c, out, 'resist_fire');
  if (cat === 'explosive' && has(c, 'resist_explosive')) notice(c, out, 'resist_explosive');
  if (cat === 'blade' && has(c, 'barbed_hide')) notice(c, out, 'barbed_hide');
}

function resolveShot(c: Campaign, out: Out, id: string, weapon: WeaponId, targetId: string, part: BodyPart, reaction: boolean) {
  const b = battleOf(c);
  const u = unitOf(b, id);
  const k = creatureOf(b, targetId);
  const bd = shotBreakdown(c, id, weapon, targetId, part, reaction);
  const { hit, roll } = rollPct(c.rng, bd.chance);
  const w = WEAPONS[weapon];
  out.push({ t: 'shot', from: id, to: targetId, weapon, part, chance: bd.chance, roll, hit, damage: hit ? Math.min(bd.damage, k.hp) : 0, reaction });
  const who = nameOf(c, id);
  const what = SPECIES[k.species].name.toLowerCase();
  if (!hit) {
    out.log(`${who}${reaction ? ' (overwatch)' : ''} misses the ${what}'s ${PARTS[part].name.toLowerCase()}. ${bd.chance}% — rolled ${roll}.`, 'colony');
    if (part === 'legs' && has(c, 'leg_plates')) notice(c, out, 'leg_plates');
    if (part === 'head' && has(c, 'sunken_head')) notice(c, out, 'sunken_head');
    if (part === 'sense' && has(c, 'hooded_senses')) notice(c, out, 'hooded_senses');
    if (dist(u.pos, k.pos) >= 10 && has(c, 'mottled_skin')) notice(c, out, 'mottled_skin');
    return;
  }
  out.log(`${who}${reaction ? ' (overwatch)' : ''} hits the ${what}'s ${PARTS[part].name.toLowerCase()}. ${bd.chance}% — rolled ${roll}.`, 'colony');
  noticeWeapon(c, out, weapon);
  if (part === 'torso' && has(c, 'torso_plates')) notice(c, out, 'torso_plates');
  const source: KillSource = { colonistId: id, weapon: w.category, part, position: positionBucket(c, u.pos, nearestBody(k, u.pos)), ...(reaction ? { watch: true } : {}) };
  const legs = part === 'legs' && !has(c, 'leg_plates');
  if (legs && k.species !== 'hill') k.slowed = true;
  if (part === 'sense' && !has(c, 'hooded_senses')) k.blinded = 2;
  if (part !== 'legs' && plated(k, u.pos)) out.log(`It glances off the ${what}'s front plates. Aim at its legs, or get to its side.`, 'neutral');
  if (shelled(k) && !w.area) out.log(`It glances off the ${what}'s closed shell. Wait for it on Overwatch as it comes up, or use a grenade or fire.`, 'neutral');
  damageCreature(c, out, k, bd.damage, source);
  if (k.alive && legs && k.carrying) letGo(c, out, k);
  if (part === 'legs') hurtHillLegs(c, out, k, bd.damage);
  if (k.alive && k.run && (part === 'legs' || k.blinded > 0)) {
    k.run = null;
    k.lame = true;
    out.push({ t: 'broken', id: k.id });
    out.log(`The ${what} stumbles: its run is broken, and it will not try again.`, 'colony');
  }
  if (k.alive) throwBack(c, out, id, weapon, k, source);
  if (w.melee && has(c, 'barbed_hide')) {
    notice(c, out, 'barbed_hide');
    damageUnit(c, out, u, 1);
  }
}

/** Shooting ends a colonist's turn, unless they have learned to shoot and move. */
function spendShot(c: Campaign, u: UnitState, weapon: WeaponId) {
  const col = colonistOf(c, u.colonistId);
  const barrels = weapon === 'shotgun' && hasPerk(col, 'both_barrels');
  u.shots = (u.shots ?? 0) + 1;
  u.shot = !(barrels && u.shots < 2);
  makeNoise(u, NOISE.shot);
  u.actions = barrels || hasPerk(col, 'fire_move') ? u.actions - 1 : 0;
}

export function fire(c: Campaign, id: string, weapon: WeaponId, targetId: string, part: BodyPart): BattleEvent[] | null {
  const b = battleOf(c);
  if (b.phase !== 'player') return null;
  const u = unitOf(b, id);
  if (u.actions < 1 || u.shot || !canTarget(c, id, weapon, targetId)) return null;
  const out = new Out(b);
  spendShot(c, u, weapon);
  resolveShot(c, out, id, weapon, targetId, part, false);
  checkEnd(c, out);
  return out.events;
}

/** Area weapons (grenade, flamer): land on the chosen tile, no roll. */
export function canThrow(c: Campaign, id: string, weapon: WeaponId, at: Vec): boolean {
  const b = battleOf(c);
  const u = unitOf(b, id);
  const w = WEAPONS[weapon];
  const st = unitStats(colonistOf(c, id));
  if (!w.area || !st.weapons.includes(weapon) || u.downed || u.carriedBy || u.shot) return false;
  if ((u.charges[weapon] ?? 0) <= 0) return false;
  if (!inBounds(c.map, at.x, at.y) || samePos(at, u.pos)) return false;
  if (dist(u.pos, at) > weaponRange(colonistOf(c, id), weapon)) return false;
  return hasLos(c.map, u.pos, at, st.sight);
}

export function areaTiles(c: Campaign, at: Vec, radius: number): Vec[] {
  const out: Vec[] = [];
  for (let y = at.y - radius; y <= at.y + radius; y++)
    for (let x = at.x - radius; x <= at.x + radius; x++) if (inBounds(c.map, x, y)) out.push({ x, y });
  return out;
}

export function throwArea(c: Campaign, id: string, weapon: WeaponId, at: Vec): BattleEvent[] | null {
  const b = battleOf(c);
  if (b.phase !== 'player') return null;
  const u = unitOf(b, id);
  if (u.actions < 1 || !canThrow(c, id, weapon, at)) return null;
  const out = new Out(b);
  const w = WEAPONS[weapon];
  spendShot(c, u, weapon);
  u.charges[weapon] = (u.charges[weapon] ?? 0) - 1;
  out.push({ t: 'area', from: id, weapon, at: { ...at }, radius: w.radius });
  out.log(`${nameOf(c, id)} uses the ${w.name.toLowerCase()}.`, 'colony');
  const tiles = areaTiles(c, at, w.radius);
  const inArea = (p: Vec) => tiles.some((t) => samePos(t, p));
  const dmg = weaponDamage(c, weapon);
  let hitAny = false;
  for (const k of liveCreatures(b)) {
    if (k.burrowed || !bodyTiles(k).some(inArea)) continue;
    hitAny = true;
    const source: KillSource = { colonistId: id, weapon: w.category, part: null, position: positionBucket(c, u.pos, k.pos) };
    if (weapon === 'flamer' && !has(c, 'resist_fire')) k.burning = { turns: 2, source };
    damageCreature(c, out, k, dmg, source);
    // A blast under its feet does more to the Hill's legs than any bullet.
    hurtHillLegs(c, out, k, weapon === 'grenade' ? dmg * 2 : dmg);
  }
  if (hitAny) noticeWeapon(c, out, weapon);
  for (const other of [...b.units]) {
    if (other.downed || !inArea(other.pos)) continue;
    out.log(`${nameOf(c, other.colonistId)} is caught in it.`, 'colony');
    damageUnit(c, out, other, dmg);
  }
  if (b.nest && b.nest.hp > 0 && nestTiles(b.nest).some(inArea)) scorchNest(c, out, id, nestHeat(weapon));
  // Battle damage stays.
  for (const p of tiles) {
    const t = tileAt(c.map, p.x, p.y);
    if (weapon === 'grenade') {
      if (t.structure?.kind === 'lowwall') {
        t.structure = null;
        t.rubble = true;
      }
      t.growth = false;
    }
    if (weapon === 'flamer') {
      if (t.growth || t.base === 'tree') t.burned = true;
      t.growth = false;
      if (t.base === 'tree') t.base = 'ground';
    }
  }
  out.push({ t: 'terrain' });
  checkEnd(c, out);
  return out.events;
}

export function overwatch(c: Campaign, id: string): BattleEvent[] | null {
  const b = battleOf(c);
  const u = unitOf(b, id);
  const st = unitStats(colonistOf(c, id));
  if (b.phase !== 'player' || u.actions < 1 || u.shot || u.downed || u.carriedBy || !st.weapons.some((w) => !WEAPONS[w].area && !WEAPONS[w].melee)) return null;
  const out = new Out(b);
  u.actions = 0;
  u.overwatch = true;
  u.watches = hasPerk(colonistOf(c, id), 'double_watch') ? 2 : 1;
  out.log(`${nameOf(c, id)} watches.`, 'colony');
  return out.events;
}

export function canStabilize(c: Campaign, id: string, targetId: string): boolean {
  const b = battleOf(c);
  const u = unitOf(b, id);
  const t = unitOf(b, targetId);
  return b.phase === 'player' && u.actions >= 1 && !u.downed && t.downed && !t.stabilized && adjacent(u.pos, t.pos);
}

export function stabilize(c: Campaign, id: string, targetId: string): BattleEvent[] | null {
  if (!canStabilize(c, id, targetId)) return null;
  const b = battleOf(c);
  const out = new Out(b);
  const u = unitOf(b, id);
  const t = unitOf(b, targetId);
  u.actions -= 1;
  if (hasPerk(colonistOf(c, id), 'medic') && !t.revived) {
    t.revived = true;
    t.downed = false;
    t.bleed = 0;
    const col = colonistOf(c, targetId);
    col.hp = Math.min(col.maxHp, 3);
    out.push({ t: 'revive', id: targetId });
    out.log(`${nameOf(c, id)} gets ${nameOf(c, targetId)} back on their feet. They can act again next turn.`, 'colony');
    return out.events;
  }
  t.stabilized = true;
  out.push({ t: 'stabilize', from: id, to: targetId });
  out.log(`${nameOf(c, id)} stops ${nameOf(c, targetId)}'s bleeding.`, 'colony');
  return out.events;
}

// ---------------------------------------------------------------- player: other actions

/** Why this colonist cannot set the nest alight right now, or null if they can. */
export function burnProblem(c: Campaign, id: string): string | null {
  const b = battleOf(c);
  const u = unitOf(b, id);
  const who = nameOf(c, id);
  if (!b.nest || b.nest.hp <= 0) return 'There is no nest to burn.';
  if (u.downed) return `${who} is down.`;
  if (u.carriedBy) return CARRIED(who);
  if (b.phase !== 'player' || u.actions < 1) return `${who} has no actions left this turn.`;
  if (u.lit) return `${who} has set it alight once this turn. Someone else can, or ${who} again next turn.`;
  if (!nestTiles(b.nest).some((p) => adjacent(p, u.pos))) return 'Stand right next to the nest to burn it. Bullets do nothing to it; a flamer or a grenade reaches it from further off.';
  return null;
}

/** Set the nest alight: one action, next to it. After the last one it is gone, and the mission is held. */
export function burnNest(c: Campaign, id: string): BattleEvent[] | null {
  if (burnProblem(c, id)) return null;
  const b = battleOf(c);
  const out = new Out(b);
  unitOf(b, id).actions -= 1;
  unitOf(b, id).lit = true;
  scorchNest(c, out, id, 1);
  checkEnd(c, out);
  return out.events;
}

/** How many fires one use of an area weapon counts for on the nest. */
export function nestHeat(weapon: WeaponId): number {
  return weapon === 'flamer' ? NEST_FLAMER : weapon === 'grenade' ? NEST_GRENADE : 0;
}

/** Would this burst or blast reach the nest? */
export function reachesNest(c: Campaign, weapon: WeaponId, at: Vec): boolean {
  const n = c.battle?.nest;
  return !!n && n.hp > 0 && nestTiles(n).some((p) => chebyshev(p, at) <= WEAPONS[weapon].radius);
}

/** So many fires on the nest. After the last one it is gone, and whoever was held inside is free. */
function scorchNest(c: Campaign, out: Out, id: string, fires: number) {
  const b = battleOf(c);
  const nest = b.nest!;
  nest.hp = Math.max(0, nest.hp - fires);
  out.push({ t: 'burn', from: id, left: nest.hp });
  out.log(nest.hp > 0 ? `${nameOf(c, id)} sets the nest alight${fires > 1 ? `: ${fires} fires at once` : ''}. ${nest.hp} more and it is gone.` : `${nameOf(c, id)} burns the nest to the ground.`, 'colony');
  if (nest.hp <= 0) {
    clearNest(c, true);
    out.push({ t: 'nestgone', burned: true });
    out.push({ t: 'terrain' });
    const held = c.colonists.filter((x) => x.status === 'taken');
    for (const col of held) {
      col.status = 'active';
      col.hp = Math.max(1, Math.floor(col.maxHp / 2));
      b.freed.push(col.id);
    }
    if (held.length) out.log(`${listNames(held.map((x) => x.name))} ${held.length > 1 ? 'were' : 'was'} inside. Alive.`, 'colony');
  }
}

/** Take the nest off the map. Where it burned, nothing grows again. */
export function clearNest(c: Campaign, burned: boolean) {
  const n = c.battle?.nest;
  if (!n) return;
  for (const p of nestTiles(n)) {
    const t = tileAt(c.map, p.x, p.y);
    if (t.buildingId === NEST_ID) t.buildingId = null;
    if (burned) t.burned = true;
  }
}

function listNames(xs: string[]): string {
  return xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}

/** Why this colonist cannot point out this creature, or null if they can. */
export function pointProblem(c: Campaign, id: string, targetId: string): string | null {
  const b = battleOf(c);
  const u = unitOf(b, id);
  const col = colonistOf(c, id);
  const k = creatureOf(b, targetId);
  const who = nameOf(c, id);
  if (!hasPerk(col, 'point_out')) return `${who} has not learned to point out weak spots.`;
  if (u.downed) return `${who} is down.`;
  if (u.carriedBy) return CARRIED(who);
  if (b.phase !== 'player' || u.actions < 1) return `${who} has no actions left this turn.`;
  if (!k.alive || !k.arrived || k.burrowed) return 'There is nothing there to point at.';
  if (k.marked) return 'It has already been pointed out this turn.';
  const body = nearestBody(k, u.pos);
  if (dist(u.pos, body) > unitStats(col).sight) return `Too far for ${who} to see.`;
  const block = standsTall(k) ? null : sightBlocker(c.map, u.pos, k.pos);
  if (block) return blockedShot(c, block, u.pos, k.pos, who);
  return null;
}

export function pointOut(c: Campaign, id: string, targetId: string): BattleEvent[] | null {
  if (pointProblem(c, id, targetId)) return null;
  const b = battleOf(c);
  const out = new Out(b);
  const k = creatureOf(b, targetId);
  unitOf(b, id).actions -= 1;
  k.marked = true;
  out.push({ t: 'point', from: id, to: targetId });
  out.log(`${nameOf(c, id)} points out the ${nameOf(c, targetId)}'s weak spots. +${POINT_OUT_AIM} to hit it this turn.`, 'colony');
  return out.events;
}

/** The damaged building this colonist could mend right now, or why there is none. */
export function patchProblem(c: Campaign, id: string): string | { building: string } {
  const b = battleOf(c);
  const u = unitOf(b, id);
  const who = nameOf(c, id);
  if (!hasPerk(colonistOf(c, id), 'patch')) return `${who} has not learned to repair in battle.`;
  if (u.downed) return `${who} is down.`;
  if (u.carriedBy) return CARRIED(who);
  if (b.phase !== 'player' || u.actions < 1) return `${who} has no actions left this turn.`;
  if ((u.patches ?? PATCH_USES) <= 0) return `${who} has no repair parts left for this mission.`;
  const near = c.buildings.filter((x) => !x.destroyed && touchesBuilding(u.pos, x));
  if (!near.length) return 'Stand next to a building to repair it.';
  const hurt = near.filter((x) => x.hp < x.maxHp).sort((p, q) => p.hp / p.maxHp - q.hp / q.maxHp)[0];
  return hurt ? { building: hurt.id } : 'It is not damaged.';
}

export function patchBuilding(c: Campaign, id: string): BattleEvent[] | null {
  const what = patchProblem(c, id);
  if (typeof what === 'string') return null;
  const b = battleOf(c);
  const u = unitOf(b, id);
  const bld = c.buildings.find((x) => x.id === what.building)!;
  const out = new Out(b);
  const hp = Math.min(PATCH_HP, bld.maxHp - bld.hp);
  u.actions -= 1;
  u.patches = (u.patches ?? PATCH_USES) - 1;
  bld.hp += hp;
  out.push({ t: 'patch', from: id, building: bld.id, hp });
  out.log(`${nameOf(c, id)} patches up ${buildingName(c, bld.id)}: +${hp} (${bld.hp}/${bld.maxHp}).`, 'colony');
  return out.events;
}

/** Why this colonist cannot put up a low wall right now (on this tile, if one is given), or null if they can. */
export function wallProblem(c: Campaign, id: string, at?: Vec): string | null {
  const b = battleOf(c);
  const u = unitOf(b, id);
  const who = nameOf(c, id);
  if (u.downed) return `${who} is down.`;
  if (u.carriedBy) return CARRIED(who);
  if (b.phase !== 'player' || u.actions < 1) return `${who} has no actions left this turn.`;
  if (c.stores < COSTS.lowwall.stores) return 'No stores left. A low wall costs 1 store. Every creature you kill brings one in.';
  if (!at) return wallTiles(c, id).length ? null : `There is no free ground next to ${who} for a wall.`;
  if (!adjacent(u.pos, at)) return `${who} can only build on a tile right next to them.`;
  const t = tileAt(c.map, at.x, at.y);
  if (t.growth) return 'Thorn grows there. A wall needs clear ground.';
  if (t.structure) return 'There is already a wall there.';
  if (snareAt(b, at)) return 'A snare lies there.';
  if (t.base === 'ford' || !canStand(c.map, at) || Math.abs(t.elevation - tileAt(c.map, u.pos.x, u.pos.y).elevation) > 1) return 'A wall needs clear, dry ground.';
  if (occupiedAt(b, at)) return 'Someone is standing there.';
  return null;
}

/** The tiles where this colonist could put up a low wall now. */
export function wallTiles(c: Campaign, id: string): Vec[] {
  const u = unitOf(battleOf(c), id);
  return areaTiles(c, u.pos, 1).filter((p) => !samePos(p, u.pos) && !wallProblem(c, id, p));
}

/** Put up a low wall next to them, in the middle of a mission: 1 store, and it ends their turn. It is heard, too. */
export function raiseWall(c: Campaign, id: string, at: Vec): BattleEvent[] | null {
  if (wallProblem(c, id, at)) return null;
  const b = battleOf(c);
  const out = new Out(b);
  const u = unitOf(b, id);
  c.stores -= COSTS.lowwall.stores;
  u.actions = 0;
  makeNoise(u, NOISE.run);
  const t = tileAt(c.map, at.x, at.y);
  t.structure = { kind: 'lowwall', overgrowth: 0 };
  t.rubble = false;
  out.push({ t: 'wall', from: id, at: { ...at } });
  out.push({ t: 'terrain' });
  const caught = liveCreatures(b).some((k) => k.run?.some((p) => samePos(p, at)));
  out.log(`${nameOf(c, id)} puts up a low wall${caught ? ', right in its way' : ''}.`, 'colony');
  return out.events;
}

/** Who would answer a shout from here: Thornbacks about to run, near enough to reach whoever shouts. */
export function shoutTurns(c: Campaign, at: Vec): Creature[] {
  return liveCreatures(battleOf(c)).filter((k) => !!k.run && chebyshev(k.pos, at) <= SHOUT_TILES);
}

/** Why this colonist has no use for a shout right now, or null if someone would hear it. */
export function shoutProblem(c: Campaign, id: string): string | null {
  const b = battleOf(c);
  const u = unitOf(b, id);
  const who = nameOf(c, id);
  if (u.downed) return `${who} is down.`;
  if (u.carriedBy) return CARRIED(who);
  if (b.phase !== 'player' || u.actions < 1) return `${who} has no actions left this turn.`;
  if ((u.noise ?? 0) >= NOISE.shout) return `${who} has shouted this turn. Everything that listens has heard it.`;
  if (shoutTurns(c, u.pos).length) return null;
  if (liveCreatures(b).some((k) => k.burrowed && dist(k.pos, u.pos) <= HEARING)) return null;
  if (liveCreatures(b).some((k) => k.run)) return `Too far away: a Thornback about to run hears a shout from ${SHOUT_TILES} tiles.`;
  return 'Nothing would follow a shout now. A Rootcrawler underground does, and a Thornback that is about to run.';
}

/**
 * The way a Thornback runs at someone standing at `at`: straight at them and on past them, as far as it runs.
 * A rock, a cliff, a tree, or a building ends it (`into`); walls and crates it does not see coming, as always.
 */
export function lureLane(c: Campaign, k: Creature, at: Vec): { lane: Vec[]; into: Vec | null } {
  const n = chebyshev(k.pos, at);
  const lane: Vec[] = [];
  if (!n) return { lane, into: null };
  const opts: MoveOpts = { mover: 'breaker', blocked: new Set(), occupied: new Set() };
  let from = { ...k.pos };
  for (let i = 1; i <= RUN_TILES; i++) {
    const p = { x: Math.round(k.pos.x + ((at.x - k.pos.x) * i) / n), y: Math.round(k.pos.y + ((at.y - k.pos.y) * i) / n) };
    if (!inBounds(c.map, p.x, p.y)) return { lane, into: null };
    if (!Number.isFinite(stepCost(c.map, from, p, opts))) {
      const solid = (q: Vec) => isSolid(tileAt(c.map, q.x, q.y));
      const hard = [p, { x: from.x, y: p.y }, { x: p.x, y: from.y }].find((q) => !samePos(q, from) && solid(q));
      const cliff = !isWater(tileAt(c.map, p.x, p.y)) && tileAt(c.map, p.x, p.y).elevation > tileAt(c.map, from.x, from.y).elevation;
      return { lane, into: hard ?? (cliff ? p : null) };
    }
    lane.push(p);
    from = p;
  }
  return { lane, into: null };
}

/** The building at the end of a Thornback's run, as things stand, or null: a wall, a rock, or nothing. */
export function runHits(c: Campaign, k: Creature): Building | null {
  if (!k.run || runBlocked(c, k)) return null;
  const b = battleOf(c);
  const end = k.run[k.run.length - 1] ?? k.pos;
  const id = k.lured ? k.lured.into && tileAt(c.map, k.lured.into.x, k.lured.into.y).buildingId : b.intent.kind === 'building' ? b.intent.buildingId : null;
  const bld = c.buildings.find((x) => x.id === id && !x.destroyed) ?? null;
  return bld && (k.lured || touchesBuilding(end, bld)) ? bld : null;
}

// What only one of them can do: the Pathfinder's snares, the Medic's dressings, and the Signaller's orders.

/** Down, in a Skimmer's claws, or out of actions: why this colonist can do nothing now, or null. */
function unable(c: Campaign, id: string): string | null {
  const b = battleOf(c);
  const u = unitOf(b, id);
  const who = nameOf(c, id);
  if (u.downed) return `${who} is down.`;
  if (u.carriedBy) return CARRIED(who);
  return b.phase !== 'player' || u.actions < 1 ? `${who} has no actions left this turn.` : null;
}

export function startingSnares(col: Colonist): number {
  return col.role !== 'pathfinder' || col.retired ? 0 : hasPerk(col, 'long_line') ? LONG_LINE : SNARES;
}
export function startingKits(col: Colonist): number {
  return col.role !== 'medic' || col.retired ? 0 : hasPerk(col, 'full_bag') ? FULL_BAG : KITS;
}
export function snaresLeft(c: Campaign, id: string): number {
  return unitOf(battleOf(c), id).snares ?? startingSnares(colonistOf(c, id));
}
export function kitsLeft(c: Campaign, id: string): number {
  return unitOf(battleOf(c), id).kits ?? startingKits(colonistOf(c, id));
}

/** Why this colonist cannot lay a snare (on this tile, if one is given), or null if they can. */
export function snareProblem(c: Campaign, id: string, at?: Vec): string | null {
  const b = battleOf(c);
  const u = unitOf(b, id);
  const who = nameOf(c, id);
  const no = unable(c, id);
  if (no) return no;
  if (snaresLeft(c, id) <= 0) return `${who} has no snares left for this mission.`;
  if (!at) return snareTiles(c, id).length ? null : `There is no free ground next to ${who} for a snare.`;
  if (!adjacent(u.pos, at)) return `${who} can only lay a snare on a tile right next to them.`;
  const t = tileAt(c.map, at.x, at.y);
  if (snareAt(b, at)) return 'There is already a snare there.';
  if (t.base === 'ford' || t.structure || !canStand(c.map, at)) return 'A snare needs open, dry ground.';
  if (occupiedAt(b, at)) return 'Someone is standing there.';
  return null;
}

export function snareTiles(c: Campaign, id: string): Vec[] {
  const u = unitOf(battleOf(c), id);
  return areaTiles(c, u.pos, 1).filter((p) => !samePos(p, u.pos) && !snareProblem(c, id, p));
}

/** Lay a snare next to them: one action, and no one hears it. Colonists know where it lies, and step over it. */
export function laySnare(c: Campaign, id: string, at: Vec): BattleEvent[] | null {
  if (snareProblem(c, id, at)) return null;
  const b = battleOf(c);
  const out = new Out(b);
  const u = unitOf(b, id);
  u.snares = snaresLeft(c, id) - 1;
  u.actions -= 1;
  b.snares = [...(b.snares ?? []), { at: { ...at }, by: id }];
  out.push({ t: 'snare', from: id, at: { ...at } });
  const caught = liveCreatures(b).some((k) => k.run?.some((p) => samePos(p, at)));
  out.log(`${nameOf(c, id)} lays a snare${caught ? ', right in its way' : ''}.`, 'colony');
  return out.events;
}

/** Why this colonist cannot dress this one's wounds (or anyone's, if no one is given), or null if they can. */
export function mendProblem(c: Campaign, id: string, targetId?: string): string | null {
  const b = battleOf(c);
  const u = unitOf(b, id);
  const who = nameOf(c, id);
  const no = unable(c, id);
  if (no) return no;
  if (kitsLeft(c, id) <= 0) return `${who} has no dressings left for this mission.`;
  const arm = hasPerk(colonistOf(c, id), 'throw_kit');
  if (!targetId) return mendTargets(c, id).length ? null : arm ? `No one within ${KIT_THROW} tiles is hurt.` : `No one next to ${who} is hurt.`;
  const t = unitOf(b, targetId);
  const col = colonistOf(c, targetId);
  const name = nameOf(c, targetId);
  if (t.carriedBy) return CARRIED(name);
  if (t.downed && !arm) return `${name} is down: Stabilise first.`;
  if (t.downed && t.stabilized) return `${name} has stopped bleeding.`;
  if (!t.downed && col.hp >= col.maxHp) return `${name} is not hurt.`;
  if (t === u || adjacent(u.pos, t.pos)) return null;
  if (!arm) return `${who} has to stand next to ${name}.`;
  return dist(u.pos, t.pos) <= KIT_THROW ? null : `Too far to throw: ${name} is ${Math.round(dist(u.pos, t.pos))} tiles away, and ${who} reaches ${KIT_THROW}.`;
}

export function mendTargets(c: Campaign, id: string): UnitState[] {
  return battleOf(c).units.filter((t) => !mendProblem(c, id, t.colonistId));
}

/** Dress someone's wounds, or their own: one action, and one of the few dressings they carry. */
export function mend(c: Campaign, id: string, targetId: string): BattleEvent[] | null {
  if (mendProblem(c, id, targetId)) return null;
  const b = battleOf(c);
  const out = new Out(b);
  const u = unitOf(b, id);
  const t = unitOf(b, targetId);
  u.kits = kitsLeft(c, id) - 1;
  u.actions -= 1;
  const thrown = t !== u && !adjacent(u.pos, t.pos);
  const self = t === u;
  if (t.downed) {
    t.stabilized = true;
    out.push({ t: 'mend', from: id, to: targetId, hp: 0, thrown });
    out.push({ t: 'stabilize', from: id, to: targetId });
    out.log(`${nameOf(c, id)} ${thrown ? 'throws' : 'hands'} ${nameOf(c, targetId)} a dressing: the bleeding stops.`, 'colony');
    return out.events;
  }
  const col = colonistOf(c, targetId);
  const hp = Math.min(KIT_HP, col.maxHp - col.hp);
  col.hp += hp;
  out.push({ t: 'mend', from: id, to: targetId, hp, thrown });
  out.log(`${nameOf(c, id)} ${thrown ? `throws ${nameOf(c, targetId)} a dressing` : self ? 'dresses their own wounds' : `dresses ${nameOf(c, targetId)}'s wounds`}: +${hp} (${col.hp}/${col.maxHp}).`, 'colony');
  return out.events;
}

/** Why the Signaller cannot give this colonist (or anyone, if no one is given) an order, or null if they can. */
export function orderProblem(c: Campaign, id: string, targetId?: string): string | null {
  const b = battleOf(c);
  const u = unitOf(b, id);
  const who = nameOf(c, id);
  const no = unable(c, id);
  if (no) return no;
  if (u.called) return `${who} has given an order this turn.`;
  if (!targetId) return b.units.some((t) => !orderProblem(c, id, t.colonistId)) ? null : `No one within ${ORDER_RANGE} tiles can do anything with an order now.`;
  const t = unitOf(b, targetId);
  const name = nameOf(c, targetId);
  if (t === u) return 'An order is for someone else.';
  if (t.downed) return `${name} is down.`;
  if (t.carriedBy) return CARRIED(name);
  if (t.ordered) return `${name} has had an order this turn.`;
  if (t.overwatch) return `${name} is keeping watch.`;
  if (t.actions >= 2) return `${name} has both actions left. Let them act first.`;
  return dist(u.pos, t.pos) <= ORDER_RANGE ? null : `Too far: an order carries ${ORDER_RANGE} tiles, and ${name} is ${Math.round(dist(u.pos, t.pos))} away.`;
}

/** An order over the radio: someone else gets one more action, even after a shot. It ends the Signaller's turn, and it is loud. */
export function giveOrder(c: Campaign, id: string, targetId: string): BattleEvent[] | null {
  if (orderProblem(c, id, targetId)) return null;
  const b = battleOf(c);
  const out = new Out(b);
  const u = unitOf(b, id);
  const t = unitOf(b, targetId);
  u.actions = hasPerk(colonistOf(c, id), 'quick_call') ? u.actions - 1 : 0;
  u.called = true;
  makeNoise(u, NOISE.shot);
  t.actions += 1;
  t.shot = false;
  t.ordered = true;
  out.push({ t: 'order', from: id, to: targetId });
  out.log(`${nameOf(c, id)} calls to ${nameOf(c, targetId)}: one more action.`, 'colony');
  return out.events;
}

/** Shout: louder than a shot, so what digs follows it; and a Thornback about to run runs at whoever shouted instead. */
export function shout(c: Campaign, id: string): BattleEvent[] | null {
  if (shoutProblem(c, id)) return null;
  const b = battleOf(c);
  const out = new Out(b);
  const u = unitOf(b, id);
  u.actions -= 1;
  makeNoise(u, NOISE.shout);
  const turned = shoutTurns(c, u.pos);
  for (const k of turned) {
    const { lane, into } = lureLane(c, k, u.pos);
    k.run = lane;
    k.lured = { by: id, into };
    face(k, u.pos);
  }
  out.push({ t: 'shout', from: id, turned: turned.map((k) => k.id) });
  out.log(turned.length ? `${nameOf(c, id)} shouts. ${turned.length > 1 ? `${turned.length} thornbacks turn` : 'The thornback turns'}: now ${turned.length > 1 ? 'they run' : 'it runs'} at ${nameOf(c, id)}.` : `${nameOf(c, id)} shouts. Everything that digs has heard it.`, 'colony');
  return out.events;
}

// ---------------------------------------------------------------- damage

function damageCreature(c: Campaign, out: Out, k: Creature, amount: number, source: KillSource) {
  const b = battleOf(c);
  const dealt = Math.min(amount, k.hp);
  k.hp -= dealt;
  out.push({ t: 'damage', id: k.id, amount: dealt });
  if (k.hp > 0) return;
  k.alive = false;
  k.burning = null;
  k.next = null;
  k.run = null;
  // What can be used from the body goes into the stores.
  c.stores += 1;
  b.kills.push({
    attack: b.attack,
    species: k.species,
    weapon: source.weapon,
    part: source.part,
    position: source.position,
    time: b.turn <= EARLY_TURNS ? 'early' : 'late',
    by: source.colonistId,
    ...(source.watch ? { watch: true } : {}),
  });
  out.push({ t: 'death', id: k.id });
  out.log(k.species === 'hill' ? 'The Walking Hill lies down. It is only a hill again.' : `The ${SPECIES[k.species].name.toLowerCase()} dies.`, 'colony');
  if (k.carrying) letGo(c, out, k, source?.part !== 'legs');
}

/**
 * The colonist in a Skimmer's claws comes down on the nearest free ground. Hit in the legs, it sets
 * them down. Shot dead, it drops them (`fall`), and that hurts, but never so much that they go down.
 */
function letGo(c: Campaign, out: Out, k: Creature, fall = false) {
  const b = battleOf(c);
  const u = b.units.find((x) => x.colonistId === k.carrying);
  k.carrying = null;
  if (!u) return;
  u.carriedBy = null;
  u.pos = freeTileNear(c, [k.pos], false) ?? u.pos;
  out.push({ t: 'dropped', id: u.colonistId, at: { ...u.pos } });
  const col = colonistOf(c, u.colonistId);
  const hurt = fall ? Math.min(FALL_DAMAGE, Math.max(0, col.hp - 1)) : 0;
  out.log(`The skimmer ${fall ? 'drops' : 'sets down'} ${nameOf(c, u.colonistId)}${hurt ? `: ${hurt} damage` : ''}.`, 'colony');
  if (hurt) {
    out.cause = 'fall';
    damageUnit(c, out, u, hurt);
  }
}

/** Damage to the Walking Hill's legs adds up until it kneels: it loses its next turn, and its heart opens. */
function hurtHillLegs(c: Campaign, out: Out, k: Creature, amount: number) {
  if (k.species !== 'hill' || !k.alive || k.kneeling) return;
  k.legHurt = (k.legHurt ?? 0) + amount;
  if (k.legHurt < kneelAt(c)) return;
  k.legHurt = 0;
  k.kneeling = true;
  battleOf(c).knelt = (battleOf(c).knelt ?? 0) + 1;
  k.next = null;
  out.push({ t: 'kneel', id: k.id });
  out.log('The Walking Hill goes down on its knees! It loses its next turn, and its heart is open: aim at the head.', 'colony');
}

function damageUnit(c: Campaign, out: Out, u: UnitState, amount: number) {
  const b = battleOf(c);
  const col = colonistOf(c, u.colonistId);
  const dealt = Math.min(amount, col.hp);
  col.hp -= dealt;
  out.push({ t: 'damage', id: u.colonistId, amount: dealt });
  out.note({ who: u.colonistId, amount: dealt, ...(col.hp <= 0 && !u.downed ? { last: true } : {}) });
  if (col.hp > 0 || u.downed) return;
  // Down in a Skimmer's claws: it has no use for them, and lets go.
  const holder = u.carriedBy ? b.creatures.find((k) => k.id === u.carriedBy) : null;
  if (holder) letGo(c, out, holder);
  u.overwatch = false;
  u.actions = 0;
  if (col.downings >= 2) {
    // A third downing kills.
    killColonist(c, out, u, `${col.name} goes down for the third time and does not get up.`);
    return;
  }
  u.downed = true;
  u.everDowned = true;
  u.stabilized = false;
  u.bleed = BLEED_TURNS + (c.help ? HELP_BLEED : 0) + (c.buildings.some((x) => x.kind === 'infirmary' && !x.destroyed) ? 1 : 0);
  out.push({ t: 'downed', id: u.colonistId });
  const first = col.name.split(' ')[0];
  out.log(`${col.name} is down. ${u.bleed} turns to bleed out: move someone next to ${first} and Stabilise.`, 'colony');
}

/** First mission only: instead of bleeding out, they are carried back to the habitat, badly hurt. */
function carryBack(c: Campaign, out: Out, u: UnitState) {
  const b = battleOf(c);
  const col = colonistOf(c, u.colonistId);
  col.hp = 0;
  b.units = b.units.filter((x) => x !== u);
  b.carried = [...(b.carried ?? []), col.id];
  out.push({ t: 'carried', id: col.id });
  out.log(`${col.name} would have bled out. The others carry them back to the habitat, badly hurt. In the first mission no one dies; from mission 2 on, they would.`, 'world');
}

function killColonist(c: Campaign, out: Out, u: UnitState, text: string) {
  const b = battleOf(c);
  const col = colonistOf(c, u.colonistId);
  col.status = 'dead';
  col.hp = 0;
  b.units = b.units.filter((x) => x !== u);
  out.push({ t: 'death', id: col.id });
  out.log(text, 'world');
}

// ---------------------------------------------------------------- the enemy phase

export function endTurn(c: Campaign): BattleEvent[] {
  const b = battleOf(c);
  if (b.phase !== 'player') return [];
  const out = new Out(b);
  b.phase = 'enemy';
  out.push({ t: 'phase', phase: 'enemy', turn: b.turn });

  // Burning.
  for (const k of liveCreatures(b)) {
    if (!k.burning) continue;
    const src = k.burning.source;
    k.burning.turns -= 1;
    if (k.burning.turns <= 0) k.burning = null;
    out.log(`The ${SPECIES[k.species].name.toLowerCase()} burns.`, 'colony');
    damageCreature(c, out, k, 1, src);
  }
  if (checkEnd(c, out)) return out.events;

  // Spores: whoever is still standing in a cloud breathes it in. Then the oldest clouds thin out.
  if (b.clouds.length) {
    // Everyone breathes at the same moment, so count before anyone goes down.
    out.cause = 'spores';
    for (const [u, dmg] of standingUnits(b).map((x) => [x, sporeDamage(b, x)] as const)) {
      if (!dmg) continue;
      out.log(`${nameOf(c, u.colonistId)} breathes in spores: ${dmg} damage.`, 'world');
      damageUnit(c, out, u, dmg);
    }
    for (const q of b.clouds) q.turns -= 1;
    b.clouds = b.clouds.filter((q) => q.turns > 0);
    out.push({ t: 'clouds' });
    if (checkEnd(c, out)) return out.events;
  }

  for (const k of [...liveCreatures(b)]) {
    if (!k.alive) continue;
    act(c, out, k);
    if (checkEnd(c, out)) return out.events;
  }

  // Bleeding.
  for (const u of [...b.units]) {
    if (!u.downed || u.stabilized) continue;
    u.bleed -= 1;
    if (u.bleed > 0) continue;
    if (gentleMission(b.attack)) carryBack(c, out, u);
    else killColonist(c, out, u, `${colonistOf(c, u.colonistId).name} bleeds out.`);
  }
  if (checkEnd(c, out)) return out.events;

  // The end of the last turn of a mission with a date: sunrise, the ship, or the nest bursting.
  if ('until' in b.goal && b.turn >= b.goal.until) {
    if (b.goal.kind === 'nest') {
      clearNest(c, false);
      out.push({ t: 'nestgone', burned: false });
      out.push({ t: 'terrain' });
      finish(c, out, 'intent_reached');
      return out.events;
    }
    if (b.goal.kind === 'sunrise') {
      out.push({ t: 'sunrise' });
      finish(c, out, 'held');
      return out.events;
    }
    // The ship comes down over the beacon. Now everyone has to get to it.
    if (!b.ship) {
      b.ship = { aboard: [] };
      out.push({ t: 'ship' });
      out.log('The ship comes down over the beacon and lets down its ladder. Get everyone to the beacon, and on board!', 'colony');
    }
  }

  b.turn += 1;
  if (b.turn > TURN_LIMIT) {
    finish(c, out, 'withdrew');
    return out.events;
  }
  arrivals(c, out);
  for (const k of liveCreatures(b)) {
    if (k.blinded > 0) k.blinded -= 1;
    k.marked = false;
  }
  for (const u of b.units) {
    u.overwatch = false;
    u.actions = u.downed || u.carriedBy ? 0 : 2;
    u.moved = false;
    u.dragged = false;
    u.noise = 0;
    u.shot = false;
    u.shots = 0;
    u.called = false;
    u.ordered = false;
    u.watched = [];
    u.lit = false;
  }
  b.phase = 'player';
  out.push({ t: 'phase', phase: 'player', turn: b.turn });
  return out.events;
}

function creatureMobility(c: Campaign, k: Creature): number {
  if (k.held) return 0;
  const b = battleOf(c);
  let m = SPECIES[k.species].mobility;
  if (k.burrowed) m += 1;
  if (k.carrying) m = CARRY_SPEED;
  // A slowed creature loses 3 tiles, but always keeps one or two; the heavy ones only one.
  if (k.slowed) m = Math.max(m > 3 ? 2 : 1, m - 3);
  if (has(c, 'lunge')) m += 1;
  if (has(c, 'surge') && b.turn <= 2) m += 2;
  return m;
}

/** Fixed tactical rules: the same species always behaves the same way. */
function act(c: Campaign, out: Out, k: Creature) {
  const wasUp = !k.burrowed;
  const held = k.held;
  move(c, out, k);
  if (held && k.alive) k.held = false;
  // A Rootcrawler that has had its turn above ground digs itself in again, unless a snare holds it.
  if (SPECIES[k.species].burrows && wasUp && k.alive && !held && !k.held) {
    k.burrowed = true;
    k.held = false;
    k.air = AIR;
    k.hunts = null;
    if (k.burning) out.log('The earth puts the fire out.', 'world');
    k.burning = null;
    out.push({ t: 'dig', id: k.id });
    out.log('A rootcrawler digs itself in again.', 'world');
  }
}

function move(c: Campaign, out: Out, k: Creature) {
  const b = battleOf(c);
  const sp = SPECIES[k.species];

  if (k.burrowed) {
    burrowedMove(c, out, k);
    return;
  }
  if (k.species === 'hill') return actHill(c, out, k);
  if (k.species === 'skimmer') return actSkimmer(c, out, k);

  if (k.blinded > 0) {
    // A blind creature wanders and strikes only what is next to it.
    const steps = k.held ? 0 : 2;
    const path: Vec[] = [{ ...k.pos }];
    for (let i = 0; i < steps; i++) {
      const opts: Vec[] = [];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const n = { x: k.pos.x + dx, y: k.pos.y + dy };
        if (inBounds(c.map, n.x, n.y) && canStand(c.map, n) && !occupiedAt(b, n)) opts.push(n);
      }
      if (!opts.length) break;
      k.pos = pick(c.rng, opts);
      path.push({ ...k.pos });
    }
    if (path.length > 1) {
      out.push({ t: 'move', id: k.id, path });
      spring(c, out, k);
    }
    const near = standingUnits(b).find((u) => adjacent(u.pos, k.pos));
    if (near && sp.attackDamage > 0) strike(c, out, k, near, 'bite');
    return;
  }
  if (k.species === 'sporecaster') return actSporecaster(c, out, k);

  if (k.stunned) {
    k.stunned = false;
    out.push({ t: 'rise', id: k.id });
    return out.log(`The ${sp.name.toLowerCase()} shakes its head and gets up.`, 'world');
  }
  if (k.run) return charge(c, out, k);

  const target = targetFor(c, k);
  // A Thornback does not stop for people on its way: it only gores who is next to it once it has walked.
  if (strikeIfAble(c, out, k, target, !!sp.breaks)) return;
  if (sp.breaks && windUp(c, out, k, target)) return;

  // Move toward the goal.
  const way = wayTo(c, k, target);
  if (way) walk(c, out, k, way.path, creatureMobility(c, k), way.opts);
  if (!k.alive) return;
  if (strikeIfAble(c, out, k, target)) return;
  if (sp.breaks && windUp(c, out, k, target)) return;
  // Grazers flick quills at anyone close.
  if (sp.ranged) {
    const inRange = standingUnits(b)
      .filter((u) => dist(u.pos, k.pos) <= sp.ranged!.range && hasLos(c.map, k.pos, u.pos, SIGHT))
      .sort((p, q) => dist(p.pos, k.pos) - dist(q.pos, k.pos));
    if (inRange.length) strike(c, out, k, inRange[0], 'quills');
  }
}

/** The way a walking creature takes to what it goes for, or as near to it as it can get. */
function wayTo(c: Campaign, k: Creature, target: Target): { path: Vec[]; opts: MoveOpts } | null {
  const b = battleOf(c);
  const goals = target.goals;
  const opts: MoveOpts = {
    mover: SPECIES[k.species].breaks ? 'breaker' : 'creature',
    blocked: unitTiles(b),
    occupied: creatureTiles(b, k.id),
    climbers: has(c, 'climbers'),
  };
  const free = (g: Vec) => !opts.occupied.has(key(g)) && !opts.blocked.has(key(g));
  // Look close by first: whatever is found there is also the nearest of all.
  let r = reach(c.map, k.pos, 20, opts);
  if (!goals.some((g) => free(g) && r.cost.has(key(g)))) r = reach(c.map, k.pos, 400, opts);
  let best: Vec | null = null;
  let bestCost = Infinity;
  for (const g of goals) {
    const gk = key(g);
    if (opts.occupied.has(gk) || opts.blocked.has(gk)) continue;
    const cost = r.cost.get(gk);
    if (cost !== undefined && cost < bestCost) {
      bestCost = cost;
      best = g;
    }
  }
  if (!best) {
    // No way through: get as close as possible.
    let bd = Infinity;
    for (const kk of r.cost.keys()) {
      const p = { x: kk % 1000, y: Math.floor(kk / 1000) };
      if (opts.occupied.has(kk) || !canStand(c.map, p)) continue;
      const d = dist(p, target.center);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
  }
  return best ? { path: pathTo(r, best), opts } : null;
}

/** How loud this colonist's move is: a Pathfinder is not heard. */
export function stepNoise(col: Colonist, dash: boolean): number {
  return col.role === 'pathfinder' ? 0 : dash ? NOISE.run : NOISE.step;
}

/** The loudest thing they did this turn is what gives them away. */
function makeNoise(u: UnitState, n: number) {
  u.noise = Math.max(u.noise ?? 0, n);
}

/**
 * Whom a Rootcrawler follows: underground it is blind, and goes for the loudest colonist it can hear (the nearest
 * of two just as loud). Null: it hears no one, and heads for what they all came for. Shown to the player.
 * `after`: whom it would follow once this colonist had gone there, that loudly.
 */
export function hears(c: Campaign, k: Creature, after?: { id: string; pos: Vec; noise: number }): UnitState | null {
  if (!k.burrowed) return null;
  const loud = (u: UnitState) => Math.max(u.noise ?? 0, after?.id === u.colonistId ? after.noise : 0);
  const far = (u: UnitState) => dist(after?.id === u.colonistId ? after.pos : u.pos, k.pos);
  const heard = standingUnits(battleOf(c)).filter((u) => loud(u) > 0 && far(u) <= HEARING);
  heard.sort((p, q) => loud(q) - loud(p) || far(p) - far(q));
  return heard[0] ?? null;
}

/** Where a Rootcrawler underground is heading as things stand. Shown to the player. */
export function digsFor(c: Campaign, k: Creature): Vec {
  return targetFor(c, k).center;
}

interface Target {
  goals: Vec[];
  center: Vec;
  building: Building | null;
  unit: UnitState | null;
}

function targetFor(c: Campaign, k: Creature): Target {
  const b = battleOf(c);
  const standing = standingUnits(b);
  // Coughing gives you away.
  const cougher = standing
    .filter((u) => colonistOf(c, u.colonistId).scars.includes('burned_lungs') && dist(u.pos, k.pos) <= 8)
    .sort((p, q) => dist(p.pos, k.pos) - dist(q.pos, k.pos))[0];
  // Climbers go for whoever shoots from above.
  const perched = has(c, 'climbers')
    ? standing.filter((u) => tileAt(c.map, u.pos.x, u.pos.y).elevation > 0 && dist(u.pos, k.pos) <= 10).sort((p, q) => dist(p.pos, k.pos) - dist(q.pos, k.pos))[0]
    : undefined;
  // Whoever a Rootcrawler followed underground, it goes for once it is up.
  const followed = k.burrowed ? hears(c, k) : k.hunts ? standing.find((u) => u.colonistId === k.hunts && dist(u.pos, k.pos) <= HUNT_RANGE) : undefined;
  const hunted = cougher ?? followed ?? (k.burrowed ? undefined : perched) ?? (b.intent.kind === 'colonists' ? standing.sort((p, q) => dist(p.pos, k.pos) - dist(q.pos, k.pos))[0] : undefined);
  if (hunted) {
    const goals: Vec[] = [];
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const p = { x: hunted.pos.x + dx, y: hunted.pos.y + dy };
        if ((dx || dy) && inBounds(c.map, p.x, p.y) && canStand(c.map, p)) goals.push(p);
      }
    return { goals, center: hunted.pos, building: null, unit: hunted };
  }
  if (b.intent.kind === 'building') {
    const bid = b.intent.buildingId;
    const bld = c.buildings.find((x) => x.id === bid)!;
    return {
      goals: goalTiles(c, b.intent),
      center: { x: bld.pos.x + (bld.size - 1) / 2, y: bld.pos.y + (bld.size - 1) / 2 },
      building: bld,
      unit: null,
    };
  }
  return { goals: [{ ...CENTER }], center: CENTER, building: null, unit: null };
}

function strikeIfAble(c: Campaign, out: Out, k: Creature, target: Target, buildingOnly = false): boolean {
  const b = battleOf(c);
  if (target.building && !target.building.destroyed && touchesBuilding(k.pos, target.building)) {
    gnaw(c, out, k, target.building);
    return true;
  }
  if (buildingOnly) return false;
  const near = standingUnits(b)
    .filter((u) => adjacent(u.pos, k.pos))
    .sort((p, q) => (p === target.unit ? -1 : q === target.unit ? 1 : 0))[0];
  if (near) {
    strike(c, out, k, near, SPECIES[k.species].burrows || SPECIES[k.species].breaks ? 'slam' : 'bite');
    return true;
  }
  return false;
}

function gnaw(c: Campaign, out: Out, k: Creature, bld: Building, bite = SPECIES[k.species].gnaw, how = 'tears at') {
  const dmg = Math.min(bite, bld.hp);
  face(k, { x: bld.pos.x + (bld.size - 1) / 2, y: bld.pos.y + (bld.size - 1) / 2 });
  bld.hp -= dmg;
  out.cause = k.species;
  out.note({ building: bld.id, amount: dmg, ...(bld.hp <= 0 ? { last: true } : {}) });
  out.push({ t: 'gnaw', from: k.id, building: bld.id, damage: dmg });
  out.log(`A ${SPECIES[k.species].name.toLowerCase()} ${how} ${buildingName(c, bld.id)} (${bld.hp}/${bld.maxHp}).`, 'world');
  if (bld.hp <= 0) {
    destroyBuilding(c.map, bld);
    out.push({ t: 'destroyed', building: bld.id });
    out.push({ t: 'terrain' });
    out.log(`${capitalise(buildingName(c, bld.id))} is destroyed.`, 'world');
    if (gentleMission(battleOf(c).attack)) {
      out.log(`In the first mission it is not lost for good: it will be rebuilt from the wreck, and its stores are saved. From mission 2 on, what is destroyed stays destroyed.`, 'world');
    } else if (bld.kind === 'habitat' && c.stores > 0) {
      const lost = Math.ceil(c.stores / 2);
      c.stores -= lost;
      const b = battleOf(c);
      b.storesLost = (b.storesLost ?? 0) + lost;
      out.log(`Half the ship's stores go with it: ${lost} lost for good.`, 'world');
    }
  }
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function strike(c: Campaign, out: Out, k: Creature, u: UnitState, kind: 'bite' | 'quills' | 'slam') {
  const sp = SPECIES[k.species];
  out.cause = k.species;
  face(k, u.pos);
  let chance: number;
  let damage: number;
  if (kind === 'quills') {
    let cover = coverAgainst(c.map, u.pos, k.pos);
    if (has(c, 'hooked_limbs')) {
      if (cover > 0) notice(c, out, 'hooked_limbs');
      cover = Math.max(0, cover - 1) as 0 | 1 | 2;
    }
    chance = sp.ranged!.aim - (cover === 2 ? 40 : cover === 1 ? 20 : 0);
    damage = sp.ranged!.damage;
  } else {
    chance = sp.attackAim;
    damage = sp.attackDamage + (has(c, 'lunge') ? 1 : 0);
    if (has(c, 'lunge')) notice(c, out, 'lunge');
  }
  const { hit, roll } = rollPct(c.rng, chance);
  out.push({ t: 'strike', from: k.id, to: u.colonistId, kind, chance, roll, hit, damage: hit ? damage : 0 });
  const verb = { bite: k.species === 'skimmer' ? 'claws' : 'bites', quills: 'flicks quills at', slam: 'slams into' }[kind];
  out.log(`A ${sp.name.toLowerCase()} ${verb} ${nameOf(c, u.colonistId)}: ${hit ? 'hit' : 'miss'}. ${chance}% — rolled ${roll}.`, 'world');
  if (hit) damageUnit(c, out, u, damage);
}

/** How far along `path` a creature gets with `budget`: the step it stops on, and the wall it breaks instead of going on. */
function stopOn(c: Campaign, path: Vec[], budget: number, opts: MoveOpts): { stopAt: number; wall: Vec | null } {
  let spent = 0;
  let stopAt = 0;
  let wall: Vec | null = null;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const n = path[i];
    // Smashing a wall takes whatever is left of its move, however slow it is.
    if (opts.mover === 'breaker' && spent < budget && tileAt(c.map, n.x, n.y).structure) {
      wall = { ...n };
      break;
    }
    spent += stepCost(c.map, a, n, opts);
    if (spent > budget) break;
    const free = opts.mover === 'flyer' ? canHover(c.map, n) : canStand(c.map, n);
    if (free && !opts.occupied.has(key(n))) {
      stopAt = i;
      if (opts.mover !== 'flyer' && snareAt(battleOf(c), n)) break;
    }
  }
  return { stopAt, wall };
}

/**
 * Walk a creature along `path` as far as `budget` allows, stopping on a tile it can stand on.
 * Overwatch fires as it enters each tile.
 */
function walk(c: Campaign, out: Out, k: Creature, path: Vec[], budget: number, opts: MoveOpts) {
  const b = battleOf(c);
  const { stopAt, wall } = stopOn(c, path, budget, opts);
  if (stopAt === 0) {
    if (wall) smash(c, out, k, wall);
    return;
  }
  if (has(c, 'climbers') && path.slice(0, stopAt + 1).some((p, i) => i > 0 && tileAt(c.map, p.x, p.y).elevation > tileAt(c.map, path[i - 1].x, path[i - 1].y).elevation)) {
    notice(c, out, 'climbers');
  }
  let seg: Vec[] = [{ ...path[0] }];
  for (let i = 1; i <= stopAt; i++) {
    face(k, path[i]);
    k.pos = { ...path[i] };
    seg.push({ ...k.pos });
    const rider = k.carrying ? b.units.find((u) => u.colonistId === k.carrying) : null;
    if (rider) rider.pos = { ...k.pos };
    for (const u of b.units) {
      const weapon = watchWeapon(c, u, k);
      if (!weapon) continue;
      out.push({ t: 'move', id: k.id, path: seg });
      seg = [{ ...k.pos }];
      watchShot(c, out, u, weapon, k);
      // Thrown back: that was its walk.
      if (!k.alive || !samePos(k.pos, path[i])) return;
    }
  }
  if (seg.length > 1) out.push({ t: 'move', id: k.id, path: seg });
  if (opts.mover !== 'flyer' && spring(c, out, k)) return;
  if (wall && adjacent(k.pos, wall)) smash(c, out, k, wall);
}

/**
 * A straight run from here to the building, in one of the eight directions, or null. Walls and
 * crates do not put a Thornback off: it is not that clever.
 */
function runFrom(c: Campaign, from: Vec, bld: Building): Vec[] | null {
  const opts: MoveOpts = { mover: 'breaker', blocked: new Set(), occupied: new Set() };
  let best: Vec[] | null = null;
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const lane: Vec[] = [];
      let at = from;
      for (let i = 0; i < RUN_TILES; i++) {
        const n = { x: at.x + dx, y: at.y + dy };
        if (!inBounds(c.map, n.x, n.y) || !Number.isFinite(stepCost(c.map, at, n, opts))) break;
        lane.push(n);
        at = n;
        if (!touchesBuilding(n, bld)) continue;
        if (lane.length > 1 && (!best || lane.length < best.length)) best = lane;
        break;
      }
    }
  return best;
}

/** Lined up with what it came for, a Thornback stops, paws the ground, and shows where it will run. */
function windUp(c: Campaign, out: Out, k: Creature, target: Target): boolean {
  if (k.lame || k.held || !target.building || target.building.destroyed) return false;
  k.run = runFrom(c, k.pos, target.building);
  k.lured = null;
  if (!k.run) return false;
  face(k, k.run[k.run.length - 1]);
  out.push({ t: 'paw', id: k.id });
  out.log(`A thornback paws the ground: next turn it runs at ${buildingName(c, target.building.id)}.`, 'world');
  return true;
}

/**
 * Where a Thornback that is still walking will line up in the world's next turn, and the lane it will then show:
 * a warning one turn before the red. Null if it will not have lined up by then. As things stand: whoever steps
 * in its way, slows it, or puts up a wall can change it.
 */
export function comingRun(c: Campaign, k: Creature): { at: Vec; lane: Vec[] } | null {
  const step = nextStep(c, k);
  return step?.lane ? { at: step.at, lane: step.lane } : null;
}

/** Where a Thornback's next walk ends, the wall it breaks on the way, and the lane it has from there. */
function nextStep(c: Campaign, k: Creature): { at: Vec; wall: Vec | null; lane: Vec[] | null } | null {
  if (!SPECIES[k.species].breaks || !k.alive || !k.arrived || k.lame || k.held || k.run || k.stunned || k.blinded > 0) return null;
  const target = targetFor(c, k);
  const bld = target.building;
  if (!bld || bld.destroyed || touchesBuilding(k.pos, bld)) return null;
  const now = runFrom(c, k.pos, bld);
  if (now) return { at: { ...k.pos }, wall: null, lane: now };
  const way = wayTo(c, k, target);
  if (!way) return null;
  const { stopAt, wall } = stopOn(c, way.path, creatureMobility(c, k), way.opts);
  const at = way.path[stopAt];
  // Once it has walked, whoever is next to it comes first.
  const busy = touchesBuilding(at, bld) || standingUnits(battleOf(c)).some((u) => adjacent(u.pos, at));
  return { at, wall, lane: busy ? null : runFrom(c, at, bld) };
}

/**
 * Before the mission starts: where the Thornbacks of the first wave will line up if no one stops them, so that
 * a wall can be waiting for them. Played out on a copy, for the first few turns; nothing in the campaign changes.
 */
export function firstRuns(c: Campaign): { at: Vec; lane: Vec[]; turn: number }[] {
  if (!waveSchedule(c)[0].creatures.some((g) => SPECIES[g.species].breaks)) return [];
  const t = structuredClone(c);
  if (!t.battle || t.battle.phase === 'over') {
    startBattle(t);
    t.battle!.units = [];
  }
  if (t.battle!.phase === 'deploy') beginBattle(t);
  const out: { at: Vec; lane: Vec[]; turn: number }[] = [];
  for (const k of liveCreatures(t.battle!))
    for (let turn = 1; turn <= 3; turn++) {
      const step = nextStep(t, k);
      if (!step) break;
      k.pos = { ...step.at };
      if (step.wall) tileAt(t.map, step.wall.x, step.wall.y).structure = null;
      if (!step.lane) continue;
      out.push({ at: step.at, lane: step.lane, turn: turn + 1 });
      break;
    }
  return out;
}

/** The snare lying on this tile, if any. */
export function snareAt(b: Battle, p: Vec) {
  return b.snares?.find((s) => samePos(s.at, p)) ?? null;
}

/** A creature stands on a snare: it closes, and holds it until its next turn is over. */
function spring(c: Campaign, out: Out, k: Creature): boolean {
  const b = battleOf(c);
  const s = snareAt(b, k.pos);
  if (!s || k.burrowed) return false;
  b.snares = b.snares!.filter((x) => x !== s);
  k.held = true;
  out.push({ t: 'snared', id: k.id, at: { ...s.at } });
  out.log(`${nameOf(c, s.by)}'s snare closes on a ${SPECIES[k.species].name.toLowerCase()}. It is stuck there for a turn.`, 'colony');
  return true;
}

/** The run itself: over whoever stands in the way, and into the building, or head first into a wall. */
function charge(c: Campaign, out: Out, k: Creature) {
  const b = battleOf(c);
  const lane = k.run!;
  const lured = k.lured;
  k.run = null;
  k.lured = null;
  let through = true;
  let seg: Vec[] = [{ ...k.pos }];
  const show = () => {
    if (seg.length > 1) out.push({ t: 'move', id: k.id, path: seg, fast: true });
    seg = [{ ...k.pos }];
  };
  for (const p of lane) {
    if (tileAt(c.map, p.x, p.y).structure) {
      show();
      smash(c, out, k, p);
      k.stunned = true;
      out.push({ t: 'stunned', id: k.id });
      return out.log('It ran head first into it! It lies stunned, and its plates hang open: shoot it now, from any side.', 'colony');
    }
    if (liveCreatures(b).some((o) => o !== k && !o.burrowed && samePos(o.pos, p))) {
      through = false;
      break;
    }
    const u = standingUnits(b).find((x) => samePos(x.pos, p)) ?? b.units.find((x) => x.downed && !x.carriedBy && samePos(x.pos, p));
    face(k, p);
    k.pos = { ...p };
    seg.push({ ...p });
    if (u) {
      show();
      // Aside, not further down its way: it runs over each of them once.
      u.pos = freeTileNear(c, [p], false, lane) ?? u.pos;
      out.push({ t: 'shove', id: u.colonistId, to: { ...u.pos } });
      if (!u.downed) {
        out.log(`${nameOf(c, u.colonistId)} stands in its way: ${SPECIES[k.species].attackDamage} damage.`, 'world');
        out.cause = k.species;
        damageUnit(c, out, u, SPECIES[k.species].attackDamage);
      }
    }
    for (const w of b.units) {
      const weapon = watchWeapon(c, w, k);
      if (!weapon) continue;
      show();
      watchShot(c, out, w, weapon, k);
      if (!k.alive) return;
    }
    if (snareAt(b, p)) {
      show();
      spring(c, out, k);
      k.stunned = true;
      out.push({ t: 'stunned', id: k.id });
      return out.log('It falls over its own feet and lies stunned, and its plates hang open: shoot it now, from any side.', 'colony');
    }
  }
  show();
  if (lured) {
    if (!through) return;
    const hit = lured.into && c.buildings.find((x) => !x.destroyed && x.id === tileAt(c.map, lured.into!.x, lured.into!.y).buildingId);
    if (hit) {
      out.push({ t: 'ram', id: k.id, at: { ...k.pos } });
      return gnaw(c, out, k, hit, RUN_DAMAGE, 'runs into');
    }
    if (!lured.into) return out.log('The thornback runs past, stops, and looks round.', 'world');
    face(k, lured.into);
    k.stunned = true;
    out.push({ t: 'ram', id: k.id, at: { ...k.pos } });
    out.push({ t: 'stunned', id: k.id });
    return out.log('It ran head first into something harder than itself! It lies stunned, and its plates hang open: shoot it now, from any side.', 'colony');
  }
  const bld = b.intent.kind === 'building' ? c.buildings.find((x) => x.id === (b.intent as { buildingId: string }).buildingId) : null;
  if (bld && !bld.destroyed && touchesBuilding(k.pos, bld)) {
    out.push({ t: 'ram', id: k.id, at: { ...k.pos } });
    gnaw(c, out, k, bld, RUN_DAMAGE, 'runs into');
  }
}

/** Will this run end in a wall, a crate, or (after a shout) a rock, and not in a building? */
export function runBlocked(c: Campaign, k: Creature): boolean {
  if (k.run?.some((p) => tileAt(c.map, p.x, p.y).structure)) return true;
  const into = k.run && k.lured?.into;
  return !!into && !tileAt(c.map, into.x, into.y).buildingId;
}

/** The tiles Thornbacks are about to run over: up to the building, or to the first wall in the way. */
export function runLanes(c: Campaign): Vec[] {
  if (!c.battle) return [];
  return liveCreatures(c.battle).flatMap((k) => cutLane(c, k.run ?? []));
}

/** A lane up to and with the first wall or crate in it. */
export function cutLane(c: Campaign, lane: Vec[]): Vec[] {
  const wall = lane.findIndex((p) => tileAt(c.map, p.x, p.y).structure);
  return wall < 0 ? lane : lane.slice(0, wall + 1);
}

/** A Thornback puts its head down and a wall is gone. */
function smash(c: Campaign, out: Out, k: Creature, at: Vec) {
  const t = tileAt(c.map, at.x, at.y);
  const what = t.structure?.kind === 'wall' ? 'a full wall' : t.structure?.kind === 'crate' ? 'a crate' : 'a low wall';
  face(k, at);
  t.structure = null;
  t.rubble = true;
  out.push({ t: 'smash', id: k.id, at: { ...at } });
  out.push({ t: 'terrain' });
  out.log(`A ${SPECIES[k.species].name.toLowerCase()} smashes ${what}.`, 'world');
}

/** The weapon this colonist would shoot this creature with on Overwatch, or null. */
function watchWeapon(c: Campaign, u: UnitState, k: Creature): WeaponId | null {
  if (!u.overwatch || u.downed || u.carriedBy || u.watched?.includes(k.id)) return null;
  return reactionWeapon(c, u, k);
}

/** One shot from Overwatch: at the body, or at the Hill's legs. */
function watchShot(c: Campaign, out: Out, u: UnitState, weapon: WeaponId, k: Creature) {
  u.watches = (u.watches ?? 1) - 1;
  u.watched = [...(u.watched ?? []), k.id];
  if (u.watches <= 0) u.overwatch = false;
  resolveShot(c, out, u.colonistId, weapon, k.id, k.species === 'hill' ? 'legs' : 'torso', true);
}

function reactionWeapon(c: Campaign, u: UnitState, k: Creature): WeaponId | null {
  const st = unitStats(colonistOf(c, u.colonistId));
  for (const w of st.weapons) {
    const def = WEAPONS[w];
    if (def.area || def.melee) continue;
    const body = nearestBody(k, u.pos);
    const d = dist(u.pos, body);
    // A shotgun waits until it can throw them back.
    if (d <= (w === 'shotgun' ? PUSH.reach : def.range) && d <= st.sight && (standsTall(k) || hasLos(c.map, u.pos, body, st.sight))) return w;
  }
  return null;
}

function burrowedMove(c: Campaign, out: Out, k: Creature) {
  const b = battleOf(c);
  const target = targetFor(c, k);
  const budget = creatureMobility(c, k);
  // Underground: a straight line toward the target, under anything but rock.
  const path: Vec[] = [{ ...k.pos }];
  let pos = { ...k.pos };
  let spent = 0;
  const near = () =>
    target.building ? chebyshev(pos, target.center) <= Math.ceil(target.building.size / 2) + 2 : chebyshev(pos, target.center) <= 2;
  while (spent < budget && !near()) {
    const dx = Math.sign(Math.round(target.center.x) - pos.x);
    const dy = Math.sign(Math.round(target.center.y) - pos.y);
    const options: Vec[] = [
      { x: pos.x + dx, y: pos.y + dy },
      { x: pos.x + dx, y: pos.y },
      { x: pos.x, y: pos.y + dy },
    ].filter((p) => (p.x !== pos.x || p.y !== pos.y) && inBounds(c.map, p.x, p.y) && tileAt(c.map, p.x, p.y).base !== 'rock');
    if (!options.length) break;
    const nxt = options[0];
    spent += nxt.x !== pos.x && nxt.y !== pos.y ? 1.5 : 1;
    if (spent > budget) break;
    pos = nxt;
    path.push({ ...pos });
  }
  const tooCloseToUnit = standingUnits(b).some((u) => adjacent(u.pos, pos));
  const stuck = path.length === 1;
  if (!stuck) {
    k.pos = pos;
    out.push({ t: 'move', id: k.id, path });
  }
  k.air = (k.air ?? AIR) - 1;
  if (near() || tooCloseToUnit || stuck || k.air <= 0) {
    k.hunts = target.unit?.colonistId ?? null;
    if (k.air <= 0 && !near()) out.log('A rootcrawler has to come up for air.', 'world');
    surface(c, out, k);
  }
}

function surface(c: Campaign, out: Out, k: Creature) {
  const b = battleOf(c);
  // Find a tile it can come up on: here, or the nearest free standable tile.
  let spot: Vec | null = null;
  for (let r = 0; r <= 3 && !spot; r++) {
    const ring: Vec[] = [];
    for (let y = k.pos.y - r; y <= k.pos.y + r; y++)
      for (let x = k.pos.x - r; x <= k.pos.x + r; x++) {
        const p = { x, y };
        if (chebyshev(p, k.pos) !== r || !inBounds(c.map, x, y)) continue;
        if (canStand(c.map, p) && !occupiedAt(b, p)) ring.push(p);
      }
    if (ring.length) spot = ring[int(c.rng, ring.length)];
  }
  if (!spot) return;
  k.pos = spot;
  k.burrowed = false;
  out.push({ t: 'surface', id: k.id, at: { ...spot } });
  out.log(`A rootcrawler breaks the surface.`, 'world');
  // For this one moment its underside shows, and whoever was waiting for it hits twice as hard.
  k.soft = true;
  for (const u of b.units) {
    const w = watchWeapon(c, u, k);
    if (!w) continue;
    watchShot(c, out, u, w, k);
    if (!k.alive) break;
  }
  k.soft = false;
}

// ---------------------------------------------------------------- Skimmers
//
// The rule: it picks the nearest colonist who stands alone (no one on a neighbouring tile), flies
// there and snatches; from the next turn on it flies for the nearest map edge with them. If no
// one is alone it claws at the nearest colonist instead. Blinded, it hangs where it is.

function actSkimmer(c: Campaign, out: Out, k: Creature) {
  const b = battleOf(c);
  if (k.blinded > 0) return;
  const opts: MoveOpts = { mover: 'flyer', blocked: new Set(), occupied: new Set([...unitTiles(b), ...creatureTiles(b, k.id)]) };
  if (k.carrying) {
    const who = nameOf(c, k.carrying);
    const edge = nearestEdge(c, k.pos);
    fly(c, out, k, edge, opts);
    if (!k.alive || !k.carrying) return;
    if (k.pos.x === 0 || k.pos.y === 0 || k.pos.x === c.map.w - 1 || k.pos.y === c.map.h - 1) takeAway(c, out, k);
    else out.log(`The skimmer carries ${who} toward the edge of the map. ${Math.max(1, Math.ceil(edgeDistance(c, k.pos) / creatureMobility(c, k)))} more and they are gone.`, 'world');
    return;
  }
  // Someone just dragged out gets a turn to do something about it.
  const standing = standingUnits(b).filter((u) => !u.dragged);
  const near = (list: UnitState[]) => [...list].sort((p, q) => dist(p.pos, k.pos) - dist(q.pos, k.pos))[0];
  const alone = near(standing.filter((u) => isAlone(b, u)));
  const prey = alone ?? near(standing);
  if (!prey) return;
  if (!adjacent(prey.pos, k.pos)) {
    const spot = landing(c, k.pos, prey.pos, opts.occupied);
    if (spot) fly(c, out, k, spot, opts);
  }
  if (!k.alive || !adjacent(prey.pos, k.pos)) return;
  if (prey === alone) {
    face(k, prey.pos);
    const { hit, roll } = rollPct(c.rng, SNATCH_CHANCE);
    out.push({ t: 'snatch', from: k.id, to: prey.colonistId, chance: SNATCH_CHANCE, roll, hit });
    const who = nameOf(c, prey.colonistId);
    if (!hit) return out.log(`A skimmer grabs for ${who} and misses. ${SNATCH_CHANCE}% — rolled ${roll}.`, 'world');
    k.carrying = prey.colonistId;
    b.lifted = true;
    prey.carriedBy = k.id;
    prey.overwatch = false;
    prey.actions = 0;
    prey.pos = { ...k.pos };
    out.log(`A skimmer has ${who}! ${SNATCH_CHANCE}% — rolled ${roll}. Hit its legs, or shoot it down, before it leaves the map.`, 'world');
    return;
  }
  // No one alone: it tries to make someone alone.
  const to = draggedTo(c, prey, k.pos);
  if (samePos(to, prey.pos)) return strike(c, out, k, prey, 'bite');
  const d = { x: Math.sign(k.pos.x - prey.pos.x), y: Math.sign(k.pos.y - prey.pos.y) };
  const taken = opts.occupied;
  taken.delete(key(prey.pos));
  taken.add(key(to));
  k.pos = landing(c, { x: to.x + d.x, y: to.y + d.y }, to, taken) ?? k.pos;
  prey.pos = to;
  prey.dragged = true;
  face(k, to);
  out.push({ t: 'drag', from: k.id, to: prey.colonistId, at: { ...to }, by: { ...k.pos } });
  out.log(`A skimmer drags ${nameOf(c, prey.colonistId)} out into the open${isAlone(b, prey) ? ', away from everyone' : ''}. Nothing solid stood between them.`, 'world');
}

/** Where a Skimmer comes down beside someone: the free tile nearest to where it comes from. */
function landing(c: Campaign, from: Vec, at: Vec, occupied: Set<number>): Vec | null {
  const spots: Vec[] = [];
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const p = { x: at.x + dx, y: at.y + dy };
      if ((dx || dy) && canHover(c.map, p) && !occupied.has(key(p))) spots.push(p);
    }
  spots.sort((p, q) => dist(p, from) - dist(q, from));
  return spots[0] ?? null;
}

/**
 * Where someone standing at `at` ends up when a Skimmer beside them, at `from`, takes hold: two
 * tiles its way, unless something solid, someone, water, or higher ground is on that side.
 */
export function draggedTo(c: Campaign, u: UnitState, from: Vec, at: Vec = u.pos): Vec {
  const b = battleOf(c);
  const d = { x: Math.sign(from.x - at.x), y: Math.sign(from.y - at.y) };
  let p = at;
  for (let i = 0; i < DRAG; i++) {
    const n = { x: p.x + d.x, y: p.y + d.y };
    if (!inBounds(c.map, n.x, n.y) || !canStand(c.map, n)) break;
    if (tileAt(c.map, n.x, n.y).elevation > tileAt(c.map, p.x, p.y).elevation) break;
    if (b.units.some((o) => o !== u && !o.carriedBy && samePos(o.pos, n)) || liveCreatures(b).some((k) => !k.burrowed && !samePos(k.pos, from) && samePos(k.pos, n))) break;
    p = n;
  }
  return { ...p };
}

/**
 * Whom a Skimmer coming from `from` would drag away from all the others, or null: it goes for the
 * nearest, and only if no one is alone already. `move` asks what it would be with someone elsewhere.
 */
export function draggedAlone(c: Campaign, from: Vec, move?: { id: string; pos: Vec }): UnitState | null {
  const b = battleOf(c);
  const mover = move && b.units.find((u) => u.colonistId === move.id);
  const was = mover?.pos;
  if (mover) mover.pos = move.pos;
  const standing = standingUnits(b);
  let found: UnitState | null = null;
  const prey = [...standing].sort((p, q) => dist(p.pos, from) - dist(q.pos, from))[0];
  if (prey && !standing.some((u) => isAlone(b, u))) {
    const spot = landing(c, from, prey.pos, new Set([...unitTiles(b), ...creatureTiles(b)]));
    const to = spot && draggedTo(c, prey, spot);
    if (to && !samePos(to, prey.pos) && isAlone(b, prey, to)) found = prey;
  }
  if (mover) mover.pos = was!;
  return found;
}

function edgeDistance(c: Campaign, p: Vec): number {
  return Math.min(p.x, p.y, c.map.w - 1 - p.x, c.map.h - 1 - p.y);
}

/** The map edge straight ahead by the shortest way (ties: west, north, east, south). */
function nearestEdge(c: Campaign, p: Vec): Vec {
  const d = edgeDistance(c, p);
  if (p.x === d) return { x: 0, y: p.y };
  if (p.y === d) return { x: p.x, y: 0 };
  if (c.map.w - 1 - p.x === d) return { x: c.map.w - 1, y: p.y };
  return { x: p.x, y: c.map.h - 1 };
}

/** Fly toward a tile, over anything, as far as this turn's speed goes. */
function fly(c: Campaign, out: Out, k: Creature, to: Vec, opts: MoveOpts) {
  const path = pathTo(reach(c.map, k.pos, 400, opts), to);
  if (path.length > 1) walk(c, out, k, path, creatureMobility(c, k), opts);
}

/** Over the edge: the colonist is gone, but not known to be dead. */
function takeAway(c: Campaign, out: Out, k: Creature) {
  const b = battleOf(c);
  const u = b.units.find((x) => x.colonistId === k.carrying);
  k.alive = false;
  k.gone = true;
  k.carrying = null;
  if (u) {
    const col = colonistOf(c, u.colonistId);
    col.status = 'taken';
    b.units = b.units.filter((x) => x !== u);
    b.taken.push(col.id);
    out.push({ t: 'taken', id: col.id, by: k.id });
    out.log(`${col.name} is gone. Taken, not dead: no one saw a body.`, 'world');
  }
  out.push({ t: 'leave', id: k.id });
}

// ---------------------------------------------------------------- Sporecasters
//
// The rule: it backs away from anyone within 5 tiles, walks up until someone is within 10, and
// every other turn throws a cloud at the colonist with the most others standing around them.

function actSporecaster(c: Campaign, out: Out, k: Creature) {
  const b = battleOf(c);
  const standing = standingUnits(b);
  if (!standing.length) return;
  const nearest = (p: Vec) => Math.min(...standing.map((u) => dist(u.pos, p)));
  const opts: MoveOpts = { mover: 'creature', blocked: unitTiles(b), occupied: creatureTiles(b, k.id), climbers: has(c, 'climbers') };
  const d = nearest(k.pos);
  if (d < SPORE_SHY || d > SPORE_RANGE) {
    const r = reach(c.map, k.pos, d < SPORE_SHY ? creatureMobility(c, k) : 400, opts);
    let best: Vec | null = null;
    let score = d < SPORE_SHY ? d : Infinity;
    for (const p of destinations(c.map, r, opts)) {
      const far = nearest(p);
      if (d < SPORE_SHY ? far > score : far <= SPORE_RANGE && r.cost.get(key(p))! < score) {
        best = p;
        score = d < SPORE_SHY ? far : r.cost.get(key(p))!;
      }
    }
    if (best) walk(c, out, k, pathTo(r, best), creatureMobility(c, k), opts);
    if (!k.alive) return;
  }
  if (k.spent) {
    k.spent = false;
    return;
  }
  const count = (p: Vec) => standing.filter((u) => chebyshev(u.pos, p) <= 1).length;
  const at = standing
    .filter((u) => dist(u.pos, k.pos) <= SPORE_RANGE && !inCloud(b, u.pos))
    .sort((p, q) => count(q.pos) - count(p.pos) || dist(p.pos, k.pos) - dist(q.pos, k.pos))[0];
  if (!at) return;
  k.spent = true;
  face(k, at.pos);
  const n = count(at.pos);
  b.clouds.push({ at: { ...at.pos }, turns: SPORE_TURNS });
  out.push({ t: 'cast', from: k.id, at: { ...at.pos } });
  out.log(`A sporecaster throws a cloud over ${nameOf(c, at.colonistId)}${n > 1 ? ` and ${n - 1} more standing close` : ''}. Step out of it before you end your turn.`, 'world');
}

// ---------------------------------------------------------------- the Walking Hill
//
// The rule: straight for the beacon, two tiles a turn. It crushes what it steps on, slams the
// ground around its feet, and pounds a building that stands in its way. Where it will step, and
// what the slam will reach, is shown before the player's turn (hillDanger).

const HILL_REACH = 2; // from its middle: its own three tiles, and one more all round

function hillStart(c: Campaign, at: Vec): Vec {
  return { x: Math.max(1, Math.min(c.map.w - 2, at.x)), y: Math.max(1, Math.min(c.map.h - 2, at.y)) };
}

/** The first building a body with its middle at `p` would touch or overlap. */
function hillMeets(c: Campaign, p: Vec, stands = (x: Building) => !x.destroyed): Building | null {
  return c.buildings.find((x) => stands(x) && p.x >= x.pos.x - HILL_REACH && p.x <= x.pos.x + x.size - 1 + HILL_REACH && p.y >= x.pos.y - HILL_REACH && p.y <= x.pos.y + x.size - 1 + HILL_REACH) ?? null;
}

function planHill(c: Campaign, k: Creature) {
  const b = battleOf(c);
  const goal = b.intent.kind === 'building' ? c.buildings.find((x) => x.id === (b.intent as { buildingId: string }).buildingId) : null;
  k.next = hillStep(c, k, k.pos, goal ?? null);
}

/** One turn's walk of the Hill from `from`, up to the first building it meets. */
function hillStep(c: Campaign, k: Creature, from: Vec, goal: Building | null, stands?: (x: Building) => boolean): Vec {
  const to = goal ? { x: goal.pos.x + (goal.size - 1) / 2, y: goal.pos.y + (goal.size - 1) / 2 } : CENTER;
  let p = { ...from };
  for (let i = 0; i < creatureMobility(c, k); i++) {
    if (hillMeets(c, p, stands)) break;
    p = hillStart(c, { x: p.x + Math.sign(Math.round(to.x) - p.x), y: p.y + Math.sign(Math.round(to.y) - p.y) });
  }
  return p;
}

/** The tiles where ending the player's turn hurts: where the Hill steps, and what its slam reaches. */
export function hillDanger(c: Campaign): Vec[] {
  const out: Vec[] = [];
  for (const k of c.battle ? liveCreatures(c.battle) : []) {
    if (k.species !== 'hill' || !k.next || k.kneeling) continue;
    const reachN = k.blinded > 0 ? 1 : HILL_REACH;
    for (let y = k.next.y - reachN; y <= k.next.y + reachN; y++) for (let x = k.next.x - reachN; x <= k.next.x + reachN; x++) if (inBounds(c.map, x, y)) out.push({ x, y });
  }
  return out;
}

function actHill(c: Campaign, out: Out, k: Creature) {
  const b = battleOf(c);
  if (k.kneeling) {
    k.kneeling = false;
    planHill(c, k);
    out.push({ t: 'rise', id: k.id });
    out.log('The Walking Hill gets up again. Its heart closes.', 'world');
    return;
  }
  const danger = hillDanger(c);
  const to = k.next ?? { ...k.pos };
  // It is hard to miss: everyone on Overwatch gets their shot as it moves.
  for (const u of b.units) {
    const w = watchWeapon(c, u, k);
    if (!w) continue;
    watchShot(c, out, u, w, k);
    if (!k.alive || k.kneeling) return;
  }
  if (!samePos(to, k.pos)) {
    face(k, to);
    const from = { ...k.pos };
    k.pos = { ...to };
    out.push({ t: 'move', id: k.id, path: [from, { ...to }] });
    for (const p of bodyTiles(k)) {
      const t = tileAt(c.map, p.x, p.y);
      if (t.structure || t.base === 'tree') t.rubble = true;
      t.structure = null;
      t.growth = false;
      if (t.base === 'tree') t.base = 'ground';
    }
    out.push({ t: 'terrain' });
  }
  out.push({ t: 'slam', id: k.id, tiles: danger });
  for (const u of [...standingUnits(b)]) {
    if (!danger.some((p) => samePos(p, u.pos))) continue;
    out.log(`${nameOf(c, u.colonistId)} is under it when it comes down: ${SPECIES.hill.attackDamage + (has(c, 'lunge') ? 1 : 0)} damage.`, 'world');
    out.cause = 'hill';
    damageUnit(c, out, u, SPECIES.hill.attackDamage + (has(c, 'lunge') ? 1 : 0));
  }
  // Whoever was standing where it stands now is thrown clear.
  const under = new Set(bodyTiles(k).map(key));
  b.snares = b.snares?.filter((s) => !under.has(key(s.at)));
  for (const u of b.units) {
    if (u.carriedBy || !under.has(key(u.pos))) continue;
    u.pos = freeTileNear(c, [u.pos], false) ?? u.pos;
    out.push({ t: 'shove', id: u.colonistId, to: { ...u.pos } });
  }
  for (const o of liveCreatures(b)) {
    if (o === k || o.burrowed || !under.has(key(o.pos))) continue;
    o.pos = freeTileNear(c, [o.pos], false) ?? o.pos;
    out.push({ t: 'shove', id: o.id, to: { ...o.pos } });
  }
  const bld = hillMeets(c, k.pos);
  if (bld) gnaw(c, out, k, bld, b.intent.kind === 'building' && b.intent.buildingId === bld.id ? SPECIES.hill.gnaw : HILL_CLEARS, 'pounds');
  planHill(c, k);
}

// ---------------------------------------------------------------- what is coming, worked out for the player

/** What can reach a colonist in the world's next turn, if everything hits. */
export interface Coming {
  id: string;
  by: string[];
  damage: number;
}

/**
 * Which walking creatures bite whom when the player ends the turn as things stand, worked out with the same
 * steps they will take. `move` asks what it would be with one colonist somewhere else. Overwatch, a miss, or
 * someone going down earlier can only make it less, or send the last of them to someone else.
 */
export function comingBites(c: Campaign, move?: { id: string; pos: Vec }): Coming[] {
  const b = battleOf(c);
  const walkers = liveCreatures(b).filter((k) => !k.burrowed && !k.stunned && !k.run && !k.blinded && (k.species === 'grazer' || k.species === 'thornback') && !(k.burning && k.hp <= 1));
  if (!walkers.length) return [];
  const mover = move && b.units.find((u) => u.colonistId === move.id);
  const was = mover?.pos;
  if (mover) mover.pos = move.pos;
  const from = walkers.map((k) => k.pos);
  const found = new Map<string, Coming>();
  for (const k of walkers) {
    const sp = SPECIES[k.species];
    // No one near enough to be reached, whichever way it goes.
    if (!standingUnits(b).some((u) => chebyshev(u.pos, k.pos) <= creatureMobility(c, k) + 1)) continue;
    const target = targetFor(c, k);
    const bld = target.building && !target.building.destroyed ? target.building : null;
    const beside = () => standingUnits(b).filter((u) => adjacent(u.pos, k.pos)).sort((p, q) => (p === target.unit ? -1 : q === target.unit ? 1 : 0))[0];
    if (bld && touchesBuilding(k.pos, bld)) continue;
    let hit = sp.breaks ? undefined : beside();
    if (!hit) {
      if (sp.breaks && bld && !k.lame && !k.held && runFrom(c, k.pos, bld)) continue;
      const way = wayTo(c, k, target);
      if (way) k.pos = { ...way.path[stopOn(c, way.path, creatureMobility(c, k), way.opts).stopAt] };
      if (bld && touchesBuilding(k.pos, bld)) continue;
      hit = beside();
    }
    if (!hit) continue;
    const one = found.get(hit.colonistId) ?? { id: hit.colonistId, by: [], damage: 0 };
    one.by.push(k.id);
    one.damage += sp.attackDamage + (has(c, 'lunge') ? 1 : 0);
    found.set(hit.colonistId, one);
  }
  walkers.forEach((k, i) => (k.pos = from[i]));
  if (mover) mover.pos = was!;
  return [...found.values()];
}

export interface HillRace {
  /** The turn at whose end the Hill first strikes the beacon, and the one at whose end it falls. */
  strikes: number;
  falls: number;
  /** What it stops to break on its way, and for how many turns. */
  stops: { building: string; turns: number }[];
  /** What the others take off the beacon every turn from now on: those who are at it, or get there this turn. */
  others: number;
}

/** What Grazers and Thornbacks will bite off this building in the world's next turn, and in each one after it if they are let. */
function biters(c: Campaign, bld: Building): number {
  const b = battleOf(c);
  let sum = 0;
  for (const k of liveCreatures(b)) {
    if ((k.species !== 'grazer' && k.species !== 'thornback') || k.burrowed || k.blinded || k.run || (k.burning && k.hp <= 1)) continue;
    const target = targetFor(c, k);
    if (target.building !== bld) continue;
    let at = k.pos;
    if (!touchesBuilding(at, bld)) {
      if (k.stunned || chebyshev(at, bld.pos) > creatureMobility(c, k) + 2) continue;
      if (SPECIES[k.species].breaks && !k.lame && !k.held && runFrom(c, at, bld)) continue;
      const way = wayTo(c, k, target);
      if (way) at = way.path[stopOn(c, way.path, creatureMobility(c, k), way.opts).stopAt];
    }
    if (touchesBuilding(at, bld)) sum += SPECIES[k.species].gnaw;
  }
  return sum;
}

/**
 * The Hill's way to the beacon if no one does anything about it: when it gets there, and when the beacon falls.
 * Counted with it is whoever bites the beacon by then already; not those who are still on their way, and no run-ups.
 */
export function hillRace(c: Campaign): HillRace | null {
  const b = c.battle;
  if (!b || b.goal.kind !== 'ship' || b.intent.kind !== 'building') return null;
  const k = liveCreatures(b).find((x) => x.species === 'hill');
  const goal = c.buildings.find((x) => x.id === (b.intent as { buildingId: string }).buildingId);
  if (!k || !goal || goal.destroyed) return null;
  const hp = new Map(c.buildings.filter((x) => !x.destroyed).map((x) => [x.id, x.hp]));
  const now = b.turn;
  const stops: HillRace['stops'] = [];
  let strikes = 0;
  let falls = 0;
  let p = { ...k.pos };
  const others = biters(c, goal);
  for (let i = 0; i < 40 && !falls; i++) {
    b.turn = now + i;
    hp.set(goal.id, hp.get(goal.id)! - others);
    if (hp.get(goal.id)! <= 0) falls = now + i;
    if (falls || (i === 0 && k.kneeling)) continue;
    p = i === 0 && k.next ? { ...k.next } : hillStep(c, k, p, goal, (x) => (hp.get(x.id) ?? 0) > 0);
    const met = hillMeets(c, p, (x) => (hp.get(x.id) ?? 0) > 0);
    if (!met) continue;
    hp.set(met.id, hp.get(met.id)! - (met.id === goal.id ? SPECIES.hill.gnaw : HILL_CLEARS));
    if (met.id !== goal.id) {
      const s = stops.find((x) => x.building === met.id);
      if (s) s.turns += 1;
      else stops.push({ building: met.id, turns: 1 });
      continue;
    }
    strikes ||= now + i;
    if (hp.get(met.id)! <= 0) falls = now + i;
  }
  b.turn = now;
  return falls ? { strikes: strikes || falls + 1, falls, stops, others } : null;
}

// ---------------------------------------------------------------- player: carrying

/** What a colonist can pick up: someone who is down, or the beacon. */
export type Load = { kind: 'person'; id: string } | { kind: 'beacon' };

/** What this colonist stands next to and could carry. */
export function loads(c: Campaign, id: string): Load[] {
  const b = battleOf(c);
  const u = unitOf(b, id);
  const out: Load[] = b.units.filter((x) => x !== u && x.downed && !x.carriedBy && adjacent(x.pos, u.pos)).map((x) => ({ kind: 'person', id: x.colonistId }));
  const beacon = beaconOf(c);
  if (beacon && b.goal.kind === 'ship' && touchesBuilding(u.pos, beacon)) out.push({ kind: 'beacon' });
  return out;
}

export function beaconOf(c: Campaign): Building | null {
  return c.buildings.find((x) => x.kind === 'beacon' && !x.destroyed) ?? null;
}

/** Why this colonist cannot carry this right now, or null if they can. */
export function carryProblem(c: Campaign, id: string, what: Load): string | null {
  const b = battleOf(c);
  const u = unitOf(b, id);
  const who = nameOf(c, id);
  if (u.downed) return `${who} is down.`;
  if (u.carriedBy) return CARRIED(who);
  if (b.phase !== 'player' || u.actions < 2) return `Carrying takes both actions, and ${who} has ${u.actions ? 'only one' : 'none'} left.`;
  if (what.kind === 'person') return loads(c, id).some((x) => x.kind === 'person' && x.id === what.id) ? null : `${who} has to stand next to whoever is down.`;
  const beacon = beaconOf(c);
  if (!beacon || b.goal.kind !== 'ship') return 'There is no beacon to carry.';
  if (b.ship) return 'The ship is tied to the beacon now. It stays where it is.';
  if (!touchesBuilding(u.pos, beacon)) return `${who} has to stand next to the beacon.`;
  if (beacon.hp <= CARRY_WEAR) return `The beacon would not survive it: every move costs it ${CARRY_WEAR} health.`;
  return null;
}

/** Where a load can go: for a person, the tiles the carrier can walk to; for the beacon, its new corner, and who stands where. */
export function carrySpots(c: Campaign, id: string, what: Load): { at: Vec; stand: Vec }[] {
  if (carryProblem(c, id, what)) return [];
  const b = battleOf(c);
  const u = unitOf(b, id);
  if (what.kind === 'person') return moveRange(c, id).walk.map((p) => ({ at: p, stand: p }));
  const beacon = beaconOf(c)!;
  return lifted(c, beacon, () => {
    const opts = colonistMoveOpts(b);
    const r = reach(c.map, u.pos, unitStats(colonistOf(c, id)).mobility, opts);
    const stands = destinations(c.map, r, opts).concat([{ ...u.pos }]);
    const full = new Set([...opts.occupied, ...opts.blocked]);
    full.delete(key(u.pos));
    const out: { at: Vec; stand: Vec }[] = [];
    for (const at of areaTiles(c, beacon.pos, 9)) {
      if (samePos(at, beacon.pos) || !canPlaceBuilding(c.map, at, beacon.size)) continue;
      const there = { ...beacon, pos: at };
      const tiles = buildingTiles(there);
      if (tiles.some((p) => full.has(key(p)))) continue;
      let stand: Vec | null = null;
      for (const p of stands) if (touchesBuilding(p, there) && !tiles.some((q) => samePos(p, q)) && (!stand || (r.cost.get(key(p)) ?? 0) < (r.cost.get(key(stand)) ?? 0))) stand = p;
      if (stand) out.push({ at, stand });
    }
    return out;
  });
}

/** The Hill's race for the beacon as it would be with the beacon carried to `at`. */
export function raceIfCarried(c: Campaign, at: Vec): HillRace | null {
  const beacon = beaconOf(c);
  const hill = c.battle && liveCreatures(c.battle).find((k) => k.species === 'hill');
  if (!beacon || !hill) return null;
  const was = { pos: beacon.pos, hp: beacon.hp, next: hill.next };
  beacon.pos = { ...at };
  beacon.hp -= CARRY_WEAR;
  if (!hill.kneeling) hill.next = null;
  const race = hillRace(c);
  beacon.pos = was.pos;
  beacon.hp = was.hp;
  hill.next = was.next;
  return race;
}

/** Do something with the beacon off the map. */
function lifted<T>(c: Campaign, beacon: Building, what: () => T): T {
  for (const p of buildingTiles(beacon)) tileAt(c.map, p.x, p.y).buildingId = null;
  try {
    return what();
  } finally {
    for (const p of buildingTiles(beacon)) tileAt(c.map, p.x, p.y).buildingId = beacon.id;
  }
}

/** Pick someone or something up, walk as far as one action goes, and set them down: both actions, all in one go. */
export function carry(c: Campaign, id: string, what: Load, to: Vec): BattleEvent[] | null {
  const spot = carrySpots(c, id, what).find((s) => samePos(s.at, to));
  if (!spot) return null;
  const b = battleOf(c);
  const u = unitOf(b, id);
  const out = new Out(b);
  const walk = () => pathTo(reach(c.map, u.pos, unitStats(colonistOf(c, id)).mobility, colonistMoveOpts(b, colonistOf(c, id))), spot.stand);
  const beacon = beaconOf(c);
  const path = what.kind === 'beacon' ? lifted(c, beacon!, walk) : walk();
  u.actions = 0;
  u.moved = true;
  makeNoise(u, NOISE.run);
  if (what.kind === 'person') {
    const t = unitOf(b, what.id);
    // They are set down one step behind whoever carries them.
    const behind = path.length > 1 ? path[path.length - 2] : u.pos;
    u.pos = { ...spot.stand };
    t.pos = canStand(c.map, behind) && !occupiedAt(b, behind) ? { ...behind } : (freeTileNear(c, [spot.stand], false) ?? t.pos);
    out.push({ t: 'carry', from: id, what: what.id, path, at: { ...t.pos } });
    out.log(`${nameOf(c, id)} carries ${nameOf(c, what.id)}.`, 'colony');
    return out.events;
  }
  u.pos = { ...spot.stand };
  for (const p of buildingTiles(beacon!)) tileAt(c.map, p.x, p.y).buildingId = null;
  beacon!.pos = { ...spot.at };
  placeBuilding(c.map, beacon!);
  beacon!.hp -= CARRY_WEAR;
  out.cause = 'move';
  out.note({ building: beacon!.id, amount: CARRY_WEAR });
  b.carries = (b.carries ?? 0) + 1;
  if ('until' in b.goal) b.goal.until += CARRY_DELAY;
  out.push({ t: 'carry', from: id, what: beacon!.id, path, at: { ...spot.at } });
  out.push({ t: 'terrain' });
  // The Hill sees where the light goes, and turns.
  for (const k of liveCreatures(b)) if (k.species === 'hill' && !k.kneeling) planHill(c, k);
  out.log(`${nameOf(c, id)} carries the beacon somewhere else. The ship has to find it again: it lands a turn later.`, 'colony');
  return out.events;
}

// ---------------------------------------------------------------- player: going home

/** Why this colonist cannot go on board right now, or null if they can. */
export function boardProblem(c: Campaign, id: string): string | null {
  const b = battleOf(c);
  const u = unitOf(b, id);
  const who = nameOf(c, id);
  if (!b.ship) return b.goal.kind === 'ship' ? `The ship is not down yet: it lands at the end of turn ${b.goal.until}.` : 'There is no ship.';
  if (u.downed) return `${who} is down. Someone next to ${who} can take them along.`;
  if (u.carriedBy) return CARRIED(who);
  if (b.phase !== 'player' || u.actions < 1) return `${who} has no actions left this turn.`;
  const beacon = beaconOf(c);
  if (!beacon || !touchesBuilding(u.pos, beacon)) return `${who} has to stand next to the beacon: the ladder comes down there.`;
  return null;
}

/** Up the ladder, with whoever lies right beside them. Once everyone is on board, the ship takes off. */
export function board(c: Campaign, id: string): BattleEvent[] | null {
  if (boardProblem(c, id)) return null;
  const b = battleOf(c);
  const out = new Out(b);
  const u = unitOf(b, id);
  const along = b.units.find((x) => x.downed && !x.carriedBy && adjacent(x.pos, u.pos));
  for (const x of along ? [along, u] : [u]) {
    x.actions = 0;
    x.overwatch = false;
    b.units = b.units.filter((y) => y !== x);
    b.ship!.aboard.push(x);
    out.push({ t: 'boarded', id: x.colonistId });
  }
  out.log(along ? `${nameOf(c, id)} is on board, with ${nameOf(c, along.colonistId)}.` : `${nameOf(c, id)} is on board.`, 'colony');
  checkEnd(c, out);
  return out.events;
}

/** Why the squad cannot give up the nest and stay inside, or null if it can. */
export function turnBackProblem(c: Campaign): string | null {
  const b = battleOf(c);
  if (b.goal.kind !== 'nest' || !b.nest || b.nest.hp <= 0) return 'There is no nest to turn back from.';
  if (b.phase !== 'player') return 'Wait: the world is moving.';
  // Giving up is for when it goes badly, not a way round the mission.
  if (b.nest.hp >= b.nest.maxHp && b.units.length >= b.startCount && !b.units.some((u) => u.everDowned)) return 'Not yet: no one is hurt badly, and the nest has not burned once. Go and try.';
  const out = b.units.filter((u) => !inColony(u.pos));
  if (!out.length) return null;
  const names = listNames(out.map((u) => nameOf(c, u.colonistId)));
  return `Everyone has to be back inside the dashed line first. Still outside: ${names}.`;
}

/** Give the nest up: the mission is lost and the ship comes later, but everyone inside lives. */
export function turnBack(c: Campaign): BattleEvent[] | null {
  if (turnBackProblem(c)) return null;
  const b = battleOf(c);
  const out = new Out(b);
  b.turnedBack = true;
  clearNest(c, false);
  out.push({ t: 'nestgone', burned: false });
  out.push({ t: 'terrain' });
  finish(c, out, 'intent_reached');
  return out.events;
}

// ---------------------------------------------------------------- ending

function checkEnd(c: Campaign, out: Out): boolean {
  const b = battleOf(c);
  if (b.outcome) return true;
  // The ship is down: it leaves when everyone who can is on board, or when the beacon that holds it falls.
  if (b.ship) {
    if (!b.units.length || (b.ship.aboard.length && (!standingUnits(b).length || !beaconOf(c)))) return finish(c, out, 'held');
  }
  // Everyone left is in the air: the Skimmers have what they came for, and that is half of you, not all (see finish).
  if (standingUnits(b).length === 0) return finish(c, out, b.goal.kind === 'people' && b.units.some((u) => u.carriedBy) ? 'intent_reached' : 'fallen');
  if (b.goal.kind === 'nest') return b.nest && b.nest.hp <= 0 ? finish(c, out, 'held') : false;
  if (b.intent.kind === 'building') {
    const bid = b.intent.buildingId;
    const bld = c.buildings.find((x) => x.id === bid);
    if (bld?.destroyed) return finish(c, out, 'intent_reached');
  } else {
    // Hunting the colonists: reached once half of those who started the attack are down, dead or gone.
    // Someone in a Skimmer's claws is not lost yet.
    const lost = b.startCount - b.units.filter((u) => !u.downed).length;
    if (lost > 0 && lost >= Math.ceil(b.startCount / 2)) return finish(c, out, 'intent_reached');
  }
  // Bring the Hill down, and the rest of them have nothing left to follow.
  if (b.goal.kind === 'ship' && b.creatures.some((k) => k.species === 'hill' && !k.alive)) return finish(c, out, 'held');
  const pending = b.waves.some((w) => !w.arrived);
  if (!pending && liveCreatures(b).length === 0) return finish(c, out, 'held');
  return false;
}

function finish(c: Campaign, out: Out, outcome: NonNullable<Battle['outcome']>): true {
  const b = battleOf(c);
  b.outcome = outcome;
  // Whoever is still in the air: dropped if the creatures broke off, gone if they won. When they came for
  // the people, they win by getting half: those nearest the edge, up to that number. The rest are dropped.
  const lost = () => b.startCount - b.units.filter((u) => !u.downed).length;
  const enough = b.goal.kind === 'people' ? Math.ceil(b.startCount / 2) : Infinity;
  for (const k of liveCreatures(b).filter((x) => x.carrying).sort((p, q) => edgeDistance(c, p.pos) - edgeDistance(c, q.pos))) {
    if (outcome === 'held' || outcome === 'withdrew' || lost() >= enough) letGo(c, out, k);
    else takeAway(c, out, k);
  }
  b.phase = 'over';
  const hillDown = b.creatures.some((k) => k.species === 'hill' && !k.alive);
  const won = outcome === 'held' || outcome === 'withdrew';
  let left: UnitState[] = [];
  if (b.goal.kind === 'ship' && won) {
    // With the Hill down there is all the time in the world: everyone walks on board.
    if (hillDown && !b.ship) out.push({ t: 'ship' });
    b.ship ??= { aboard: [] };
    if (hillDown || outcome === 'withdrew') {
      for (const u of b.units) out.push({ t: 'boarded', id: u.colonistId });
      b.ship.aboard.push(...b.units);
    } else left = b.units;
    b.units = [];
    for (const u of left) colonistOf(c, u.colonistId).status = 'left';
    b.left = left.map((u) => u.colonistId);
    out.push({ t: 'liftoff', left: b.left });
  }
  const special =
    b.turnedBack ? 'They turn back, and bar the way in. That night the nest bursts, far out, and the sky turns purple.'
    : outcome === 'held' && b.goal.kind === 'sunrise' && liveCreatures(b).length ? 'The sun comes up. They stop where they stand, turn, and walk away.'
    : outcome === 'held' && b.goal.kind === 'nest' ? 'The nest is ash. What was guarding it scatters.'
    : outcome === 'held' && b.goal.kind === 'ship' ? (hillDown ? 'With the hill down, the rest of them scatter. The ship comes down through the clouds, and everyone goes on board.' : left.length ? `The ship lifts off. ${listNames(left.map((u) => nameOf(c, u.colonistId)))} ${left.length > 1 ? 'are' : 'is'} still down there, looking up.` : 'The ship lifts off with everyone on board. The hill stops, and looks up.')
    : outcome === 'intent_reached' && b.goal.kind === 'nest' ? 'The nest bursts. Spores roll over everything.'
    : outcome === 'intent_reached' && b.goal.kind === 'people' ? 'They have what they came for. The rest fly off.'
    : outcome === 'intent_reached' && b.goal.kind === 'ship' ? (b.ship ? 'The beacon falls, and the ship has to go. It lifts off without you.' : 'The beacon goes dark. High above, the ship turns away.')
    : null;
  const text = special ?? {
    held: 'The last of them is dead. It is quiet.',
    withdrew: 'They pull back into the growth.',
    intent_reached: 'They got what they came for. The rest pull back.',
    fallen: 'No one is left standing.',
  }[outcome];
  out.log(text, outcome === 'held' || outcome === 'withdrew' ? 'colony' : 'world');
  out.push({ t: 'end', outcome });
  return true;
}
