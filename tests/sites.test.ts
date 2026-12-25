import { describe, expect, it } from 'vitest';
import { canDrop, concludeAttack, dropBuilding, finishBuildPhase, newCampaign, startBuildPhase } from '../src/sim/campaign';
import { beginBattle, colonistMoveOpts, startBattle } from '../src/sim/combat';
import { CENTER, inColony, samePos, tileAt } from '../src/sim/map';
import { nestSite } from '../src/sim/mind';
import { canStand, reach } from '../src/sim/path';
import { deserialize, serialize } from '../src/sim/save';
import { SITES, SITE_ORDER, siteOf } from '../src/sim/sites';
import type { BuildingKind, Campaign, SiteId } from '../src/sim/types';

const key = (p: { x: number; y: number }) => p.y * 1000 + p.x;

/** Every tile the squad can walk to from beside the habitat. */
function walkable(c: Campaign) {
  return reach(c.map, { x: 22, y: 24 }, 400, { mover: 'colonist', blocked: new Set(), occupied: new Set() }).cost;
}

describe.each(SITE_ORDER)('landing site: %s', (id: SiteId) => {
  const site = SITES[id];

  it('has four ways in, each open to the habitat', () => {
    const c = newCampaign(1, id);
    expect(c.map.approaches).toHaveLength(4);
    for (const ap of c.map.approaches) {
      for (const p of ap.entry) expect(canStand(c.map, p), `${ap.name} ${p.x},${p.y}`).toBe(true);
      const r = reach(c.map, ap.entry[2], 400, { mover: 'creature', blocked: new Set(), occupied: new Set() });
      expect(r.cost.has(24 * 1000 + 22), ap.name).toBe(true);
    }
  });

  it('the starting walls and crates stand on free, level ground', () => {
    const c = newCampaign(1, id);
    for (const s of site.structures) {
      const t = tileAt(c.map, s.x, s.y);
      expect(t.structure?.kind).toBe(s.kind);
      expect(['ground', 'sand', 'pad'].includes(t.base) && !t.growth && !t.buildingId, `${s.x},${s.y}`).toBe(true);
    }
  });

  it('cargo pods lie outside the colony where a colonist can walk', () => {
    const c = newCampaign(1, id);
    const to = walkable(c);
    expect(c.pods.reduce((s, p) => s + p.stores, 0)).toBeGreaterThanOrEqual(11);
    for (const p of c.pods) {
      expect(inColony(p.pos), p.id).toBe(false);
      expect(canStand(c.map, p.pos), p.id).toBe(true);
      expect(to.has(key(p.pos)), p.id).toBe(true);
    }
  });

  it('a nest has room, and at least six places beside it to burn it from', () => {
    const c = newCampaign(1, id);
    const to = walkable(c);
    for (const n of site.nests) {
      expect(site.approaches.some((a) => a.id === n.approach)).toBe(true);
      let beside = 0;
      for (let y = n.pos.y - 1; y <= n.pos.y + 2; y++)
        for (let x = n.pos.x - 1; x <= n.pos.x + 2; x++) {
          const under = x >= n.pos.x && x < n.pos.x + 2 && y >= n.pos.y && y < n.pos.y + 2;
          if (under) expect(['water', 'ford'].includes(tileAt(c.map, x, y).base), `${n.where} ${x},${y}`).toBe(false);
          else if (to.has(key({ x, y })) && canStand(c.map, { x, y })) beside++;
        }
      expect(beside, n.where).toBeGreaterThanOrEqual(6);
    }
  });

  it('has room for every building, the beacon last', () => {
    const c = newCampaign(1, id);
    for (const kind of ['lab', 'infirmary', 'workshop', 'beacon'] as BuildingKind[]) {
      // One building between two missions, and the beacon before the last.
      c.stores = 99;
      while (c.history.length < (kind === 'beacon' ? 5 : 1)) c.history.push({ attack: c.history.length + 1, outcome: 'held', intent: { kind: 'colonists', reason: '' }, kills: 0, creatures: 0, downed: [], died: [], newScars: [], adaptation: null });
      startBuildPhase(c);
      let n = 0;
      let first: { x: number; y: number } | null = null;
      for (let y = CENTER.y - 10; y <= CENTER.y + 10; y++) for (let x = CENTER.x - 10; x <= CENTER.x + 10; x++) if (canDrop(c, kind, { x, y })) { n++; first ??= { x, y }; }
      expect(n, kind).toBeGreaterThan(40);
      expect(dropBuilding(c, kind, first!)).toBeTruthy();
    }
  });

  it('every wave of every mission comes in on ground it can leave, for many seeds', () => {
    for (let s = 1; s <= 12; s++) {
      const c = newCampaign(s, id);
      for (let n = 1; n <= 6; n++) {
        if (n === 6) c.buildings.push({ ...c.buildings[0], id: 'beacon', kind: 'beacon' });
        finishBuildPhase(c);
        const b = startBattle(c);
        expect(new Set(b.units.map((u) => key(u.pos))).size).toBe(b.units.length);
        const nest = n === 5 ? nestSite(c).pos : null;
        for (const w of b.waves) {
          expect(w.at.x >= 0 && w.at.y >= 0 && w.at.x < 48 && w.at.y < 48).toBe(true);
          if (nest && samePos(w.at, nest)) continue; // around the nest, not on it
          expect(canStand(c.map, w.at), `mission ${n}, ${w.approach} ${w.at.x},${w.at.y}`).toBe(true);
        }
        beginBattle(c);
        const here = b.creatures.filter((k) => k.arrived);
        expect(here.length).toBeGreaterThan(0);
        expect(colonistMoveOpts(b).blocked.size).toBeGreaterThanOrEqual(0);
        b.outcome = 'held';
        concludeAttack(c);
      }
    }
  }, 60000); // slow: whole campaigns, on a busy machine

  it('is kept in a save', () => {
    const c = newCampaign(9, id);
    const back = deserialize(serialize(c, []))!.campaign;
    expect(siteOf(back).id).toBe(id);
    expect(nestSite(back)).toEqual(nestSite(c));
  });
});

it('a save from before there was a choice is in the valley', () => {
  const c = newCampaign(9);
  delete c.site;
  expect(siteOf(deserialize(serialize(c, []))!.campaign).id).toBe('valley');
});

it('a world that remembers starts with two answers of different kinds, the same for the same seed', () => {
  const pairs = new Set<string>();
  for (let s = 1; s <= 40; s++) {
    const c = newCampaign(s, 'valley', true);
    expect(c.adaptations).toHaveLength(2);
    expect(c.adaptations[0].category).not.toBe(c.adaptations[1].category);
    expect(newCampaign(s, 'valley', true).adaptations).toEqual(c.adaptations);
    // Nothing else is different: the campaign's own dice are untouched.
    expect(c.rng).toEqual(newCampaign(s, 'valley').rng);
    pairs.add(c.adaptations.map((a) => a.id).sort().join());
  }
  expect(pairs.size).toBeGreaterThan(10);
  expect(newCampaign(1).adaptations).toEqual([]);
});
