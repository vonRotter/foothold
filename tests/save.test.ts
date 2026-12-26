import { describe, expect, it } from 'vitest';
import { campaignOver, concludeAttack, finishBuildPhase, newCampaign, placeWall } from '../src/sim/campaign';
import { beginBattle, endTurn, overwatch, runHits, shout, startBattle } from '../src/sim/combat';
import { SAVE_VERSION, describeSave, deserialize, serialize } from '../src/sim/save';
import type { Campaign } from '../src/sim/types';

/** The same scripted turns for both copies: everyone on overwatch, then end the turn. */
function playTurns(c: Campaign, n: number) {
  for (let i = 0; i < n && c.battle!.phase === 'player'; i++) {
    for (const u of c.battle!.units) if (!u.downed && u.actions > 0) overwatch(c, u.colonistId);
    endTurn(c);
  }
}

describe('save', () => {
  it('a restored mid-battle campaign continues exactly like the original', () => {
    const a = newCampaign(21);
    placeWall(a, { x: 18, y: 30 }, 'lowwall');
    finishBuildPhase(a);
    startBattle(a);
    beginBattle(a);
    playTurns(a, 2);
    const restored = deserialize(serialize(a, ['resist_ballistic']))!;
    expect(restored.known).toEqual(['resist_ballistic']);
    const b = restored.campaign;
    playTurns(a, 4);
    playTurns(b, 4);
    expect(b.battle!.log).toEqual(a.battle!.log);
    expect(b.rng.state).toBe(a.rng.state);
  });

  it('a save from before shouts and walls in battle still loads, with a run on the way', () => {
    const a = newCampaign(7);
    for (let i = 1; i < 3; i++) a.history.push({ attack: i, outcome: 'held', died: [], lost: [], downed: [], newScars: [] } as never);
    a.attack = 3;
    finishBuildPhase(a);
    startBattle(a);
    beginBattle(a);
    a.battle!.units.forEach((u, i) => (u.pos = { x: 14 + i, y: 35 }));
    for (let i = 0; i < 6 && !a.battle!.creatures.some((k) => runHits(a, k)); i++) endTurn(a);
    const runner = a.battle!.creatures.find((k) => runHits(a, k))!;
    const old = JSON.parse(serialize(a, []));
    for (const k of old.campaign.battle.creatures) delete k.lured;
    const c = deserialize(JSON.stringify(old))!.campaign;
    const k = c.battle!.creatures.find((x) => x.id === runner.id)!;
    expect(runHits(c, k)).toBeTruthy();
    const id = c.battle!.units[0].colonistId;
    c.battle!.units[0].pos = { x: k.pos.x + 2, y: k.pos.y };
    expect(shout(c, id)).toBeTruthy();
    expect(k.lured?.by).toBe(id);
    const again = deserialize(serialize(c, []))!.campaign; // and what is new is saved
    endTurn(c);
    endTurn(again);
    expect(again.battle!.log).toEqual(c.battle!.log);
  });

  it('rejects damaged or incompatible saves', () => {
    expect(deserialize(null)).toBeNull();
    expect(deserialize('{not json')).toBeNull();
    const good = JSON.parse(serialize(newCampaign(1), []));
    expect(deserialize(JSON.stringify({ ...good, version: SAVE_VERSION + 1 }))).toBeNull();
    expect(deserialize(JSON.stringify({ ...good, campaign: { ...good.campaign, colonists: null } }))).toBeNull();
  });

  it('reads a save from the three-mission version, and goes on to six', () => {
    const old = (c: Campaign) => {
      const f = JSON.parse(serialize(c, []));
      f.version = 1;
      f.campaign.totalAttacks = 3;
      delete f.campaign.offer;
      delete f.campaign.help;
      for (const x of f.campaign.colonists) delete x.perks;
      const b = f.campaign.battle;
      if (b) {
        for (const k of ['goal', 'clouds', 'nest', 'taken', 'freed']) delete b[k];
        for (const w of b.waves) delete w.at;
        for (const k of b.creatures) delete k.facing;
      }
      return deserialize(JSON.stringify(f))!.campaign;
    };
    // in the middle of a mission: it can be played to its end
    const a = newCampaign(9);
    finishBuildPhase(a);
    startBattle(a);
    beginBattle(a);
    playTurns(a, 1);
    const mid = old(a);
    expect(mid.totalAttacks).toBe(6);
    playTurns(mid, 40);
    expect(mid.battle!.phase).toBe('over');
    concludeAttack(mid);
    expect(campaignOver(mid)).toBeNull();
    // after its last mission: not won, but on to the fourth
    const b = newCampaign(9);
    for (let n = 1; n <= 3; n++) b.history.push({ ...mid.history[0], attack: n, outcome: 'held' });
    b.build = null;
    const done = old(b);
    expect(campaignOver(done)).toBeNull();
    expect(done.attack).toBe(4);
    expect(done.build).not.toBeNull();
    expect(done.offer).not.toBeNull();
  });

  it('describes where the campaign stands', () => {
    const c = newCampaign(3);
    expect(describeSave(deserialize(serialize(c, []))!)).toMatch(/^Building before mission 1 of 6 · 4 of 4 colonists · seed 3$/);
  });
});
