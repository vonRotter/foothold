import type { Rng } from './rng';

export interface Vec {
  x: number;
  y: number;
}

// ---------------------------------------------------------------- map

export type Base = 'ground' | 'sand' | 'rock' | 'tree' | 'pad' | 'water' | 'ford';
/** Walls are built by the colony; crates came down with the landing and act like low walls. */
export type StructureKind = 'lowwall' | 'wall' | 'crate';
export type CoverLevel = 0 | 1 | 2; // none, half, full

export interface Structure {
  kind: StructureKind;
  /** Turns of growth contact; at 2 a wall loses one cover level (growth eats cover). */
  overgrowth: number;
}

export interface Tile {
  base: Base;
  elevation: number; // 0..3; a step of 2 or more is a cliff
  structure: Structure | null;
  buildingId: string | null;
  /** Thorn mat grown by the world. Half cover, blocks sight, slows colonists. */
  growth: boolean;
  /** Burned ground. Growth will not return here for the rest of the campaign. */
  burned: boolean;
  /** Rubble left by a destroyed building or wall. Cosmetic + half cover. */
  rubble: boolean;
}

export interface GameMap {
  w: number;
  h: number;
  tiles: Tile[];
  approaches: Approach[];
}

export type ApproachId = 'ravine' | 'ridge' | 'forest' | 'ford' | 'north' | 'east' | 'south' | 'west';

/** Where the colony has landed (sites.ts). */
export type SiteId = 'valley' | 'island' | 'thicket';

export interface Approach {
  id: ApproachId;
  name: string;
  /** Tiles creatures spawn on. */
  entry: Vec[];
}

// ---------------------------------------------------------------- buildings

export type BuildingKind = 'habitat' | 'lab' | 'infirmary' | 'workshop' | 'beacon';

export interface Building {
  id: string;
  kind: BuildingKind;
  pos: Vec; // top-left corner
  size: number;
  hp: number;
  maxHp: number;
  destroyed: boolean;
  /** Number of attacks fought before it was dropped (0 = before the first attack, or on landing). */
  droppedAfter: number;
}

// ---------------------------------------------------------------- colonists

export type RoleId = 'rifleman' | 'marksman' | 'engineer' | 'xenobiologist' | 'breacher' | 'pathfinder' | 'medic' | 'signaller';
export type ScarId = 'lost_eye' | 'shattered_knee' | 'tremor' | 'burned_lungs' | 'nerve_damage' | 'shell_shock';

export type WeaponCategory = 'ballistic' | 'fire' | 'explosive' | 'blade';
export type BodyPart = 'legs' | 'torso' | 'head' | 'sense';
export type PositionBucket = 'high_ground' | 'cover' | 'close' | 'long';
export type TimeBucket = 'early' | 'late';

export type WeaponId = 'rifle' | 'longrifle' | 'pistol' | 'shotgun' | 'carbine' | 'grenade' | 'flamer' | 'knife';

export interface Colonist {
  id: string;
  name: string;
  role: RoleId;
  hp: number;
  maxHp: number;
  scars: ScarId[];
  downings: number;
  /** `taken`: carried off by a Skimmer. Not dead: burning the nest in mission 5 brings them back. */
  /** `left`: still at the landing site when the ship took off without them. */
  status: 'active' | 'dead' | 'taken' | 'left';
  /** Two scars of the same kind: may never fight again. Still on the map. */
  retired: boolean;
  /** Training progress toward a new role (days). */
  training: { role: RoleId; days: number } | null;
  portraitSeed: number;
  /** What this colonist has learned: one choice after each mission survived. */
  perks?: PerkId[];
}

export type PerkId =
  | 'double_watch'
  | 'grenadier'
  | 'fire_move'
  | 'steady_aim'
  | 'fuel'
  | 'patch'
  | 'medic'
  | 'point_out'
  | 'both_barrels'
  | 'hard_push'
  | 'long_line'
  | 'ambush'
  | 'full_bag'
  | 'throw_kit'
  | 'quick_call'
  | 'long_ears'
  | 'tough'
  | 'swift';

/** A choice waiting to be made after a mission. `colonistId` null: it is for everyone. */
export interface PerkOffer {
  colonistId: string | null;
  options: [PerkId, PerkId];
  /** Earned with a dare: two different colonists' second lessons. Each goes to `to[i]`. */
  to?: [string, string];
}

/** Something harder, taken on by choice before a mission (dares.ts). */
export type DareId = 'heads' | 'watch' | 'blast' | 'unhurt' | 'whole' | 'pack' | 'everyone' | 'herd' | 'grounded' | 'choir' | 'quick' | 'giant' | 'aboard';

// ---------------------------------------------------------------- creatures

export type SpeciesId = 'grazer' | 'rootcrawler' | 'thornback' | 'skimmer' | 'sporecaster' | 'hill';

export type AdaptationId =
  | 'resist_ballistic'
  | 'resist_fire'
  | 'resist_explosive'
  | 'barbed_hide'
  | 'leg_plates'
  | 'torso_plates'
  | 'sunken_head'
  | 'hooded_senses'
  | 'climbers'
  | 'hooked_limbs'
  | 'lunge'
  | 'mottled_skin'
  | 'staggered'
  | 'surge';

export type KillCategory = 'weapon' | 'part' | 'position' | 'time';

export interface KillRecord {
  attack: number;
  species: SpeciesId;
  weapon: WeaponCategory;
  part: BodyPart | null; // null for area weapons
  position: PositionBucket;
  time: TimeBucket;
  by: string; // colonist id
  /** Shot on Overwatch. */
  watch?: boolean;
}

export interface Adaptation {
  id: AdaptationId;
  category: KillCategory;
  value: string;
  /** Attack after which it was pushed. */
  after: number;
}

// ---------------------------------------------------------------- battle

export type Intent =
  | { kind: 'building'; buildingId: string; reason: string }
  | { kind: 'colonists'; reason: string };

export interface Creature {
  id: string;
  species: SpeciesId;
  pos: Vec;
  hp: number;
  maxHp: number;
  burrowed: boolean;
  slowed: boolean;
  /** Enemy turns left blinded. A blind creature wanders and only strikes what is next to it. */
  blinded: number;
  burning: { turns: number; source: KillSource } | null;
  /** Turn on which its wave arrives. */
  arrivesOn: number;
  arrived: boolean;
  alive: boolean;
  /** The way it looks: the way it last walked. Matters for Thornbacks (armoured in front). */
  facing?: Vec;
  /** Skimmers: the colonist it is carrying off. */
  carrying?: string | null;
  /** Left the map alive. */
  gone?: boolean;
  /** Sporecasters: it cast last turn, and has to fill up again. */
  spent?: boolean;
  /** Pointed out by a colonist this turn: easier to hit, and armour does not help it. */
  marked?: boolean;
  /** The Walking Hill: damage to its legs since it last knelt. */
  legHurt?: number;
  /** The Walking Hill: down on its knees, heart open, until the world has moved. */
  kneeling?: boolean;
  /** A Rootcrawler in the moment it breaks the surface: shots from Overwatch find its underside. */
  soft?: boolean;
  /** A Rootcrawler: enemy turns it can still stay underground before it has to come up for air. */
  air?: number;
  /** A Rootcrawler that has come up: the colonist whose noise it followed. */
  hunts?: string | null;
  /** A Thornback about to run: the tiles of its run, up to the building. Shown to the player. */
  run?: Vec[] | null;
  /** A shout has turned its run: who shouted, and the rock, cliff or building it will end against, if any. */
  lured?: { by: string; into: Vec | null } | null;
  /** A Thornback whose run a hit in the legs has broken: it does not try again. */
  lame?: boolean;
  /** A Thornback that ran into a wall: it loses its next turn, and its plates hang open until then. */
  stunned?: boolean;
  /** Caught in a snare: it cannot walk until its next turn is over. It still strikes whoever is next to it. */
  held?: boolean;
  /** The Walking Hill: where its middle will stand after its next step. Shown to the player. */
  next?: Vec | null;
}

export interface KillSource {
  colonistId: string;
  weapon: WeaponCategory;
  part: BodyPart | null;
  position: PositionBucket;
  watch?: boolean;
}

export interface UnitState {
  colonistId: string;
  pos: Vec;
  actions: number;
  overwatch: boolean;
  downed: boolean;
  bleed: number; // enemy turns left before bleeding out
  stabilized: boolean;
  charges: Partial<Record<WeaponId, number>>;
  everDowned: boolean;
  /** How loud they have been this turn (NOISE in data.ts). Rootcrawlers follow it. */
  noise?: number;
  /** In a Skimmer's claws: this creature's id. */
  carriedBy?: string | null;
  /** Dragged into the open in this enemy turn: no Skimmer goes for them again before they have had a turn. */
  dragged?: boolean;
  /** Moved, or shot, this turn (for what they have learned). */
  moved?: boolean;
  shot?: boolean;
  /** Overwatch shots left this turn. */
  watches?: number;
  /** Creatures already shot at from Overwatch this turn. */
  watched?: string[];
  /** Has set the nest alight this turn. */
  lit?: boolean;
  /** Repairs left (Quick repair). */
  patches?: number;
  /** Put back on their feet by a field medic once this mission. */
  revived?: boolean;
  /** Shots taken this turn (Both barrels). */
  shots?: number;
  /** Snares left (Pathfinder), and dressings left (Medic). */
  snares?: number;
  kits?: number;
  /** Has given an order this turn (Signaller), or been given one. */
  called?: boolean;
  ordered?: boolean;
}

/** What decides a mission, besides everyone going down. */
export type Goal =
  /** Hold the target until every wave has come and died. */
  | { kind: 'defend' }
  /** Hold the target until the end of turn `until`: at sunrise they stop. */
  | { kind: 'sunrise'; until: number }
  /** They come for the people: do not lose half of them. */
  | { kind: 'people' }
  /** Go out and burn the nest before the end of turn `until`. */
  | { kind: 'nest'; until: number }
  /** Keep the beacon standing until the ship lands, at the end of turn `until`. */
  | { kind: 'ship'; until: number };

export interface Nest {
  /** Top-left corner of its 2×2 footprint. */
  pos: Vec;
  size: number;
  /** Times it still has to be set alight. */
  hp: number;
  maxHp: number;
  where: string;
}

/** Spores hanging over a 3×3 area. Whoever ends the player's turn in one is hurt. */
export interface Cloud {
  at: Vec;
  turns: number;
}

export interface Battle {
  attack: number;
  turn: number;
  phase: 'deploy' | 'player' | 'enemy' | 'over';
  intent: Intent;
  approach: ApproachId;
  /** Later waves come from here. */
  secondApproach: ApproachId;
  units: UnitState[];
  /** Colonists on the map when the attack began. */
  startCount: number;
  creatures: Creature[];
  /** The fixed arrival schedule for this attack. Shown to the player; never depends on kills. */
  waves: Wave[];
  kills: KillRecord[];
  outcome: null | 'held' | 'intent_reached' | 'fallen' | 'withdrew';
  log: string[];
  /** Adaptations the player has already seen in action this campaign (for one-time battle notices). */
  noticed: AdaptationId[];
  /** Stores brought in from cargo pods during this mission. */
  cargo?: number;
  /** Mission 1 only: colonists who would have bled out, carried back badly hurt instead. */
  carried?: string[];
  /** Stores lost with the habitat during this mission. */
  storesLost?: number;
  goal: Goal;
  clouds: Cloud[];
  nest: Nest | null;
  /** Colonists carried off the map in this mission. */
  taken: string[];
  /** Colonists brought home from the nest in this mission. */
  freed: string[];
  /** The dare taken on for this mission. */
  dare?: DareId | null;
  /** A Skimmer has had someone in its claws in this mission. */
  lifted?: boolean;
  /** The last mission: the ship is down, and these are on board. */
  ship?: { aboard: UnitState[] } | null;
  /** Who was still outside when the ship took off. */
  left?: string[];
  /** How often the beacon has been carried somewhere else in this mission. */
  carries?: number;
  /** How often the Walking Hill has been brought to its knees. */
  knelt?: number;
  /** Mission 5: they gave the nest up and went back inside. */
  turnedBack?: boolean;
  /** Snares lying on the ground, and who set them. */
  snares?: { at: Vec; by: string }[];
  /** How many turns ahead the way in of a later wave is known; 1 if left out. */
  ears?: number;
  /** What hurt whom, and when: what the aftermath's "what decided it" is made of. */
  hurts?: Hurt[];
}

/** One blow to a colonist (`who`) or a building (`building`). */
export interface Hurt {
  turn: number;
  who?: string;
  building?: string;
  /** A species, or what else did it. */
  by: SpeciesId | 'spores' | 'own' | 'fall' | 'move';
  amount: number;
  /** It put them down, or brought it down. */
  last?: boolean;
}

/** Why a mission went the way it did, and one thing to try next time. */
export interface Lesson {
  why: string;
  next: string;
}

export interface Wave {
  turn: number;
  approach: ApproachId;
  /** Where on the way in they appear (the map's edge, or closer). */
  at: Vec;
  creatureIds: string[];
  arrived: boolean;
}

// ---------------------------------------------------------------- between attacks

export type Job =
  | { kind: 'rest' }
  | { kind: 'build' }
  | { kind: 'heal' }
  | { kind: 'staff'; buildingId: string }
  | { kind: 'train'; role: RoleId };

/**
 * Something placed this build phase, kept so it can be undone until the next mission starts.
 * `paidBy` says whose build points paid for it (colonist id to points). Build points belong to
 * the builder who brings them: taking someone off Build takes back what their points paid for.
 * Missing only in saves from before points had owners; loading fills it in.
 */
export type Placement = (
  | { kind: 'wall'; pos: Vec; wall: StructureKind; bp: number; salvage: number; stores: number; replaced: StructureKind | null; overgrowth?: number; rubble?: boolean }
  | { kind: 'clear'; pos: Vec; bp: number }
  | { kind: 'repair'; buildingId: string; hp: number; bp: number; salvage: number; stores: number }
) & { paidBy?: Record<string, number> };

export interface BuildPhase {
  jobs: Record<string, Job>;
  spent: number;
  placed: Placement[];
}

export interface Campaign {
  seed: number;
  /** Left out in saves from before there was a choice: the valley. */
  site?: SiteId;
  /** The harder landing: the world began with two answers to how people fight. */
  remembers?: boolean;
  rng: Rng;
  map: GameMap;
  buildings: Building[];
  colonists: Colonist[];
  stores: number;
  salvage: number;
  attack: number; // number of the next / current attack (1-based)
  totalAttacks: number;
  adaptations: Adaptation[];
  kills: KillRecord[];
  battle: Battle | null;
  nextIntent: Intent | null;
  /** Set while the colony is building between missions (and before the first). */
  build: BuildPhase | null;
  history: AttackSummary[];
  /** How many tiles the world grew after each attack (for the aftermath screen). */
  lastGrowth: number;
  /** Cargo pods scattered on landing; `taken` once a colonist has brought one in. */
  pods: Pod[];
  /** A choice of what to learn that has not been made yet. */
  offer?: PerkOffer | null;
  /** The dare taken on for the mission being prepared. */
  dare?: DareId | null;
  /** Extra lessons earned with dares, and not yet learned. */
  owed?: number;
  /** The help the player has asked for in the settings: easier shots, longer to save the downed. */
  help?: boolean;
}

export interface Pod {
  id: string;
  pos: Vec;
  stores: number;
  where: string;
  taken: boolean;
}

export interface AttackSummary {
  attack: number;
  outcome: NonNullable<Battle['outcome']>;
  intent: Intent;
  kills: number;
  creatures: number;
  downed: string[];
  died: string[];
  newScars: { colonistId: string; scar: ScarId }[];
  adaptation: Adaptation | null;
  /** Stores brought in from cargo pods during the mission. */
  cargo?: number;
  /** Mission 1: colonists who would have died, carried back badly hurt instead. */
  carried?: string[];
  /** Buildings destroyed for good in this mission. */
  lost?: string[];
  /** Mission 1: the habitat fell and was rebuilt from the wreck. */
  rebuilt?: string[];
  /** Stores that went with the habitat. */
  storesLost?: number;
  /** Carried off alive in this mission. */
  taken?: string[];
  /** Brought home from the nest in this mission. */
  freed?: string[];
  /** The dare taken on, and whether it was kept. */
  dare?: { id: DareId; kept: boolean; count: string } | null;
  /** The last mission: who the ship took home, and who was still outside when it had to go. */
  aboard?: string[];
  left?: string[];
  /** Mission 5: they gave the nest up in time. */
  turnedBack?: boolean;
  /** A mission lost: what decided it, and one thing to try. */
  lesson?: Lesson | null;
}
