// One rule per test for the species and missions of the longer campaign.
import { describe, expect, it } from 'vitest';
import { campaignOver, canDrop, concludeAttack, dropBuilding, finishBuildPhase, learn, newCampaign, nextOffer, notReady } from '../src/sim/campaign';
import * as C from '../src/sim/combat';
import { AIR, FALL_DAMAGE, HILL_KNEEL, MISSION_DEFS, NOISE, RUN_DAMAGE, RUN_TILES, SHOUT_TILES, SOFT_FACTOR, SPECIES, SPORE_DAMAGE, TOTAL_ATTACKS } from '../src/sim/data';
import { chebyshev, dist, tileAt } from '../src/sim/map';
import { chooseIntent } from '../src/sim/mind';
import type { AttackSummary, Campaign, Creature, SpeciesId, Vec } from '../src/sim/types';

/** Mission `n`, begun, with everyone where they deployed. */
function at(n: number, seed = 5): Campaign {
  const c = newCampaign(seed);
  for (let a = 1; a < n; a++) c.history.push({ attack: a, outcome: 'held', died: [], lost: [], downed: [], newScars: [] } as unknown as AttackSummary);
  c.attack = n;
  if (n === 6) for (let y = 15, done = false; y < 33 && !done; y++) for (let x = 15; x < 33 && !done; x++) done = !!dropBuilding(c, 'beacon', { x, y });
  finishBuildPhase(c);
  C.startBattle(c);
  C.beginBattle(c);
  return c;
}

/** Only this creature on the map, on bare flat ground, and no one near it unless placed. */
function alone(c: Campaign, species: SpeciesId, pos: Vec, more: Partial<Creature> = {}): Creature {
  const b = c.battle!;
  for (let y = 12; y <= 36; y++)
    for (let x = 12; x <= 34; x++) {
      const t = tileAt(c.map, x, y);
      if (t.buildingId) continue;
      t.structure = null;
      t.growth = false;
      t.elevation = 0;
      t.base = 'ground';
    }
  b.waves = [{ turn: 99, approach: 'ravine', at: { x: 24, y: 0 }, creatureIds: [], arrived: false }];
  const k = { ...b.creatures[0], id: 'k1', species, pos, hp: SPECIES[species].hp, maxHp: SPECIES[species].hp, burrowed: false, slowed: false, blinded: 0, burning: null, arrived: true, alive: true, facing: { x: 0, y: 1 }, ...more };
  b.creatures = [k];
  return k;
}
function put(c: Campaign, spots: Vec[]) {
  c.battle!.units.forEach((u, i) => (u.pos = spots[i]));
  return c.battle!.units;
}
const FAR: Vec[] = [{ x: 14, y: 34 }, { x: 15, y: 34 }, { x: 14, y: 35 }, { x: 15, y: 35 }];

describe('Thornbacks', () => {
  it('turn shots aside in front, but not at the legs, from the side, or once pointed out', () => {
    const c = at(3);
    const k = alone(c, 'thornback', { x: 16, y: 18 });
    const u = put(c, [{ x: 16, y: 22 }, ...FAR.slice(1)])[0];
    const dmg = (part: 'torso' | 'legs') => C.shotBreakdown(c, u.colonistId, 'rifle', k.id, part).damage;
    expect(C.plated(k, u.pos)).toBe(true);
    expect(dmg('torso')).toBe(1);
    expect(dmg('legs')).toBe(2);
    u.pos = { x: 20, y: 18 };
    expect(C.plated(k, u.pos)).toBe(false);
    expect(dmg('torso')).toBe(4);
    u.pos = { x: 16, y: 22 };
    k.marked = true;
    expect(dmg('torso')).toBe(4);
  });

  it('smash the wall in their way instead of walking round it', () => {
    const c = at(3);
    const k = alone(c, 'thornback', { x: 24, y: 16 }, { lame: true }); // one that walks: see below for runs
    put(c, FAR);
    for (let x = 12; x <= 34; x++) tileAt(c.map, x, 18).structure = { kind: 'wall' } as never;
    const ev = C.endTurn(c);
    expect(ev.some((e) => e.t === 'smash')).toBe(true);
    expect(k.pos.y).toBe(17);
    // however slow it is
    for (let x = 12; x <= 34; x++) tileAt(c.map, x, 18).structure = { kind: 'wall' } as never;
    k.slowed = true;
    expect(C.endTurn(c).some((e) => e.t === 'smash')).toBe(true);
  });

  /** A Thornback in line with the target building, `gap` tiles from it, and the building. */
  const lined = (gap: number, more: Partial<Creature> = {}) => {
    const c = at(3);
    const k = alone(c, 'thornback', { x: 16, y: 18 }, more);
    const id = (c.battle!.intent as { buildingId: string }).buildingId;
    const bld = c.buildings.find((x) => x.id === id)!;
    k.pos = { x: bld.pos.x + 1, y: bld.pos.y - gap };
    put(c, FAR);
    return { c, k, bld };
  };

  it('with a straight line, paw the ground first, and run the turn after', () => {
    const { c, k, bld } = lined(7);
    const from = { ...k.pos };
    const ev = C.endTurn(c);
    expect(ev.some((e) => e.t === 'paw')).toBe(true);
    expect(k.pos).toEqual(from);
    expect(k.run).toHaveLength(6);
    expect(C.runLanes(c)).toEqual(k.run);
    const hp = bld.hp;
    C.endTurn(c);
    expect(bld.hp).toBe(hp - RUN_DAMAGE);
    expect(k.pos).toEqual({ x: bld.pos.x + 1, y: bld.pos.y - 1 });
    expect(k.run ?? null).toBeNull();
    // from further away than it can run, it only walks
    const far = lined(RUN_TILES + 5);
    C.endTurn(far.c);
    expect(far.k.run ?? null).toBeNull();
  });

  it('do not run once their legs are hit, plated legs or not', () => {
    for (const plates of [false, true]) {
      const { c, k, bld } = lined(7, { hp: 60, maxHp: 60 });
      if (plates) c.adaptations.push({ id: 'leg_plates', category: 'part', value: 'legs', after: 1 });
      C.endTurn(c);
      expect(k.run).toBeTruthy();
      const u = c.battle!.units[0];
      u.pos = { x: k.pos.x + 3, y: k.pos.y };
      for (let i = 0; i < 40 && k.run; i++) {
        u.actions = 2;
        u.shot = false;
        C.fire(c, u.colonistId, 'rifle', k.id, 'legs');
      }
      expect(k.run).toBeNull();
      u.pos = FAR[0];
      const hp = bld.hp;
      C.endTurn(c);
      expect(bld.hp).toBe(hp);
      expect(k.run ?? null).toBeNull();
    }
  });

  it('that run into a wall lie stunned for a turn, with their plates open', () => {
    const { c, k, bld } = lined(7);
    const wall = { x: k.pos.x, y: k.pos.y + 3 };
    tileAt(c.map, wall.x, wall.y).structure = { kind: 'lowwall' } as never;
    C.endTurn(c);
    expect(k.run).toBeTruthy(); // the wall does not put it off
    expect(C.runBlocked(c, k)).toBe(true);
    expect(C.runLanes(c)[C.runLanes(c).length - 1]).toEqual(wall); // and what is shown ends there
    const hp = bld.hp;
    const ev = C.endTurn(c);
    expect(ev.some((e) => e.t === 'stunned')).toBe(true);
    expect(k.stunned).toBe(true);
    expect(tileAt(c.map, wall.x, wall.y).structure).toBeNull();
    expect(k.pos).toEqual({ x: wall.x, y: wall.y - 1 });
    expect(C.plated(k, { x: k.pos.x, y: k.pos.y + 2 })).toBe(false);
    C.endTurn(c);
    expect(k.stunned).toBe(false);
    expect(k.pos).toEqual({ x: wall.x, y: wall.y - 1 });
    expect(bld.hp).toBe(hp);
  });

  it('run over whoever stands in the red', () => {
    const { c, k } = lined(7);
    C.endTurn(c);
    const u = c.battle!.units[0];
    const col = c.colonists.find((x) => x.id === u.colonistId)!;
    const spot = k.run![2];
    const was = col.hp;
    u.pos = { ...spot };
    C.endTurn(c);
    expect(was - col.hp).toBe(SPECIES.thornback.attackDamage);
    expect(u.pos).not.toEqual(spot);
  });

  it('are shown a turn before they line up: the lane is the one they then take', () => {
    let seen = 0;
    for (const seed of [3, 5, 7, 11, 19]) {
      const c = at(3, seed);
      put(c, FAR);
      for (let turn = 0; turn < 7 && c.battle!.phase === 'player'; turn++) {
        const before = structuredClone(c);
        const told = c.battle!.creatures.map((k) => ({ k, next: C.comingRun(c, k) })).filter((x) => x.next);
        expect(c).toEqual(before); // looking ahead changes nothing
        C.endTurn(c);
        if (c.battle!.phase !== 'player') break; // the building fell before the others had moved
        for (const { k, next } of told) {
          seen += 1;
          expect(k.pos).toEqual(next!.at);
          expect(k.run).toEqual(next!.lane);
        }
      }
    }
    expect(seen).toBeGreaterThan(4);
    // Not for one that is lame, stunned, or already about to run.
    const { c, k } = lined(7);
    expect(C.comingRun(c, k)!.lane).toHaveLength(6);
    for (const more of [{ lame: true }, { stunned: true }, { blinded: 1 }, { run: [] }]) expect(C.comingRun(c, Object.assign(structuredClone(k), more))).toBeNull();
  });

  it('are shown before the mission too, so that a wall can be waiting', () => {
    for (const seed of [3, 5, 7]) {
      const c = newCampaign(seed);
      for (let a = 1; a < 3; a++) c.history.push({ attack: a, outcome: 'held', died: [], lost: [], downed: [], newScars: [] } as unknown as AttackSummary);
      c.attack = 3;
      const before = structuredClone(c);
      const told = C.firstRuns(c);
      expect(c).toEqual(before);
      expect(told.length).toBeGreaterThan(0);
      finishBuildPhase(c);
      C.startBattle(c);
      C.beginBattle(c);
      put(c, [{ x: 1, y: 46 }, { x: 2, y: 46 }, { x: 1, y: 45 }, { x: 2, y: 45 }]);
      const lanes: Vec[][] = [];
      for (let i = 0; i < 3; i++) {
        C.endTurn(c);
        for (const k of c.battle!.creatures) if (k.run) lanes.push(structuredClone(k.run));
      }
      expect(lanes).toContainEqual(told[0].lane);
    }
    expect(C.firstRuns(newCampaign(3))).toEqual([]); // no Thornbacks in mission 1
  });

  it('turn on whoever shouts, and leave the building alone', () => {
    const { c, k, bld } = lined(7);
    const u = c.battle!.units[0];
    u.pos = { x: k.pos.x + 5, y: k.pos.y };
    expect(C.shoutProblem(c, u.colonistId)).toMatch(/Nothing would follow/);
    expect(C.shout(c, u.colonistId)).toBeNull();
    C.endTurn(c);
    expect(C.runHits(c, k)).toBe(bld);
    const ev = C.shout(c, u.colonistId)!;
    expect(ev.find((e) => e.t === 'shout')).toMatchObject({ from: u.colonistId, turned: ['k1'] });
    expect(u.actions).toBe(1); // there is still a step to take
    expect(u.noise).toBe(NOISE.shout);
    expect(k.run).toHaveLength(RUN_TILES);
    expect(k.run![4]).toEqual(u.pos);
    expect(C.runHits(c, k)).toBeNull();
    expect(C.shoutProblem(c, u.colonistId)).toMatch(/has shouted/);
    const col = c.colonists.find((x) => x.id === u.colonistId)!;
    const [was, hp] = [col.hp, bld.hp];
    C.endTurn(c);
    expect(was - col.hp).toBe(SPECIES.thornback.attackDamage); // who stays in the red is run over
    expect(bld.hp).toBe(hp);
    expect(k.stunned ?? false).toBe(false);
    expect(k.lured ?? null).toBeNull();
  });

  it('that run at a shout end against a rock, a wall, or a building', () => {
    const go = (prepare: (c: Campaign, k: Creature) => void) => {
      const { c, k, bld } = lined(7);
      const u = c.battle!.units[0];
      u.pos = { x: k.pos.x + 5, y: k.pos.y };
      C.endTurn(c);
      prepare(c, k);
      C.shout(c, u.colonistId);
      const blocked = C.runBlocked(c, k);
      const hits = C.runHits(c, k);
      u.pos = FAR[0];
      const hp = c.buildings.map((x) => x.hp);
      C.endTurn(c);
      return { c, k, bld, blocked, hits, lost: c.buildings.reduce((n, x, i) => n + hp[i] - x.hp, 0) };
    };
    const rock = go((c, k) => (tileAt(c.map, k.pos.x + 3, k.pos.y).base = 'rock'));
    expect(rock.blocked).toBe(true);
    expect(rock.k.stunned).toBe(true);
    expect(rock.lost).toBe(0);
    expect(C.plated(rock.k, { x: rock.k.pos.x + 2, y: rock.k.pos.y })).toBe(false);
    const wall = go((c, k) => (tileAt(c.map, k.pos.x + 3, k.pos.y).structure = { kind: 'lowwall' } as never));
    expect(wall.blocked && wall.k.stunned).toBe(true);
    expect(wall.lost).toBe(0);
    // A building in between is not a safe place to hide behind: it takes the run.
    const house = go((c, k) => (tileAt(c.map, k.pos.x + 3, k.pos.y).buildingId = c.buildings[0].id));
    expect(house.hits?.id).toBe(house.c.buildings[0].id);
    expect(house.lost).toBe(RUN_DAMAGE);
    // Too far away, it does not hear.
    const { c, k } = lined(7);
    C.endTurn(c);
    const u = c.battle!.units[0];
    u.pos = { x: k.pos.x + SHOUT_TILES + 1, y: k.pos.y };
    expect(C.shoutProblem(c, u.colonistId)).toMatch(/Too far away/);
  });

  it('knock whoever stands in the red aside, and not further down it', () => {
    const { c, k } = lined(7);
    C.endTurn(c);
    const lane = [...k.run!];
    const u = c.battle!.units[0];
    const col = c.colonists.find((x) => x.id === u.colonistId)!;
    for (const p of [lane[1], lane[4]]) {
      const d = structuredClone(c);
      const v = d.battle!.units[0];
      v.pos = { ...p };
      C.endTurn(d);
      expect(lane).not.toContainEqual(v.pos);
      expect(col.hp - d.colonists.find((x) => x.id === v.colonistId)!.hp).toBe(SPECIES.thornback.attackDamage);
    }
  });

  it('stop at sunrise: mission 3 is held with creatures still alive', () => {
    const c = at(3);
    const k = alone(c, 'thornback', { x: 13, y: 13 }, { slowed: true });
    put(c, FAR);
    c.battle!.turn = 8;
    const ev = C.endTurn(c);
    expect(ev.some((e) => e.t === 'sunrise')).toBe(true);
    expect(c.battle!.outcome).toBe('held');
    expect(k.alive).toBe(true);
  });
});

describe('A low wall, put up in battle', () => {
  it('costs a store and the rest of the turn, is heard, and ends a run', () => {
    const c = at(3);
    const k = alone(c, 'thornback', { x: 16, y: 18 });
    const bld = c.buildings.find((x) => x.id === (c.battle!.intent as { buildingId: string }).buildingId)!;
    k.pos = { x: bld.pos.x + 1, y: bld.pos.y - 7 };
    const u = put(c, FAR)[0];
    C.endTurn(c);
    const spot = k.run![3];
    u.pos = { x: spot.x + 1, y: spot.y };
    c.stores = 1;
    expect(C.wallTiles(c, u.colonistId)).toContainEqual(spot);
    const ev = C.raiseWall(c, u.colonistId, spot)!;
    expect(ev.some((e) => e.t === 'wall')).toBe(true);
    expect([c.stores, u.actions, u.noise]).toEqual([0, 0, NOISE.run]);
    expect(C.runBlocked(c, k)).toBe(true);
    const hp = bld.hp;
    C.endTurn(c);
    expect([bld.hp, k.stunned]).toEqual([hp, true]);
    expect(tileAt(c.map, spot.x, spot.y).structure).toBeNull();
    // No stores, no wall.
    expect(C.wallProblem(c, u.colonistId)).toMatch(/No stores/);
    expect(C.raiseWall(c, u.colonistId, spot)).toBeNull();
  });

  it('needs clear, dry, free ground right next to them', () => {
    const c = at(3);
    const k = alone(c, 'thornback', { x: 30, y: 13 });
    const units = put(c, [{ x: 16, y: 20 }, { x: 17, y: 20 }, { x: 14, y: 34 }, { x: 15, y: 34 }]);
    const u = units[0];
    c.stores = 5;
    const why = (x: number, y: number) => C.wallProblem(c, u.colonistId, { x, y });
    expect(why(15, 20)).toBeNull();
    expect(why(18, 20)).toMatch(/right next to/);
    expect(why(17, 20)).toMatch(/standing there/);
    tileAt(c.map, 15, 20).base = 'ford';
    expect(why(15, 20)).toMatch(/clear, dry/);
    tileAt(c.map, 15, 21).base = 'rock';
    expect(why(15, 21)).toMatch(/clear, dry/);
    tileAt(c.map, 16, 21).structure = { kind: 'lowwall' } as never;
    expect(why(16, 21)).toMatch(/already a wall/);
    tileAt(c.map, 17, 21).growth = true;
    expect(why(17, 21)).toMatch(/Thorn/);
    k.pos = { x: 15, y: 19 };
    expect(why(15, 19)).toMatch(/standing there/);
    u.actions = 0;
    expect(why(16, 19)).toMatch(/no actions/);
  });
});

describe('Rootcrawlers', () => {
  it('follow a shout, which is louder than any shot', () => {
    const c = at(2);
    const k = alone(c, 'rootcrawler', { x: 22, y: 14 }, { burrowed: true });
    const [u, v] = put(c, [{ x: 20, y: 20 }, { x: 23, y: 16 }, { x: 14, y: 34 }, { x: 15, y: 34 }]);
    v.noise = NOISE.shot;
    expect(C.hears(c, k)?.colonistId).toBe(v.colonistId);
    expect(C.shout(c, u.colonistId)).toBeTruthy();
    expect(u.actions).toBe(1);
    expect(C.hears(c, k)?.colonistId).toBe(u.colonistId);
  });

  it('show a soft underside to Overwatch as they surface, and only then', () => {
    let seen = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const c = at(2, seed);
      const k = alone(c, 'rootcrawler', { x: 24, y: 17 }, { burrowed: true, hp: 40, maxHp: 40 });
      const us = put(c, [{ x: 20, y: 18 }, ...FAR.slice(1)]);
      us[0].overwatch = true;
      us[0].actions = 0;
      const ev = C.endTurn(c).filter((e) => e.t === 'shot') as { hit: boolean; damage: number }[];
      const hit = ev.find((e) => e.hit);
      if (!hit || k.burrowed) continue;
      seen += 1;
      const later = C.shotBreakdown(c, us[0].colonistId, 'rifle', k.id, 'torso', true);
      expect(later.damage).toBe(1); // the shell is closed again
      k.soft = true;
      expect(hit.damage).toBe(C.shotBreakdown(c, us[0].colonistId, 'rifle', k.id, 'torso', true).damage);
      k.soft = false;
      expect(hit.damage).toBeGreaterThanOrEqual(2 * SOFT_FACTOR);
      expect(k.soft).toBe(false);
    }
    expect(seen).toBeGreaterThan(3);
  });

  const digger = (c: Campaign, more = {}) => alone(c, 'rootcrawler', { x: 24, y: 12 }, { burrowed: true, air: AIR, ...more });

  it('follow the loudest colonist they hear, and the nearest of two just as loud', () => {
    const c = at(2, 1);
    const k = digger(c);
    const us = put(c, [{ x: 20, y: 18 }, { x: 27, y: 19 }, { x: 24, y: 20 }, { x: 24, y: 40 }]);
    expect(C.hears(c, k)).toBeNull();
    us[2].noise = NOISE.step;
    expect(C.hears(c, k)).toBe(us[2]);
    us[1].noise = NOISE.shot;
    us[0].noise = NOISE.run;
    expect(C.hears(c, k)).toBe(us[1]);
    us[0].noise = NOISE.shot;
    us[1].pos = { x: 24, y: 16 };
    expect(C.hears(c, k)).toBe(us[1]);
    us[3].noise = NOISE.shot; // too far away to be heard
    us[0].noise = us[1].noise = us[2].noise = 0;
    expect(C.hears(c, k)).toBeNull();
    // asking what a move would do changes nothing
    expect(C.hears(c, k, { id: us[3].colonistId, pos: { x: 24, y: 18 }, noise: NOISE.run })).toBe(us[3]);
    expect(us[3].pos).toEqual({ x: 24, y: 40 });
    // up on the ground it has eyes
    k.burrowed = false;
    us[1].noise = NOISE.shot;
    expect(C.hears(c, k)).toBeNull();
  });

  it('hear a walk, a run, and a shot, but not Overwatch, and forget it by the next turn', () => {
    const c = at(2, 1);
    digger(c, { pos: { x: 2, y: 2 } });
    const us = put(c, [{ x: 20, y: 18 }, { x: 27, y: 19 }, { x: 24, y: 20 }, { x: 30, y: 30 }]);
    C.overwatch(c, us[0].colonistId);
    expect(us[0].noise ?? 0).toBe(0);
    const r = C.moveRange(c, us[1].colonistId);
    C.moveUnit(c, us[1].colonistId, r.walk[0]);
    expect(us[1].noise).toBe(NOISE.step);
    C.moveUnit(c, us[2].colonistId, C.moveRange(c, us[2].colonistId).dash[0]);
    expect(us[2].noise).toBe(NOISE.run);
    C.endTurn(c);
    expect(us.map((u) => u.noise ?? 0)).toEqual([0, 0, 0, 0]);
  });

  it('can be led away from what they came for', () => {
    const end = (noise: number) => {
      const c = at(2, 3);
      const k = digger(c, { pos: { x: 24, y: 10 } });
      const us = put(c, [{ x: 14, y: 14 }, ...FAR.slice(1)]);
      us[0].noise = noise;
      C.endTurn(c);
      return k.pos.x;
    };
    expect(end(NOISE.run)).toBeLessThan(end(0));
  });

  it('close their shell to bullets, not to blasts, and dig in again after a turn above ground', () => {
    const c = at(2, 1);
    const k = alone(c, 'rootcrawler', { x: 24, y: 14 }, { hp: 40, maxHp: 40 });
    const us = put(c, [{ x: 24, y: 17 }, ...FAR.slice(1)]);
    expect(C.shelled(k)).toBe(true);
    for (const part of ['torso', 'head', 'legs'] as const) expect(C.shotBreakdown(c, us[0].colonistId, 'rifle', k.id, part).damage).toBe(1);
    k.marked = true;
    expect(C.shelled(k)).toBe(false);
    k.marked = false;
    C.endTurn(c);
    expect(k.burrowed).toBe(true);
    expect(k.air).toBe(AIR);
  });

  it('come up for air sooner or later, however long they are led about', () => {
    const c = at(2, 1);
    const k = digger(c, { air: 1 });
    const us = put(c, [{ x: 24, y: 23 }, ...FAR.slice(1)]);
    us[0].noise = NOISE.run;
    C.endTurn(c);
    expect(k.burrowed).toBe(false);
  });
});

describe('Skimmers', () => {
  it('snatch only someone who stands alone, and let go when their legs are hit', () => {
    let snatched = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const c = at(4, seed);
      const k = alone(c, 'skimmer', { x: 16, y: 16 });
      const us = put(c, [{ x: 18, y: 18 }, { x: 30, y: 33 }, { x: 31, y: 33 }, { x: 31, y: 34 }]);
      C.endTurn(c);
      if (!k.carrying) continue;
      snatched += 1;
      expect(k.carrying).toBe(us[0].colonistId);
      expect(us[0].actions).toBe(0);
      expect(C.moveProblem(c, us[0].colonistId, { x: 20, y: 20 })).toMatch(/claws/);
      while (k.carrying && k.alive) {
        us[1].pos = { x: k.pos.x + 1, y: k.pos.y };
        us[1].actions = 2;
        us[1].shot = false;
        C.fire(c, us[1].colonistId, us[1].colonistId === 'lindqvist' ? 'pistol' : 'rifle', k.id, 'legs');
      }
      expect(us[0].carriedBy).toBeNull();
    }
    expect(snatched).toBeGreaterThan(5);
    const c = at(4);
    const k = alone(c, 'skimmer', { x: 16, y: 16 });
    put(c, [{ x: 18, y: 18 }, { x: 19, y: 18 }, { x: 18, y: 19 }, { x: 19, y: 19 }]);
    const ev = C.endTurn(c);
    expect(k.carrying ?? null).toBeNull();
    expect(ev.some((e) => e.t === 'snatch')).toBe(false);
  });

  it('drag the nearest one out of a group in the open, but not through anything solid', () => {
    const group = [{ x: 24, y: 18 }, { x: 25, y: 18 }, { x: 24, y: 19 }, { x: 25, y: 19 }];
    const run = (setup: (c: Campaign) => void, from = { x: 17, y: 18 }) => {
      const c = at(4);
      const k = alone(c, 'skimmer', from);
      const us = put(c, group);
      setup(c);
      const who = C.draggedAlone(c, k.pos)?.colonistId ?? null;
      expect(us.map((u) => u.pos)).toEqual(group); // asking moves no one
      const ev = C.endTurn(c);
      const e = ev.find((x) => x.t === 'drag') as { to: string; at: Vec } | undefined;
      return { c, k, us, who, drag: e };
    };
    const open = run(() => {});
    expect(open.drag?.to).toBe(open.us[0].colonistId);
    expect(open.who).toBe(open.us[0].colonistId);
    expect(open.us[0].pos).toEqual({ x: 22, y: 18 });
    expect(C.isAlone(open.c.battle!, open.us[0])).toBe(true);
    // a low wall is enough
    const wall = run((c) => (tileAt(c.map, 23, 18).structure = { kind: 'lowwall' } as never));
    expect(wall.who).toBeNull();
    expect(wall.drag).toBeUndefined();
    expect(wall.us[0].pos).toEqual(group[0]);
  });

  it('leave whoever was dragged out a turn to get back', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const c = at(4, seed);
      const k = alone(c, 'skimmer', { x: 17, y: 18 });
      c.battle!.creatures.push({ ...k, id: 'k2', pos: { x: 17, y: 20 } }, { ...k, id: 'k3', pos: { x: 17, y: 16 } });
      const us = put(c, [{ x: 24, y: 18 }, { x: 25, y: 18 }, { x: 24, y: 19 }, { x: 25, y: 19 }]);
      const ev = C.endTurn(c);
      const dragged = ev.filter((e) => e.t === 'drag').map((e) => (e as { to: string }).to);
      expect(dragged.length).toBeGreaterThan(0);
      expect(new Set(dragged).size).toBe(dragged.length);
      for (const id of dragged) {
        const u = us.find((x) => x.colonistId === id)!;
        expect(u.carriedBy ?? null).toBeNull();
        expect(u.actions).toBe(2);
        expect(u.dragged).toBe(false);
      }
    }
  });

  it('set someone down unhurt when hit in the legs, and drop them when shot dead', () => {
    const run = (part: 'legs' | 'torso', hp: number) => {
      const c = at(4);
      const k = alone(c, 'skimmer', { x: 16, y: 16 }, { hp });
      const us = put(c, [{ x: 16, y: 16 }, { x: 17, y: 16 }, ...FAR.slice(2)]);
      k.carrying = us[0].colonistId;
      us[0].carriedBy = k.id;
      const who = c.colonists.find((x) => x.id === us[0].colonistId)!;
      const before = who.hp;
      for (let i = 0; i < 60 && k.carrying; i++) {
        us[1].actions = 2;
        us[1].shot = false;
        C.fire(c, us[1].colonistId, 'pistol', k.id, part);
      }
      return { alive: k.alive, carried: us[0].carriedBy, lost: before - who.hp };
    };
    expect(run('legs', 3)).toEqual({ alive: true, carried: null, lost: 0 });
    // Even if the hit to the legs is the one that kills it.
    expect(run('legs', 1)).toEqual({ alive: false, carried: null, lost: 0 });
    expect(run('torso', 1)).toEqual({ alive: false, carried: null, lost: FALL_DAMAGE });
  });

  it('win with half of the squad, and drop the rest: the others can go and get them back', () => {
    const c = at(4);
    const k = alone(c, 'skimmer', { x: 8, y: 20 });
    const b = c.battle!;
    b.creatures.push({ ...k, id: 'k2', pos: { x: 5, y: 20 } }, { ...k, id: 'k3', pos: { x: 24, y: 24 } }, { ...k, id: 'k4', pos: { x: 26, y: 26 } });
    b.units.forEach((u, i) => {
      b.creatures[i].carrying = u.colonistId;
      u.carriedBy = b.creatures[i].id;
      u.pos = { ...b.creatures[i].pos };
    });
    const names = b.units.map((u) => u.colonistId);
    C.endTurn(c);
    expect(b.outcome).toBe('intent_reached');
    expect([...b.taken].sort()).toEqual([names[0], names[1]].sort());
    concludeAttack(c);
    expect(c.colonists.filter((x) => x.status === 'active').map((x) => x.id).sort()).toEqual([names[2], names[3]].sort());
    expect(campaignOver(c)).toBeNull();
  });

  it('take someone off the map alive; burning the nest brings them back', () => {
    const c = at(4);
    const k = alone(c, 'skimmer', { x: 3, y: 20 });
    const us = put(c, [{ x: 3, y: 20 }, ...FAR.slice(1)]);
    k.carrying = us[0].colonistId;
    us[0].carriedBy = k.id;
    C.endTurn(c);
    const col = c.colonists.find((x) => x.id === 'okafor')!;
    expect(col.status).toBe('taken');
    expect(k.gone).toBe(true);
    expect(c.battle!.taken).toEqual(['okafor']);

    const n = at(5);
    n.colonists[0].status = 'taken';
    n.battle!.units = n.battle!.units.filter((u) => u.colonistId !== 'okafor');
    const nest = n.battle!.nest!;
    nest.hp = 1;
    const u = n.battle!.units[0];
    u.pos = { x: nest.pos.x - 1, y: nest.pos.y };
    C.burnNest(n, u.colonistId);
    expect(n.colonists[0].status).toBe('active');
    expect(n.battle!.outcome).toBe('held');
  });

  it('are harder to hit in the air, but not from Overwatch or raised ground', () => {
    const c = at(4);
    const k = alone(c, 'skimmer', { x: 16, y: 18 });
    const u = put(c, [{ x: 16, y: 22 }, ...FAR.slice(1)])[0];
    const chance = (reaction = false) => C.shotBreakdown(c, u.colonistId, 'rifle', k.id, 'torso', reaction).chance;
    const plain = chance();
    expect(chance(true)).toBe(plain + 20);
    tileAt(c.map, 16, 22).elevation = 1;
    expect(chance()).toBe(plain + 15);
  });
});

describe('Sporecasters', () => {
  it('throw at the thickest group, every other turn; whoever stays in the cloud is hurt', () => {
    const c = at(5);
    const k = alone(c, 'sporecaster', { x: 16, y: 16 });
    const us = put(c, [{ x: 16, y: 22 }, { x: 22, y: 24 }, { x: 22, y: 25 }, { x: 21, y: 25 }]);
    C.endTurn(c);
    const b = c.battle!;
    expect(b.clouds.length).toBe(1);
    expect(C.inCloud(b, us[1].pos) && C.inCloud(b, us[2].pos) && C.inCloud(b, us[3].pos)).toBe(true);
    expect(C.inCloud(b, us[0].pos)).toBe(false);
    us[1].pos = { x: 28, y: 28 };
    const hp = (i: number) => c.colonists.find((x) => x.id === us[i].colonistId)!.hp;
    const before = [hp(1), hp(2)];
    C.endTurn(c);
    expect(hp(1)).toBe(before[0]);
    expect(hp(2)).toBe(before[1] - 2 * SPORE_DAMAGE); // two of them still share it
    expect(k.alive && b.clouds.length).toBe(1); // it had to fill up again
  });

  it('hurt each of you by one for every colonist in the same cloud', () => {
    const c = at(5);
    alone(c, 'sporecaster', { x: 16, y: 40 });
    const us = put(c, [{ x: 22, y: 24 }, { x: 22, y: 25 }, { x: 21, y: 25 }, { x: 28, y: 28 }]);
    const b = c.battle!;
    b.clouds = [{ at: { x: 22, y: 25 }, turns: 2 }, { at: { x: 28, y: 28 }, turns: 2 }];
    expect(us.map((u) => C.sporeDamage(b, u))).toEqual([3, 3, 3, 1]);
    // What it would be somewhere else: the hover text and the bots ask before they step.
    expect(C.sporeDamage(b, us[3], { x: 21, y: 24 })).toBe(4);
    expect(C.sporeDamage(b, us[0], { x: 24, y: 24 })).toBe(0);
    const hp = () => us.map((u) => c.colonists.find((x) => x.id === u.colonistId)!.hp);
    const before = hp();
    C.endTurn(c);
    expect(hp()).toEqual([before[0] - 3, before[1] - 3, before[2] - 3, before[3] - 1]);
  });

  it('back away from whoever comes close', () => {
    const c = at(5);
    const k = alone(c, 'sporecaster', { x: 22, y: 16 });
    const us = put(c, [{ x: 22, y: 18 }, ...FAR.slice(1)]);
    C.endTurn(c);
    expect(dist(k.pos, us[0].pos)).toBeGreaterThan(4);
  });
});

describe('the nest', () => {
  it('stands outside the colony, burns only from next to it, and once per colonist per turn', () => {
    for (let seed = 1; seed <= 9; seed++) {
      const c = at(5, seed);
      const b = c.battle!;
      const nest = b.nest!;
      expect(chebyshev(nest.pos, { x: 24, y: 24 })).toBeGreaterThan(10);
      const u = b.units[0];
      expect(C.burnProblem(c, u.colonistId)).toMatch(/next to the nest/);
      u.pos = { x: nest.pos.x - 1, y: nest.pos.y };
      expect(C.burnNest(c, u.colonistId)).not.toBeNull();
      expect(C.burnProblem(c, u.colonistId)).toMatch(/once this turn/);
      expect(nest.hp).toBe(nest.maxHp - 1);
    }
  });

  it('bursts at the end of the last turn, and then the ship comes later', () => {
    const c = at(5);
    alone(c, 'grazer', { x: 13, y: 13 }, { blinded: 9 });
    put(c, FAR);
    c.battle!.turn = 10;
    C.endTurn(c);
    expect(c.battle!.outcome).toBe('intent_reached');
    const soon = C.missionGoal(at(6)) as { until: number };
    concludeAttack(c);
    const late = C.missionGoal(c, 6) as { until: number };
    expect(late.until).toBeGreaterThan(soon.until);
    // nothing of the nest is left on the map
    expect(c.map.tiles.some((t) => t.buildingId === C.NEST_ID)).toBe(false);
  });
});

describe('the Walking Hill', () => {
  const hill = (c: Campaign) => c.battle!.creatures.find((k) => k.species === 'hill')!;

  it('comes for the beacon and hurts exactly the tiles it showed', () => {
    const c = at(6);
    const k = hill(c);
    const b = c.battle!;
    expect(chooseIntent(c)).toMatchObject({ kind: 'building', buildingId: c.buildings.find((x) => x.kind === 'beacon')!.id });
    b.creatures = [k];
    b.waves = [];
    const danger = C.hillDanger(c);
    const start = { ...k.pos };
    expect(k.next).not.toEqual(start);
    const spot = danger.find((p) => !C.bodyTiles(k).some((q) => q.x === p.x && q.y === p.y) && !tileAt(c.map, p.x, p.y).buildingId)!;
    const us = put(c, [spot, ...FAR.slice(1)]);
    const hp = c.colonists[0].hp;
    const step = { ...k.next! };
    C.endTurn(c);
    expect(k.pos).toEqual(step);
    expect(c.colonists[0].hp).toBe(Math.max(0, hp - SPECIES.hill.attackDamage));
    expect(us.slice(1).every((u) => !u.everDowned)).toBe(true);
  });

  it('kneels when its legs have had enough, loses a turn, and opens its heart', () => {
    const c = at(6);
    const k = hill(c);
    c.battle!.creatures = [k];
    c.battle!.waves = [];
    const u = put(c, [{ x: k.pos.x + 3, y: k.pos.y }, ...FAR.slice(1)])[0];
    expect(C.shotBreakdown(c, u.colonistId, 'rifle', k.id, 'head').damage).toBe(1);
    k.legHurt = HILL_KNEEL - 1;
    while (!k.kneeling) {
      u.actions = 2;
      u.shot = false;
      C.fire(c, u.colonistId, 'rifle', k.id, 'legs');
    }
    expect(C.hillDanger(c)).toEqual([]);
    expect(C.shotBreakdown(c, u.colonistId, 'rifle', k.id, 'head').damage).toBe(9);
    const p = { ...k.pos };
    C.endTurn(c);
    expect(k.pos).toEqual(p);
    expect(k.kneeling).toBe(false);
  });

  it('is the end of it: bring it down, or hold until the ship lands, and the campaign is won', () => {
    const c = at(6);
    const k = hill(c);
    k.hp = 1;
    const u = put(c, [{ x: k.pos.x + 3, y: k.pos.y }, ...FAR.slice(1)])[0];
    while (k.alive) {
      u.actions = 2;
      u.shot = false;
      C.fire(c, u.colonistId, 'rifle', k.id, 'torso');
    }
    expect(c.battle!.outcome).toBe('held');
    concludeAttack(c);
    expect(campaignOver(c)).toBe('won');

    const d = at(6);
    alone(d, 'grazer', { x: 13, y: 13 }, { blinded: 9 });
    put(d, FAR);
    d.battle!.turn = 10;
    expect(C.endTurn(d).some((e) => e.t === 'ship')).toBe(true);
    // The ship is down, and it is won once they are on board (more in finale.test.ts).
    expect(d.battle!.outcome).toBeNull();
    const beacon = C.beaconOf(d)!;
    for (const u of [...d.battle!.units]) {
      u.pos = { x: beacon.pos.x - 1, y: beacon.pos.y };
      C.board(d, u.colonistId);
    }
    expect(d.battle!.outcome).toBe('held');
    concludeAttack(d);
    expect(campaignOver(d)).toBe('won');

    const lost = at(6);
    lost.battle!.outcome = 'intent_reached';
    lost.battle!.phase = 'over';
    concludeAttack(lost);
    expect(campaignOver(lost)).toBe('stranded');
  });
});

describe('six missions', () => {
  it('introduce one species at a time: each is met in its own mission before any other mission mixes it in', () => {
    const met = new Set<string>();
    for (let n = 1; n <= TOTAL_ATTACKS; n++) {
      const def = MISSION_DEFS[n];
      expect(met.has(def.meet)).toBe(false);
      const others = def.waves.flatMap((w) => w.creatures.map((g) => g.species)).filter((s) => s !== def.meet);
      for (const s of others) expect(met.has(s)).toBe(true);
      expect(def.waves.some((w) => w.creatures.some((g) => g.species === def.meet))).toBe(true);
      met.add(def.meet);
    }
    expect(met.size).toBe(6);
    expect(new Set(Object.values(MISSION_DEFS).map((d) => d.goal.kind)).size).toBe(5);
  });

  it('need the beacon placed before the last one, and offer it only then', () => {
    const c = newCampaign(2);
    const free = () => {
      for (let y = 15; y < 33; y++) for (let x = 15; x < 33; x++) if (canDrop(c, 'beacon', { x, y })) return { x, y };
      return null;
    };
    expect(free()).toBeNull();
    expect(notReady(c)).toBeNull();
    for (let a = 1; a < 6; a++) c.history.push({ attack: a, outcome: 'held', died: [] } as unknown as AttackSummary);
    c.stores = 0;
    expect(notReady(c)).toMatch(/beacon/i);
    expect(dropBuilding(c, 'beacon', free()!)).not.toBeNull();
    expect(notReady(c)).toBeNull();
  });
});

describe('what colonists learn', () => {
  it('offers one colonist one of two things per mission, then the whole squad', () => {
    const c = newCampaign(1);
    const seen: (string | null)[] = [];
    for (;;) {
      const o = nextOffer(c);
      if (!o) break;
      seen.push(o.colonistId);
      c.offer = o;
      expect(learn(c, 'tough') || o.colonistId !== null).toBe(true);
      if (c.offer) expect(learn(c, o.options[1])).toBe(true);
      expect(c.offer).toBeNull();
    }
    expect(seen).toEqual(['okafor', 'lindqvist', 'haddad', 'moreau', null]);
    expect(c.colonists[0].maxHp).toBe(9);
  });

  function with_(perk: Campaign['colonists'][0]['perks'], who: string, n = 3) {
    const c = newCampaign(5);
    c.colonists.find((x) => x.id === who)!.perks = perk;
    finishBuildPhase(c);
    c.attack = n;
    C.startBattle(c);
    C.beginBattle(c);
    return { c, u: c.battle!.units.find((x) => x.colonistId === who)! };
  }

  it('double watch shoots at two creatures, never twice at the same one', () => {
    const { c, u } = with_(['double_watch'], 'okafor');
    alone(c, 'thornback', { x: 24, y: 14 }, { lame: true });
    const b = c.battle!;
    b.creatures.push({ ...b.creatures[0], id: 'k2', pos: { x: 26, y: 14 } }, { ...b.creatures[0], id: 'k3', pos: { x: 22, y: 14 } });
    put(c, [{ x: 24, y: 20 }, ...FAR.slice(1)]);
    C.overwatch(c, u.colonistId);
    const shots = C.endTurn(c).filter((e) => e.t === 'shot') as { to: string }[];
    expect(shots.length).toBe(2);
    expect(new Set(shots.map((s) => s.to)).size).toBe(2);
  });

  it('shoot and move keeps an action, but not a second shot', () => {
    const { c, u } = with_(['fire_move'], 'lindqvist');
    const k = alone(c, 'thornback', { x: 16, y: 18 });
    put(c, FAR);
    u.pos = { x: 16, y: 24 };
    expect(C.fire(c, u.colonistId, 'pistol', k.id, 'torso')).not.toBeNull();
    expect(u.actions).toBe(1);
    expect(C.fire(c, u.colonistId, 'pistol', k.id, 'torso')).toBeNull();
    expect(C.overwatch(c, u.colonistId)).toBeNull();
    expect(C.moveUnit(c, u.colonistId, { x: 16, y: 26 })).not.toBeNull();
  });

  it('a field medic gets someone back on their feet, once', () => {
    const { c, u } = with_(['medic'], 'moreau');
    alone(c, 'thornback', { x: 13, y: 13 });
    const t = c.battle!.units[0];
    put(c, FAR);
    for (let i = 0; i < 2; i++) {
      t.downed = true;
      t.bleed = 3;
      c.colonists[0].hp = 0;
      u.actions = 2;
      expect(C.stabilize(c, u.colonistId, t.colonistId)).not.toBeNull();
      expect(t.downed).toBe(i === 1);
    }
    expect(t.stabilized).toBe(true);
  });

  it('quick repair mends a building in battle, twice', () => {
    const { c, u } = with_(['patch'], 'haddad');
    alone(c, 'thornback', { x: 13, y: 13 });
    const hab = c.buildings.find((b) => b.kind === 'habitat')!;
    expect(C.patchProblem(c, u.colonistId)).toEqual(expect.any(String));
    u.pos = { x: hab.pos.x - 1, y: hab.pos.y };
    expect(C.patchProblem(c, u.colonistId)).toMatch(/not damaged/);
    hab.hp = 5;
    u.actions = 2;
    C.patchBuilding(c, u.colonistId);
    C.patchBuilding(c, u.colonistId);
    expect(hab.hp).toBe(13);
    u.actions = 2;
    expect(C.patchProblem(c, u.colonistId)).toMatch(/no repair parts/);
  });

  it('the help setting makes shots easier and bleeding slower, and nothing else', () => {
    const { c, u } = with_([], 'okafor');
    const k = alone(c, 'thornback', { x: 16, y: 18 });
    put(c, [{ x: 16, y: 22 }, ...FAR.slice(1)]);
    const without = C.shotBreakdown(c, u.colonistId, 'rifle', k.id, 'torso').chance;
    c.help = true;
    expect(C.shotBreakdown(c, u.colonistId, 'rifle', k.id, 'torso').chance).toBe(Math.min(95, without + 15));
  });
});
