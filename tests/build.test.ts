import { describe, expect, it } from 'vitest';
import {
  buildPointsLeft,
  buildPointsTotal,
  clearGrowth,
  dropBuilding,
  finishBuildPhase,
  material,
  newCampaign,
  placeWall,
  setJob,
  undoAt,
  undoLast,
} from '../src/sim/campaign';
import { beginBattle, endTurn, moveProblem, moveRange, predictFirstWave, startBattle, targetProblem, waveRevealed, waveSchedule } from '../src/sim/combat';
import { tileAt } from '../src/sim/map';
import { deserialize, serialize } from '../src/sim/save';

describe('build phase', () => {
  it('the game starts in a build phase with a habitat and some defences', () => {
    const c = newCampaign(1);
    expect(c.build).not.toBeNull();
    expect(c.buildings.map((b) => b.kind)).toEqual(['habitat']);
    let walls = 0;
    for (const t of c.map.tiles) if (t.structure) walls += 1;
    expect(walls).toBeGreaterThan(8);
  });

  it('builders supply build points; walls spend points and material, and undo refunds both', () => {
    const c = newCampaign(1);
    const total = buildPointsTotal(c);
    expect(total).toBeGreaterThan(0);
    const mat = material(c);
    expect(placeWall(c, { x: 18, y: 30 }, 'lowwall')).toBeNull();
    expect(buildPointsLeft(c)).toBe(total - 1);
    expect(material(c)).toBe(mat - 1);
    expect(tileAt(c.map, 18, 30).structure?.kind).toBe('lowwall');
    expect(undoAt(c, { x: 18, y: 30 })).toBe(true);
    expect(buildPointsLeft(c)).toBe(total);
    expect(material(c)).toBe(mat);
    expect(tileAt(c.map, 18, 30).structure).toBeNull();
  });

  it('cannot build outside the colony, or full walls without a staffed workshop', () => {
    const c = newCampaign(1);
    expect(placeWall(c, { x: 3, y: 3 }, 'lowwall')).toMatch(/Outside/);
    expect(placeWall(c, { x: 18, y: 30 }, 'wall')).toMatch(/workshop/);
    dropBuilding(c, 'workshop', { x: 30, y: 24 });
    expect(setJob(c, 'haddad', { kind: 'staff', buildingId: 'workshop' })).toBeNull();
    expect(placeWall(c, { x: 18, y: 30 }, 'wall')).toBeNull();
  });

  it('will not take builders off a job whose points are already spent', () => {
    const c = newCampaign(1);
    for (const id of ['okafor', 'lindqvist', 'moreau']) setJob(c, id, { kind: 'rest' });
    expect(buildPointsTotal(c)).toBe(6); // the engineer alone
    for (let i = 0; i < 6; i++) expect(placeWall(c, { x: 15 + i, y: 31 }, 'lowwall')).toBeNull();
    expect(placeWall(c, { x: 22, y: 31 }, 'lowwall')).toMatch(/build points/);
    expect(setJob(c, 'haddad', { kind: 'rest' })).toMatch(/already spent/);
    expect(undoLast(c)).toBe(true);
    expect(buildPointsLeft(c)).toBe(1);
  });

  it('clearing growth costs a point and can be undone', () => {
    const c = newCampaign(1);
    tileAt(c.map, 15, 15).growth = true;
    expect(clearGrowth(c, { x: 15, y: 15 })).toBeNull();
    expect(tileAt(c.map, 15, 15).growth).toBe(false);
    undoAt(c, { x: 15, y: 15 });
    expect(tileAt(c.map, 15, 15).growth).toBe(true);
  });
});

describe('waves', () => {
  it('arrive on their scheduled turns whatever is killed', () => {
    const c = newCampaign(2);
    finishBuildPhase(c);
    const schedule = waveSchedule(c).map((w) => w.turn);
    startBattle(c);
    beginBattle(c);
    const b = c.battle!;
    expect(b.waves.map((w) => w.turn)).toEqual(schedule);
    // Kill nothing; just end turns. Each wave arrives exactly on its turn.
    for (let turn = 1; turn <= 4 && b.phase !== 'over'; turn++) {
      for (const w of b.waves) expect(w.arrived).toBe(w.turn <= b.turn);
      endTurn(c);
    }
  });

  it('the time adaptations shift the schedule, and only them', () => {
    const c = newCampaign(2);
    c.attack = 2;
    const plain = waveSchedule(c).map((w) => w.turn);
    c.adaptations.push({ id: 'staggered', category: 'time', value: 'early', after: 1 });
    expect(waveSchedule(c).map((w) => w.turn)).toEqual(plain.map((t, i) => t + i));
  });
});

describe('explanations', () => {
  it('says why a move is refused, and allows a reachable one', () => {
    const c = newCampaign(4);
    finishBuildPhase(c);
    startBattle(c);
    beginBattle(c);
    const b = c.battle!;
    const u = b.units[0];
    const far = { x: u.pos.x, y: Math.min(47, u.pos.y + 15) };
    expect(moveProblem(c, u.colonistId, far)).toMatch(/Out of reach/);
    expect(moveProblem(c, u.colonistId, u.pos)).toMatch(/already there/);
    const r = moveRange(c, u.colonistId);
    expect(moveProblem(c, u.colonistId, r.walk[0])).toBeNull();
    u.actions = 0;
    expect(moveProblem(c, u.colonistId, r.walk[0])).toMatch(/no actions left/);
  });

  it('says why a creature cannot be shot', () => {
    const c = newCampaign(4);
    finishBuildPhase(c);
    startBattle(c);
    beginBattle(c);
    const b = c.battle!;
    const u = b.units.find((x) => x.colonistId === 'okafor')!;
    const k = b.creatures.find((x) => x.arrived && !x.burrowed)!;
    k.pos = { x: u.pos.x, y: u.pos.y - 16 };
    expect(targetProblem(c, 'okafor', 'rifle', k.id)).toMatch(/Out of range: it is 16 tiles away and the rifle reaches 14/);
    k.burrowed = true;
    expect(targetProblem(c, 'okafor', 'rifle', k.id)).toMatch(/underground/);
  });

  it('reveals the first wave at deployment and later waves one turn ahead', () => {
    const c = newCampaign(4);
    finishBuildPhase(c);
    startBattle(c);
    const b = c.battle!;
    expect(waveRevealed(b, b.waves[0])).toBe(true);
    expect(waveRevealed(b, b.waves[1])).toBe(false); // mission 1's second wave is on turn 3
    b.turn = 2;
    expect(waveRevealed(b, b.waves[1])).toBe(true);
  });

  it('the long rifle can use its whole range', () => {
    const c = newCampaign(4);
    finishBuildPhase(c);
    startBattle(c);
    beginBattle(c);
    const b = c.battle!;
    const u = b.units.find((x) => x.colonistId === 'lindqvist')!;
    u.pos = { x: 30, y: 26 };
    const k = b.creatures.find((x) => x.arrived && !x.burrowed)!;
    k.pos = { x: 30, y: 43 }; // 17 tiles south, open ground and the river between
    expect(targetProblem(c, 'lindqvist', 'longrifle', k.id)).toBeNull();
  });

  it('stores are the one resource: the first wave is known while building, and running out says so', async () => {
    const c = newCampaign(1);
    const p = predictFirstWave(c);
    expect(p.intent.kind).toBe('building');
    // The build-phase prediction is exactly what the mission then does.
    finishBuildPhase(c);
    const b = startBattle(c);
    expect(b.approach).toBe(p.approach);
    const d = newCampaign(1);
    d.stores = 0;
    d.salvage = 0;
    const why = placeWall(d, { x: 30, y: 30 }, 'lowwall');
    expect(why).toMatch(/Not enough stores: this costs 1, and 0 are left/);
    // Old saves with salvage: it joins the stores.
    d.salvage = 3;
    const f = deserialize(serialize(d, []))!;
    expect(f.campaign.stores).toBe(3);
    expect(f.campaign.salvage).toBe(0);
  });

  it('refusals say what is wrong: the river and the nearest ford, the wall in the way, or the range', () => {
    const c = newCampaign(1);
    finishBuildPhase(c);
    const b = startBattle(c);
    beginBattle(c);
    const u = b.units[0];
    u.pos = { x: 11, y: 20 };
    u.actions = 2;
    expect(moveProblem(c, u.colonistId, { x: 4, y: 18 })).toMatch(/river is in the way.*ford.*3 tiles southwest/);
    expect(moveProblem(c, u.colonistId, { x: 8, y: 18 })).toMatch(/^Deep water/);
    // Walled in right behind the north wall: the message names the wall and the missing lean.
    u.pos = { x: 23, y: 21 };
    tileAt(c.map, 22, 21).structure = { kind: 'wall', overgrowth: 0 };
    tileAt(c.map, 24, 21).structure = { kind: 'wall', overgrowth: 0 };
    const k = b.creatures.find((x) => x.arrived && !x.burrowed)!;
    k.pos = { x: 23, y: 14 };
    expect(targetProblem(c, u.colonistId, 'rifle', k.id)).toMatch(/A wall is right in front of .* cannot lean out/);
    k.pos = { x: 23, y: 45 };
    u.pos = { x: 23, y: 26 };
    expect(targetProblem(c, u.colonistId, 'rifle', k.id)).toMatch(/^Out of range: it is 19 tiles away and the rifle reaches 14/);
  });
});
