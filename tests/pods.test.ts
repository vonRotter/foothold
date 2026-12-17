import { describe, expect, it } from 'vitest';
import { concludeAttack, finishBuildPhase, newCampaign } from '../src/sim/campaign';
import { beginBattle, colonistMoveOpts, moveRange, moveUnit, podAt, startBattle } from '../src/sim/combat';
import { PODS } from '../src/sim/data';
import { inColony, tileAt } from '../src/sim/map';
import { canStand, pathTo, reach } from '../src/sim/path';
import { deserialize, serialize } from '../src/sim/save';
import type { Campaign } from '../src/sim/types';

function inBattle(seed = 5): Campaign {
  const c = newCampaign(seed);
  finishBuildPhase(c);
  startBattle(c);
  beginBattle(c);
  return c;
}

describe('cargo pods', () => {
  it('lie outside the colony, one along each approach, on ground a colonist can reach from the colony', () => {
    const c = inBattle();
    expect(c.pods.length).toBe(4);
    const u = c.battle!.units[0];
    const r = reach(c.map, u.pos, 60, colonistMoveOpts(c.battle!));
    for (const p of c.pods) {
      expect(inColony(p.pos)).toBe(false);
      expect(canStand(c.map, p.pos)).toBe(true);
      expect(tileAt(c.map, p.pos.x, p.pos.y).structure).toBeNull();
      expect(pathTo(r, p.pos).length).toBeGreaterThan(1);
    }
  });

  it('stepping onto a pod brings it in once: its stores are added and it is gone', () => {
    const c = inBattle();
    const b = c.battle!;
    const u = b.units[0];
    const pod = c.pods[0];
    u.pos = { x: pod.pos.x, y: pod.pos.y + 2 };
    u.actions = 2;
    const stores = c.stores;
    const ev = moveUnit(c, u.colonistId, pod.pos)!;
    expect(ev.some((e) => e.t === 'pod' && e.id === pod.id)).toBe(true);
    expect(c.stores).toBe(stores + pod.stores);
    expect(b.cargo).toBe(pod.stores);
    expect(podAt(c, pod.pos)).toBeNull();
    // Stepping off and back on gives nothing more.
    moveUnit(c, u.colonistId, { x: pod.pos.x, y: pod.pos.y + 1 });
    u.actions = 2;
    const back = moveUnit(c, u.colonistId, pod.pos)!;
    expect(back.some((e) => e.t === 'pod')).toBe(false);
    expect(c.stores).toBe(stores + pod.stores);
  });

  it('walking through a pod on the way somewhere else also brings it in', () => {
    const base = inBattle();
    const pod = base.pods[1];
    base.battle!.units[0].pos = { x: pod.pos.x + 2, y: pod.pos.y };
    base.battle!.units[0].actions = 2;
    let found = false;
    for (const d of moveRange(base, base.battle!.units[0].colonistId).walk) {
      const c = structuredClone(base);
      const ev = moveUnit(c, c.battle!.units[0].colonistId, d)!;
      const path = ev.find((e) => e.t === 'move')!.path as { x: number; y: number }[];
      const through = path.slice(0, -1).some((q) => q.x === pod.pos.x && q.y === pod.pos.y);
      if (!through) continue;
      found = true;
      expect(ev.some((e) => e.t === 'pod')).toBe(true);
      expect(c.pods[1].taken).toBe(true);
      break;
    }
    expect(found).toBe(true);
  });

  it('the aftermath counts the cargo, and the pods stay taken in the next mission', () => {
    const c = inBattle();
    const b = c.battle!;
    const pod = c.pods[1];
    const u = b.units[0];
    u.pos = { x: pod.pos.x + 1, y: pod.pos.y };
    moveUnit(c, u.colonistId, pod.pos);
    b.outcome = 'held';
    b.phase = 'over';
    const s = concludeAttack(c);
    expect(s.cargo).toBe(pod.stores);
    finishBuildPhase(c);
    startBattle(c);
    expect(podAt(c, pod.pos)).toBeNull();
    expect(c.pods.filter((p) => !p.taken).length).toBe(PODS.length - 1);
  });

  it('a save from before the pods loads with every pod still lying out', () => {
    const c = newCampaign(9);
    const old = JSON.parse(serialize(c, []));
    delete old.campaign.pods;
    const f = deserialize(JSON.stringify(old))!;
    expect(f.campaign.pods.map((p) => p.id)).toEqual(PODS.map((p) => p.id));
    expect(f.campaign.pods.every((p) => !p.taken)).toBe(true);
  });
});
