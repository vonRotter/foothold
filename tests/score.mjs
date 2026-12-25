// Listens to the music and the weather (src/ui/score.ts): each mood is played into an offline audio
// context, and what comes out is measured. Then the game itself: that the music follows what happens,
// and that the setting turns it off. Starts its own Vite server, like tests/ui.mjs.
//   node tests/score.mjs            (WAV=/some/folder also writes what was heard)
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'error', server: { port: 0, host: '127.0.0.1', hmr: false, watch: null } });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/opt/pw-browsers/chromium',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 1000, height: 640 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
let failed = 0;
const check = (ok, what, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${extra ? `  (${extra})` : ''}`);
  if (!ok) failed++;
};
await page.goto(`${base}?quality=low&models=0&instant=1`);

const hear = (mood, secs = 24) =>
  page.evaluate(
    async ([mood, secs, wav]) => {
      const { Score, CALM } = await import('/src/ui/score.ts');
      const rate = 22050;
      const ctx = new OfflineAudioContext(1, rate * secs, rate);
      const out = ctx.createGain();
      out.connect(ctx.destination);
      let seed = 11;
      const score = new Score(ctx, out, () => ((seed = (seed * 16807) % 2147483647) / 2147483647));
      score.mood = { ...CALM, ...mood };
      score.advance(0.7);
      for (let t = 0.25; t < secs; t += 0.25) void ctx.suspend(t).then(() => (score.advance(t + 0.7), ctx.resume()));
      const d = (await ctx.startRendering()).getChannelData(0);
      let peak = 0;
      let sum = 0;
      let bad = 0;
      const from = rate * 6;
      for (let i = 0; i < d.length; i++) {
        if (!Number.isFinite(d[i])) bad++;
        peak = Math.max(peak, Math.abs(d[i]));
        if (i > from) sum += d[i] * d[i];
      }
      // how many clear beats a second: rises in loudness below 120 Hz (a crude low-pass)
      let y = 0;
      let bytes = null;
      let low = 0;
      let high = 0;
      for (let i = from; i < d.length; i++) {
        y += (d[i] - y) * 0.034;
        low += y * y;
        high += (d[i] - y) ** 2;
      }
      if (wav) {
        const v = new Int16Array(d.length);
        for (let i = 0; i < d.length; i++) v[i] = Math.max(-1, Math.min(1, d[i])) * 32767;
        bytes = Array.from(new Uint8Array(v.buffer));
      }
      return { peak, rms: Math.sqrt(sum / (d.length - from)), bad, low: low / (low + high), made: { ...score.made }, bytes };
    },
    [mood, secs, !!process.env.WAV],
  );
const save = (name, r) => {
  if (!process.env.WAV || !r.bytes) return;
  const body = Buffer.from(r.bytes);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + body.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(22050, 24); h.writeUInt32LE(44100, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(body.length, 40);
  writeFileSync(`${process.env.WAV}/${name}.wav`, Buffer.concat([h, body]));
};
const say = (r) => `peak ${r.peak.toFixed(2)}, level ${r.rms.toFixed(3)}, ${JSON.stringify(r.made)}`;

// (nothing to look at meanwhile: without this the drawing slows the listening down)
const draw = (on) => page.evaluate((on) => {
  const s = window.foothold.scene;
  s.renderer.setAnimationLoop(on ? () => s.frame() : null);
}, on);
await draw(false);

console.log('• each mood');
const MOODS = {
  title: { scene: 'title' },
  build: { scene: 'build' },
  deploy: { scene: 'deploy', sky: 'rain' },
  'battle, nothing near': { scene: 'battle', sky: 'night', danger: 0 },
  'battle, some': { scene: 'battle', sky: 'rain', danger: 0.4 },
  'battle, many': { scene: 'battle', sky: 'dust', danger: 1 },
  'the world moves': { scene: 'battle', sky: 'haze', danger: 1, world: true },
  'the Hill, someone down': { scene: 'battle', sky: 'storm', danger: 1, world: true, hill: true, grief: true },
  won: { scene: 'won' },
  lost: { scene: 'lost', sky: 'storm' },
};
const got = {};
for (const [name, m] of Object.entries(MOODS)) {
  const r = (got[name] = await hear(m));
  save(name.replace(/\W+/g, '-'), r);
  check(r.bad === 0 && r.peak < 0.9 && r.rms > 0.008, `${name}: is heard, and does not clip`, say(r));
}
const per = (n, k) => got[n].made[k] ?? 0;
check(per('build', 'thump') === 0 && per('build', 'voice') > 3, 'the colony has a voice and no pulse');
check(per('battle, nothing near', 'voice') === 0 && per('battle, nothing near', 'thump') > 1, 'a mission has a pulse and no voice');
check(per('battle, some', 'thump') > per('battle, nothing near', 'thump') && per('battle, many', 'thump') > per('battle, some', 'thump') * 1.5, 'the pulse gathers as more of them come close', ['battle, nothing near', 'battle, some', 'battle, many'].map((n) => per(n, 'thump')).join(', '));
check(per('the world moves', 'tick') > per('battle, many', 'tick') * 2, 'and it runs while the world moves');
check(got['the Hill, someone down'].low > got['battle, many'].low, 'the Hill is felt from below', `${got['the Hill, someone down'].low.toFixed(2)} against ${got['battle, many'].low.toFixed(2)}`);
check(per('the Hill, someone down', 'grief') > 0 && per('battle, many', 'grief') === 0, 'a thin high note while someone is down');
check(per('the Hill, someone down', 'thunder') > 0 && per('deploy', 'drop') > 10 && per('battle, nothing near', 'chirp') > 3, 'thunder in the storm, drops in the rain, small voices at night');

await draw(true);
console.log('• in the game');
await page.mouse.click(500, 6);
await page.waitForTimeout(900);
const now = () => page.evaluate(async () => (await import('/src/ui/music.ts')).playing());
let p = await now();
check(p?.mood.scene === 'title' && p.made.chord > 0 && p.gain > 0.1, 'it starts with the first click', JSON.stringify(p));
const mood = (fn) => page.evaluate(async (f) => {
  const { moodOf } = await import('/src/ui/score.ts');
  const a = window.foothold;
  new Function('a', f)(a);
  return moodOf(a.c, a.mode, a.scene.weather, a.busy);
}, fn);
await page.evaluate(() => {
  const a = window.foothold;
  a.closeModal();
  a.enterBuild();
});
let m = await mood('');
check(m.scene === 'build' && m.sky === 'morning', 'building', JSON.stringify(m));
await page.evaluate(() => window.foothold.settings.speed = 'instant');
await page.getByRole('button', { name: /NEXT MISSION/i }).click();
await page.waitForTimeout(400);
await page.getByRole('button', { name: /^Deploy$/ }).click();
await page.waitForTimeout(300);
m = await mood('');
check(m.scene === 'deploy' && m.danger === 0, 'placing the squad', JSON.stringify(m));
await page.getByRole('button', { name: /START MISSION/i }).click();
await page.waitForFunction(() => window.foothold.mode === 'battle' && !window.foothold.busy);
const far = await mood('');
const close = await mood('const b = a.c.battle; b.creatures.filter((k) => k.alive).forEach((k, i) => { k.pos = { x: b.units[0].pos.x + 2, y: b.units[0].pos.y + (i % 5) - 2 }; });');
check(far.scene === 'battle' && far.danger > 0 && close.danger > far.danger + 0.3, 'creatures close by are more danger than the same ones far away', `${far.danger.toFixed(2)} and ${close.danger.toFixed(2)}`);
check(!far.grief && (await mood('a.c.battle.units[0].downed = true;')).grief, 'someone down is heard');
await page.evaluate(async () => (await import('/src/ui/music.ts')).setMusic(0));
await page.waitForTimeout(2500);
p = await now();
check(p.gain < 0.01, 'the setting turns it off', p.gain.toFixed(4));
check(errors.length === 0, 'no errors', errors.slice(0, 3).join(' | '));
await browser.close();
await server.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall sound checks passed');
process.exit(failed ? 1 : 0);
