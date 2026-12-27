// What decided a mission that was lost, and one thing to try next time: worked out from what happened
// (Battle.hurts and what was left unused), never from a fixed text for the mission.

import { HILL_KNEEL, NEST_FLAMER, SPECIES } from './data';
import type { AttackSummary, Battle, Building, Campaign, Hurt, Lesson, SpeciesId } from './types';

const NAMES: Record<Building['kind'], string> = { habitat: 'the habitat', lab: 'the xeno lab', infirmary: 'the infirmary', workshop: 'the workshop', beacon: 'the beacon' };

const first = (c: Campaign, id: string) => c.colonists.find((x) => x.id === id)?.name.split(' ')[0] ?? id;
const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Who or what did most of this, and how much of it. */
function mostly(hurts: Hurt[]): { by: Hurt['by']; amount: number; of: number } | null {
  const sum = new Map<Hurt['by'], number>();
  let of = 0;
  for (const h of hurts) {
    of += h.amount;
    sum.set(h.by, (sum.get(h.by) ?? 0) + h.amount);
  }
  const top = [...sum].sort((p, q) => q[1] - p[1])[0];
  return top ? { by: top[0], amount: top[1], of } : null;
}

function named(by: Hurt['by']): string {
  if (by === 'spores') return 'spores';
  if (by === 'own') return 'your own fire';
  if (by === 'fall') return 'falls';
  if (by === 'move') return 'being carried about';
  return by === 'hill' ? 'the Walking Hill' : `${SPECIES[by].name}s`;
}

/** One thing to try against whatever did the most harm to people. */
function againstHurt(by: Hurt['by']): string {
  switch (by) {
    case 'grazer': return 'Grazers all go for whoever is nearest. Before you end a turn, look for the red number of bites over a head, and move that person back, or stand them where only one or two can get at them.';
    case 'spores': return 'Keep two tiles between your people, and step out of the purple before you end the turn. Alone in a cloud hurts least.';
    case 'thornback': return 'A Thornback hits hard but walks slowly. Shoot its legs, and stay four tiles away from it.';
    case 'rootcrawler': return 'Stay quiet, and end the turn on Overwatch: a Rootcrawler can be shot the moment it comes up.';
    case 'hill': return 'Never end a turn in the red around the Walking Hill. It always shows where it comes down next.';
    case 'skimmer': return 'Keep everyone next to someone, with something solid at their back, so that no one can be dragged away.';
    default: return 'Look at who stands close before you throw a grenade or use the flamer: it burns friends too.';
  }
}

/** One thing to try against whatever did the most harm to a building. */
function againstRuin(by: SpeciesId): string {
  switch (by) {
    case 'rootcrawler': return 'Lead them away from it: a colonist who makes a noise somewhere else is followed, while the others wait on Overwatch.';
    case 'thornback': return 'When one paws the ground, stop its run: a hit in the legs, a low wall in the red, or a shout that turns it round.';
    case 'grazer': return 'They bite what they came for before anything else. Stand close to it from the start, and shoot whichever is nearest to it.';
    case 'hill': return `Shoot its legs together: ${HILL_KNEEL} damage brings it to its knees, and that costs it a turn.`;
    default: return 'Shoot whatever is closest to it first.';
  }
}

/** Mission lost: the reason, in what happened, and the one answer that was not used. */
export function lessonOf(c: Campaign, b: Battle): Lesson {
  const hurts = b.hurts ?? [];
  const people = hurts.filter((h) => h.who);
  const top = mostly(people);
  const downs = people.filter((h) => h.last);
  const bySame = top ? downs.filter((h) => h.by === top.by) : [];
  const unusedBlast = b.units.some((u) => (u.charges.grenade ?? 0) > 0 || (u.charges.flamer ?? 0) > 0);

  if (b.nest && b.goal.kind === 'nest') {
    const left = count(b.nest.hp, 'fire');
    if (b.turnedBack) {
      return {
        why: `You gave the nest up on turn ${b.turn}, with ${left} to go.${top ? ` Until then, ${named(top.by)} had done the most harm.` : ''}`,
        next: top ? againstHurt(top.by) : `There is more time than it looks: the nest bursts at the end of turn ${b.goal.until}. Clear the way first, then burn it.`,
      };
    }
    if (b.outcome === 'intent_reached') {
      return {
        why: `Time ran out: the nest burst with ${left} to go.`,
        next: `Everyone can set it alight once a turn, so the more of you stand beside it the faster it goes. A burst of the flamer counts for ${NEST_FLAMER} fires, and reaches it from further off.`,
      };
    }
    const spare = b.goal.until - b.turn;
    const early = spare >= 3;
    return {
      why: `Everyone was down by turn ${b.turn}, ${spare > 0 ? `${count(spare, 'turn')} before the nest would have burst` : 'as the nest was about to burst'}.${top ? ` Most of the harm was done by ${named(top.by)}${bySame.length ? `: they put down ${list([...new Set(bySame.map((h) => first(c, h.who!)))])}` : ''}.` : ''}`,
      next:
        top?.by === 'grazer' && unusedBlast ? 'The Grazers come out of the nest in one bunch. That is the moment for the grenade or the flamer, and one was still unused.'
        : top?.by === 'grazer' && early ? `You had the time to let the Grazers come first. ${againstHurt('grazer')}`
        : top ? againstHurt(top.by)
        : 'If it goes badly, bring everyone back inside the dashed line and turn back: the nest is lost, but not your people.',
    };
  }

  const target = b.intent.kind === 'building' ? c.buildings.find((x) => x.id === (b.intent as { buildingId: string }).buildingId) : null;
  if (target && b.outcome === 'intent_reached') {
    const blows = hurts.filter((h) => h.building === target.id);
    const ruin = mostly(blows.filter((h) => h.by !== 'move'));
    const share = ruin ? ` ${cap(named(ruin.by))} did ${ruin.amount === ruin.of ? 'all of the damage' : `${ruin.amount} of the ${ruin.of} damage`}.` : '';
    if (b.goal.kind === 'ship') {
      if (b.ship) return { why: `The ship was down, but the beacon fell on turn ${b.turn} before anyone was on board.${share}`, next: 'Be ready for it: in the turn before the ship lands, bring everyone close to the beacon. Going on board takes one action.' };
      const since = blows.find((h) => h.by === 'hill')?.turn;
      const short = b.goal.until - b.turn + 1;
      const kneels = b.knelt ?? 0;
      return {
        why: `The beacon fell on turn ${b.turn}, ${count(short, 'turn')} too soon for the ship.${share}${since ? ` It had been at it since turn ${since}.` : ''}`,
        next:
          ruin && ruin.by !== 'hill' ? againstRuin(ruin.by as SpeciesId)
          : !b.carries ? 'The beacon can be carried. Someone next to it can take it out of the Hill\'s way before it gets there: the ship comes a turn later, but the Hill needs longer than that to follow.'
          : kneels < 2 ? againstRuin('hill')
          : 'Put the beacon where another building stands between it and the Hill: it stops to break whatever is in its way.',
      };
    }
    return {
      why: `${cap(NAMES[target.kind])} fell on turn ${b.turn}.${share}`,
      next: ruin ? againstRuin(ruin.by as SpeciesId) : 'Shoot whatever is closest to it first.',
    };
  }

  if (b.goal.kind === 'people') {
    const down = b.startCount - b.units.length - b.taken.length + b.units.filter((u) => u.downed).length;
    const parts = [...(b.taken.length ? [`${list(b.taken.map((id) => first(c, id)))} ${b.taken.length > 1 ? 'were' : 'was'} carried off`] : []), ...(down > 0 ? [`${count(down, 'colonist')} went down`] : [])];
    return {
      why: `By turn ${b.turn}, ${parts.join(', and ') || 'half of you were lost'}. Half of the squad is all they needed.`,
      next: b.taken.length ? 'A Skimmer lets go when it is hit in the legs, and it flies slowly with someone in its claws. Drop everything else and shoot those legs.' : againstHurt('skimmer'),
    };
  }
  if (b.taken.length && b.taken.length >= downs.length) return { why: `On turn ${b.turn} no one was left: ${list(b.taken.map((id) => first(c, id)))} ${b.taken.length > 1 ? 'were' : 'was'} carried off by Skimmers.`, next: againstHurt('skimmer') };
  return {
    why: `No one was left standing on turn ${b.turn}.${top ? ` Most of the harm was done by ${named(top.by)}.` : ''}`,
    next: top ? againstHurt(top.by) : 'Stay behind cover, close to each other.',
  };
}

/** For a lost campaign: the mission that turned it, and what it did to the rest. */
export function turningPoint(c: Campaign): string | null {
  const last = c.history[c.history.length - 1];
  if (!last) return null;
  const gone = (h: AttackSummary) => [...h.died, ...(h.taken ?? []).filter((id) => !c.history.some((g) => g.freed?.includes(id)))];
  const turn = c.history.find((h) => h !== last && (gone(h).length > 0 || h.outcome === 'intent_reached'));
  if (!turn) return c.history.length > 1 ? `Up to mission ${last.attack} you had lost no one. It was decided there.` : null;
  const names = list(gone(turn).map((id) => first(c, id)));
  if (names) return `It began to turn in mission ${turn.attack}, with the loss of ${names}. From then on there were fewer of you for everything.`;
  if (turn.attack === 5) return 'It began to turn in mission 5: the nest burst, and the ship had to come later.';
  return `It began to turn in mission ${turn.attack}, which was lost.`;
}
