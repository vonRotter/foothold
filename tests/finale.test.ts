// The last two missions: what is announced comes true, what can be carried, the way back, and the ship.
import { describe, expect, it } from 'vitest';
import { campaignOver, concludeAttack, dropBuilding, finishBuildPhase, newCampaign } from '../src/sim/campaign';
import * as C from '../src/sim/combat';
import { CARRY_DELAY, CARRY_WEAR, MISSION_DEFS, NEST_FLAMER, NEST_GRENADE, SHIP_DELAY, SPECIES } from '../src/sim/data';
import { dareState } from '../src/sim/dares';
import { lessonOf, turningPoint } from '../src/sim/lesson';
import { adjacent, buildingTiles, dist, inColony, tileAt, touchesBuilding } from '../src/sim/map';
import { canStand } from '../src/sim/path';
import { deserialize, serialize } from '../src/sim/save';
import type { AttackSummary, Campaign, Creature, Vec } from '../src/sim/types';

function at(n: number, seed = 5, beacon?: Vec): Campaign {
  const c = newCampaign(seed);
  for (let a = 1; a < n; a++) c.history.push({ attack: a, outcome: 'held', died: [], lost: [], downed: [], newScars: [] } as unknown as AttackSummary);
  c.attack = n;
  if (n === 6 && beacon) dropBuilding(c, 'beacon', beacon);
  if (n === 6) for (let y = 15, done = !!C.beaconOf(c); y < 33 && !done; y++) for (let x = 15; x < 33 && !done; x++) done = !!dropBuilding(c, 'beacon', { x, y });
  finishBuildPhase(c);
  C.startBattle(c);
  C.beginBattle(c);
  return c;
}
const hillOf = (c: Campaign) => c.battle!.creatures.find((k) => k.species === 'hill')!;
/** Only the Hill, and no one who gets in its way. */
function onlyHill(c: Campaign) {
  const b = c.battle!;
  b.creatures = b.creatures.filter((k) => k.species === 'hill');
  b.waves = [{ ...b.waves[0], creatureIds: [], arrived: true }, { turn: 99, approach: 'ravine', at: { x: 24, y: 0 }, creatureIds: [], arrived: false }];
}
/** Free ground next to the beacon. */
function beside(c: Campaign): Vec[] {
  const x = C.beaconOf(c)!;
  return C.areaTiles(c, x.pos, 2).filter((p) => touchesBuilding(p, x) && canStand(c.map, p) && !C.occupiedAt(c.battle!, p));
}
function aside(c: Campaign) {
  const spots: Vec[] = [];
  const k = hillOf(c);
  for (let y = 40; y < 47; y++) for (let x = 2; x < 46; x++) if (canStand(c.map, { x, y }) && dist({ x, y }, k.pos) > 14) spots.push({ x, y });
  c.battle!.units.forEach((u, i) => (u.pos = spots[i]));
}

describe('who will be bitten', () => {
  it('is worked out as it then happens, and the question changes nothing', () => {
    let told = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const c = at(5, seed);
      const b = c.battle!;
      b.creatures = b.creatures.filter((k) => k.species === 'grazer');
      b.waves = [{ turn: 99, approach: 'ravine', at: { x: 24, y: 0 }, creatureIds: [], arrived: false }];
      b.creatures.forEach((k, i) => Object.assign(k, { arrived: true, pos: { x: 21 + i * 2, y: 14 + (seed % 3) } }));
      // enough health that no one goes down half way through the bites
      for (const x of c.colonists) x.hp = x.maxHp = 30;
      const before = JSON.stringify(c);
      const said = C.comingBites(c);
      C.comingBites(c, { id: b.units[0].colonistId, pos: { x: 24, y: 30 } });
      expect(JSON.stringify(c)).toBe(before);
      const got = new Map<string, string[]>();
      for (const e of C.endTurn(c)) if (e.t === 'strike' && e.kind === 'bite') got.set(e.to, [...(got.get(e.to) ?? []), e.from]);
      expect([...got].sort()).toEqual(said.map((x) => [x.id, x.by]).sort());
      for (const x of said) expect(x.damage).toBe(x.by.length * SPECIES.grazer.attackDamage);
      told += said.length;
    }
    expect(told).toBeGreaterThan(5);
  });

  it('can be asked for another tile, before anyone moves', () => {
    const c = at(5);
    const b = c.battle!;
    b.creatures = b.creatures.filter((k) => k.species === 'grazer').slice(0, 1);
    const spots: Vec[] = [];
    for (let y = 16; y < 32; y++) for (let x = 16; x < 32; x++) if (canStand(c.map, { x, y })) spots.push({ x, y });
    const u = b.units[0];
    b.units = [u];
    u.pos = spots[0];
    Object.assign(b.creatures[0], { arrived: true, pos: spots.find((p) => dist(p, u.pos) > 2 && dist(p, u.pos) < 4)! });
    expect(C.comingBites(c).map((x) => x.id)).toEqual([u.colonistId]);
    const far = spots.filter((p) => dist(p, b.creatures[0].pos) > 14)[0];
    expect(C.comingBites(c, { id: u.colonistId, pos: far })).toEqual([]);
  });
});

describe('fire on the nest', () => {
  it('a flamer counts for two, a grenade for one, a bullet for nothing', () => {
    for (const [weapon, fires] of [['flamer', NEST_FLAMER], ['grenade', NEST_GRENADE]] as const) {
      const c = at(5);
      const b = c.battle!;
      b.creatures = b.creatures.filter((k) => k.species === 'sporecaster');
      b.creatures.forEach((k, i) => (k.pos = { x: 1 + i, y: 1 }));
      const nest = b.nest!;
      const u = b.units.find((x) => (x.charges[weapon] ?? 0) > 0)!;
      const spot = C.areaTiles(c, nest.pos, 4).find((p) => canStand(c.map, p) && dist(p, nest.pos) > 2.5 && ((u.pos = p), C.canThrow(c, u.colonistId, weapon, nest.pos)));
      expect(spot).toBeTruthy();
      expect(C.burnProblem(c, u.colonistId)).toMatch(/flamer or a grenade/);
      expect(C.reachesNest(c, weapon, nest.pos)).toBe(true);
      const hp = nest.hp;
      const left = u.charges[weapon]!;
      C.throwArea(c, u.colonistId, weapon, nest.pos);
      expect(nest.hp).toBe(hp - fires);
      expect(u.charges[weapon]).toBe(left - 1);
      // the last fire may be one of these
      nest.hp = 1;
      Object.assign(u, { actions: 2, shot: false });
      u.charges[weapon] = 1;
      C.throwArea(c, u.colonistId, weapon, nest.pos);
      expect(nest.hp).toBe(0);
      expect(b.outcome).toBe('held');
    }
  });
});

describe('turning back', () => {
  it('is for everyone inside the line; the mission is lost, the people are not, and the ship comes later', () => {
    const c = at(5);
    const b = c.battle!;
    const home = b.units.map((u) => ({ ...u.pos }));
    Object.assign(b.units[1], { downed: true, everDowned: true });
    b.units[0].pos = { x: b.nest!.pos.x - 1, y: b.nest!.pos.y };
    expect(inColony(b.units[0].pos)).toBe(false);
    expect(C.turnBackProblem(c)).toMatch(new RegExp(`Still outside: ${C.nameOf(c, b.units[0].colonistId)}`));
    expect(C.turnBack(c)).toBeNull();
    b.units[0].pos = home[0];
    expect(C.turnBack(c)).not.toBeNull();
    expect(b.outcome).toBe('intent_reached');
    const s = concludeAttack(c);
    expect(s.turnedBack).toBe(true);
    expect(s.died).toEqual([]);
    expect(s.newScars).toHaveLength(1);
    expect(s.lesson!.why).toMatch(/gave the nest up/);
    expect(campaignOver(c)).toBeNull();
    expect(C.missionGoal(c, 6)).toEqual({ kind: 'ship', until: (MISSION_DEFS[6].goal as { until: number }).until + SHIP_DELAY });
  });

  it('is not a way round the mission: something has to have been tried, or gone wrong', () => {
    const c = at(5);
    const b = c.battle!;
    expect(C.turnBackProblem(c)).toMatch(/Go and try/);
    expect(C.turnBack(c)).toBeNull();
    b.nest!.hp -= 1;
    expect(C.turnBackProblem(c)).toBeNull();
    b.nest!.hp += 1;
    b.units[0].everDowned = true;
    expect(C.turnBackProblem(c)).toBeNull();
  });

  it('is only for the nest', () => {
    expect(C.turnBackProblem(at(3))).toMatch(/no nest/);
  });
});

describe('carrying', () => {
  it('someone who is down goes along, for both actions, and is set down beside whoever carries them', () => {
    const c = at(3);
    const b = c.battle!;
    const [u, t] = b.units;
    Object.assign(t, { downed: true, bleed: 3, actions: 0 });
    c.colonists.find((x) => x.id === t.colonistId)!.hp = 0;
    t.pos = C.moveRange(c, u.colonistId).walk.find((p) => adjacent(p, u.pos))!;
    const load = { kind: 'person', id: t.colonistId } as const;
    expect(C.loads(c, u.colonistId)).toEqual([load]);
    u.actions = 1;
    expect(C.carryProblem(c, u.colonistId, load)).toMatch(/both actions/);
    u.actions = 2;
    const spots = C.carrySpots(c, u.colonistId, load);
    const far = spots.reduce((p, q) => (dist(q.at, u.pos) > dist(p.at, u.pos) ? q : p));
    expect(dist(far.at, u.pos)).toBeGreaterThan(3);
    C.carry(c, u.colonistId, load, far.at);
    expect(u.pos).toEqual(far.at);
    expect(adjacent(t.pos, u.pos)).toBe(true);
    expect(u.actions).toBe(0);
    expect([t.downed, t.bleed]).toEqual([true, 3]); // carried is not cured
  });

  it('the beacon can be moved: it costs health and a turn, and the Hill turns after it', () => {
    const c = at(6, 5);
    const b = c.battle!;
    const x = C.beaconOf(c)!;
    const u = b.units[0];
    const load = { kind: 'beacon' } as const;
    expect(C.carryProblem(c, u.colonistId, load)).toMatch(/next to the beacon/);
    u.pos = beside(c)[0];
    const until = (b.goal as { until: number }).until;
    const old = buildingTiles(x);
    const spots = C.carrySpots(c, u.colonistId, load);
    expect(spots.length).toBeGreaterThan(5);
    for (const s of spots) for (const p of buildingTiles({ ...x, pos: s.at })) expect(inColony(p)).toBe(true);
    const spot = spots.reduce((p, q) => (dist(q.at, x.pos) > dist(p.at, x.pos) ? q : p));
    const told = C.raceIfCarried(c, spot.at)!;
    const hp = x.hp;
    expect(C.carry(c, u.colonistId, load, spot.at)).not.toBeNull();
    expect(x.pos).toEqual(spot.at);
    expect(x.hp).toBe(hp - CARRY_WEAR);
    expect((b.goal as { until: number }).until).toBe(until + CARRY_DELAY);
    expect(touchesBuilding(u.pos, x)).toBe(true);
    for (const p of old) if (!buildingTiles(x).some((q) => q.x === p.x && q.y === p.y)) expect(tileAt(c.map, p.x, p.y).buildingId).toBeNull();
    for (const p of buildingTiles(x)) expect(tileAt(c.map, p.x, p.y).buildingId).toBe(x.id);
    // what the preview said is what the race is now
    expect(C.hillRace(c)).toEqual(told);
    u.actions = 2;
    x.hp = CARRY_WEAR;
    expect(C.carryProblem(c, u.colonistId, load)).toMatch(/not survive/);
  });
});

describe('the race for the beacon', () => {
  it('is told as it then happens, if no one does anything about it', () => {
    let stops = 0;
    for (let seed = 1; seed <= 8; seed++)
      for (const beacon of [undefined, { x: 22, y: 30 }, { x: 28, y: 19 }, { x: 25, y: 21 }]) {
        const c = at(6, seed, beacon);
        onlyHill(c);
        const b = c.battle!;
        if (beacon?.x === 25) {
          // carried round the habitat, so that the habitat stands in the way
          b.units[0].pos = beside(c)[0];
          const spots = C.carrySpots(c, b.units[0].colonistId, { kind: 'beacon' });
          const hidden = spots.find((s) => C.raceIfCarried(c, s.at)!.stops.length);
          if (hidden) C.carry(c, b.units[0].colonistId, { kind: 'beacon' }, hidden.at);
        }
        aside(c);
        const before = JSON.stringify(c);
        const race = C.hillRace(c)!;
        expect(JSON.stringify(c)).toBe(before);
        const x = C.beaconOf(c)!;
        let first = 0;
        b.goal = { kind: 'ship', until: 60 };
        while (b.phase !== 'over' && b.turn < 19) {
          const turn = b.turn;
          for (const e of C.endTurn(c)) if (e.t === 'gnaw' && e.building === x.id) first ||= turn;
        }
        expect(x.destroyed).toBe(true);
        expect({ strikes: first, falls: b.turn }).toEqual({ strikes: race.strikes, falls: race.falls });
        stops += race.stops.length;
      }
    expect(stops).toBeGreaterThan(0); // and in some of them a building held it up
  });

  it('counts whoever is at the beacon already, and is right about them too', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const c = at(6, seed);
      const b = c.battle!;
      const pack = b.creatures.filter((k) => k.species === 'grazer').slice(0, 2);
      onlyHill(c);
      aside(c);
      const alone = C.hillRace(c)!;
      expect(alone.others).toBe(0);
      const spots = beside(c);
      pack.forEach((k, i) => Object.assign(k, { alive: true, arrived: true, hp: k.maxHp, pos: spots[i] }));
      b.creatures.push(...pack);
      const race = C.hillRace(c)!;
      expect(race.others).toBe(2 * SPECIES.grazer.gnaw);
      expect(race.falls).toBeLessThan(alone.falls);
      b.goal = { kind: 'ship', until: 60 };
      while (b.phase !== 'over' && b.turn < 19) C.endTurn(c);
      expect(b.turn).toBe(race.falls);
    }
  });

  it('a kneeling Hill loses a turn, in the telling too', () => {
    const c = at(6);
    onlyHill(c);
    const was = C.hillRace(c)!;
    Object.assign(hillOf(c), { kneeling: true, next: null });
    expect(C.hillRace(c)!.falls).toBe(was.falls + 1);
  });
});

describe('the ship', () => {
  const landed = () => {
    const c = at(6);
    onlyHill(c);
    aside(c);
    const b = c.battle!;
    const k = hillOf(c);
    k.pos = { x: 45, y: 2 };
    k.next = { x: 45, y: 2 };
    b.turn = (b.goal as { until: number }).until;
    const events = C.endTurn(c);
    return { c, b, events, x: C.beaconOf(c)! };
  };

  it('lands over the beacon, and waits: everyone has to get on board', () => {
    const { c, b, events } = landed();
    expect(events.some((e) => e.t === 'ship')).toBe(true);
    expect(b.phase).toBe('player');
    expect(C.boardProblem(c, b.units[0].colonistId)).toMatch(/next to the beacon/);
    const [p, q, r] = b.units;
    const spots = beside(c);
    p.pos = spots[0];
    // whoever lies beside them comes along
    q.pos = spots.find((s) => adjacent(s, spots[0]))!;
    Object.assign(q, { downed: true, everDowned: true });
    C.board(c, p.colonistId);
    expect(b.ship!.aboard.map((x) => x.colonistId).sort()).toEqual([p.colonistId, q.colonistId].sort());
    expect(b.phase).toBe('player');
    r.pos = beside(c)[0];
    C.board(c, r.colonistId);
    const last = b.units[0];
    last.pos = beside(c)[0];
    const end = C.board(c, last.colonistId)!;
    expect(end.some((e) => e.t === 'liftoff' && !e.left.length)).toBe(true);
    expect(b.outcome).toBe('held');
    const s = concludeAttack(c);
    expect(s.aboard).toHaveLength(4);
    expect(s.newScars.map((x) => x.colonistId)).toEqual([q.colonistId]);
    expect(campaignOver(c)).toBe('won');
  });

  it('leaves when the beacon falls: with someone on board that is a win, and the others stay behind', () => {
    const { c, b, x } = landed();
    b.dare = 'aboard';
    const [p, ...rest] = b.units;
    p.pos = beside(c)[0];
    C.board(c, p.colonistId);
    const k = hillOf(c);
    k.pos = { x: x.pos.x + 3, y: x.pos.y };
    k.next = { ...k.pos };
    x.hp = 1;
    C.endTurn(c);
    expect(b.outcome).toBe('held');
    expect(dareState(c, b)!.state).toBe('broken');
    const s = concludeAttack(c);
    expect(s.left!.sort()).toEqual(rest.map((u) => u.colonistId).sort());
    expect(c.colonists.filter((q) => q.status === 'left')).toHaveLength(3);
    expect(campaignOver(c)).toBe('won');
  });

  it('with no one on board when the beacon falls, it is lost', () => {
    const { c, b, x } = landed();
    const k = hillOf(c);
    k.pos = { x: x.pos.x + 3, y: x.pos.y };
    k.next = { ...k.pos };
    x.hp = 1;
    C.endTurn(c);
    expect(b.outcome).toBe('intent_reached');
    const s = concludeAttack(c);
    expect(s.lesson!.why).toMatch(/before anyone was on board/);
    expect(campaignOver(c)).toBe('stranded');
  });

  it('is still there after saving and loading; and a last mission saved before there was a ladder can be played on', () => {
    const { c, b } = landed();
    b.units[0].pos = beside(c)[0];
    C.board(c, b.units[0].colonistId);
    const back = deserialize(serialize(c, []))!.campaign;
    expect(back.battle!.ship!.aboard).toHaveLength(1);
    expect(back).toEqual(c);

    const f = JSON.parse(serialize(at(6), []));
    for (const k of ['ship', 'carries', 'knelt', 'hurts', 'left', 'turnedBack']) delete f.campaign.battle[k];
    const old = deserialize(JSON.stringify(f))!.campaign;
    while (old.battle!.phase !== 'over') C.endTurn(old);
    const s = concludeAttack(old);
    expect(s.outcome).not.toBe('held');
    expect(s.lesson!.next.length).toBeGreaterThan(20);
  });
});

describe('what decided it', () => {
  it('is said for every mission that is lost, from what happened, and for none that is held', () => {
    for (const n of [1, 2, 3, 4, 5, 6]) {
      const c = at(n, 7);
      while (c.battle!.phase !== 'over') C.endTurn(c);
      const s = concludeAttack(c);
      expect(s.outcome, `mission ${n}, no one does anything`).toMatch(/intent_reached|fallen/);
      expect(s.lesson!.why, `mission ${n}`).toMatch(/\d/);
      expect(s.lesson!.next.length).toBeGreaterThan(20);
      expect(JSON.stringify(s.lesson)).not.toMatch(/undefined|NaN|null/);
    }
    const c = at(6);
    hillOf(c).hp = 1;
    const u = c.battle!.units[0];
    const k = hillOf(c);
    u.pos = { x: k.pos.x + 3, y: k.pos.y };
    while (k.alive) {
      Object.assign(u, { actions: 2, shot: false });
      C.fire(c, u.colonistId, 'rifle', k.id, 'torso');
    }
    const s = concludeAttack(c);
    expect(s.lesson).toBeNull();
    expect(s.aboard).toHaveLength(4); // with the Hill down, everyone walks on board
  });

  it('names what did the harm, and something that was not tried', () => {
    const c = at(5);
    const b = c.battle!;
    const who = b.units[0].colonistId;
    b.turn = 3;
    b.hurts = [{ turn: 2, who, by: 'grazer', amount: 5, last: true }, { turn: 3, who: b.units[1].colonistId, by: 'spores', amount: 1 }];
    b.outcome = 'fallen';
    const l = lessonOf(c, b);
    expect(l.why).toMatch(/Grazers/);
    expect(l.why).toContain(C.nameOf(c, who));
    expect(l.next).toMatch(/grenade/);
    for (const u of b.units) u.charges = {};
    expect(lessonOf(c, b).next).toMatch(/nearest/);

    const d = at(6);
    d.battle!.outcome = 'intent_reached';
    d.battle!.turn = 7;
    d.battle!.hurts = [{ turn: 5, building: 'beacon', by: 'hill' as Creature['species'], amount: 16, last: true }];
    expect(lessonOf(d, d.battle!).why).toMatch(/turn 7, 4 turns too soon/);
    expect(lessonOf(d, d.battle!).next).toMatch(/carried/);
    d.battle!.carries = 1;
    expect(lessonOf(d, d.battle!).next).toMatch(/legs/);
  });

  it('says in which mission a lost campaign began to turn', () => {
    const c = at(6);
    c.history.push({ ...c.history[0], attack: 6, outcome: 'intent_reached' });
    expect(turningPoint(c)).toMatch(/lost no one/);
    c.history[3].died = [c.colonists[2].id];
    expect(turningPoint(c)).toMatch(/mission 4, with the loss of/);
  });
});
