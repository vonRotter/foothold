import { describe, expect, it } from 'vitest';
import {
  buildPointsLeft,
  buildPointsTotal,
  canDrop,
  clearGrowth,
  dropBuilding,
  fillPayers,
  finishBuildPhase,
  jobTakesBack,
  material,
  pointsUsedBy,
  repairBuilding,
  takeBackMessage,
  newCampaign,
  placeWall,
  setJob,
  undoAt,
  undoLast,
} from '../src/sim/campaign';
import { beginBattle, endTurn, moveProblem, moveRange, predictFirstWave, startBattle, targetProblem, waveRevealed, waveSchedule } from '../src/sim/combat';
import { tileAt } from '../src/sim/map';
import { BUILDINGS, START_STORES } from '../src/sim/data';
import { makeRng, next } from '../src/sim/rng';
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

  it('taking a builder off Build takes back what their points paid for, and points come back', () => {
    const c = newCampaign(1);
    for (const id of ['okafor', 'lindqvist', 'moreau']) setJob(c, id, { kind: 'rest' });
    expect(buildPointsTotal(c)).toBe(6); // the engineer alone
    const stores = material(c);
    for (let i = 0; i < 6; i++) expect(placeWall(c, { x: 15 + i, y: 31 }, 'lowwall')).toBeNull();
    expect(placeWall(c, { x: 22, y: 31 }, 'lowwall')).toMatch(/build points/);
    const back = jobTakesBack(c, 'haddad', { kind: 'rest' });
    expect(back.length).toBe(6);
    expect(setJob(c, 'haddad', { kind: 'rest' })).toBeNull();
    expect(c.build!.placed.length).toBe(0);
    expect(c.build!.spent).toBe(0);
    expect(material(c)).toBe(stores);
    for (let i = 0; i < 6; i++) expect(tileAt(c.map, 15 + i, 31).structure).toBeNull();
    expect(buildPointsLeft(c)).toBe(0);
    expect(undoLast(c)).toBe(false);
    expect(setJob(c, 'haddad', { kind: 'build' })).toBeNull();
    expect(buildPointsLeft(c)).toBe(6);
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

describe('starting stores', () => {
  it('pay for one main building and some walls on landing, never for two buildings', () => {
    const c = newCampaign(1);
    expect(c.stores).toBe(START_STORES);
    const costs = (['lab', 'infirmary', 'workshop'] as const).map((k) => BUILDINGS[k].cost);
    // Any one building leaves something for walls; no two fit.
    for (const k of costs) expect(START_STORES - k).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < costs.length; i++) for (let j = i + 1; j < costs.length; j++) expect(costs[i] + costs[j]).toBeGreaterThan(START_STORES);
    // In play: after a workshop drop, the lab and the infirmary are out of reach.
    expect(dropBuilding(c, 'workshop', { x: 30, y: 24 })).not.toBeNull();
    let lab = false;
    let inf = false;
    for (let y = 14; y < 34; y++)
      for (let x = 14; x < 34; x++) {
        lab ||= canDrop(c, 'lab', { x, y });
        inf ||= canDrop(c, 'infirmary', { x, y });
      }
    expect(lab || inf).toBe(false);
    expect(placeWall(c, { x: 18, y: 30 }, 'lowwall')).toBeNull();
    expect(placeWall(c, { x: 19, y: 30 }, 'lowwall')).toBeNull();
    expect(material(c)).toBe(0);
  });
});

describe('build points belong to their builder', () => {
  it('the exploit: build first, then change job, no longer keeps what was built', () => {
    const c = newCampaign(1);
    // Everyone builds on landing; the first in the jobs list (Ines, a rifleman with 3 points) pays first.
    expect(buildPointsTotal(c)).toBe(15);
    const stores = material(c);
    for (let i = 0; i < 3; i++) expect(placeWall(c, { x: 17 + i, y: 30 }, 'lowwall')).toBeNull();
    expect(pointsUsedBy(c, 'okafor')).toBe(3);
    expect(pointsUsedBy(c, 'lindqvist')).toBe(0);
    expect(buildPointsLeft(c)).toBe(12);
    // Changing her job takes her walls back and returns their stores.
    const back = jobTakesBack(c, 'okafor', { kind: 'heal' });
    expect(takeBackMessage(c, 'okafor', back)).toBe("Ines stops building, so what Ines's build points paid for is taken back: 3 low walls. 3 stores go back.");
    expect(setJob(c, 'okafor', { kind: 'heal' })).toBeNull();
    for (let i = 0; i < 3; i++) expect(tileAt(c.map, 17 + i, 30).structure).toBeNull();
    expect(material(c)).toBe(stores);
    expect(buildPointsLeft(c)).toBe(12); // only the other three's points
    // Changing back gives her points back, not her walls.
    expect(setJob(c, 'okafor', { kind: 'build' })).toBeNull();
    expect(buildPointsLeft(c)).toBe(15);
    expect(material(c)).toBe(stores);
    expect(c.build!.placed.length).toBe(0);
    // A builder whose points are unspent changes job freely.
    expect(placeWall(c, { x: 17, y: 30 }, 'lowwall')).toBeNull();
    expect(jobTakesBack(c, 'moreau', { kind: 'rest' })).toEqual([]);
    expect(setJob(c, 'moreau', { kind: 'rest' })).toBeNull();
    expect(tileAt(c.map, 17, 30).structure?.kind).toBe('lowwall');
  });

  it('what stood on taken-back work comes down with it, and nothing is left owing', () => {
    const c = newCampaign(1);
    c.stores = 30;
    dropBuilding(c, 'workshop', { x: 30, y: 24 });
    expect(setJob(c, 'haddad', { kind: 'staff', buildingId: 'workshop' })).toBeNull();
    for (let i = 0; i < 3; i++) expect(placeWall(c, { x: 17 + i, y: 30 }, 'lowwall')).toBeNull(); // Ines's 3 points
    expect(placeWall(c, { x: 18, y: 30 }, 'wall')).toBeNull(); // raised by Mira (lindqvist)
    expect(pointsUsedBy(c, 'lindqvist')).toBe(2);
    const stores = material(c);
    expect(setJob(c, 'okafor', { kind: 'rest' })).toBeNull();
    expect(tileAt(c.map, 18, 30).structure).toBeNull();
    expect(c.build!.placed.length).toBe(0);
    expect(material(c)).toBe(stores + 3 + 2);
    expect(buildPointsLeft(c)).toBe(6); // lindqvist 3 + moreau 3, both unspent again
  });

  it('undo puts a tile back exactly: no free mending of overgrowth or clearing of rubble', () => {
    const c = newCampaign(1);
    const t = tileAt(c.map, 18, 30);
    t.structure = { kind: 'lowwall', overgrowth: 2 };
    expect(placeWall(c, { x: 18, y: 30 }, 'lowwall')).toBeNull();
    expect(t.structure).toEqual({ kind: 'lowwall', overgrowth: 0 });
    undoAt(c, { x: 18, y: 30 });
    expect(t.structure).toEqual({ kind: 'lowwall', overgrowth: 2 });
    const r = tileAt(c.map, 20, 30);
    r.rubble = true;
    expect(placeWall(c, { x: 20, y: 30 }, 'lowwall')).toBeNull();
    expect(r.rubble).toBe(false);
    undoLast(c);
    expect(r.rubble).toBe(true);
  });

  it('saves from before points had owners get their payers on loading', () => {
    const c = newCampaign(1);
    placeWall(c, { x: 18, y: 30 }, 'lowwall');
    placeWall(c, { x: 19, y: 30 }, 'lowwall');
    for (const p of c.build!.placed) delete p.paidBy;
    const f = deserialize(serialize(c, []))!;
    expect(f.campaign.build!.placed.map((p) => p.paidBy)).toEqual([{ okafor: 1 }, { okafor: 1 }]);
    fillPayers(f.campaign); // idempotent
    expect(buildPointsLeft(f.campaign)).toBe(13);
  });

  it('no order of placing, undoing, repairing, dropping and changing jobs makes or loses points or stores', () => {
    const jobs = [{ kind: 'build' }, { kind: 'heal' }, { kind: 'rest' }, { kind: 'staff', buildingId: 'workshop' }, { kind: 'staff', buildingId: 'lab' }] as const;
    const ids = ['okafor', 'lindqvist', 'haddad', 'moreau'];
    for (let seed = 1; seed <= 40; seed++) {
      const c = newCampaign(seed);
      c.stores = 14;
      const hab = c.buildings[0];
      hab.hp = 9;
      const rng = makeRng(seed * 977);
      const r = (n: number) => Math.floor(next(rng) * n);
      for (let i = 0; i < 40; i++) {
        const t = tileAt(c.map, 16 + r(16), 16 + r(16));
        if (t.base === 'ground' && !t.structure && !t.buildingId) t.growth = true;
      }
      let dropped = 0;
      if (seed % 2) {
        // Half the runs start with a staffed workshop, so full walls are in the mix.
        for (let y = 16; y < 32 && !dropped; y++)
          for (let x = 16; x < 32 && !dropped; x++) {
            if (!canDrop(c, 'workshop', { x, y })) continue;
            dropBuilding(c, 'workshop', { x, y });
            dropped = BUILDINGS.workshop.cost;
          }
        expect(setJob(c, 'haddad', { kind: 'staff', buildingId: 'workshop' })).toBeNull();
      }
      const early = dropped;
      const tiles = JSON.stringify(c.map.tiles);
      for (let step = 0; step < 120; step++) {
        const a = r(9);
        const p = { x: 16 + r(16), y: 16 + r(16) };
        if (a === 0 || a === 1) placeWall(c, p, 'lowwall');
        else if (a === 2) placeWall(c, p, 'wall');
        else if (a === 3) clearGrowth(c, p);
        else if (a === 4) repairBuilding(c, r(2) ? 'habitat' : 'workshop');
        else if (a === 5) undoAt(c, p);
        else if (a === 6) undoLast(c);
        else if (a === 7) setJob(c, ids[r(4)], jobs[r(jobs.length)]);
        else if (r(4) === 0) {
          const kind = (['workshop', 'lab', 'infirmary'] as const)[r(3)];
          const before = c.stores;
          if (dropBuilding(c, kind, p)) dropped += before - c.stores;
        }
        // The books balance after every step.
        const b = c.build!;
        const inPlacements = b.placed.reduce((s, q) => s + (q.kind === 'clear' ? 0 : q.stores + q.salvage), 0);
        expect(c.stores + c.salvage + inPlacements + dropped).toBe(14);
        expect(c.stores).toBeGreaterThanOrEqual(0);
        expect(b.spent).toBe(b.placed.reduce((s, q) => s + q.bp, 0));
        for (const q of b.placed) expect(Object.values(q.paidBy ?? {}).reduce((s, n) => s + n, 0)).toBe(q.bp);
        for (const col of c.colonists) {
          const own = c.build!.jobs[col.id]?.kind === 'build' ? (col.role === 'engineer' ? 6 : 3) : 0;
          expect(pointsUsedBy(c, col.id)).toBeLessThanOrEqual(own);
        }
        expect(buildPointsLeft(c)).toBe(buildPointsTotal(c) - b.spent);
        const repaired = b.placed.reduce((s, q) => s + (q.kind === 'repair' && q.buildingId === 'habitat' ? q.hp : 0), 0);
        expect(hab.hp).toBe(9 + repaired);
      }
      // Undoing everything leaves the land exactly as it was, apart from the drops.
      while (undoLast(c));
      expect(c.stores + dropped).toBe(14);
      if (dropped === early) expect(JSON.stringify(c.map.tiles)).toBe(tiles);
    }
  });
});
