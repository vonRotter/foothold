import { profileKey } from '../couch';
import { SITE_ORDER } from '../sim/sites';
import type { SiteId } from '../sim/types';

// What has been done here before, over all campaigns: where the player has landed, where the ship
// came for them, and the most dares kept in one won campaign. Kept in this browser, for this player.

const KEY = profileKey('foothold.log');

export interface SiteRecord {
  landed: number;
  won: number;
  /** Won with a world that remembered. */
  hard: number;
  dares: number;
}

export type Logbook = Partial<Record<SiteId, SiteRecord>>;

export function readLog(): Logbook {
  const out: Logbook = {};
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { sites?: Record<string, Partial<SiteRecord>> } | null;
    for (const id of SITE_ORDER) {
      const r = raw?.sites?.[id];
      if (r) out[id] = { landed: Number(r.landed) || 0, won: Number(r.won) || 0, hard: Number(r.hard) || 0, dares: Number(r.dares) || 0 };
    }
  } catch { /* unreadable: an empty log */ }
  return out;
}

function change(id: SiteId, f: (r: SiteRecord) => void): void {
  const log = readLog();
  const r = (log[id] ??= { landed: 0, won: 0, hard: 0, dares: 0 });
  f(r);
  try {
    localStorage.setItem(KEY, JSON.stringify({ v: 1, sites: log }));
  } catch { /* storage full or blocked: the game still plays */ }
}

export function logLanding(id: SiteId): void {
  change(id, (r) => (r.landed += 1));
}

export function logWin(id: SiteId, remembers: boolean, dares: number): void {
  change(id, (r) => {
    r.won += 1;
    if (remembers) r.hard += 1;
    r.dares = Math.max(r.dares, dares);
  });
}
