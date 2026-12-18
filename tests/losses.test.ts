import { describe, expect, it } from 'vitest';
import { concludeAttack, finishBuildPhase, newCampaign } from '../src/sim/campaign';
import { beginBattle, endTurn, startBattle } from '../src/sim/combat';
import { tileAt } from '../src/sim/map';
import type { Campaign } from '../src/sim/types';

/** Start mission `n` (playing earlier ones as quiet wins), with every creature far away and asleep. */
function at(n: number): Campaign {
  const c = newCampaign(7);
  c.attack = n;
  c.history = Array.from({ length: n - 1 }, (_, i) => ({ attack: i + 1, outcome: 'held' as const, intent: { kind: 'colonists' as const, reason: '' }, kills: 0, creatures: 0, downed: [], died: [], newScars: [], adaptation: null }));
  finishBuildPhase(c);
  c.attack = n;
  startBattle(c);
  beginBattle(c);
  return c;
}

/** Down one colonist with a turn of bleeding left and nobody near, then let the world move. */
function bleedOut(c: Campaign) {
  const b = c.battle!;
  // Nothing in the way: no creature arrives or acts.
  for (const k of b.creatures) k.alive = false;
  for (const w of b.waves) w.arrived = true;
  b.creatures[0].alive = true;
  b.creatures[0].arrived = true;
  b.creatures[0].pos = { x: 1, y: 46 };
  b.creatures[0].blinded = 9;
  const u = b.units[0];
  const col = c.colonists.find((x) => x.id === u.colonistId)!;
  col.hp = 0;
  u.downed = true;
  u.everDowned = true;
  u.bleed = 1;
  u.actions = 0;
  return { id: u.colonistId, events: endTurn(c) };
}

describe('losses', () => {
  it('in mission 1, a colonist who bleeds out is carried back badly hurt, with a scar, not killed', () => {
    const c = at(1);
    const { id, events } = bleedOut(c);
    const col = c.colonists.find((x) => x.id === id)!;
    expect(events.some((e) => e.t === 'carried' && e.id === id)).toBe(true);
    expect(events.some((e) => e.t === 'death' && e.id === id)).toBe(false);
    expect(col.status).toBe('active');
    expect(c.battle!.units.some((u) => u.colonistId === id)).toBe(false);
    expect(c.battle!.carried).toEqual([id]);
    // End the mission.
    c.battle!.creatures[0].alive = false;
    endTurn(c);
    const s = concludeAttack(c);
    expect(s.died).toEqual([]);
    expect(s.carried).toEqual([id]);
    expect(col.status).toBe('active');
    expect(col.hp).toBe(1);
    expect(col.scars.length).toBe(1);
    expect(s.newScars.map((x) => x.colonistId)).toContain(id);
  });

  it('from mission 2, a colonist who bleeds out dies', () => {
    const c = at(2);
    const { id, events } = bleedOut(c);
    expect(events.some((e) => e.t === 'death' && e.id === id)).toBe(true);
    expect(c.colonists.find((x) => x.id === id)!.status).toBe('dead');
  });

  it('in mission 1, a destroyed habitat costs no stores and is rebuilt at half strength', () => {
    const c = at(1);
    const hab = c.buildings.find((b) => b.kind === 'habitat')!;
    const stores = c.stores;
    hab.hp = 1;
    const b = c.battle!;
    // A grazer right next to the habitat, everything else gone.
    for (const k of b.creatures) k.alive = false;
    for (const w of b.waves) w.arrived = true;
    const k = b.creatures[0];
    k.alive = true;
    k.arrived = true;
    k.pos = { x: hab.pos.x - 1, y: hab.pos.y + 1 };
    for (const u of b.units) u.pos = { x: 30 + b.units.indexOf(u), y: 31 };
    endTurn(c);
    expect(b.outcome).toBe('intent_reached');
    expect(hab.destroyed).toBe(true);
    expect(c.stores).toBe(stores);
    const s = concludeAttack(c);
    expect(s.rebuilt).toEqual(['habitat']);
    expect(s.lost).toEqual([]);
    expect(hab.destroyed).toBe(false);
    expect(hab.hp).toBe(hab.maxHp / 2);
    expect(tileAt(c.map, hab.pos.x, hab.pos.y).buildingId).toBe('habitat');
  });

  it('from mission 2, a destroyed habitat stays destroyed and takes half the stores', () => {
    const c = at(2);
    const hab = c.buildings.find((b) => b.kind === 'habitat')!;
    // Make the world come for the habitat.
    c.battle!.intent = { kind: 'building', buildingId: 'habitat', reason: '' };
    c.stores = 10;
    hab.hp = 1;
    const b = c.battle!;
    for (const k of b.creatures) k.alive = false;
    for (const w of b.waves) w.arrived = true;
    const k = b.creatures[0];
    k.alive = true;
    k.arrived = true;
    k.burrowed = false;
    k.species = 'grazer';
    k.pos = { x: hab.pos.x - 1, y: hab.pos.y + 1 };
    for (const u of b.units) u.pos = { x: 30 + b.units.indexOf(u), y: 31 };
    endTurn(c);
    expect(hab.destroyed).toBe(true);
    expect(c.stores).toBe(5);
    const s = concludeAttack(c);
    expect(s.lost).toEqual(['habitat']);
    expect(s.storesLost).toBe(5);
    expect(hab.destroyed).toBe(true);
  });

  it('in mission 1, if everyone is down, they are all carried back alive', () => {
    const c = at(1);
    const b = c.battle!;
    for (const u of b.units) {
      c.colonists.find((x) => x.id === u.colonistId)!.hp = 1;
    }
    for (const k of b.creatures) k.alive = false;
    for (const w of b.waves) w.arrived = true;
    // Down everyone but one, then the last by hand through the rules: set and end.
    for (const u of b.units) {
      u.downed = true;
      u.everDowned = true;
      u.bleed = 3;
      c.colonists.find((x) => x.id === u.colonistId)!.hp = 0;
    }
    const k = b.creatures[0];
    k.alive = true;
    k.arrived = true;
    k.pos = { x: 1, y: 46 };
    endTurn(c);
    expect(b.outcome).toBe('fallen');
    const s = concludeAttack(c);
    expect(s.died).toEqual([]);
    expect(c.colonists.every((x) => x.status === 'active')).toBe(true);
    expect(s.carried!.length).toBe(c.colonists.length);
  });
});
