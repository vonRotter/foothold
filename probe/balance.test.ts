// Balance probe: plays many seeded campaigns with scripted bots and prints outcomes.
// Not part of `npm test`. Run with `npm run probe` (all of it), or a part of it:
//   npm run probe -- -t campaigns      npm run probe -- -t habits
// SEEDS=20 npm run probe for a quicker look.
import { describe, it } from 'vitest';
import { campaignOver, concludeAttack, finishBuildPhase, newCampaign, nextOffer, repairBuilding } from '../src/sim/campaign';
import type { Campaign, DareId, SiteId } from '../src/sim/types';
import { FIRST_CREW, ROSTER } from '../src/sim/data';
import { DARES, dareState, rewardText } from '../src/sim/dares';
import { NONE, average, built, carefulBuild, forgetful, guard, pickPerk, putBeacon, resetBuilt, resetTally, sensible, stationary, tally, type Bot } from './bots';

const ENV = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const SEEDS = Number(ENV.SEEDS) || 50;
/** MISSION=5 npm run probe -- -t habits: only that mission. */
const ONLY = (n: number) => !ENV.MISSION || Number(ENV.MISSION) === n;
/** SITE=island npm run probe: on that landing site. */
const SITE = (ENV.SITE ?? 'valley') as SiteId;
/** CREW=okafor,brandt,watanabe,abrams npm run probe: with these four. */
const CREW = ENV.CREW?.split(',') ?? FIRST_CREW;
const MISSIONS = [1, 2, 3, 4, 5, 6];

function run(name: string, bot: Bot, between: (c: Campaign) => void, perk: (seed: number, n: number) => 0 | 1 | null = (s, n) => (((s >> (n % 3)) & 1) as 0 | 1), far = false, crew = CREW, brief = false) {
  const held: Record<number, number> = {};
  const played: Record<number, number> = {};
  const length: Record<number, number> = {};
  const adaptations: Record<string, number> = {};
  const end = { won: 0, stranded: 0, fallen: 0 };
  let aboard = 0;
  let leftOut = 0;
  let turnedBack = 0;
  tally.beacon = 0;
  let dead = 0;
  let taken = 0;
  let freed = 0;
  for (let s = 1; s <= SEEDS; s++) {
    const c = newCampaign(s, SITE, false, crew);
    while (!campaignOver(c)) {
      const p = perk(s, c.history.length);
      if (p !== null) pickPerk(c, p);
      c.offer = null;
      putBeacon(c, far);
      between(c);
      finishBuildPhase(c);
      bot(c);
      const turn = c.battle!.turn;
      const sm = concludeAttack(c);
      played[sm.attack] = (played[sm.attack] ?? 0) + 1;
      length[sm.attack] = (length[sm.attack] ?? 0) + turn;
      if (sm.outcome === 'held' || sm.outcome === 'withdrew') held[sm.attack] = (held[sm.attack] ?? 0) + 1;
      taken += sm.taken?.length ?? 0;
      freed += sm.freed?.length ?? 0;
      aboard += sm.aboard?.length ?? 0;
      leftOut += sm.left?.length ?? 0;
      turnedBack += sm.turnedBack ? 1 : 0;
      if (sm.adaptation) adaptations[sm.adaptation.id] = (adaptations[sm.adaptation.id] ?? 0) + 1;
    }
    dead += c.colonists.filter((x) => x.status === 'dead').length;
    end[campaignOver(c)!] += 1;
  }
  if (brief) {
    const all = (r: Record<number, number>) => MISSIONS.reduce((n, m) => n + (r[m] ?? 0), 0);
    console.log(`${name.padEnd(44)} won ${String(end.won).padStart(3)}/${SEEDS}  held ${((100 * all(held)) / all(played)).toFixed(0)}% (${MISSIONS.map((m) => `${held[m] ?? 0}/${played[m] ?? 0}`).join(' ')})  dead ${(dead / SEEDS).toFixed(2)}  snares ${(tally.snares / SEEDS).toFixed(1)} mends ${(tally.mends / SEEDS).toFixed(1)} orders ${(tally.orders / SEEDS).toFixed(1)}`);
    return;
  }
  console.log(`\n${name} (${SEEDS} seeds)`);
  console.log(`  held / played, missions 1 to 6: ${MISSIONS.map((m) => `${held[m] ?? 0}/${played[m] ?? 0}`).join('  ')}`);
  console.log(`  turns on average: ${MISSIONS.map((m) => (played[m] ? (length[m] / played[m]).toFixed(1) : '-')).join('  ')}`);
  console.log(`  campaigns: won ${end.won}, lost at the last mission ${end.stranded}, no one left ${end.fallen}`);
  console.log(`  per campaign: dead ${(dead / SEEDS).toFixed(2)} · taken ${(taken / SEEDS).toFixed(2)} · brought home ${(freed / SEEDS).toFixed(2)}`);
  console.log(`  at the end: on board ${aboard} · still outside when the ship left ${leftOut} · missions 5 turned back from ${turnedBack} · times the beacon was carried ${tally.beacon}`);
  console.log(`  adaptations: ${Object.entries(adaptations).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')}`);
}

/** Without the answers that came later: low walls and shouts in battle. */
const OLD = { wall: false, shout: false };
const NEW = { wall: true, shout: true };
/** Without the answers of the last two missions: the bites told ahead, weapons on the nest, turning back, carrying the beacon. */
const NO_END = { prey: false, scorch: false, back: false, carry: false };

const GROWN = [
  { id: 'resist_ballistic', category: 'weapon', value: 'ballistic' },
  { id: 'torso_plates', category: 'part', value: 'torso' },
  { id: 'surge', category: 'time', value: 'early' },
  { id: 'hooked_limbs', category: 'position', value: 'cover' },
  { id: 'sunken_head', category: 'part', value: 'head' },
] as const;

/** One mission on its own, from a colony that has come this far without losses. */
function mission(n: number, name: string, bot: Bot, learned = false, seeds = SEEDS, dare: DareId | null = null) {
  let held = 0;
  let down = 0;
  let taken = 0;
  let hp = 0;
  let turnsN = 0;
  let left = 0;
  let kept = 0;
  for (let s = 1; s <= seeds; s++) {
    const c = newCampaign(s, SITE, false, CREW);
    // As if the missions before it had been held, with two walls' worth of stores each.
    for (let a = 1; a < n; a++) {
      c.history.push({ attack: a, outcome: 'held', intent: { kind: 'colonists', reason: '' }, kills: 0, creatures: 0, downed: [], died: [], newScars: [], adaptation: null });
      if (!learned) continue;
      c.offer = nextOffer(c);
      pickPerk(c, ((s >> (a % 3)) & 1) as 0 | 1);
      c.offer = null;
    }
    c.attack = n;
    // What the world has usually grown by then (see the campaigns above).
    c.adaptations = GROWN.slice(0, n - 1).map((a, i) => ({ ...a, after: i + 1 }));
    c.stores = 6 + 4 * (n - 1);
    putBeacon(c);
    carefulBuild(c);
    c.dare = dare;
    finishBuildPhase(c);
    bot(c);
    const b = c.battle!;
    if (dareState(c, b)?.state === 'kept') kept += 1;
    const start = b.startCount;
    turnsN += b.turn;
    if (b.outcome === 'held' || b.outcome === 'withdrew') held += 1;
    if (b.intent.kind === 'building') {
      const id = b.intent.buildingId;
      const x = c.buildings.find((q) => q.id === id)!;
      left += x.destroyed ? 0 : (100 * x.hp) / x.maxHp;
    }
    taken += b.taken.length;
    down += b.units.filter((u) => u.everDowned).length + (start - b.units.length - (b.ship?.aboard.length ?? 0) - b.taken.length);
    hp += c.colonists.reduce((q, x) => q + (x.status === 'active' ? x.hp : 0), 0);
  }
  console.log(`  ${name.padEnd(58)} ${dare ? `kept ${String(kept).padStart(2)} · ` : ''}held ${String(held).padStart(2)}/${seeds} · down or dead ${(down / seeds).toFixed(2)} · taken ${(taken / seeds).toFixed(2)} · health left ${(hp / seeds).toFixed(1)} of 22${left ? ` · building ${(left / seeds).toFixed(0)}%` : ''} · ${(turnsN / seeds).toFixed(1)} turns`);
}

describe('probe', () => {
  it('campaigns', () => {
    run('stands still, shoots the body, builds nothing, learns nothing', stationary, () => {}, () => null);
    run('average: builds and learns, forgets the new creature every other time', average, carefulBuild);
    run('average, but never uses walls or shouts in battle', forgetful(OLD), carefulBuild);
    run('average, but none of the new answers of missions 5 and 6', forgetful(NO_END), carefulBuild);
    run('guards the target, best shot, repairs the habitat', guard, (c) => {
      while (repairBuilding(c, 'habitat') === null);
    });
    resetBuilt();
    run('plays with sense, builds, learns, beacon near the middle', sensible(), carefulBuild);
    run('the same, and the beacon where the Hill starts furthest away', sensible(), carefulBuild, undefined, true);
    const per = (xs: number[]) => xs.map((x) => (x / SEEDS).toFixed(1)).join(' / ');
    console.log(`  before missions 1 to 6: low walls built ${per(built.walls)} · stores left ${per(built.storesLeft)}`);
    run('plays with sense, but never uses walls or shouts in battle', sensible(OLD), carefulBuild);
    run('plays with sense, but none of the new answers of missions 5 and 6', sensible(NO_END), carefulBuild);
    run('plays with sense, but never carries the beacon', sensible({ carry: false }), carefulBuild);
    // The same bot and builds, but every choice of what to learn is let go.
    run('plays with sense, builds, learns nothing', sensible(), carefulBuild, () => null);
  }, 3600000);

  it('crews', () => {
    const name = (ids: string[]) => ids.map((id) => ROSTER.find((r) => r.id === id)!.role).join(' ');
    const crews = [FIRST_CREW, ROSTER.slice(4).map((r) => r.id)];
    for (const r of ROSTER.slice(4)) for (const out of FIRST_CREW) crews.push([...FIRST_CREW.filter((x) => x !== out), r.id]);
    const part = Number(ENV.PART ?? -1);
    crews.forEach((crew, i) => {
      if (part >= 0 && i % 4 !== part) return;
      resetTally();
      run(name(crew), sensible(), carefulBuild, undefined, true, crew, true);
    });
  });

  /** CREW=okafor,brandt,watanabe,abrams npm run probe -- -t onecrew */
  it('onecrew', () => run(CREW.map((id) => ROSTER.find((r) => r.id === id)!.role).join(' '), sensible(), carefulBuild, undefined, true, CREW, true));

  it('missions', () => {
    console.log(`\nEach mission on its own, played three ways (${SEEDS} seeds; a colony without losses, that has learned one thing after each mission before)`);
    for (const n of MISSIONS.filter(ONLY)) {
      console.log(`Mission ${n}:`);
      mission(n, 'careless: stands still, shoots the body', stationary, true);
      mission(n, 'average: forgets the new creature every other time', average, true);
      mission(n, '  the same, but never uses walls or shouts in battle', forgetful(OLD), true);
      if (n >= 5) mission(n, '  the same, but none of the new answers of missions 5 and 6', forgetful(NO_END), true);
      if (n === 3) mission(n, '  the same, with walls but no shouts', forgetful({ shout: false }), true);
      if (n === 3) mission(n, '  the same, with shouts but no walls', forgetful({ wall: false }), true);
      if (n === 3) mission(n, '  the same, but heeds the red half the times it forgets', forgetful({}, 0.5), true);
      resetTally();
      mission(n, 'careful: answers it', sensible(), true);
      const t = tally;
      const acts = t.shots + t.thrown + t.watch + t.fires + t.walls + t.shouts;
      const pct = (x: number) => `${Math.round((100 * x) / Math.max(1, acts))}%`;
      console.log(
        `    what the careful one does: ${(t.steps / t.people).toFixed(1)} tiles walked per colonist per turn, ${(t.out / t.people).toFixed(1)} tiles from the middle, nearest friend ${(t.apart / t.people).toFixed(1)} tiles away` +
          ` · of all actions: shots at the body or head ${pct(t.shots - t.legs)}, at the legs ${pct(t.legs)}, thrown ${pct(t.thrown)}, overwatch ${pct(t.watch)}, nest fires ${pct(t.fires)}, walls put up ${pct(t.walls)}, shouts ${pct(t.shouts)}`,
      );
    }
  }, 3600000);

  it('dares', () => {
    console.log(`\nHow often a bot that does not know of the dare keeps it anyway (${SEEDS} seeds, one mission on its own)`);
    for (const n of MISSIONS.filter(ONLY))
      for (const d of Object.values(DARES).filter((x) => x.missions.includes(n))) mission(n, `mission ${n}, ${d.name} (${rewardText(d.reward)})`, sensible(), true, SEEDS, d.id);
  }, 3600000);

  it('habits', () => {
    console.log(`\nWhat each habit costs, in the mission that meets it (${SEEDS} seeds; a colony without losses, nothing learned)`);
    console.log('Mission 2, Rootcrawlers:');
    if (ONLY(2)) mission(2, 'plays with sense, but never uses Overwatch', sensible({ watch: false }));
    if (ONLY(2)) mission(2, 'waits on Overwatch, but everyone keeps moving', sensible({ noise: 'all' }));
    if (ONLY(2)) mission(2, 'waits on Overwatch, all quiet', sensible({ noise: undefined }));
    if (ONLY(2)) mission(2, 'waits on Overwatch, and one makes noise', sensible());
    console.log('Mission 3, Thornbacks:');
    if (ONLY(3)) mission(3, 'stands still, shoots the body', stationary);
    if (ONLY(3)) mission(3, 'forgets everything, but shouts and puts up walls', forgetful({ ...NONE, ...NEW }));
    if (ONLY(3)) mission(3, 'plays with sense, but always shoots their body', sensible({ flank: false, ...OLD }));
    if (ONLY(3)) mission(3, 'plays with sense, but always shoots their body; walls and shouts', sensible({ flank: false }));
    if (ONLY(3)) mission(3, 'legs, sides, grenades, but no eye for the run-up', sensible({ runs: false, ...OLD }));
    if (ONLY(3)) mission(3, 'plays with sense: legs, sides, grenades, run-ups', sensible(OLD));
    if (ONLY(3)) mission(3, 'plays with sense: legs, sides, grenades, run-ups, walls and shouts', sensible());
    console.log('Mission 4, Skimmers:');
    if (ONLY(4)) mission(4, 'stands still, shoots the body', stationary);
    if (ONLY(4)) mission(4, 'plays with sense, but spreads out', sensible({ pairs: false }));
    if (ONLY(4)) mission(4, 'always next to someone, but not braced', sensible({ braced: false }));
    if (ONLY(4)) mission(4, 'plays with sense: next to someone, and braced', sensible());
    console.log('Mission 5, Sporecasters:');
    if (ONLY(5)) mission(5, 'stands still, shoots the body', stationary);
    if (ONLY(5)) mission(5, 'plays with sense, but sticks together, clouds or not', sensible({ spread: false }));
    if (ONLY(5)) mission(5, 'apart, out of the clouds, but none of the new answers', sensible(NO_END));
    if (ONLY(5)) mission(5, 'plays with sense, but no eye for who is bitten next', sensible({ prey: false }));
    if (ONLY(5)) mission(5, 'plays with sense, but never flamer or grenade on the nest', sensible({ scorch: false }));
    if (ONLY(5)) mission(5, 'plays with sense: apart, out of the clouds', sensible());
    console.log('Mission 6, the Walking Hill:');
    if (ONLY(6)) mission(6, 'stands still, shoots the body', stationary);
    if (ONLY(6)) mission(6, 'plays with sense, but shoots the Hill anywhere', sensible({ kneel: false }));
    if (ONLY(6)) mission(6, 'legs, then the heart, but never carries the beacon', sensible({ carry: false }));
    if (ONLY(6)) mission(6, 'carries the beacon, and nothing else', forgetful({ ...NONE, carry: true }));
    if (ONLY(6)) mission(6, 'plays with sense: legs, then the heart', sensible());
  }, 3600000);
});
