// The four who can land instead of the first four: one rule per test.
import { describe, expect, it } from 'vitest';
import { concludeAttack, finishBuildPhase, newCampaign, nextOffer, scarToHeal, setJob, startBuildPhase, wardStaffed } from '../src/sim/campaign';
import * as C from '../src/sim/combat';
import { daresFor } from '../src/sim/dares';
import { AMBUSH_DAMAGE, CREW_SIZE, EARS, FIRST_CREW, FULL_BAG, KIT_HP, NOISE, PERKS, ROLES, ROSTER, SPECIES } from '../src/sim/data';
import { tileAt } from '../src/sim/map';
import type { AttackSummary, Campaign, Colonist, Creature, PerkId, SpeciesId, Vec } from '../src/sim/types';

const OTHERS = ['brandt', 'rahimi', 'watanabe', 'abrams'];

/** Mission `n`, begun, with this crew. */
function at(n: number, crew = OTHERS, perks: Record<string, PerkId[]> = {}): Campaign {
  const c = newCampaign(5, 'valley', false, crew);
  for (const col of c.colonists) col.perks = perks[col.id] ?? [];
  for (let a = 1; a < n; a++) c.history.push({ attack: a, outcome: 'held', died: [], lost: [], downed: [], newScars: [] } as unknown as AttackSummary);
  c.attack = n;
  finishBuildPhase(c);
  C.startBattle(c);
  C.beginBattle(c);
  return c;
}

function alone(c: Campaign, species: SpeciesId, pos: Vec, more: Partial<Creature> = {}): Creature {
  const b = c.battle!;
  for (let y = 8; y <= 36; y++)
    for (let x = 12; x <= 34; x++) {
      const t = tileAt(c.map, x, y);
      if (t.buildingId) continue;
      Object.assign(t, { structure: null, growth: false, elevation: 0, base: 'ground' });
    }
  b.waves = [{ turn: 99, approach: 'ravine', at: { x: 24, y: 0 }, creatureIds: [], arrived: false }];
  const k = { ...b.creatures[0], id: 'k1', species, pos, hp: SPECIES[species].hp, maxHp: SPECIES[species].hp, burrowed: false, slowed: false, blinded: 0, burning: null, arrived: true, alive: true, facing: { x: 0, y: 1 }, ...more };
  b.creatures = [k];
  return k;
}
const FAR: Vec[] = [{ x: 14, y: 34 }, { x: 15, y: 34 }, { x: 14, y: 35 }, { x: 15, y: 35 }];
const unit = (c: Campaign, id: string) => c.battle!.units.find((u) => u.colonistId === id)!;
const who = (c: Campaign, id: string): Colonist => c.colonists.find((x) => x.id === id)!;
function put(c: Campaign, id: string, pos: Vec) {
  c.battle!.units.forEach((u, i) => (u.pos = FAR[i]));
  unit(c, id).pos = pos;
  return unit(c, id);
}
/** Fire until the dice say hit, from the same position each time. */
function hit(c: Campaign, id: string, part: 'torso' | 'legs' = 'torso'): { c: Campaign; k: Creature; ev: C.BattleEvent[] } {
  for (let i = 1; i < 60; i++) {
    const t = structuredClone(c);
    t.rng.state = i * 7919;
    const ev = C.fire(t, id, ROLES[who(t, id).role].weapons[0], 'k1', part);
    if (ev?.some((e) => e.t === 'shot' && e.hit)) return { c: t, k: t.battle!.creatures[0], ev };
  }
  throw new Error('never hit');
}

describe('The crew', () => {
  it('is the first four, unless others are chosen', () => {
    expect(newCampaign(1).colonists.map((x) => x.id)).toEqual(FIRST_CREW);
    const c = newCampaign(1, 'valley', false, ['abrams', 'okafor', 'watanabe', 'brandt']);
    expect(c.colonists.map((x) => x.id)).toEqual(['okafor', 'brandt', 'watanabe', 'abrams']);
    expect(c.colonists).toHaveLength(CREW_SIZE);
    // The same face, whoever they land with.
    expect(c.colonists[0].portraitSeed).toBe(newCampaign(1).colonists[0].portraitSeed);
  });

  it('has two things to learn for every role', () => {
    for (const r of ROSTER) expect(Object.values(PERKS).filter((p) => p.role === r.role), r.role).toHaveLength(2);
    const c = newCampaign(1, 'valley', false, OTHERS);
    expect(nextOffer(c)).toEqual({ colonistId: 'brandt', options: ['both_barrels', 'hard_push'] });
  });

  it('is only dared to do what it can', () => {
    const offered = (crew: string[]) => {
      const ids = new Set<string>();
      for (let seed = 0; seed < 60; seed++) {
        const c = newCampaign(seed, 'valley', false, crew);
        for (const n of [2, 3, 5]) for (const d of daresFor(c, n)) ids.add(d.id);
      }
      return ids;
    };
    expect(offered(FIRST_CREW).has('blast')).toBe(true);
    expect(offered(OTHERS).has('blast')).toBe(false);
  });
});

describe('The Breacher', () => {
  it('throws what they hit up close two tiles back, and not from further off', () => {
    const c = at(2);
    alone(c, 'rootcrawler', { x: 18, y: 18 });
    put(c, 'brandt', { x: 18, y: 20 });
    expect(C.shotBreakdown(c, 'brandt', 'shotgun', 'k1', 'torso').effect).toMatch(/throws it back/);
    const near = hit(c, 'brandt');
    expect(near.k.pos).toEqual({ x: 18, y: 16 });
    unit(c, 'brandt').pos = { x: 18, y: 23 };
    expect(C.pushFrom(c, 'brandt', 'shotgun', c.battle!.creatures[0])).toBeNull();
    expect(hit(c, 'brandt').k.pos).toEqual({ x: 18, y: 18 });
  });

  it('hurts it more against a wall, and over an edge', () => {
    const c = at(2);
    const k = alone(c, 'rootcrawler', { x: 18, y: 18 });
    put(c, 'brandt', { x: 18, y: 20 });
    const plain = hit(c, 'brandt').k.hp;
    tileAt(c.map, 18, 17).structure = { kind: 'wall', overgrowth: 0 };
    const slam = hit(c, 'brandt');
    expect(slam.k.hp).toBe(plain - 1);
    expect(slam.k.pos).toEqual(k.pos);
    tileAt(c.map, 18, 17).structure = null;
    for (const y of [18, 19, 20]) tileAt(c.map, 18, y).elevation = 2;
    const fall = hit(c, 'brandt');
    expect(fall.k.hp).toBe(Math.max(0, plain - 2));
    expect(fall.k.pos).toEqual({ x: 18, y: 17 });
  });

  it('stops something in its tracks from Overwatch', () => {
    const c = at(2);
    alone(c, 'rootcrawler', { x: 18, y: 14 });
    put(c, 'brandt', { x: 18, y: 19 });
    C.overwatch(c, 'brandt');
    for (let i = 1; i < 60; i++) {
      const t = structuredClone(c);
      t.rng.state = i * 7919;
      const ev = C.endTurn(t);
      const push = ev.findIndex((e) => e.t === 'push');
      if (push < 0) continue;
      // Nothing more comes of its walk.
      expect(ev.slice(push).some((e) => e.t === 'move' && e.id === 'k1')).toBe(false);
      expect(t.battle!.creatures[0].pos).toEqual((ev[push] as { to: Vec }).to);
      return;
    }
    throw new Error('never pushed');
  });

  it('cannot move a Thornback, but a hard push breaks its run', () => {
    for (const perks of [[], ['hard_push']] as PerkId[][]) {
      const c = at(3, OTHERS, { brandt: perks });
      const k = alone(c, 'thornback', { x: 18, y: 18 }, { run: [{ x: 18, y: 19 }], facing: { x: 1, y: 0 } });
      put(c, 'brandt', { x: 18, y: 21 });
      const r = hit(c, 'brandt');
      expect(r.k.pos).toEqual(k.pos);
      expect(!!r.k.run).toBe(!perks.length);
      expect(!!r.k.lame).toBe(!!perks.length);
    }
  });

  it('fires both barrels, once they have learned it: two shots, and no third', () => {
    for (const [perks, shots] of [[[], 1], [['both_barrels'], 2]] as [PerkId[], number][]) {
      const c = at(2, OTHERS, { brandt: perks });
      alone(c, 'rootcrawler', { x: 18, y: 18 }, { hp: 99, maxHp: 99 });
      const u = put(c, 'brandt', { x: 18, y: 21 });
      let n = 0;
      while (n < 5 && C.fire(c, 'brandt', 'shotgun', 'k1', 'torso')) n++;
      expect(n).toBe(shots);
      u.actions = 1; // an order
      expect(C.fire(c, 'brandt', 'shotgun', 'k1', 'torso')).toBeNull();
    }
  });
});

describe('The Pathfinder', () => {
  it('is not heard walking or running, and thorn does not slow them', () => {
    const c = at(2);
    alone(c, 'grazer', { x: 30, y: 10 });
    const u = put(c, 'rahimi', { x: 18, y: 18 });
    for (let x = 19; x <= 25; x++) for (let y = 12; y < 30; y++) if (!tileAt(c.map, x, y).buildingId) tileAt(c.map, x, y).growth = true;
    expect(C.moveRange(c, 'rahimi').walk).toContainEqual({ x: 25, y: 18 });
    expect(C.moveRange(c, 'rahimi').walk).not.toContainEqual({ x: 26, y: 18 });
    C.moveUnit(c, 'rahimi', { x: 29, y: 18 });
    expect(u.noise ?? 0).toBe(0);
    C.moveUnit(c, 'brandt', { x: 16, y: 34 });
    expect(unit(c, 'brandt').noise).toBe(NOISE.step);
  });

  it('lays three snares, quietly, on open ground beside them', () => {
    const c = at(2);
    alone(c, 'grazer', { x: 30, y: 10 });
    const u = put(c, 'rahimi', { x: 18, y: 18 });
    expect(C.laySnare(c, 'rahimi', { x: 20, y: 18 })).toBeNull();
    expect(C.laySnare(c, 'rahimi', { x: 19, y: 18 })).toBeTruthy();
    expect(C.snareProblem(c, 'rahimi', { x: 19, y: 18 })).toMatch(/already/);
    expect(C.laySnare(c, 'rahimi', { x: 18, y: 17 })).toBeTruthy();
    expect(u.noise ?? 0).toBe(0);
    u.actions = 2;
    expect(C.laySnare(c, 'rahimi', { x: 17, y: 17 })).toBeTruthy();
    expect(C.snareProblem(c, 'rahimi')).toMatch(/no snares left/);
    expect(C.snareProblem(c, 'brandt')).toMatch(/no snares left/);
  });

  it('holds a creature that walks into one for its next turn, as shown', () => {
    const c = at(2);
    const k = alone(c, 'grazer', { x: 24, y: 10 });
    put(c, 'rahimi', { x: 18, y: 30 });
    const free = structuredClone(c);
    C.endTurn(free);
    const way = free.battle!.creatures[0].pos;
    expect(way).not.toEqual(k.pos);
    c.battle!.snares = [-1, 0, 1].map((dx) => ({ at: { x: 24 + dx, y: 12 }, by: 'rahimi' }));
    for (let x = 12; x < 23; x++) tileAt(c.map, x, 12).base = 'rock';
    for (let x = 26; x < 35; x++) tileAt(c.map, x, 12).base = 'rock';
    const ev = C.endTurn(c);
    expect(ev.some((e) => e.t === 'snared')).toBe(true);
    expect(k.pos.y).toBe(12);
    expect(k.held).toBe(true);
    expect(c.battle!.snares).toHaveLength(2);
    const where = { ...k.pos };
    C.endTurn(c);
    expect(k.pos).toEqual(where);
    expect(k.held).toBe(false);
    C.endTurn(c);
    expect(k.pos).not.toEqual(where);
  });

  it('trips a running Thornback', () => {
    const c = at(3);
    const k = alone(c, 'thornback', { x: 18, y: 18 }, { run: [1, 2, 3, 4].map((i) => ({ x: 18 + i, y: 18 })) });
    put(c, 'rahimi', { x: 18, y: 30 });
    c.battle!.snares = [{ at: { x: 20, y: 18 }, by: 'rahimi' }];
    C.endTurn(c);
    expect(k.pos).toEqual({ x: 20, y: 18 });
    expect(k.stunned).toBe(true);
  });

  it('does nothing to what flies or digs, and is no danger to colonists', () => {
    const c = at(4);
    const k = alone(c, 'skimmer', { x: 18, y: 14 });
    put(c, 'rahimi', { x: 18, y: 18 });
    c.battle!.snares = [];
    for (let x = 12; x < 30; x++) for (let y = 15; y < 18; y++) c.battle!.snares.push({ at: { x, y }, by: 'rahimi' });
    const n = c.battle!.snares.length;
    C.moveUnit(c, 'rahimi', { x: 18, y: 16 });
    C.endTurn(c);
    expect(c.battle!.snares).toHaveLength(n);
    expect(k.held ?? false).toBe(false);
  });

  it('hits harder from ambush', () => {
    const c = at(2, OTHERS, { rahimi: ['ambush'] });
    const k = alone(c, 'grazer', { x: 18, y: 14 });
    put(c, 'rahimi', { x: 18, y: 18 });
    const dmg = () => C.shotBreakdown(c, 'rahimi', 'carbine', k.id, 'torso').damage;
    const plain = dmg();
    k.held = true;
    expect(dmg()).toBe(plain + AMBUSH_DAMAGE);
  });
});

describe('The Medic', () => {
  it('dresses the wounds of whoever stands next to them, three times a mission', () => {
    const c = at(2);
    alone(c, 'grazer', { x: 30, y: 10 });
    const u = put(c, 'watanabe', { x: 18, y: 18 });
    unit(c, 'brandt').pos = { x: 19, y: 18 };
    expect(C.mendProblem(c, 'watanabe')).toMatch(/hurt/);
    who(c, 'brandt').hp = 1;
    who(c, 'abrams').hp = 1;
    expect(C.mendProblem(c, 'watanabe', 'abrams')).toMatch(/next to/);
    expect(C.mend(c, 'watanabe', 'brandt')).toBeTruthy();
    expect(who(c, 'brandt').hp).toBe(1 + KIT_HP);
    who(c, 'watanabe').hp = 4;
    C.mend(c, 'watanabe', 'watanabe');
    expect(who(c, 'watanabe').hp).toBe(5);
    u.actions = 2;
    expect(C.mend(c, 'watanabe', 'brandt')).toBeTruthy();
    expect(C.mendProblem(c, 'watanabe', 'brandt')).toMatch(/no dressings/);
  });

  it('throws one further, and to someone who is down, once they have learned it', () => {
    const c = at(2, OTHERS, { watanabe: ['throw_kit', 'full_bag'] });
    alone(c, 'grazer', { x: 30, y: 10 });
    put(c, 'watanabe', { x: 18, y: 18 });
    const t = unit(c, 'brandt');
    t.pos = { x: 23, y: 18 };
    who(c, 'brandt').hp = 0;
    Object.assign(t, { downed: true, bleed: 1 });
    expect(C.kitsLeft(c, 'watanabe')).toBe(FULL_BAG);
    expect(C.mend(c, 'watanabe', 'brandt')).toBeTruthy();
    expect(t.stabilized).toBe(true);
    t.pos = { x: 26, y: 18 };
    t.stabilized = false;
    expect(C.mendProblem(c, 'watanabe', 'brandt')).toMatch(/Too far/);
  });

  it('heals an old wound in the infirmary between missions', () => {
    const c = newCampaign(5, 'valley', false, OTHERS);
    c.buildings.push({ id: 'infirmary', kind: 'infirmary', pos: { x: 18, y: 18 }, size: 2, hp: 12, maxHp: 12, destroyed: false, droppedAfter: 0 });
    who(c, 'brandt').scars = ['tremor', 'tremor'];
    who(c, 'brandt').retired = true;
    who(c, 'abrams').scars = ['lost_eye'];
    startBuildPhase(c);
    // The job is theirs from the start when there is something to heal.
    expect(wardStaffed(c)).toBe(true);
    expect(scarToHeal(c)?.who.id).toBe('brandt');
    finishBuildPhase(c);
    expect(who(c, 'brandt').scars).toEqual(['tremor']);
    expect(who(c, 'brandt').retired).toBe(false);
    expect(who(c, 'abrams').scars).toEqual(['lost_eye']);
    startBuildPhase(c);
    setJob(c, 'watanabe', { kind: 'build' });
    finishBuildPhase(c);
    expect(who(c, 'brandt').scars).toEqual(['tremor']);
  });
});

describe('The Signaller', () => {
  it('gives someone who has shot another action, once a turn, for their own turn', () => {
    const c = at(2);
    alone(c, 'rootcrawler', { x: 18, y: 15 }, { hp: 99 });
    const u = put(c, 'abrams', { x: 18, y: 24 });
    const t = unit(c, 'brandt');
    t.pos = { x: 18, y: 18 };
    expect(C.orderProblem(c, 'abrams', 'brandt')).toMatch(/both actions left/);
    expect(C.orderProblem(c, 'abrams', 'abrams')).toMatch(/someone else/);
    C.fire(c, 'brandt', 'shotgun', 'k1', 'torso');
    expect(t.actions).toBe(0);
    expect(C.giveOrder(c, 'abrams', 'brandt')).toBeTruthy();
    expect(t.actions).toBe(1);
    expect(u.actions).toBe(0);
    expect(u.noise).toBe(NOISE.shot);
    expect(C.fire(c, 'brandt', 'shotgun', 'k1', 'torso')).toBeTruthy();
    C.endTurn(c);
    expect(t.ordered).toBe(false);
    expect(u.called).toBe(false);
  });

  it('keeps an action with a quick call, but has one order a turn', () => {
    const c = at(2, OTHERS, { abrams: ['quick_call'] });
    alone(c, 'grazer', { x: 30, y: 10 });
    const u = put(c, 'abrams', { x: 18, y: 24 });
    unit(c, 'brandt').pos = { x: 18, y: 20 };
    unit(c, 'rahimi').pos = { x: 19, y: 20 };
    unit(c, 'brandt').actions = unit(c, 'rahimi').actions = 0;
    C.giveOrder(c, 'abrams', 'brandt');
    expect(u.actions).toBe(1);
    expect(C.orderProblem(c, 'abrams', 'rahimi')).toMatch(/has given an order/);
  });

  it('hears early where later waves come from', () => {
    const later = (c: Campaign) => c.battle!.waves.filter((w) => C.waveRevealed(c.battle!, w)).length;
    const plain = at(3, FIRST_CREW);
    expect(plain.battle!.ears).toBeUndefined();
    const ears = at(3);
    expect(ears.battle!.ears).toBe(EARS);
    expect(later(ears)).toBeGreaterThanOrEqual(later(plain));
    const long = at(3, OTHERS, { abrams: ['long_ears'] });
    expect(later(long)).toBe(long.battle!.waves.filter((w) => !w.arrived).length);
  });
});

it('a whole campaign runs with the other four, and the same seed gives the same one', () => {
  const play = () => {
    const c = newCampaign(11, 'valley', false, OTHERS);
    finishBuildPhase(c);
    C.startBattle(c);
    C.beginBattle(c);
    for (let t = 0; t < 40 && !c.battle!.outcome; t++) {
      for (const u of c.battle!.units) C.overwatch(c, u.colonistId);
      C.endTurn(c);
    }
    concludeAttack(c);
    return JSON.stringify(c);
  };
  expect(play()).toBe(play());
});
