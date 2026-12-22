// What the Couch island hears (src/island.ts): written once, filled in from an old save, nothing without a profile.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newCampaign } from '../src/sim/campaign';
import type { AttackSummary, Campaign } from '../src/sim/types';

const KEY = 'p.kid.island.from.foothold';

class Store {
  m = new Map<string, string>();
  writes = 0;
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.writes++; this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}

/** The page as the game sees it: opened from the island (search with a profile) or on its own (''). */
async function open(search: string, local = new Store()) {
  vi.resetModules();
  vi.stubGlobal('location', { search, hostname: 'localhost', pathname: '/', hash: '' });
  vi.stubGlobal('history', { replaceState() {} });
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', new Store());
  return { local, ...(await import('../src/island')) };
}
const after = (...outcomes: AttackSummary['outcome'][]): Campaign => {
  const c = newCampaign(1);
  outcomes.forEach((outcome, i) => c.history.push({ attack: i + 1, outcome, died: [], lost: [] } as unknown as AttackSummary));
  return c;
};

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('what the island hears', () => {
  it('names the missions held, and the campaign only when all six are played and the ship landed', async () => {
    const { doneIn } = await open('');
    expect(doneIn(after())).toEqual([]);
    expect(doneIn(after('held'))).toEqual(['held1']);
    expect(doneIn(after('intent_reached', 'withdrew'))).toEqual(['held2']);
    // three missions were the whole campaign once: they are half of it now
    expect(doneIn(after('held', 'intent_reached', 'held'))).toEqual(['held1', 'held3']);
    expect(doneIn(after('held', 'held', 'held', 'held', 'held'))).not.toContain('campaign');
    expect(doneIn(after('held', 'intent_reached', 'held', 'held', 'intent_reached', 'held'))).toEqual(['held1', 'held3', 'held4', 'held6', 'campaign']);
    expect(doneIn(after('held', 'held', 'held', 'held', 'held', 'intent_reached'))).toEqual(['held1', 'held2', 'held3', 'held4', 'held5']);
    const dead = after('held', 'held', 'fallen');
    for (const x of dead.colonists) x.status = 'dead';
    expect(doneIn(dead)).toEqual(['held1', 'held2']);
  });

  it('writes each thing once, with the time of the first one, and keeps what is there', async () => {
    vi.useFakeTimers({ now: 1000 });
    const a = await open('?profile=kid');
    a.tellIsland(a.doneIn(after('held')));
    expect(JSON.parse(a.local.getItem(KEY)!)).toEqual({ v: 1, done: { held1: 1000 } });
    vi.setSystemTime(2000);
    a.tellIsland(['held1']);
    a.tellIsland(['held1', 'held2']);
    expect(JSON.parse(a.local.getItem(KEY)!)).toEqual({ v: 1, done: { held1: 1000, held2: 2000 } });
    // a reload, and a new campaign that has done nothing yet: nothing changes or goes away
    vi.setSystemTime(3000);
    const n = a.local.writes;
    const b = await open('?profile=kid', a.local);
    b.tellIsland(b.doneIn(after()));
    b.tellIsland(['held1']);
    expect(a.local.writes).toBe(n);
  });

  it('survives an unreadable list, and writes nothing when played on its own', async () => {
    for (const junk of ['{oops', '7', 'null', '{"v":1,"done":[1]}']) {
      const local = new Store();
      local.m.set(KEY, junk);
      const a = await open('?profile=kid', local);
      a.tellIsland(['held1']);
      expect(Object.keys(JSON.parse(local.getItem(KEY)!).done)).toEqual(['held1']);
    }
    const alone = await open('');
    alone.tellIsland(['held1', 'campaign']);
    expect(alone.local.m.size).toBe(0);
  });
});
