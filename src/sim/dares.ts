// Dares: something harder, for whoever wants it. Before each mission from the second on, the
// briefing offers two, and taking none is always fine. A dare never makes a mission easier or its
// loss worse: it asks for the mission to be held, and for one thing more. Kept, it pays.
//
// Which two are on offer is a fixed rule over the campaign's seed and the mission, so nothing here
// touches the campaign's own dice.

import { chooseIntent } from './mind';
import { int, makeRng } from './rng';
import { ROLES, WEAPONS, type WaveDef } from './data';
import type { Battle, Campaign, DareId } from './types';

/** What a dare pays: stores, one more thing to learn, or only the telling of it. */
export type DareReward = { kind: 'stores'; stores: number } | { kind: 'lesson' } | { kind: 'story' };

export interface DareDef {
  id: DareId;
  name: string;
  /** What it asks for, on top of holding the mission. */
  text: string;
  reward: DareReward;
  /** The missions it can be offered in. */
  missions: number[];
}

export const DARE_STORES = 6;
const STORES: DareReward = { kind: 'stores', stores: DARE_STORES };
const LESSON: DareReward = { kind: 'lesson' };
const STORY: DareReward = { kind: 'story' };

export const HEAD_KILLS = 3;
export const WATCH_KILLS = 3;
export const BLAST_KILLS = 3;
/** The share of the target's health that has to be left. */
export const WHOLE_SHARE = 0.75;
/** The nest has to be ash by the end of this turn. */
export const QUICK_NEST = 3;

export const DARES: Record<DareId, DareDef> = {
  heads: { id: 'heads', name: 'Between the eyes', text: `Kill ${HEAD_KILLS} with shots to the head.`, reward: STORES, missions: [2, 4, 5] },
  watch: { id: 'watch', name: 'Let them come', text: `Kill ${WATCH_KILLS} on Overwatch.`, reward: STORES, missions: [2, 4] },
  blast: { id: 'blast', name: 'Fire and thunder', text: `Kill ${BLAST_KILLS} with grenades or the flamer.`, reward: STORES, missions: [2, 3, 5] },
  unhurt: { id: 'unhurt', name: 'Everyone on their feet', text: 'No one goes down, and no one is taken.', reward: STORES, missions: [2, 4, 5] },
  whole: { id: 'whole', name: 'Hardly a scratch', text: 'What they come for has three quarters of its health left at the end.', reward: STORES, missions: [3] },
  pack: { id: 'pack', name: 'More of them', text: 'Three more come with the first wave.', reward: LESSON, missions: [2, 3, 4] },
  everyone: { id: 'everyone', name: 'All hands', text: 'Everyone on the map kills at least one.', reward: LESSON, missions: [2, 4] },
  herd: { id: 'herd', name: 'None see the sun', text: 'Kill every Thornback before sunrise.', reward: LESSON, missions: [3] },
  grounded: { id: 'grounded', name: 'Feet on the ground', text: 'No Skimmer lifts anyone, not even for a moment.', reward: LESSON, missions: [4] },
  choir: { id: 'choir', name: 'Silence the choir', text: 'Kill every Sporecaster, and burn the nest.', reward: LESSON, missions: [5] },
  quick: { id: 'quick', name: 'Burn it early', text: `The nest is ash by the end of turn ${QUICK_NEST}.`, reward: LESSON, missions: [5] },
  giant: { id: 'giant', name: 'Bring down the hill', text: 'Kill the Walking Hill. Do not wait for the ship.', reward: STORY, missions: [6] },
  aboard: { id: 'aboard', name: 'All aboard', text: 'No one goes down, and the ship leaves no one behind.', reward: STORY, missions: [6] },
};

/** The two dares on offer for the mission being prepared: one that pays stores, and one that teaches. */
export function daresFor(c: Campaign, attack = c.attack): DareDef[] {
  // Looking after a building is only a dare when it is a building they come for.
  const building = chooseIntent(c).kind === 'building';
  // And a dare has to be possible with the people who are here.
  const blasts = c.colonists.some((x) => x.status === 'active' && !x.retired && ROLES[x.role].weapons.some((w) => WEAPONS[w].area));
  const pool = Object.values(DARES).filter((d) => d.missions.includes(attack) && (d.id !== 'whole' || building) && (d.id !== 'blast' || blasts));
  const rng = makeRng(Math.imul(c.seed + 1, 7919) + attack * 104729);
  const one = (kind: DareReward['kind']) => {
    const from = pool.filter((d) => d.reward.kind === kind);
    return from.length ? [from[int(rng, from.length)]] : [];
  };
  return attack === 6 ? pool : [...one('stores'), ...one('lesson')];
}

/** Take a dare for the mission being prepared, or none. False if it is not on offer, or it is too late. */
export function takeDare(c: Campaign, id: DareId | null): boolean {
  if (!c.build || (id && !daresFor(c).some((d) => d.id === id))) return false;
  c.dare = id;
  return true;
}

/** The waves with what a dare adds to them. */
export function withDare(waves: WaveDef[], dare: DareId | null | undefined): WaveDef[] {
  if (dare !== 'pack') return waves;
  return waves.map((w, i) => {
    if (i) return w;
    const mine = w.creatures.find((g) => g.species === 'grazer');
    return { ...w, creatures: mine ? w.creatures.map((g) => (g === mine ? { ...g, count: g.count + 3 } : g)) : [...w.creatures, { species: 'grazer' as const, count: 3 }] };
  });
}

export interface DareState {
  /** `kept` and `broken` are final only for what cannot change any more; the end of the mission decides. */
  state: 'open' | 'kept' | 'broken';
  /** Where it stands, in a word or two: "2 of 3". */
  count: string;
}

/** How the dare of this battle stands right now (at the end of the battle: how it went). */
export function dareState(c: Campaign, b: Battle): DareState | null {
  if (!b.dare) return null;
  const over = b.outcome !== null;
  const won = b.outcome === 'held' || b.outcome === 'withdrew';
  if (over && !won) return { state: 'broken', count: 'mission lost' };
  const tally = (n: number, of: number): DareState => ({ state: n >= of ? 'kept' : over ? 'broken' : 'open', count: `${Math.min(n, of)} of ${of}` });
  /** Kept by nothing having gone wrong. */
  const clean = (ok: boolean, good: string, bad: string): DareState => ({ state: ok ? (over ? 'kept' : 'open') : 'broken', count: ok ? good : bad });
  switch (b.dare) {
    case 'heads': return tally(b.kills.filter((k) => k.part === 'head').length, HEAD_KILLS);
    case 'watch': return tally(b.kills.filter((k) => k.watch).length, WATCH_KILLS);
    case 'blast': return tally(b.kills.filter((k) => k.part === null).length, BLAST_KILLS);
    case 'everyone': return tally(new Set(b.kills.map((k) => k.by)).size, b.startCount);
    case 'herd':
    case 'choir': {
      const all = b.creatures.filter((k) => k.species === (b.dare === 'herd' ? 'thornback' : 'sporecaster'));
      return tally(all.filter((k) => !k.alive).length, all.length);
    }
    case 'unhurt':
    case 'aboard': {
      const fell = b.startCount - [...b.units, ...(b.ship?.aboard ?? [])].filter((u) => !u.everDowned).length - (b.left?.length ?? 0);
      if (b.left?.length) return clean(false, '', `${b.left.length} left behind`);
      return clean(fell === 0, over ? 'everyone' : 'so far, so good', `${fell} went down`);
    }
    case 'grounded': return clean(!b.lifted, over ? 'no one lifted' : 'so far, so good', 'someone was lifted');
    case 'whole': {
      const id = b.intent.kind === 'building' ? b.intent.buildingId : null;
      const x = c.buildings.find((q) => q.id === id);
      if (!x) return clean(false, '', 'gone');
      const share = Math.max(0, x.hp) / x.maxHp;
      const pct = `${Math.floor(share * 100)}% left`;
      // Quick repair can still bring it back up before the end.
      return { state: share >= WHOLE_SHARE ? (over ? 'kept' : 'open') : over || x.destroyed ? 'broken' : 'open', count: pct };
    }
    case 'pack': return clean(true, over ? 'held' : 'hold the mission', '');
    case 'quick': {
      const late = b.turn > QUICK_NEST;
      return clean(!late, over ? `turn ${b.turn}` : `${QUICK_NEST - b.turn + 1} turn${b.turn === QUICK_NEST ? '' : 's'} left`, 'too late');
    }
    case 'giant': {
      const hill = b.creatures.find((k) => k.species === 'hill');
      return { state: hill && !hill.alive ? 'kept' : over ? 'broken' : 'open', count: hill ? `${Math.max(0, hill.hp)} of ${hill.maxHp} left` : '' };
    }
  }
}

/** What a dare pays, in words. */
export function rewardText(r: DareReward): string {
  return r.kind === 'stores' ? `+${r.stores} stores` : r.kind === 'lesson' ? 'One more thing to learn' : 'A story to take home';
}
