import { couch, profileKey } from './couch';
import { campaignOver } from './sim/campaign';
import type { Campaign } from './sim/types';

// What the Couch island hears about this game: a short list of things done, each written once with
// the time of the first one and never taken away ("p.<id>.island.from.foothold"). The island only reads
// it. Played on its own, nothing is written.

const KEY = 'island.from.foothold';
const told = new Set<string>();

/** Tell the island about things the player has done (safe to call often: each is written once). */
export function tellIsland(done: string[]): void {
  if (!couch) return;
  const fresh = done.filter((id) => !told.has(id));
  if (!fresh.length) return;
  try {
    let book: Record<string, number> = {};
    try {
      const d = (JSON.parse(localStorage.getItem(profileKey(KEY)) ?? 'null') as { done?: unknown } | null)?.done;
      if (d && typeof d === 'object' && !Array.isArray(d)) book = d as Record<string, number>;
    } catch { /* unreadable: start a new list (this game's save fills it in again) */ }
    const add = fresh.filter((id) => !book[id]);
    for (const id of add) book[id] = Date.now();
    if (add.length) localStorage.setItem(profileKey(KEY), JSON.stringify({ v: 1, done: book }));
    for (const id of fresh) told.add(id);
  } catch { /* storage full or blocked: tried again next time */ }
}

/** What a campaign shows has been done: each mission held, and the campaign won with the habitat still standing. */
export function doneIn(c: Campaign): string[] {
  const out = c.history.filter((h) => h.outcome === 'held' || h.outcome === 'withdrew').map((h) => `held${h.attack}`);
  if (campaignOver(c) === 'won' && c.buildings.some((b) => b.kind === 'habitat' && !b.destroyed)) out.push('campaign');
  return out;
}
