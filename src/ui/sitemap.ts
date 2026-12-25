import { BUILDINGS, STARTING_BASE } from '../sim/data';
import { COLONY_RADIUS, CENTER, parseMap } from '../sim/map';
import { SITES } from '../sim/sites';
import type { SiteId, Tile } from '../sim/types';

// A landing site from above, one square to a tile, for the choice of where to land.

const GROUND = ['#7a6e50', '#958a64', '#b0a57c', '#c4ba93'];

function colour(t: Tile): string {
  if (t.base === 'water') return '#2f7088';
  if (t.base === 'ford') return '#9ad4d6';
  if (t.growth) return '#a63d7a';
  if (t.base === 'tree') return '#3f6140';
  if (t.base === 'rock') return '#4b443e';
  if (t.base === 'sand') return '#a8956b';
  return GROUND[t.elevation] ?? GROUND[3];
}

export function drawSite(cv: HTMLCanvasElement, id: SiteId): void {
  const site = SITES[id];
  const map = parseMap(site);
  const s = 4;
  cv.width = map.w * s;
  cv.height = map.h * s;
  const g = cv.getContext('2d');
  if (!g) return;
  map.tiles.forEach((t, i) => {
    const x = i % map.w;
    const y = Math.floor(i / map.w);
    g.fillStyle = colour(t);
    g.fillRect(x * s, y * s, s, s);
    // Higher ground throws a little shade to the south.
    const north = y > 0 ? map.tiles[i - map.w] : null;
    if (north && north.elevation > t.elevation) {
      g.fillStyle = `rgba(20, 16, 12, ${0.22 * (north.elevation - t.elevation)})`;
      g.fillRect(x * s, y * s, s, s / 2);
    }
  });
  g.fillStyle = '#dcd6c8';
  const h = STARTING_BASE.habitat;
  g.fillRect(h.x * s, h.y * s, BUILDINGS.habitat.size * s, BUILDINGS.habitat.size * s);
  g.strokeStyle = 'rgba(255, 255, 255, 0.7)';
  g.setLineDash([5, 4]);
  const a = (CENTER.x - COLONY_RADIUS) * s;
  g.strokeRect(a, a, (COLONY_RADIUS * 2 + 1) * s, (COLONY_RADIUS * 2 + 1) * s);
  g.setLineDash([]);
  // The ways in: an arrow head on each edge.
  g.fillStyle = '#ff5b4d';
  for (const ap of site.approaches) {
    const m = ap.entry[Math.floor(ap.entry.length / 2)];
    const dx = m.x === 0 ? 1 : m.x === map.w - 1 ? -1 : 0;
    const dy = m.y === 0 ? 1 : m.y === map.h - 1 ? -1 : 0;
    const x = (m.x + 0.5) * s;
    const y = (m.y + 0.5) * s;
    g.beginPath();
    g.moveTo(x + dx * 14, y + dy * 14);
    g.lineTo(x - dy * 9, y + dx * 9);
    g.lineTo(x + dy * 9, y - dx * 9);
    g.fill();
  }
}
