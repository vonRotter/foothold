import {
  JOB_LABEL,
  buildBlocked,
  buildPointsLeft,
  buildPointsTotal,
  campaignOver,
  canDrop,
  canTrain,
  clearGrowth,
  concludeAttack,
  dropBuilding,
  finishBuildPhase,
  jobTakesBack,
  material,
  newCampaign,
  notEnoughStores,
  placeWall,
  placementsPhrase,
  pointsOf,
  pointsUsedBy,
  repairBuilding,
  reportAvailable,
  scarToHeal,
  setJob,
  takeBackMessage,
  undoAt,
  undoLast,
  beaconDue,
  learn,
  notReady,
  workshopStaffed,
} from '../sim/campaign';
import {
  areaTiles,
  beginBattle,
  blockerName,
  buildingName,
  canDeployAt,
  canStabilize,
  canTarget,
  canThrow,
  colonistMoveOpts,
  giveOrder,
  kitsLeft,
  laySnare,
  mend,
  mendProblem,
  mendTargets,
  orderProblem,
  pushFrom,
  snareProblem,
  snaresLeft,
  snareTiles,
  startingKits,
  startingSnares,
  stepNoise,
  deploy,
  endTurn,
  fire,
  liveCreatures,
  moveProblem,
  moveRange,
  moveUnit,
  nestFires,
  nextWave,
  overwatch,
  podAt,
  predictFirstWave,
  shotBreakdown,
  stabilize,
  startBattle,
  targetProblem,
  throwArea,
  unitStats,
  NEST_ID,
  bodyTiles,
  burnNest,
  burnProblem,
  hasPerk,
  digsFor,
  hears,
  hillDanger,
  comingRun,
  cutLane,
  firstRuns,
  lureLane,
  raiseWall,
  runBlocked,
  runHits,
  runLanes,
  shout,
  shoutProblem,
  shoutTurns,
  wallProblem,
  wallTiles,
  draggedAlone,
  inCloud,
  isAlone,
  sporeDamage,
  kneelAt,
  missionGoal,
  nestTiles,
  patchBuilding,
  patchProblem,
  plated,
  shelled,
  pointOut,
  pointProblem,
  standsTall,
  weaponRange,
  waveRevealed,
  waveSchedule,
  beaconOf,
  board,
  boardProblem,
  carry,
  carryProblem,
  carrySpots,
  comingBites,
  hillRace,
  loads,
  nestHeat,
  raceIfCarried,
  reachesNest,
  turnBack,
  turnBackProblem,
  type BattleEvent,
  type Coming,
  type Load,
} from '../sim/combat';
import { turningPoint } from '../sim/lesson';
import { ADAPTATIONS, BUILDINGS, CARRY_DELAY, CARRY_SPEED, CARRY_WEAR, COSTS, CREW_SIZE, DROPPABLE, FIRST_CREW, HEARING, KIT_HP, KIT_THROW, LAST_DROP, ORDER_RANGE, PARTS, PART_ORDER, PATCH_USES, PERKS, PUSH, REPAIR_HP, ROLES, ROSTER, RUN_DAMAGE, SCARS, SHIP_DELAY, SHOUT_TILES, SPECIES, WEAPONS, missionDef, partEffect } from '../sim/data';
import { CENTER, COLONY_RADIUS, adjacent, coverAgainst, inColony, samePos, sightBlocker, tileAt, touchesBuilding } from '../sim/map';
import { DARES, dareState, daresFor, rewardText, takeDare } from '../sim/dares';
import { chooseIntent, dissectionReport, nestSite } from '../sim/mind';
import { canStand, pathTo, reach } from '../sim/path';
import type { AdaptationId, AttackSummary, BodyPart, Building, BuildingKind, Campaign, Creature, DareId, Goal, Job, PerkId, RoleId, SiteId, SpeciesId, Vec, WeaponId } from '../sim/types';
import { SITES, SITE_ORDER, siteOf } from '../sim/sites';
import { describeSave, deserialize, serialize, type SaveFile } from '../sim/save';
import { Scene3D, type OverlaySpec, type Sign } from '../render/scene';
import { icon } from './icons';
import { drawPortrait } from './portrait';
import { saveSettings, type Settings } from './settings';
import { couch, profileKey } from '../couch';
import { doneIn, tellIsland } from '../island';
import { logLanding, logWin, readLog } from './logbook';
import { drawSite } from './sitemap';
import { conduct, setMusic } from './music';
import { moodOf } from './score';
import { setVolume, sfx, unlockAudio } from './sound';
import { Pad, type PadButton } from './pad';

type Mode = 'title' | 'build' | 'deploy' | 'battle' | 'aftermath' | 'ending';
type Aim = { kind: 'move' } | { kind: 'point' } | { kind: 'wall' } | { kind: 'snare' } | { kind: 'mend' } | { kind: 'order' } | { kind: 'shout' } | { kind: 'carry'; load: Load } | { kind: 'aim'; weapon: WeaponId } | { kind: 'throw'; weapon: WeaponId };
type Tool = 'lowwall' | 'wall' | 'clear' | 'repair' | `drop:${BuildingKind}`;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function lowerFirst(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1);
}

/** "2 grazers", "1 Walking Hill". */
function counted(species: SpeciesId, n: number): string {
  const name = species === 'hill' ? SPECIES.hill.name : SPECIES[species].name.toLowerCase();
  return `${n} ${name}${n > 1 ? 's' : ''}`;
}

/** "a, b, and c". */
function andList(xs: string[]): string {
  return xs.length < 3 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')}, and ${xs[xs.length - 1]}`;
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
}

// The campaign save is per Couch Party Island profile when opened from its solo island (see couch.ts).
const SAVE_KEY = profileKey('foothold.save');

/** Browser storage can be missing or blocked (private windows, previews); never let that break the game. */
function readSave(): SaveFile | null {
  try {
    return deserialize(localStorage.getItem(SAVE_KEY));
  } catch {
    return null;
  }
}

const ZONE = { x0: CENTER.x - COLONY_RADIUS, y0: CENTER.y - COLONY_RADIUS, x1: CENTER.x + COLONY_RADIUS, y1: CENTER.y + COLONY_RADIUS };

/** A run a Thornback is about to make, or will be lined up for in a turn. */
interface Threat {
  at: Vec;
  from?: Vec;
  /** Up to the building, or to the first wall in the way. */
  lane: Vec[];
  /** The player's turns until it runs: 1 is when this turn ends. */
  turns: number;
  hits: Building | null;
  stops: Vec | null;
}

export class App {
  c!: Campaign;
  scene: Scene3D;
  mode: Mode = 'title';

  // Battle state.
  selected: string | null = null;
  aim: Aim = { kind: 'move' };
  target: string | null = null;
  targetWeapon: WeaponId | null = null;
  hoverPart: BodyPart = 'torso';
  hover: Vec | null = null;
  busy = false;
  /** Adaptations the player has learned about, from reports or from seeing them in battle. */
  known = new Set<AdaptationId>();

  // Build state.
  tool: Tool | null = null;
  painting: 'add' | 'remove' | null = null;
  lastPainted: string | null = null;

  lastSummary: AttackSummary | null = null;
  /** Buildings gnawed during the last enemy phase, for the warning line. */
  private gnawed = new Set<string>();
  /** End-turn presses the player has confirmed with colonists still able to act. */
  private endTurnConfirms = 0;
  private endTurnArmed = false;
  /** The first wave's approach as last shown in the build phase, to say when building changes it. */
  private predicted: string | null = null;
  logOpen = false;
  /** The runs shown on the map, worked out once each time the picture is drawn. */
  private threats: Threat[] = [];
  /** Who will be bitten when this turn ends, worked out at the same moment. */
  private bites: Coming[] = [];

  settings: Settings;

  // Pointer and gamepad.
  /** Last pointer position over the map, so hover and tooltip can follow a moving camera. */
  private pointer: { x: number; y: number } | null = null;
  pad: Pad;
  /** The gamepad's tile cursor; while it is in use it stands in for the mouse. */
  padCursor: Vec | null = null;
  /** Ability (battle) highlighted on the bar for the gamepad's D-pad. */
  padAbility = 0;

  constructor(settings: Settings) {
    this.settings = settings;
    this.scene = new Scene3D($('viewport'), { lowQuality: settings.quality === 'low' });
    this.applySpeed();
    setVolume(settings.volume);
    setMusic(settings.music);
    conduct(() => moodOf(this.c, this.mode, this.scene.weather, this.busy));
    // Browsers only allow sound after the player has pressed something.
    for (const ev of ['pointerdown', 'keydown'] as const) window.addEventListener(ev, () => unlockAudio(), { capture: true });
    // Any HUD button makes a small click.
    document.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement)?.closest?.('button');
      if (b && !b.disabled) sfx('click');
    }, { capture: true });
    this.scene.onCameraMove = () => this.followCamera();
    this.scene.labelAvoid = () =>
      [...document.querySelectorAll('#feed div:not(.fade), #objective, #jobs:not([hidden]), #intel:not([hidden]), #hint:not([hidden]), #squad:not([hidden])')].map((d) => {
        const r = d.getBoundingClientRect();
        return { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom };
      });
    // A message stays until the player does something else (or about six seconds pass).
    for (const ev of ['keydown', 'pointerdown'] as const) {
      window.addEventListener(ev, () => {
        if (performance.now() - this.toastAt > 300) $('toast').hidden = true;
      }, { capture: true });
    }
    this.pad = new Pad({
      cursor: (dx, dy) => this.padMove(dx, dy),
      pan: (r, f) => this.scene.nudge(r * 14, f * 14),
      button: (b) => this.padButton(b),
    });
    const canvas = this.scene.domElement;
    canvas.addEventListener('pointermove', (e) => this.onPointerMove(e));
    canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    window.addEventListener('pointerup', () => {
      this.painting = null;
      this.lastPainted = null;
    });
    canvas.addEventListener('click', (e) => this.onClick(e));
    // Right-click without dragging: move there (and drop any aiming), as in many tactics games.
    let rdown: { x: number; y: number } | null = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button === 2) rdown = { x: e.clientX, y: e.clientY };
    });
    canvas.addEventListener('pointerup', (e) => {
      if (e.button !== 2 || !rdown) return;
      const moved = Math.hypot(e.clientX - rdown.x, e.clientY - rdown.y);
      rdown = null;
      if (moved < 6) this.onRightClick(e);
    });
    canvas.addEventListener('pointerleave', () => {
      this.pointer = null;
      if (this.padCursor) return;
      this.hover = null;
      $('tooltip').hidden = true;
      this.updateOverlay();
    });
    window.addEventListener('keydown', (e) => this.onKey(e));
    $('logbtn').innerHTML = icon('log', 18);
    $('logbtn').onclick = () => this.toggleLog();
    $('helpbtn').textContent = '?';
    $('helpbtn').onclick = () => this.showHelp();
    $('setbtn').innerHTML = icon('settings', 18);
    $('setbtn').onclick = () => this.showSettings();
  }

  private applySpeed() {
    this.scene.instant = this.settings.speed === 'instant';
    this.scene.speed = this.settings.speed === 'fast' ? 2.5 : 1;
  }

  showSettings() {
    if (!$('modal').hidden) return;
    const s = this.settings;
    const opt = (v: string, label: string, cur: string) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${label}</option>`;
    this.modal(`
      <div class="kicker">Settings</div>
      <h2>Settings</h2>
      <div class="settings">
        <label for="set-speed">Animation</label>
        <select id="set-speed">${opt('normal', 'Normal', s.speed)}${opt('fast', 'Fast enemy turns (2.5×)', s.speed)}${opt('instant', 'Instant: no animation', s.speed)}</select>
        <label for="set-help">Help in battle</label>
        <select id="set-help">${opt('off', 'Off: the game as it is meant', s.help ? 'on' : 'off')}${opt('on', 'On: easier shots, more time to save the downed', s.help ? 'on' : 'off')}</select>
        <label for="set-quality">Graphics</label>
        <select id="set-quality">${opt('high', 'High: shadows and smoothing', s.quality)}${opt('low', 'Low: for slow computers', s.quality)}</select>
        <label for="set-models">Models</label>
        <select id="set-models">${opt('on', 'Kenney models', s.models ? 'on' : 'off')}${opt('off', 'Simple shapes only', s.models ? 'on' : 'off')}</select>
        <label for="set-volume">Sound</label>
        <select id="set-volume">${[['0', 'Off'], ['0.35', 'Quiet'], ['0.7', 'Normal'], ['1', 'Loud']].map(([v, l]) => `<option value="${v}" ${Math.abs(Number(v) - s.volume) < 0.01 ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <label for="set-music">Music and weather</label>
        <select id="set-music">${[['0', 'Off'], ['0.3', 'Quiet'], ['0.6', 'Normal'], ['1', 'Loud']].map(([v, l]) => `<option value="${v}" ${Math.abs(Number(v) - s.music) < 0.01 ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <div class="note">Help gives every colonist +15 to hit, and a downed colonist two more turns. The creatures stay the same. Switch it whenever you like.</div>
        <div class="note">Graphics and models apply after a reload. The campaign is saved first, so nothing is lost.</div>
      </div>
      <div class="actions"><button class="btn" data-act="title">Back to title</button><button class="btn" data-act="cancel">Cancel</button><button class="btn primary" data-act="apply">Apply</button></div>
    `, {
      cancel: () => this.closeModal(),
      title: () => {
        this.autosave();
        this.closeModal();
        location.reload();
      },
      apply: () => {
        const next: Settings = {
          speed: ($('set-speed') as HTMLSelectElement).value as Settings['speed'],
          quality: ($('set-quality') as HTMLSelectElement).value as Settings['quality'],
          models: ($('set-models') as HTMLSelectElement).value === 'on',
          help: ($('set-help') as HTMLSelectElement).value === 'on',
          volume: Number(($('set-volume') as HTMLSelectElement).value),
          music: Number(($('set-music') as HTMLSelectElement).value),
        };
        const reload = next.quality !== s.quality || next.models !== s.models;
        this.settings = next;
        if (this.c) this.c.help = next.help;
        saveSettings(next);
        this.applySpeed();
        setVolume(next.volume);
        setMusic(next.music);
        this.closeModal();
        this.renderAll();
        if (reload) {
          this.autosave();
          location.reload();
        }
      },
    });
  }

  start(seed: number) {
    this.lay(seed, 'valley', false);
    this.showTitle();
  }

  /** Set out a new campaign on a landing site, behind the title. */
  private lay(seed: number, site: SiteId, remembers: boolean, crew = FIRST_CREW) {
    this.c = newCampaign(seed, site, remembers, crew);
    this.c.help = this.settings.help;
    this.known.clear();
    this.mode = 'title';
    this.tool = null;
    this.scene.clearUnits();
    this.scene.setSky('morning');
    this.scene.buildTerrain(this.c);
    this.scene.focus({ x: 24, y: 26 });
    $('log-lines').innerHTML = '';
    $('feed').innerHTML = '';
    // What a world that remembers has grown is known from the start: the player remembers too.
    for (const a of this.c.adaptations) this.known.add(a.id);
    this.renderAll();
  }

  // ---------------------------------------------------------------- flow

  showTitle() {
    const saved = readSave();
    /** Someone who has landed before is asked where; the first time, the valley is the place. */
    const been = Object.keys(readLog().sites).length > 0;
    if (saved) tellIsland(doneIn(saved.campaign)); // what an earlier save shows
    const crew = this.c.colonists.map((col) => `<div class="crew-member"><canvas data-portrait="${col.id}"></canvas><b>${esc(col.name.split(' ')[0])}</b><span>${ROLES[col.role].name}</span></div>`).join('');
    this.modal(`
      <h1>FOOTHOLD</h1>
      <p class="lede">Four colonists have landed on a world that wants them gone. A ship is coming for them, but not soon. Last six missions, and light the beacon that brings it down.</p>
      <div class="crew">${crew}</div>
      <p>The creatures fight in turns, like you. Each mission brings a new kind, and each kind has a weakness. And the world remembers how you beat it: what works now may not work next time.</p>
      ${saved ? `<p class="muted">Saved campaign: ${esc(describeSave(saved))}</p>` : ''}
      <div class="actions">${this.islandChoice()}${saved ? '<button class="btn" data-act="begin">New landing</button><button class="btn primary big" data-act="continue">Continue</button>' : `${been ? '' : '<button class="btn" data-act="sites">Other places to land</button>'}<button class="btn primary big" data-act="begin">Land</button>`}</div>
      <p class="credits"><b>?</b> top right: how to play · Models by Kenney (www.kenney.nl), CC0 · three.js (MIT) · Full credits in CREDITS.md · Seed ${this.c.seed}</p>
    `, {
      begin: () => {
        if (saved || been) return this.showSites('valley', false, saved);
        logLanding('valley');
        this.enterBuild();
      },
      sites: () => this.showSites('valley', false, saved),
      continue: () => saved && this.restore(saved),
    });
    $('modal').querySelectorAll<HTMLCanvasElement>('canvas[data-portrait]').forEach((cv) => drawPortrait(cv, this.c.colonists.find((x) => x.id === cv.dataset.portrait)!));
  }

  /** Where to land: three places, each played differently, and whether the world remembers. */
  private showSites(site: SiteId, remembers: boolean, saved: SaveFile | null) {
    const log = readLog().sites;
    const again = (s: SiteId, r: boolean, act: string) => () => {
      sfx('cursor');
      const top = $('modal').querySelector('.mbox')?.scrollTop ?? 0;
      this.showSites(s, r, saved);
      this.keepPlace(act, top);
    };
    const been = (id: SiteId) => {
      const r = log[id];
      if (!r) return '';
      if (!r.won) return 'Landed here before.';
      return `The ship came${r.won > 1 ? ` ${r.won} times` : ''}${r.hard ? ', even when the world remembered' : ''}.${r.dares ? ` Most dares kept: ${r.dares}.` : ''}`;
    };
    this.modal(`
      <h2>Where do you land?</h2>
      ${saved ? `<p class="muted">Your saved campaign (${esc(describeSave(saved))}) will be replaced as soon as the new one saves.</p>` : ''}
      <div class="sites">${SITE_ORDER.map((id) => {
        const s = SITES[id];
        return `<button class="site${site === id ? ' on' : ''}" aria-pressed="${site === id}" data-act="site-${id}"><canvas data-site="${id}"></canvas><b>${esc(s.name)}</b><span>${esc(s.blurb)}</span><span class="plays">${esc(s.plays)}</span>${been(id) ? `<em>${esc(been(id))}</em>` : ''}</button>`;
      }).join('')}</div>
      <button class="dare wide${remembers ? ' on' : ''}" aria-pressed="${remembers}" data-act="remember"><b>The world remembers</b><span>Harder. It has met people before: two of its answers to how you fight are there from the first mission.</span></button>
      <div class="actions"><button class="btn" data-act="back">Back</button><button class="btn primary" data-act="go">Choose the crew</button></div>
    `, {
      ...Object.fromEntries(SITE_ORDER.map((id) => [`site-${id}`, again(id, remembers, `site-${id}`)])),
      remember: again(site, !remembers, 'remember'),
      back: () => this.showTitle(),
      go: () => this.showCrew(site, remembers, readLog().crew ?? FIRST_CREW, saved),
    }, 'sitebox');
    $('modal').querySelectorAll<HTMLCanvasElement>('canvas[data-site]').forEach((cv) => drawSite(cv, cv.dataset.site as SiteId));
  }

  /** Who lands: four of the eight on the ship, each with something only they can do. */
  private showCrew(site: SiteId, remembers: boolean, crew: string[], saved: SaveFile | null) {
    const home = readLog().home;
    const four = crew.length === CREW_SIZE;
    const roles = new Set(crew.map((id) => ROSTER.find((r) => r.id === id)!.role));
    // What a crew goes without, said before they land and not after.
    const without = [
      crew.filter((id) => ROLES[ROSTER.find((r) => r.id === id)!.role].combat).length < 2 && 'Most of them are not trained to fight. This will be hard.',
      !roles.has('engineer') && 'No engineer: no full walls, and fewer build points.',
      !roles.has('xenobiologist') && 'No xenobiologist: no report on what the world will grow next.',
      !roles.has('engineer') && !roles.has('rifleman') && 'No flamer and no grenades: a nest has to be burned by hand.',
    ].filter((x): x is string => !!x);
    const faces = newCampaign(this.c.seed, site, false, ROSTER.map((r) => r.id)).colonists;
    const toggle = (id: string) => () => {
      const top = $('modal').querySelector('.mbox')?.scrollTop ?? 0;
      if (!crew.includes(id) && four) {
        sfx('deny');
        const say = $('modal').querySelector('.crew-say')!;
        say.classList.add('warn');
        say.textContent = 'Four is all the lander holds. Click one of the four to let them stay, then pick again.';
        return;
      }
      sfx('cursor');
      this.showCrew(site, remembers, crew.includes(id) ? crew.filter((x) => x !== id) : [...crew, id], saved);
      this.keepPlace(`crew-${id}`, top);
    };
    this.modal(`
      <h2>Who lands?</h2>
      <p class="crew-say">${four ? 'These four. The others stay on the ship.' : `Choose ${CREW_SIZE - crew.length} more.`}</p>
      <div class="crewpick">${ROSTER.map((r) => {
        const on = crew.includes(r.id);
        const d = ROLES[r.role];
        const n = home[r.id] ?? 0;
        return `<button class="site${on ? ' on' : ''}" aria-pressed="${on}" data-act="crew-${r.id}"><canvas data-portrait="${r.id}"></canvas><span class="who"><b>${esc(r.name)}</b><i>${d.name}</i></span><span>${esc(d.blurb)}</span><span class="plays">${d.hp} health · ${d.weapons.filter((w) => w !== 'knife').map((w) => WEAPONS[w].name.toLowerCase()).join(', ')}</span>${n ? `<em>Home ${n === 1 ? 'once' : `${n} times`}.</em>` : ''}</button>`;
      }).join('')}</div>
      <p class="without">${four ? without.map(esc).join('<br>') : ''}</p>
      <div class="actions"><button class="btn" data-act="back">Back</button><button class="btn primary" data-act="go"${four ? '' : ' disabled'}>Land</button></div>
    `, {
      ...Object.fromEntries(ROSTER.map((r) => [`crew-${r.id}`, toggle(r.id)])),
      back: () => this.showSites(site, remembers, saved),
      go: () => {
        if (!four) return;
        this.lay(this.c.seed, site, remembers, crew);
        logLanding(site, crew);
        this.enterBuild();
      },
    }, 'sitebox');
    $('modal').querySelectorAll<HTMLCanvasElement>('canvas[data-portrait]').forEach((cv) => drawPortrait(cv, faces.find((x) => x.id === cv.dataset.portrait)!));
  }

  /** After a dialog has been drawn anew because something in it was picked: the same scroll, and the same button in hand. */
  private keepPlace(act: string, top: number) {
    const box = $('modal').querySelector<HTMLElement>('.mbox')!;
    box.scrollTop = top;
    const el = box.querySelector<HTMLElement>(`[data-act="${act}"]`);
    el?.focus({ preventScroll: true });
    if (!this.pad.active) return;
    box.querySelectorAll('.padfocus').forEach((x) => x.classList.remove('padfocus'));
    el?.classList.add('padfocus');
  }

  /** Save the campaign to this browser. Called at every point where the state is settled. */
  private toIsland() {
    if (!couch?.back) return;
    if (this.mode !== 'title') this.autosave();
    location.href = couch.back;
  }

  private autosave() {
    if (!this.c || campaignOver(this.c)) return;
    try {
      localStorage.setItem(SAVE_KEY, serialize(this.c, this.known));
    } catch {
      // No storage: the game still plays, it just cannot be resumed after a reload.
    }
  }

  private clearSave() {
    try {
      localStorage.removeItem(SAVE_KEY);
    } catch {
      // Nothing to clear.
    }
  }

  /** Pick up a saved campaign where it was left: building, deploying, or at the start of a turn. */
  restore(f: SaveFile) {
    this.closeModal();
    this.c = f.campaign;
    this.c.help = this.settings.help;
    this.known = new Set(f.known);
    this.tool = null;
    this.target = null;
    this.aim = { kind: 'move' };
    this.scene.clearUnits();
    this.scene.setSky(this.c.battle ? missionDef(this.c.battle.attack).sky : 'morning');
    this.scene.buildTerrain(this.c);
    $('log-lines').innerHTML = '';
    const b = this.c.battle;
    if (this.c.build || !b) {
      this.mode = 'build';
      this.scene.focus({ x: 24, y: 26 }, true);
    } else {
      this.mode = b.phase === 'deploy' ? 'deploy' : 'battle';
      this.scene.sync(this.c);
      this.selected = b.units.find((u) => !u.downed && u.actions > 0)?.colonistId ?? b.units[0]?.colonistId ?? null;
      const u = b.units.find((x) => x.colonistId === this.selected);
      this.scene.focus(u?.pos ?? { x: 24, y: 26 }, true);
    }
    this.logRule('Continued');
    this.feed(`Continuing: ${describeSave(f)}.`);
    this.renderAll();
    this.frameSquad(null, true);
    if (this.mode === 'build' && this.c.offer) this.showLearn(() => this.renderAll());
  }

  enterBuild() {
    this.closeModal();
    this.mode = 'build';
    this.selected = null;
    this.target = null;
    this.tool = null;
    this.scene.clearUnits();
    this.scene.setSky('morning');
    this.scene.buildTerrain(this.c);
    const n = this.c.attack;
    this.logRule(n === 1 ? 'Landing · build phase' : `Build phase · before mission ${n}`);
    this.feed(n === 1 ? 'You have landed. Set out the colony before they come.' : 'Build, heal, study the dead. Press Next mission when you are ready.');
    this.renderAll();
    this.frameBuild();
    this.autosave();
  }

  /** A colonist (or everyone) learns one of two things: the player's choice after each mission survived. */
  private showLearn(then: () => void) {
    const o = this.c.offer;
    if (!o) return then();
    const col = this.c.colonists.find((x) => x.id === o.colonistId);
    const first = col?.name.split(' ')[0];
    // An extra lesson, earned with a dare: each of the two is someone else's.
    const whose = (id: PerkId) => this.c.colonists.find((x) => x.id === o.to?.[o.options.indexOf(id)])?.name.split(' ')[0];
    const pick = (id: PerkId) => () => {
      const who = whose(id) ?? first ?? 'Everyone';
      if (!learn(this.c, id)) return;
      sfx('cargo');
      this.feed(`${who}: ${PERKS[id].name}. ${PERKS[id].effect}`, 'colony');
      this.autosave();
      this.closeModal();
      this.showLearn(then);
    };
    this.modal(`
      <div class="kicker">${o.to ? 'You kept your dare' : 'What the last mission taught'}</div>
      <h2>${o.to ? 'One of these two can learn one more thing' : first ? `${esc(first)} can learn one of these` : 'Everyone can learn one of these'}</h2>
      <div class="choices">${o.options
        .map((id) => `<button class="choice" data-act="${id}">${icon(id, 34)}<b>${o.to ? `${esc(whose(id) ?? '')}: ` : ''}${esc(PERKS[id].name)}</b><span>${esc(PERKS[id].effect)}</span></button>`)
        .join('')}</div>
      <p class="muted">${col ? `${esc(col.name)}, ${ROLES[col.role].name.toLowerCase()}. ` : ''}It stays for the rest of the campaign. Neither is wrong.</p>
    `, { [o.options[0]]: pick(o.options[0]), [o.options[1]]: pick(o.options[1]) });
  }

  /** What a species does and what to do about it: shown the first time it comes. */
  private meetCard(sp: SpeciesId): string {
    const d = SPECIES[sp];
    return `<div class="meet"><div class="mug">${icon(sp, 54)}</div><div><div class="kicker">New: ${esc(d.name)}</div><p>${esc(d.blurb)}</p><p class="beat"><b>What works:</b> ${esc(d.beat)}</p></div></div>`;
  }

  /** The order of a mission with this campaign's names and dates filled in. */
  private missionText(attack: number, text: string): string {
    const c = this.c;
    const intent = c.battle?.attack === attack ? c.battle.intent : chooseIntent(c);
    const target = intent.kind === 'building' ? buildingName(c, intent.buildingId) : 'the colonists';
    const goal: Goal = c.battle?.attack === attack ? c.battle.goal : missionGoal(c, attack);
    return text.replace(/\{target\}/g, target).replace(/\{until\}/g, 'until' in goal ? String(goal.until) : '').replace(/\{where\}/g, nestSite(c).where).replace(/\{fires\}/g, ['', 'once', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'][nestFires(c)] ?? String(nestFires(c)));
  }

  briefing() {
    const c = this.c;
    const stop = notReady(c);
    if (stop) {
      this.toast(stop);
      return;
    }
    const intent = chooseIntent(c);
    const def = missionDef(c.attack);
    const sched = waveSchedule(c)
      .map((w) => `<div>Turn <b>${w.turn}</b> · ${w.creatures.map((g) => counted(g.species, g.count)).join(', ')}</div>`)
      .join('');
    const unspent = buildPointsLeft(c);
    const taken = c.colonists.filter((x) => x.status === 'taken').map((x) => x.name.split(' ')[0]);
    const dares = daresFor(c);
    // Taking a dare, or letting it go again: the briefing is drawn anew where it stood, since a dare can change who comes.
    const toggle = (id: DareId) => () => {
      if (!takeDare(c, c.dare === id ? null : id)) return;
      sfx('cursor');
      const top = $('modal').querySelector('.mbox')?.scrollTop ?? 0;
      this.autosave();
      this.briefing();
      this.keepPlace(`dare-${id}`, top);
    };
    this.modal(`
      <div class="kicker">Mission ${c.attack} of ${c.totalAttacks} · ${esc(def.name)}</div>
      <h2>${esc(this.missionText(c.attack, def.order))}</h2>
      <p>${esc(this.missionText(c.attack, def.brief))}</p>
      <p class="muted">${esc(intent.reason)}</p>
      ${def.goal.kind === 'nest' && taken.length ? `<p class="rule-note"><b>${esc(andList(taken))} may still be alive in there.</b> Burn the nest, and they come home.</p>` : ''}
      ${this.meetCard(def.meet)}
      <p class="muted">When they come (always on these turns, whatever you kill):</p>
      <div class="schedule">${sched}</div>
      ${c.attack === 1
        ? '<p class="rule-note">First mission: <b>no one dies for good</b>. A colonist who bleeds out is carried back badly hurt, and a wrecked habitat is rebuilt. From mission 2 on, losses are permanent.</p>'
        : c.attack === 2 ? '<p class="rule-note warn">From now on, <b>losses are permanent</b>: a colonist who bleeds out dies, and what they destroy stays destroyed.</p>' : ''}
      ${dares.length ? `<div class="dares"><div class="kicker">A dare, if you want one</div><div class="darelist">${dares
        .map((d) => `<button class="dare${c.dare === d.id ? ' on' : ''}" aria-pressed="${c.dare === d.id}" data-act="dare-${d.id}"><b>${esc(d.name)}</b><span>${esc(d.text)}</span><em>${esc(rewardText(d.reward))}</em></button>`)
        .join('')}</div></div>` : ''}
      ${unspent > 0 ? `<p class="muted">${unspent} build points are unspent. They do not carry over.</p>` : ''}
      <div class="actions"><button class="btn" data-act="back">Keep building</button><button class="btn primary" data-act="go">Deploy</button></div>
    `, { back: () => this.closeModal(), go: () => this.enterDeploy(), ...Object.fromEntries(dares.map((d) => [`dare-${d.id}`, toggle(d.id)])) });
  }

  enterDeploy() {
    this.closeModal();
    for (const l of finishBuildPhase(this.c)) this.log(l, 'colony');
    startBattle(this.c);
    this.mode = 'deploy';
    this.tool = null;
    this.selected = this.c.battle!.units[0]?.colonistId ?? null;
    this.aim = { kind: 'move' };
    this.scene.setSky(missionDef(this.c.battle!.attack).sky);
    this.scene.buildTerrain(this.c);
    this.scene.sync(this.c);
    const b = this.c.battle!;
    this.logRule(`Mission ${b.attack} of ${this.c.totalAttacks}`);
    this.feed('Everyone is on the map. Choose where each of them stands.');
    const first = b.waves[0];
    if (first) {
      const ap = this.c.map.approaches.find((a) => a.id === first.approach)!;
      this.feed(b.nest ? `The nest is growing ${b.nest.where}.` : `The first wave will come from ${ap.name}.`, 'world');
    }
    this.renderAll();
    // Look toward what matters (the way they come in, or the nest), with everyone still in view.
    const at = b.waves[0]?.at;
    this.frameSquad(at ? { x: Math.round(24 + (at.x - 24) * 0.38), y: Math.round(25 + (at.y - 24) * 0.38) } : null);
    this.autosave();
  }

  async startMission() {
    if (this.mode !== 'deploy') return;
    this.mode = 'battle';
    await this.run(beginBattle(this.c));
  }

  async run(events: BattleEvent[] | null) {
    if (!events) return;
    this.endTurnArmed = false;
    this.busy = true;
    this.target = null;
    // Whoever has just climbed on board is no longer on the ground to be selected.
    if (this.selected && !this.c.battle?.units.some((u) => u.colonistId === this.selected)) this.selected = null;
    this.renderAll();
    await this.scene.play(this.c, events, (e) => {
      this.eventSound(e);
      if (e.t === 'phase' && e.phase === 'enemy') this.gnawed.clear();
      if (e.t === 'gnaw') this.gnawed.add(e.building);
      if (e.t === 'log') this.feed(e.text, e.tone ?? 'neutral');
      if (e.t === 'phase') this.logRule(e.phase === 'enemy' ? `Turn ${e.turn} · the world moves` : `Turn ${e.turn}`);
      if (e.t === 'phase' || e.t === 'arrive') {
        this.updateWaveMarkers();
        this.renderHint();
      }
      this.scene.refreshLabels(this.c, true);
      this.renderObjective();
      this.renderHostiles();
      this.renderSquad();
    });
    for (const id of this.c.battle?.noticed ?? []) this.known.add(id);
    this.busy = false;
    const b = this.c.battle!;
    if (b.phase === 'over') {
      this.showAftermath();
      return;
    }
    if (b.phase === 'player') this.autosave();
    const sel = this.selected ? b.units.find((u) => u.colonistId === this.selected) : null;
    const newTurn = events.some((e) => e.t === 'phase' && e.phase === 'player');
    if (!sel || sel.downed || sel.actions === 0) this.selectNext();
    this.aim = { kind: 'move' };
    this.renderAll();
    // After the world's turn (or when the selection moved on), bring the camera back to your squad.
    if (newTurn || !sel || sel.downed || sel.actions === 0) this.frameSquad();
  }

  /**
   * Bring the squad into the part of the screen the interface leaves free: whoever is selected as
   * near the middle as can be, nobody behind the hint line or a panel, and what they can shoot if
   * there is room. Call it after the interface is drawn: it measures where the panels are.
   */
  private frameSquad(toward: Vec | null = null, snap = false) {
    const b = this.c.battle;
    if (this.mode === 'build') return this.frameBuild(snap);
    if (!b || (this.mode !== 'battle' && this.mode !== 'deploy')) return;
    const sel = b.units.find((x) => x.colonistId === this.selected) ?? b.units[0];
    if (!sel) return;
    const boxes = this.panels();
    const want =
      this.mode === 'battle'
        ? liveCreatures(b)
            .filter((k) => !k.burrowed && (k.species === 'hill' || this.weaponsFor(k.id).length > 0))
            .map((k): { pos: Vec; big: boolean; cost?: number } => ({ pos: k.pos, big: k.species === 'hill' }))
        : [];
    // A run is no use if it is shown where no one can see it: whoever is about to run, its lane, and the ground
    // where it can still be stopped are worth backing off for.
    for (const t of this.threats) {
      if (this.mode !== 'battle') break;
      const near = t.turns === 1;
      want.push({ pos: t.from ?? t.at, big: false, cost: near ? 40 : 12 });
      for (const p of t.lane.filter((_, i) => i % 2 === 0)) want.push({ pos: p, big: false, cost: near ? 8 : 3 });
    }
    this.scene.frameClear(this.c, toward ?? sel.pos, b.units.map((u) => u.pos), want, boxes, snap);
  }

  /** The parts of the screen the interface covers. */
  private panels() {
    return ['objective', 'jobs', 'intel', 'hostiles', 'feed', 'hint', 'squad', 'bar', 'corner', 'setbtn', 'helpbtn', 'logbtn', 'islandbtn']
      .map((id) => document.getElementById(id))
      .filter((e): e is HTMLElement => !!e && !e.hidden && e.offsetWidth > 0)
      .map((e) => e.getBoundingClientRect())
      .filter((q) => q.width > 0 && q.height > 0)
      .map((q) => ({ x0: q.left, y0: q.top, x1: q.right, y1: q.bottom }));
  }

  /** Before a mission with a run in its first wave: bring its lane out from behind the panels, with the colony. */
  private frameBuild(snap = false) {
    if (!this.threats.length) return;
    const hab = this.c.buildings[0];
    const must = [hab.pos, { x: hab.pos.x + hab.size - 1, y: hab.pos.y + hab.size - 1 }];
    const want = this.threats.flatMap((t) => [t.at, ...t.lane]).map((pos) => ({ pos, big: false, cost: 10 }));
    this.scene.frameClear(this.c, { x: 24, y: 26 }, must, want, this.panels(), snap);
  }

  showAftermath() {
    this.mode = 'aftermath';
    this.selected = null;
    const s = concludeAttack(this.c);
    tellIsland(doneIn(this.c));
    this.lastSummary = s;
    this.scene.buildTerrain(this.c);
    const name = (id: string) => this.c.colonists.find((x) => x.id === id)!.name;
    const intentText = s.intent.kind === 'building' ? buildingName(this.c, s.intent.buildingId) : 'the colonists';
    const first = (id: string) => name(id).split(' ')[0];
    const list = andList;
    const died = s.died.map(first);
    const lost = (s.lost ?? []).map((id) => buildingName(this.c, id));
    const rebuilt = (s.rebuilt ?? []).map((id) => buildingName(this.c, id));
    // The headline says what was lost for good, not only who won the fight.
    let headline = {
      held: { defend: 'The colony held.', sunrise: 'The sun is up, and you are still here.', people: 'They leave without you.', nest: 'The nest is gone.', ship: 'The ship takes you home.' }[missionDef(s.attack).goal.kind],
      withdrew: 'They pulled back.',
      intent_reached: `They reached ${intentText}.`,
      fallen: s.died.length ? 'The colony fell.' : 'Everyone went down.',
    }[s.outcome];
    if (s.outcome === 'intent_reached' && missionDef(s.attack).goal.kind === 'nest') headline = s.turnedBack ? 'You turned back in time.' : 'The nest burst.';
    if (s.outcome === 'intent_reached' && missionDef(s.attack).goal.kind === 'people') headline = 'They took what they came for.';
    const taken = (s.taken ?? []).map(first);
    if (s.outcome === 'intent_reached' && lost.length) headline = `They destroyed ${list(lost)}. It is gone for good.`;
    if (s.outcome === 'intent_reached' && rebuilt.length) headline = `They wrecked ${list(rebuilt)}. This time it can be rebuilt.`;
    if (s.outcome === 'intent_reached' && missionDef(s.attack).goal.kind === 'ship') headline = this.c.battle?.ship ? 'The ship had to leave without you.' : 'The beacon went dark, and the ship flew on.';
    if (died.length && s.outcome !== 'fallen') headline = `${headline.replace(/\.$/, '')}, but ${list(died)} ${died.length > 1 ? 'are' : 'is'} dead.`;
    else if (taken.length && s.outcome !== 'fallen') headline = `${headline.replace(/\.$/, '')}, but ${andList(taken)} ${taken.length > 1 ? 'are' : 'is'} gone.`;
    const left = (s.left ?? []).map(first);
    if (left.length) headline = `The ship takes you home, but ${andList(left)} ${left.length > 1 ? 'were' : 'was'} not on board.`;
    const rows: string[] = [];
    rows.push(`<tr><td>Came for</td><td>${esc(intentText)}</td></tr>`);
    rows.push(`<tr><td>Killed</td><td>${s.kills} of ${s.creatures}</td></tr>`);
    for (const id of s.died) rows.push(`<tr><td>${esc(name(id))}</td><td class="loss">Dead. Gone for good.</td></tr>`);
    for (const id of s.taken ?? []) rows.push(`<tr><td>${esc(name(id))}</td><td class="loss">Taken alive. ${s.attack < 5 ? 'Something out there keeps them: you will get a chance to bring them back.' : 'No one has seen them since.'}</td></tr>`);
    if (s.aboard?.length) rows.push(`<tr><td>On board</td><td class="good">${esc(andList(s.aboard.map(first)))}</td></tr>`);
    for (const id of s.left ?? []) rows.push(`<tr><td>${esc(name(id))}</td><td class="loss">Still outside when the beacon fell and the ship had to go.</td></tr>`);
    for (const id of s.freed ?? []) rows.push(`<tr><td>${esc(name(id))}</td><td class="good">Found alive in the nest. Home again.</td></tr>`);
    if (s.attack === 5 && s.outcome !== 'held') rows.push('<tr><td>The ship</td><td class="loss">Its spores hide you from above. The ship needs 2 more turns to find you.</td></tr>');
    for (const sc of s.newScars) {
      const col = this.c.colonists.find((x) => x.id === sc.colonistId)!;
      const extra = col.retired ? ' The same wound twice. They will not fight again.' : '';
      const how = s.carried?.includes(sc.colonistId)
        ? `Would have bled out. Carried back badly hurt (${col.hp} HP), with a scar`
        : 'Downed. Survived with a scar';
      rows.push(`<tr><td>${esc(name(sc.colonistId))}</td><td>${how}: <b>${SCARS[sc.scar].name}</b> (${SCARS[sc.scar].effect}).${extra}</td></tr>`);
    }
    for (const id of s.lost ?? []) rows.push(`<tr><td>${esc(capitalize(buildingName(this.c, id)))}</td><td class="loss">Destroyed for good.</td></tr>`);
    for (const id of s.rebuilt ?? []) {
      const bld = this.c.buildings.find((x) => x.id === id)!;
      rows.push(`<tr><td>${esc(capitalize(buildingName(this.c, id)))}</td><td>Rebuilt from the wreck at ${bld.hp}/${bld.maxHp}. Repair it in the build phase.</td></tr>`);
    }
    if (s.storesLost) rows.push(`<tr><td>Stores</td><td class="loss">${s.storesLost} lost with the habitat, for good.</td></tr>`);
    if (s.cargo) rows.push(`<tr><td>Cargo</td><td>Brought in ${s.cargo} stores from the pods outside.</td></tr>`);
    if (s.dare) {
      const d = DARES[s.dare.id];
      rows.push(s.dare.kept
        ? `<tr><td>Your dare</td><td class="good">${esc(d.name)}: kept (${esc(s.dare.count)}). ${esc(rewardText(d.reward))}.</td></tr>`
        : `<tr><td>Your dare</td><td>${esc(d.name)}: not this time (${esc(s.dare.count)}).</td></tr>`);
    }
    if (this.c.lastGrowth && !campaignOver(this.c)) rows.push(`<tr><td>The world</td><td>Thorn spread across ${this.c.lastGrowth} more tiles while you ${s.died.length ? 'buried the dead' : 'regrouped'}.</td></tr>`);
    if (s.attack === 1 && ((s.carried?.length ?? 0) > 0 || rebuilt.length)) {
      rows.push('<tr><td>Next time</td><td class="loss">That was the first mission. From mission 2 on, a colonist who bleeds out dies, and what they destroy stays destroyed.</td></tr>');
    }
    const over = campaignOver(this.c);
    if (over) this.clearSave();
    else this.autosave();
    this.modal(`
      <div class="kicker">Mission ${s.attack} of ${this.c.totalAttacks} · over</div>
      <h2>${headline}</h2>
      ${s.lesson ? `<div class="lesson"><p><b>What decided it</b>${esc(s.lesson.why)}</p><p><b>Next time, try this</b>${esc(s.lesson.next)}</p></div>` : ''}
      <table>${rows.join('')}</table>
      <div class="actions"><button class="btn primary" data-act="next">${over ? 'Continue' : 'Back to the colony'}</button></div>
    `, { next: () => (over ? this.showEnding() : this.showLearn(() => this.enterBuild())) });
    this.renderAll();
  }

  showEnding() {
    this.mode = 'ending';
    this.scene.clearUnits();
    const result = campaignOver(this.c);
    const c = this.c;
    const won = result === 'won';
    const rows = c.colonists.map((col) => {
      const died = c.history.find((h) => h.died.includes(col.id));
      const gone = c.history.find((h) => h.taken?.includes(col.id));
      const fate = col.status === 'dead' ? `Died in mission ${died?.attack ?? '?'}.`
        : col.status === 'left' ? 'Was still outside when the ship had to go. The next one will look for them.'
        : col.status === 'taken' ? `Taken in mission ${gone?.attack ?? '?'}, and never found.`
        : won ? (col.retired ? 'Carried aboard. Will not fight again, and does not have to.' : 'Walked aboard.') : 'Still there.';
      const learned = (col.perks ?? []).filter((x) => PERKS[x].role).map((x) => PERKS[x].name).join(', ');
      const scars = col.scars.map((x) => SCARS[x].name).join(', ');
      return `<tr><td>${esc(col.name)}</td><td>${ROLES[col.role].name}. ${fate}${learned ? ` Learned: ${learned}.` : ''}${scars ? ` Scars: ${scars}.` : ''}</td></tr>`;
    });
    const standing = c.buildings.filter((b) => !b.destroyed).map((b) => BUILDINGS[b.kind].name);
    const lost = c.buildings.filter((b) => b.destroyed).map((b) => BUILDINGS[b.kind].name);
    const changes = c.adaptations.map((a) => ADAPTATIONS.find((d) => d.id === a.id)!.name);
    const aboard = c.colonists.filter((x) => x.status === 'active').length;
    const hill = c.kills.some((k) => k.species === 'hill');
    const held = c.history.filter((h) => h.outcome === 'held' || h.outcome === 'withdrew').length;
    const all = aboard === c.colonists.length;
    const dared = c.history.filter((h) => h.dare);
    const kept = dared.filter((h) => h.dare!.kept).map((h) => DARES[h.dare!.id].name);
    if (won) logWin(siteOf(c).id, !!c.remembers, kept.length, c.colonists.filter((x) => x.status === 'active').map((x) => x.id));
    const title = won ? (all ? 'All four of you go home.' : `${aboard === 1 ? 'One' : aboard === 2 ? 'Two' : 'Three'} of you ${aboard === 1 ? 'goes' : 'go'} home.`)
      : result === 'stranded' ? 'The ship flies on.' : 'The colony fell.';
    const behind = c.colonists.filter((x) => x.status === 'left').map((x) => x.name.split(' ')[0]);
    const quiet = won
      ? behind.length
        ? `You keep looking out of the window until the clouds close. ${andList(behind)} ${behind.length > 1 ? 'are' : 'is'} standing by the broken beacon, waving. You know the way back now. You will come for them.`
      : (hill
        ? `From the window the hill is only a hill, with the ${siteOf(c).water} ${siteOf(c).water === 'river' ? 'going round it' : 'at its foot'}. No one will build here again. You are not sure who won, but you are leaving, and it is letting you.`
        : `From the window you can see it standing by the ${siteOf(c).water}, looking up, until the clouds close. It never wanted you dead. It wanted you gone.`)
      : result === 'stranded'
        ? `The beacon is dark, and no one up there knows you are alive. But you are. There are seeds in the crates, and the ${siteOf(c).water} has fish that are nearly fish. You begin again.`
        : 'No one is left. The growth closes over the landing site.';
    this.modal(`
      <div class="kicker">${won ? 'The end · the campaign is won' : 'The end'} · ${esc(siteOf(c).name)}${c.remembers ? ', and the world remembered' : ''}</div>
      <h2>${title}</h2>
      <p class="quiet">${quiet}</p>
      ${!won ? this.lostBecause() : ''}
      <table>${rows.join('')}
        <tr><td>Missions held</td><td>${held} of ${c.totalAttacks}</td></tr>
        ${dared.length ? `<tr><td>Dares kept</td><td>${dared.filter((h) => h.dare!.kept).length} of ${dared.length}${kept.length ? `: ${esc(kept.join(', '))}` : ''}</td></tr>` : ''}
        <tr><td>Standing</td><td>${standing.join(', ') || 'Nothing.'}</td></tr>
        <tr><td>Lost</td><td>${lost.join(', ') || 'Nothing.'}</td></tr>
        <tr><td>What the world became</td><td>${changes.join(', ') || 'Unchanged.'}</td></tr>
      </table>
      <div class="actions"><button class="btn primary" data-act="again">Land again</button></div>
    `, { again: () => this.start((this.c.seed * 7 + 13) % 100000) }, won ? 'ending won' : 'ending');
    this.renderAll();
  }

  /** A lost campaign: where it began to turn, what decided the last mission, and what to try. */
  private lostBecause(): string {
    const last = this.c.history[this.c.history.length - 1];
    const turn = turningPoint(this.c);
    if (!last?.lesson) return '';
    return `<div class="lesson">${turn ? `<p><b>Where it turned</b>${esc(turn)}</p>` : ''}<p><b>What decided it</b>Mission ${last.attack}: ${esc(last.lesson.why)}</p><p><b>Next time, try this</b>${esc(last.lesson.next)}</p></div>`;
  }

  // ---------------------------------------------------------------- input

  private onKey(e: KeyboardEvent) {
    if ((e.target as HTMLElement)?.tagName === 'SELECT') return;
    const k = e.key.toLowerCase();
    if (k === 'l') return this.toggleLog();
    if (k === 'h' || k === '?') return this.showHelp();
    if (k === 'escape') {
      this.target = null;
      this.aim = { kind: 'move' };
      this.tool = null;
      this.renderAll();
      return;
    }
    if (!$('modal').hidden) return;
    if (this.mode === 'build') {
      if (k === 'z') {
        if (undoLast(this.c)) {
          sfx('remove');
          this.afterBuildChange();
        }
        return;
      }
      const tools = this.buildTools();
      const n = Number(k);
      if (n >= 1 && n <= tools.length) {
        if (tools[n - 1].disabled) this.toast(tools[n - 1].why);
        else this.setTool(tools[n - 1].tool);
      }
      return;
    }
    if (this.mode !== 'battle' || this.busy) return;
    if (k === 'tab') {
      e.preventDefault();
      this.selectNext(true);
      this.renderAll();
    } else if (k === ' ' || k === 'enter') {
      e.preventDefault();
      this.requestEndTurn();
    } else if (k === 'f') {
      this.scene.speed = this.scene.speed === 1 ? 2.5 : 1;
      this.renderCorner();
    } else if (/^[1-9]$/.test(k)) {
      const n = Number(k);
      if (this.target && this.targetWeapon && this.selected) {
        if (n <= 4) void this.run(fire(this.c, this.selected, this.targetWeapon, this.target, PART_ORDER[n - 1]));
        return;
      }
      const abs = this.abilities();
      if (n <= abs.length) this.useAbility(abs[n - 1]);
    } else if (k === 'o' && this.selected) {
      const ow = this.abilities().find((x) => x.icon === 'overwatch');
      if (ow) this.useAbility(ow);
    }
  }

  /** Use an ability, or say why it cannot be used now. */
  private useAbility(a: { why: string; run: () => void }) {
    if (a.why) this.toast(a.why);
    else a.run();
  }

  /**
   * End the turn. With colonists still able to act, the first press only says so and a second
   * press ends it; once the player has confirmed a few times, it stops asking.
   */
  private requestEndTurn() {
    const b = this.c.battle;
    if (!b || b.phase !== 'player' || this.busy) return;
    const idle = b.units.filter((u) => !u.downed && u.actions > 0);
    if (idle.length && this.endTurnConfirms < 3 && !this.endTurnArmed) {
      this.endTurnArmed = true;
      const names = idle.map((u) => this.c.colonists.find((x) => x.id === u.colonistId)!.name.split(' ')[0]);
      const list = names.length < 2 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
      this.toast(`${list} can still act this turn. Press Space (or End turn) again to end it anyway.`, 'info');
      return;
    }
    if (idle.length && this.endTurnArmed) this.endTurnConfirms += 1;
    this.endTurnArmed = false;
    void this.run(endTurn(this.c));
  }

  private onPointerMove(e: PointerEvent) {
    this.pointer = { x: e.clientX, y: e.clientY };
    // The mouse takes over from the gamepad's cursor as soon as it moves.
    this.padCursor = null;
    const t = this.scene.pickTile(e.clientX, e.clientY);
    const changed = !this.hover || !t || !samePos(this.hover, t);
    this.hover = t;
    if (changed) {
      if (this.painting && t) this.paint(t);
      this.updateOverlay();
      if (this.aim.kind === 'carry') this.renderHint();
    }
    this.updateTooltip(e.clientX, e.clientY);
  }

  private onPointerDown(e: PointerEvent) {
    if (e.button !== 0 || this.mode !== 'build' || !this.tool) return;
    if (this.tool !== 'lowwall' && this.tool !== 'wall' && this.tool !== 'clear') return;
    const t = this.scene.pickTile(e.clientX, e.clientY);
    if (!t) return;
    const placedHere = this.c.build?.placed.some((p) => p.kind !== 'repair' && samePos(p.pos, t));
    this.painting = placedHere ? 'remove' : 'add';
    this.paint(t, true);
  }

  private paint(t: Vec, first = false) {
    const k = `${t.x},${t.y}`;
    if (k === this.lastPainted) return;
    this.lastPainted = k;
    let why: string | null = null;
    if (this.painting === 'remove') {
      undoAt(this.c, t);
    } else if (this.tool === 'lowwall' || this.tool === 'wall') {
      why = placeWall(this.c, t, this.tool);
    } else if (this.tool === 'clear') {
      why = clearGrowth(this.c, t);
    }
    // While dragging, silently skip tiles that cannot take the tool; on a single click, say why.
    if (why && first) this.toast(why);
    else if (!why) sfx(this.painting === 'remove' ? 'remove' : 'place');
    this.afterBuildChange();
  }

  private afterBuildChange() {
    this.autosave();
    this.scene.buildTerrain(this.c);
    this.threats = this.findThreats();
    this.renderSigns();
    this.renderObjective();
    this.renderBar();
    this.renderJobs();
    this.renderHint();
    this.updateWaveMarkers();
    this.updateOverlay();
  }

  private onClick(e: MouseEvent) {
    const t = this.scene.pickTile(e.clientX, e.clientY);
    if (t) this.clickTile(t);
  }

  /** What a left click (or the gamepad's A) does on a tile. */
  private clickTile(t: Vec) {
    if (this.busy || (this.mode === 'battle' && this.c.battle?.phase !== 'player')) {
      if (this.mode === 'battle') this.toast('Wait: the world is moving. Your turn comes when it is done.');
      return;
    }
    if (this.mode === 'deploy') return this.clickDeploy(t);
    if (this.mode === 'battle') return this.clickBattle(t);
    if (this.mode === 'build') return this.clickBuild(t);
  }

  private onRightClick(e: MouseEvent) {
    if (this.mode !== 'battle') return;
    this.aim = { kind: 'move' };
    this.target = null;
    const t = this.scene.pickTile(e.clientX, e.clientY);
    if (!t) return this.renderAll();
    const creature = this.creatureAt(t);
    if (creature) return this.openTarget(creature.id);
    this.tryMove(t);
  }

  /** Move the selected colonist, or say exactly why not. */
  private tryMove(t: Vec) {
    if (this.busy) return this.toast('Wait: the world is moving. Your turn comes when it is done.');
    if (!this.selected) return this.toast('Select a colonist first: click them, or press Tab.');
    const why = moveProblem(this.c, this.selected, t);
    if (why) {
      this.toast(why);
      this.renderAll();
      return;
    }
    this.target = null;
    void this.run(moveUnit(this.c, this.selected, t));
  }

  private clickBuild(t: Vec) {
    const c = this.c;
    if (this.tool === 'repair') {
      const id = tileAt(c.map, t.x, t.y).buildingId;
      if (!id) return this.toast('Click a building to repair it.');
      const why = repairBuilding(c, id);
      if (why) this.toast(why);
      this.afterBuildChange();
      return;
    }
    if (this.tool?.startsWith('drop:')) {
      const kind = this.tool.slice(5) as BuildingKind;
      if (!canDrop(c, kind, t)) return this.toast('It must land on clear, level ground inside the colony.');
      const name = BUILDINGS[kind].name;
      this.modal(`
        <h2>Drop the ${esc(name.toLowerCase())} here?</h2>
        <p>${kind === 'beacon' ? 'It cannot be taken back. In the mission someone can still carry it a few steps, but that costs it health and the ship time.' : 'Dropping is irreversible. It stays where it lands for the rest of the campaign, and the world will notice something new.'}</p>
        <p class="muted">${kind === 'beacon' ? `${this.beaconFrom(t)} It costs nothing. In the next mission everything comes for it: choose a place you can defend, far from the red sign.` : `Costs ${BUILDINGS[kind].cost} stores.`}</p>
        <div class="actions"><button class="btn" data-act="no">Not yet</button><button class="btn primary" data-act="yes">Drop it</button></div>
      `, {
        yes: () => {
          dropBuilding(c, kind, t);
          sfx('drop');
          this.tool = null;
          this.feed(`The ${name.toLowerCase()} comes down from orbit.`, 'colony');
          this.closeModal();
          this.afterBuildChange();
          this.renderAll();
          this.frameBuild();
        },
        no: () => this.closeModal(),
      });
    }
  }

  /** Where the Hill would come from, and how near it would start, with the beacon on this tile. */
  private beaconFrom(t: Vec): string {
    const c = structuredClone(this.c);
    const b = dropBuilding(c, 'beacon', t);
    if (!b) return '';
    const p = predictFirstWave(c);
    const far = Math.round(Math.hypot(p.at.x - t.x, p.at.y - t.y));
    // The mission as it would begin, on this copy: how long the Hill takes, and what holds it up.
    c.attack = c.history.length + 1;
    startBattle(c);
    beginBattle(c);
    const race = hillRace(c);
    const until = missionGoal(c);
    const stops = race?.stops.map((x) => `${buildingName(c, x.building)} (${x.turns} turn${x.turns === 1 ? '' : 's'})`) ?? [];
    const how = race && 'until' in until ? `<br>If no one stops it, it is at the beacon on <b>turn ${race.strikes}</b>, and the beacon falls on <b>turn ${race.falls}</b>. The ship lands at the end of turn ${until.until}.${stops.length ? ` On its way it stops to break ${esc(andList(stops))}.` : ' Nothing of yours stands in its way: a building there would hold it up.'}` : '';
    return `Here, the Walking Hill comes from <b>${esc(c.map.approaches.find((a) => a.id === p.approach)!.name)}</b>, and starts <b>${far} tiles</b> away.${far <= 10 ? ' That is very near.' : far >= 14 ? ' That is a long walk for it.' : ''}${how}`;
  }

  private clickDeploy(t: Vec) {
    const b = this.c.battle!;
    const who = b.units.find((u) => samePos(u.pos, t));
    if (who) this.selected = who.colonistId;
    else if (this.selected && deploy(this.c, this.selected, t)) {
      this.scene.sync(this.c);
      this.autosave();
      const i = b.units.findIndex((u) => u.colonistId === this.selected);
      this.selected = b.units[(i + 1) % b.units.length].colonistId;
    } else if (!inColony(t)) this.toast('Deploy inside the dashed line.');
    this.renderAll();
  }

  private clickBattle(t: Vec) {
    const b = this.c.battle!;
    if (b.phase !== 'player') return;
    const unit = b.units.find((u) => samePos(u.pos, t) && !u.carriedBy);
    const creature = this.creatureAt(t);
    if (this.aim.kind === 'point' && this.selected) {
      const why = creature ? pointProblem(this.c, this.selected, creature.id) : 'Click a creature to point it out. Esc or right-click to stop.';
      if (why) return this.toast(why);
      this.aim = { kind: 'move' };
      return void this.run(pointOut(this.c, this.selected, creature!.id));
    }
    if (this.aim.kind === 'throw' && this.selected) {
      if (canThrow(this.c, this.selected, this.aim.weapon, t)) void this.run(throwArea(this.c, this.selected, this.aim.weapon, t));
      else {
        const w = WEAPONS[this.aim.weapon];
        const u = b.units.find((x) => x.colonistId === this.selected)!;
        const d = Math.hypot(t.x - u.pos.x, t.y - u.pos.y);
        const range = weaponRange(this.c.colonists.find((x) => x.id === this.selected)!, w.id);
        this.toast(d > range ? `Too far: the ${w.name.toLowerCase()} reaches ${range} tiles. Esc or right-click to stop aiming.` : `No line of sight to that tile. Esc or right-click to stop aiming.`);
      }
      return;
    }
    if (this.aim.kind === 'wall' && this.selected) {
      const why = wallProblem(this.c, this.selected, t);
      if (why) return this.toast(`${why} Esc or right-click to stop.`);
      return void this.run(raiseWall(this.c, this.selected, t));
    }
    if (this.aim.kind === 'snare' && this.selected) {
      const why = snareProblem(this.c, this.selected, t);
      if (why) return this.toast(`${why} Esc or right-click to stop.`);
      return void this.run(laySnare(this.c, this.selected, t));
    }
    if ((this.aim.kind === 'mend' || this.aim.kind === 'order') && this.selected) {
      const mending = this.aim.kind === 'mend';
      const why = unit ? (mending ? mendProblem : orderProblem)(this.c, this.selected, unit.colonistId) : 'Click a colonist on a green tile.';
      if (why) return this.toast(`${why} Esc or right-click to stop.`);
      if (mending) return void this.run(mend(this.c, this.selected, unit!.colonistId));
      // Whoever has been given the action is next.
      const from = this.selected;
      this.select(unit!.colonistId);
      return void this.run(giveOrder(this.c, from, unit!.colonistId));
    }
    if (this.aim.kind === 'shout' && this.selected) {
      if (unit?.colonistId === this.selected) return this.doShout();
      // Walk there first, and be ready to shout.
      if (!unit && !creature) return void this.moveToShout(t);
    }
    if (this.aim.kind === 'carry' && this.selected) {
      const load = this.aim.load;
      const spot = this.carrySpot(load, t);
      if (!spot) return this.toast(load.kind === 'beacon' ? 'Not there: it needs four free, level tiles inside the dashed line, and someone has to be able to walk to them with one action. Esc or right-click to stop.' : 'Too far with someone on your back: only the marked tiles. Esc or right-click to stop.');
      return void this.run(carry(this.c, this.selected, load, spot));
    }
    if (creature) return this.openTarget(creature.id);
    if (unit) {
      if (this.selected && unit.downed && canStabilize(this.c, this.selected, unit.colonistId)) {
        void this.run(stabilize(this.c, this.selected, unit.colonistId));
        return;
      }
      this.select(unit.colonistId);
      return;
    }
    if (b.nest && nestTiles(b.nest).some((p) => samePos(p, t))) {
      const why = this.selected ? burnProblem(this.c, this.selected) : 'Select a colonist first.';
      if (why) return this.toast(why);
      return void this.run(burnNest(this.c, this.selected!));
    }
    // Clicking open ground always means "go there", even while a weapon is chosen.
    this.aim = { kind: 'move' };
    this.tryMove(t);
  }

  /** Where a load goes when this tile is pointed at: for the beacon, the free place nearest to having its middle there. */
  private carrySpot(load: Load, t: Vec): Vec | null {
    const spots = carrySpots(this.c, this.selected!, load).map((x) => x.at);
    if (load.kind === 'person') return spots.find((p) => samePos(p, t)) ?? null;
    const over = spots.filter((p) => t.x >= p.x && t.x <= p.x + 1 && t.y >= p.y && t.y <= p.y + 1);
    return over.find((p) => samePos(p, t)) ?? over[0] ?? null;
  }

  /** Mission 5: giving up is a decision, so it is asked for once, with what it costs and what it saves. */
  private askTurnBack() {
    const why = turnBackProblem(this.c);
    if (why) return this.toast(why);
    const b = this.c.battle!;
    const down = b.units.filter((u) => u.downed).length;
    this.modal(`
      <div class="kicker">Mission ${b.attack} of ${this.c.totalAttacks}</div>
      <h2>Give up the nest?</h2>
      <p>Everyone is inside the dashed line. You can close the way in, and stay alive.</p>
      <table>
        <tr><td>You lose</td><td class="loss">The mission. The nest bursts, and the ship needs ${SHIP_DELAY} more turns to find you.</td></tr>
        <tr><td>You keep</td><td class="good">Everyone who is here${down ? ', and whoever is down gets up again with a scar' : ''}. There is one more mission, and you will need them.</td></tr>
      </table>
      <div class="actions"><button class="btn" data-act="no">Keep fighting</button><button class="btn primary" data-act="yes">Turn back</button></div>
    `, { no: () => this.closeModal(), yes: () => { this.closeModal(); void this.run(turnBack(this.c)); } });
  }

  private doShout() {
    void this.run(shout(this.c, this.selected!));
  }

  /** A walk to a better place to shout from: the lanes stay on show after it. */
  private async moveToShout(t: Vec) {
    const id = this.selected!;
    if (!moveRange(this.c, id).walk.some((p) => samePos(p, t))) return this.toast('Too far to walk there and still shout: only the blue tiles leave an action for it. Esc or right-click to stop.');
    if (this.c.battle!.units.find((x) => x.colonistId === id)!.actions < 2) return this.toast('No action left to shout after that move. Esc or right-click to stop.');
    await this.run(moveUnit(this.c, id, t));
    if (this.selected !== id || shoutProblem(this.c, id)) return;
    this.aim = { kind: 'shout' };
    this.renderAll();
  }

  /** The creature standing on this tile (the Walking Hill stands on nine). */
  private creatureAt(t: Vec, under = false): Creature | undefined {
    return this.c.battle ? liveCreatures(this.c.battle).find((k) => (under || !k.burrowed) && bodyTiles(k).some((p) => samePos(p, t))) : undefined;
  }

  private openTarget(creatureId: string) {
    const b = this.c.battle!;
    const k = b.creatures.find((x) => x.id === creatureId);
    if (!k) return;
    const sel = this.selected ? b.units.find((x) => x.colonistId === this.selected) : null;
    if (!sel || this.mode !== 'battle' || b.phase !== 'player') return this.scene.focus(k.pos);
    // Shooter and target both in view, above the target panel.
    this.scene.frameTwo(sel.pos, k.pos);
    const u = sel;
    if (u.carriedBy) return this.toast('They are in its claws and cannot shoot. Someone else has to get them out.');
    if (u.shot) return this.toast('One shot a turn. They can still move.');
    if (u.actions < 1) return this.toast('No actions left.');
    const weapons = this.weaponsFor(creatureId);
    if (!weapons.length) {
      const st = unitStats(this.c.colonists.find((x) => x.id === this.selected)!);
      const main = st.weapons.find((w) => !WEAPONS[w].area && !WEAPONS[w].melee) ?? st.weapons[0];
      return this.toast(main ? `No shot. ${targetProblem(this.c, u.colonistId, main, creatureId)}` : 'This colonist has no weapon they can use.');
    }
    sfx('aim');
    this.target = creatureId;
    this.targetWeapon = this.aim.kind === 'aim' && weapons.includes(this.aim.weapon) ? this.aim.weapon : weapons[0];
    this.renderAll();
  }

  private select(id: string) {
    sfx('select');
    this.selected = id;
    this.target = null;
    this.aim = { kind: 'move' };
    this.renderAll();
    this.frameSquad();
  }

  private setTool(t: Tool | null) {
    this.tool = this.tool === t ? null : t;
    this.renderBar();
    this.renderHint();
    this.updateOverlay();
  }

  showHelp() {
    // Never cover another dialog (a briefing or a confirmation); H works again once it is closed.
    if (!$('modal').hidden) return;
    const pad = this.pad.active
      ? '<div class="wide"><h4>Gamepad</h4><p><span class="k">Left stick</span> cursor · <span class="k">A</span> click · <span class="k">B</span> cancel · <span class="k">X</span> aim at the next enemy · <span class="k">◀</span><span class="k">▶</span> ability or body part, <span class="k">▲</span> use it · <span class="k">▼</span> the jobs and buttons round the map · <span class="k">LB</span><span class="k">RB</span> colonist or tool · <span class="k">LT</span><span class="k">RT</span> rotate, <span class="k">right stick</span> pan · <span class="k">Y</span> end turn or next step · <span class="k">Back</span> log · <span class="k">Start</span> help</p></div>'
      : '';
    this.modal(`
      <div class="kicker">How to play</div>
      <h2>Build, then hold</h2>
      <div class="help">
        <div><h4>Building</h4><p>Before each mission, put up walls, repair, or drop a building from orbit. Walls and repairs cost <b>build points</b> and <b>stores</b>; buildings cost stores. Each button shows its cost.</p></div>
        <div><h4>Stores and jobs</h4><p><b>Stores</b> are the colony's one supply: each kill and each cargo pod adds some. After the first mission each colonist gets a <b>job</b>: Build (gives build points), Heal, Rest, or work in a building. A builder's points are their own: change their job and what their points paid for comes down again.</p></div>
        <div><h4>Your turn</h4><p>Each colonist has <b>two actions</b>. A <b>blue</b> tile costs one, a <b>yellow</b> tile both. Shooting ends that colonist's turn, so move first. <span class="k">Space</span> ends your turn.</p></div>
        <div><h4>Cover and walls</h4><p>Blue plates are full cover, yellow half. Walls block sight, but a colonist standing <b>right behind</b> one leans out to shoot and keeps its cover.</p></div>
        <div><h4>Shooting</h4><p>Click a <b>red-framed</b> enemy, then a body part (<span class="k">1</span>–<span class="k">4</span>). The number is the real chance. Hover an enemy to see why you can't hit it.</p></div>
        <div><h4>Orders</h4><p><b>Overwatch</b>: they wait, and shoot the first creature that moves into sight. <b>Low wall</b>: 1 store, right next to them. <b>Shout</b>: draws what digs, and what is about to run.</p></div>
        <div><h4>Waves and the river</h4><p>A red sign shows where the next wave comes in. Deep water can't be crossed (it doesn't block shots): wade at the <b>fords</b>, marked by stepping stones.</p></div>
        <div><h4>Creatures</h4><p>Every kind does the same thing every time, and has a weakness. <b>Hover over one</b> to read both. <b>Red</b> ground is hit when you end the turn, <b class="soon">orange</b> the turn after.</p></div>
        <div><h4>Losses</h4><p>A downed colonist bleeds out unless someone next to them <b>stabilises</b> them. Two actions <b>carry</b> them out of danger. In mission 1 no one dies for good; after that, losses stay. Too hard? Turn on help in the settings, top right.</p></div>
        <div class="wide"><h4>Keys</h4><p><span class="k">Tab</span> next colonist · <span class="k">Esc</span> cancel · <span class="k">Z</span> undo · <span class="k">WASD</span> pan · <span class="k">Q</span><span class="k">E</span> rotate · wheel zoom · <span class="k">L</span> log · <span class="k">F</span> enemy speed · <span class="k">H</span> this help${this.pad.active ? '' : ' · a gamepad works too'}</p></div>
        ${pad}
      </div>
      <div class="actions">${this.islandChoice()}<button class="btn primary" data-act="ok">Got it</button></div>
    `, { ok: () => this.closeModal() }, 'helpbox');
  }

  /** One line above the ability bar saying what the player can do right now. */
  private renderHint() {
    const el = $('hint');
    const b = this.c?.battle;
    let html = '';
    if (this.mode === 'build' && this.c.build) {
      html = this.buildHint();
    } else if (this.mode === 'deploy') {
      html = 'Click a colonist, then a tile inside the dashed line. The red <b>WAVE</b> sign shows where the first creatures come from: put your colonists right behind walls on that side (they lean out to shoot and keep the cover). Then <b>Start mission</b>.';
      if (this.threats.length) html = 'Click a colonist, then a tile inside the dashed line. They come from the red <b>WAVE</b> sign and run down the <b class="soon">orange</b>: put your colonists <b>beside</b> it, not in it, where they can hit the <b>legs</b>. Then <b>Start mission</b>.';
      if (b?.goal.kind === 'people') html = 'Put your colonists <b>in pairs</b>, right next to each other: a Skimmer cannot lift someone who has company. Then <b>Start mission</b>.';
      if (b?.nest) html = `The nest is ${esc(b.nest.where)}, at the red sign. Put your colonists on that side, but <b>not next to each other</b>: spores hang over groups. Then <b>Start mission</b>.`;
      if (b?.goal.kind === 'ship') html = 'The Walking Hill comes from the red sign, straight for the beacon. Stand to its <b>sides</b>, not in front of it, and shoot its <b>legs</b>. Then <b>Start mission</b>.';
    } else if (this.mode === 'battle' && b) {
      const u = b.units.find((x) => x.colonistId === this.selected);
      const col = this.c.colonists.find((x) => x.id === this.selected);
      const who = col?.name.split(' ')[0] ?? '';
      if (this.busy || b.phase !== 'player') html = 'The world is moving…';
      else if (this.target) html = ''; // The target panel says what to do and covers this spot.
      else if (this.aim.kind === 'point') html = `Click a creature: until the turn ends everyone has +20 to hit it, and its plates or shell do not help it. <b>Esc</b> or right-click to cancel.`;
      else if (this.aim.kind === 'wall') html = `Click a <b>green</b> tile next to ${who} for a low wall. It costs <b>1 store</b> (${this.c.stores} left) and ends ${who}'s turn. <b>Esc</b> to cancel.`;
      else if (this.aim.kind === 'snare') html = `Click a <b>green</b> tile next to ${who} for a snare. The first creature on foot to step on it is held for a turn. It is silent, and your own people step over it. <b>Esc</b> to cancel.`;
      else if (this.aim.kind === 'mend') html = `Click whoever needs a dressing, on a <b>green</b> tile: +${KIT_HP} health. <b>Esc</b> to cancel.`;
      else if (this.aim.kind === 'order') html = `Click whoever should act again, on a <b>green</b> tile: one more action, even after a shot.${col && hasPerk(col, 'quick_call') ? '' : ` It ends ${who}'s turn.`} <b>Esc</b> to cancel.`;
      else if (this.aim.kind === 'shout' && u) html = `If ${who} shouts here, it runs down the <b class="soon">orange</b> instead. Best with a rock or a wall between you. ${u.actions === 2 ? 'Point at a blue tile to see it from there. ' : ''}Click <b>${who}</b> to shout.`;
      else if (this.aim.kind === 'carry') html = this.carryHint(who);
      else if (this.aim.kind === 'throw') html = `${b.nest ? `On the nest, this counts for <b>${nestHeat(this.aim.weapon)} fire${nestHeat(this.aim.weapon) === 1 ? '' : 's'}</b>. ` : ''}Click a tile within ${col ? weaponRange(col, this.aim.weapon) : WEAPONS[this.aim.weapon].range} tiles to throw. <b>Esc</b> or right-click to cancel.`;
      else if (!u || !col) html = 'Select a colonist: click them or press <b>Tab</b>.';
      else if (u.carriedBy) html = `<span class="warn">A skimmer has ${who}.</span> With someone else, hit its legs: it sets them down. Kill it, and they fall: 2 damage. <b>Tab</b> for the next colonist.`;
      else if (u.downed) html = u.stabilized ? `${who} is down but stable. They will get up after the mission.` : `${who} is down. Move someone next to ${who} and press <b>Stabilise</b>.`;
      else if (u.actions === 0) {
        const waiting = b.units.filter((x) => !x.downed && x.actions > 0).length;
        html = waiting
          ? `${who} is done this turn. <b>Tab</b> for the next colonist (${waiting} still to act), or <b>Space</b> to end the turn.`
          : 'Everyone has acted. Press <b>Space</b> to end the turn: then the creatures move.';
      }
      else {
        const shootable = !u.shot && liveCreatures(b).some((k) => !k.burrowed && this.weaponsFor(k.id).length);
        const acts = u.actions === 2 ? '<b>2 actions</b>: click a blue tile to move, yellow to dash' : '<b>1 action</b> left: move to a blue tile';
        const why = shootable || u.shot ? null : this.noShotReason(u.colonistId);
        const ow = this.abilities().findIndex((x) => x.name === 'Overwatch') + 1;
        const shoot = shootable
          ? ', or click a <b>red-framed</b> enemy to shoot (ends the turn).'
          : why
            ? `. <span class="warn">${esc(why.short)}</span> ${why.blocked ? 'Move' : 'Move closer'}, or press <b>${ow}</b> for Overwatch: ${who} shoots the first creature that comes into sight.`
            : '.';
        const answers = this.answers(u.colonistId);
        html = answers || `${who}: ${acts}${u.shot ? '. They have taken their shot.' : shoot}`;
        if (b.ship) {
          const nth = this.abilities().findIndex((x) => x.icon === 'board') + 1;
          html = boardProblem(this.c, u.colonistId) ? `${who} has to get <b>next to the beacon</b>, under the ship. A blue tile leaves an action to climb on board.` : `${who} is at the ladder: press <b>${nth}</b> to go on board (1 action).`;
        }
        if (b.nest && !burnProblem(this.c, u.colonistId)) html = `${who} is next to the nest: press <b>${this.abilities().findIndex((x) => x.icon === 'burn') + 1}</b> to set it alight (1 action), or click it.`;
        // A cargo pod within reach is worth a mention, when there is nothing to shoot.
        if (!shootable && !answers && !this.threats.length) {
          const r = moveRange(this.c, u.colonistId);
          const pod = this.c.pods.find((p) => !p.taken && [...r.walk, ...r.dash].some((q) => samePos(q, p.pos)));
          if (pod) html += ` <span class="cargo">A cargo pod is in reach (+${pod.stores} stores): walk onto it.</span>`;
        }
      }
      // Warnings come first, whoever is selected: someone bleeding out, the target under attack.
      const warn = this.mode === 'battle' && b.phase === 'player' && !this.busy && !this.target ? this.battleWarning() : '';
      if (warn) html = `<div class="alert">${warn}</div>${html}`;
    }
    el.hidden = !html;
    el.innerHTML = html;
    this.placeToast();
  }

  /**
   * Why the selected colonist has nothing to shoot, about the nearest creature: out of range
   * (with the reach), or what blocks the view. `full` is the whole reason, for a toast.
   */
  private noShotReason(colonistId: string): { short: string; full: string; blocked: boolean } | null {
    const b = this.c.battle!;
    const u = b.units.find((x) => x.colonistId === colonistId)!;
    const st = unitStats(this.c.colonists.find((x) => x.id === colonistId)!);
    const guns = st.weapons.filter((w) => !WEAPONS[w].area && !WEAPONS[w].melee).sort((p, q) => WEAPONS[q].range - WEAPONS[p].range);
    const near = liveCreatures(b).filter((k) => !k.burrowed).sort((p, q) => Math.hypot(p.pos.x - u.pos.x, p.pos.y - u.pos.y) - Math.hypot(q.pos.x - u.pos.x, q.pos.y - u.pos.y))[0];
    if (!near || !guns.length) return null;
    const w = guns[0];
    const d = Math.round(Math.hypot(near.pos.x - u.pos.x, near.pos.y - u.pos.y));
    const full = targetProblem(this.c, colonistId, w, near.id) ?? '';
    const block = Math.hypot(near.pos.x - u.pos.x, near.pos.y - u.pos.y) <= Math.min(WEAPONS[w].range, st.sight) && !standsTall(near) ? sightBlocker(this.c.map, u.pos, near.pos) : null;
    if (block) return { short: `No clear shot: ${lowerFirst(blockerName(this.c, block))} is in the way of the nearest creature (${d} tiles).`, full, blocked: true };
    return { short: `Nothing in range yet: the nearest creature is ${d} tiles away, and the ${WEAPONS[w].name.toLowerCase()} reaches ${WEAPONS[w].range}.`, full, blocked: false };
  }

  /** While a run is about to hit something: what the selected colonist can do about it, and which key it is. Or ''. */
  private answers(id: string): string {
    const c = this.c;
    const runs = liveCreatures(c.battle!).filter((k) => k.run && !runBlocked(c, k) && runHits(c, k));
    const u = c.battle!.units.find((x) => x.colonistId === id)!;
    if (!runs.length || u.actions < 1) return '';
    const who = c.colonists.find((x) => x.id === id)!.name.split(' ')[0];
    const st = unitStats(c.colonists.find((x) => x.id === id)!);
    const abs = this.abilities();
    const nth = (icon: string) => abs.findIndex((a) => a.icon === icon) + 1;
    const spots = [u.pos, ...(u.actions === 2 ? moveRange(c, id).walk : [])];
    const legs = (at?: Vec) => (u.shot ? 0 : Math.max(0, ...runs.flatMap((k) => st.weapons.filter((w) => !WEAPONS[w].area && !targetProblem(c, id, w, k.id, at)).map((w) => shotBreakdown(c, id, w, k.id, 'legs', false, at).chance))));
    const here = legs();
    const ways: string[] = [];
    if (here) ways.push(`shoot its <b>legs</b> (${here}%)`);
    else if (spots.some((p) => legs(p))) ways.push('move, and shoot its <b>legs</b>');
    const lane = runs.flatMap((k) => k.run!);
    const free = (p: Vec) => canStand(c.map, p) && !tileAt(c.map, p.x, p.y).growth && tileAt(c.map, p.x, p.y).base !== 'ford';
    if (c.stores > 0) {
      if (lane.some((p) => !wallProblem(c, id, p))) ways.push(`<b>${nth('lowwall')}</b>: a <b>low wall</b> in the red`);
      else if (u.actions === 2 && spots.some((q) => lane.some((p) => adjacent(p, q) && free(p)))) ways.push(`walk to the red, and <b>${nth('lowwall')}</b>: a <b>low wall</b> in it`);
    }
    if (shoutTurns(c, u.pos).length && !shoutProblem(c, id)) ways.push(`<b>${nth('shout')}</b>: <b>shout</b>, and it runs at ${who}`);
    return ways.length ? `${who} can: ${ways.join(' · ')}.` : `${who} cannot reach it in time. Try someone else: <b>Tab</b>.`;
  }

  /** While choosing where to carry something: what it would change. */
  private carryHint(who: string): string {
    if (this.aim.kind !== 'carry') return '';
    const load = this.aim.load;
    if (load.kind === 'person') return `Click a marked tile: ${who} carries ${esc(this.c.colonists.find((x) => x.id === load.id)!.name.split(' ')[0])} there. <b>Esc</b> to cancel.`;
    const at = this.hover && this.carrySpot(load, this.hover);
    const until = this.shipTurn();
    if (!at) return `Point at the marked ground to see what it would win you. Every move costs the beacon ${CARRY_WEAR} health, and the ship lands ${CARRY_DELAY} turn later. <b>Esc</b> to cancel.`;
    const now = hillRace(this.c);
    const then = raceIfCarried(this.c, at);
    if (!now || !then) return 'Click to set it down here.';
    const gap = (falls: number, ship: number) => (falls > ship ? '<span class="good">the ship is there first</span>' : `<span class="warn">${ship - falls + 1} turn${ship - falls ? 's' : ''} too soon</span>`);
    return `Now it falls on turn <b>${now.falls}</b>: ${gap(now.falls, until)}. Here it falls on turn <b>${then.falls}</b>, and the ship lands on turn ${until + CARRY_DELAY}: ${gap(then.falls, until + CARRY_DELAY)}. Click to carry it here.`;
  }

  /** The most urgent warning in battle, for the top of the hint line, or ''. */
  private battleWarning(): string {
    const c = this.c;
    const b = c.battle!;
    const held = b.units.find((x) => x.carriedBy);
    if (held) {
      const who = esc(c.colonists.find((x) => x.id === held.colonistId)!.name.split(' ')[0]);
      const d = Math.min(held.pos.x, held.pos.y, c.map.w - 1 - held.pos.x, c.map.h - 1 - held.pos.y);
      const t = Math.max(1, Math.ceil(d / CARRY_SPEED));
      return `A skimmer has ${who}, and leaves the map in ${t} turn${t === 1 ? '' : 's'}. Hit its <b>legs</b>, and it sets them down. Kill it, and they fall: 2 damage.`;
    }
    const bleeding = b.units.filter((x) => x.downed && !x.stabilized).sort((p, q) => p.bleed - q.bleed);
    if (bleeding.length) {
      const u = bleeding[0];
      const who = esc(c.colonists.find((x) => x.id === u.colonistId)!.name.split(' ')[0]);
      const then = b.attack === 1 ? 'they will be carried back badly hurt' : 'they die';
      const more = bleeding.length > 1 ? ` (${bleeding.length - 1} more down)` : '';
      return `${who} is bleeding out: ${u.bleed} turn${u.bleed === 1 ? '' : 's'} left${more}. Move someone next to ${who} and press <b>Stabilise</b>, or ${then}.`;
    }
    if (b.ship) return 'The ship is here! Get everyone <b>next to the beacon</b> and on board. When the beacon falls, it has to leave, and whoever is still outside stays behind.';
    const shells = liveCreatures(b).filter(shelled).length;
    if (b.intent.kind === 'building') {
      const id = b.intent.buildingId;
      const bld = c.buildings.find((x) => x.id === id);
      if (bld && !bld.destroyed && (this.gnawed.has(id) || bld.hp * 2 < bld.maxHp)) {
        const name = capitalize(buildingName(c, id));
        const then = (b.attack === 1 || bld.kind === 'beacon' ? 'If it falls, the mission is lost.' : 'If it falls, it is gone for good.') + (shells ? ' Bullets do 1 damage to a closed shell: use <b>grenades</b> and <b>fire</b>, or <b>Overwatch</b> for when it comes up again.' : '');
        if (b.goal.kind === 'defend' || this.gnawed.has(id)) return `${name} ${this.gnawed.has(id) ? 'is under attack' : 'is badly damaged'}: ${bld.hp}/${bld.maxHp}. ${then}`;
      }
    }
    const first = (id: string) => esc(c.colonists.find((x) => x.id === id)!.name.split(' ')[0]);
    const standing = b.units.filter((x) => !x.downed && !x.carriedBy);
    const under = standing.filter((x) => hillDanger(c).some((p) => samePos(p, x.pos))).map((x) => first(x.colonistId));
    if (under.length) return `${andList(under)} ${under.length > 1 ? 'stand' : 'stands'} in the <b>red</b>, where the hill comes down next. Move out before you end your turn.`;
    const lane = runLanes(c);
    if (lane.length) {
      const inWay = standing.filter((x) => lane.some((p) => samePos(p, x.pos))).map((x) => first(x.colonistId));
      if (inWay.length) return `${andList(inWay)} ${inWay.length > 1 ? 'stand' : 'stands'} in the <b>red</b>, where a thornback runs next. Move out, or hit its <b>legs</b>: that breaks the run.`;
      const runs = liveCreatures(b).filter((k) => k.run);
      const n = runs.filter((k) => !runBlocked(c, k)).length;
      const hard = runs.some((k) => k.lured && !k.run!.some((p) => tileAt(c.map, p.x, p.y).structure));
      if (!n) return `A thornback is about to run into ${hard ? 'something harder than itself' : 'the wall in its way'}. It will lie <b>stunned</b> for a turn, with its plates open: get ready to shoot.`;
      const hits = runs.filter((k) => runHits(c, k));
      if (!hits.length) return `${n > 1 ? `${n} thornbacks are` : 'A thornback is'} about to run down the <b>red</b>, and hit nothing of yours. Stay out of it.`;
      const what = capitalize(buildingName(c, runHits(c, hits[0])!.id));
      return `${n > 1 ? `${n} thornbacks are` : 'A thornback is'} about to run down the <b>red</b>. ${what} takes ${RUN_DAMAGE} damage${hits.length > 1 ? ' from each' : ''}. Hit ${n > 1 ? 'their' : 'its'} <b>legs</b>, put a <b>low wall</b> in the red, or <b>shout</b>.`;
    }
    if (this.bites.length) {
      const x = [...this.bites].sort((p, q) => q.damage - p.damage)[0];
      const hp = c.colonists.find((q) => q.id === x.id)!.hp;
      const kinds = new Set(x.by.map((id) => b.creatures.find((k) => k.id === id)!.species));
      const what = kinds.size === 1 ? counted([...kinds][0], x.by.length) : `${x.by.length} creatures`;
      const more = this.bites.length > 1 ? ` ${this.bites.length > 2 ? 'Others are' : 'One more is'} in danger, too.` : '';
      return `<b>${first(x.id)}</b> will be bitten when you end your turn: ${what}, up to <b>${x.damage} damage</b>, and ${first(x.id)} has ${hp} health. Move ${first(x.id)} out of reach, or shoot them first.${more}`;
    }
    if (liveCreatures(b).some((k) => k.stunned)) return 'A thornback lies <b>stunned</b>, plates open: shoot it now, from any side.';
    const inSpores = standing.filter((x) => inCloud(b, x.pos));
    if (inSpores.length) {
      const names = inSpores.map((x) => `${first(x.colonistId)} (${sporeDamage(b, x)} damage)`);
      return `${andList(names)} ${names.length > 1 ? 'breathe' : 'breathes'} in <b>spores</b> when you end your turn. The more of you in one cloud, the worse for each. Step out of the purple.`;
    }
    const hill = b.creatures.find((k) => k.species === 'hill' && k.alive);
    if (hill?.kneeling) return 'The hill is on its knees, and its <b>heart is open</b>. Aim at the head: three times the damage, this turn only.';
    const race = hillRace(c);
    if (race && race.strikes - b.turn <= 1 && race.falls <= this.shipTurn()) {
      const nth = this.abilities().findIndex((x) => x.icon === 'carry') + 1;
      return `The hill is at the beacon ${race.strikes === b.turn ? '<b>when this turn ends</b>' : '<b>next turn</b>'}. Win time: hurt its <b>legs</b> until it kneels, or <b>carry the beacon</b>${nth ? ` (<b>${nth}</b>, next to it, with two actions)` : ''} away from it.`;
    }
    if (liveCreatures(b).some((k) => k.species === 'skimmer') && standing.length > 1) {
      const alone = standing.filter((x) => isAlone(b, x)).map((x) => first(x.colonistId));
      if (alone.length) return `${andList(alone)} ${alone.length > 1 ? 'stand' : 'stands'} alone: a skimmer can take ${alone.length > 2 ? 'any of them' : alone.length > 1 ? 'either of them' : 'them'}. Put colonists <b>right next to each other</b>.`;
      const out = [...new Set(liveCreatures(b).filter((k) => k.species === 'skimmer' && !k.carrying && Math.hypot(k.pos.x - 24, k.pos.y - 24) < 22).map((k) => draggedAlone(c, k.pos)?.colonistId).filter((x): x is string => !!x))].map(first);
      if (out.length) return `Nothing solid stands between ${andList(out)} and the skimmers: ${out.length > 2 ? 'any of them' : out.length > 1 ? 'either of them' : 'they'} can be <b>dragged out</b>. Put a wall, a crate, or a friend on that side, or shoot first.`;
    }
    const soon = this.threats.filter((t) => t.turns === 2);
    if (soon.length) {
      const walled = soon.every((t) => t.stops);
      return walled
        ? 'A wall stands in the <b class="soon">orange</b>, where a thornback runs in two turns. Good: keep it there, and be ready to shoot.'
        : `In two turns ${soon.length > 1 ? `${soon.length} thornbacks run` : 'a thornback runs'} down the <b class="soon">orange</b>. Get ready: shoot ${soon.length > 1 ? 'their' : 'its'} <b>legs</b>, or put a <b>low wall</b> in the orange.`;
    }
    const digging = liveCreatures(b).filter((k) => k.burrowed);
    if (digging.length) {
      const bait = [...new Set(digging.map((k) => hears(c, k)?.colonistId).filter((x): x is string => !!x))].map(first);
      return bait.length
        ? `Something is digging towards <b>${andList(bait)}</b>, the loudest it can hear. Let the others wait in silence, on <b>Overwatch</b>: as it comes up, their shots do double damage.`
        : 'Something is digging, and hears no one: it goes for what they came for. Waiting and <b>Overwatch</b> are silent. Make noise, and it follows you instead: a <b>shout</b> is the loudest.';
    }
    if (shells) {
      return `${shells > 1 ? `${shells} rootcrawlers are up, their shells` : 'A rootcrawler is up, its shell'} closed: a bullet does 1 damage. <b>Grenades</b> and <b>fire</b> get under it. Or wait on <b>Overwatch</b>: it digs in again, and shows its soft side as it comes up.`;
    }
    if ('until' in b.goal && b.turn === b.goal.until) return b.goal.kind === 'nest' ? 'Last turn: at the end of it the nest bursts.' : b.goal.kind === 'ship' ? 'The ship comes down over the beacon when this turn ends. Bring everyone <b>close to it</b> now: going on board takes one action.' : 'Last turn: hold on, the sun is coming up.';
    return '';
  }

  /**
   * The build phase's next step, one at a time. On landing it teaches walls and then the button
   * that starts the mission; later it points at whatever matters most now (a hurt colonist, an
   * unread lab), and otherwise lists the choices.
   */
  private buildHint(): string {
    const c = this.c;
    const build = c.build!;
    const left = buildPointsLeft(c);
    const pts = `${left} build point${left === 1 ? '' : 's'}`;
    const tool = this.tool ? `<b>${esc(this.buildTools().find((t) => t.tool === this.tool)?.name ?? '')}</b>: ` : '';
    if (this.tool === 'lowwall' || this.tool === 'wall') {
      const st = material(c);
      if (left < COSTS[this.tool].bp) return `${tool}no build points left. <b>Esc</b> to put the tool down, then <b>Next mission</b>.`;
      if (st < COSTS[this.tool].stores) return `${tool}no stores left for walls. Click a new wall to take it back, or <b>Esc</b> to put the tool down.`;
      return `${tool}click or drag inside the dashed line. ${COSTS[this.tool].stores} store${COSTS[this.tool].stores === 1 ? '' : 's'} each; ${pts} and ${st} store${st === 1 ? '' : 's'} left. Click a new wall to take it back. <b>Esc</b> to put the tool down.`;
    }
    if (this.tool === 'clear') return `${tool}click the pink thorn to cut it back: it eats the cover walls give. Free, ${pts} left. <b>Esc</b> to put the tool down.`;
    if (this.tool === 'repair') return `${tool}click a damaged building to repair it. <b>Esc</b> to put the tool down.`;
    if (this.tool?.startsWith('drop:')) return `${tool}click clear, level ground inside the dashed line to drop it there. <b>Esc</b> to put it down.`;
    if (notReady(c)) return `The last mission needs a <b>beacon</b>, to show the ship where to land. Press <b>${this.buildTools().length}</b>, then click clear, level ground inside the dashed line. It is free.`;
    const walls = build.placed.filter((p) => p.kind === 'wall').length;
    const stores = material(c);
    const from = this.c.map.approaches.find((a) => a.id === predictFirstWave(c).approach)!.name;
    if (c.history.length === 0) {
      if (walls === 0) return `They will come for the <b>habitat</b>, the big white building, first from <b>${esc(from)}</b> (the red sign). Walls give cover. Press <b>1</b> for a low wall, then click on the ground near the habitat.`;
      if (stores <= 0) return 'The stores are used up: walls and buildings both cost stores. Undo a wall (<b>Z</b>) to get one back, or press <b>Next mission</b>.';
      if (left > 0) return `Good: a colonist behind a wall is much harder to hit. ${pts} and ${stores} store${stores === 1 ? '' : 's'} left. Build more, or press <b>Next mission</b> when you are ready.`;
      return 'Everything is built. Press <b>Next mission</b>: you will see what is coming before it starts.';
    }
    // Everyone gets 1 HP back before the mission; only point at Heal when that is not enough.
    const hurt = c.colonists.find((x) => x.status === 'active' && x.hp + 1 < x.maxHp && build.jobs[x.id]?.kind !== 'heal' && build.jobs[x.id]?.kind !== 'rest');
    if (hurt) {
      const who = esc(hurt.name.split(' ')[0]);
      const bp = build.jobs[hurt.id]?.kind === 'build' ? ` (but then ${who} adds no build points)` : '';
      return `${who} is hurt (${hurt.hp}/${hurt.maxHp}). Everyone gets 1 HP back before the mission. For more, set ${who}'s job to <b>Heal</b> (+3) in the list on the left${bp}.`;
    }
    const lab = c.buildings.find((x) => x.kind === 'lab' && !x.destroyed);
    const xeno = c.colonists.find((x) => x.role === 'xenobiologist' && x.status === 'active');
    if (lab && xeno && c.history[c.history.length - 1]?.kills && !reportAvailable(c)) return `Give ${esc(xeno.name.split(' ')[0])} the job <b>Staff xeno lab</b> to find out what the creatures are becoming.`;
    const hab = c.buildings.find((x) => x.kind === 'habitat');
    if (hab && !hab.destroyed && hab.hp < hab.maxHp && left > 0 && stores > 0 && !build.placed.some((p) => p.kind === 'repair')) return `The habitat is damaged (${hab.hp}/${hab.maxHp}). Press <b>4</b> to repair it.`;
    if (left > 0 && stores <= 0) return `${pts} left, but no stores: walls, repairs and buildings all need stores. Cutting thorn (<b>3</b>) is free. Or press <b>Next mission</b>.`;
    const red = this.threats.filter((t) => t.hits);
    if (red.length && left > 0) return `They come for <b>${esc(buildingName(c, red[0].hits!.id))}</b>, and will line up and run down the <b class="soon">orange</b>. A low wall there stops a run: press <b>1</b>, then click in the orange. ${pts} and ${stores} store${stores === 1 ? '' : 's'} left.`;
    if (this.threats.length && left > 0) return `Good: ${this.threats.length > 1 ? 'they run' : 'it runs'} into a wall now. Keep a store or two: in a mission, one store puts up a low wall. ${pts} left. Press <b>Next mission</b> when you are ready.`;
    return left > 0
      ? `${pts} to spend: walls, cutting back thorn, repairs. Or drop a new building from orbit. The first wave comes from <b>${esc(from)}</b>. Press <b>Next mission</b> when you are ready.`
      : 'Press <b>Next mission</b> when you are ready.';
  }

  /** Red columns where the next waves come in, once their approach is known. */
  private updateWaveMarkers() {
    const b = this.c?.battle;
    if (this.mode === 'build' && this.c?.build) {
      // The first wave's approach, as things stand now, so building is not blind.
      const p = predictFirstWave(this.c);
      const ap = this.c.map.approaches.find((a) => a.id === p.approach)!;
      const what = p.wave.creatures.map((g) => counted(g.species, g.count)).join(', ');
      if (this.predicted && this.predicted !== p.approach) this.feed(`What you built changed their way in: the first wave will now come from ${ap.name}.`, 'world');
      this.predicted = p.approach;
      this.scene.setWaveMarkers(this.c, [{ at: p.at, label: `${missionDef(this.c.attack).goal.kind === 'nest' ? 'THE NEST' : 'WAVE 1'} · turn ${p.wave.turn} · ${what}`, imminent: false }]);
      return;
    }
    this.predicted = null;
    if (!b || (this.mode !== 'deploy' && this.mode !== 'battle')) {
      this.scene.setWaveMarkers(this.c, []);
      return;
    }
    const list = b.waves
      .map((w, i) => ({ w, i }))
      .filter(({ w }) => waveRevealed(b, w))
      .map(({ w, i }) => {
        const at = w.at;
        const due = w.turn - b.turn;
        const when = this.mode === 'deploy' ? `turn ${w.turn}` : due <= 0 ? 'now' : due === 1 ? 'next turn' : `turn ${w.turn}`;
        const counts = new Map<string, number>();
        for (const id of w.creatureIds) {
          const sp = b.creatures.find((k) => k.id === id)!.species;
          counts.set(sp, (counts.get(sp) ?? 0) + 1);
        }
        const what = [...counts].map(([sp, n]) => counted(sp as SpeciesId, n)).join(', ');
        return { at, label: `WAVE ${i + 1} · ${when} · ${what}`, imminent: due <= 1 };
      });
    this.scene.setWaveMarkers(this.c, list);
  }


  // ---------------------------------------------------------------- sound

  private soundAt = new Map<string, number>();

  /** A sound, at most once per short moment: instant playback would otherwise stack dozens. */
  private play(name: Parameters<typeof sfx>[0], delay = 0) {
    const go = () => {
      const now = performance.now();
      if (now - (this.soundAt.get(name) ?? -1e9) < 70) return;
      this.soundAt.set(name, now);
      sfx(name);
    };
    if (delay <= 0 || this.scene.instant) go();
    else window.setTimeout(go, (delay * 1000) / this.scene.speed);
  }

  private eventSound(e: BattleEvent) {
    const b = this.c.battle;
    const isUnit = (id: string) => !!b?.units.some((u) => u.colonistId === id);
    switch (e.t) {
      case 'move':
        if (isUnit(e.id)) this.play('move');
        break;
      case 'shot': {
        const w = WEAPONS[e.weapon];
        this.play(w.melee ? 'knife' : w.heavy ? 'shotHeavy' : 'shot');
        this.play(e.hit ? 'hit' : 'miss', w.melee ? 0.24 : 0.22);
        break;
      }
      case 'strike':
        this.play(e.kind === 'quills' ? 'shot' : 'bite');
        this.play(e.hit ? 'hurt' : 'miss', 0.24);
        break;
      case 'area':
        this.play('throw');
        this.play('blast', 0.25);
        break;
      case 'gnaw':
        this.play('gnaw');
        break;
      case 'death':
        this.play(isUnit(e.id) ? 'downed' : 'kill', 0.1);
        break;
      case 'downed':
        this.play('downed', 0.1);
        break;
      case 'arrive':
        this.play('arrive');
        break;
      case 'surface':
      case 'dig':
        this.play('surface');
        break;
      case 'stabilize':
        this.play('select');
        break;
      case 'pod':
        this.play('cargo', 0.1);
        break;
      case 'destroyed':
      case 'smash':
      case 'slam':
        this.play('blast');
        break;
      case 'kneel':
        this.play('gnaw');
        this.play('surface', 0.2);
        break;
      case 'paw':
        this.play('charge');
        break;
      case 'shout':
        this.play('shout');
        break;
      case 'carry':
        this.play('move');
        this.play('place', 0.5);
        break;
      case 'boarded':
        this.play('cargo');
        break;
      case 'liftoff':
        this.play('drop');
        break;
      case 'wall':
      case 'snare':
        this.play('place');
        break;
      case 'push':
        this.play(e.end ? 'blast' : 'move', 0.05);
        break;
      case 'snared':
        this.play('bite');
        break;
      case 'mend':
        this.play('cargo', e.thrown ? 0.4 : 0);
        break;
      case 'order':
        this.play('turn');
        break;
      case 'rise':
        this.play('arrive');
        break;
      case 'ram':
        this.play('blast');
        break;
      case 'broken':
      case 'stunned':
        this.play('surface');
        break;
      case 'drag':
        this.play('bite');
        this.play('surface', 0.15);
        break;
      case 'snatch':
        this.play('bite');
        if (e.hit) this.play('downed', 0.2);
        break;
      case 'taken':
        this.play('lose');
        break;
      case 'dropped':
      case 'revive':
      case 'point':
        this.play('select');
        break;
      case 'patch':
        this.play('place');
        break;
      case 'cast':
        this.play('throw');
        this.play('surface', 0.4);
        break;
      case 'burn':
        this.play('blast');
        break;
      case 'nestgone':
        this.play('blast', 0.1);
        break;
      case 'ship':
        this.play('drop');
        break;
      case 'phase':
        this.play(e.phase === 'enemy' ? 'world' : 'turn');
        break;
      case 'end':
        this.play(e.outcome === 'held' || e.outcome === 'withdrew' ? 'win' : 'lose', 0.3);
        break;
    }
  }

  // ---------------------------------------------------------------- camera follow

  /** The camera moved: what is under the pointer (or the gamepad cursor) may have changed. */
  private followCamera() {
    if (this.padCursor) {
      this.padTooltip();
      return;
    }
    if (!this.pointer || !this.c) return;
    const t = this.scene.pickTile(this.pointer.x, this.pointer.y);
    const changed = !this.hover || !t || !samePos(this.hover, t);
    this.hover = t;
    if (changed) this.updateOverlay();
    this.updateTooltip(this.pointer.x, this.pointer.y);
  }

  // ---------------------------------------------------------------- gamepad

  private padStart() {
    if (!this.c || (this.pad.active && this.padSeen)) return; // (nothing is drawn yet while the game loads)
    this.padSeen = true;
    this.renderAll();
  }
  private padSeen = false;

  /** The gamepad is in the panels round the map (D-pad down): the one it stands on, or null when it is on the map. */
  private padPanel: string | null = null;

  /** Everything outside the map and the bar that can be pressed or changed now, top to bottom. */
  private panelItems(): HTMLElement[] {
    return ['#jobs select', '#corner button', 'button.hud'].flatMap((q) => [...document.querySelectorAll<HTMLElement>(q)]).filter((x) => x.getClientRects().length > 0 && !(x as HTMLButtonElement).disabled);
  }
  // (the panels are drawn anew all the time: what it stands on is known by name)
  private panelKey(x: HTMLElement): string {
    return x.dataset.col ?? (x.id || x.className.split(' padfocus')[0]);
  }

  /** Shows where the gamepad stands in the panels; on the first thing there if what it stood on is gone. */
  private padPanelMark() {
    document.querySelectorAll('#jobs .padfocus, #corner .padfocus, button.hud.padfocus').forEach((x) => x.classList.remove('padfocus'));
    if (this.padPanel === null) return;
    const items = this.panelItems();
    const el = items.find((x) => this.panelKey(x) === this.padPanel) ?? items[0];
    if (!el) return this.padPanelLeave();
    this.padPanel = this.panelKey(el);
    el.classList.add('padfocus');
    el.scrollIntoView({ block: 'nearest' });
  }

  private padPanelLeave() {
    this.padPanel = null;
    $('tooltip').hidden = true;
    this.renderJobs();
    this.renderBar();
    this.renderCorner();
    this.padPanelMark();
  }

  private padPanelStep(dir: number) {
    this.renderJobs(); // (a job that was looked at and not taken is put back)
    const items = this.panelItems();
    if (!items.length) return this.padPanelLeave();
    const i = items.findIndex((x) => this.panelKey(x) === this.padPanel);
    const el = items[(i + dir + items.length) % items.length];
    this.padPanel = this.panelKey(el);
    sfx('cursor');
    $('tooltip').hidden = true;
    this.padPanelMark();
    el.onmouseenter?.(new MouseEvent('mouseenter'));
  }

  private padPanelButton(btn: PadButton) {
    const el = this.panelItems().find((x) => this.panelKey(x) === this.padPanel);
    if (btn === 'b' || !el) return this.padPanelLeave();
    if (btn === 'up' || btn === 'down') return this.padPanelStep(btn === 'up' ? -1 : 1);
    if (el instanceof HTMLSelectElement) {
      // Look first, then take it with A: another job can take back what this one has built.
      if (btn === 'left' || btn === 'right') {
        el.selectedIndex = (el.selectedIndex + (btn === 'left' ? -1 : 1) + el.options.length) % el.options.length;
        sfx('cursor');
      } else if (btn === 'a') {
        sfx('click');
        el.dispatchEvent(new Event('change'));
      }
      return;
    }
    if (btn === 'left' || btn === 'right') return this.padPanelStep(btn === 'left' ? -1 : 1);
    if (btn === 'a') el.click();
  }

  private padTooltip() {
    if (!this.padCursor || !this.c) return;
    const p = this.scene.screenOf(this.c, this.padCursor);
    this.updateTooltip(p.x, p.y + 24);
  }

  /** Move the gamepad's tile cursor one step in a screen direction. */
  private padMove(dx: number, dy: number) {
    this.padStart();
    if (!$('modal').hidden) return this.padFocusStep(dx + dy > 0 ? 1 : -1);
    if (this.mode === 'title' || !this.c) return;
    if (this.padPanel !== null) return this.padPanelButton(dy < 0 ? 'up' : dy > 0 ? 'down' : dx < 0 ? 'left' : 'right');
    if (this.target) {
      if (dx) this.padPart(dx);
      return;
    }
    const b = this.c.battle;
    const sel = b?.units.find((u) => u.colonistId === this.selected)?.pos;
    const base = this.padCursor ?? this.hover ?? sel ?? { x: 24, y: 26 };
    const yaw = this.scene.viewYaw;
    const wx = dx * Math.cos(yaw) + dy * Math.sin(yaw);
    const wz = -dx * Math.sin(yaw) + dy * Math.cos(yaw);
    const next = {
      x: Math.max(0, Math.min(this.c.map.w - 1, base.x + Math.round(wx))),
      y: Math.max(0, Math.min(this.c.map.h - 1, base.y + Math.round(wz))),
    };
    this.padCursor = next;
    this.hover = next;
    if (!this.scene.onScreen(this.scene.world(this.c, next), 0.6)) this.scene.focus(next);
    sfx('cursor');
    if (this.painting && this.mode === 'build') this.paint(next);
    this.updateOverlay();
    this.padTooltip();
  }

  private padPart(dir: number) {
    const i = PART_ORDER.indexOf(this.hoverPart);
    this.hoverPart = PART_ORDER[(i + dir + PART_ORDER.length) % PART_ORDER.length];
    sfx('cursor');
    this.renderTargetPanel();
  }

  private padButton(btn: PadButton) {
    this.padStart();
    if (!$('modal').hidden) return this.padModal(btn);
    if (!this.c || this.mode === 'title') return;
    if (btn === 'start') return this.showHelp();
    if (btn === 'back') return this.toggleLog();
    if (this.padPanel !== null && 'a b up down left right'.split(' ').includes(btn)) return this.padPanelButton(btn);
    if (btn === 'down' && !this.target) {
      this.padPanel = '';
      sfx('cursor');
      this.renderBar();
      this.renderCorner();
      return this.padPanelMark();
    }
    const b = this.c.battle;
    const battle = this.mode === 'battle' && b && b.phase === 'player' && !this.busy;

    if (this.target && this.selected && this.targetWeapon && battle) {
      if (btn === 'a' || btn === 'up') return void this.run(fire(this.c, this.selected, this.targetWeapon, this.target, this.hoverPart));
      if (btn === 'left' || btn === 'right') return this.padPart(btn === 'left' ? -1 : 1);
      if (btn === 'lt' || btn === 'rt') {
        const ws = this.weaponsFor(this.target);
        const i = ws.indexOf(this.targetWeapon);
        this.targetWeapon = ws[(i + (btn === 'lt' ? -1 : 1) + ws.length) % ws.length];
        sfx('cursor');
        return this.renderTargetPanel();
      }
    }
    switch (btn) {
      case 'a': {
        if (!this.padCursor) {
          const sel = b?.units.find((u) => u.colonistId === this.selected)?.pos;
          this.padCursor = { ...(this.hover ?? sel ?? { x: 24, y: 26 }) };
          this.hover = this.padCursor;
          this.updateOverlay();
          return this.padTooltip();
        }
        const t = this.padCursor;
        if (this.mode === 'build' && (this.tool === 'lowwall' || this.tool === 'wall' || this.tool === 'clear')) {
          const placedHere = this.c.build?.placed.some((p) => p.kind !== 'repair' && samePos(p.pos, t));
          this.painting = placedHere ? 'remove' : 'add';
          this.lastPainted = null;
          this.paint(t, true);
          this.painting = null;
          this.lastPainted = null;
          return;
        }
        return this.clickTile(t);
      }
      case 'b':
        return this.onKey(new KeyboardEvent('keydown', { key: 'Escape' }));
      case 'x':
        if (this.mode === 'build') {
          if (undoLast(this.c)) {
            sfx('remove');
            this.afterBuildChange();
          }
          return;
        }
        if (battle) return this.padNextTarget();
        return;
      case 'y':
        if (this.mode === 'build') return this.briefing();
        if (this.mode === 'deploy') return void this.startMission();
        if (battle) return this.requestEndTurn();
        return;
      case 'lb':
      case 'rb':
        return this.padCycle(btn === 'lb' ? -1 : 1);
      case 'lt':
      case 'rt':
        return this.scene.rotate(btn === 'lt' ? 1 : -1);
      case 'left':
      case 'right':
        if (this.mode === 'build') return this.padCycle(btn === 'left' ? -1 : 1);
        if (battle) {
          const n = this.abilities().length;
          if (!n) return;
          this.padAbility = (this.padAbility + (btn === 'left' ? -1 : 1) + n) % n;
          sfx('cursor');
          return this.renderBar();
        }
        return;
      case 'up':
        if (battle) {
          const a = this.abilities()[this.padAbility];
          if (a) this.useAbility(a);
        }
        return;
    }
  }

  /** LB/RB: the previous or next colonist (battle, deployment) or build tool. */
  private padCycle(dir: number) {
    const b = this.c.battle;
    if (this.mode === 'build') {
      const tools = this.buildTools().filter((t) => !t.disabled);
      if (!tools.length) return;
      const i = tools.findIndex((t) => t.tool === this.tool);
      const n = tools.length;
      this.tool = tools[i < 0 ? (dir > 0 ? 0 : n - 1) : (i + dir + n) % n].tool;
      sfx('cursor');
      this.renderBar();
      this.updateOverlay();
      return;
    }
    if (!b || (this.mode !== 'battle' && this.mode !== 'deploy')) return;
    const list = this.mode === 'battle' ? b.units.filter((u) => !u.downed && u.actions > 0) : b.units;
    if (!list.length) return;
    const i = list.findIndex((u) => u.colonistId === this.selected);
    const u = list[(i + dir + list.length) % list.length];
    this.select(u.colonistId);
    this.padCursor = { ...u.pos };
    this.hover = this.padCursor;
    this.updateOverlay();
  }

  /** X: aim at the next enemy the selected colonist can shoot, nearest first. */
  private padNextTarget() {
    const b = this.c.battle!;
    const u = b.units.find((x) => x.colonistId === this.selected);
    if (!u) return this.toast('Select a colonist first: LB or RB.');
    const list = liveCreatures(b)
      .filter((k) => !k.burrowed && this.weaponsFor(k.id).length > 0)
      .sort((p, q) => Math.hypot(p.pos.x - u.pos.x, p.pos.y - u.pos.y) - Math.hypot(q.pos.x - u.pos.x, q.pos.y - u.pos.y));
    if (!list.length) return this.toast(this.noShotReason(u.colonistId)?.full || 'Nothing to shoot yet.');
    const i = list.findIndex((k) => k.id === this.target);
    this.openTarget(list[(i + 1) % list.length].id);
  }

  /** The gamepad in a dialog: the D-pad or stick moves between its buttons, A presses, B backs out. */
  private padModal(btn: PadButton) {
    const m = $('modal');
    const items = [...m.querySelectorAll<HTMLElement>('button, select')];
    const cur = items.findIndex((x) => x.classList.contains('padfocus'));
    const focused = items[cur];
    if (focused?.tagName === 'SELECT' && (btn === 'left' || btn === 'right')) {
      const sel = focused as HTMLSelectElement;
      sel.selectedIndex = Math.max(0, Math.min(sel.options.length - 1, sel.selectedIndex + (btn === 'left' ? -1 : 1)));
      sel.dispatchEvent(new Event('change'));
      sfx('cursor');
      return;
    }
    if (btn === 'up' || btn === 'left') return this.padFocusStep(-1);
    if (btn === 'down' || btn === 'right') return this.padFocusStep(1);
    if (btn === 'a') {
      // A choice that lasts is never made blind: the first press only shows which one is picked.
      if (!focused && m.querySelector('.choice')) return this.padFocusStep(1);
      const target = focused && focused.tagName === 'BUTTON' ? focused : m.querySelector<HTMLElement>('.btn.primary') ?? m.querySelector<HTMLElement>('.choice') ?? items[items.length - 1];
      target?.click();
      return;
    }
    if (btn === 'b' || btn === 'start') {
      const back = m.querySelector<HTMLElement>('[data-act="back"], [data-act="cancel"], [data-act="no"], [data-act="ok"]');
      back?.click();
    }
  }

  private padFocusStep(dir: number) {
    const items = [...$('modal').querySelectorAll<HTMLElement>('button, select')];
    if (!items.length) return;
    const cur = items.findIndex((x) => x.classList.contains('padfocus'));
    const next = cur < 0 ? items.findIndex((x) => x.classList.contains('primary')) : (cur + dir + items.length) % items.length;
    items.forEach((x) => x.classList.remove('padfocus'));
    const el = items[Math.max(0, next)];
    el.classList.add('padfocus');
    el.focus({ preventScroll: false });
    sfx('cursor');
  }

  /** A short list of what the gamepad does right now, shown above the corner button once a pad is used. */
  private padLegend(): string {
    if (!this.pad.active) return '';
    const row = (k: string, v: string) => `<span class="pk">${k}</span><span>${v}</span>`;
    if (this.padPanel !== null) return [row('▲ ▼', 'from one to the next'), this.mode === 'build' && this.jobsMatter() ? row('◀ ▶', 'look at another job') : '', row('A', 'take it'), row('B', 'back to the map')].join('');
    const panels = row('▼', this.mode === 'build' && this.jobsMatter() ? 'jobs and buttons' : 'buttons');
    if (this.mode === 'build') return [row('Stick', 'cursor'), row('A', 'place or use the tool'), row('◀ ▶ LB RB', 'tool'), row('X', 'undo'), row('B', 'put the tool down'), panels, row('Y', 'next mission')].join('');
    if (this.mode === 'deploy') return [row('Stick', 'cursor'), row('A', 'pick or place'), row('LB RB', 'colonist'), panels, row('Y', 'start mission')].join('');
    if (this.mode === 'battle') return [row('Stick', 'cursor'), row('A', 'move or select'), row('X', 'aim at an enemy'), row('◀ ▶ ▲', 'ability'), row('LB RB', 'colonist'), row('LT RT · R stick', 'camera'), panels, row('Y', 'end turn'), row('Start', 'help')].join('');
    return '';
  }

  // ---------------------------------------------------------------- helpers

  weaponsFor(creatureId: string): WeaponId[] {
    if (!this.selected || !this.c.battle?.units.some((u) => u.colonistId === this.selected)) return [];
    const st = unitStats(this.c.colonists.find((x) => x.id === this.selected)!);
    return st.weapons.filter((w) => !WEAPONS[w].area && canTarget(this.c, this.selected!, w, creatureId));
  }

  private selectNext(cycle = false) {
    const b = this.c.battle;
    if (!b) return;
    const ready = b.units.filter((u) => !u.downed && u.actions > 0);
    if (!ready.length) return;
    const i = ready.findIndex((u) => u.colonistId === this.selected);
    this.selected = cycle || i < 0 ? ready[(i + 1) % ready.length].colonistId : ready[i].colonistId;
    this.target = null;
    if (cycle) {
      this.renderAll();
      this.frameSquad();
    }
  }

  private toastAt = -1e9;
  private toastTimer = 0;

  /**
   * A short message just above the hint line (or the target panel). It stays about six
   * seconds, or until the next key or click. 'deny' is a refusal (red, with a sound).
   */
  private toast(text: string, kind: 'deny' | 'info' = 'deny') {
    if (!text) return;
    if (kind === 'deny') sfx('deny');
    const el = $('toast');
    el.textContent = text;
    el.className = kind;
    el.hidden = false;
    this.toastAt = performance.now();
    this.placeToast();
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => (el.hidden = true), 6000);
  }

  /** Keep the toast above whatever sits over the bar: the hint line or the target panel. */
  private placeToast() {
    const el = $('toast');
    if (el.hidden) return;
    let top = window.innerHeight - 92;
    for (const id of ['hint', 'targetpanel']) {
      const x = $(id);
      if (!x.hidden) top = Math.min(top, x.getBoundingClientRect().top);
    }
    el.style.bottom = `${window.innerHeight - top + 8}px`;
  }

  /** A short message at the top of the screen that fades; everything also goes to the log. */
  private feed(text: string, tone: string = 'neutral') {
    this.log(text, tone);
    const box = $('feed');
    // the same thing twice in a row is one line with a count
    const last = box.lastElementChild as HTMLElement | null;
    if (last && last.dataset.text === text && !last.classList.contains('fade')) {
      last.dataset.n = String(Number(last.dataset.n) + 1);
      last.textContent = `${text} ×${last.dataset.n}`;
      return;
    }
    const el = document.createElement('div');
    Object.assign(el.dataset, { text, n: '1' });
    el.className = tone;
    el.textContent = text;
    box.appendChild(el);
    while (box.children.length > 3) box.firstElementChild!.remove();
    window.setTimeout(() => el.classList.add('fade'), 5000);
    window.setTimeout(() => el.remove(), 5700);
  }

  private log(text: string, tone: string) {
    const el = document.createElement('div');
    el.className = tone;
    el.textContent = text;
    const box = $('log-lines');
    box.appendChild(el);
    box.scrollTop = box.scrollHeight;
  }

  private logRule(text: string) {
    const el = document.createElement('div');
    el.className = 'rule';
    el.textContent = text;
    $('log-lines').appendChild(el);
  }

  private toggleLog() {
    this.logOpen = !this.logOpen;
    $('logdrawer').hidden = !this.logOpen;
    if (this.logOpen) $('log-lines').scrollTop = $('log-lines').scrollHeight;
    this.renderIntel();
  }

  private modal(html: string, actions: Record<string, () => void>, cls = '') {
    const m = $('modal');
    m.innerHTML = `<div class="mbox${cls ? ` ${cls}` : ''}">${html}</div>`;
    m.hidden = false;
    m.querySelectorAll<HTMLButtonElement>('[data-act]').forEach((b) => (b.onclick = () => (b.dataset.act === 'island' ? this.toIsland() : actions[b.dataset.act!]?.())));
    if (this.pad?.active) (m.querySelector('.btn.primary') ?? m.querySelector('.choice'))?.classList.add('padfocus');
  }

  /** Opened from the island: a way back to it in the title and help dialogs, where a gamepad reaches it (modal()). */
  private islandChoice(): string {
    return couch?.back ? '<button class="btn" data-act="island">Back to Couch</button>' : '';
  }

  private closeModal() {
    $('modal').hidden = true;
  }

  // ---------------------------------------------------------------- rendering

  renderAll() {
    // Whom the diggers hear changes with every step the squad takes.
    if (this.c?.battle && this.mode === 'battle' && !this.busy) this.scene.refreshLabels(this.c);
    this.threats = this.c && !this.busy ? this.findThreats() : [];
    const b = this.c?.battle;
    this.bites = b && this.mode === 'battle' && !this.busy && b.phase === 'player' ? comingBites(this.c).filter((x) => this.badBites(x)) : [];
    this.renderHint();
    this.updateWaveMarkers();
    this.renderSigns();
    this.renderObjective();
    this.renderHostiles();
    this.renderSquad();
    this.renderBar();
    this.renderCorner();
    this.renderTargetPanel();
    this.renderJobs();
    this.renderIntel();
    this.updateOverlay();
    this.padPanelMark();
  }

  /** The runs to show: in battle the ones to come this turn and next, before it the first wave's. */
  private findThreats(): Threat[] {
    const c = this.c;
    const wallIn = (lane: Vec[]) => cutLane(c, lane).find((p) => tileAt(c.map, p.x, p.y).structure) ?? null;
    if (this.mode === 'build' || this.mode === 'deploy') {
      const intent = this.mode === 'build' ? chooseIntent(c) : c.battle!.intent;
      const hits = intent.kind === 'building' ? c.buildings.find((x) => x.id === intent.buildingId) ?? null : null;
      return firstRuns(c).map((r) => ({ at: r.at, lane: cutLane(c, r.lane), turns: r.turn, hits: wallIn(r.lane) ? null : hits, stops: wallIn(r.lane) }));
    }
    const b = c.battle;
    if (this.mode !== 'battle' || !b || b.phase !== 'player') return [];
    const target = b.intent.kind === 'building' ? b.intent.buildingId : '';
    const out: Threat[] = [];
    for (const k of liveCreatures(b)) {
      if (k.run) {
        const into = k.lured?.into;
        out.push({ at: k.pos, lane: cutLane(c, k.run), turns: 1, hits: runHits(c, k), stops: wallIn(k.run) ?? (into && runBlocked(c, k) ? into : null) });
        continue;
      }
      const next = comingRun(c, k);
      if (next) out.push({ at: next.at, from: k.pos, lane: cutLane(c, next.lane), turns: 2, hits: wallIn(next.lane) ? null : c.buildings.find((x) => x.id === target) ?? null, stops: wallIn(next.lane) });
    }
    return out;
  }

  /** Bites worth a warning: several on one person, or enough to put them down. */
  private badBites(x: Coming): boolean {
    return x.by.length > 1 || x.damage >= this.c.colonists.find((q) => q.id === x.id)!.hp;
  }

  /** What is about to be run into, said on the spot: how much, and when. */
  private renderSigns() {
    const signs: Sign[] = [];
    const show = !this.busy && this.aim.kind !== 'shout' && $('modal').hidden && (this.mode === 'build' || this.mode === 'deploy' || this.mode === 'battle');
    if (show) {
      for (const turns of [...new Set(this.threats.map((t) => t.turns))].sort()) {
        const mine = this.threats.filter((t) => t.turns === turns);
        const early = this.mode !== 'battle';
        const when = early ? `end of turn ${turns}` : turns === 1 ? 'when this turn ends' : 'in 2 turns';
        for (const bld of new Set(mine.map((t) => t.hits))) {
          if (!bld) continue;
          const n = mine.filter((t) => t.hits === bld).length;
          // Two signs over one building: the later one a little lower.
          const later = signs.some((q) => q.kind === 'now');
          signs.push({ at: { x: bld.pos.x + Math.floor((bld.size - 1) / 2), y: bld.pos.y + (later ? bld.size : 0) }, lift: later ? 0.5 : 2.6, kind: turns === 1 && !early ? 'now' : 'soon', text: `${n > 1 ? `${n} × ` : ''}−${RUN_DAMAGE} · ${when}` });
        }
        for (const t of mine) if (t.stops) signs.push({ at: t.stops, lift: 1.3, kind: 'good', text: 'it crashes here' });
      }
    }
    if (show && this.mode === 'battle') {
      for (const x of this.bites) {
        const u = this.c.battle!.units.find((q) => q.colonistId === x.id)!;
        const falls = x.damage >= this.c.colonists.find((q) => q.id === x.id)!.hp;
        signs.push({ at: u.pos, lift: 2.5, kind: falls ? 'now' : 'soon', text: `${x.by.length} bite${x.by.length > 1 ? 's' : ''} · up to −${x.damage}` });
      }
      const race = hillRace(this.c);
      const beacon = beaconOf(this.c);
      if (race && beacon && this.aim.kind !== 'carry' && race.strikes - this.c.battle!.turn <= 2 && !this.c.battle!.ship) {
        const n = race.strikes - this.c.battle!.turn;
        signs.push({ at: beacon.pos, lift: 4.6, kind: n === 0 ? 'now' : 'soon', text: `−${SPECIES.hill.gnaw} · ${n === 0 ? 'when this turn ends' : `in ${n + 1} turns`}` });
      }
    }
    this.scene.setSigns(this.c, signs);
  }

  private renderObjective() {
    const el = $('objective');
    const c = this.c;
    // After the last mission there is nothing left to prepare for.
    el.hidden = this.mode === 'title' || this.mode === 'ending' || (this.mode === 'aftermath' && !!campaignOver(c));
    if (this.mode === 'build' || this.mode === 'aftermath' || this.mode === 'ending') {
      const hab = c.buildings.find((b) => b.kind === 'habitat');
      const bp = c.build ? `${buildPointsLeft(c)} / ${buildPointsTotal(c)}` : '—';
      el.innerHTML = `
        <div class="kicker">${c.history.length === 0 ? 'Landing' : `After mission ${c.history.length}`} · build phase</div>
        <div class="main">Prepare for mission ${Math.min(c.attack, c.totalAttacks)} of ${c.totalAttacks}</div>
        <div class="row"><span>Build points</span><b>${bp}</b></div>
        <div class="row"><span>Stores</span><b class="${material(c) === 0 ? 'empty' : ''}">${material(c)}</b></div>
        ${this.comingFor()}
        ${hab ? `<div class="row"><span>Habitat</span><b>${hab.destroyed ? 'destroyed' : `${hab.hp}/${hab.maxHp}`}</b></div>` : ''}
        ${c.build ? `<div class="row wave"><span>First wave from</span><b>${esc(c.map.approaches.find((a) => a.id === predictFirstWave(c).approach)!.name)}</b></div>` : ''}`;
      return;
    }
    const b = c.battle;
    if (!b) return;
    const what = b.intent.kind === 'building' ? buildingName(c, b.intent.buildingId) : 'the colonists';
    const bld = b.intent.kind === 'building' ? c.buildings.find((x) => x.id === (b.intent as { buildingId: string }).buildingId) : null;
    const low = !!bld && bld.hp * 2 < bld.maxHp;
    const hit = !!bld && this.gnawed.has(bld.id) && this.mode === 'battle';
    // What the runs shown in red would take off it: marked on its bar before it happens.
    const risk = bld && !this.busy ? Math.min(bld.hp, RUN_DAMAGE * this.threats.filter((t) => t.turns === 1 && t.hits === bld && this.mode === 'battle').length) : 0;
    const meter = bld
      ? this.bar(esc(capitalize(what)) + (risk ? ' · if they run' : hit ? ' · under attack' : ''), bld.destroyed ? 'destroyed' : `${bld.hp}/${bld.maxHp}${risk ? ` → ${bld.hp - risk}` : ''}`, bld.hp / bld.maxHp, `${low ? ' low' : ''}${hit ? ' hit' : ''}`, risk / bld.maxHp)
      : '';
    if (this.mode === 'deploy') {
      el.innerHTML = `
        <div class="kicker">Mission ${b.attack} of ${c.totalAttacks} · deployment</div>
        <div class="main">${esc(this.missionText(b.attack, missionDef(b.attack).order))}</div>${meter}
        <div class="row"><span>Waves on turns</span><b>${b.waves.map((w) => w.turn).join(', ')}</b></div>
        ${this.dareRow()}<div class="row"><span>Place everyone inside the dashed line</span></div>`;
      return;
    }
    const nw = nextWave(b);
    // (whoever is on the map: those of a later wave are counted with that wave)
    const left = liveCreatures(b).length;
    el.innerHTML = `
      <div class="kicker">Mission ${b.attack} of ${c.totalAttacks} · turn ${b.turn}</div>
      <div class="main">${b.ship ? 'Get everyone on board!' : esc(this.missionText(b.attack, missionDef(b.attack).order))}</div>${meter}${this.goalRows()}${this.dareRow()}
      <div class="row wave"><span>${left} hostile${left === 1 ? '' : 's'} here</span><b>${nw ? `${nw.creatureIds.length} more on turn ${nw.turn}` : 'no more waves'}</b></div>
      ${nw && waveRevealed(b, nw) ? `<div class="row wave spare"><span>From ${esc(this.c.map.approaches.find((a) => a.id === nw.approach)!.name)}</span></div>` : ''}`;
  }

  /** A bar with its name and its number written on it; `risk` is the share about to be lost. */
  private bar(name: string, value: string, share: number, cls = '', risk = 0): string {
    return `<div class="meter${cls}"><div style="width:${100 * share}%"></div>${risk ? `<i class="risk" style="left:${100 * (share - risk)}%;width:${100 * risk}%"></i>` : ''}<span>${name}</span><b>${value}</b></div>`;
  }

  /** Before a mission: the building they will come for, so that no one finds out when it is too late to build. */
  private comingFor(): string {
    const c = this.c;
    if (!c.build || !c.history.length) return '';
    const goal = missionDef(c.attack).goal.kind;
    const intent = chooseIntent(c);
    if (goal === 'nest' || intent.kind !== 'building') return '';
    const bld = c.buildings.find((x) => x.id === intent.buildingId)!;
    return `<div class="row wave"><span>They come for</span><b>${esc(buildingName(c, bld.id))} ${bld.hp}/${bld.maxHp}</b></div>`;
  }

  /** The dare taken on, what it asks for, and how it stands. */
  private dareRow(): string {
    const b = this.c.battle!;
    const d = dareState(this.c, b);
    if (!d || !b.dare) return '';
    const mark = d.state === 'kept' ? '✓ ' : d.state === 'broken' ? '✗ ' : '';
    // What it asks for is said until the first turn is over; after that the count says it.
    const what = this.mode === 'deploy' || b.turn === 1 ? `<div class="row dare-what"><span>${esc(DARES[b.dare].text)}</span></div>` : '';
    return `<div class="row dare-row ${d.state}" title="${esc(DARES[b.dare].text)}"><span>Dare · ${esc(DARES[b.dare].name)}</span><b>${mark}${esc(d.count)}</b></div>${what}`;
  }

  /** The mission's own counters: turns to go, the nest, who is left, the hill's knees. */
  private goalRows(): string {
    const b = this.c.battle!;
    const row = (k: string, v: string, bad = false) => `<div class="row"><span>${k}</span><b class="${bad ? 'empty' : ''}">${v}</b></div>`;
    let out = '';
    if (b.nest) {
      out += this.bar('The nest', `${b.nest.hp} fire${b.nest.hp === 1 ? '' : 's'} to go`, b.nest.hp / b.nest.maxHp, ' foe');
      const up = b.units.filter((u) => !u.downed && !u.carriedBy).length;
      const need = Math.ceil(b.nest.hp / Math.max(1, up));
      const time = 'until' in b.goal ? b.goal.until - b.turn + 1 : 99;
      out += row(up > 1 ? `All ${up} of you beside it` : 'One of you beside it', `${need} turn${need === 1 ? '' : 's'}`, need >= time);
    }
    if (b.ship) {
      const inside = b.ship.aboard.length;
      out += row('On board', `${inside} of ${inside + b.units.length}`);
    } else if ('until' in b.goal && !(b.goal.kind === 'ship' && hillRace(this.c))) {
      // (with the Hill on its way the row of turns says when the ship lands)
      const n = b.goal.until - b.turn;
      const what = { sunrise: 'Sunrise', nest: 'The nest bursts', ship: 'The ship lands' }[b.goal.kind];
      out += row(what, n <= 0 ? 'at the end of this turn' : `in ${n + 1} turns`, b.goal.kind === 'nest' && n < 3);
    }
    if (b.goal.kind === 'people') {
      const safe = b.units.filter((u) => !u.downed).length;
      const lose = Math.ceil(b.startCount / 2);
      out += row('Still with you', `${safe} of ${b.startCount}`, safe <= b.startCount - lose + 1);
      out += row('Lost if', `${lose} are taken or down`);
    }
    const hill = b.creatures.find((k) => k.species === 'hill' && k.alive && k.arrived);
    if (hill) {
      const legs = hill.legHurt ?? 0;
      const need = kneelAt(this.c);
      out += this.raceRow();
      out += this.bar('The Walking Hill', `${hill.hp}/${hill.maxHp}`, hill.hp / hill.maxHp, ' foe');
      out += hill.kneeling ? this.bar('It kneels', 'its heart is open', 1, ' legs') : this.bar('Hurt its legs', `${legs} of ${need}, then it kneels`, Math.min(1, legs / need), ' legs');
    }
    return out;
  }

  private renderHostiles() {
    const el = $('hostiles');
    el.innerHTML = '';
    const b = this.c.battle;
    if (!b || this.mode !== 'battle') return;
    for (const k of liveCreatures(b)) {
      const d = document.createElement('button');
      const targetable = !k.burrowed && this.weaponsFor(k.id).length > 0;
      d.className = `hostile${targetable ? ' targetable' : ''}${k.burrowed ? ' under' : ''}${this.target === k.id ? ' sel' : ''}`;
      d.dataset.id = k.id;
      const hp = k.burrowed ? '' : k.maxHp > 8 ? `<span class="hp long"><i style="width:${(100 * k.hp) / k.maxHp}%"></i></span>` : `<span class="hp">${Array.from({ length: k.maxHp }, (_, i) => `<i class="${i < k.hp ? 'on' : ''}"></i>`).join('')}</span>`;
      d.innerHTML = icon(k.burrowed ? 'burrowed' : k.species, 22) + hp;
      const name = k.burrowed ? 'Something underground' : `${SPECIES[k.species].name} · ${k.hp}/${k.maxHp}`;
      d.setAttribute('aria-label', name);
      d.onmouseenter = (e) => {
        this.showTip(`<b class="world">${esc(name)}</b>${k.burrowed ? this.diggerNow(k) : this.shotSummary(k.id) || ''}`, e.clientX - 200, e.clientY + 10);
      };
      d.onmouseleave = () => ($('tooltip').hidden = true);
      if (!k.burrowed) d.onclick = () => this.openTarget(k.id);
      el.appendChild(d);
    }
  }

  private renderSquad() {
    const root = $('squad');
    root.innerHTML = '';
    if (this.mode === 'title' || this.mode === 'build') return;
    const c = this.c;
    const b = c.battle;
    const strip = document.createElement('div');
    strip.className = 'strip';
    for (const col of c.colonists) {
      const u = b?.units.find((x) => x.colonistId === col.id);
      const m = document.createElement('div');
      const done = u && !u.downed && u.actions === 0 && this.mode === 'battle';
      m.className = `mini${this.selected === col.id ? ' sel' : ''}${col.status !== 'active' ? ' dead' : ''}${u?.downed ? ' down' : ''}${done ? ' done' : ''}`;
      const cv = document.createElement('canvas');
      drawPortrait(cv, col);
      m.appendChild(cv);
      m.insertAdjacentHTML('beforeend', `<div class="hpbar"><div style="width:${(100 * col.hp) / col.maxHp}%"></div></div>`);
      if (u && this.mode === 'battle' && !u.downed) m.insertAdjacentHTML('beforeend', `<div class="ap">${[0, 1].map((i) => `<i class="${i < u.actions ? 'on' : ''}"></i>`).join('')}</div>`);
      m.title = col.status === 'taken' ? `${col.name}: taken` : col.name;
      if (u && col.status === 'active') m.onclick = () => this.select(col.id);
      strip.appendChild(m);
    }
    root.appendChild(strip);
    const col = c.colonists.find((x) => x.id === this.selected);
    const u = b?.units.find((x) => x.colonistId === this.selected);
    if (!col || !u) return;
    const card = document.createElement('div');
    card.className = 'card';
    const cv = document.createElement('canvas');
    drawPortrait(cv, col);
    const info = document.createElement('div');
    const status = u.carriedBy ? 'In a skimmer\'s claws' : u.downed ? (u.stabilized ? 'Down · stable' : `Down · bleeding out in ${u.bleed}`) : col.retired ? `${ROLES[col.role].name} · cannot fight` : ROLES[col.role].name;
    const scars = col.scars.map((s) => `<span class="chip scar" title="${esc(SCARS[s].effect)}">${SCARS[s].name}</span>`).join('');
    info.innerHTML = `<div class="name">${esc(col.name)}</div><div class="role">${esc(status)}</div>
      <div class="hp">${Array.from({ length: col.maxHp }, (_, i) => `<i class="${i < col.hp ? 'on' : ''}"></i>`).join('')}</div>
      <div class="chips">${u.overwatch ? '<span class="chip tac">overwatch</span>' : ''}${(col.perks ?? []).map((x) => `<span class="chip perk" title="${esc(PERKS[x].effect)}">${PERKS[x].name}</span>`).join('')}${scars}</div>`;
    card.append(cv, info);
    root.appendChild(card);
  }

  /**
   * The race of the last mission, as a row of turns: the Hill walks, stops at what is in its way, strikes the
   * beacon, and the beacon falls. Is the ship there first?
   */
  private raceRow(race = hillRace(this.c), until = this.shipTurn()): string {
    const b = this.c.battle!;
    if (!race) return '';
    const last = Math.min(Math.max(race.falls, b.ship ? 0 : until), b.turn + 15);
    let cells = '';
    for (let t = b.turn; t <= last; t++) {
      const what = t === race.falls ? 'falls' : t >= race.strikes && t < race.falls ? 'hit' : t < race.strikes ? 'walk' : '';
      cells += `<i class="${what}${!b.ship && t === until ? ' ship' : ''}">${t === race.falls ? '✕' : !b.ship && t === until ? '▲' : ''}</i>`;
    }
    const late = until - race.falls + 1;
    // The words under the boxes are their key as well: the cross, and the ship.
    const falls = race.falls <= b.turn ? 'falls when this turn ends' : `falls turn ${race.falls}`;
    const key = b.ship
      ? `<span class="empty">✕ The beacon ${falls}</span>`
      : late > 0
        ? `<span class="empty">✕ ${capitalize(falls)}: ${late} too soon</span><b>▲ ship turn ${until}</b>`
        : `<span>✕ ${capitalize(falls)}</span><b class="good">▲ ship turn ${until}: there first</b>`;
    return `<div class="race" aria-hidden="true">${cells}</div><div class="row key">${key}</div>${race.others ? `<div class="row"><span>Others biting the beacon</span><b class="empty">−${race.others} a turn</b></div>` : ''}`;
  }

  private shipTurn(): number {
    const g = this.c.battle!.goal;
    return g.kind === 'ship' ? g.until : 0;
  }

  private abilities(): { name: string; icon: string; sub: string; disabled: boolean; why: string; active: boolean; count?: number; run: () => void }[] {
    const b = this.c.battle;
    if (!b || !this.selected) return [];
    const u = b.units.find((x) => x.colonistId === this.selected);
    if (!u || u.downed || u.carriedBy) return [];
    const col = this.c.colonists.find((x) => x.id === u.colonistId)!;
    const who = col.name.split(' ')[0];
    const idle = this.busy || b.phase !== 'player';
    // Why nothing at all, or no shooting, can be done now; '' when it can.
    const wait = idle ? 'Wait: the world is moving.' : u.actions < 1 ? `${who} has no actions left this turn.` : '';
    const noShot = wait || (u.shot ? `${who} has taken their shot this turn. They can still move.` : '');
    const st = unitStats(col);
    const off = (why: string) => ({ disabled: !!why, why });
    const out: ReturnType<App['abilities']> = [];
    for (const w of st.weapons) {
      const def = WEAPONS[w];
      const charges = u.charges[w];
      const active = (this.aim.kind === 'aim' || this.aim.kind === 'throw') && this.aim.weapon === w;
      out.push({
        name: def.name,
        icon: w,
        sub: def.area ? `${def.category}, lands on a tile, no roll, ${charges ?? 0} left` : def.melee ? `${def.category}, adjacent only` : `${def.category}, range ${def.range}${w === 'shotgun' ? `. Within 3 tiles a hit throws it ${hasPerk(col, 'hard_push') ? PUSH.hard : PUSH.tiles} tiles back; against a wall or over an edge it hurts more` : ''}`,
        ...off(noShot || (def.area && (charges ?? 0) <= 0 ? `No ${def.name.toLowerCase()} left for this mission.` : '')),
        active,
        count: def.area ? charges ?? 0 : undefined,
        run: () => {
          this.target = null;
          if (active) this.aim = { kind: 'move' };
          else if (def.area) this.aim = { kind: 'throw', weapon: w };
          else {
            this.aim = { kind: 'aim', weapon: w };
            // Like XCOM: go straight to the nearest target you can hit.
            const k = liveCreatures(b).filter((q) => canTarget(this.c, u.colonistId, w, q.id)).sort((p, q) => Math.hypot(p.pos.x - u.pos.x, p.pos.y - u.pos.y) - Math.hypot(q.pos.x - u.pos.x, q.pos.y - u.pos.y))[0];
            if (k) return this.openTarget(k.id);
            // Nothing to shoot: say so, and stay ready to move.
            this.aim = { kind: 'move' };
            const near = liveCreatures(b).filter((q) => !q.burrowed).sort((p, q) => Math.hypot(p.pos.x - u.pos.x, p.pos.y - u.pos.y) - Math.hypot(q.pos.x - u.pos.x, q.pos.y - u.pos.y))[0];
            const why = near ? targetProblem(this.c, u.colonistId, w, near.id) ?? '' : '';
            const ow = this.abilities().findIndex((x) => x.name === 'Overwatch') + 1;
            this.toast(near ? `Nothing to shoot with the ${def.name.toLowerCase()}. ${why}${/^Out of range/.test(why) ? ` Move closer, or press ${ow} for Overwatch.` : ''}` : 'Nothing to shoot yet.');
          }
          this.renderAll();
        },
      });
    }
    out.push({
      name: 'Overwatch',
      icon: 'overwatch',
      sub: `Keep watch: during the world's turn, shoot the first creature that moves into sight (a little less accurate, −15, except at flyers).${st.weapons.includes('shotgun') ? ' With the shotgun, the first that comes within 3 tiles: a hit throws it back, and ends its walk.' : ''}`,
      ...off(noShot || (st.weapons.every((w) => WEAPONS[w].area || WEAPONS[w].melee) ? `${who} has no gun they can use.` : '')),
      active: u.overwatch,
      run: () => void this.run(overwatch(this.c, u.colonistId)),
    });
    const wall = wallProblem(this.c, u.colonistId);
    out.push({
      name: 'Low wall',
      icon: 'lowwall',
      sub: `Put up a low wall on a tile next to ${who}: cover, something to hold on to, and a Thornback's run ends against it. Costs 1 store, and ends ${who}'s turn. You have ${this.c.stores}.`,
      ...off(wait || (wall ?? '')),
      active: this.aim.kind === 'wall',
      count: this.c.stores,
      run: () => {
        this.target = null;
        this.aim = this.aim.kind === 'wall' ? { kind: 'move' } : { kind: 'wall' };
        this.renderAll();
      },
    });
    // Only where something listens.
    if (b.creatures.some((k) => k.alive && (k.species === 'rootcrawler' || (k.species === 'thornback' && b.intent.kind === 'building')))) {
      out.push({
        name: 'Shout',
        icon: 'shout',
        sub: `Louder than a shot. A Thornback about to run, within ${SHOUT_TILES} tiles, runs at ${who} instead: at a rock or a wall, if one stands between. What digs follows ${who}. 1 action.`,
        ...off(wait || (shoutProblem(this.c, u.colonistId) ?? '')),
        active: this.aim.kind === 'shout',
        run: () => {
          this.target = null;
          // With a Thornback listening, first show where it would run; the second press does it.
          if (this.aim.kind === 'shout' || !shoutTurns(this.c, u.pos).length) return this.doShout();
          this.aim = { kind: 'shout' };
          this.renderAll();
        },
      });
    }
    const hurt = b.units.find((x) => x.downed && canStabilize(this.c, u.colonistId, x.colonistId));
    if (hurt) {
      out.push({
        name: 'Stabilise',
        icon: 'stabilise',
        sub: hasPerk(col, 'medic') && !hurt.revived ? `Get ${this.c.colonists.find((x) => x.id === hurt.colonistId)!.name.split(' ')[0]} back on their feet with 3 health. 1 action.` : `Stop ${this.c.colonists.find((x) => x.id === hurt.colonistId)!.name.split(' ')[0]} bleeding out. 1 action.`,
        ...off(wait),
        active: false,
        run: () => void this.run(stabilize(this.c, u.colonistId, hurt.colonistId)),
      });
    }
    /** A button that waits for a click on the map, and is put away when pressed again. */
    const pick = (kind: 'snare' | 'mend' | 'order') => () => {
      this.target = null;
      this.aim = this.aim.kind === kind ? { kind: 'move' } : { kind };
      this.renderAll();
    };
    if (startingSnares(col)) {
      out.push({
        name: 'Snare',
        icon: 'snare',
        sub: `Lay a snare on a tile next to ${who}, without a sound. The first creature on foot to step on it stops there, and cannot walk in its next turn. A Thornback on the run falls, and lies stunned. 1 action.`,
        ...off(wait || (snareProblem(this.c, u.colonistId) ?? '')),
        active: this.aim.kind === 'snare',
        count: snaresLeft(this.c, u.colonistId),
        run: pick('snare'),
      });
    }
    if (startingKits(col)) {
      const able = mendTargets(this.c, u.colonistId);
      out.push({
        name: 'Dressing',
        icon: 'mend',
        sub: `+${KIT_HP} health for ${who}, or for someone ${hasPerk(col, 'throw_kit') ? `within ${KIT_THROW} tiles; someone who is down stops bleeding` : 'on a tile next to them'}. 1 action.`,
        ...off(wait || (mendProblem(this.c, u.colonistId) ?? '')),
        active: this.aim.kind === 'mend',
        count: kitsLeft(this.c, u.colonistId),
        // With only one person it can be for, there is nothing to choose.
        run: able.length === 1 ? () => void this.run(mend(this.c, u.colonistId, able[0].colonistId)) : pick('mend'),
      });
    }
    if (col.role === 'signaller' && !col.retired) {
      out.push({
        name: 'Order',
        icon: 'order',
        sub: `Call to someone within ${ORDER_RANGE} tiles: they get one more action, even if they have shot. ${hasPerk(col, 'quick_call') ? '1 action' : `Ends ${who}'s turn`}, once a turn, and it is as loud as a shot.`,
        ...off(wait || (orderProblem(this.c, u.colonistId) ?? '')),
        active: this.aim.kind === 'order',
        run: pick('order'),
      });
    }
    if (hasPerk(col, 'point_out')) {
      out.push({
        name: 'Point out',
        icon: 'point_out',
        sub: PERKS.point_out.effect + ' 1 action.',
        ...off(wait),
        active: this.aim.kind === 'point',
        run: () => {
          this.target = null;
          this.aim = this.aim.kind === 'point' ? { kind: 'move' } : { kind: 'point' };
          this.renderAll();
        },
      });
    }
    if (hasPerk(col, 'patch')) {
      const p = patchProblem(this.c, u.colonistId);
      out.push({
        name: 'Repair',
        icon: 'repair',
        sub: 'Mend 4 health of a building next to you. 1 action.',
        ...off(wait || (typeof p === 'string' ? p : '')),
        active: false,
        count: u.patches ?? PATCH_USES,
        run: () => void this.run(patchBuilding(this.c, u.colonistId)),
      });
    }
    const load = loads(this.c, u.colonistId).find((x) => x.kind === 'person' && !b.ship) ?? (b.goal.kind === 'ship' && !b.ship && beaconOf(this.c) ? ({ kind: 'beacon' } as Load) : loads(this.c, u.colonistId)[0]);
    if (load && !(load.kind === 'beacon' && b.ship)) {
      const what = load.kind === 'person' ? this.c.colonists.find((x) => x.id === load.id)!.name.split(' ')[0] : 'the beacon';
      out.push({
        name: 'Carry',
        icon: 'carry',
        sub: load.kind === 'person'
          ? `Pick ${what} up and walk as far as one action goes. Takes both actions. ${what} still needs to be stabilised.`
          : `Pick the beacon up and set it down somewhere else, as far as one action goes. Takes both actions, and costs the beacon ${CARRY_WEAR} health. The ship has to find it again: it lands ${CARRY_DELAY} turn later. The Hill turns after it.`,
        ...off(wait || (carryProblem(this.c, u.colonistId, load) ?? (carrySpots(this.c, u.colonistId, load).length ? '' : 'There is no free place in reach.'))),
        active: this.aim.kind === 'carry',
        run: () => {
          this.target = null;
          this.aim = this.aim.kind === 'carry' ? { kind: 'move' } : { kind: 'carry', load };
          this.renderAll();
        },
      });
    }
    if (b.ship) {
      const along = b.units.find((x) => x.downed && adjacent(x.pos, u.pos));
      out.push({
        name: 'Board',
        icon: 'board',
        sub: `Up the ladder, next to the beacon${along ? `, with ${this.c.colonists.find((x) => x.id === along.colonistId)!.name.split(' ')[0]}` : ''}. 1 action. Whoever is on board is safe.`,
        ...off(boardProblem(this.c, u.colonistId) ?? ''),
        active: false,
        run: () => void this.run(board(this.c, u.colonistId)),
      });
    }
    if (b.nest) {
      out.push({
        name: 'Burn nest',
        icon: 'burn',
        sub: `Set the nest alight, standing next to it. ${b.nest.hp} more to go. 1 action, once a turn each. The flamer counts for ${nestHeat('flamer')} fires and a grenade for ${nestHeat('grenade')}, from further off.`,
        ...off(burnProblem(this.c, u.colonistId) ?? ''),
        active: false,
        count: b.nest.hp,
        run: () => void this.run(burnNest(this.c, u.colonistId)),
      });
    }
    return out;
  }

  /**
   * The build tools, each with what it costs in stores (shown on its button) and, when it
   * cannot be used, why (shown when hovered or clicked).
   */
  private buildTools(): { tool: Tool; name: string; icon: string; sub: string; cost: string; disabled: boolean; why: string }[] {
    const c = this.c;
    const ws = workshopStaffed(c);
    const have = material(c);
    const left = c.build ? buildPointsLeft(c) : 0;
    const st = (n: number) => `${n} store${n === 1 ? '' : 's'}`;
    const pts = (n: number) => `${n} build point${n === 1 ? '' : 's'}`;
    const short = (need: number) => `Needs ${st(need)}; you have ${have}. Walls and buildings both use stores: undo a wall (Z) to get stores back.`;
    const noPts = (need: number) => (left < need ? `Needs ${pts(need)}; ${left} left. Builders make build points: set more jobs to Build.` : '');
    const out: ReturnType<App['buildTools']> = [
      { tool: 'lowwall', name: 'Low wall', icon: 'lowwall', cost: st(COSTS.lowwall.stores), sub: `Half cover, can be vaulted. Costs ${pts(COSTS.lowwall.bp)} and ${st(COSTS.lowwall.stores)}. Drag to paint; click again to undo.`, disabled: false, why: have < COSTS.lowwall.stores ? short(COSTS.lowwall.stores) : noPts(COSTS.lowwall.bp) },
      { tool: 'wall', name: 'Full wall', icon: 'wall', cost: st(COSTS.wall.stores), sub: `Full cover, blocks movement and sight; a colonist right behind it leans out to shoot. Costs ${pts(COSTS.wall.bp)} and ${st(COSTS.wall.stores)}.`, disabled: !ws, why: !ws ? (c.colonists.some((x) => x.role === 'engineer' && x.status === 'active') ? 'Needs a workshop, with the engineer\'s job set to Staff workshop.' : 'Needs a workshop and an engineer, and you have no engineer.') : have < COSTS.wall.stores ? short(COSTS.wall.stores) : noPts(COSTS.wall.bp) },
      { tool: 'clear', name: 'Clear thorn', icon: 'clear', cost: 'free', sub: `Cut back the world's growth. Costs ${pts(COSTS.clear.bp)}, no stores.`, disabled: !!noPts(COSTS.clear.bp), why: noPts(COSTS.clear.bp) },
      { tool: 'repair', name: 'Repair', icon: 'repair', cost: st(COSTS.repair.stores), sub: `Click a building: +${REPAIR_HP} HP for ${pts(COSTS.repair.bp)} and ${st(COSTS.repair.stores)}.`, disabled: have < COSTS.repair.stores || left < COSTS.repair.bp, why: have < COSTS.repair.stores ? short(COSTS.repair.stores) : noPts(COSTS.repair.bp) },
    ];
    for (const kind of beaconDue(c) ? [...DROPPABLE, LAST_DROP] : DROPPABLE) {
      const def = BUILDINGS[kind];
      const exists = c.buildings.some((b) => b.kind === kind);
      const why = exists ? 'Already dropped.' : c.stores < def.cost ? `Needs ${st(def.cost)}; you have ${c.stores}.${c.build?.placed.some((p) => p.kind !== 'clear') ? ' Undo walls or repairs (Z) to get stores back.' : ''}` : '';
      out.push({
        tool: `drop:${kind}`,
        name: capitalize(def.name.replace('Xeno ', '')),
        icon: kind,
        cost: exists ? 'dropped' : def.cost ? st(def.cost) : 'free',
        sub: `${def.gives}${def.needs ? ` Needs ${def.needs === 'engineer' ? 'an' : 'a'} ${ROLES[def.needs].name.toLowerCase()}${c.colonists.some((x) => x.role === def.needs && x.status === 'active') ? '' : ', <b>and you have none</b>'}.` : ''} ${def.cost ? `Costs ${st(def.cost)}, no build points.` : 'Free.'} Irreversible.`,
        disabled: !!why,
        why,
      });
    }
    return out;
  }

  private renderBar() {
    const bar = $('bar');
    bar.innerHTML = '';
    const add = (o: { name: string; icon: string; sub: string; disabled: boolean; off?: boolean; cost?: string; active: boolean; key: string; count?: number; onClick: () => void }) => {
      const b = document.createElement('button');
      b.className = `ab${o.active ? ' active' : ''}${o.off ? ' off' : ''}${o.cost ? ' build' : ''}`;
      b.disabled = o.disabled;
      if (o.off) b.setAttribute('aria-disabled', 'true');
      b.innerHTML = `<span class="key">${o.key}</span>${o.count !== undefined ? `<span class="cnt">${o.count}</span>` : ''}${icon(o.icon)}<span class="lbl">${esc(o.name)}</span>${o.cost ? `<span class="cost">${esc(o.cost)}</span>` : ''}`;
      b.onclick = o.onClick;
      // Above the bar and the hint line, so it never covers them.
      b.onmouseenter = () => {
        const [what, why] = o.sub.split('\n');
        this.showTipAbove(`<b>${esc(o.name)}</b>${esc(what)}${why ? `<div class="bad">${esc(why)}</div>` : ''}`, b);
      };
      b.onmouseleave = () => ($('tooltip').hidden = true);
      bar.appendChild(b);
    };
    if (this.mode === 'build') {
      this.buildTools().forEach((t, i) => {
        if (i === 4) bar.insertAdjacentHTML('beforeend', '<span class="bar-sep"></span>');
        add({
          ...t,
          disabled: false,
          // Greyed whenever it cannot act now; walls stay selectable, to click new ones away.
          off: t.disabled || !!t.why,
          sub: t.why ? `${t.sub}\n${t.why}` : t.sub,
          active: this.tool === t.tool,
          key: String(i + 1),
          onClick: () => (t.disabled ? this.toast(t.why) : this.setTool(t.tool)),
        });
      });
      bar.insertAdjacentHTML('beforeend', '<span class="bar-sep"></span>');
      if (this.pad.active) {
        const i = this.buildTools().findIndex((t) => t.tool === this.tool);
        if (i >= 0 && this.padPanel === null) bar.querySelectorAll('.ab')[i]?.classList.add('padfocus');
      }
      add({ name: 'Undo', icon: 'undo', sub: 'Undo the last thing placed this phase (Z). Drops cannot be undone.', disabled: !this.c.build?.placed.length, active: false, key: 'Z', onClick: () => undoLast(this.c) && this.afterBuildChange() });
      return;
    }
    if (this.mode === 'deploy') return;
    if (this.mode !== 'battle') return;
    const abs = this.abilities();
    this.padAbility = Math.min(this.padAbility, Math.max(0, abs.length - 1));
    // Never a dead button: one that cannot be used now is greyed, and says why.
    abs.forEach((a, i) => add({ ...a, disabled: false, off: a.disabled, sub: a.why ? `${a.sub}\n${a.why}` : a.sub, key: String(i + 1), onClick: () => this.useAbility(a) }));
    if (this.pad.active && this.padPanel === null) bar.querySelectorAll('.ab')[this.padAbility]?.classList.add('padfocus');
  }

  private renderCorner() {
    const el = $('corner');
    el.innerHTML = '';
    const legend = this.padLegend();
    if (legend) el.insertAdjacentHTML('beforeend', `<div class="padlegend">${legend}</div>`);
    const btn = (label: string, sub: string, ico: string, onClick: () => void, disabled = false) => {
      const b = document.createElement('button');
      b.className = 'commit';
      b.disabled = disabled;
      b.innerHTML = `${icon(ico, 20)}<span>${label}<small>${sub}</small></span>`;
      b.onclick = onClick;
      el.appendChild(b);
    };
    if (this.mode === 'build') btn('Next mission', `mission ${this.c.attack} of ${this.c.totalAttacks}`, 'next', () => this.briefing());
    if (this.mode === 'deploy') btn('Start mission', 'positions are final', 'next', () => void this.startMission());
    if (this.mode === 'battle') {
      const sp = document.createElement('button');
      sp.className = 'speed';
      sp.textContent = `Enemy speed ${this.scene.speed === 1 ? '1×' : '2.5×'} (F)`;
      sp.onclick = () => {
        this.scene.speed = this.scene.speed === 1 ? 2.5 : 1;
        this.renderCorner();
      };
      el.appendChild(sp);
      const b = this.c.battle!;
      if (b.nest && b.nest.hp > 0) {
        const back = document.createElement('button');
        const why = turnBackProblem(this.c);
        back.className = `speed back${why ? ' off' : ''}`;
        back.textContent = 'Turn back';
        back.onclick = () => this.askTurnBack();
        back.onmouseenter = () => this.showTipAbove(`<b>Turn back</b>Give up the nest and stay alive: the mission is lost and the ship comes ${SHIP_DELAY} turns later, but everyone inside the dashed line lives.${why ? `<div class="bad">${esc(why)}</div>` : ''}`, back);
        back.onmouseleave = () => ($('tooltip').hidden = true);
        el.appendChild(back);
      }
      btn('End turn', 'Space', 'endturn', () => this.requestEndTurn(), this.busy || b.phase !== 'player');
    }
    if (this.padPanel) this.padPanelMark();
  }

  private renderTargetPanel() {
    const p = $('targetpanel');
    if (this.mode !== 'battle' || !this.target || !this.selected || !this.targetWeapon || this.busy) {
      p.hidden = true;
      return;
    }
    const b = this.c.battle!;
    const k = b.creatures.find((x) => x.id === this.target);
    const weapons = k?.alive ? this.weaponsFor(k.id) : [];
    if (!k || !weapons.length) {
      p.hidden = true;
      return;
    }
    if (!weapons.includes(this.targetWeapon)) this.targetWeapon = weapons[0];
    const w = this.targetWeapon;
    const sp = SPECIES[k.species];
    const flags = [k.slowed ? 'slowed' : '', k.blinded > 0 ? 'blind' : '', k.burning ? 'burning' : '', k.marked ? 'pointed out' : '', k.kneeling ? 'heart open' : '', k.run ? 'about to run' : '', k.stunned ? 'stunned' : '', k.held ? 'snared' : '', k.carrying ? 'carrying someone' : ''].filter(Boolean).join(', ');
    const parts = PART_ORDER.map((part, i) => {
      const bd = shotBreakdown(this.c, this.selected!, w, k.id, part);
      // Say when a hit is enough to kill, not only for the head: a torso hit often is.
      const dmg = bd.damage >= 99 ? 'kills' : bd.damage >= k.hp ? `${bd.damage} dmg · <b class="kill">kills</b>` : `${bd.damage} dmg`;
      const focus = this.pad.active && part === this.hoverPart ? ' padfocus' : '';
      return `<button class="part${focus}" data-part="${part}"><kbd>${i + 1}</kbd><div class="pname">${PARTS[part].name}</div><div class="pct">${bd.chance}%</div><div class="eff">${dmg}${bd.effect && bd.effect !== 'kills' ? ` · ${bd.effect}` : ''}</div></button>`;
    }).join('');
    const brk = (part: BodyPart) => {
      const bd = shotBreakdown(this.c, this.selected!, w, k.id, part);
      return `<span class="effect">${esc(partEffect(k.species, part))}</span>${PARTS[part].name}: ${bd.parts.map((x) => `<span class="${x.value < 0 ? 'neg' : x.value > 0 && x.label !== 'Aim' ? 'pos' : ''}">${esc(x.label)} ${x.value > 0 && x.label !== 'Aim' ? '+' : ''}${x.value}</span>`).join('')} = <b>${bd.chance}%</b>`;
    };
    p.innerHTML = `
      <h3>${sp.name} · ${k.hp}/${k.maxHp}${flags ? ` · ${flags}` : ''}<span>the roll is honest</span></h3>
      ${weapons.length > 1 ? `<div class="weapons">${weapons.map((x) => `<button data-w="${x}" class="${x === w ? 'active' : ''}">${WEAPONS[x].name}</button>`).join('')}</div>` : `<div class="weapons"><button class="active">${WEAPONS[w].name}</button></div>`}
      <div class="parts">${parts}</div>
      <div class="breakdown">${brk(this.hoverPart)}</div>
      <div class="howto">${this.pad.active ? '<b>◀ ▶</b> pick a body part, <b>A</b> to shoot, <b>LT</b>/<b>RT</b> weapon, <b>X</b> next enemy, <b>B</b> cancel' : 'Click a body part or press <b>1</b>–<b>4</b> to shoot. <b>Esc</b> or right-click to cancel.'}</div>`;
    p.hidden = false;
    this.placeToast();
    p.querySelectorAll<HTMLButtonElement>('[data-w]').forEach((el) => (el.onclick = () => {
      this.targetWeapon = el.dataset.w as WeaponId;
      this.renderTargetPanel();
    }));
    p.querySelectorAll<HTMLButtonElement>('[data-part]').forEach((el) => {
      el.onmouseenter = () => {
        this.hoverPart = el.dataset.part as BodyPart;
        p.querySelector('.breakdown')!.innerHTML = brk(this.hoverPart);
      };
      el.onclick = () => void this.run(fire(this.c, this.selected!, w, k.id, el.dataset.part as BodyPart));
    });
  }

  private renderJobs() {
    const el = $('jobs');
    const c = this.c;
    // On landing everyone builds, and nothing else would do anything until a lab or workshop is
    // dropped, so the list only appears once there is a real choice to make.
    if (this.mode !== 'build' || !c.build || !this.jobsMatter()) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    const rows = c.colonists.filter((x) => x.status === 'active').map((col) => {
      const job = c.build!.jobs[col.id] ?? { kind: 'rest' };
      const opts = this.jobOptions(col.id).map((o) => `<option value="${o.value}" ${o.value === this.jobValue(job) ? 'selected' : ''}>${esc(o.label)}</option>`).join('');
      const scars = col.scars.length ? ` · ${col.scars.map((s) => SCARS[s].name).join(', ')}` : '';
      // Build points are the builder's own: show how many of theirs are spent.
      const used = pointsUsedBy(c, col.id);
      const pts = job.kind === 'build' ? ` · ${used}/${pointsOf(c, col.id)} points used` : '';
      return `<div class="job"><canvas data-portrait="${col.id}"></canvas><div class="who">${esc(col.name.split(' ')[0])}<span>${ROLES[col.role].name} · ${col.hp}/${col.maxHp}${esc(scars)}${pts}</span></div><select data-col="${col.id}">${opts}</select></div>`;
    }).join('');
    el.innerHTML = `<h4>Jobs this phase</h4>${rows}`;
    // Right under the objective, however many lines that has, and above the tools: on a low screen it scrolls.
    const top = $('objective').getBoundingClientRect().bottom + 8;
    el.style.top = `${top}px`;
    el.style.maxHeight = `${Math.max(90, window.innerHeight - top - 88)}px`;
    el.querySelectorAll<HTMLCanvasElement>('canvas[data-portrait]').forEach((cv) => drawPortrait(cv, c.colonists.find((x) => x.id === cv.dataset.portrait)!));
    el.querySelectorAll<HTMLSelectElement>('select[data-col]').forEach((s) => (s.onchange = () => {
      const id = s.dataset.col!;
      const job = this.parseJob(s.value);
      const back = jobTakesBack(c, id, job);
      const why = setJob(c, id, job);
      if (why) this.toast(why);
      else if (back.length) {
        // Their points paid for this; without the points it comes down. Say so.
        this.toast(takeBackMessage(c, id, back), 'info');
        this.feed(takeBackMessage(c, id, back), 'colony');
        this.afterBuildChange();
      } else this.autosave();
      this.renderAll();
    }));
  }

  /** Is there any job worth choosing besides Build? */
  private jobsMatter(): boolean {
    const c = this.c;
    if (c.history.length > 0) return true;
    return c.buildings.some((b) => !b.destroyed && (b.kind === 'lab' || b.kind === 'workshop'));
  }

  private jobOptions(colId: string): { value: string; label: string }[] {
    const c = this.c;
    const col = c.colonists.find((x) => x.id === colId)!;
    const infirmary = c.buildings.some((b) => b.kind === 'infirmary' && !b.destroyed);
    const out = [
      { value: 'build', label: `${JOB_LABEL.build} (+${ROLES[col.role].buildPoints} points)` },
      { value: 'heal', label: infirmary ? 'Heal (full, infirmary)' : 'Heal (+3)' },
      { value: 'rest', label: `${JOB_LABEL.rest} (+2)` },
    ];
    for (const b of c.buildings) {
      if (b.destroyed) continue;
      if (b.kind === 'lab' || b.kind === 'workshop') out.push({ value: `staff:${b.id}`, label: `Staff ${BUILDINGS[b.kind].name.toLowerCase()}` });
      const old = b.kind === 'infirmary' && col.role === 'medic' ? scarToHeal(c) : null;
      if (old) out.push({ value: `staff:${b.id}`, label: `Infirmary: heal ${old.who.name.split(' ')[0]}'s ${SCARS[old.scar].name.toLowerCase()}` });
    }
    if (canTrain(col)) {
      for (const r of Object.keys(ROLES) as RoleId[]) if (r !== col.role) out.push({ value: `train:${r}`, label: `Retrain: ${ROLES[r].name.toLowerCase()}` });
    }
    // A builder whose points are spent: say what each other job would take back, before it happens.
    if (c.build) {
      for (const o of out) {
        const back = jobTakesBack(c, colId, this.parseJob(o.value));
        if (back.length) o.label += ` · takes back ${placementsPhrase(back)}`;
      }
    }
    return out;
  }

  private jobValue(j: Job): string {
    if (j.kind === 'staff') return `staff:${j.buildingId}`;
    if (j.kind === 'train') return `train:${j.role}`;
    return j.kind;
  }

  private parseJob(v: string): Job {
    const [k, arg] = v.split(':');
    if (k === 'staff') return { kind: 'staff', buildingId: arg };
    if (k === 'train') return { kind: 'train', role: arg as RoleId };
    if (k === 'build' || k === 'heal') return { kind: k };
    return { kind: 'rest' };
  }

  private renderIntel() {
    const el = $('intel');
    const c = this.c;
    // Nothing to read before the first mission: no bodies yet.
    if (this.mode !== 'build' || this.c.history.length === 0) {
      el.hidden = true;
      return;
    }
    el.hidden = this.logOpen;
    const last = c.history[c.history.length - 1];
    const lab = c.buildings.find((b) => b.kind === 'lab');
    const xeno = c.colonists.find((x) => x.role === 'xenobiologist' && x.status === 'active');
    let report: string;
    if (!last) report = '<div class="report none">No bodies yet. Nothing has come.</div>';
    else if (reportAvailable(c)) {
      const lines = dissectionReport(c.kills.filter((k) => k.attack === last.attack), last.adaptation);
      if (last.adaptation) this.known.add(last.adaptation.id);
      report = `<div class="report">${lines.map((l) => `<p>${esc(l)}</p>`).join('')}<p class="muted">— ${esc(xeno?.name ?? 'the lab')}</p></div>`;
    } else if (!lab || lab.destroyed) report = '<div class="report none">There is no xeno lab. Whatever they are becoming, you will find out when they come.</div>';
    else if (!xeno) report = '<div class="report none">No one left can read the bodies.</div>';
    else report = `<div class="report none">The bodies are in the lab. Give ${esc(xeno.name.split(' ')[0])} the job of staffing it to read them.</div>`;
    const known = [...this.known].map((id) => ADAPTATIONS.find((a) => a.id === id)!);
    el.innerHTML = `<h4>Dissection</h4>${report}${known.length ? `<h4 style="margin-top:8px">What you know they have become</h4>${known.map((a) => `<div class="report">${a.name}: ${esc(a.effect)}</div>`).join('')}` : ''}`;
  }

  // ---------------------------------------------------------------- overlay + tooltip

  updateOverlay() {
    const c = this.c;
    if (!c) return;
    const o: OverlaySpec = { hover: this.hover };
    let previews: { at: Vec; text: string; good: boolean }[] = [];
    if (!this.busy && (this.mode === 'build' || this.mode === 'deploy' || this.mode === 'battle')) o.runs = this.threats.map((t) => ({ at: t.at, from: t.from, lane: t.lane, next: t.turns === 1 && this.mode === 'battle', hits: t.hits, stops: t.stops }));
    if (this.mode === 'build') {
      o.outline = ZONE;
      o.marks = (c.build?.placed ?? []).flatMap((p) => (p.kind === 'repair' ? [] : [p.pos]));
      const h = this.hover;
      if (h && this.tool) {
        if (this.tool.startsWith('drop:')) {
          const kind = this.tool.slice(5) as BuildingKind;
          const size = BUILDINGS[kind].size;
          const tiles: Vec[] = [];
          for (let y = h.y; y < h.y + size; y++) for (let x = h.x; x < h.x + size; x++) tiles.push({ x, y });
          o.footprint = { tiles, valid: canDrop(c, kind, h) };
        } else if (this.tool !== 'repair') {
          o.preview = { tiles: [h], valid: this.toolProblem(h) === null };
        }
      }
    }
    if (this.mode === 'deploy' && c.battle) {
      o.outline = ZONE;
      const zone: Vec[] = [];
      for (let y = ZONE.y0; y <= ZONE.y1; y++) for (let x = ZONE.x0; x <= ZONE.x1; x++) if (canStand(c.map, { x, y })) zone.push({ x, y });
      o.zone = zone;
      o.selected = c.battle.units.find((x) => x.colonistId === this.selected)?.pos ?? null;
      o.danger = hillDanger(c);
      if (this.hover && canDeployAt(c, this.hover, this.selected ?? undefined)) o.cover = this.hover;
    }
    if (this.mode === 'battle' && c.battle && !this.busy && c.battle.phase === 'player') {
      const b = c.battle;
      o.danger = hillDanger(c);
      o.digs = liveCreatures(b).filter((k) => k.burrowed).map((k) => ({ from: k.pos, to: digsFor(c, k), heard: !!hears(c, k) }));
      const u = b.units.find((x) => x.colonistId === this.selected);
      if (u && !u.downed && !u.carriedBy) {
        o.selected = u.pos;
        // Where the ladder comes down.
        const beacon = b.ship ? beaconOf(c) : null;
        if (beacon) o.home = areaTiles(c, beacon.pos, 2).filter((p) => touchesBuilding(p, beacon) && canStand(c.map, p));
        if (this.aim.kind === 'move' && u.actions > 0) {
          const r = moveRange(c, u.colonistId);
          o.walk = r.walk;
          o.dash = r.dash;
          const h = this.hover;
          o.targets = liveCreatures(b).filter((k) => !k.burrowed && this.weaponsFor(k.id).length > 0).map((k) => k.pos);
          if (h && (r.walk.some((p) => samePos(p, h)) || r.dash.some((p) => samePos(p, h)))) {
            const st = unitStats(c.colonists.find((x) => x.id === u.colonistId)!);
            o.path = pathTo(reach(c.map, u.pos, st.mobility * 2, colonistMoveOpts(b, c.colonists.find((x) => x.id === u.colonistId))), h);
            o.cover = h;
            // From there: which enemies could this colonist shoot, how well, and would they be flanked?
            // Moving costs one action, dashing both; a shot needs one left after the move.
            const left = u.actions - (r.dash.some((p) => samePos(p, h)) ? 2 : 1);
            const preview = this.previewFrom(u.colonistId, h);
            o.targets = preview.map((p) => p.at);
            // Dashing (or walking on the last action) leaves nothing to shoot with: no numbers then.
            previews = left <= 0 ? [] : preview;
          }
        } else if (this.aim.kind === 'aim') {
          const w = this.aim.weapon;
          o.targets = liveCreatures(b).filter((k) => canTarget(c, u.colonistId, w, k.id)).map((k) => k.pos);
        } else if (this.aim.kind === 'point') {
          o.targets = liveCreatures(b).filter((k) => !pointProblem(c, u.colonistId, k.id)).map((k) => k.pos);
        } else if (this.aim.kind === 'wall') {
          o.zone = wallTiles(c, u.colonistId);
          if (this.hover && adjacent(this.hover, u.pos)) o.preview = { tiles: [this.hover], valid: wallProblem(c, u.colonistId, this.hover) === null };
        } else if (this.aim.kind === 'snare') {
          o.zone = snareTiles(c, u.colonistId);
          if (this.hover && adjacent(this.hover, u.pos)) o.preview = { tiles: [this.hover], valid: snareProblem(c, u.colonistId, this.hover) === null };
        } else if (this.aim.kind === 'mend') {
          o.zone = mendTargets(c, u.colonistId).map((t) => t.pos);
        } else if (this.aim.kind === 'order') {
          o.zone = b.units.filter((t) => !orderProblem(c, u.colonistId, t.colonistId)).map((t) => t.pos);
        } else if (this.aim.kind === 'shout') {
          // Where they would run if this colonist shouted from here, or from the tile pointed at.
          const walk = u.actions === 2 ? moveRange(c, u.colonistId).walk : [];
          o.walk = walk;
          const from = this.hover && walk.some((p) => samePos(p, this.hover!)) ? this.hover : u.pos;
          const turned = shoutTurns(c, from);
          o.runs = turned.map((k) => {
            const { lane, into } = lureLane(c, k, from);
            const cut = cutLane(c, lane);
            const wall = cut.find((p) => tileAt(c.map, p.x, p.y).structure) ?? null;
            const bld = !wall && into ? c.buildings.find((x) => x.id === tileAt(c.map, into.x, into.y).buildingId) ?? null : null;
            return { at: k.pos, lane: cut, next: false, hits: bld, stops: wall ?? (bld ? null : into) };
          });
        } else if (this.aim.kind === 'carry') {
          const load = this.aim.load;
          const spots = carrySpots(c, u.colonistId, load);
          const wide = load.kind === 'beacon' ? [0, 1] : [0];
          const all = new Map<number, Vec>();
          for (const q of spots) for (const dy of wide) for (const dx of wide) all.set((q.at.y + dy) * 1000 + q.at.x + dx, { x: q.at.x + dx, y: q.at.y + dy });
          o.walk = [...all.values()];
          const at = this.hover && this.carrySpot(load, this.hover);
          if (at) o.footprint = { tiles: wide.flatMap((dy) => wide.map((dx) => ({ x: at.x + dx, y: at.y + dy }))), valid: true };
        } else if (this.aim.kind === 'throw' && this.hover) {
          o.area = areaTiles(c, this.hover, WEAPONS[this.aim.weapon].radius);
          o.areaValid = canThrow(c, u.colonistId, this.aim.weapon, this.hover);
        }
      }
      if (this.target) {
        const k = b.creatures.find((x) => x.id === this.target);
        if (k) o.targets = [k.pos];
        // Where a shotgun would throw it.
        const push = k && u && this.targetWeapon ? pushFrom(c, u.colonistId, this.targetWeapon, k) : null;
        if (push && !samePos(push.to, k!.pos)) o.preview = { tiles: [push.to], valid: true };
      }
    }
    this.scene.setOverlay(c, o);
    this.scene.setPreviewLabels(c, previews);
  }

  /** Enemies the colonist could shoot from `at`, with the best body-shot chance and whether they'd be flanked. */
  private previewFrom(colonistId: string, at: Vec): { at: Vec; text: string; good: boolean }[] {
    const b = this.c.battle!;
    const st = unitStats(this.c.colonists.find((x) => x.id === colonistId)!);
    const out: { at: Vec; text: string; good: boolean }[] = [];
    for (const k of liveCreatures(b)) {
      if (k.burrowed) continue;
      let best = -1;
      for (const w of st.weapons) {
        if (WEAPONS[w].area || targetProblem(this.c, colonistId, w, k.id, at)) continue;
        best = Math.max(best, shotBreakdown(this.c, colonistId, w, k.id, 'torso', false, at).chance);
      }
      if (best < 0) continue;
      const flanked = !adjacent(at, k.pos) && !standsTall(k) && coverAgainst(this.c.map, k.pos, at) === 0 && !plated(k, at);
      out.push({ at: k.pos, text: `${best}%`, good: flanked });
    }
    return out;
  }

  /** What stops the current build tool acting on this tile, or null. */
  private toolProblem(p: Vec): string | null {
    const c = this.c;
    if (!c.build) return 'Not building.';
    if (this.tool === 'lowwall' || this.tool === 'wall') {
      const why = buildBlocked(c, p, this.tool);
      if (why) return why;
      if (this.tool === 'wall' && !workshopStaffed(c)) return 'Needs a workshop staffed by the engineer.';
      if (buildPointsLeft(c) < COSTS[this.tool].bp) return 'No build points left.';
      if (material(c) < COSTS[this.tool].stores) return notEnoughStores(c, COSTS[this.tool].stores);
      return null;
    }
    if (this.tool === 'clear') {
      if (!tileAt(c.map, p.x, p.y).growth) return 'No growth there.';
      if (buildPointsLeft(c) < COSTS.clear.bp) return 'No build points left.';
      return null;
    }
    return null;
  }

  /** What a creature underground is doing, for its hover card. */
  private diggerNow(k: Creature): string {
    const u = hears(this.c, k);
    const who = u ? esc(this.c.colonists.find((x) => x.id === u.colonistId)!.name.split(' ')[0]) : '';
    return `<div class="muted">It cannot be shot until it surfaces. It is blind, and follows the loudest colonist within ${HEARING} tiles.</div><div>${who ? `Now it hears <b>${who}</b>.` : 'Now it hears no one, and goes for what they came for.'}</div>`;
  }

  /** What is special about this creature right now, as it affects the selected colonist. */
  private creatureNow(k: Creature): string {
    const b = this.c.battle!;
    const out: string[] = [];
    const u = b.units.find((x) => x.colonistId === this.selected && !x.downed && !x.carriedBy);
    if (k.carrying) out.push(`<div class="bad">It has ${esc(this.c.colonists.find((x) => x.id === k.carrying)!.name.split(' ')[0])}.</div>`);
    if (k.run) out.push(runBlocked(this.c, k) ? '<div class="good">It is about to run into a wall. It will lie stunned for a turn, plates open.</div>' : '<div class="bad">It is about to run down the red. A hit in the legs breaks its run for good, a low wall in the red stuns it, and a shout turns it.</div>');
    if (k.held) out.push('<div class="good">Snared: it cannot walk until its next turn is over. It still bites whoever is next to it.</div>');
    if (k.stunned) out.push('<div class="good">Stunned: it loses its next turn, and its plates hang open.</div>');
    if (k.species === 'thornback' && u && !k.stunned) out.push(plated(k, u.pos) ? '<div class="bad">Its plates face this colonist: only the legs are soft from here.</div>' : '<div class="good">Its plates do not cover it from here: full damage.</div>');
    if (k.species === 'rootcrawler') out.push(shelled(k) ? '<div class="bad">Its shell is closed. Grenades and fire get under it.</div>' : '<div class="good">Its shell does not help it now: full damage.</div>');
    if (k.species === 'hill') out.push(k.kneeling ? '<div class="good">Kneeling. Its heart is open: aim at the head.</div>' : `<div>Damage to its legs: ${k.legHurt ?? 0} of ${kneelAt(this.c)}. Then it kneels.</div>`);
    if (k.marked) out.push('<div class="good">Pointed out: +20 to hit it this turn.</div>');
    if (k.slowed) out.push('<div class="good">Slowed.</div>');
    if (k.blinded > 0) out.push('<div class="good">Blinded.</div>');
    return out.join('');
  }

  /** For the hover tooltip: the selected colonist's chance on this creature, or why there is none. */
  private shotSummary(creatureId: string): string {
    const b = this.c.battle;
    if (!b || !this.selected) return '';
    const u = b.units.find((x) => x.colonistId === this.selected);
    const col = this.c.colonists.find((x) => x.id === this.selected);
    if (!u || !col || u.downed) return '';
    const who = col.name.split(' ')[0];
    const st = unitStats(col);
    const lines: string[] = [];
    for (const w of st.weapons) {
      if (WEAPONS[w].area) continue;
      const why = targetProblem(this.c, u.colonistId, w, creatureId);
      if (why) {
        if (!WEAPONS[w].melee) lines.push(`<div class="bad">${WEAPONS[w].name}: ${esc(why)}</div>`);
      } else {
        const bd = shotBreakdown(this.c, u.colonistId, w, creatureId, 'torso');
        lines.push(`<div class="good">${WEAPONS[w].name}: ${bd.chance}% to the body. Click to aim.</div>`);
      }
    }
    if (u.actions < 1) lines.unshift(`<div class="bad">${who} has no actions left this turn.</div>`);
    return lines.length ? `<div style="margin-top:4px"><b>${esc(who)}</b>${lines.join('')}</div>` : '';
  }

  private showTip(html: string, x: number, y: number) {
    const tip = $('tooltip');
    tip.innerHTML = html;
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    tip.style.left = `${Math.max(8, Math.min(window.innerWidth - r.width - 8, x + 16))}px`;
    tip.style.top = `${Math.max(8, Math.min(window.innerHeight - r.height - 8, y + 16))}px`;
  }

  /** A tooltip for a HUD button, placed above the hint line so it covers neither the bar nor the hint. */
  private showTipAbove(html: string, anchor: HTMLElement) {
    const tip = $('tooltip');
    tip.innerHTML = html;
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    const a = anchor.getBoundingClientRect();
    const hint = $('hint');
    const top = Math.min(a.top, hint.hidden ? a.top : hint.getBoundingClientRect().top) - 8 - r.height;
    tip.style.left = `${Math.max(8, Math.min(window.innerWidth - r.width - 8, a.left + a.width / 2 - r.width / 2))}px`;
    tip.style.top = `${Math.max(8, top)}px`;
  }

  private updateTooltip(x: number, y: number) {
    const h = this.hover;
    const c = this.c;
    // While aiming, the target panel already says everything; a tooltip would only cover it.
    if (!h || !c || this.mode === 'title' || this.target || !$('modal').hidden) {
      $('tooltip').hidden = true;
      return;
    }
    const bits: string[] = [];
    const b = c.battle;
    if (this.mode === 'build' && this.tool && this.tool !== 'repair' && !this.tool.startsWith('drop:')) {
      const why = this.toolProblem(h);
      const placed = c.build?.placed.some((p) => p.kind !== 'repair' && samePos(p.pos, h));
      bits.push(placed ? '<div class="good">Placed this phase. Click to undo.</div>' : why ? `<div class="bad">${esc(why)}</div>` : '<div class="good">Click or drag to place.</div>');
    }
    if (this.mode === 'battle' && b && b.phase === 'player' && !this.busy && this.aim.kind === 'move' && this.selected) {
      const u = b.units.find((q) => q.colonistId === this.selected);
      if (u && !u.downed && u.actions > 0) {
        const r = moveRange(c, u.colonistId);
        const dash = r.dash.some((p) => samePos(p, h));
        if (dash || r.walk.some((p) => samePos(p, h))) {
          const left = u.actions - (dash ? 2 : 1);
          const pv = this.previewFrom(u.colonistId, h);
          const flanked = pv.filter((p) => p.good).length;
          bits.push(`<b>${dash ? 'Dash here: both actions' : 'Move here: one action'}</b>`);
          if (left <= 0) bits.push(`<div class="bad">No action left to shoot after this move${pv.length ? ` (${pv.length} enem${pv.length > 1 ? 'ies' : 'y'} would be in reach)` : ''}.</div>`);
          else if (pv.length) bits.push(`<div class="good">From here: ${pv.length} enem${pv.length > 1 ? 'ies' : 'y'} in reach. Numbers show the body-shot chance${flanked ? '; yellow means flanked (no cover)' : ''}.</div>`);
          else bits.push('<div class="muted">No enemy in reach from here.</div>');
          const bites = comingBites(c, { id: u.colonistId, pos: h }).find((x) => x.id === u.colonistId);
          const name = esc(c.colonists.find((q) => q.id === u.colonistId)!.name.split(' ')[0]);
          if (bites) bits.push(`<div class="bad">${bites.by.length} of them can bite ${name} here: up to ${bites.damage} damage.</div>`);
          else if (this.bites.some((x) => x.id === u.colonistId)) bits.push(`<div class="good">No one can bite ${name} here.</div>`);
          const ears = liveCreatures(b).filter((k) => k.burrowed);
          if (ears.length) {
            const n = ears.filter((k) => hears(c, k, { id: u.colonistId, pos: h, noise: stepNoise(c.colonists.find((x) => x.id === u.colonistId)!, dash) })?.colonistId === u.colonistId).length;
            const who = esc(c.colonists.find((q) => q.id === u.colonistId)!.name.split(' ')[0]);
            bits.push(`<div>${dash ? 'Running is loud' : 'Walking is heard'}: ${n === 0 ? `nothing underground would follow ${who} here` : ears.length === 1 ? `what digs would follow ${who} here` : `${n} of the ${ears.length} underground would follow ${who} here`}.</div>`);
          }
        }
      }
    }
    if (b && (this.mode === 'battle' || this.mode === 'deploy') && hillDanger(c).some((p) => samePos(p, h))) bits.push(`<div class="bad">The hill comes down here next: whoever is on red when you end your turn takes ${SPECIES.hill.attackDamage} damage.</div>`);
    if (b && this.mode === 'battle' && runLanes(c).some((p) => samePos(p, h))) bits.push(`<div class="bad">A thornback runs through here next: ${SPECIES.thornback.attackDamage} damage to whoever is in its way.</div>`);
    if (b && inCloud(b, h)) {
      const me = b.units.find((u) => samePos(u.pos, h) && !u.downed) ?? b.units.find((u) => u.colonistId === this.selected);
      const dmg = me ? `${sporeDamage(b, me, h)} damage to ${esc(c.colonists.find((x) => x.id === me.colonistId)!.name.split(' ')[0])} here` : '1 damage for each of you in the cloud';
      bits.push(`<div class="bad">Spores: ${dmg} when you end your turn, and 20 less to hit.</div>`);
    }
    if (this.mode === 'battle' && this.aim.kind === 'throw' && reachesNest(c, this.aim.weapon, h)) bits.push(`<div class="good">Reaches the nest: ${nestHeat(this.aim.weapon)} fire${nestHeat(this.aim.weapon) === 1 ? '' : 's'}.</div>`);
    const k = b && this.mode === 'battle' ? this.creatureAt(h, true) ?? null : null;
    if (k) {
      const sp = SPECIES[k.species];
      const known = [...this.known].map((id) => ADAPTATIONS.find((a) => a.id === id)!);
      bits.push(k.burrowed
        ? `<b class="world">Something underground</b>${this.diggerNow(k)}`
        : `<b class="world">${sp.name} · ${k.hp}/${k.maxHp}</b><div class="muted">${esc(sp.blurb)}</div><div class="beat"><b>What works:</b> ${esc(sp.beat)}</div>` +
          this.creatureNow(k) +
          this.shotSummary(k.id) +
          (known.length ? `<div>What you know it has become:</div>${known.map((a) => `<div class="world">${a.name}: ${esc(a.effect)}</div>`).join('')}` : ''));
    } else {
      const t = tileAt(c.map, h.x, h.y);
      const u = b?.units.find((q) => samePos(q.pos, h) && !q.carriedBy);
      if (u && (this.mode === 'battle' || this.mode === 'deploy')) {
        const col = c.colonists.find((q) => q.id === u.colonistId)!;
        bits.push(`<b>${esc(col.name)}</b><div class="muted">${ROLES[col.role].name} · ${col.hp}/${col.maxHp}</div>`);
        if (u.downed && this.selected && b?.units.some((q) => q.colonistId === this.selected && adjacent(q.pos, h))) bits.push('<div>Click to stabilise.</div>');
      }
      if (t.buildingId === NEST_ID && b?.nest) {
        bits.push(`<b class="world">The nest · ${b.nest.hp} fires to go</b><div class="muted">Bullets do nothing to it. Stand next to it and burn it: one action, once a turn for each colonist. The flamer counts for ${nestHeat('flamer')} fires, a grenade for ${nestHeat('grenade')}.</div>`);
      } else if (t.buildingId) {
        const bld = c.buildings.find((q) => q.id === t.buildingId)!;
        bits.push(`<b>${BUILDINGS[bld.kind].name} · ${bld.hp}/${bld.maxHp}</b><div class="muted">${esc(BUILDINGS[bld.kind].gives)}</div>`);
      }
      if (t.structure) {
        const label = { wall: 'Wall · full cover', lowwall: 'Low wall · half cover, vaultable', crate: 'Cargo crate · half cover, vaultable' }[t.structure.kind];
        bits.push(`<b>${label}</b>${t.structure.overgrowth >= 2 ? '<div class="world">Overgrown: one level less cover.</div>' : t.structure.overgrowth ? '<div class="world">Growth is reaching it.</div>' : ''}`);
      }
      const pod = podAt(c, h);
      if (pod) bits.push(`<b class="colony">Cargo pod · ${pod.stores} stores</b><div class="muted">Scattered on landing. ${this.mode === 'battle' ? 'Walk a colonist over it to bring it in.' : 'During a mission, a colonist who walks over it brings it in.'}</div>`);
      if (t.base === 'water') bits.push('<b>Deep water</b><div class="muted">No one can wade it: cross at a ford, where stepping stones show the shallows. Does not block shots.</div>');
      if (t.base === 'ford') bits.push('<b>Ford</b><div class="muted">Shallow: a way across the river. Costs an extra move. No cover.</div>');
      if (t.growth) bits.push('<b class="world">Thorn mat</b><div class="muted">Half cover. Blocks sight. Slows colonists, not creatures.</div>');
      if (t.burned) bits.push('<div class="muted">Burned ground. Nothing will grow here.</div>');
      if (t.rubble) bits.push('<div class="muted">Rubble · half cover.</div>');
      if (t.base === 'tree') bits.push('<b>Tree</b><div class="muted">Half cover. Blocks movement.</div>');
      if (t.base === 'rock') bits.push('<b>Rock</b><div class="muted">Full cover. Blocks sight.</div>');
      if (t.elevation && (this.mode !== 'build' || !this.tool)) bits.push(`<div class="muted">Height ${t.elevation}. Shooting downhill: +10 aim, and the target loses a level of cover.</div>`);
    }
    if (!bits.length) {
      $('tooltip').hidden = true;
      return;
    }
    this.showTip(bits.join(''), x, y);
  }
}
