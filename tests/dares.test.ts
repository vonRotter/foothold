import { describe, expect, it } from 'vitest';
import { concludeAttack, finishBuildPhase, learn, newCampaign, startBuildPhase } from '../src/sim/campaign';
import { beginBattle, startBattle, waveSchedule } from '../src/sim/combat';
import { DARES, DARE_STORES, dareState, daresFor, takeDare } from '../src/sim/dares';
import { deserialize, serialize } from '../src/sim/save';
import type { Campaign, DareId, KillRecord, PerkId } from '../src/sim/types';

/** A campaign that has come to mission `n` without losses, each having learned what comes first. */
function at(n: number, seed = 3): Campaign {
  const c = newCampaign(seed);
  for (let a = 1; a < n; a++) {
    c.history.push({ attack: a, outcome: 'held', intent: { kind: 'colonists', reason: '' }, kills: 0, creatures: 0, downed: [], died: [], newScars: [], adaptation: null });
    const col = c.colonists[a - 1];
    if (col) col.perks = [({ rifleman: 'double_watch', marksman: 'fire_move', engineer: 'fuel', xenobiologist: 'medic' } as Partial<Record<typeof col.role, PerkId>>)[col.role]!];
  }
  if (n === 6) c.buildings.push({ ...c.buildings[0], id: 'beacon', kind: 'beacon' });
  startBuildPhase(c);
  return c;
}

function fight(c: Campaign, dare: DareId): Campaign {
  c.dare = dare;
  finishBuildPhase(c);
  startBattle(c);
  beginBattle(c);
  return c;
}

const kill = (c: Campaign, more: Partial<KillRecord>): KillRecord => ({ attack: c.attack, species: 'grazer', weapon: 'ballistic', part: 'torso', position: 'cover', time: 'early', by: c.colonists[0].id, ...more });

describe('dares', () => {
  it('none in mission 1; from mission 2 on two different ones, the same for the same seed, and not the same in every campaign', () => {
    expect(daresFor(at(1))).toEqual([]);
    for (let n = 2; n <= 6; n++) {
      const seen = new Set<string>();
      for (let s = 1; s <= 30; s++) {
        const two = daresFor(at(n, s)).map((d) => d.id);
        expect(two.length).toBe(2);
        expect(two[0]).not.toBe(two[1]);
        expect(daresFor(at(n, s)).map((d) => d.id)).toEqual(two);
        two.forEach((x) => seen.add(x));
      }
      expect(seen.size).toBeGreaterThanOrEqual(n === 6 ? 2 : 3);
    }
  });

  it('can be taken, changed, and let go while building, and only if it is on offer', () => {
    const c = at(2);
    const [a, b] = daresFor(c).map((d) => d.id);
    expect(takeDare(c, a)).toBe(true);
    expect(takeDare(c, b)).toBe(true);
    expect(c.dare).toBe(b);
    expect(takeDare(c, 'giant')).toBe(false);
    expect(takeDare(c, null)).toBe(true);
    expect(c.dare).toBeNull();
    finishBuildPhase(c);
    startBattle(c);
    expect(takeDare(c, a)).toBe(false);
  });

  it('offering them does not touch the dice of the campaign', () => {
    const c = at(3);
    const before = JSON.stringify(c.rng);
    daresFor(c);
    expect(JSON.stringify(c.rng)).toBe(before);
  });

  it('"More of them" brings three more in the first wave, and shows it before the mission', () => {
    for (let n = 2; n <= 4; n++) {
      const c = at(n);
      const count = () => waveSchedule(c).map((w) => w.creatures.reduce((s, g) => s + g.count, 0));
      const plain = count();
      c.dare = 'pack';
      expect(count()).toEqual(plain.map((x, i) => (i ? x : x + 3)));
      const total = plain.reduce((s, x) => s + x, 3);
      expect(fight(c, 'pack').battle!.creatures.length).toBe(total);
    }
  });

  it('counts what it asks for', () => {
    const c = fight(at(2), 'heads');
    const b = c.battle!;
    b.kills.push(kill(c, { part: 'head' }), kill(c, {}), kill(c, { part: 'head' }));
    expect(dareState(c, b)).toEqual({ state: 'open', count: '2 of 3' });
    b.kills.push(kill(c, { part: 'head' }));
    expect(dareState(c, b)!.state).toBe('kept');
    b.dare = 'watch';
    expect(dareState(c, b)!.count).toBe('0 of 3');
    b.kills.forEach((k) => (k.watch = true));
    expect(dareState(c, b)!.state).toBe('kept');
    b.dare = 'blast';
    b.kills.push(kill(c, { part: null, weapon: 'fire' }));
    expect(dareState(c, b)!.count).toBe('1 of 3');
    b.dare = 'everyone';
    expect(dareState(c, b)!.count).toBe('1 of 4');
    b.dare = 'unhurt';
    expect(dareState(c, b)!.state).toBe('open');
    b.units[1].everDowned = true;
    expect(dareState(c, b)).toEqual({ state: 'broken', count: '1 went down' });
    b.units.splice(0, 1); // carried off, or dead
    expect(dareState(c, b)!.count).toBe('2 went down');
    b.dare = 'grounded';
    expect(dareState(c, b)!.state).toBe('open');
    b.lifted = true;
    expect(dareState(c, b)!.state).toBe('broken');
  });

  it('"Hardly a scratch" can be mended before the end, and is decided at the end', () => {
    const c = fight(at(3), 'whole');
    const b = c.battle!;
    const x = c.buildings.find((q) => b.intent.kind === 'building' && q.id === b.intent.buildingId)!;
    x.hp = Math.floor(x.maxHp * 0.7);
    expect(dareState(c, b)!.state).toBe('open');
    b.outcome = 'held';
    expect(dareState(c, b)!.state).toBe('broken');
    x.hp = Math.ceil(x.maxHp * 0.75);
    expect(dareState(c, b)!.state).toBe('kept');
  });

  it('pays only if the mission is held too', () => {
    for (const outcome of ['held', 'intent_reached'] as const) {
      const c = fight(at(2), 'heads');
      const b = c.battle!;
      for (let i = 0; i < 3; i++) b.kills.push(kill(c, { part: 'head' }));
      b.outcome = outcome;
      const stores = c.stores;
      const s = concludeAttack(c);
      expect(s.dare).toEqual({ id: 'heads', kept: outcome === 'held', count: outcome === 'held' ? '3 of 3' : 'mission lost' });
      expect(c.stores).toBe(stores + (outcome === 'held' ? DARE_STORES : 0));
      expect(c.dare).toBeNull();
    }
  });

  it('a lesson: after the usual choice, one of two colonists learns what they passed by', () => {
    const c = fight(at(3), 'pack');
    c.battle!.outcome = 'held';
    concludeAttack(c);
    expect(c.owed).toBe(1);
    const usual = c.offer!;
    expect(usual.to).toBeUndefined();
    expect(learn(c, usual.options[0])).toBe(true);
    const extra = c.offer!;
    expect(extra.to).toHaveLength(2);
    expect(extra.to![0]).not.toBe(extra.to![1]);
    expect(c.owed).toBe(0);
    // It is still there after a reload.
    expect(deserialize(serialize(c, []))!.campaign.offer).toEqual(extra);
    const col = c.colonists.find((x) => x.id === extra.to![1])!;
    expect(col.perks).not.toContain(extra.options[1]);
    expect(learn(c, extra.options[1])).toBe(true);
    expect(col.perks).toHaveLength(2);
    expect(c.offer).toBeNull();
    // The usual lessons are not used up by it: the next mission still teaches the next in line.
    expect(c.colonists.filter((x) => !x.perks?.length)).toHaveLength(1);
  });

  it('every dare says what it asks for, and every one can come up somewhere', () => {
    const seen = new Set<string>();
    for (let n = 2; n <= 6; n++) for (let s = 1; s <= 60; s++) daresFor(at(n, s)).forEach((d) => seen.add(d.id));
    expect([...seen].sort()).toEqual(Object.keys(DARES).sort());
  });
});
