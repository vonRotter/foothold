// Ability and tool icons. Human things are straight lines and right angles, so these are too.
// 24×24 viewBox, stroked with the current colour.

const P: Record<string, string> = {
  rifle: 'M2 11h15v2H2zM17 10h5v2h-5M6 13v4h2v-4M12 13l1 4h2l-1-4',
  longrifle: 'M1 12h20v1.5H1zM8 8h7v3H8zM4 13.5v4h2v-4M21 11h2v2h-2',
  pistol: 'M5 9h12v3H5zM7 12v6h3v-6M17 10h2v1h-2',
  grenade: 'M7 8h10v12H7zM10 5h4v3h-4M14 6h4M7 12h10M7 16h10',
  flamer: 'M3 9h6v9H3zM9 12h9v3H9zM18 11l4 2.5-4 2.5',
  knife: 'M4 20l3-3M7 17l2 2M8 16L19 5l1 1L9 17',
  overwatch: 'M3 3h5M3 3v5M21 3h-5M21 3v5M3 21h5M3 21v-5M21 21h-5M21 21v-5M12 8v8M8 12h8',
  stabilise: 'M10 4h4v6h6v4h-6v6h-4v-6H4v-4h6z',
  endturn: 'M5 6l6 6-6 6M12 6l6 6-6 6',
  lowwall: 'M3 14h18v6H3zM3 17h18M9 14v3M15 14v3M6 17v3M12 17v3M18 17v3',
  wall: 'M5 4h14v16H5zM5 9h14M5 14h14M12 4v5M9 9v5M15 9v5M12 14v6',
  clear: 'M4 20L18 6M14 4h6v6M6 8l3 3M9 5l3 3',
  repair: 'M4 20l8-8M12 12l2-2 4 4-2 2zM14 10l3-3h3v3l-3 3',
  lab: 'M9 3h6M10 3v6l-5 11h14l-5-11V3M7 15h10',
  infirmary: 'M4 4h16v16H4zM10 7h4v4h4v2h-4v4h-4v-4H6v-2h4z',
  workshop: 'M3 20V9l6 4V9l6 4V5h6v15zM7 16h2M12 16h2M17 16h2',
  beacon: 'M12 9v12M8 21l4-12 4 12M9 17h6M12 6h.5M8 8c-2-2-2-4 0-6M16 8c2-2 2-4 0-6M5 10C1 6 1 3 5 0M19 10c4-4 4-7 0-10',
  burn: 'M12 3c1 4 6 6 6 11a6 6 0 0 1-12 0c0-3 2-4 3-6 1 1 2 2 2 3 1-2 2-5 1-8z',
  double_watch: 'M2 4h5M2 4v5M22 4h-5M22 4v5M2 20h5M2 20v-5M22 20h-5M22 20v-5M8 9v6M5 12h6M16 9v6M13 12h6',
  grenadier: 'M3 10h5v9H3zM10 10h5v9h-5zM17 10h5v9h-5zM5 7h2v3M12 7h2v3M19 7h2v3',
  fire_move: 'M2 8h11v2H2zM11 7h3v3h-3M5 10v3h2v-3M3 18h15M14 14l4 4-4 4',
  steady_aim: 'M12 3v5M12 16v5M3 12h5M16 12h5M6 6h12v12H6zM12 12h.5',
  fuel: 'M6 6h9v15H6zM8 3h5v3M15 9h3v8M6 12h9',
  patch: 'M4 20l8-8M12 12l2-2 4 4-2 2zM14 10l3-3h3v3l-3 3M4 4h6M7 1v6',
  medic: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z',
  point_out: 'M3 10h11v4H3zM14 9l7 3-7 3M3 14l3 6h3l-1-6',
  tough: 'M12 2l8 3v7c0 5-4 8-8 10-4-2-8-5-8-10V5zM8 12h8M12 8v8',
  swift: 'M3 6h8M3 12h6M3 18h8M13 5l7 7-7 7',
  shout: 'M3 9h4l7-5v16l-7-5H3zM17 9v6M20 6v12',
  carry: 'M12 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM12 9v7M12 16l-3 5M12 16l3 5M6 4h3v5H6zM12 11L8 9M12 11l4 2',
  board: 'M8 3v18M16 3v18M8 7h8M8 12h8M8 17h8',
  undo: 'M9 6L4 11l5 5M4 11h11a5 5 0 0 1 0 10h-3',
  log: 'M5 4h14v16H5zM8 8h8M8 12h8M8 16h5',
  next: 'M4 5h10v14H4zM14 12h7M18 9l3 3-3 3',
  settings: 'M4 6h10M18 6h2M14 4v4M4 12h3M11 12h9M7 10v4M4 18h12M20 18h0M16 16v4',
  island: 'M3 17c3-2 6-2 9 0s6 2 9 0M8 15c0-4 2-7 5-8M13 7c-2-1-5 0-6 2M13 7c1-2 4-3 6-1M13 7c2 0 4 2 4 4',
  // The world's creatures are drawn in curves, like everything that grows there.
  grazer: 'M4 15c0-4 4-7 9-7s7 3 7 6-3 4-7 4H8c-2 0-4-1-4-3zM8 8l-1-3M11 7l0-3M14 7l1-3M17 9l2-2M18 13h.5M7 18l-1 3M16 18l1 3',
  rootcrawler: 'M5 12c0-3 3-5 7-5s7 2 7 5-3 5-7 5-7-2-7-5zM5 11c-2-1-3-3-2-5M19 11c2-1 3-3 2-5M7 16l-3 4M17 16l3 4M12 17v4M10 11h.5M14 11h.5',
  thornback: 'M3 17c0-6 4-10 9-10s9 4 9 10zM6 10L4 5M10 7L9 2M14 7l1-5M18 10l2-5M7 17v3M17 17v3M9 14h.5M14.5 14h.5M8 17l1-3M16 17l-1-3',
  skimmer: 'M12 9c-3-5-7-6-11-4 3 1 5 4 7 7M12 9c3-5 7-6 11-4-3 1-5 4-7 7M9 12c0-2 1-3 3-3s3 1 3 3-1 4-3 4-3-2-3-4zM10 16l-2 5M14 16l2 5M11 12h.5M13 12h.5',
  sporecaster: 'M8 11c0-4 2-7 4-7s4 3 4 7-2 5-4 5-4-1-4-5zM9 16l-3 5M12 16v5M15 16l3 5M11 11h.5M13 11h.5M18 4h.5M21 7h.5M20 2h.5M5 5h.5',
  hill: 'M2 14c1-7 5-10 10-10s9 3 10 10zM4 14l-1 7h4l1-7M16 14l1 7h4l-1-7M12 11l-2-2a1.5 1.5 0 0 1 2-1 1.5 1.5 0 0 1 2 1zM9 4l-1-3M15 4l2-3M12 14v3',
  burrowed: 'M3 18c3-1 6-1 9 0s6 1 9 0M9 15c1-2 2-3 3-3s2 1 3 3M12 6v3M12 10.5v.5',
};

export function icon(name: keyof typeof P | string, size = 24): string {
  const d = P[name] ?? P.log;
  return `<svg class="icon" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="miter" stroke-linecap="square" aria-hidden="true"><path d="${d}"/></svg>`;
}
