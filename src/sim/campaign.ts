// The campaign: one landing site, the same colonists, six attacks. Nothing resets.
// The game starts in a build phase; each mission is followed by another one.

import { battleOf, clearNest, gentleMission } from './combat';
import { ADAPTATIONS, BUILDINGS, REBUILT_HP_SHARE, COSTS, FIRST_CREW, PERKS, REPAIR_HP, ROLES, ROSTER, SCARS, SCAR_ORDER, START_STORES, STARTING_BASE, TOTAL_ATTACKS } from './data';
import { lessonOf } from './lesson';
import { DARES, dareState } from './dares';
import { chooseAdaptation } from './mind';
import { CENTER, COLONY_RADIUS, canPlaceBuilding, chebyshev, dist, inBounds, inColony, parseMap, placeBuilding, samePos, tileAt } from './map';
import { makeRng, next, pick } from './rng';
import { SITES } from './sites';
import type { AttackSummary, Building, BuildingKind, BuildPhase, Campaign, Colonist, Job, PerkId, PerkOffer, Placement, ScarId, SiteId, StructureKind, Vec } from './types';

/**
 * What a world that remembers has already grown before the first landing: two answers of different
 * kinds. They come from the seed, not from the campaign's own dice.
 */
function remembered(seed: number): Campaign['adaptations'] {
  const rng = makeRng(Math.imul(seed, 31337) + 17);
  const a = pick(rng, ADAPTATIONS);
  const b = pick(rng, ADAPTATIONS.filter((x) => x.category !== a.category));
  return [a, b].map((d) => ({ id: d.id, category: d.category, value: d.value, after: 0 }));
}

export function newCampaign(seed: number, site: SiteId = 'valley', remembers = false, crew: string[] = FIRST_CREW): Campaign {
  const ground = SITES[site];
  const map = parseMap(ground);
  const h = STARTING_BASE.habitat;
  // A concrete apron around the habitat.
  for (let y = h.y - 2; y <= h.y + 4; y++) for (let x = h.x - 2; x <= h.x + 4; x++) tileAt(map, x, y).base = 'pad';
  const habitat: Building = { id: 'habitat', kind: 'habitat', pos: { ...h }, size: 3, hp: BUILDINGS.habitat.hp, maxHp: BUILDINGS.habitat.hp, destroyed: false, droppedAfter: 0 };
  placeBuilding(map, habitat);
  for (const st of ground.structures) tileAt(map, st.x, st.y).structure = { kind: st.kind, overgrowth: 0 };
  const colonists: Colonist[] = ROSTER.map((r, i) => ({ r, i })).filter(({ r }) => crew.includes(r.id)).map(({ r, i }) => ({
    id: r.id,
    name: r.name,
    role: r.role,
    hp: ROLES[r.role].hp,
    maxHp: ROLES[r.role].hp,
    scars: [],
    downings: 0,
    status: 'active',
    retired: false,
    training: null,
    portraitSeed: seed * 31 + i * 7919,
    perks: [],
  }));
  const c: Campaign = {
    seed,
    site,
    remembers,
    rng: makeRng(seed),
    map,
    buildings: [habitat],
    colonists,
    stores: START_STORES,
    salvage: 0,
    attack: 1,
    totalAttacks: TOTAL_ATTACKS,
    adaptations: remembers ? remembered(seed) : [],
    kills: [],
    battle: null,
    nextIntent: null,
    build: null,
    history: [],
    lastGrowth: 0,
    pods: startingPods(site),
    offer: null,
    help: false,
  };
  startBuildPhase(c);
  return c;
}

/** The cargo pods as they lie after landing, none taken yet. */
export function startingPods(site: SiteId = 'valley'): Campaign['pods'] {
  return SITES[site].pods.map((p) => ({ ...p, pos: { ...p.pos }, taken: false }));
}

// ---------------------------------------------------------------- after an attack

/**
 * Close the battle: downed colonists become scarred, the mind pushes its adaptation,
 * and the world grows. Returns the summary shown on the aftermath screen.
 */
export function concludeAttack(c: Campaign): AttackSummary {
  const b = battleOf(c);
  if (!b.outcome) throw new Error('battle not over');
  const summary: AttackSummary = {
    attack: b.attack,
    outcome: b.outcome,
    intent: b.intent,
    kills: b.kills.length,
    creatures: b.creatures.length,
    downed: [],
    died: [],
    newScars: [],
    adaptation: null,
    cargo: b.cargo ?? 0,
    carried: [],
    lost: [],
    rebuilt: [],
    storesLost: b.storesLost ?? 0,
    taken: [...b.taken],
    freed: [...b.freed],
    dare: null,
    ...(b.ship ? { aboard: b.ship.aboard.map((u) => u.colonistId), left: [...(b.left ?? [])] } : {}),
    ...(b.turnedBack ? { turnedBack: true } : {}),
    lesson: b.outcome === 'held' || b.outcome === 'withdrew' ? null : lessonOf(c, b),
  };
  const dare = dareState(c, b);
  if (dare && b.dare) {
    const kept = dare.state === 'kept';
    summary.dare = { id: b.dare, kept, count: dare.count };
    const pay = DARES[b.dare].reward;
    if (kept && pay.kind === 'stores') c.stores += pay.stores;
    if (kept && pay.kind === 'lesson') c.owed = (c.owed ?? 0) + 1;
  }
  const gentle = gentleMission(b.attack);

  // Everyone who died during the battle.
  for (const col of c.colonists) if (col.status === 'dead' && !c.history.some((h) => h.died.includes(col.id))) summary.died.push(col.id);

  // Mission 1: whoever would have bled out was carried back. They count as downed (a scar).
  const carried = (b.carried ?? []).map((id) => ({ colonistId: id, everDowned: true }));
  summary.carried!.push(...(b.carried ?? []));
  if (b.outcome === 'fallen' && !gentle) {
    // No one left standing: the downed are taken where they lie.
    for (const u of b.units) {
      const col = c.colonists.find((x) => x.id === u.colonistId)!;
      col.status = 'dead';
      col.hp = 0;
      summary.died.push(col.id);
    }
  } else {
    if (b.outcome === 'fallen') {
      // Mission 1: no one left standing, but the downed are carried back, not taken.
      for (const u of b.units) if (u.downed && !summary.carried!.includes(u.colonistId)) summary.carried!.push(u.colonistId);
    }
    for (const u of [...b.units, ...(b.ship?.aboard ?? []), ...carried]) {
      if (!u.everDowned) continue;
      const col = c.colonists.find((x) => x.id === u.colonistId)!;
      col.downings += 1;
      summary.downed.push(col.id);
      const scar = pick(c.rng, SCAR_ORDER) as ScarId;
      if (col.scars.includes(scar)) col.retired = true;
      col.scars.push(scar);
      summary.newScars.push({ colonistId: col.id, scar });
      col.hp = Math.max(1, col.hp);
    }
  }

  // What the world destroyed: gone for good, except in the first mission, where it is rebuilt.
  for (const bld of c.buildings) {
    if (!bld.destroyed || c.history.some((h) => h.lost?.includes(bld.id))) continue;
    if (gentle) {
      bld.destroyed = false;
      bld.hp = Math.max(1, Math.round(bld.maxHp * REBUILT_HP_SHARE));
      for (let y = bld.pos.y; y < bld.pos.y + bld.size; y++) for (let x = bld.pos.x; x < bld.pos.x + bld.size; x++) tileAt(c.map, x, y).rubble = false;
      placeBuilding(c.map, bld);
      summary.rebuilt!.push(bld.id);
    } else summary.lost!.push(bld.id);
  }

  if (b.nest) clearNest(c, b.nest.hp <= 0);
  c.kills.push(...b.kills);
  const chosen = chooseAdaptation(b.kills, c.adaptations, b.attack);
  if (chosen) {
    c.adaptations.push(chosen.adaptation);
    summary.adaptation = chosen.adaptation;
  }
  c.history.push(summary);
  c.lastGrowth = growWorld(c);
  if (!campaignOver(c)) {
    c.offer = nextOffer(c) ?? owedOffer(c);
    startBuildPhase(c);
  }
  return summary;
}

// ---------------------------------------------------------------- what colonists learn

/**
 * After every mission survived, one colonist learns one of two things: each in turn, in the order
 * of the squad, two that suit their role. Once everyone on their feet has learned something, the
 * choice is for the whole squad.
 */
export function nextOffer(c: Campaign): PerkOffer | null {
  const pairFor = (role: Colonist['role'] | null) => Object.values(PERKS).filter((p) => p.role === role).map((p) => p.id) as [PerkId, PerkId];
  for (const col of c.colonists) {
    if (col.status !== 'active' || col.retired || col.perks?.length) continue;
    return { colonistId: col.id, options: pairFor(col.role) };
  }
  const squad = pairFor(null);
  return c.colonists.some((x) => squad.some((p) => x.perks?.includes(p))) ? null : { colonistId: null, options: squad };
}

/**
 * The extra lesson a kept dare has earned: what two colonists passed by the first time. Nothing if
 * fewer than two of them have learned anything yet, or are still here (the lesson stays owed).
 */
export function owedOffer(c: Campaign): PerkOffer | null {
  if (!c.owed) return null;
  const open: { who: string; perk: PerkId }[] = [];
  for (const col of c.colonists) {
    if (col.status !== 'active' || col.retired || !col.perks?.length) continue;
    const perk = Object.values(PERKS).find((p) => p.role === col.role && !col.perks?.includes(p.id));
    if (perk) open.push({ who: col.id, perk: perk.id });
  }
  const first = open[0];
  const second = open.find((x) => x.perk !== first.perk);
  if (!second) return null;
  c.owed -= 1;
  return { colonistId: null, options: [first.perk, second.perk], to: [first.who, second.who] };
}

/** Take one of the two things on offer. False if it is not on offer. */
export function learn(c: Campaign, perk: PerkId): boolean {
  const o = c.offer;
  if (!o || !o.options.includes(perk)) return false;
  if (o.to) {
    const col = c.colonists.find((x) => x.id === o.to![o.options.indexOf(perk)]);
    if (col) col.perks = [...(col.perks ?? []), perk];
    c.offer = owedOffer(c);
    return true;
  }
  for (const col of c.colonists) {
    if (o.colonistId ? col.id !== o.colonistId : col.status === 'dead') continue;
    col.perks = [...(col.perks ?? []), perk];
    if (perk === 'tough') {
      col.maxHp += 2;
      if (col.status === 'active') col.hp += 2;
    }
  }
  c.offer = owedOffer(c);
  return true;
}

/**
 * How the campaign ended, if it has: `won` when the ship landed, `stranded` when the last mission
 * was lost but someone is still there, `fallen` when no one is left at the landing site.
 */
export function campaignOver(c: Campaign): 'won' | 'stranded' | 'fallen' | null {
  if (c.colonists.every((x) => x.status !== 'active')) return 'fallen';
  if (c.history.length < c.totalAttacks) return null;
  const last = c.history[c.history.length - 1].outcome;
  return last === 'held' || last === 'withdrew' ? 'won' : 'stranded';
}

// ---------------------------------------------------------------- the world grows

/** Thorn mats spread from the forest and existing growth, leaning toward the colony. */
export function growWorld(c: Campaign): number {
  const n = 6 + 3 * c.history.length;
  let grown = 0;
  for (let i = 0; i < n; i++) {
    const cands: { p: Vec; w: number }[] = [];
    for (let y = 0; y < c.map.h; y++) {
      for (let x = 0; x < c.map.w; x++) {
        const t = tileAt(c.map, x, y);
        if (t.growth || t.burned || t.base === 'rock' || t.base === 'tree' || t.base === 'pad' || t.base === 'water' || t.base === 'ford' || t.buildingId || t.structure) continue;
        let seeded = false;
        for (let dy = -1; dy <= 1 && !seeded; dy++)
          for (let dx = -1; dx <= 1 && !seeded; dx++) {
            if (!dx && !dy) continue;
            const nx = x + dx;
            const ny = y + dy;
            if (!inBounds(c.map, nx, ny)) continue;
            const nt = tileAt(c.map, nx, ny);
            if (nt.growth || (nt.base === 'tree' && !nt.burned)) seeded = true;
          }
        if (!seeded) continue;
        // The world pushes inward.
        const w = 1 / (1 + dist({ x, y }, CENTER) / 5);
        cands.push({ p: { x, y }, w });
      }
    }
    if (!cands.length) break;
    const total = cands.reduce((s, q) => s + q.w, 0);
    let r = next(c.rng) * total;
    let chosen = cands[cands.length - 1].p;
    for (const q of cands) {
      r -= q.w;
      if (r <= 0) {
        chosen = q.p;
        break;
      }
    }
    tileAt(c.map, chosen.x, chosen.y).growth = true;
    grown += 1;
  }
  // Growth eats cover: every structure touching growth is overgrown a little more.
  for (let y = 0; y < c.map.h; y++)
    for (let x = 0; x < c.map.w; x++) {
      const s = tileAt(c.map, x, y).structure;
      if (!s) continue;
      let touch = false;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if (inBounds(c.map, x + dx, y + dy) && tileAt(c.map, x + dx, y + dy).growth) touch = true;
        }
      if (touch) s.overgrowth += 1;
    }
  return grown;
}

// ---------------------------------------------------------------- the build phase
//
// Between missions (and before the first) each colonist gets one job. Builders supply
// build points; placing walls, clearing growth and repairing spend them, plus stores.
// Everything placed this phase can be undone until the next mission starts.

export const JOB_LABEL: Record<Job['kind'], string> = {
  rest: 'Rest',
  build: 'Build',
  heal: 'Heal',
  staff: 'Staff',
  train: 'Train',
};

export function startBuildPhase(c: Campaign): void {
  const lab = c.buildings.find((b) => b.kind === 'lab' && !b.destroyed);
  const ward = c.buildings.find((b) => b.kind === 'infirmary' && !b.destroyed);
  const jobs: Record<string, Job> = {};
  for (const col of c.colonists) {
    if (col.status !== 'active') continue;
    if (col.role === 'xenobiologist' && lab) jobs[col.id] = { kind: 'staff', buildingId: lab.id };
    else if (col.role === 'medic' && ward && scarToHeal(c)) jobs[col.id] = { kind: 'staff', buildingId: ward.id };
    else if (col.hp < col.maxHp && col.role !== 'engineer') jobs[col.id] = { kind: 'heal' };
    else jobs[col.id] = { kind: 'build' };
  }
  c.build = { jobs, spent: 0, placed: [] };
  c.battle = null;
  c.dare = null;
  // During the build phase, `attack` already names the mission being prepared for.
  c.attack = c.history.length + 1;
}

function phase(c: Campaign): BuildPhase {
  if (!c.build) throw new Error('not in a build phase');
  return c.build;
}

/**
 * What there is to pay with. Stores are the one resource: kills add to them directly. The
 * separate salvage count is only left over in old saves, and is spent first.
 */
export function material(c: Campaign): number {
  return c.stores + c.salvage;
}

export function buildPointsTotal(c: Campaign, jobs = phase(c).jobs): number {
  let n = 0;
  for (const [id, j] of Object.entries(jobs)) {
    const col = c.colonists.find((x) => x.id === id);
    if (j.kind === 'build' && col && col.status === 'active') n += ROLES[col.role].buildPoints;
  }
  return n;
}

/** The build points one colonist brings to the phase: their role's points if their job is Build. */
export function pointsOf(c: Campaign, colonistId: string, jobs = phase(c).jobs): number {
  const col = c.colonists.find((x) => x.id === colonistId);
  return jobs[colonistId]?.kind === 'build' && col && col.status === 'active' ? ROLES[col.role].buildPoints : 0;
}

/** How many of this colonist's build points are already spent this phase. */
export function pointsUsedBy(c: Campaign, colonistId: string): number {
  let n = 0;
  for (const p of phase(c).placed) n += p.paidBy?.[colonistId] ?? 0;
  return n;
}

/** Build points still unspent, summed over the builders. Each builder's points are their own. */
export function buildPointsLeft(c: Campaign): number {
  let n = 0;
  for (const col of c.colonists) n += Math.max(0, pointsOf(c, col.id) - pointsUsedBy(c, col.id));
  return n;
}

/**
 * Who pays `bp` build points: the builders in the order of the jobs list, each one's points used
 * up before the next one's. Null if there are not enough. Changes nothing.
 */
function payers(c: Campaign, bp: number, partial = false): Record<string, number> | null {
  const out: Record<string, number> = {};
  let need = bp;
  for (const col of c.colonists) {
    if (need <= 0) break;
    const left = pointsOf(c, col.id) - pointsUsedBy(c, col.id);
    if (left <= 0) continue;
    const n = Math.min(left, need);
    out[col.id] = n;
    need -= n;
  }
  return need > 0 && !partial ? null : out;
}

/**
 * Saves from before build points had owners: give each placement its payers, in the order they
 * were placed, as if they had been paid the way they are now.
 */
export function fillPayers(c: Campaign): void {
  if (!c.build) return;
  for (const p of c.build.placed) if (!p.paidBy) p.paidBy = payers(c, p.bp, true)!;
}

export function workshopStaffed(c: Campaign, jobs = phase(c).jobs): boolean {
  const ws = c.buildings.find((b) => b.kind === 'workshop' && !b.destroyed);
  if (!ws) return false;
  return Object.entries(jobs).some(([id, j]) => j.kind === 'staff' && j.buildingId === ws.id && c.colonists.find((x) => x.id === id)?.role === 'engineer');
}

/** The infirmary is standing, and a medic works in it this phase. */
export function wardStaffed(c: Campaign): boolean {
  const ward = c.buildings.find((b) => b.kind === 'infirmary' && !b.destroyed);
  if (!ward || !c.build) return false;
  return Object.entries(c.build.jobs).some(([id, j]) => j.kind === 'staff' && j.buildingId === ward.id && c.colonists.find((x) => x.id === id)?.role === 'medic');
}

/** The scar a medic in the infirmary would heal next: the newest one of whoever has the most of them. */
export function scarToHeal(c: Campaign): { who: Colonist; scar: ScarId } | null {
  const who = c.colonists.filter((x) => x.status === 'active' && x.scars.length).sort((p, q) => q.scars.length - p.scars.length)[0];
  return who ? { who, scar: who.scars[who.scars.length - 1] } : null;
}

/** The xeno lab is standing, staffed by a xenobiologist, and there are bodies from the last mission. */
export function reportAvailable(c: Campaign): boolean {
  if (!c.build) return false;
  const lab = c.buildings.find((b) => b.kind === 'lab' && !b.destroyed);
  const last = c.history[c.history.length - 1];
  if (!lab || !last || last.kills === 0) return false;
  return Object.entries(c.build.jobs).some(([id, j]) => j.kind === 'staff' && j.buildingId === lab.id && c.colonists.find((x) => x.id === id)?.role === 'xenobiologist');
}

export function canTrain(col: Colonist): boolean {
  return col.status === 'active' && col.scars.length > 0;
}

/**
 * What changing this colonist's job would take back, newest first: everything their build points
 * paid for (they no longer bring those points), and anything placed later on the same tiles,
 * which stood on it. Empty if the new job keeps their points.
 */
export function jobTakesBack(c: Campaign, colonistId: string, job: Job): Placement[] {
  const b = phase(c);
  if (pointsOf(c, colonistId, { ...b.jobs, [colonistId]: job }) >= pointsUsedBy(c, colonistId)) return [];
  const gone = new Set<number>();
  b.placed.forEach((p, i) => {
    if ((p.paidBy?.[colonistId] ?? 0) > 0) gone.add(i);
  });
  for (let i = 0; i < b.placed.length; i++) {
    const p = b.placed[i];
    if (!gone.has(i) || p.kind === 'repair') continue;
    for (let j = i + 1; j < b.placed.length; j++) {
      const q = b.placed[j];
      if (q.kind !== 'repair' && samePos(q.pos, p.pos)) gone.add(j);
    }
  }
  return [...gone].sort((x, y) => y - x).map((i) => b.placed[i]);
}

/** In a few words, what a list of placements is: "2 low walls and a repair". */
export function placementsPhrase(list: Placement[]): string {
  const n = { lowwall: 0, wall: 0, repair: 0, clear: 0 };
  for (const p of list) {
    if (p.kind === 'wall') n[p.wall === 'wall' ? 'wall' : 'lowwall'] += 1;
    else n[p.kind] += 1;
  }
  const bits: string[] = [];
  const count = (k: number, one: string, many: string) => k && bits.push(k === 1 ? `a ${one}` : `${k} ${many}`);
  count(n.lowwall, 'low wall', 'low walls');
  count(n.wall, 'full wall', 'full walls');
  count(n.repair, 'repair', 'repairs');
  count(n.clear, 'patch of cut thorn', 'patches of cut thorn');
  return bits.length > 1 ? `${bits.slice(0, -1).join(', ')} and ${bits[bits.length - 1]}` : (bits[0] ?? 'nothing');
}

/** The message after a job change took work back. */
export function takeBackMessage(c: Campaign, colonistId: string, list: Placement[]): string {
  const first = (c.colonists.find((x) => x.id === colonistId)?.name ?? '').split(' ')[0];
  const stores = list.reduce((s, p) => s + (p.kind === 'clear' ? 0 : p.stores + p.salvage), 0);
  const back = stores ? ` ${stores} store${stores === 1 ? ' goes' : 's go'} back.` : '';
  return `${first} stops building, so what ${first}'s build points paid for is taken back: ${placementsPhrase(list)}.${back}`;
}

/**
 * Change a colonist's job. Returns a reason if it cannot be done. Build points belong to the
 * builder who brings them, so taking a builder off Build takes back what their points paid for
 * (see jobTakesBack; the interface says so before and after).
 */
export function setJob(c: Campaign, colonistId: string, job: Job): string | null {
  const b = phase(c);
  const col = c.colonists.find((x) => x.id === colonistId);
  if (!col || col.status !== 'active') return 'They cannot work.';
  if (job.kind === 'train' && (!canTrain(col) || job.role === col.role)) return 'Only a scarred colonist can retrain, and only into a different role.';
  if (job.kind === 'staff' && !c.buildings.some((x) => x.id === job.buildingId && !x.destroyed)) return 'That building is not standing.';
  const jobs = { ...b.jobs, [colonistId]: job };
  const back = jobTakesBack(c, colonistId, job);
  const kept = b.placed.filter((p) => !back.includes(p));
  if (!workshopStaffed(c, jobs) && kept.some((p) => p.kind === 'wall' && p.wall === 'wall')) return 'Full walls placed this phase need the workshop staffed. Undo them first.';
  for (const p of back) undoPlacement(c, b.placed.indexOf(p));
  b.jobs = jobs;
  return null;
}

/** The refusal when the stores run out, with the numbers. */
export function notEnoughStores(c: Campaign, need: number): string {
  return `Not enough stores: this costs ${need}, and ${material(c)} ${material(c) === 1 ? 'is' : 'are'} left. Undo a wall (Z) to get its stores back.`;
}

/** Pay from leftover salvage (old saves) first, then stores. */
function pay(c: Campaign, amount: number): { salvage: number; stores: number } | null {
  if (material(c) < amount) return null;
  const salvage = Math.min(c.salvage, amount);
  c.salvage -= salvage;
  c.stores -= amount - salvage;
  return { salvage, stores: amount - salvage };
}

/** Why a wall cannot go here, or null if it can. Does not check points or material. */
export function buildBlocked(c: Campaign, p: Vec, wall: StructureKind): string | null {
  if (!inBounds(c.map, p.x, p.y)) return 'Off the map.';
  if (!inColony(p)) return 'Outside the colony. You can only build inside the marked area.';
  const t = tileAt(c.map, p.x, p.y);
  if (t.base === 'water' || t.base === 'ford') return 'Not in the water.';
  if (t.base === 'rock' || t.base === 'tree') return 'Something is already standing there.';
  if (t.buildingId) return 'A building stands there.';
  if (t.growth) return 'Thorn grows there. Clear it first.';
  if (wall === 'crate') return 'Crates cannot be built.';
  // Building over an existing wall repairs overgrowth, or raises a low wall to a full one.
  if (t.structure && !(t.structure.kind !== 'wall' && wall === 'wall') && t.structure.overgrowth === 0) return 'There is already a wall there.';
  return null;
}

export function canBuildAt(c: Campaign, p: Vec, wall: StructureKind): boolean {
  return buildBlocked(c, p, wall) === null;
}

/** Place a low or full wall. Returns a reason if it cannot be done. */
export function placeWall(c: Campaign, p: Vec, wall: 'lowwall' | 'wall'): string | null {
  const b = phase(c);
  const why = buildBlocked(c, p, wall);
  if (why) return why;
  if (wall === 'wall' && !workshopStaffed(c)) return 'Full walls need a workshop staffed by the engineer.';
  const cost = COSTS[wall];
  const by = payers(c, cost.bp);
  if (!by) return 'No build points left. Put more people on Build.';
  const paid = pay(c, cost.stores);
  if (!paid) return notEnoughStores(c, cost.stores);
  const t = tileAt(c.map, p.x, p.y);
  b.spent += cost.bp;
  b.placed.push({ kind: 'wall', pos: { ...p }, wall, bp: cost.bp, ...paid, replaced: t.structure?.kind ?? null, overgrowth: t.structure?.overgrowth ?? 0, rubble: t.rubble, paidBy: by });
  t.structure = { kind: wall, overgrowth: 0 };
  t.rubble = false;
  return null;
}

/** Cut back thorn. Allowed a little beyond the colony, to open sight lines. */
export function clearGrowth(c: Campaign, p: Vec): string | null {
  const b = phase(c);
  if (!inBounds(c.map, p.x, p.y) || chebyshev(p, CENTER) > COLONY_RADIUS + 4) return 'Too far out to work safely.';
  const t = tileAt(c.map, p.x, p.y);
  if (!t.growth) return 'No growth there.';
  const by = payers(c, COSTS.clear.bp);
  if (!by) return 'No build points left. Put more people on Build.';
  b.spent += COSTS.clear.bp;
  b.placed.push({ kind: 'clear', pos: { ...p }, bp: COSTS.clear.bp, paidBy: by });
  t.growth = false;
  return null;
}

export function repairBuilding(c: Campaign, buildingId: string): string | null {
  const b = phase(c);
  const bld = c.buildings.find((x) => x.id === buildingId);
  if (!bld || bld.destroyed) return 'Nothing left to repair.';
  if (bld.hp >= bld.maxHp) return 'It is not damaged.';
  const by = payers(c, COSTS.repair.bp);
  if (!by) return 'No build points left. Put more people on Build.';
  const paid = pay(c, COSTS.repair.stores);
  if (!paid) return notEnoughStores(c, COSTS.repair.stores);
  const hp = Math.min(REPAIR_HP, bld.maxHp - bld.hp);
  bld.hp += hp;
  b.spent += COSTS.repair.bp;
  b.placed.push({ kind: 'repair', buildingId, hp, bp: COSTS.repair.bp, ...paid, paidBy: by });
  return null;
}

/** Undo something placed this phase at `p` (a wall or a cleared patch). */
export function undoAt(c: Campaign, p: Vec): boolean {
  const b = phase(c);
  for (let i = b.placed.length - 1; i >= 0; i--) {
    const pl = b.placed[i];
    if (pl.kind === 'repair' || !samePos(pl.pos, p)) continue;
    undoPlacement(c, i);
    return true;
  }
  return false;
}

/** Undo the most recent placement of any kind. */
export function undoLast(c: Campaign): boolean {
  const b = phase(c);
  if (!b.placed.length) return false;
  undoPlacement(c, b.placed.length - 1);
  return true;
}

function undoPlacement(c: Campaign, i: number) {
  const b = phase(c);
  const pl = b.placed[i];
  b.placed.splice(i, 1);
  b.spent -= pl.bp;
  if (pl.kind === 'wall') {
    const t = tileAt(c.map, pl.pos.x, pl.pos.y);
    // Back exactly as it was: undoing must not mend an overgrown wall or clear rubble for free.
    t.structure = pl.replaced ? { kind: pl.replaced, overgrowth: pl.overgrowth ?? 0 } : null;
    if (pl.rubble) t.rubble = true;
    c.salvage += pl.salvage;
    c.stores += pl.stores;
  } else if (pl.kind === 'clear') {
    tileAt(c.map, pl.pos.x, pl.pos.y).growth = true;
  } else {
    const bld = c.buildings.find((x) => x.id === pl.buildingId)!;
    bld.hp -= pl.hp;
    c.salvage += pl.salvage;
    c.stores += pl.stores;
  }
}

/** The beacon comes down before the last mission, not sooner. */
export function beaconDue(c: Campaign): boolean {
  return c.history.length === c.totalAttacks - 1;
}

/** What still has to be done before the next mission can start, or null. */
export function notReady(c: Campaign): string | null {
  if (beaconDue(c) && !c.buildings.some((b) => b.kind === 'beacon')) return 'The beacon is not down yet, and without it the ship cannot land. Choose Beacon in the tool bar, then a place for it inside the dashed line. It is free.';
  return null;
}

export function canDrop(c: Campaign, kind: BuildingKind, pos: Vec): boolean {
  if (kind === 'habitat' || !c.build) return false;
  if (c.buildings.some((b) => b.kind === kind)) return false;
  if (kind === 'beacon' && !beaconDue(c)) return false;
  if (c.stores < BUILDINGS[kind].cost) return false;
  return canPlaceBuilding(c.map, pos, BUILDINGS[kind].size);
}

/** Drop a building from orbit. Irreversible, and the world notices. */
export function dropBuilding(c: Campaign, kind: BuildingKind, pos: Vec): Building | null {
  if (!canDrop(c, kind, pos)) return null;
  const def = BUILDINGS[kind];
  c.stores -= def.cost;
  const b: Building = { id: kind, kind, pos: { ...pos }, size: def.size, hp: def.hp, maxHp: def.hp, destroyed: false, droppedAfter: c.history.length };
  placeBuilding(c.map, b);
  c.buildings.push(b);
  return b;
}

/**
 * End the build phase: jobs take effect (healing, rest, training), and the colony is
 * ready for the next mission. Returns what happened, for the log.
 */
export function finishBuildPhase(c: Campaign): string[] {
  const b = phase(c);
  const lines: string[] = [];
  const infirmary = c.buildings.some((x) => x.kind === 'infirmary' && !x.destroyed);
  const old = wardStaffed(c) ? scarToHeal(c) : null;
  if (old) {
    const medic = c.colonists.find((x) => x.role === 'medic' && b.jobs[x.id]?.kind === 'staff')!;
    old.who.scars.pop();
    // Two of the same had ended their fighting: with one gone they can go out again.
    old.who.retired = new Set(old.who.scars).size < old.who.scars.length;
    const first = old.who.name.split(' ')[0];
    lines.push(`${medic.name.split(' ')[0]} works on ${old.who === medic ? 'themselves' : first}: the ${SCARS[old.scar].name.toLowerCase()} has healed.`);
  }
  for (const col of c.colonists) {
    if (col.status !== 'active') continue;
    const j = b.jobs[col.id] ?? { kind: 'rest' };
    const first = col.name.split(' ')[0];
    if (j.kind === 'heal') {
      col.hp = infirmary ? col.maxHp : Math.min(col.maxHp, col.hp + 3);
      lines.push(infirmary ? `${first} is treated in the infirmary.` : `${first} nurses their wounds. There is no infirmary.`);
    } else if (j.kind === 'rest') {
      col.hp = Math.min(col.maxHp, col.hp + 2);
    } else if (j.kind === 'train' && canTrain(col)) {
      const old = ROLES[col.role].name.toLowerCase();
      col.role = j.role;
      col.maxHp = ROLES[j.role].hp + (col.perks?.includes('tough') ? 2 : 0);
      col.hp = Math.min(col.hp, col.maxHp);
      lines.push(`${first} is no longer a ${old}. They are a ${ROLES[j.role].name.toLowerCase()} now.`);
    }
    col.hp = Math.min(col.maxHp, col.hp + 1);
  }
  c.build = null;
  c.attack = c.history.length + 1;
  return lines;
}

