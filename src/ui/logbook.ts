import { profileKey } from '../couch';
import { CREW_SIZE, ROSTER } from '../sim/data';
import { SITE_ORDER } from '../sim/sites';
import type { SiteId } from '../sim/types';

// What has been done here before, over all campaigns: where the player has landed, where the ship
// came for them, the most dares kept in one won campaign, who landed last, and how often each of
// them has come home. Kept in this browser, for this player.

const KEY = profileKey('foothold.log');

export interface SiteRecord {
  landed: number;
  won: number;
  /** Won with a world that remembered. */
  hard: number;
  dares: number;
}

export interface Logbook {
  sites: Partial<Record<SiteId, SiteRecord>>;
  /** Who landed last, when the player chose them. */
  crew: string[] | null;
  /** How many times each of them has come home. */
  home: Record<string, number>;
}

export function readLog(): Logbook {
  const out: Logbook = { sites: {}, crew: null, home: {} };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { sites?: Record<string, Partial<SiteRecord>>; crew?: unknown; home?: Record<string, unknown> } | null;
    for (const id of SITE_ORDER) {
      const r = raw?.sites?.[id];
      if (r) out.sites[id] = { landed: Number(r.landed) || 0, won: Number(r.won) || 0, hard: Number(r.hard) || 0, dares: Number(r.dares) || 0 };
    }
    const crew = raw?.crew;
    if (Array.isArray(crew)) {
      const known = ROSTER.map((r) => r.id).filter((id) => crew.includes(id));
      if (known.length === CREW_SIZE) out.crew = known;
    }
    for (const r of ROSTER) if (Number(raw?.home?.[r.id]) > 0) out.home[r.id] = Number(raw!.home![r.id]);
  } catch { /* unreadable: an empty log */ }
  return out;
}

function change(id: SiteId, f: (r: SiteRecord, log: Logbook) => void): void {
  const log = readLog();
  f((log.sites[id] ??= { landed: 0, won: 0, hard: 0, dares: 0 }), log);
  try {
    localStorage.setItem(KEY, JSON.stringify({ v: 1, ...log }));
  } catch { /* storage full or blocked: the game still plays */ }
}

export function logLanding(id: SiteId, crew: string[] | null = null): void {
  change(id, (r, log) => {
    r.landed += 1;
    log.crew = crew;
  });
}

export function logWin(id: SiteId, remembers: boolean, dares: number, home: string[]): void {
  change(id, (r, log) => {
    r.won += 1;
    if (remembers) r.hard += 1;
    r.dares = Math.max(r.dares, dares);
    for (const who of home) log.home[who] = (log.home[who] ?? 0) + 1;
  });
}
