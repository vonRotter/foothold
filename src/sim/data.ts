import type {
  AdaptationId,
  BodyPart,
  BuildingKind,
  Goal,
  KillCategory,
  PerkId,
  PositionBucket,
  RoleId,
  ScarId,
  SpeciesId,
  TimeBucket,
  Vec,
  WeaponCategory,
  WeaponId,
} from './types';

// ---------------------------------------------------------------- roles

export interface RoleDef {
  id: RoleId;
  name: string;
  combat: boolean;
  hp: number;
  aim: number;
  mobility: number;
  weapons: WeaponId[];
  /** Charges per battle for limited weapons. */
  charges: Partial<Record<WeaponId, number>>;
  /** Build points this colonist adds to the phase when their job is Build. */
  buildPoints: number;
  blurb: string;
}

export const ROLES: Record<RoleId, RoleDef> = {
  rifleman: {
    id: 'rifleman',
    name: 'Rifleman',
    combat: true,
    hp: 7,
    aim: 70,
    mobility: 5,
    weapons: ['rifle', 'grenade', 'knife'],
    charges: { grenade: 1 },
    buildPoints: 3,
    blurb: 'The dependable standard.',
  },
  marksman: {
    id: 'marksman',
    name: 'Marksman',
    combat: true,
    hp: 5,
    aim: 76,
    mobility: 5,
    weapons: ['longrifle', 'pistol', 'knife'],
    charges: {},
    buildPoints: 3,
    blurb: 'Long range, poor up close.',
  },
  engineer: {
    id: 'engineer',
    name: 'Engineer',
    combat: false,
    hp: 6,
    aim: 58,
    mobility: 5,
    weapons: ['pistol', 'flamer', 'knife'],
    charges: { flamer: 2 },
    buildPoints: 6,
    blurb: 'Builds and repairs between attacks.',
  },
  xenobiologist: {
    id: 'xenobiologist',
    name: 'Xenobiologist',
    combat: false,
    hp: 4,
    aim: 48,
    mobility: 5,
    weapons: ['pistol', 'knife'],
    charges: {},
    buildPoints: 3,
    blurb: 'Dissects the dead and predicts the next adaptation.',
  },
  breacher: {
    id: 'breacher',
    name: 'Breacher',
    combat: true,
    hp: 8,
    aim: 72,
    mobility: 5,
    weapons: ['shotgun', 'knife'],
    charges: {},
    buildPoints: 4,
    blurb: 'A shotgun up close, and whatever it hits is thrown back.',
  },
  pathfinder: {
    id: 'pathfinder',
    name: 'Pathfinder',
    combat: true,
    hp: 6,
    aim: 66,
    mobility: 7,
    weapons: ['carbine', 'knife'],
    charges: {},
    buildPoints: 3,
    blurb: 'Fast and silent, even through thorn. Sets snares.',
  },
  medic: {
    id: 'medic',
    name: 'Medic',
    combat: false,
    hp: 5,
    aim: 52,
    mobility: 5,
    weapons: ['pistol', 'knife'],
    charges: {},
    buildPoints: 3,
    blurb: 'Dresses wounds in the middle of a fight, and heals old ones in the infirmary.',
  },
  signaller: {
    id: 'signaller',
    name: 'Signaller',
    combat: false,
    hp: 5,
    aim: 56,
    mobility: 5,
    weapons: ['pistol', 'knife'],
    charges: {},
    buildPoints: 3,
    blurb: 'Gives someone else one more action, and hears early where they come from.',
  },
};

// ---------------------------------------------------------------- weapons

export interface WeaponDef {
  id: WeaponId;
  name: string;
  category: WeaponCategory;
  damage: number;
  range: number;
  /** Area weapons always land on the chosen tile; no body part, no roll. */
  area: boolean;
  radius: number;
  melee: boolean;
  heavy: boolean;
  /** Aim modifier as a function of distance in tiles. */
  rangeMod: (d: number) => number;
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  rifle: {
    id: 'rifle', name: 'Rifle', category: 'ballistic', damage: 3, range: 14, area: false, radius: 0, melee: false, heavy: false,
    rangeMod: (d) => (d > 10 ? -3 * (d - 10) : 0),
  },
  longrifle: {
    id: 'longrifle', name: 'Long rifle', category: 'ballistic', damage: 4, range: 18, area: false, radius: 0, melee: false, heavy: true,
    rangeMod: (d) => (d <= 3 ? -20 : d >= 8 ? 5 : 0),
  },
  pistol: {
    id: 'pistol', name: 'Pistol', category: 'ballistic', damage: 2, range: 9, area: false, radius: 0, melee: false, heavy: false,
    rangeMod: (d) => (d > 5 ? -5 * (d - 5) : 5),
  },
  shotgun: {
    id: 'shotgun', name: 'Shotgun', category: 'ballistic', damage: 4, range: 7, area: false, radius: 0, melee: false, heavy: false,
    rangeMod: (d) => (d <= 3 ? 10 : -10 * (d - 3)),
  },
  carbine: {
    id: 'carbine', name: 'Carbine', category: 'ballistic', damage: 3, range: 10, area: false, radius: 0, melee: false, heavy: false,
    rangeMod: (d) => (d > 6 ? -4 * (d - 6) : 5),
  },
  grenade: {
    id: 'grenade', name: 'Grenade', category: 'explosive', damage: 3, range: 8, area: true, radius: 1, melee: false, heavy: false,
    rangeMod: () => 0,
  },
  flamer: {
    id: 'flamer', name: 'Flamer', category: 'fire', damage: 2, range: 4, area: true, radius: 1, melee: false, heavy: true,
    rangeMod: () => 0,
  },
  knife: {
    id: 'knife', name: 'Knife', category: 'blade', damage: 3, range: 1, area: false, radius: 0, melee: true, heavy: false,
    rangeMod: () => 20,
  },
};

// ---------------------------------------------------------------- body parts

export interface PartDef {
  id: BodyPart;
  name: string;
  aim: number;
  effect: string;
}

export const PARTS: Record<BodyPart, PartDef> = {
  torso: { id: 'torso', name: 'Torso', aim: 0, effect: '+1 damage' },
  legs: { id: 'legs', name: 'Legs', aim: -5, effect: '-1 damage, slows it' },
  sense: { id: 'sense', name: 'Sense organ', aim: -20, effect: '-1 damage, blinds it' },
  head: { id: 'head', name: 'Head', aim: -30, effect: 'kills outright' },
};

export const PART_ORDER: BodyPart[] = ['torso', 'legs', 'sense', 'head'];

// ---------------------------------------------------------------- species

export interface SpeciesDef {
  id: SpeciesId;
  name: string;
  hp: number;
  mobility: number;
  attackDamage: number;
  attackAim: number;
  /** Damage to a building per gnaw. */
  gnaw: number;
  /** Short-range ranged attack, reduced by cover. */
  ranged: { damage: number; aim: number; range: number } | null;
  burrows: boolean;
  /** Flies: over walls, the river, and cliffs. Nothing hides it, and nothing gives it cover. */
  flies?: boolean;
  /** Walks through walls and crates by smashing them. */
  breaks?: boolean;
  /** Tiles on a side. 1 unless said otherwise. */
  size?: number;
  /** What it does, in one or two sentences. */
  blurb: string;
  /** What to do about it, in one or two sentences. */
  beat: string;
}

export const SPECIES: Record<SpeciesId, SpeciesDef> = {
  grazer: {
    id: 'grazer',
    name: 'Grazer',
    hp: 4,
    mobility: 7,
    attackDamage: 2,
    attackAim: 75,
    gnaw: 1,
    ranged: { damage: 1, aim: 60, range: 4 },
    burrows: false,
    blurb: 'Fast, fragile, and many. It runs for its target and flicks quills at anyone close.',
    beat: 'Stay behind cover and shoot it on the way in. One good hit to the body is enough.',
  },
  rootcrawler: {
    id: 'rootcrawler',
    name: 'Rootcrawler',
    hp: 7,
    mobility: 4,
    attackDamage: 2,
    attackAim: 75,
    gnaw: 3,
    ranged: null,
    burrows: true,
    blurb: 'Digs under walls, blind, and follows the loudest colonist it hears: shots first, then running, then walking. If it hears no one, it digs for what they came for. After each turn above ground it digs in again.',
    beat: 'Set a trap: let one colonist make noise, and keep the others on Overwatch around them, which is silent. As it comes up its soft underside shows, and their shots do double damage. Then its shell closes, and bullets do 1.',
  },
  thornback: {
    id: 'thornback',
    name: 'Thornback',
    hp: 12,
    mobility: 3,
    attackDamage: 4,
    attackAim: 70,
    gnaw: 4,
    ranged: null,
    burrows: false,
    breaks: true,
    blurb: 'Slow and very heavy, until it has a straight line to what it came for. Then it paws the ground, and on its next turn it runs down the red: 4 damage to whoever stands there, and 8 to the building at the end. Shots at its front glance off its plates and do 1 damage.',
    beat: 'Shoot its legs: that slows it, and breaks a run for good. Or put a low wall in the red: it hits that, and lies stunned with its plates open. Or shout: it runs at you instead, so stand behind a rock or a wall. For real damage, shoot it from the side. Grenades and fire work from any side.',
  },
  skimmer: {
    id: 'skimmer',
    name: 'Skimmer',
    hp: 3,
    mobility: 10,
    attackDamage: 1,
    attackAim: 50,
    gnaw: 0,
    ranged: null,
    burrows: false,
    flies: true,
    blurb: 'Flies over walls and the river. It snatches a colonist who stands alone, and carries them off the map. If no one is alone, it drags the nearest one out of the group, and comes back for them the turn after.',
    beat: 'Stand next to someone: it cannot lift two. Keep a wall, a crate, or a friend on the side it comes from, and it cannot drag you. If someone is dragged out, get back together at once. It darts about, so shots are 20% harder, but Overwatch catches it as it comes in, with no penalty. Raised ground helps too. If it has someone, hit its legs: it sets them down. Shot dead, it drops them, and the fall does 2 damage.',
  },
  sporecaster: {
    id: 'sporecaster',
    name: 'Sporecaster',
    hp: 5,
    mobility: 4,
    attackDamage: 0,
    attackAim: 0,
    gnaw: 0,
    ranged: null,
    burrows: false,
    blurb: 'Throws a cloud of spores, over walls, at the spot where most of you stand together. Whoever is still in it when you end your turn is hurt: 1 damage alone, 2 each if two of you share it, 3 each for three, and so on.',
    beat: 'Spread out, step out of the clouds, and go and get it: up close it cannot hurt you, only back away. It throws every other turn.',
  },
  hill: {
    id: 'hill',
    name: 'Walking Hill',
    hp: 46,
    mobility: 2,
    attackDamage: 3,
    attackAim: 100,
    gnaw: 5,
    ranged: null,
    burrows: false,
    flies: false,
    size: 3,
    blurb: 'A hill that has stood up. It walks straight to the beacon, two tiles a turn, through everything. Whoever stands in the red when you end your turn is hurt.',
    beat: 'Hurt its legs until it kneels: it loses a turn, and its glowing heart opens. Then shoot the heart. Grenades count double against its legs.',
  },
};

/**
 * How loud a colonist is in their own turn: the loudest thing they did counts. Waiting, and Overwatch, are silent.
 * Hammering a low wall together is as loud as running.
 */
export const NOISE = { step: 1, run: 2, shot: 3, shout: 4 } as const;
/** From how far away, in tiles, a shout makes a Thornback that is about to run turn on whoever shouted: as far as it runs. */
export const SHOUT_TILES = 8;
/** How far away a Rootcrawler underground hears, in tiles. */
export const HEARING = 14;
/** Turns a Rootcrawler can stay underground before it has to come up for air. */
export const AIR = 6;
/** How far a Rootcrawler that is up goes after whoever it followed. */
export const HUNT_RANGE = 8;
/** What a shot from Overwatch does to a Rootcrawler as it breaks the surface, times the usual. */
export const SOFT_FACTOR = 2;
/** How near a colonist a Sporecaster lets anyone come before it backs away, and how far it throws. */
export const SPORE_RANGE = 10;
export const SPORE_SHY = 5;
/** For each colonist standing in the same cloud: 1 alone, 2 each for two, 3 each for three. */
export const SPORE_DAMAGE = 1;
/** World turns a cloud hangs for. */
export const SPORE_TURNS = 2;
/** Aiming from inside a cloud. */
export const SPORE_AIM = -20;
/** A Thornback's run: from how far away, in tiles, and what it does to the building at the end. */
export const RUN_TILES = 8;
export const RUN_DAMAGE = 8;
/** How far a Skimmer drags a colonist who has nothing solid between them and it. */
export const DRAG = 2;
/** A Skimmer's chance to get hold of someone standing alone, and how far it flies with them. */
export const SNATCH_CHANCE = 90;
export const CARRY_SPEED = 8;
/** What the fall costs a colonist whose Skimmer is shot dead. A hit to its legs costs nothing. */
export const FALL_DAMAGE = 2;
/** Colonists on raised ground shoot a flyer from its own height. */
export const HIGH_VS_FLYER = 15;
/** Shooting at something that darts about in the air, in your own turn. Overwatch waits for it to come straight in: no penalty at all. */
export const FLYER_AIM = -20;
/** Damage to the Walking Hill's legs that brings it to its knees (more with plated legs). */
export const HILL_KNEEL = 9;
export const HILL_KNEEL_PLATED = 13;
/** What it does each turn to a building that only stands in its way (the beacon it takes apart more slowly: SPECIES.hill.gnaw). */
export const HILL_CLEARS = 6;
/** Shots into the open heart do this many times the damage. */
export const HEART_FACTOR = 3;

/**
 * What a hit on each part does to this species, in a few words. The same four parts for all of
 * them; the exceptions are what makes each one worth aiming at differently.
 */
export function partEffect(species: SpeciesId, part: BodyPart): string {
  if (species === 'hill') return { torso: 'thick bark: -1 damage', legs: 'enough of these and it kneels', sense: 'blinds it: no slam next turn', head: 'its heart: open only while it kneels, then x3 damage' }[part];
  if (species === 'skimmer' && part === 'legs') return '-1 damage, it sets down whoever it carries';
  return PARTS[part].effect;
}

// ---------------------------------------------------------------- scars

export interface ScarDef {
  id: ScarId;
  name: string;
  effect: string;
}

export const SCARS: Record<ScarId, ScarDef> = {
  lost_eye: { id: 'lost_eye', name: 'Lost eye', effect: 'Sight -4 tiles, overwatch -10' },
  shattered_knee: { id: 'shattered_knee', name: 'Shattered knee', effect: 'One less move' },
  tremor: { id: 'tremor', name: 'Tremor', effect: 'Overwatch -30' },
  burned_lungs: { id: 'burned_lungs', name: 'Burned lungs', effect: 'Cannot dash; coughing draws creatures within 8 tiles' },
  nerve_damage: { id: 'nerve_damage', name: 'Nerve damage', effect: 'Cannot use heavy weapons (long rifle, flamer)' },
  shell_shock: { id: 'shell_shock', name: 'Shell shock', effect: 'Cannot end a move next to a creature' },
};

export const SCAR_ORDER: ScarId[] = ['lost_eye', 'shattered_knee', 'tremor', 'burned_lungs', 'nerve_damage', 'shell_shock'];

// ---------------------------------------------------------------- buildings

export interface BuildingDef {
  kind: BuildingKind;
  name: string;
  size: number;
  hp: number;
  cost: number;
  gives: string;
  needs: RoleId | null;
}

export const BUILDINGS: Record<BuildingKind, BuildingDef> = {
  habitat: { kind: 'habitat', name: 'Habitat module', size: 3, hp: 20, cost: 0, gives: 'Where everyone sleeps, and where the ship\'s stores are kept. If it falls, half of what is left goes with it.', needs: null },
  lab: { kind: 'lab', name: 'Xeno lab', size: 2, hp: 12, cost: 4, gives: 'A staffed lab produces a dissection report before the next attack.', needs: 'xenobiologist' },
  infirmary: { kind: 'infirmary', name: 'Infirmary', size: 2, hp: 12, cost: 4, gives: 'Heal restores full health; downed colonists bleed out one turn slower.', needs: null },
  beacon: { kind: 'beacon', name: 'Beacon', size: 2, hp: 16, cost: 0, gives: 'Shows Earth\'s ship where to land. Without it, no one comes.', needs: null },
  workshop: { kind: 'workshop', name: 'Workshop', size: 2, hp: 12, cost: 4, gives: 'A staffed workshop lets anyone build full walls.', needs: 'engineer' },
};

export const DROPPABLE: BuildingKind[] = ['lab', 'infirmary', 'workshop'];
/** Added to the list before the last mission: it has to be placed, and costs nothing. */
export const LAST_DROP: BuildingKind = 'beacon';

// ---------------------------------------------------------------- the mind

export const CATEGORY_VALUES: Record<KillCategory, readonly string[]> = {
  weapon: ['ballistic', 'fire', 'explosive', 'blade'] satisfies WeaponCategory[],
  part: ['legs', 'torso', 'head', 'sense'] satisfies BodyPart[],
  position: ['high_ground', 'cover', 'close', 'long'] satisfies PositionBucket[],
  time: ['early', 'late'] satisfies TimeBucket[],
};

/** Fixed tie-break order when two categories have been adapted equally recently. */
export const CATEGORY_ORDER: KillCategory[] = ['weapon', 'part', 'position', 'time'];

export const VALUE_LABEL: Record<string, string> = {
  ballistic: 'bullets',
  fire: 'fire',
  explosive: 'explosives',
  blade: 'blades',
  legs: 'shots to the legs',
  torso: 'shots to the body',
  head: 'shots to the head',
  sense: 'shots to the sense organs',
  high_ground: 'fire from high ground',
  cover: 'mid-range fire from cover',
  close: 'close-range fire',
  long: 'long-range fire',
  early: 'deaths early in the attack',
  late: 'deaths late in the attack',
};

export interface AdaptationDef {
  id: AdaptationId;
  category: KillCategory;
  value: string;
  name: string;
  effect: string;
  /** What the xenobiologist writes in the dissection report. */
  report: string;
  /** What the battle log says the first time it matters, for colonies without a lab. */
  notice: string;
}

export const ADAPTATIONS: AdaptationDef[] = [
  { id: 'resist_ballistic', category: 'weapon', value: 'ballistic', name: 'Layered chitin', effect: 'Bullets do 1 less damage',
    report: 'The outer shell is laminating. Rounds will flatten on it.', notice: 'The round flattens against layered chitin.' },
  { id: 'resist_fire', category: 'weapon', value: 'fire', name: 'Wet hide', effect: 'Fire does 1 less damage and no longer burns',
    report: 'The skin is weeping a damp film. Fire will not take hold.', notice: 'The flames slide off a damp hide.' },
  { id: 'resist_explosive', category: 'weapon', value: 'explosive', name: 'Packed bodies', effect: 'Explosives do 2 less damage',
    report: 'The organs are packed in fibrous padding. Blasts will not carry through.', notice: 'The blast barely moves it.' },
  { id: 'barbed_hide', category: 'weapon', value: 'blade', name: 'Barbed hide', effect: 'Blades do 1 less damage; the attacker takes 1',
    report: 'The hide is growing hooked barbs. Anyone who gets close with a blade will bleed for it.', notice: 'The barbs cut back.' },
  { id: 'leg_plates', category: 'part', value: 'legs', name: 'Leg plates', effect: 'Leg shots -15 aim and no longer slow',
    report: 'The leg plates on these are thickening.', notice: 'The shot skips off a plated leg.' },
  { id: 'torso_plates', category: 'part', value: 'torso', name: 'Keeled chest', effect: 'Body shots do 1 less damage',
    report: 'The breastbone is growing forward into a keel. Body shots will glance.', notice: 'The shot glances off a keeled chest.' },
  { id: 'sunken_head', category: 'part', value: 'head', name: 'Sunken head', effect: 'Head shots -15 aim',
    report: 'The skull is drawing back into the shoulders. The head will be a smaller target.', notice: 'The head is sunk too deep to find.' },
  { id: 'hooded_senses', category: 'part', value: 'sense', name: 'Hooded senses', effect: 'Sense shots -10 aim and no longer blind',
    report: 'The sense pits are growing lids. Blinding them will stop working.', notice: 'A lid snaps shut over the sense pit.' },
  { id: 'climbers', category: 'position', value: 'high_ground', name: 'Climbers', effect: 'High ground gives no advantage against them',
    report: 'The forelimbs are lengthening. They will climb to whoever shoots from above.', notice: 'It scrambles up the slope without slowing.' },
  { id: 'hooked_limbs', category: 'position', value: 'cover', name: 'Hooked limbs', effect: 'Their attacks treat full cover as half and ignore half cover',
    report: 'The limbs end in long hooks. Walls will not keep them off you.', notice: 'A hooked limb reaches over the wall.' },
  { id: 'lunge', category: 'position', value: 'close', name: 'Lunge', effect: '+1 move and +1 damage up close',
    report: 'The hind muscles are swelling. They will close distance faster and hit harder when they do.', notice: 'It lunges further than it should.' },
  { id: 'mottled_skin', category: 'position', value: 'long', name: 'Mottled skin', effect: 'Shots from 10+ tiles -20 aim',
    report: 'The skin is mottling to match the ground. At distance they will be hard to pick out.', notice: 'It blurs into the ground at that distance.' },
  { id: 'staggered', category: 'time', value: 'early', name: 'Staggered arrival', effect: 'Each wave after the first comes one turn later than the one before would have',
    report: 'The broods are hatching at different times. They will not all come at once.', notice: 'More are coming. They held back.' },
  { id: 'surge', category: 'time', value: 'late', name: 'Surge', effect: 'Every wave after the first comes one turn sooner; +2 move on the first two turns',
    report: 'The broods are hatching together and hungry. They will come all at once, and fast.', notice: 'They are all coming at once.' },
];

export function adaptationFor(category: KillCategory, value: string): AdaptationDef {
  const def = ADAPTATIONS.find((a) => a.category === category && a.value === value);
  if (!def) throw new Error(`no adaptation for ${category}/${value}`);
  return def;
}

export function adaptationDef(id: AdaptationId): AdaptationDef {
  const def = ADAPTATIONS.find((a) => a.id === id);
  if (!def) throw new Error(`unknown adaptation ${id}`);
  return def;
}

// ---------------------------------------------------------------- campaign constants

export const TOTAL_ATTACKS = 6;
/**
 * Stores on landing: enough for one building and a couple of walls, or a ring of walls, never
 * for everything. The other buildings are paid for over the campaign with kills and cargo pods.
 */
export const START_STORES = 6;
export const BLEED_TURNS = 3;
/**
 * The first mission teaches. In it, no loss is permanent: a colonist who would bleed out (or
 * be left behind) is carried back badly hurt, and a destroyed building is rebuilt from the
 * wreck at this share of its HP, with no stores lost. From the second mission on, losses stay.
 */
export const GENTLE_MISSIONS = 1;
export const REBUILT_HP_SHARE = 0.5;
/** Safety limit. Missions end when every scheduled wave has arrived and died. */
export const TURN_LIMIT = 20;
export const EARLY_TURNS = 3;
export const OVERWATCH_PENALTY = 15;
/** How far colonists see, in tiles. At least the longest weapon's range, so range is never wasted. */
export const SIGHT = 18;

/** Build-point and store costs for things placed between missions. Stores are the one resource. */
export const COSTS = {
  lowwall: { bp: 1, stores: 1 },
  wall: { bp: 2, stores: 2 },
  clear: { bp: 1, stores: 0 },
  /** Per repair action; restores REPAIR_HP. */
  repair: { bp: 1, stores: 1 },
} as const;
export const REPAIR_HP = 4;

/** Colonists in the prototype. A fixed mix of combat and support. */
/** Everyone on the ship. Four of them land: the first four, unless the player has chosen. */
export const ROSTER: { id: string; name: string; role: RoleId }[] = [
  { id: 'okafor', name: 'Ines Okafor', role: 'rifleman' },
  { id: 'lindqvist', name: 'Tomas Lindqvist', role: 'marksman' },
  { id: 'haddad', name: 'Samira Haddad', role: 'engineer' },
  { id: 'moreau', name: 'Paul Moreau', role: 'xenobiologist' },
  { id: 'brandt', name: 'Viktor Brandt', role: 'breacher' },
  { id: 'rahimi', name: 'Noor Rahimi', role: 'pathfinder' },
  { id: 'watanabe', name: 'Kenji Watanabe', role: 'medic' },
  { id: 'abrams', name: 'Leah Abrams', role: 'signaller' },
];
export const CREW_SIZE = 4;
export const FIRST_CREW = ROSTER.slice(0, CREW_SIZE).map((r) => r.id);

/** The Breacher's push: how near it has to be, how many tiles it throws something, and what it costs to meet a wall, or fall. */
export const PUSH = { reach: 3.5, tiles: 2, hard: 4, slam: 1, fall: 2 };
/** The Pathfinder's snares for a mission, and what hitting something caught or hurt in its walk adds. */
export const SNARES = 3;
export const LONG_LINE = 6;
export const AMBUSH_DAMAGE = 2;
/** The Medic's dressings for a mission, what one gives, and how far one can be thrown. */
export const KITS = 3;
export const FULL_BAG = 6;
export const KIT_HP = 3;
export const KIT_THROW = 6;
/** How far the Signaller's order carries, and how many turns ahead they hear where a wave comes from. */
export const ORDER_RANGE = 10;
export const EARS = 3;


/**
 * The fixed arrival schedule for each attack. Waves come on these turns whatever the
 * player kills; only the time adaptations shift them, and the shifted schedule is shown
 * before the attack starts. `from` picks the approach: the mind's first choice (the shortest
 * way in), its second, and so on; `far` is its last, the side you least expect.
 */
export interface WaveDef {
  turn: number;
  from: 'first' | 'second' | 'third' | 'far' | 'nest';
  creatures: { species: SpeciesId; count: number }[];
  /**
   * How many steps outside the colony's edge they come up, along their way in. Left out: at the
   * map's edge. Slow creatures start closer, so there is no waiting for them.
   */
  out?: number;
}

/** The hour and the weather a mission is fought in. Only for the eye: it changes no rule. */
export type Sky = 'morning' | 'rain' | 'night' | 'dust' | 'haze' | 'storm';

export interface MissionDef {
  name: string;
  sky: Sky;
  goal: Goal;
  /** What to do, as an order: the big line of the briefing. {target} is what they come for. */
  order: string;
  /** Why, and how it is decided. */
  brief: string;
  /** The species met for the first time here. */
  meet: SpeciesId;
  waves: WaveDef[];
}

export const MISSION_DEFS: Record<number, MissionDef> = {
  1: {
    name: 'First light',
    sky: 'morning',
    goal: { kind: 'defend' },
    order: 'Defend {target}.',
    brief: 'Stop every one of them, and the mission is yours.',
    meet: 'grazer',
    waves: [
      { turn: 1, from: 'first', creatures: [{ species: 'grazer', count: 5 }] },
      { turn: 3, from: 'second', creatures: [{ species: 'grazer', count: 3 }] },
    ],
  },
  2: {
    name: 'Under the walls',
    sky: 'rain',
    goal: { kind: 'defend' },
    order: 'Defend {target}.',
    brief: 'Something is digging, and it listens. Walls will not stop it, but noise will lead it. Stop every one of them, and the mission is yours.',
    meet: 'rootcrawler',
    waves: [
      { turn: 1, from: 'first', out: 2, creatures: [{ species: 'rootcrawler', count: 3 }] },
      { turn: 2, from: 'second', creatures: [{ species: 'grazer', count: 3 }] },
      { turn: 4, from: 'second', out: 2, creatures: [{ species: 'rootcrawler', count: 3 }] },
    ],
  },
  3: {
    name: 'Until sunrise',
    sky: 'night',
    goal: { kind: 'sunrise', until: 8 },
    order: 'Hold {target} until sunrise.',
    brief: 'The heavy ones only walk at night. When one paws the ground, it is about to run. You do not have to kill them all: slow them down, and keep {target} standing until the sun comes up at the end of turn {until}.',
    meet: 'thornback',
    waves: [
      { turn: 1, from: 'first', out: 2, creatures: [{ species: 'thornback', count: 2 }] },
      { turn: 3, from: 'second', out: 2, creatures: [{ species: 'thornback', count: 2 }] },
      { turn: 4, from: 'third', creatures: [{ species: 'grazer', count: 3 }] },
      { turn: 5, from: 'first', out: 2, creatures: [{ species: 'thornback', count: 1 }] },
    ],
  },
  4: {
    name: 'The takers',
    sky: 'dust',
    goal: { kind: 'people' },
    order: 'Do not let them take you.',
    brief: 'They come through the air, and they come for the people. If half of you are taken or down, the mission is lost. Whoever is taken can be saved until the Skimmer leaves the map.',
    meet: 'skimmer',
    waves: [
      { turn: 1, from: 'far', creatures: [{ species: 'skimmer', count: 5 }] },
      { turn: 3, from: 'first', creatures: [{ species: 'skimmer', count: 5 }, { species: 'grazer', count: 1 }] },
      { turn: 5, from: 'second', creatures: [{ species: 'skimmer', count: 5 }] },
    ],
  },
  5: {
    name: 'The nest',
    sky: 'haze',
    goal: { kind: 'nest', until: 10 },
    order: 'Go out and burn the nest.',
    brief: 'It is growing a nest {where}, outside your walls. Get next to it and set it alight {fires} times (each colonist once a turn) before it bursts at the end of turn {until}. A flamer or a grenade reaches it, too. If it goes badly, get back inside the dashed line and turn back.',
    meet: 'sporecaster',
    waves: [
      { turn: 1, from: 'nest', creatures: [{ species: 'sporecaster', count: 3 }] },
      { turn: 2, from: 'nest', creatures: [{ species: 'grazer', count: 3 }] },
      { turn: 4, from: 'nest', creatures: [{ species: 'thornback', count: 1 }] },
    ],
  },
  6: {
    name: 'The walking hill',
    sky: 'storm',
    goal: { kind: 'ship', until: 10 },
    order: 'Keep the beacon standing until the ship lands, and get on board.',
    brief: 'The world has put everything into one body, and it is walking to the beacon. The ship lands at the end of turn {until}: hold out until then, and get everyone on board. The beacon can be carried, but then the ship has to find it again.',
    meet: 'hill',
    waves: [
      { turn: 1, from: 'first', out: 3, creatures: [{ species: 'hill', count: 1 }] },
      { turn: 2, from: 'second', creatures: [{ species: 'grazer', count: 3 }] },
      { turn: 4, from: 'far', creatures: [{ species: 'skimmer', count: 2 }] },
      { turn: 5, from: 'second', out: 2, creatures: [{ species: 'thornback', count: 2 }] },
      { turn: 7, from: 'third', out: 2, creatures: [{ species: 'sporecaster', count: 1 }, { species: 'rootcrawler', count: 1 }] },
    ],
  },
};

export function missionDef(attack: number): MissionDef {
  return MISSION_DEFS[attack] ?? MISSION_DEFS[2];
}

/** If the nest burst in mission 5, its spores hide the landing site: the ship comes this much later. */
export const SHIP_DELAY = 2;

/** Where a nest can grow in mission 5: outside the colony, out along an approach. */
export const NEST_SITES: { pos: Vec; where: string }[] = [
  { pos: { x: 24, y: 3 }, where: 'in the ravine' },
  { pos: { x: 43, y: 20 }, where: 'on the ridge pass' },
  { pos: { x: 27, y: 43 }, where: 'across the southern ford' },
];
/** Fires it takes to burn it down, for each colonist who goes: the same number of turns however many are left. */
export const NEST_FIRES = 2;
/** A burst of the flamer, or a grenade, that reaches the nest counts as this many fires. */
export const NEST_FLAMER = 2;
export const NEST_GRENADE = 1;

/** Carrying the beacon somewhere else: the light goes out, so the ship comes this much later... */
export const CARRY_DELAY = 1;
/** ...and it is not made to be moved: this much of its health goes every time. */
export const CARRY_WEAR = 3;

// ---------------------------------------------------------------- what colonists learn

export interface PerkDef {
  id: PerkId;
  /** Whose it is; null: everyone's. */
  role: RoleId | null;
  name: string;
  effect: string;
}

export const PERKS: Record<PerkId, PerkDef> = {
  double_watch: { id: 'double_watch', role: 'rifleman', name: 'Double watch', effect: 'On Overwatch, shoots at two creatures instead of one.' },
  grenadier: { id: 'grenadier', role: 'rifleman', name: 'Full belt', effect: 'Carries three grenades instead of one.' },
  fire_move: { id: 'fire_move', role: 'marksman', name: 'Shoot and move', effect: 'A shot costs one action and does not end the turn. Still one shot a turn.' },
  steady_aim: { id: 'steady_aim', role: 'marksman', name: 'Steady hands', effect: '+20 to hit in a turn without moving first, and on Overwatch.' },
  fuel: { id: 'fuel', role: 'engineer', name: 'Big tank', effect: 'The flamer works five times instead of two, and reaches 2 tiles further.' },
  patch: { id: 'patch', role: 'engineer', name: 'Quick repair', effect: 'New action in battle, twice a mission: stand next to a building and mend 4 of its health.' },
  medic: { id: 'medic', role: 'xenobiologist', name: 'On your feet', effect: 'Stabilise puts a downed colonist back on their feet with 3 health, once each per mission.' },
  point_out: { id: 'point_out', role: 'xenobiologist', name: 'Point out', effect: 'New action: point at a creature. Until the turn ends, everyone has +20 to hit it, and its plates or shell do not help it.' },
  both_barrels: { id: 'both_barrels', role: 'breacher', name: 'Both barrels', effect: 'The shotgun costs one action, and can be fired twice a turn.' },
  hard_push: { id: 'hard_push', role: 'breacher', name: 'Hard push', effect: 'The shotgun throws creatures 4 tiles instead of 2, and breaks a Thornback\'s run.' },
  long_line: { id: 'long_line', role: 'pathfinder', name: 'Long line', effect: 'Carries six snares instead of three.' },
  ambush: { id: 'ambush', role: 'pathfinder', name: 'Ambush', effect: '+2 damage to anything slowed, snared, stunned, or blind.' },
  full_bag: { id: 'full_bag', role: 'medic', name: 'Full bag', effect: 'Carries six dressings instead of three.' },
  throw_kit: { id: 'throw_kit', role: 'medic', name: 'Good arm', effect: 'Throws a dressing up to 6 tiles. One that lands by someone who is down stops the bleeding.' },
  quick_call: { id: 'quick_call', role: 'signaller', name: 'Quick call', effect: 'An order costs one action and does not end the turn. Still one a turn.' },
  long_ears: { id: 'long_ears', role: 'signaller', name: 'Long ears', effect: 'Hears from the start of a mission where every later wave comes from.' },
  tough: { id: 'tough', role: null, name: 'Thick skin', effect: 'Everyone gets 2 more health.' },
  swift: { id: 'swift', role: null, name: 'Know the ground', effect: 'Everyone walks 1 tile further with each move.' },
};
export const POINT_OUT_AIM = 20;
export const STEADY_AIM = 20;
export const PATCH_HP = 4;
export const PATCH_USES = 2;
/** What the help setting gives: a better chance on every shot, and more time to save the downed. */
export const HELP_AIM = 15;
export const HELP_BLEED = 2;

/** What came down with the first landing, around the habitat at the centre of the map. */
export const STARTING_BASE: { habitat: { x: number; y: number }; structures: { x: number; y: number; kind: 'lowwall' | 'wall' | 'crate' }[] } = {
  habitat: { x: 23, y: 23 },
  structures: [
    // A short wall line on the north side, facing the ravine.
    { x: 22, y: 20, kind: 'wall' }, { x: 23, y: 20, kind: 'wall' }, { x: 24, y: 20, kind: 'lowwall' }, { x: 25, y: 20, kind: 'lowwall' },
    // Sandbag-style low walls toward the river on the west.
    { x: 20, y: 23, kind: 'lowwall' }, { x: 20, y: 24, kind: 'lowwall' }, { x: 20, y: 25, kind: 'lowwall' },
    // A barrier toward the ramp on the east.
    { x: 28, y: 22, kind: 'lowwall' }, { x: 28, y: 23, kind: 'wall' },
    // Cargo from the drop.
    { x: 26, y: 27, kind: 'crate' }, { x: 27, y: 27, kind: 'crate' }, { x: 21, y: 27, kind: 'crate' }, { x: 26, y: 19, kind: 'crate' },
  ],
};

/**
 * Cargo that scattered on landing: one pod out along each approach, beyond the colony's edge.
 * A colonist who walks over one during a mission brings it in. The further and riskier the
 * spot, the more it holds. Each can be taken once in the whole campaign.
 */
export interface PodDef {
  id: string;
  pos: Vec;
  stores: number;
  /** Where it lies, for the log ("in the ravine"). */
  where: string;
}

export const PODS: PodDef[] = [
  { id: 'pod-ravine', pos: { x: 21, y: 9 }, stores: 3, where: 'in the ravine' },
  { id: 'pod-ford', pos: { x: 11, y: 26 }, stores: 2, where: 'by the west ford' },
  { id: 'pod-bank', pos: { x: 28, y: 38 }, stores: 3, where: 'on the south bank' },
  { id: 'pod-ridge', pos: { x: 40, y: 21 }, stores: 3, where: 'on the ridge pass' },
];
