// Browser test of the interface: picking, overlaps, tooltips, labels, text size, sound and the
// gamepad. Starts its own Vite server and drives headless Chromium (software WebGL).
//   npm run ui            (CHROME=/path/to/chrome if Chromium is not at /opt/pw-browsers/chromium)
// Not part of `npm test`: it needs a browser. Screenshots go to tests/shots/ (git-ignored).
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const SHOTS = new URL('./shots/', import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });
const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'error', server: { port: 0, host: '127.0.0.1', hmr: false, watch: null } });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/opt/pw-browsers/chromium',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on('console', (m) => {
  // The software renderer's driver note about reading pixels back is not an error in the game.
  if ((m.type() === 'error' || m.type() === 'warning') && !/favicon/.test(m.text()) && !/404/.test(m.text()) && !/GPU stall due to ReadPixels/.test(m.text())) errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(e.message));

// A fake gamepad the test can press.
await page.addInitScript(() => {
  const pad = { id: 'test pad', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) };
  window.__pad = pad;
  Object.defineProperty(navigator, 'getGamepads', { value: () => [pad] });
});

let failed = 0;
const check = (ok, what, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${extra ? `  (${extra})` : ''}`);
  if (!ok) failed++;
};
const wait = (ms) => page.waitForTimeout(ms);
const app = (fn, arg) => page.evaluate(fn, arg);
const rect = (sel) => page.evaluate((s) => {
  const e = document.querySelector(s);
  if (!e || e.hidden || !e.offsetParent) return null;
  const r = e.getBoundingClientRect();
  return { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom };
}, sel);
const overlap = (a, b) => !!a && !!b && a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
// Software rendering can run at a few frames a second, so hold inputs for whole frames.
const frames = (n) => page.evaluate((n) => new Promise((r) => { const f = (k) => (k ? requestAnimationFrame(() => f(k - 1)) : r()); f(n); }), n);
const press = async (i) => {
  await app((i) => { window.__pad.buttons[i].pressed = true; window.__pad.buttons[i].value = 1; }, i);
  await frames(2);
  await app((i) => { window.__pad.buttons[i].pressed = false; window.__pad.buttons[i].value = 0; }, i);
  await frames(2);
};
const stick = async (x, y) => {
  await app(([x, y]) => { window.__pad.axes[0] = x; window.__pad.axes[1] = y; }, [x, y]);
  await frames(2);
  await app(() => { window.__pad.axes[0] = 0; window.__pad.axes[1] = 0; });
  await frames(2);
};
const settle = async () => {
  for (let i = 0; i < 200; i++) {
    const busy = await app(() => window.foothold.busy || window.foothold.c.battle?.phase === 'enemy');
    if (!busy) return;
    await wait(100);
  }
};

await page.goto(`${base}?seed=42&instant=1&profile=uitest&name=Ada&return=${encodeURIComponent('http://127.0.0.1:5174/')}`);
await page.waitForFunction(() => window.foothold?.mode === 'title', null, { timeout: 60000 });
await page.evaluate(() => localStorage.clear());

console.log('• title and build phase');
await press(12); // (perhaps while it is still loading: that used to end the gamepad for good)
await page.waitForSelector('#modal .actions', { timeout: 60000 });
await press(12);
check(await page.$eval('#modal .padfocus', (b) => b.dataset.act).catch(() => '') !== '', 'the title: the gamepad has a choice made');
for (let i = 0; i < 6 && !(await page.$('#modal [data-act="island"].padfocus')); i++) await press(13);
check(!!(await page.$('#modal [data-act="island"].padfocus')), 'the title: the gamepad can go back to Couch');
await app(() => { const a = window.foothold; a.pad.active = a.padSeen = false; document.querySelectorAll('.padfocus').forEach((x) => x.classList.remove('padfocus')); });
await page.getByRole('button', { name: /^Land$/ }).click();
await wait(500);
check(await app(() => window.foothold.mode === 'build'), 'landing starts the build phase');
const island = await rect('#islandbtn');
check(!!island && island.y0 < 60 && island.x0 > 640, 'the island button sits in the top-right button row', JSON.stringify(island));
check(!(await rect('#jobs')) && !(await rect('#intel')), 'on landing, the jobs list and the dissection panel stay hidden (nothing to choose yet)');
check(await page.$eval('#hint', (h) => !h.hidden && /low wall/i.test(h.textContent)), 'on landing, the hint line says to build a low wall', await page.$eval('#hint', (h) => h.textContent));
await page.keyboard.press('1');
await wait(200);
check(await page.$eval('#hint', (h) => /click or drag/i.test(h.textContent)), 'with the wall tool, the hint line says where to click');
await page.keyboard.press('Escape');
check(await page.$eval('#objective', (o) => /First wave from/.test(o.textContent)), 'the build phase shows where the first wave will come from', await page.$eval('#objective', (o) => o.textContent.replace(/\s+/g, ' ')));
check(await app(() => document.querySelectorAll('.wave-label').length === 1), 'the build phase shows the first wave sign on the map');
const costs = await page.$$eval('#bar .ab .cost', (xs) => xs.map((x) => x.textContent));
check(costs.length >= 7 && costs[0] === '1 store' && costs.some((c) => /4 stores/.test(c)), 'each build button shows its cost in stores', costs.join(', '));
// Spend every store: nothing may say "build more", and a greyed building says why.
const saved = await app(async () => {
  const m = await import('/src/sim/campaign.ts');
  const a = window.foothold;
  const snap = JSON.stringify({ stores: a.c.stores });
  for (let x = 17; x <= 31 && m.material(a.c) > 0; x++) m.placeWall(a.c, { x, y: 30 }, 'lowwall');
  a.renderAll();
  return snap;
});
check(await page.$eval('#hint', (h) => !/build more/i.test(h.textContent) && /stores/i.test(h.textContent)), 'with no stores left, the hint says so instead of "build more"', await page.$eval('#hint', (h) => h.textContent));
check(await page.$eval('#objective', (o) => !/salvage|material/i.test(o.textContent)), 'the HUD names one resource: stores');
const labBtn = (await page.$$('#bar .ab'))[4];
check(await labBtn.evaluate((b) => b.classList.contains('off') && !b.disabled), 'a building you cannot afford is greyed but can still be hovered');
const lb = await labBtn.boundingBox();
await page.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2);
await wait(200);
const tipText = await page.$eval('#tooltip', (t) => (t.hidden ? '' : t.textContent));
check(/Needs 4 stores; you have 0/.test(tipText), 'hovering it says why it is greyed', tipText);
const tipBox = await rect('#tooltip');
check(!overlap(tipBox, await rect('#bar')) && !overlap(tipBox, await rect('#hint')), 'the build-tool tooltip covers neither the bar nor the hint');
await page.mouse.move(640, 300);
await app(async () => {
  const m = await import('/src/sim/campaign.ts');
  const a = window.foothold;
  while (m.undoLast(a.c));
  a.renderAll();
});
// Dropping a workshop gives the engineer something else to do: the jobs list appears.
await app(async () => {
  const m = await import('/src/sim/campaign.ts');
  const a = window.foothold;
  for (let y = 16; y < 32; y++) for (let x = 16; x < 32; x++) if (m.canDrop(a.c, 'workshop', { x, y })) { m.dropBuilding(a.c, 'workshop', { x, y }); a.scene.buildTerrain(a.c); a.renderAll(); return; }
});
await wait(300);
const jobs = await rect('#jobs');
const sel = await page.evaluate(() => [...document.querySelectorAll('#jobs select')].map((s) => s.getBoundingClientRect().right));
check(!!jobs && sel.length > 0 && sel.every((r) => r <= jobs.x1 - 2), 'once a workshop is down, the jobs list appears and its menus fit inside it', `${sel.map(Math.round)} vs ${jobs && Math.round(jobs.x1)}`);
const labels = await page.$$eval('#bar .lbl', (xs) => xs.map((x) => x.textContent));
check(labels.includes('Lab') && !labels.includes('lab'), 'build tools are capitalised', labels.join(', '));
const fs = await page.evaluate(() => ({
  body: parseFloat(getComputedStyle(document.body).fontSize),
  lbl: parseFloat(getComputedStyle(document.querySelector('#bar .lbl')).fontSize),
  row: parseFloat(getComputedStyle(document.querySelector('#objective .row')).fontSize),
}));
check(fs.body >= 15 && fs.lbl >= 12 && fs.row >= 14, 'HUD text is at least 12 px, body text 15 px', JSON.stringify(fs));
await page.screenshot({ path: `${SHOTS}ui-build.png` });

// Build points belong to their builder: a wall paid with Ines's points comes down when her job changes.
const storesBefore = await app(async () => {
  const m = await import('/src/sim/campaign.ts');
  const a = window.foothold;
  const before = a.c.stores;
  m.placeWall(a.c, { x: 18, y: 30 }, 'lowwall');
  a.afterBuildChange();
  return before;
});
await wait(200);
const healOpt = await page.$eval('#jobs select[data-col="okafor"] option[value="heal"]', (o) => o.textContent);
check(/takes back a low wall/.test(healOpt), 'the jobs list says, before it happens, that changing the job takes the wall back', healOpt);
await page.selectOption('#jobs select[data-col="okafor"]', 'heal');
await wait(300);
const taken = await page.$eval('#toast', (t) => (t.hidden ? '' : t.textContent));
check(/Ines stops building, so what Ines's build points paid for is taken back: a low wall\. 1 store goes back\./.test(taken), 'changing a builder\'s job says what was taken back', taken);
const takenBack = await app(() => ({ wall: window.foothold.c.map.tiles[30 * window.foothold.c.map.w + 18].structure, stores: window.foothold.c.stores }));
check(takenBack.wall === null && takenBack.stores === storesBefore, 'the wall is gone and its store is back', JSON.stringify(takenBack));
await page.selectOption('#jobs select[data-col="okafor"]', 'build');
await wait(200);
// The same with the gamepad: down into the jobs, look at another one, and only A takes it.
const job = () => app(() => window.foothold.c.build.jobs.okafor?.kind);
await press(13);
for (let i = 0; i < 8 && !(await page.$('#jobs select.padfocus[data-col="okafor"]')); i++) await press(13);
await press(15);
const looked = await page.$eval('#jobs select[data-col="okafor"]', (x) => x.value);
check(looked === 'heal' && (await job()) === 'build', 'with the gamepad another job can be looked at without taking it', `${looked}, still ${await job()}`);
await page.screenshot({ path: `${SHOTS}ui-pad-jobs.png` });
await press(0);
check((await job()) === 'heal' && !!(await page.$('#jobs select.padfocus[data-col="okafor"]')), 'and A takes it');
await press(14);
await press(1);
check((await job()) === 'heal' && (await page.$eval('#jobs select[data-col="okafor"]', (x) => x.value)) === 'heal' && !(await page.$('.padfocus')), 'B leaves the jobs as they were');
await page.selectOption('#jobs select[data-col="okafor"]', 'build');
await app(() => { const a = window.foothold; a.pad.active = a.padSeen = false; a.padCursor = a.hover = null; a.renderAll(); });
await wait(200);

console.log('• sound');
await page.mouse.click(640, 400);
const ctx = await page.evaluate(async () => {
  const m = await import('/src/ui/sound.ts');
  return { played: { ...m.played } };
});
check(Object.keys(ctx.played).length >= 0, 'the sound module loads');

console.log('• deploy and battle');
await page.getByRole('button', { name: /NEXT MISSION/i }).click();
await wait(400);
check(await page.$eval('#modal', (m) => /no one dies for good/i.test(m.textContent)), 'the mission 1 briefing says plainly that losses are not permanent yet');
await page.getByRole('button', { name: /^Deploy$/ }).click();
await wait(500);
check(await app(() => document.getElementById('modal').hidden), 'deploying opens no help card: the hint line teaches one step at a time');
await page.getByRole('button', { name: /START MISSION/i }).click();
await settle();
await wait(500);
check(await app(() => window.foothold.mode === 'battle'), 'the mission starts');
const card = await rect('#squad .card');
check(!overlap(card, await rect('#islandbtn')), 'the island button does not cover the colonist card');
const icons = await page.$$eval('#hostiles .hostile', (xs) => xs.map((x) => !!x.querySelector('svg')));
check(icons.length > 0 && icons.every(Boolean), 'enemies are shown as icons with health', `${icons.length}`);
const hostiles = await rect('#hostiles');
const feedLines = await page.$$eval('#feed div', (xs) => xs.map((x) => { const r = x.getBoundingClientRect(); return { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom }; }));
check(feedLines.every((f) => !overlap(f, hostiles)), 'enemy icons do not cover the message lines');
for (const id of ['#setbtn', '#helpbtn', '#logbtn', '#islandbtn']) check(!overlap(await rect(id), hostiles), `enemy icons do not cover ${id}`);

console.log('• picking a creature behind a colonist');
const pick = await app(() => {
  const a = window.foothold;
  const b = a.c.battle;
  const u = b.units[0];
  const k = b.creatures.find((x) => x.alive && x.arrived && !x.burrowed);
  // Put the creature right behind the colonist as the camera sees it (the camera looks toward -z).
  k.pos = { x: u.pos.x, y: u.pos.y - 1 };
  a.scene.sync(a.c);
  a.scene.focus(u.pos, true);
  return { k: k.id, at: k.pos, u: u.pos };
});
// Let the camera reach its new place before measuring: on a slow machine 400 ms can be one frame.
await frames(4);
const body = await app((id) => {
  const sc = window.foothold.scene;
  const g = sc.units.get(id);
  const v = g.position.clone();
  v.y += 0.45;
  v.project(sc.camera);
  const r = sc.domElement.getBoundingClientRect();
  return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
}, pick.k);
const got = await app(([x, y]) => window.foothold.scene.pickTile(x, y), [body.x, body.y]);
check(got && got.x === pick.at.x && got.y === pick.at.y, 'clicking a creature just behind a colonist picks the creature', `${JSON.stringify(got)} want ${JSON.stringify(pick.at)}`);
const colBody = await app(() => {
  const a = window.foothold;
  const p = a.scene.screenOf(a.c, a.c.battle.units[0].pos);
  return { x: p.x, y: p.y - 18 };
});
const got2 = await app(([x, y]) => window.foothold.scene.pickTile(x, y), [colBody.x, colBody.y]);
check(got2 && got2.x === pick.u.x && got2.y === pick.u.y, 'clicking the colonist in front still picks the colonist', JSON.stringify(got2));

console.log('• labels do not overlap');
await app(() => {
  const a = window.foothold;
  const b = a.c.battle;
  const u = b.units[0];
  const ks = b.creatures.filter((x) => x.alive && x.arrived && !x.burrowed).slice(0, 4);
  ks.forEach((k, i) => (k.pos = { x: u.pos.x + (i % 2), y: u.pos.y - 1 - Math.floor(i / 2) }));
  a.scene.sync(a.c);
});
await wait(500);
const boxes = await page.$$eval('.unit-label', (xs) => xs.filter((x) => x.style.display !== 'none' && x.offsetWidth).map((x) => { const r = x.getBoundingClientRect(); return { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom }; }));
let clash = 0;
for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (overlap(boxes[i], boxes[j])) clash++;
check(clash === 0, 'health labels of figures standing together do not overlap', `${boxes.length} labels, ${clash} overlaps`);
await page.screenshot({ path: `${SHOTS}ui-crowd.png` });

console.log('• tooltip follows the camera');
const upos = await app(() => { const a = window.foothold; return a.scene.screenOf(a.c, a.c.battle.units[1].pos); });
await page.mouse.move(upos.x, upos.y - 15);
await wait(300);
const tip1 = await page.$eval('#tooltip', (t) => (t.hidden ? '' : t.textContent));
// Pan until the camera has moved a few tiles (frames can be slow, so wait on the camera, not the clock).
const cam0 = await app(() => window.foothold.scene.camera.position.x);
await page.keyboard.down('d');
await page.waitForFunction((x0) => window.foothold.scene.camera.position.x - x0 > 3, cam0, { timeout: 60000 });
await page.keyboard.up('d');
await frames(3);
const after = await app(([x, y]) => {
  const a = window.foothold;
  const t = a.scene.pickTile(x, y);
  return { same: !!t && !!a.hover && t.x === a.hover.x && t.y === a.hover.y, tip: document.getElementById('tooltip').hidden ? '' : document.getElementById('tooltip').textContent };
}, [upos.x, upos.y - 15]);
check(tip1.length > 0, 'hovering a colonist shows a tooltip', tip1.slice(0, 40));
check(after.same && after.tip !== tip1, 'after the camera pans, the hover and tooltip match what is under the pointer', after.tip.slice(0, 40));

console.log('• aiming');
await app(() => {
  // Bring one creature into easy range of the first colonist and select them.
  const a = window.foothold;
  const b = a.c.battle;
  const u = b.units[0];
  const k = b.creatures.find((x) => x.alive && x.arrived && !x.burrowed);
  k.pos = { x: u.pos.x + 3, y: u.pos.y };
  a.scene.sync(a.c);
  a.selected = u.colonistId;
  a.renderAll();
});
await page.mouse.move(20, 400);
await page.keyboard.press('1');
await wait(400);
const tp = await rect('#targetpanel');
check(!!tp, 'pressing 1 aims at the nearest enemy');
check(!(await rect('#hint')), 'the hint line is hidden while the target panel is open');
check(!overlap(tp, await rect('#bar')), 'the target panel does not cover the ability bar');
check(await page.$eval('#targetpanel .howto', (e) => /body part/.test(e.textContent)), 'the target panel says how to shoot');
await page.screenshot({ path: `${SHOTS}ui-aim.png` });
await page.keyboard.press('1');
await settle();
const snd = await page.evaluate(async () => ({ ...(await import('/src/ui/sound.ts')).played }));
check((snd.shot ?? 0) + (snd.shotHeavy ?? 0) > 0 && (snd.hit ?? 0) + (snd.miss ?? 0) > 0, 'a shot makes a shot sound and a hit or miss sound', JSON.stringify(snd));

console.log('• gamepad');
await settle();
await app(() => {
  const a = window.foothold;
  for (const u of a.c.battle.units) u.actions = u.downed ? 0 : 2;
  a.renderAll();
});
const sel0 = await app(() => window.foothold.selected);
await press(5); // RB
const sel1 = await app(() => window.foothold.selected);
check(sel1 !== sel0, 'RB selects the next colonist', `${sel0} -> ${sel1}`);
check(!!(await rect('.padlegend')), 'a gamepad legend appears once the pad is used');
const c0 = await app(() => window.foothold.padCursor);
await stick(1, 0);
await stick(1, 0);
const c1 = await app(() => window.foothold.padCursor);
check(c0 && c1 && c1.x === c0.x + 2 && c1.y === c0.y, 'the left stick moves the tile cursor', `${JSON.stringify(c0)} -> ${JSON.stringify(c1)}`);
const canMove = await app(() => {
  const a = window.foothold;
  const u = a.c.battle.units.find((x) => x.colonistId === a.selected);
  return { start: { ...u.pos } };
});
await press(0); // A
await settle();
const moved = await app(() => { const a = window.foothold; return { ...a.c.battle.units.find((x) => x.colonistId === a.selected).pos }; });
check(moved.x !== canMove.start.x || moved.y !== canMove.start.y, 'A moves the colonist to the cursor', `${JSON.stringify(canMove.start)} -> ${JSON.stringify(moved)}`);
await app(() => {
  const a = window.foothold;
  const b = a.c.battle;
  const u = b.units.find((x) => x.colonistId === a.selected);
  const k = b.creatures.find((x) => x.alive && x.arrived && !x.burrowed);
  u.actions = 2;
  // Somewhere close that the selected colonist can actually shoot (not behind a crate or wall).
  for (const [dx, dy] of [[-3, 0], [3, 0], [0, -3], [0, 3], [-2, -2], [2, 2], [-4, 1], [4, -1]]) {
    k.pos = { x: u.pos.x + dx, y: u.pos.y + dy };
    if (a.weaponsFor(k.id).length) break;
  }
  a.scene.sync(a.c);
  a.renderAll();
});
await press(2); // X
check(!!(await app(() => window.foothold.target)), 'X aims at an enemy');
const part0 = await app(() => window.foothold.hoverPart);
await press(15); // D-pad right
const part1 = await app(() => window.foothold.hoverPart);
check(part1 !== part0, 'the D-pad picks a body part', `${part0} -> ${part1}`);
await press(1); // B
check(!(await app(() => window.foothold.target)), 'B cancels aiming');
await press(9); // Start: help
check(await app(() => !document.getElementById('modal').hidden), 'Start opens the help');
check(await page.$eval('#modal', (m) => /Gamepad/.test(m.textContent)), 'the help explains the gamepad');
await page.screenshot({ path: `${SHOTS}ui-help.png` });
await press(1); // B closes it
check(await app(() => document.getElementById('modal').hidden), 'B closes the help');
const turn0 = await app(() => window.foothold.c.battle.turn);
await press(3); // Y: end turn; with colonists still able to act, the first press asks
const asked = await page.$eval('#toast', (t) => (t.hidden ? '' : t.textContent));
check(/can still act/.test(asked) && (await app(() => window.foothold.c.battle.turn)) === turn0, 'ending a turn with colonists who can still act asks first', asked);
await press(3); // a second press ends it
await settle();
const turn1 = await app(() => window.foothold.c.battle?.turn ?? 99);
check(turn1 > turn0, 'Y ends the turn', `${turn0} -> ${turn1}`);
const camOn = await app(() => {
  const a = window.foothold;
  const u = a.c.battle.units.find((x) => x.colonistId === a.selected);
  const p = a.scene.screenOf(a.c, u.pos);
  return p.x > 200 && p.x < 1080 && p.y > 150 && p.y < 560;
});
check(camOn, 'after the world moves, the camera is back on the selected colonist');

console.log('• the gamepad in the panels');
await settle();
const focus = () => page.$$eval('.hud.padfocus, .hud .padfocus', (xs) => xs.filter((x) => x.getClientRects().length).map((x) => x.id || x.dataset.col || x.className.replace(' padfocus', '')));
const cur0 = await app(() => window.foothold.padCursor);
await press(13); // D-pad down
check((await focus()).join() === 'speed', 'down on the D-pad steps from the map to the buttons', (await focus()).join());
const speed0 = await app(() => window.foothold.scene.speed);
await press(0);
check((await app(() => window.foothold.scene.speed)) !== speed0 && (await focus()).length === 1, 'A presses the button, and the mark stays on it');
await press(0);
const seen = new Set();
for (let i = 0; i < 8; i++) {
  for (const f of await focus()) seen.add(f);
  await press(13);
}
check(['speed', 'commit', 'logbtn', 'helpbtn', 'setbtn'].every((x) => seen.has(x)), 'every button round the map can be reached', [...seen].join(' '));
while ((await focus())[0] !== 'setbtn') await press(13);
await press(0);
check(await page.$eval('#modal', (m) => !m.hidden && /Settings/.test(m.textContent)), 'the settings open with the gamepad');
await press(1);
await press(1); // back to the map
check(!(await focus()).some((x) => seen.has(x)) && (await app(() => window.foothold.padCursor?.x)) === cur0?.x, 'B goes back to the map, where the cursor was');

console.log('• leaning, blocked shots, warnings, the toast, the river, the help card');
await settle();
// Two colonists right behind the starting north wall, a grazer seven tiles ahead.
const lean = await app(async () => {
  const a = window.foothold;
  const b = a.c.battle;
  const [u, v] = b.units.filter((x) => !x.downed);
  u.pos = { x: 23, y: 21 };
  v.pos = { x: 30, y: 30 };
  for (const x of b.units) x.actions = x.downed ? 0 : 2;
  const ks = b.creatures.filter((k) => k.alive && k.arrived && !k.burrowed);
  ks.forEach((k, i) => (k.pos = { x: 40 + (i % 5), y: 40 + Math.floor(i / 5) }));
  ks[0].pos = { x: 23, y: 14 };
  a.scene.sync(a.c);
  a.select(u.colonistId);
  return { id: u.colonistId, k: ks[0].id, can: a.weaponsFor(ks[0].id).length };
});
check(lean.can > 0, 'a colonist right behind a full wall can shoot a creature seven tiles past it (leaning out)');
await page.keyboard.press('1');
await wait(300);
const tp2 = await rect('#targetpanel');
const ends = await app((id) => { const a = window.foothold; const u = a.c.battle.units.find((x) => x.colonistId === id); const k = a.c.battle.creatures.find((x) => x.id === a.target); return [a.scene.screenOf(a.c, u.pos), a.scene.screenOf(a.c, k.pos)]; }, lean.id);
check(!!tp2 && ends.every((p) => p.y < tp2.y0 && p.y > 40), 'aiming frames shooter and target together above the target panel', JSON.stringify(ends.map((p) => [Math.round(p.x), Math.round(p.y)])));
await page.keyboard.press('1');
await settle();
check(await app((id) => window.foothold.c.battle.phase !== 'player' || window.foothold.c.battle.units.find((x) => x.colonistId === id)?.actions === 0 || window.foothold.c.battle.turn > 2, lean.id), 'the leaning shot is taken');
await settle();
// Walled in on both sides: the shot is refused, and the message names the wall (not range).
const boxed = await app(() => {
  const a = window.foothold;
  const b = a.c.battle;
  if (b.phase !== 'player') return null;
  const u = b.units.find((x) => !x.downed);
  u.pos = { x: 23, y: 21 };
  u.actions = 2;
  u.shot = false; // a fresh turn: they have not fired yet
  a.c.map.tiles[21 * 48 + 22].structure = { kind: 'wall', overgrowth: 0 };
  a.c.map.tiles[21 * 48 + 24].structure = { kind: 'wall', overgrowth: 0 };
  const k = b.creatures.find((x) => x.alive && x.arrived && !x.burrowed);
  k.pos = { x: 23, y: 14 };
  a.scene.buildTerrain(a.c);
  a.scene.sync(a.c);
  a.select(u.colonistId);
  return { hint: document.getElementById('hint').textContent };
});
check(!!boxed && /wall is in the way|No clear shot/.test(boxed.hint) && !/Nothing in range/.test(boxed.hint), 'the hint names what blocks the view, not range', boxed?.hint);
await page.keyboard.press('1');
await wait(200);
const blockMsg = await page.$eval('#toast', (t) => (t.hidden ? '' : t.textContent));
check(/wall/i.test(blockMsg) && /lean/i.test(blockMsg) && !/Out of range/.test(blockMsg), 'a blocked shot names the wall and says why there is no lean', blockMsg);
const toastBox = await rect('#toast');
const hintBox = await rect('#hint');
check(!!toastBox && (!hintBox || toastBox.y1 <= hintBox.y0), 'the toast sits above the hint line', `${JSON.stringify(toastBox)} vs ${JSON.stringify(hintBox)}`);
// (timed in the page from when it came up: on a slow machine the questions above can take longer than its six seconds)
await page.keyboard.press('1');
const toastStays = await app(() => new Promise((done) => {
  const a = window.foothold;
  const look = () => { const age = performance.now() - a.toastAt; if (age >= 3500) done({ age: Math.round(age), hidden: document.getElementById('toast').hidden }); else setTimeout(look, 50); };
  look();
}));
check(!toastStays.hidden && toastStays.age < 6000, 'the toast is still there after 3.5 seconds', JSON.stringify(toastStays));
await wait(3000);
check(await app(() => document.getElementById('toast').hidden), 'and gone after about six');
await page.keyboard.press('1');
await wait(100);
const ob = await rect('#objective');
await page.mouse.click(ob.x0 + 20, ob.y0 + 20); // a click that does nothing else
await wait(400);
check(await app(() => document.getElementById('toast').hidden), 'a click dismisses the toast early');
await app(() => {
  const a = window.foothold;
  a.c.map.tiles[21 * 48 + 22].structure = null;
  a.c.map.tiles[21 * 48 + 24].structure = null;
  a.scene.buildTerrain(a.c);
});
// Someone bleeding out: the warning leads the hint, whoever is selected.
const warnText = await app(() => {
  const a = window.foothold;
  const b = a.c.battle;
  const [u, v] = b.units.filter((x) => !x.downed);
  a.c.colonists.find((x) => x.id === u.colonistId).hp = 0;
  u.downed = true;
  u.everDowned = true;
  u.bleed = 2;
  u.actions = 0;
  a.scene.sync(a.c);
  a.select(v.colonistId);
  const al = document.querySelector('#hint .alert');
  return al ? al.textContent : '';
});
check(/bleeding out: 2 turns left/.test(warnText) && /Stabilise/.test(warnText), 'a bleeding colonist is warned about first, with turns left and what to do', warnText);
// The river: a move across it says so and points to a ford.
const riverMsg = await app(() => {
  const a = window.foothold;
  const b = a.c.battle;
  const v = b.units.find((x) => !x.downed);
  v.pos = { x: 11, y: 18 };
  v.actions = 2;
  a.scene.sync(a.c);
  a.select(v.colonistId);
  a.tryMove({ x: 4, y: 18 });
  return document.getElementById('toast').textContent;
});
check(/river/.test(riverMsg) && /ford/.test(riverMsg), 'a move blocked by the river says so and points to a ford', riverMsg);
// The help card fits an 800 px window with its button visible.
await page.keyboard.press('h');
await wait(300);
const help = await app(() => {
  const m = document.querySelector('#modal .mbox');
  const ok = document.querySelector('#modal [data-act="ok"]').getBoundingClientRect();
  return { fits: m.scrollHeight <= m.clientHeight + 1, ok: ok.bottom <= window.innerHeight, text: m.textContent };
});
check(help.fits && help.ok, 'the help card fits 800 px and "Got it" is visible', JSON.stringify({ fits: help.fits, ok: help.ok }));
check(/stores/i.test(help.text) && /job/i.test(help.text) && /ford/i.test(help.text) && /build/i.test(help.text), 'the help card covers building, stores, jobs and the river');
await page.screenshot({ path: `${SHOTS}ui-help-fit.png` });
await app(() => document.querySelector('#modal [data-act="ok"]').click());

// What the island hears (src/island.ts): a mission held at the aftermath, and an old save fills it in.
check(await app(() => !Object.keys(localStorage).some((k) => k.includes('island.from'))), 'no mission held yet: nothing is written for the island');
const heard = () => app(() => JSON.parse(localStorage.getItem('p.kid.island.from.foothold')));
await page.goto(`${base}?profile=kid&seed=3&models=0&quality=low&instant=1`);
await page.waitForSelector('#modal [data-act="begin"]');
check((await heard()) === null, 'nothing done yet: nothing written');
await page.click('#modal [data-act="begin"]');
await app(() => {
  const a = window.foothold;
  a.finishBuild?.();
  a.c.battle ??= { attack: 1, outcome: 'held' };
  Object.assign(a.c.battle, { phase: 'over', outcome: 'held', units: [], creatures: [], kills: [], intent: { kind: 'colonists' }, goal: { kind: 'defend' }, clouds: [], nest: null, taken: [], freed: [] });
  a.showAftermath();
});
const h1 = await heard();
check(h1?.v === 1 && Object.keys(h1.done).join() === 'held1' && h1.done.held1 > 0, 'a mission held is written at the aftermath', JSON.stringify(h1));
await page.reload();
await page.waitForSelector('#modal [data-act="continue"]');
check(JSON.stringify(await heard()) === JSON.stringify(h1), 'a reload keeps the first time');
await app(() => localStorage.removeItem('p.kid.island.from.foothold'));
await page.reload();
await page.waitForSelector('#modal [data-act="continue"]');
check(Object.keys((await heard())?.done ?? {}).join() === 'held1', 'a save from before fills it in');

/**
 * Who is behind the interface: every colonist's feet, chest, and head, on the screen as drawn, against
 * every panel; and every button that can be pressed, against whatever lies on top of it.
 */
const covered = async () => {
  await frames(3);
  return app(() => {
    const a = window.foothold;
    const sc = a.scene;
    const view = sc.domElement.getBoundingClientRect();
    const panels = [...document.querySelectorAll('.hud, #toast')].filter((e) => !e.hidden && e.offsetWidth > 0).map((e) => [e.id, e.getBoundingClientRect()]);
    for (const e of document.querySelectorAll('.wave-label')) if (e.offsetWidth) panels.push(['wave sign', e.getBoundingClientRect()]);
    const out = [];
    sc.camera.updateMatrixWorld();
    for (const u of a.c.battle?.units ?? []) {
      const g = sc.units.get(u.colonistId);
      for (const [what, up] of [['feet', 0.05], ['chest', 0.6], ['head', 1.1]]) {
        const v = g.position.clone();
        v.y += up;
        v.project(sc.camera);
        const x = view.left + ((v.x + 1) / 2) * view.width;
        const y = view.top + ((1 - v.y) / 2) * view.height;
        if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) out.push(`${u.colonistId}'s ${what} off the screen`);
        for (const [id, q] of panels) if (x > q.left && x < q.right && y > q.top && y < q.bottom) out.push(`${u.colonistId}'s ${what} behind #${id}`);
      }
    }
    for (const e of document.querySelectorAll('#bar .ab, #corner .commit, #setbtn, #helpbtn, #logbtn, #hostiles .hostile')) {
      const q = e.getBoundingClientRect();
      const top = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
      if (!top || !(e === top || e.contains(top))) out.push(`${e.id || e.className} behind ${top?.id || top?.className}`);
    }
    return [...new Set(out)];
  });
};

console.log('• six missions: choices, new creatures, new orders, the ending');
await page.goto(`${base}?profile=six&seed=42&quality=low&instant=1`);
await page.waitForSelector('#modal [data-act="begin"]');
await page.click('#modal [data-act="begin"]');
await app(() => { window.foothold.endTurnConfirms = 9; });
const text = (sel) => page.$eval(sel, (e) => (e.hidden ? '' : e.textContent.replace(/\s+/g, ' ')));
/** End the mission under way as held, the way the game itself would after the last creature falls. */
const hold = () => app(() => { const a = window.foothold; Object.assign(a.c.battle, { phase: 'over', outcome: 'held' }); a.showAftermath(); });
const start = async () => {
  await page.getByRole('button', { name: /^Deploy$/ }).click();
  await wait(200);
  const placing = await covered();
  check(placing.length === 0, 'while placing the squad, no one is behind the interface', placing.join(', '));
  await page.getByRole('button', { name: /START MISSION/i }).click();
  await settle();
  await wait(200);
  const first = await covered();
  check(first.length === 0, 'when the first turn begins, no colonist and no button is behind the interface', first.join(', '));
};
const MEET = { 1: /Grazer/, 2: /Rootcrawler/, 3: /Thornback/, 4: /Skimmer/, 5: /Sporecaster/, 6: /Walking Hill/ };
const ORDER = { 1: /Defend/, 2: /Defend/, 3: /until sunrise/i, 4: /Do not let them take you/, 5: /burn the nest/i, 6: /until the ship lands/ };
let lastMission = null;
for (let n = 1; n <= 6; n++) {
  if (n === 6) {
    // The last mission needs the beacon: the button says so instead of doing nothing.
    await page.getByRole('button', { name: /NEXT MISSION/i }).click();
    await wait(200);
    check(/beacon/i.test(await text('#toast')) && (await app(() => document.getElementById('modal').hidden)), 'mission 6 does not start without the beacon, and the game says why', await text('#toast'));
    const at = await app(async () => {
      const m = await import('/src/sim/campaign.ts');
      const a = window.foothold;
      for (let r = 4; r < 9; r++) for (let y = 24 - r; y <= 24 + r; y++) for (let x = 24 - r; x <= 24 + r; x++) if (m.canDrop(a.c, 'beacon', { x, y })) return { x, y };
      return null;
    });
    const tool = page.locator('#bar .ab', { hasText: 'Beacon' });
    check((await tool.count()) === 1, 'the beacon is among the build tools before the last mission');
    await tool.click();
    await app((t) => { window.foothold.clickTile?.(t); window.foothold.scene.focus(t, true); }, at);
    await frames(3);
    const p = await app((t) => window.foothold.scene.screenOf(window.foothold.c, t), at);
    if (!(await app(() => !document.getElementById('modal').hidden))) await page.mouse.click(p.x, p.y);
    await wait(300);
    await page.click('#modal [data-act="yes"]');
    await wait(200);
    check(await app(() => window.foothold.c.buildings.some((b) => b.kind === 'beacon' && !b.destroyed)), 'the beacon is dropped with the mouse');
  }
  await page.getByRole('button', { name: /NEXT MISSION/i }).click();
  await wait(200);
  const brief = await text('#modal');
  const boxFits = await app(() => { const m = document.querySelector('#modal .mbox').getBoundingClientRect(); const go = document.querySelector('#modal [data-act="go"]').getBoundingClientRect(); return m.top >= 0 && go.bottom <= innerHeight; });
  check(ORDER[n].test(brief) && MEET[n].test(brief) && /What works:/.test(brief) && /Mission \d of 6/i.test(brief), `mission ${n}: the briefing gives the order, the new creature, and what works against it`, brief.slice(0, 90));
  check(boxFits, `mission ${n}: the briefing fits the window with its button visible`);
  // Dares: none in the first mission, two after that. Taking one is a choice, and can be taken back.
  const dares = await page.$$('#modal .dare');
  check(dares.length === (n === 1 ? 0 : 2), `mission ${n}: ${n === 1 ? 'no dares yet' : 'two dares on offer, none of them taken'}`, `${dares.length}`);
  if (n > 1) {
    const taken = () => app(() => ({ on: [...document.querySelectorAll('#modal .dare.on b')].map((x) => x.textContent), dare: window.foothold.c.dare ?? null }));
    check((await taken()).on.length === 0, `mission ${n}: no dare is taken for the player`);
    if (n === 2) {
      await page.locator('#modal .dare').nth(0).click();
      const one = await taken();
      await page.locator('#modal .dare').nth(0).click();
      const none = await taken();
      check(one.on.length === 1 && !!one.dare && none.on.length === 0 && none.dare === null, 'a dare is taken with a click, and let go again with another', JSON.stringify([one, none]));
      // With the gamepad: up from Deploy to the dares, A to take one, and the pick stays where it was.
      await app(() => document.querySelectorAll('#modal .padfocus').forEach((x) => x.classList.remove('padfocus')));
      await press(12);
      await press(12);
      await press(12);
      await press(0);
      const pad = await taken();
      check(pad.on.length === 1 && (await page.$$('#modal .dare.padfocus.on')).length === 1, 'the gamepad can take a dare', JSON.stringify(pad));
      if (pad.on.length) await page.locator('#modal .dare.on').click();
    }
    await page.locator('#modal .dare').nth(1).click();
    check((await taken()).on.length === 1, `mission ${n}: a dare can be taken`, (await taken()).on.join());
    await page.screenshot({ path: `${SHOTS}ui-brief${n}.png` });
  }
  await start();
  check(ORDER[n].test(await text('#objective')), `mission ${n}: the order stays on screen`, (await text('#objective')).slice(0, 80));
  if (n > 1) check(/Dare · /.test(await text('#objective')), `mission ${n}: the dare stays on screen, with how it stands`, (await text('#objective .dare-row')));
  if (n === 2) {
    // A building two tiles wide has its middle between tiles: a digger that hears no one, and goes for it, is drawn.
    const r = await app(() => {
      const a = window.foothold;
      const b = a.c.battle;
      const k = b.creatures.find((q) => q.species === 'rootcrawler');
      const was = structuredClone({ intent: b.intent, arrived: k.arrived, burrowed: k.burrowed, buildings: a.c.buildings });
      const lab = { id: 'test-lab', kind: 'lab', pos: { x: 20, y: 20 }, size: 2, hp: 5, maxHp: 12, destroyed: false };
      a.c.buildings.push(lab);
      b.intent = { kind: 'building', buildingId: lab.id, reason: '' };
      k.arrived = true;
      let digs = '';
      let up = '';
      try {
        a.renderAll();
        digs = document.getElementById('hint').textContent || 'drawn';
        // Up, with its shell closed: said, with what gets under it.
        k.burrowed = false;
        a.scene.sync(a.c);
        a.renderAll();
        up = document.getElementById('hint').textContent;
      } catch (e) { digs = `error: ${e.message}`; }
      const tags = [...document.querySelectorAll('.tag')].map((x) => x.textContent).join('|');
      a.c.buildings = was.buildings;
      b.intent = was.intent;
      k.arrived = was.arrived;
      k.burrowed = was.burrowed;
      a.scene.sync(a.c);
      a.renderAll();
      return { digs, up, tags };
    });
    check(!/^error|^$/.test(r.digs), 'a digger on its way to a building two tiles wide is drawn', r.digs.slice(0, 120));
    check(/closed/.test(r.up) && /Grenades/i.test(r.up) && /shell closed/.test(r.tags), 'a closed shell is named, with what gets under it', `${r.up.slice(0, 160)} · ${r.tags}`);
    const id = await app(() => { const a = window.foothold; const x = a.c.colonists.find((q) => q.perks?.length); if (x) a.select(x.id); return x?.id; });
    check(!!id && (await page.$$('#squad .chip')).length > 0, 'what a colonist has learned shows on their card', id);
    // The help setting: a player's choice, off unless asked for, and shown in the numbers.
    const odds = () => app(async () => {
      const m = await import('/src/sim/combat.ts');
      const a = window.foothold;
      const b = a.c.battle;
      const u = b.units[0];
      // This mission opens with diggers only: for the numbers, look at one as if it were up.
      const k = { ...m.liveCreatures(b)[0], burrowed: false, pos: { x: u.pos.x, y: u.pos.y - 9 } };
      const real = b.creatures;
      b.creatures = [k];
      const bd = m.shotBreakdown(a.c, u.colonistId, 'rifle', k.id, 'head');
      b.creatures = real;
      return { chance: bd.chance, parts: bd.parts.map((q) => q.label) };
    });
    const without = await odds();
    await page.click('#setbtn');
    await page.selectOption('#set-help', 'on');
    await page.click('#modal [data-act="apply"]');
    await wait(200);
    const withHelp = await odds();
    check(!without.parts.includes('Help') && withHelp.parts.includes('Help') && withHelp.chance > without.chance, 'the help setting makes aiming easier, and says so in the breakdown', `${without.chance} -> ${withHelp.chance}`);
    await page.click('#setbtn');
    await page.selectOption('#set-help', 'off');
    await page.click('#modal [data-act="apply"]');
    await wait(200);
    // Diggers: whom they hear is on their label, on a line across the ground, and in the hint.
    const ears = () => app(() => { const a = window.foothold; return { labels: [...document.querySelectorAll('.unit-label')].map((x) => x.textContent).join(' | '), hint: document.getElementById('hint').textContent }; });
    await app(() => { const b = window.foothold.c.battle; b.creatures.filter((k) => k.arrived && k.alive && k.burrowed).forEach((k, i) => (k.pos = { x: 22 + 3 * i, y: 12 })); window.foothold.scene.sync(window.foothold.c); window.foothold.renderAll(); });
    const quiet = await ears();
    check(/hears no one/.test(quiet.labels) && /hears no one/.test(quiet.hint) && !/♪/.test(quiet.labels), 'while everyone is silent, the diggers hear no one', quiet.labels);
    const walker = await app(() => { const a = window.foothold; const u = a.c.battle.units.find((x) => !x.downed); a.select(u.colonistId); return { id: u.colonistId, name: a.c.colonists.find((x) => x.id === u.colonistId).name.split(' ')[0] }; });
    const to = await app(async (id) => { const m = await import('/src/sim/combat.ts'); const a = window.foothold; const t = m.moveRange(a.c, id).walk.sort((p, q) => p.y - q.y)[0]; a.scene.focus(t, true); return t; }, walker.id);
    await frames(4);
    const spot = await app((t) => window.foothold.scene.screenOf(window.foothold.c, t), to);
    await page.mouse.move(spot.x, spot.y);
    await wait(200);
    check(/Walking is heard/.test(await text('#tooltip')) && /would follow/.test(await text('#tooltip')), 'before a move, the card says whether the diggers would follow', (await text('#tooltip')).slice(0, 160));
    await app(async ({ id, to }) => { const m = await import('/src/sim/combat.ts'); await window.foothold.run(m.moveUnit(window.foothold.c, id, to)); }, { id: walker.id, to });
    await wait(300);
    const loud = await ears();
    check(loud.labels.includes(`hears ${walker.name}`) && /♪ heard/.test(loud.labels) && loud.hint.includes(walker.name), 'after a walk, they hear the one who walked', `${loud.labels} · ${loud.hint.slice(0, 80)}`);
    await page.screenshot({ path: `${SHOTS}diggers.png` });
  }
  if (n === 3) {
    // A Thornback lines up its run: the hint says what the red is, and a hit in the legs is what breaks it.
    const run = () => app(() => {
      const a = window.foothold;
      const b = a.c.battle;
      const k = b.creatures.find((q) => q.species === 'thornback' && q.alive);
      const bld = a.c.buildings.find((x) => x.id === b.intent.buildingId);
      for (const q of b.creatures) if (q !== k) q.alive = false;
      k.arrived = true;
      k.pos = { x: bld.pos.x + 1, y: bld.pos.y - 7 };
      k.facing = { x: 0, y: 1 };
      k.run = [1, 2, 3, 4, 5, 6].map((i) => ({ x: k.pos.x, y: k.pos.y + i }));
      for (const p of k.run) a.c.map.tiles[p.y * a.c.map.w + p.x].structure = null;
      b.units.forEach((u, i) => { u.pos = { x: k.pos.x + 3 + (i % 2), y: k.pos.y + 1 + (i >> 1) }; u.actions = 2; });
      a.scene.sync(a.c);
      a.select(b.units[0].colonistId);
      a.renderAll();
      const danger = document.getElementById('hint').textContent;
      const mid = a.c.map.tiles[k.run[3].y * a.c.map.w + k.run[3].x];
      mid.structure = { kind: 'lowwall' };
      a.renderAll();
      const wall = document.getElementById('hint').textContent;
      mid.structure = null;
      b.units[1].pos = { ...k.run[2] };
      a.scene.sync(a.c);
      a.renderAll();
      const under = document.getElementById('hint').textContent;
      const labels = [...document.querySelectorAll('.tag')].map((x) => x.textContent).join('|');
      return { danger, wall, under, labels, id: k.id };
    });
    const r = await run();
    check(/about to run/.test(r.danger) && /legs/.test(r.danger) && /8 damage/.test(r.danger), 'a Thornback about to run is warned about, with what it does and what stops it', r.danger.slice(0, 120));
    check(/into the wall/.test(r.wall) && /stunned/.test(r.wall) && !/8 damage/.test(r.wall), 'with a wall in its way, the game says it will hit that', r.wall.slice(0, 120));
    check(/in the red/.test(r.under) && /Move out/.test(r.under), 'whoever stands in its way is named', r.under.slice(0, 120));
    check(/about to run/.test(r.labels), 'its label says so too', r.labels);
    await wait(300);
    await page.screenshot({ path: `${SHOTS}run.png` });
    // The signs on the map and the bar say what it will cost; a shout or a wall changes them.
    const answer = await app(async () => {
      const a = window.foothold;
      const b = a.c.battle;
      const [u, v] = b.units;
      const k = b.creatures.find((q) => q.run);
      const bld = a.c.buildings.find((x) => x.id === b.intent.buildingId);
      const was = structuredClone({ run: k.run, stores: a.c.stores, noise: u.noise, u: u.pos, v: v.pos });
      const text = (q) => document.querySelector(q)?.textContent ?? '';
      const press = (icon) => a.useAbility(a.abilities().find((x) => x.icon === icon));
      a.c.stores = 2;
      v.pos = { x: k.pos.x + 3, y: k.pos.y + 1 };
      u.pos = { x: k.pos.x + 1, y: k.pos.y + 3 };
      a.scene.sync(a.c);
      a.select(u.colonistId);
      a.renderAll();
      const out = { hp: bld.hp, sign: text('.run-sign.now'), bar: text('#objective'), risk: !!document.querySelector('#objective .risk'), hint: text('#hint') };
      press('shout');
      out.aim = text('#hint');
      out.noise = u.noise ?? 0;
      // Walking to a better place first leaves the shout ready.
      const { moveRange } = await import('/src/sim/combat.ts');
      const from = { ...u.pos };
      const step = moveRange(a.c, u.colonistId).walk.filter((p) => Math.max(Math.abs(p.x - k.pos.x), Math.abs(p.y - k.pos.y)) <= 5 && !k.run.some((q) => q.x === p.x && q.y === p.y))[0];
      a.clickTile(step);
      await new Promise((r) => { const t = setInterval(() => { if (!a.busy) { clearInterval(t); r(); } }, 30); });
      out.walked = u.pos.x === step.x && u.pos.y === step.y && u.actions === 1 && /shouts here/.test(text('#hint'));
      Object.assign(u, { pos: from, actions: 2, noise: 0 });
      a.scene.sync(a.c);
      a.renderAll();
      press('shout');
      await new Promise((r) => { const t = setInterval(() => { if (!a.busy) { clearInterval(t); r(); } }, 30); });
      out.turned = k.lured?.by === u.colonistId;
      out.after = text('#objective');
      // and back, for a wall
      Object.assign(k, { run: was.run, lured: null });
      Object.assign(u, { actions: 2, noise: 0 });
      a.renderAll();
      press('lowwall');
      out.wallAim = text('#hint');
      a.clickTile(k.run[2]);
      await new Promise((r) => { const t = setInterval(() => { if (!a.busy) { clearInterval(t); r(); } }, 30); });
      const wall = a.c.map.tiles[k.run[2].y * a.c.map.w + k.run[2].x];
      out.built = wall.structure?.kind === 'lowwall';
      out.left = a.c.stores;
      a.renderAll();
      out.good = text('.run-sign.good');
      wall.structure = null;
      a.c.stores = was.stores;
      return out;
    });
    check(/−8/.test(answer.sign) && /this turn ends/.test(answer.sign), 'a sign over the building says what the run will cost, and when', answer.sign);
    check(answer.risk && answer.bar.includes(`${answer.hp} → ${Math.max(0, answer.hp - 8)}`), 'and its bar shows it before it happens', answer.bar.slice(0, 160));
    check(/can: /.test(answer.hint) && /low wall/.test(answer.hint) && /shout/.test(answer.hint), 'the hint lists what this colonist can do about it', answer.hint.slice(-140));
    check(/runs down the orange/.test(answer.aim) && answer.noise === 0, 'Shout first shows where it would run', answer.aim.slice(-160));
    check(answer.walked, 'a walk to a better place to shout from leaves the shout ready');
    check(answer.turned && !/if they run/.test(answer.after), 'pressed again, it turns the run away from the building', answer.after.slice(0, 120));
    check(/green/.test(answer.wallAim) && answer.built && answer.left === 1 && /crashes here/.test(answer.good), 'a low wall in the red costs a store, and the map says it crashes there', JSON.stringify([answer.wallAim.slice(-90), answer.built, answer.left, answer.good]));
  }
  if (n === 4) {
    // Someone is carried off: the hint leads with it, and hitting the legs brings them down.
    const r = await app(async () => {
      const a = window.foothold;
      const b = a.c.battle;
      const k = b.creatures.find((q) => q.species === 'skimmer' && q.alive);
      const [u, v] = b.units;
      k.arrived = true;
      k.pos = { x: 24, y: 17 };
      k.carrying = u.colonistId;
      u.carriedBy = k.id;
      u.pos = { ...k.pos };
      v.actions = 2;
      a.scene.sync(a.c);
      a.select(v.colonistId);
      a.renderAll();
      return { hint: document.getElementById('hint').textContent, cards: document.getElementById('squad').textContent };
    });
    check(/has/.test(r.hint) && /legs/.test(r.hint) && /leaves the map in \d+ turn/.test(r.hint), 'a carried colonist is warned about first, with the turns left and what to do', r.hint.slice(0, 120));
    await app(() => { const a = window.foothold; for (const u of a.c.battle.units) u.carriedBy = null; for (const k of a.c.battle.creatures) k.carrying = null; });
  }
  if (n === 5) {
    const burn = page.locator('#bar .ab', { hasText: 'Burn nest' });
    await burn.click({ force: true }); // greyed, but a player can press it, and then hears why not
    await wait(100);
    check(/next to the nest/.test(await text('#toast')), 'burning the nest from afar is refused, and the game says why', await text('#toast'));
    const b0 = await app(() => {
      const a = window.foothold;
      const b = a.c.battle;
      const u = b.units[0];
      u.pos = { x: b.nest.pos.x - 1, y: b.nest.pos.y };
      u.actions = 2;
      b.clouds = [{ at: { ...u.pos }, turns: 2 }];
      a.scene.sync(a.c);
      a.select(u.colonistId);
      return { hp: b.nest.hp, hint: document.getElementById('hint').textContent };
    });
    check(/spores/.test(b0.hint) && /1 damage/.test(b0.hint), 'standing in spores is warned about, with the damage it will do', b0.hint.slice(0, 120));
    await burn.click();
    await settle();
    check((await app(() => window.foothold.c.battle.nest.hp)) === b0.hp - 1, 'next to it, the button sets the nest alight');
    // Who will be bitten is said before it happens: on the map, in the hint, and on the tile you point at.
    const bite = await app(async () => {
      const m = await import('/src/sim/combat.ts');
      const a = window.foothold;
      const b = a.c.battle;
      const pack = b.creatures.filter((q) => q.species === 'grazer' && q.alive).slice(0, 2);
      const u = b.units[0];
      const was = [{ ...u.pos }, pack.map((k) => [{ ...k.pos }, k.arrived])];
      u.pos = { x: b.nest.pos.x - 6, y: b.nest.pos.y };
      pack.forEach((k, i) => { k.arrived = true; k.pos = { x: u.pos.x - 1, y: u.pos.y + i }; });
      b.clouds = [];
      u.actions = 2;
      a.scene.sync(a.c);
      a.select(u.colonistId);
      a.renderAll();
      const out = { coming: m.comingBites(a.c).find((x) => x.id === u.colonistId) ?? null, hint: document.getElementById('hint').textContent, signs: document.body.textContent.match(/\d* ?bites?[^A-Z]{0,12}up to −\d+/)?.[0] ?? '' };
      u.pos = was[0];
      pack.forEach((k, i) => { [k.pos, k.arrived] = was[1][i]; });
      a.scene.sync(a.c);
      a.renderAll();
      return out;
    });
    check(bite.coming?.by.length === 2 && /will be bitten when you end your turn/.test(bite.hint) && /up to \d+ damage/.test(bite.hint) && !!bite.signs, 'a bite is told a turn ahead: who, how many, and how much', JSON.stringify([bite.hint.slice(0, 130), bite.signs]));
    // Giving the nest up: asked for once, with the price, and only from inside the line.
    const back = page.getByRole('button', { name: /^Turn back/ });
    await back.click();
    await wait(100);
    check(await app(() => document.getElementById('modal').hidden && document.getElementById('toast').textContent.length > 10), 'turning back from outside the line is refused, and the game says why', await text('#toast'));
    const inside = await app(() => {
      const a = window.foothold;
      const b = a.c.battle;
      const was = b.units.map((u) => ({ ...u.pos }));
      const hab = a.c.buildings.find((x) => x.kind === 'habitat').pos;
      b.units.forEach((u, i) => { u.pos = { x: hab.x + i, y: hab.y + 3 }; });
      a.scene.sync(a.c);
      a.renderAll();
      return was;
    });
    await back.click();
    await wait(100);
    check(/Give up the nest/.test(await text('#modal')) && /2 more turns/.test(await text('#modal')) && /You keep/.test(await text('#modal')), 'inside it, the game asks first, with what it costs and what it saves', (await text('#modal')).slice(0, 160));
    await page.click('#modal [data-act="no"]');
    check(await app(() => document.getElementById('modal').hidden && window.foothold.c.battle.phase === 'player'), 'and the fight can go on');
    await app((was) => { const a = window.foothold; a.c.battle.units.forEach((u, i) => { u.pos = was[i]; }); a.scene.sync(a.c); a.renderAll(); }, inside);
  }
  if (n === 6) {
    check(/The Walking Hill/.test(await text('#objective')) && /then it kneels/.test(await text('#objective')), 'the hill has its own health and leg count on screen');
    // The finale's threat is in the picture, all of it, when it is near; and a tough colonist keeps a colonist's health bar.
    const seen = await app(() => {
      const a = window.foothold;
      const b = a.c.battle;
      const k = b.creatures.find((q) => q.species === 'hill');
      const before = [k, ...b.units].map((q) => ({ ...q.pos }));
      const col = a.c.colonists.find((q) => q.id === b.units[0].colonistId);
      const hp = [col.hp, col.maxHp];
      k.pos = { x: 25, y: 12 };
      [[23, 20], [25, 20], [27, 21], [22, 28]].forEach(([x, y], i) => { if (b.units[i]) b.units[i].pos = { x, y }; });
      col.maxHp = col.hp = 10;
      a.scene.sync(a.c);
      a.renderAll();
      a.frameSquad();
      a.scene.camera.updateMatrixWorld();
      const foot = a.scene.world(a.c, k.pos, 0);
      const ends = [0, 3.4].map((up) => foot.clone().setY(foot.y + up).project(a.scene.camera));
      const pips = Math.max(...[...document.querySelectorAll('.pips.colony')].map((e) => e.children.length));
      const long = document.querySelectorAll('.pips.long.colony').length;
      [k, ...b.units].forEach((q, i) => { q.pos = before[i]; });
      [col.hp, col.maxHp] = hp;
      a.scene.sync(a.c);
      a.renderAll();
      a.frameSquad();
      return { inView: ends.every((e) => e.z < 1 && Math.abs(e.x) < 1 && Math.abs(e.y) < 1), ends: ends.map((e) => [e.x.toFixed(2), e.y.toFixed(2)].join()).join(' '), pips, long };
    });
    check(seen.inView, 'the Walking Hill is in the picture from feet to top when it is near', seen.ends);
    check(seen.pips === 10 && seen.long === 0, 'a colonist with ten health shows ten marks, not a creature\'s bar', JSON.stringify(seen));
    const red = await app(async () => {
      const m = await import('/src/sim/combat.ts');
      const a = window.foothold;
      const t = m.hillDanger(a.c)[0];
      if (!t) return null;
      const u = a.c.battle.units[0];
      u.pos = t;
      u.actions = 2;
      a.scene.sync(a.c);
      a.select(u.colonistId);
      return document.getElementById('hint').textContent;
    });
    check(!!red && /red/.test(red) && /Move out/.test(red), 'whoever stands where the hill comes down next is told to move', red ?? 'no danger tiles');
    // The race: when the beacon falls, when the ship comes, and what carrying it away would win.
    const race = await app(async () => {
      const m = await import('/src/sim/combat.ts');
      const a = window.foothold;
      const b = a.c.battle;
      const x = m.beaconOf(a.c);
      const u = b.units[0];
      const free = (p) => m.carrySpots(a.c, u.colonistId, { kind: 'beacon' }).length > 0;
      for (const [dx, dy] of [[-1, 0], [-1, 1], [2, 0], [2, 1], [0, 2], [1, 2], [0, -1], [1, -1]]) {
        const p = { x: x.pos.x + dx, y: x.pos.y + dy };
        const t = a.c.map.tiles[p.y * a.c.map.w + p.x];
        if (t.buildingId || t.structure || b.units.some((q) => q !== u && q.pos.x === p.x && q.pos.y === p.y)) continue;
        u.pos = p;
        u.actions = 2;
        if (free(p)) break;
      }
      a.scene.sync(a.c);
      a.select(u.colonistId);
      a.renderAll();
      const spots = m.carrySpots(a.c, u.colonistId, { kind: 'beacon' });
      const far = spots.sort((p, q) => Math.hypot(q.at.x - x.pos.x, q.at.y - x.pos.y) - Math.hypot(p.at.x - x.pos.x, p.at.y - x.pos.y))[0];
      return { row: document.querySelector('#objective .race')?.children.length ?? 0, tall: document.getElementById('objective').offsetHeight, text: document.getElementById('objective').textContent, far: far?.at ?? null, hp: x.hp, pos: { ...x.pos }, until: b.goal.until };
    });
    check(race.row > 1 && /✕ Falls (turn \d+|when this turn ends)/.test(race.text) && /▲ ship turn \d+/.test(race.text) && /(too soon|there first)/.test(race.text), 'the race is on screen: when the beacon falls, when the ship lands, and which is first', race.text.slice(0, 200));
    check(race.tall <= 310, 'and the busiest panel of the game covers no more of the map than it has to', `${race.tall} px`);
    check(!!race.far, 'the beacon can be carried by whoever is next to it');
    if (race.far) {
      await page.locator('#bar .ab', { hasText: 'Carry' }).click();
      const say = await app((t) => { const a = window.foothold; a.hover = t; a.updateOverlay(); a.renderHint(); return document.getElementById('hint').textContent; }, race.far);
      check(/Now it falls on turn/.test(say) && /Here it falls on turn/.test(say), 'before it is carried, the game says what that would win', say.slice(-170));
      await app((t) => window.foothold.clickTile(t), race.far);
      await settle();
      const now = await app(() => { const x = window.foothold.c.buildings.find((q) => q.kind === 'beacon'); return { hp: x.hp, pos: x.pos, until: window.foothold.c.battle.goal.until }; });
      check(now.hp === race.hp - 3 && now.until === race.until + 1 && now.pos.x === race.far.x && now.pos.y === race.far.y, 'and then it stands there, with less health, and the ship a turn later', JSON.stringify([race, now].map((q) => [q.hp, q.until])));
    }
  }
  // The next turn, with the squad pulled apart as far as it gets in play: still everyone in the clear.
  const later = await app(async () => {
    const a = window.foothold;
    const m = await import('/src/sim/combat.ts');
    const b = a.c.battle;
    b.clouds = [];
    const free = (x, y) => { const t = a.c.map.tiles[y * 48 + x]; return !t.structure && !t.buildingId && t.base !== 'water' && t.base !== 'rock' && t.base !== 'tree'; };
    [[17, 17], [31, 19], [18, 31], [30, 31]].forEach(([x, y], i) => { while (!free(x, y)) y++; if (b.units[i] && !b.units[i].downed) b.units[i].pos = { x, y }; });
    a.scene.sync(a.c);
    const turn = b.turn;
    await a.run(m.endTurn(a.c));
    return { over: b.phase === 'over', moved: b.turn > turn };
  });
  await settle();
  if (!later.over) {
    const second = await covered();
    check(later.moved && second.length === 0, `mission ${n}: when the next turn begins with the squad spread out, no one is behind the interface`, second.join(', '));
  }
  await page.screenshot({ path: `${SHOTS}ui-mission${n}.png` });
  // After mission 3, a dare that pays a lesson and is kept by holding; after the others, one that was not kept.
  if (n > 1) await app((d) => { window.foothold.c.battle.dare = d; }, n === 3 ? 'pack' : 'heads');
  if (n === 6) {
    // The end is played, not set: the ship comes down, and everyone climbs on board with the button.
    lastMission = await app(async () => {
      const m = await import('/src/sim/combat.ts');
      const { serialize } = await import('/src/sim/save.ts');
      const a = window.foothold;
      const b = a.c.battle;
      const raw = serialize(a.c, a.known);
      const x = m.beaconOf(a.c);
      x.hp = x.maxHp;
      for (const k of b.creatures) if (k.species !== 'hill') k.alive = false;
      b.waves = [];
      b.goal.until = b.turn;
      b.creatures.find((k) => k.species === 'hill').kneeling = true;
      for (const u of b.units) u.downed = false;
      await a.run(m.endTurn(a.c));
      return raw;
    });
    await settle();
    check(await app(() => !!window.foothold.c.battle.ship && window.foothold.c.battle.phase === 'player') && /Get everyone on board/.test(await text('#objective')) && /On board/.test(await text('#objective')), 'the ship comes down over the beacon, and the order changes', (await text('#objective')).slice(0, 90));
    check(/next to the beacon/.test(await text('#hint')), 'the hint says where to go', (await text('#hint')).slice(0, 140));
    await page.screenshot({ path: `${SHOTS}ui-ship.png` });
    let climbed = 0;
    for (let i = 0; i < 4 && (await app(() => window.foothold.mode === 'battle')); i++) {
      const ready = await app(async () => {
        const m = await import('/src/sim/combat.ts');
        const a = window.foothold;
        const b = a.c.battle;
        const x = m.beaconOf(a.c);
        const u = b.units[0];
        for (let dy = -1; dy <= 2; dy++)
          for (let dx = -1; dx <= 2; dx++) {
            const p = { x: x.pos.x + dx, y: x.pos.y + dy };
            const t = a.c.map.tiles[p.y * a.c.map.w + p.x];
            if (t.buildingId || t.structure || b.units.some((q) => q !== u && q.pos.x === p.x && q.pos.y === p.y)) continue;
            u.pos = p;
            u.actions = 2;
            if (!m.boardProblem(a.c, u.colonistId)) { a.scene.sync(a.c); a.select(u.colonistId); a.renderAll(); return true; }
          }
        return false;
      });
      if (!ready) break;
      await page.locator('#bar .ab', { hasText: 'Board' }).click();
      await settle();
      climbed += 1;
    }
    await page.waitForFunction(() => window.foothold.mode === 'aftermath', null, { timeout: 30000 }).catch(() => {});
    check(climbed > 0 && (await app(() => window.foothold.c.battle?.outcome ?? window.foothold.c.history.at(-1)?.outcome)) === 'held' && /On board/.test(await text('#modal')), 'with everyone up the ladder, the mission is held', `${climbed} climbed; ${(await text('#modal')).slice(0, 120)}`);
  } else await hold();
  await wait(200);
  if (n > 1) check(/Your dare/.test(await text('#modal')), `mission ${n}: the aftermath says how the dare went`, (await text('#modal')).match(/Your dare.{0,70}/)?.[0]);
  check(new RegExp(`Mission ${n} of 6`, 'i').test(await text('#modal')), `mission ${n}: the aftermath comes up`);
  const book = await app(() => Object.keys(JSON.parse(localStorage.getItem('p.six.island.from.foothold'))?.done ?? {}));
  check(book.includes(`held${n}`) && book.includes('campaign') === (n === 6), `mission ${n}: the island hears of it${n === 6 ? ', and that the campaign is won' : ', and not yet of a won campaign'}`, book.join());
  await page.click('#modal [data-act="next"]');
  await wait(200);
  if (n === 6) break;
  const choices = await page.$$('#modal .choice');
  check(choices.length === 2 && /can learn one of these/.test(await text('#modal')), `after mission ${n}: a choice of two things to learn`, await text('#modal h2'));
  if (n === 1) {
    // The choice survives a reload: it is asked again, not lost.
    await page.reload();
    await page.waitForSelector('#modal [data-act="continue"]');
    await page.click('#modal [data-act="continue"]');
    await wait(300);
    check((await page.$$('#modal .choice')).length === 2, 'closing the game during the choice does not lose it');
    // With the gamepad: right to the second one, A to take it.
    const want = await app(() => window.foothold.c.offer.options[1]);
    await press(0); // nothing is picked yet: this only shows where you are
    check((await page.$$('#modal .choice.padfocus')).length === 1 && (await page.$$('#modal .choice')).length === 2, 'a first press of A in a lasting choice shows the pick, and does not make it');
    await press(15);
    await press(0);
    await wait(200);
    check(await app((w) => window.foothold.c.colonists.some((x) => x.perks?.includes(w)), want), 'the gamepad can choose the second one', want);
    if (!(await app(() => document.getElementById('modal').hidden))) await page.click('#modal .choice');
  } else {
    await page.click('#modal .choice');
  }
  await wait(200);
  if (n === 3) {
    const before = await app(() => window.foothold.c.colonists.reduce((q, x) => q + (x.perks?.length ?? 0), 0));
    check(/You kept your dare/.test(await text('#modal')) && (await page.$$('#modal .choice')).length === 2, 'a dare that pays a lesson gives one more choice after the usual one', await text('#modal h2'));
    await page.screenshot({ path: `${SHOTS}ui-lesson.png` });
    await page.click('#modal .choice');
    await wait(200);
    check((await app(() => window.foothold.c.colonists.reduce((q, x) => q + (x.perks?.length ?? 0), 0))) === before + 1, 'and one colonist learns one more thing');
  }
  check(await app(() => window.foothold.mode === 'build' && document.getElementById('modal').hidden), `after mission ${n}: then the build phase`);
}
check(/campaign is won/.test(await text('#modal')) && /go home/.test(await text('#modal h2')), 'after six missions, the ending says that the campaign is won', await text('#modal h2'));
await page.screenshot({ path: `${SHOTS}ui-ending.png` });
// The same last mission, lost: the game says what decided it, and one thing to try.
if (lastMission) {
  await app(async (raw) => {
    const m = await import('/src/sim/combat.ts');
    const { deserialize } = await import('/src/sim/save.ts');
    const a = window.foothold;
    document.getElementById('modal').hidden = true;
    a.restore(deserialize(raw));
    const b = a.c.battle;
    const x = m.beaconOf(a.c);
    const k = b.creatures.find((q) => q.species === 'hill');
    x.hp = 1;
    k.pos = { x: x.pos.x + 3, y: x.pos.y };
    k.kneeling = false;
    for (let i = 0; i < 6 && b.phase !== 'over'; i++) await a.run(m.endTurn(a.c));
  }, lastMission);
  await page.waitForFunction(() => window.foothold.mode === 'aftermath', null, { timeout: 30000 }).catch(() => {});
  const lostText = await text('#modal');
  check(/What decided it/.test(lostText) && /beacon fell on turn \d+/.test(lostText) && /Next time, try this/.test(lostText), 'a lost mission says what decided it, and one thing to try', lostText.slice(0, 260));
  await page.click('#modal [data-act="next"]');
  await wait(200);
  check(/Where it turned/.test(await text('#modal')) && /What decided it/.test(await text('#modal')), 'a lost campaign says where it turned', (await text('#modal')).slice(0, 200));
  await page.screenshot({ path: `${SHOTS}ui-lost.png` });
}
// A save from the three-mission version: read, not crashed on.
await page.goto(`${base}?profile=old&seed=9&quality=low&instant=1`);
await page.waitForSelector('#modal [data-act="begin"]');
await page.click('#modal [data-act="begin"]');
await wait(200);
await app(() => {
  const key = Object.keys(localStorage).find((k) => k.startsWith('p.old.') && /"campaign"/.test(localStorage.getItem(k)));
  const f = JSON.parse(localStorage.getItem(key));
  f.version = 1;
  f.campaign.attack = 2;
  f.campaign.totalAttacks = 3;
  delete f.campaign.offer;
  delete f.campaign.help;
  for (const c of f.campaign.colonists) delete c.perks;
  localStorage.setItem(key, JSON.stringify(f));
});
await page.reload();
await page.waitForSelector('#modal [data-act="continue"]');
await page.click('#modal [data-act="continue"]');
await wait(300);
if ((await page.$$('#modal .choice')).length) await page.click('#modal .choice');
check(/mission 2 of 6/i.test(await text('#objective')), 'a save from the three-mission version goes on, now to six missions', (await text('#objective')).slice(0, 80));

// The land goes on past the map, is no place to go, and leaves the ways in open.
const past = await app(async () => {
  const s = window.foothold.scene;
  const c = window.foothold.c;
  s.target.set(24, 0, 47);
  s.goal.copy(s.target);
  s.distance = s.distanceGoal = 24;
  await new Promise((r) => setTimeout(r, 300));
  const at = (x, z) => { const v = s.target.clone().set(x, 0, z).project(s.camera); return [((v.x + 1) / 2) * innerWidth, ((1 - v.y) / 2) * innerHeight]; };
  const spots = s.beyond.spots(false);
  const inWay = spots.filter((p) => c.map.approaches.some((a) => a.entry.some((e) => Math.hypot(e.x - p.x, e.y - p.z) < 0.9)));
  return { out: s.pickTile(...at(24, 50)), on: s.pickTile(...at(24, 45)), spots: spots.length, inWay: inWay.length, onMap: spots.filter((p) => p.x > -0.5 && p.z > -0.5 && p.x < c.map.w - 0.5 && p.z < c.map.h - 0.5).length };
});
check(past.out === null && past.on !== null, 'the land goes on past the map, but nothing there can be picked', JSON.stringify(past));
check(past.spots > 200 && past.inWay === 0 && past.onMap === 0, 'rock and growth stand along the border, not on the map and not where creatures come in', JSON.stringify(past));

// Where to land: the first time, straight to the valley or a choice of three; after that, always the choice.
await page.goto(`${base}?profile=sites&seed=42&quality=low&instant=1`);
await page.waitForSelector('#modal [data-act="sites"]');
await page.click('#modal [data-act="sites"]');
await wait(200);
const picked = () => app(() => ({ on: [...document.querySelectorAll('#modal .site.on b')].map((x) => x.textContent).join(), hard: !!document.querySelector('#modal [data-act="remember"].on'), drawn: [...document.querySelectorAll('#modal canvas')].every((c) => c.width > 100) }));
check((await page.$$('#modal .site')).length === 3 && (await picked()).on === 'The valley' && (await picked()).drawn, 'three places to land, each with its map, the valley picked', JSON.stringify(await picked()));
const fits = await app(() => { const m = document.querySelector('#modal .mbox').getBoundingClientRect(); const go = document.querySelector('#modal [data-act="go"]').getBoundingClientRect(); return m.top >= 0 && go.bottom <= innerHeight; });
check(fits, 'the choice fits the window with its button visible');
await page.click('#modal [data-act="site-thicket"]');
await page.click('#modal [data-act="remember"]');
check((await picked()).on === 'The thicket' && (await picked()).hard, 'a place is picked with a click, and so is the harder world', JSON.stringify(await picked()));
await page.screenshot({ path: `${SHOTS}ui-sites.png` });
await page.click('#modal [data-act="go"]');
await wait(200);
// Who lands: four of eight.
const crewNow = () => app(() => ({ on: [...document.querySelectorAll('#modal .site.on b')].map((x) => x.textContent.split(' ')[0]).join(), say: document.querySelector('#modal .crew-say').textContent, without: document.querySelector('#modal .without').innerText, go: !document.querySelector('#modal [data-act="go"]').disabled }));
check((await page.$$('#modal .site')).length === 8 && (await crewNow()).on === 'Ines,Tomas,Samira,Paul' && (await crewNow()).go && !(await crewNow()).without, 'eight to choose from, the first four picked', JSON.stringify(await crewNow()));
await page.click('#modal [data-act="crew-brandt"]');
check((await crewNow()).on === 'Ines,Tomas,Samira,Paul' && /Four is all/.test((await crewNow()).say), 'a fifth does not fit, and it says so', JSON.stringify(await crewNow()));
for (const id of ['haddad', 'lindqvist', 'moreau']) await page.click(`#modal [data-act="crew-${id}"]`);
check(!(await crewNow()).go && /3 more/.test((await crewNow()).say), 'one alone cannot land', JSON.stringify(await crewNow()));
await app(() => { window.foothold.pad.active = true; });
await press(13);
check(await page.$eval('#modal .padfocus', (b) => b.dataset.act).catch(() => '') !== '', 'the gamepad has a hold on the crew');
await app(() => { const a = window.foothold; a.pad.active = a.padSeen = false; document.querySelectorAll('.padfocus').forEach((x) => x.classList.remove('padfocus')); });
for (const id of ['rahimi', 'watanabe', 'abrams']) await page.click(`#modal [data-act="crew-${id}"]`);
check((await crewNow()).on === 'Ines,Noor,Kenji,Leah' && /No engineer/.test((await crewNow()).without) && /No xenobiologist/.test((await crewNow()).without), 'the other way round, and it says what they will go without', JSON.stringify(await crewNow()));
const fits2 = await app(() => { const m = document.querySelector('#modal .mbox').getBoundingClientRect(); const go = document.querySelector('#modal [data-act="go"]').getBoundingClientRect(); return m.top >= 0 && go.bottom <= innerHeight; });
check(fits2, 'the crew fits the window with its button visible');
await page.screenshot({ path: `${SHOTS}ui-crew.png` });
await page.click('#modal [data-act="go"]');
await wait(500);
check(await app(() => window.foothold.c.colonists.map((x) => x.role).join()) === 'rifleman,pathfinder,medic,signaller', 'those four are the colony');
const landed = await app(() => { const c = window.foothold.c; return { site: c.site, grown: c.adaptations.length, known: window.foothold.known.size, first: document.getElementById('objective').textContent, mode: window.foothold.mode }; });
check(landed.mode === 'build' && landed.site === 'thicket' && landed.grown === 2 && landed.known === 2 && /path/.test(landed.first), 'the campaign begins there, with two answers grown and known', JSON.stringify(landed));
await page.screenshot({ path: `${SHOTS}ui-thicket.png` });
await page.reload();
await page.waitForSelector('#modal [data-act="continue"]');
check(/The thicket/.test(await text('#modal')), 'the saved campaign says where it is', (await text('#modal')).match(/Saved campaign.{0,60}/)?.[0]);
await page.click('#modal [data-act="begin"]');
await wait(200);
check(/Landed here before/.test(await text('#modal')) && /will be replaced/.test(await text('#modal')), 'a new landing asks where, says what is known of each place, and warns about the saved campaign');
await page.click('#modal [data-act="site-island"]');
await page.click('#modal [data-act="go"]');
await wait(200);
check((await crewNow()).on === 'Ines,Noor,Kenji,Leah', 'the crew from last time is picked already', JSON.stringify(await crewNow()));
await page.click('#modal [data-act="crew-okafor"]');
await page.click('#modal [data-act="crew-brandt"]');
await page.click('#modal [data-act="go"]');
await wait(300);
check(await app(() => window.foothold.c.site === 'island' && window.foothold.c.adaptations.length === 0), 'the river island, and a world that does not remember');
// The beacon's dialog says where the Hill would come from.
await app(() => {
  const a = window.foothold;
  const c = a.c;
  while (c.history.length < 5) c.history.push({ attack: c.history.length + 1, outcome: 'held', intent: { kind: 'colonists', reason: '' }, kills: 0, creatures: 0, downed: [], died: [], newScars: [], adaptation: null });
  c.attack = 6;
  a.tool = 'drop:beacon';
  a.clickBuild({ x: 21, y: 21 });
});
await wait(200);
check(/Walking Hill comes from the .+ starts \d+ tiles away/.test(await text('#modal')), 'dropping the beacon: the dialog says where the Hill would come from, and how far away it starts', (await text('#modal')).slice(0, 330));

// What only they can do, with the mouse: a snare, a dressing, an order, and a shot that throws.
await app(async () => {
  const a = window.foothold;
  const C = await import('/src/sim/combat.ts');
  const K = await import('/src/sim/campaign.ts');
  const c = a.c;
  a.closeModal();
  a.tool = null;
  c.history = [];
  c.attack = 1;
  K.finishBuildPhase(c);
  C.startBattle(c);
  C.beginBattle(c);
  for (let y = 12; y < 22; y++) for (let x = 17; x < 30; x++) { const t = c.map.tiles[y * c.map.w + x]; if (!t.buildingId) Object.assign(t, { structure: null, growth: false, elevation: 0, base: 'ground' }); }
  const at = { brandt: [20, 19], rahimi: [22, 18], watanabe: [24, 18], abrams: [26, 18] };
  for (const u of c.battle.units) u.pos = { x: at[u.colonistId][0], y: at[u.colonistId][1] };
  Object.assign(c.battle.creatures[0], { arrived: true, hp: 20, maxHp: 20, pos: { x: 20, y: 17 } });
  c.colonists.find((x) => x.id === 'rahimi').hp = 1;
  c.colonists.find((x) => x.id === 'abrams').hp = 1;
  a.mode = 'battle';
  a.scene.buildTerrain(c);
  a.scene.sync(c);
  a.scene.focus({ x: 23, y: 17 });
  a.select('rahimi');
  a.renderAll();
});
await wait(300);
const use = async (name, x, y) => {
  const n = await app((name) => window.foothold.abilities().findIndex((q) => q.name === name) + 1, name);
  await page.keyboard.press(String(n));
  await wait(150);
  if (x === undefined) return;
  const p = await app(([x, y]) => { const a = window.foothold; const q = a.scene.screenOf(a.c, { x, y }); return { x: q.x, y: q.y }; }, [x, y]);
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y);
  await wait(300);
  await settle();
};
const fight = () => app(() => { const c = window.foothold.c; const b = c.battle; return { snares: (b.snares ?? []).map((s) => `${s.at.x},${s.at.y}`).join(' '), hp: Object.fromEntries(c.colonists.map((x) => [x.id, x.hp])), actions: Object.fromEntries(b.units.map((u) => [u.colonistId, u.actions])), sel: window.foothold.selected, aim: window.foothold.aim.kind }; });
await use('Snare', 23, 19);
check((await fight()).snares === '23,19' && (await fight()).aim === 'move', 'a snare is laid with a key and a click', JSON.stringify(await fight()));
await app(() => window.foothold.select('watanabe'));
await app(() => (window.foothold.c.battle.units.find((u) => u.colonistId === 'rahimi').pos = { x: 23, y: 18 }, window.foothold.scene.sync(window.foothold.c)));
await use('Dressing');
await wait(300);
await settle();
check((await fight()).hp.rahimi === 4, 'with only one person in reach the dressing needs no click on the map', JSON.stringify(await fight()));
await app(() => { const a = window.foothold; const u = a.c.battle.units.find((x) => x.colonistId === 'brandt'); u.actions = 0; u.shot = true; a.select('abrams'); });
await use('Order', 20, 19);
check((await fight()).actions.brandt === 1 && (await fight()).actions.abrams === 0 && (await fight()).sel === 'brandt', 'an order: one more action, and whoever got it is next', JSON.stringify(await fight()));
await app(() => window.foothold.openTarget(window.foothold.c.battle.creatures[0].id));
await wait(200);
check(/throws it back/.test(await text('#targetpanel')), 'the shotgun says what it does up close', (await text('#targetpanel')).slice(0, 160));
await page.screenshot({ path: `${SHOTS}ui-push.png` });

check(errors.length === 0, 'no console errors', errors.slice(0, 3).join(' | '));
await browser.close();
await server.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall UI checks passed');
process.exit(failed ? 1 : 0);
