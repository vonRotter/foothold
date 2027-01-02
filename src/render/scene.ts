import * as THREE from 'three';
import type { BattleEvent } from '../sim/combat';
import { ROLES, WEAPONS } from '../sim/data';
import { CENTER, COLONY_RADIUS, MAP_SIZE, chebyshev, inBounds, tileAt } from '../sim/map';
import type { Building, Campaign, Creature, Vec } from '../sim/types';
import type { Sky } from '../sim/data';
import { hears, nestTiles, shelled } from '../sim/combat';
import { PAL, SITE_GROUND, lookOf } from './palette';
import { siteOf } from '../sim/sites';
import { WORLD_TIME, instanced, modelObject, type Assets, type FileKey, type Model, type Treatment } from './assets';
import { BEYOND, Beyond } from './beyond';
import { SURFACE, groundMaterial, groundPicture, grassTufts, spores } from './look';
import { MOODS, SkyBox } from './sky';
import { Effects } from './fx';
import { animateFigure, colonistMesh as figureColonist, creatureLabelHeight, creatureMesh, setBurrowed } from './figures';

const ELEV = 0.55; // world height per elevation level
const BANK = 0.42; // how far a one-level bank runs out over the lower tile
const WATER_LEVEL = -0.14;
const FORD_LEVEL = -0.06;

export interface OverlaySpec {
  walk?: Vec[];
  dash?: Vec[];
  zone?: Vec[];
  area?: Vec[];
  areaValid?: boolean;
  footprint?: { tiles: Vec[]; valid: boolean };
  marks?: Vec[]; // things placed this build phase
  /** Outline of the colony's build and deploy area. */
  outline?: { x0: number; y0: number; x1: number; y1: number };
  /** Tile under the cursor coloured by whether the current tool can act there. */
  preview?: { tiles: Vec[]; valid: boolean };
  /** Where the next wave will come from, once known. */
  incoming?: Vec[];
  path?: Vec[];
  hover?: Vec | null;
  selected?: Vec | null;
  targets?: Vec[];
  cover?: Vec | null; // show cover shields around this tile
  /** What each creature underground is heading for: a colonist it hears, or (heard: false) what they came for. */
  digs?: { from: Vec; to: Vec; heard: boolean }[];
  /** Where ending the turn will hurt: under the Walking Hill's next step. */
  danger?: Vec[];
  /** Where the ship's ladder can be reached. */
  home?: Vec[];
  /** The lanes Thornbacks run down: when the turn ends (red), or the turn after that (amber, from where they will line up). */
  runs?: RunLane[];
}

export interface RunLane {
  /** Where it starts from, and the tiles it runs over. */
  at: Vec;
  lane: Vec[];
  next: boolean;
  /** Where it stands now, if it still has to walk to the start of its lane. */
  from?: Vec;
  /** What it will hit: a building's corner tiles, or the wall or rock that stops it. */
  hits?: { pos: Vec; size: number } | null;
  stops?: Vec | null;
}

/** A sign on the map; when what it is about is out of view, it slides to the screen's edge with an arrow. */
export interface Sign {
  at: Vec;
  lift: number;
  text: string;
  kind: 'now' | 'soon' | 'good';
}

interface Tween {
  t: number;
  dur: number;
  step: (k: number) => void;
  done: () => void;
}

interface Label {
  el: HTMLDivElement;
  obj: THREE.Object3D;
  dy: number;
}

function hash(n: number): number {
  let x = (n ^ 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

/** A colonist's label while something underground is listening: silent, a walk, a run, a shot. */
const NOISE_NAME = ['', '♪ heard', '♪♪ loud', '♪♪♪ very loud', '♪♪♪♪ shouting'];

const COLONY_ORANGE = 0xe07a2e;
/** What comes in two turns, not at the end of this one. */
const AMBER = 0xff8a1e;

/** An arrow head lying on the ground, pointing along +z. */
function chevronGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape([[-0.3, -0.2], [0, 0.1], [0.3, -0.2], [0.3, 0], [0, 0.3], [-0.3, 0]].map(([x, y]) => new THREE.Vector2(x, y)));
  return new THREE.ShapeGeometry(s).rotateX(Math.PI / 2);
}
/** What comes out of each species when it is hit. */
const BLOOD: Record<Creature['species'], [number, number]> = {
  grazer: [0xe25a9c, 0x7a1e52], rootcrawler: [0xc08a50, 0x6e3456], thornback: [0xe8b98c, 0x3c4a34],
  skimmer: [0x8fe0e8, 0x3f8fb0], sporecaster: [0xc07af0, 0x2c4a4a], hill: [0x8aa45a, 0x4e3c34],
};
/** How large people are drawn: a little over life size, to be found at a glance. */
const COLONIST_SIZE = 1.14;

/** A rectangle on the screen, in client pixels. */
export interface ScreenBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export class Scene3D {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private container: HTMLElement;
  private labelLayer: HTMLDivElement;
  private raycaster = new THREE.Raycaster();
  private timer = new THREE.Timer();

  // Camera rig.
  private target = new THREE.Vector3(24, 0, 26);
  private mapW = 48;
  /** Where the camera is gliding to. `focus` sets it; the frame loop eases toward it. */
  private goal = new THREE.Vector3(24, 0, 26);
  private markers = new THREE.Group();
  private markerLabels: { el: HTMLDivElement; pos: THREE.Vector3 }[] = [];
  private signs: { el: HTMLDivElement; pos: THREE.Vector3 }[] = [];
  private previewLabels: { el: HTMLDivElement; pos: THREE.Vector3 }[] = [];
  private yaw = 0;
  private yawGoal = 0;
  private distance = 19;
  /** Where the zoom is gliding to, and how near the player likes to be: their wheel sets it, framing may back off from it. */
  private distanceGoal = 19;
  private zoom = 19;
  private pitch = 0.82;
  private keys = new Set<string>();

  private terrain = new THREE.Group();
  private tileMesh: THREE.InstancedMesh | null = null;
  private overlay = new THREE.Group();
  private units = new Map<string, THREE.Group>();
  private labels = new Map<string, Label>();
  private floaters: { el: HTMLDivElement; pos: THREE.Vector3; t: number }[] = [];
  private tweens: Tween[] = [];
  private fx = new THREE.Group();
  private effects!: Effects;
  private skybox!: SkyBox;
  private sky: Sky = 'morning';
  /** The nest and the spore clouds of the mission under way. */
  private props = new THREE.Group();
  private spores: THREE.Points | null = null;
  private time = 0;

  speed = 1;
  /** Kenney models, if loaded. Without them everything is drawn from primitives. */
  assets: Assets | null = null;
  /** Skip all animation: events resolve instantly. */
  instant = false;

  private lowQuality: boolean;

  constructor(container: HTMLElement, opts: { lowQuality?: boolean } = {}) {
    this.container = container;
    this.lowQuality = !!opts.lowQuality;
    this.renderer = new THREE.WebGLRenderer({ antialias: !opts.lowQuality, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(opts.lowQuality ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = !opts.lowQuality;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.labelLayer = document.createElement('div');
    this.labelLayer.className = 'labels';
    container.appendChild(this.labelLayer);

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 300);
    this.skybox = new SkyBox(this.scene, this.renderer, this.lowQuality);
    this.skybox.set(this.sky);
    this.effects = new Effects(this.lowQuality);
    if (!opts.lowQuality) this.scene.add((this.spores = spores(MAP_SIZE, MAP_SIZE, 260)));

    this.scene.add(this.terrain, this.overlay, this.fx, this.markers, this.props, this.effects.group);
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'SELECT') return;
      this.keys.add(e.key.toLowerCase());
      if (e.key.toLowerCase() === 'q') this.yawGoal += Math.PI / 2;
      if (e.key.toLowerCase() === 'e') this.yawGoal -= Math.PI / 2;
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
    container.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom = this.distanceGoal = THREE.MathUtils.clamp(this.distanceGoal * (1 + Math.sign(e.deltaY) * 0.1), 10, 55);
    }, { passive: false });
    this.installDragPan();
    this.resize();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  /** The sky as it is now. */
  get weather(): Sky {
    return this.sky;
  }

  /** The hour and weather of a mission. Takes effect at once; `buildTerrain` adds the lamps and the wet. */
  setSky(sky: Sky) {
    this.sky = sky;
    this.skybox.set(sky);
    if (this.spores) this.spores.visible = sky === 'morning' || sky === 'night';
  }

  private installDragPan() {
    let dragging = false;
    let lx = 0;
    let ly = 0;
    const el = this.renderer.domElement;
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointerdown', (e) => {
      if (e.button === 2 || e.button === 1) {
        dragging = true;
        lx = e.clientX;
        ly = e.clientY;
      }
    });
    window.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - lx;
      const dy = e.clientY - ly;
      lx = e.clientX;
      ly = e.clientY;
      const s = this.distance / 600;
      this.panBy(-dx * s, -dy * s);
    });
    window.addEventListener('pointerup', () => (dragging = false));
  }

  private panBy(right: number, forward: number) {
    const fwd = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const rgt = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.target.addScaledVector(rgt, right).addScaledVector(fwd, -forward);
    this.target.x = THREE.MathUtils.clamp(this.target.x, 0, this.mapW - 1);
    this.target.z = THREE.MathUtils.clamp(this.target.z, 0, this.mapW - 1);
    // Panning by hand cancels any glide in progress.
    this.goal.copy(this.target);
  }

  /**
   * Frame two tiles together (a shooter and a target) in the upper part of the view, above the
   * target panel: the glide goal sits a little toward the camera from their midpoint, and the
   * camera backs off if they are far apart.
   */
  frameTwo(a: Vec, b: Vec) {
    const span = Math.hypot(a.x - b.x, a.y - b.y);
    const need = THREE.MathUtils.clamp(span * 1.7, 10, 45);
    if (need > this.distanceGoal) this.distanceGoal = need;
    const fwd = new THREE.Vector2(-Math.sin(this.yaw), -Math.cos(this.yaw));
    const back = this.distanceGoal * 0.16;
    this.goal.set((a.x + b.x) / 2 - fwd.x * back, 0, (a.y + b.y) / 2 - fwd.y * back);
    this.arrive(this.instant);
  }

  /** With animation off, the camera is there at once. */
  private arrive(now: boolean) {
    if (!now) return;
    this.target.copy(this.goal);
    this.distance = this.distanceGoal;
  }

  /**
   * Glide to the view nearest to `main` in which nothing of `must` (the colonists) is behind the
   * interface or off the screen, and as much of `want` (what they can shoot) as can be had without
   * going far. `blocked` are the parts of the screen the interface covers, in client pixels. The
   * camera starts from the zoom the player chose and only backs off when the squad does not fit.
   * Returns how many of `must` it could not keep in view.
   */
  frameClear(c: Campaign, main: Vec, must: Vec[], want: { pos: Vec; big: boolean; cost?: number }[], blocked: ScreenBox[], snap = false): number {
    const view = this.renderer.domElement.getBoundingClientRect();
    const cam = this.camera.clone();
    const yaw = this.yawGoal;
    const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const dir = new THREE.Vector3(Math.sin(yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(yaw) * Math.cos(this.pitch));
    // A figure is as wide as its tile's middle and, with its label, a tile and a half tall.
    // The Walking Hill is three wide and as tall as a house, and it is worth backing off for.
    const corners = (p: Vec, wide = 0.42, tall = 1.5) => {
      const foot = this.world(c, p, 0);
      return [-wide, wide].flatMap((side) => [0, tall].map((up) => foot.clone().addScaledVector(right, side).add(new THREE.Vector3(0, up, 0))));
    };
    const figures = [...must.map((p) => ({ at: corners(p), cost: 200 })), ...want.map((k) => ({ at: k.big ? corners(k.pos, 1.5, 3.4) : corners(k.pos), cost: k.cost ?? (k.big ? 20 : 2) }))];
    const v = new THREE.Vector3();
    const gap = 8;
    const hidden = (at: THREE.Vector3[]) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const q of at) {
        v.copy(q).project(cam);
        const x = view.left + ((v.x + 1) / 2) * view.width;
        const y = view.top + ((1 - v.y) / 2) * view.height;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      if (x0 < view.left + gap || x1 > view.right - gap || y0 < view.top + gap || y1 > view.bottom - gap) return true;
      return blocked.some((b) => x0 < b.x1 + gap && x1 > b.x0 - gap && y0 < b.y1 + gap && y1 > b.y0 - gap);
    };
    let best = Infinity;
    let goal = new THREE.Vector3(main.x, 0, main.y);
    let distance = this.zoom;
    for (let d = this.zoom; ; d = Math.min(d * 1.12, 48)) {
      for (let a = -12; a <= 12; a++)
        for (let b = -12; b <= 12; b++) {
          const t = new THREE.Vector3(main.x, 0, main.y).addScaledVector(right, a).add(new THREE.Vector3(dir.x, 0, dir.z).normalize().multiplyScalar(b));
          let cost = Math.hypot(a, b) * 0.3 + (d - this.zoom) * 0.7;
          if (cost >= best) continue;
          t.x = THREE.MathUtils.clamp(t.x, 0, this.mapW - 1);
          t.z = THREE.MathUtils.clamp(t.z, 0, this.mapW - 1);
          cam.position.copy(t).addScaledVector(dir, d);
          cam.lookAt(t);
          cam.updateMatrixWorld();
          for (const f of figures) {
            if (hidden(f.at)) cost += f.cost;
            if (cost >= best) break;
          }
          if (cost < best) {
            best = cost;
            goal = t;
            distance = d;
          }
        }
      if (d >= 48) break;
    }
    this.goal.copy(goal);
    this.distanceGoal = distance;
    this.arrive(snap || this.instant);
    return Math.floor(best / 200);
  }

  /** Glide the camera to a tile. `snap` jumps there at once. */
  focus(p: Vec, snap = false) {
    this.goal.set(p.x, 0, p.y);
    this.arrive(snap || this.instant);
  }

  /** Is this point comfortably inside the view (not at the very edge)? */
  onScreen(v: THREE.Vector3, margin = 0.75): boolean {
    const p = v.clone().project(this.camera);
    return p.z < 1 && Math.abs(p.x) < margin && Math.abs(p.y) < margin;
  }

  /** Screen position of a tile's top surface, in client pixels. Used by the browser smoke test. */
  screenOf(c: Campaign, p: Vec): { x: number; y: number } {
    const v = this.world(c, p, 0.3).project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
  }

  resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  get domElement() {
    return this.renderer.domElement;
  }

  // ---------------------------------------------------------------- frame

  private frame() {
    this.timer.update();
    const dt = Math.min(0.05, this.timer.getDelta());
    this.time += dt;
    WORLD_TIME.value = this.time;
    const pan = 18 * dt * (this.distance / 26);
    if (this.keys.has('w') || this.keys.has('arrowup')) this.panBy(0, -pan);
    if (this.keys.has('s') || this.keys.has('arrowdown')) this.panBy(0, pan);
    if (this.keys.has('a') || this.keys.has('arrowleft')) this.panBy(-pan, 0);
    if (this.keys.has('d') || this.keys.has('arrowright')) this.panBy(pan, 0);
    this.yaw += (this.yawGoal - this.yaw) * Math.min(1, dt * 8);
    const off = new THREE.Vector3(
      Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      Math.cos(this.yaw) * Math.cos(this.pitch),
    ).multiplyScalar(this.distance);
    this.target.lerp(this.goal, Math.min(1, dt * 5));
    this.distance += (this.distanceGoal - this.distance) * Math.min(1, dt * 5);
    this.camera.position.copy(this.target).add(off);
    this.camera.lookAt(this.target);
    this.effects.frame(dt * Math.min(1.6, this.speed));
    this.camera.position.add(this.effects.offset);
    this.skybox.frame(dt, this.target);

    for (const tw of [...this.tweens]) {
      tw.t += dt * this.speed;
      const k = Math.min(1, tw.t / tw.dur);
      tw.step(k);
      if (k >= 1) {
        this.tweens.splice(this.tweens.indexOf(tw), 1);
        tw.done();
      }
    }
    // Whoever hangs in a Skimmer's claws goes where it goes.
    for (const g of this.units.values()) {
      const who = g.userData.rider ? this.units.get(g.userData.rider) : null;
      if (!who) continue;
      who.position.set(g.position.x, g.position.y + 0.42 + Math.sin(this.time * 5) * 0.05, g.position.z);
      who.rotation.y = g.rotation.y;
    }
    // The nest breathes, and the clouds turn.
    for (const p of this.props.children) {
      if (p.userData.breathe) p.scale.set(1 + Math.sin(this.time * 2) * 0.03, 1 + Math.sin(this.time * 2 + 0.6) * 0.05, 1 + Math.sin(this.time * 2) * 0.03);
      if (p.userData.cloud) for (const q of p.children) if (q.userData.puff !== undefined) {
        const a = q.userData.puff + this.time * 0.35;
        q.position.x = Math.cos(a) * q.userData.r;
        q.position.z = Math.sin(a) * q.userData.r;
        q.position.y = q.userData.h + Math.sin(this.time * 1.3 + q.userData.puff * 3) * 0.12;
      }
    }
    // Walk cycles, breathing, aiming and flinching.
    for (const g of this.units.values()) if (!g.userData.dead) animateFigure(g, dt * this.speed, this.time);
    this.renderer.render(this.scene, this.camera);
    this.updateLabels(dt);
    if (this.camera.position.distanceToSquared(this.lastCam) > 1e-6 || Math.abs(this.yaw - this.lastYaw) > 1e-5) {
      this.lastCam.copy(this.camera.position);
      this.lastYaw = this.yaw;
      this.onCameraMove?.();
    }
  }

  private tween(dur: number, step: (k: number) => void): Promise<void> {
    if (this.instant) {
      step(1);
      return Promise.resolve();
    }
    return new Promise((resolve) => this.tweens.push({ t: 0, dur, step, done: resolve }));
  }

  private wait(sec: number): Promise<void> {
    return this.tween(sec, () => {});
  }

  // ---------------------------------------------------------------- coordinates

  /** How high the ground is there; between tiles (the middle of a building two tiles wide), the tile it falls in. */
  height(c: Campaign, p: Vec): number {
    const x = Math.floor(p.x);
    const y = Math.floor(p.y);
    if (!inBounds(c.map, x, y)) return 0;
    const t = tileAt(c.map, x, y);
    if (t.base === 'water') return WATER_LEVEL;
    if (t.base === 'ford') return FORD_LEVEL;
    return t.elevation * ELEV;
  }

  world(c: Campaign, p: Vec, lift = 0): THREE.Vector3 {
    return new THREE.Vector3(p.x, this.height(c, p) + lift, p.y);
  }

  pickTile(clientX: number, clientY: number): Vec | null {
    if (!this.tileMesh) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const pickables: THREE.Object3D[] = [this.tileMesh];
    for (const g of this.units.values()) if (!g.userData.dead && g.visible) pickables.push(g);
    const hits = this.raycaster.intersectObjects(pickables, true);
    // A figure standing in front of another can cover part of it. Of all the figures under the
    // cursor, take the one whose body is nearest the cursor on screen, not simply the first one
    // the ray meets: clicking a creature just behind a colonist then picks the creature.
    let best: { tile: Vec; d: number } | null = null;
    const seen = new Set<THREE.Object3D>();
    const v = new THREE.Vector3();
    for (const h of hits) {
      let o: THREE.Object3D | null = h.object;
      while (o && !o.userData.tile) o = o.parent;
      if (!o?.userData.tile || seen.has(o)) continue;
      seen.add(o);
      o.getWorldPosition(v);
      v.y += o.userData.kind === 'creature' ? 0.5 : 0.7;
      v.project(this.camera);
      const sx = rect.left + ((v.x + 1) / 2) * rect.width;
      const sy = rect.top + ((1 - v.y) / 2) * rect.height;
      const d = Math.hypot(sx - clientX, sy - clientY);
      if (!best || d < best.d) best = { tile: { ...(o.userData.tile as Vec) }, d };
    }
    if (best) return best.tile;
    for (const h of hits) {
      if (h.object === this.tileMesh && h.instanceId !== undefined) return { x: h.instanceId % this.mapW, y: Math.floor(h.instanceId / this.mapW) };
    }
    return null;
  }

  /** Screen areas (HUD message lines) that wave labels must not cover. */
  labelAvoid: (() => { x0: number; y0: number; x1: number; y1: number }[]) | null = null;

  /** Called after any frame in which the camera moved (pan, rotate, zoom, or a glide). */
  onCameraMove: (() => void) | null = null;
  private lastCam = new THREE.Vector3();
  private lastYaw = 0;

  /** Pan the camera by a stick or keys: right and forward in tiles. */
  nudge(right: number, forward: number) {
    this.panBy(right, forward);
  }

  /** Rotate the camera a quarter turn (+1 or -1), like Q and E. */
  rotate(dir: number) {
    this.yawGoal += (Math.PI / 2) * dir;
  }

  /** Rotation of the camera around the map, for turning stick input into map directions. */
  get viewYaw() {
    return this.yaw;
  }

  // ---------------------------------------------------------------- terrain

  buildTerrain(c: Campaign, without?: string) {
    for (const ch of [...this.terrain.children]) {
      this.terrain.remove(ch);
      ch.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry && !o.userData.shared) m.geometry.dispose();
      });
    }
    const map = c.map;
    this.mapW = map.w;
    const n = map.w * map.h;
    const box = new THREE.BoxGeometry(1, 1, 1);
    // The side faces stop just short of the top, or their upper edge shows as a hairline between tiles.
    const bp = box.getAttribute('position');
    for (let v = 0; v < bp.count; v++) if ((v < 8 || v > 11) && bp.getY(v) > 0) bp.setY(v, 0.47);
    const surf = new Float32Array(n);
    box.setAttribute('aSurface', new THREE.InstancedBufferAttribute(surf, 1));
    const colours: THREE.Color[] = new Array(n);
    const tiles = new THREE.InstancedMesh(box, undefined, n);
    const grass: { x: number; y: number; z: number; s: number; r: number }[] = [];
    tiles.receiveShadow = true;
    const m4 = new THREE.Matrix4();
    const col = new THREE.Color();
    const trees: THREE.Matrix4[] = [];
    const trunks: THREE.Matrix4[] = [];
    const rocks: THREE.Matrix4[] = [];
    const thorns: THREE.Matrix4[][] = [[], [], []];
    const rubble: THREE.Matrix4[] = [];
    const water: THREE.Matrix4[] = [];
    const shallows: THREE.Matrix4[] = [];
    const stones: THREE.Matrix4[] = [];
    const crates: THREE.Matrix4[] = [];
    const banks: THREE.Matrix4[] = [];
    const corners: THREE.Matrix4[] = [];
    // Model placements, grouped per model so each becomes a few instanced meshes.
    const ground = SITE_GROUND[siteOf(c).id];
    const buckets = new Map<Model, THREE.Matrix4[]>();
    const A = this.assets;
    const model = (k: FileKey, t: Treatment = 'none', v = 0) => A?.get(k, t, v) ?? null;
    const put = (m: Model | null, mx: THREE.Matrix4 | null, to = buckets): boolean => {
      if (!m || !mx) return false;
      let l = to.get(m);
      if (!l) to.set(m, (l = []));
      l.push(mx);
      return true;
    };
    const ROCKS: FileKey[] = ['rockTallA', 'rockTallD', 'rockTallG', 'stoneTallB'];
    const SCREE: FileKey[] = ['rockSmallA', 'rockSmallC', 'rockFlat', 'rockSlab'];
    const TREES: FileKey[] = ['treeDefault', 'treeOak', 'treeFat', 'treeDetailed', 'treePlateau', 'treeThin', 'treePalm'];
    let padMin = { x: Infinity, y: Infinity };
    let padMax = { x: -Infinity, y: -Infinity };
    const lowerBy = (x: number, y: number, e: number) =>
      inBounds(map, x, y) ? e - (tileAt(map, x, y).base === 'water' ? -1 : tileAt(map, x, y).elevation) : 0;
    for (let y = 0; y < map.h; y++) {
      for (let x = 0; x < map.w; x++) {
        const i = y * map.w + x;
        const t = tileAt(map, x, y);
        const top = t.base === 'water' ? -0.5 : t.base === 'ford' ? -0.2 : t.elevation * ELEV;
        const h = top + 0.6;
        // A hair wider than a tile, so that no seam shows between neighbours.
        m4.makeScale(1.012, h, 1.012).setPosition(x, top - h / 2, y);
        tiles.setMatrixAt(i, m4);
        const r = hash(i);
        if (t.base === 'water' || t.base === 'ford') col.setHex(PAL.riverbed);
        else if (t.burned) col.setHex(PAL.burned);
        else if (t.base === 'sand') col.setHex(PAL.sand);
        else if (t.base === 'pad') col.setHex(PAL.pad);
        else col.setHex(ground[t.elevation] ?? ground[3]);
        // Cliff edges read darker, like exposed stone.
        const drop = Math.max(lowerBy(x + 1, y, t.elevation), lowerBy(x - 1, y, t.elevation), lowerBy(x, y + 1, t.elevation), lowerBy(x, y - 1, t.elevation));
        if (drop >= 2 && t.base !== 'water' && t.base !== 'ford') col.lerp(new THREE.Color(PAL.cliff), 0.45);
        // The shader blends every kind of ground but the pad, which keeps its own edge.
        colours[i] = t.base === 'pad' ? new THREE.Color(ground[0]) : col.clone();
        tiles.setColorAt(i, t.base === 'pad' ? col : new THREE.Color(1, 1, 1));
        surf[i] = t.base === 'pad' ? SURFACE.pad : t.base === 'water' || t.base === 'ford' ? SURFACE.bed : SURFACE.natural;
        if (t.base === 'ground' && !t.structure && !t.buildingId && !t.growth && !t.burned && !t.rubble) {
          const tufts = chebyshev({ x, y }, CENTER) <= COLONY_RADIUS ? 1 : 3;
          for (let k = 0; k < tufts; k++) {
            if (hash(i * 89 + k * 7) < 0.45) continue;
            grass.push({ x: x + (hash(i * 97 + k) - 0.5) * 0.85, y: top, z: y + (hash(i * 101 + k) - 0.5) * 0.85, s: 0.8 + hash(i * 103 + k) * 0.7, r: hash(i * 107 + k) });
          }
        }
        if (t.base === 'water') water.push(new THREE.Matrix4().setPosition(x, WATER_LEVEL, y));
        if (t.base === 'ford') {
          shallows.push(new THREE.Matrix4().setPosition(x, FORD_LEVEL, y));
          // Stepping stones: pale, flat, in a line along the crossing, so fords are easy to spot.
          for (let k = 0; k < 2; k++) {
            const sx = x + (k === 0 ? -0.22 : 0.22) + (hash(i * 3 + k) - 0.5) * 0.1;
            const sz = y + (k === 0 ? 0.18 : -0.18) + (hash(i * 5 + k) - 0.5) * 0.1;
            stones.push(new THREE.Matrix4().compose(new THREE.Vector3(sx, FORD_LEVEL + 0.04, sz), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, hash(i + k) * 3, 0)), new THREE.Vector3(0.34, 0.1, 0.3)));
          }
        }
        if (t.base === 'pad') {
          padMin = { x: Math.min(padMin.x, x), y: Math.min(padMin.y, y) };
          padMax = { x: Math.max(padMax.x, x), y: Math.max(padMax.y, y) };
        }
        // Scree at the foot of cliffs: rounded stones, the world's shapes.
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          if (lowerBy(x + dx, y + dy, t.elevation) < 2 || tileAt(map, x + dx, y + dy).base === 'water') continue;
          if (hash(i * 7 + dx * 3 + dy) > 0.55) continue;
          const lt = tileAt(map, x + dx, y + dy);
          if (lt.base === 'rock' || lt.base === 'tree' || lt.buildingId || lt.structure) continue;
          const s = 0.25 + hash(i + dx * 13 + dy * 17) * 0.25;
          const sk = SCREE[Math.floor(hash(i * 3 + dx + 2 * dy) * SCREE.length)];
          const scree = model(sk, 'rock', i);
          if (put(scree, scree && place(scree, x + dx * 0.42, lt.elevation * ELEV, y + dy * 0.42, { w: s * 1.6, rot: hash(i + dx) * 6.28 }))) continue;
          rocks.push(new THREE.Matrix4().compose(
            new THREE.Vector3(x + dx * 0.42, lt.elevation * ELEV + s * 0.4, y + dy * 0.42),
            new THREE.Quaternion().setFromEuler(new THREE.Euler(r * 3, hash(i + dx) * 6, 0)),
            new THREE.Vector3(s * 1.3, s, s * 1.1),
          ));
        }
        // A step of one level is a grassy bank, not a cut edge.
        if (t.base !== 'water' && t.base !== 'ford' && t.elevation > 0) {
          const drops = (dx: number, dy: number) => inBounds(map, x + dx, y + dy) && !tileAt(map, x + dx, y + dy).buildingId && t.elevation - tileAt(map, x + dx, y + dy).elevation === 1 && tileAt(map, x + dx, y + dy).base !== 'water' && tileAt(map, x + dx, y + dy).base !== 'ford';
          for (const [dx, dy] of [[1, 0], [0, -1], [-1, 0], [0, 1]]) {
            if (!drops(dx, dy)) continue;
            const turn = Math.atan2(-dy, dx);
            banks.push(new THREE.Matrix4().makeRotationY(turn).setPosition(x + dx * 0.5, top - ELEV, y + dy * 0.5));
            // Round the corner to the next side, if that drops too.
            const [ex, ey] = [dy, -dx];
            if (drops(ex, ey) && drops(dx + ex, dy + ey)) corners.push(new THREE.Matrix4().makeTranslation(x + (dx + ex) * 0.5, top - ELEV, y + (dy + ey) * 0.5));
          }
        }
        // Cliff faces: a rock wall down every edge that drops two levels or more.
        if (t.base !== 'water' && t.base !== 'ford') {
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            if (!inBounds(map, x + dx, y + dy)) continue;
            const lt = tileAt(map, x + dx, y + dy);
            const lower = lt.base === 'water' ? WATER_LEVEL : lt.base === 'ford' ? FORD_LEVEL : lt.elevation * ELEV;
            if (t.elevation - lt.elevation < 2) continue;
            // Boulders shoulder to shoulder, each its own height: no two metres of cliff alike.
            const q = hash(i * 131 + dx * 7 + dy * 3);
            const rm = model(ROCKS[Math.floor(q * ROCKS.length)], 'rock', Math.floor(hash(i * 137 + dx) * 3));
            const along = (hash(i * 139 + dy) - 0.5) * 0.25;
            put(rm, rm && place(rm, x + dx * 0.42 + dy * along, lower - 0.1, y + dy * 0.42 + dx * along, { dims: [1.15 + q * 0.35, top - lower + 0.02 + q * 0.34, 0.75 + hash(i * 149) * 0.3], rot: Math.atan2(dx, dy) + (q - 0.5) * 0.5 }));
          }
        }
        if (t.structure?.kind === 'crate') {
          crates.push(new THREE.Matrix4().compose(new THREE.Vector3(x, top, y), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, (Math.floor(r * 4) * Math.PI) / 2 + (hash(i + 21) - 0.5) * 0.2, 0)), new THREE.Vector3(1, 1, 1)));
        }

        if (t.base === 'tree') {
          const mush = hash(i * 13) < 0.18;
          const tk = mush ? (hash(i * 17) < 0.5 ? 'mushroomRed' : 'mushroomTan') : TREES[Math.floor(hash(i * 5) * TREES.length)];
          const tm = model(tk, mush ? 'alienMushroom' : 'alienTree', Math.floor(hash(i * 11) * 4));
          const jx = x + (r - 0.5) * 0.2;
          const jz = y + (hash(i + 7) - 0.5) * 0.2;
          if (put(tm, tm && place(tm, jx, top, jz, { h: mush ? 0.9 + r * 0.6 : 1.25 + r * 0.6, rot: hash(i + 3) * 6.28 }))) continue;
          const s = 0.75 + r * 0.4;
          trees.push(new THREE.Matrix4().compose(new THREE.Vector3(x + (r - 0.5) * 0.2, top + 0.9 * s, y + (hash(i + 7) - 0.5) * 0.2), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, r * 6, 0)), new THREE.Vector3(s, s * 1.15, s)));
          trunks.push(new THREE.Matrix4().compose(new THREE.Vector3(x, top + 0.3, y), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1)));
        }
        if (t.base === 'rock') {
          const rk = ROCKS[Math.floor(hash(i * 19) * ROCKS.length)];
          const rm = model(rk, 'rock', Math.floor(hash(i * 23) * 3));
          if (put(rm, rm && place(rm, x, top, y, { h: 0.95 + r * 0.45, maxW: 1.0, rot: hash(i + 5) * 6.28 }))) {
            // fall through to growth/rubble below
          } else {
          const s = 0.85 + r * 0.35;
          rocks.push(new THREE.Matrix4().compose(new THREE.Vector3(x, top + 0.35 * s, y), new THREE.Quaternion().setFromEuler(new THREE.Euler(r * 3, hash(i + 3) * 6, hash(i + 5) * 3)), new THREE.Vector3(s * 0.75, s * 0.75 + hash(i + 11) * 0.5, s * 0.75)));
          }
        }
        // Small alien plants on open ground away from the colony, and lilies on the river.
        const open = (t.base === 'ground' || t.base === 'sand') && !t.structure && !t.buildingId && !t.growth;
        if (open && chebyshev({ x, y }, CENTER) > COLONY_RADIUS && hash(i * 29) < 0.07) {
          const pk: FileKey = hash(i * 31) < 0.5 ? 'bush' : 'leafs';
          const pm = model(pk, 'alienPlant', Math.floor(hash(i * 37) * 3));
          put(pm, pm && place(pm, x + (hash(i * 41) - 0.5) * 0.5, top, y + (hash(i * 43) - 0.5) * 0.5, { w: 0.4 + hash(i * 47) * 0.3, rot: hash(i * 53) * 6.28 }));
        }
        if (t.base === 'water' && hash(i * 59) < 0.12) {
          const lm = model('lily', 'alienLily');
          put(lm, lm && place(lm, x + (hash(i * 61) - 0.5) * 0.4, WATER_LEVEL + 0.01, y + (hash(i * 67) - 0.5) * 0.4, { w: 0.45 + hash(i * 71) * 0.3, rot: hash(i * 73) * 6.28 }));
        }
        if (t.growth) {
          const v = Math.floor(r * 3);
          thorns[v].push(new THREE.Matrix4().compose(new THREE.Vector3(x, top, y), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, hash(i + 9) * 6.28, 0)), new THREE.Vector3(1, 0.8 + r * 0.5, 1)));
        }
        if (t.rubble && !t.buildingId) {
          for (let k = 0; k < 3; k++) {
            const a = hash(i * 3 + k);
            rubble.push(new THREE.Matrix4().compose(new THREE.Vector3(x + (a - 0.5) * 0.7, top + 0.08, y + (hash(i * 5 + k) - 0.5) * 0.7), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, a * 6, 0)), new THREE.Vector3(0.18 + a * 0.2, 0.12 + a * 0.12, 0.15 + a * 0.15)));
          }
        }
      }
    }
    (tiles.material as THREE.Material).dispose();
    this.picture?.dispose();
    const wet = MOODS[this.sky].fall === 'rain';
    if (this.beyond?.map !== map) this.beyond = new Beyond(c, ELEV, WATER_LEVEL);
    const beyond = this.beyond;
    this.picture = groundPicture(map.w + BEYOND * 2, map.h + BEYOND * 2, colours, beyond.colours());
    // What stands outside, a group for each side of the map, so that a side off the screen costs nothing.
    // Only the row along the border casts shadows.
    const outer = [0, 1, 2, 3, 4, 5, 6, 7].map(() => new Map<Model, THREE.Matrix4[]>());
    tiles.material = groundMaterial(this.picture, map.w, map.h, wet, this.lowQuality, BEYOND);
    for (const m of beyond.build(this.picture, wet, this.lowQuality, PAL.water)) this.terrain.add(m);
    for (const s of beyond.spots(this.lowQuality)) {
      const k = Math.floor(s.r * 997);
      const rot = s.r * 6.28; // few kinds of model out here: each one is a drawing of its own on every side
      const side = s.x < 0 ? 0 : s.x > map.w - 1 ? 1 : s.z < 0 ? 2 : 3;
      const list = outer[s.d > 2 ? side + 4 : side];
      if (s.kind === 'rock') {
        const m = model(ROCKS[k % 2], 'rock', k % 2);
        const size = s.d === 1 ? 0.7 + s.r * 0.5 : 0.9 + s.r * 0.9;
        if (!put(m, m && place(m, s.x, s.y - 0.08, s.z, { h: size, maxW: 1.3, rot }), list)) rocks.push(new THREE.Matrix4().compose(new THREE.Vector3(s.x, s.y + size * 0.3, s.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(s.r * 3, rot, 0)), new THREE.Vector3(size, size, size)));
      } else if (s.kind === 'tree') {
        const m = model(TREES[k % 3], 'alienTree', k % 3);
        put(m, m && place(m, s.x, s.y - 0.05, s.z, { h: s.d === 1 ? 1 + s.r * 0.4 : 1.4 + s.r * 1.2, rot }), list);
      } else {
        const m = model('leafs', 'alienPlant', side % 3);
        put(m, m && place(m, s.x, s.y, s.z, { w: 0.6 + s.r * 0.5, rot }), list);
      }
    }
    tiles.instanceMatrix.needsUpdate = true;
    if (tiles.instanceColor) tiles.instanceColor.needsUpdate = true;
    this.tileMesh = tiles;
    this.terrain.add(tiles);
    for (const [geo, list] of [[bankGeometry(), banks], [cornerGeometry(), corners]] as const) {
      if (!list.length) continue;
      geo.setAttribute('aSurface', new THREE.InstancedBufferAttribute(new Float32Array(list.length), 1));
      const im = new THREE.InstancedMesh(geo, tiles.material, list.length);
      list.forEach((x, i) => im.setMatrixAt(i, x));
      im.receiveShadow = true;
      this.terrain.add(im);
    }
    const tuftMesh = this.lowQuality ? null : grassTufts(grass);
    if (tuftMesh) this.terrain.add(tuftMesh);

    // Landing apron grid: straight, human.
    if (padMin.x !== Infinity) {
      const g = new THREE.BufferGeometry();
      const pts: number[] = [];
      for (let x = padMin.x; x <= padMax.x + 1; x++) pts.push(x - 0.5, 0.012, padMin.y - 0.5, x - 0.5, 0.012, padMax.y + 0.5);
      for (let y = padMin.y; y <= padMax.y + 1; y++) pts.push(padMin.x - 0.5, 0.012, y - 0.5, padMax.x + 0.5, 0.012, y - 0.5);
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      this.terrain.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: PAL.padLine, transparent: true, opacity: 0.22 })));
    }
    const surface = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.addInstanced(surface, new THREE.MeshStandardMaterial({ color: PAL.water, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.82 }), water, false);
    this.addInstanced(surface, new THREE.MeshStandardMaterial({ color: PAL.ford, roughness: 0.2, transparent: true, opacity: 0.6 }), shallows, false);
    this.addInstanced(new THREE.CylinderGeometry(0.5, 0.56, 1, 7), new THREE.MeshStandardMaterial({ color: 0xd8d2c0, roughness: 0.8, flatShading: true }), stones, false);
    this.addInstanced(crateGeometry(false), new THREE.MeshStandardMaterial({ color: 0xc9b48a, roughness: 0.7 }), crates);
    this.addInstanced(crateGeometry(true), new THREE.MeshStandardMaterial({ color: 0x4a5058, roughness: 0.6 }), crates);
    this.addInstanced(new THREE.BoxGeometry(0.26, 0.012, 0.42).translate(0, 0.632, 0), new THREE.MeshStandardMaterial({ color: PAL.buildingTrim, roughness: 0.6 }), crates);
    this.addInstanced(new THREE.IcosahedronGeometry(0.55, 1), new THREE.MeshStandardMaterial({ color: PAL.canopy, roughness: 0.9, flatShading: true }), trees);
    this.addInstanced(new THREE.CylinderGeometry(0.07, 0.11, 0.6, 6), new THREE.MeshStandardMaterial({ color: PAL.trunk, roughness: 1 }), trunks);
    this.addInstanced(new THREE.DodecahedronGeometry(0.6, 1), new THREE.MeshStandardMaterial({ color: PAL.rock, roughness: 1, flatShading: true }), rocks);
    const thornMat = new THREE.MeshStandardMaterial({ color: PAL.thorn, roughness: 0.6, emissive: PAL.thorn, emissiveIntensity: 0.15 });
    for (let v = 0; v < 3; v++) this.addInstanced(thornGeometry(v), thornMat, thorns[v]);
    this.addInstanced(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: PAL.rubble, roughness: 1 }), rubble);

    // Structures.
    const wallNew: THREE.Matrix4[] = [];
    const wallOld: THREE.Matrix4[] = [];
    const wallDark: THREE.Matrix4[] = [];
    const wallCap: THREE.Matrix4[] = [];
    const wallLine: THREE.Matrix4[] = [];
    for (let y = 0; y < map.h; y++) {
      for (let x = 0; x < map.w; x++) {
        const t = tileAt(map, x, y);
        if (!t.structure || t.structure.kind === 'crate') continue;
        const top = t.elevation * ELEV;
        const tall = t.structure.kind === 'wall' ? 1.15 : 0.5;
        const overgrown = t.structure.overgrowth >= 2;
        // A post on every tile, and panels to each neighbouring wall, so a line of walls is one wall.
        const thick = tall > 1 ? 0.4 : 0.36;
        const arms: [number, number][] = ([[1, 0], [-1, 0], [0, 1], [0, -1]] as [number, number][]).filter(([dx, dy]) => this.hasWall(c, x + dx, y + dy));
        if (!arms.length) arms.push([1, 0], [-1, 0]); // on its own: a short piece facing north and south
        const alone = !arms.some(([dx, dy]) => this.hasWall(c, x + dx, y + dy));
        const long = alone ? 0.42 : 0.5;
        const piece = (list: THREE.Matrix4[], w: number, h: number, d: number, px: number, py: number, pz: number) => list.push(new THREE.Matrix4().makeScale(w, h, d).setPosition(px, py, pz));
        const panel = overgrown ? wallOld : wallNew;
        // The same height and thickness all along: posts only fill the corners.
        const part = (w: number, d: number, px: number, py: number) => {
          piece(wallDark, w + 0.06, 0.12, d + 0.06, px, top + 0.06, py);
          piece(panel, w, tall - 0.1, d, px, top + 0.05 + (tall - 0.1) / 2, py);
          piece(wallCap, w + 0.05, 0.07, d + 0.05, px, top + tall - 0.03, py);
          piece(wallLine, w + 0.012, 0.05, d + 0.012, px, top + tall * 0.7, py);
        };
        part(thick, thick, x, y);
        for (const [dx, dy] of arms) part(dx ? long : thick, dx ? thick : long, x + (dx * long) / 2, y + (dy * long) / 2);
        if (t.structure.overgrowth > 0) {
          const vine = new THREE.Mesh(thornGeometry(Math.floor(hash(x * 41 + y) * 3)), thornMat);
          vine.position.set(x, top + tall * 0.6, y);
          vine.scale.set(0.9, 0.5 + t.structure.overgrowth * 0.15, 0.9);
          this.terrain.add(vine);
        }
      }
    }
    const brick = new THREE.BoxGeometry(1, 1, 1);
    this.addInstanced(brick, new THREE.MeshStandardMaterial({ color: 0xe6dfcf, roughness: 0.75 }), wallNew);
    this.addInstanced(brick, new THREE.MeshStandardMaterial({ color: PAL.wallOvergrown, roughness: 0.85 }), wallOld);
    this.addInstanced(brick, new THREE.MeshStandardMaterial({ color: PAL.buildingDark, roughness: 0.8 }), wallDark);
    this.addInstanced(brick, new THREE.MeshStandardMaterial({ color: 0x8b949b, roughness: 0.55, metalness: 0.15 }), wallCap);
    this.addInstanced(brick, new THREE.MeshStandardMaterial({ color: PAL.buildingTrim, roughness: 0.7 }), wallLine);

    for (const b of c.buildings) if (!b.destroyed && b.id !== without) this.terrain.add(buildingMesh(c, b, this.assets));
    if (MOODS[this.sky].lamps) this.lightLamps(c);
    this.beacons = [];
    for (const pod of c.pods ?? []) {
      if (pod.taken) continue;
      const g = podMesh();
      g.name = `pod:${pod.id}`;
      g.position.copy(this.world(c, pod.pos));
      // Each lies at its own angle, as it came down.
      g.rotation.y = ((pod.pos.x * 7 + pod.pos.y * 13) % 10) * 0.6;
      this.terrain.add(g);
      this.beacons.push(g);
    }
    for (const list of [buckets, ...outer])
      for (const [m, mats] of list)
        for (const im of instanced(m, mats, outer.indexOf(list) < 4)) {
          im.userData.shared = true;
          this.terrain.add(im);
        }
  }

  private beyond: Beyond | null = null;
  private picture: THREE.DataTexture | null = null;

  private hasWall(c: Campaign, x: number, y: number): boolean {
    const st = inBounds(c.map, x, y) ? tileAt(c.map, x, y).structure : null;
    return !!st && st.kind !== 'crate';
  }

  private addInstanced(geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[], shadows = true) {
    if (!mats.length) return;
    const m = new THREE.InstancedMesh(geo, mat, mats.length);
    mats.forEach((x, i) => m.setMatrixAt(i, x));
    m.castShadow = shadows;
    m.receiveShadow = true;
    this.terrain.add(m);
  }

  /** Warm light by every building, for the dark missions. */
  private lightLamps(c: Campaign) {
    for (const b of c.buildings.filter((x) => !x.destroyed)) {
      const cx = b.pos.x + (b.size - 1) / 2;
      const cz = b.pos.y + (b.size - 1) / 2;
      const y = tileAt(c.map, b.pos.x, b.pos.y).elevation * ELEV;
      const glow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: softDisc(), color: 0xffb060, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false }));
      glow.scale.setScalar(b.size + 7);
      glow.position.set(cx, y + 0.05, cz);
      glow.renderOrder = 1;
      this.terrain.add(glow);
      if (this.lowQuality) continue;
      const lamp = new THREE.PointLight(0xffb870, 26, 10, 1.7);
      lamp.position.set(cx, y + 2.6, cz + b.size / 2 + 0.6);
      this.terrain.add(lamp);
    }
  }

  // ---------------------------------------------------------------- nest and spores

  /** Draw the nest and the clouds as they are now. */
  private syncProps(c: Campaign) {
    for (const ch of [...this.props.children]) this.props.remove(ch);
    const b = c.battle;
    if (!b) return;
    if (b.nest && b.nest.hp > 0 && b.phase !== 'over') {
      const at = this.world(c, nestTiles(b.nest)[0]);
      const g = nestMesh(b.nest.hp, b.nest.maxHp);
      g.position.set(at.x + (b.nest.size - 1) / 2, at.y, at.z + (b.nest.size - 1) / 2);
      g.userData.breathe = true;
      this.props.add(g);
    }
    // The ship hangs over the beacon until everyone is on board (see hover).
    const beacon = b.ship && b.phase !== 'over' ? c.buildings.find((x) => x.kind === 'beacon' && !x.destroyed) : null;
    if (beacon) {
      if (!this.ship) this.hover(c, beacon.pos);
    } else if (!b.ship) this.dropShip();
    if (b.phase !== 'over') for (const s of b.snares ?? []) {
      const g = snareMesh();
      g.position.copy(this.world(c, s.at));
      this.props.add(g);
    }
    for (const q of b.clouds ?? []) {
      const g = cloudMesh(q.turns);
      g.position.copy(this.world(c, q.at));
      g.userData.cloud = true;
      this.props.add(g);
    }
  }

  // ---------------------------------------------------------------- units

  sync(c: Campaign) {
    this.syncProps(c);
    const b = c.battle;
    const seen = new Set<string>();
    if (b) {
      for (const u of b.units) {
        seen.add(u.colonistId);
        const col = c.colonists.find((x) => x.id === u.colonistId)!;
        let g = this.units.get(u.colonistId);
        if (!g) {
          g = colonistMesh(col.role, col.retired, col.portraitSeed, this.assets);
          g.userData.kind = 'colonist';
          // Face the way the creatures come from: away from the colony's centre.
          g.rotation.y = Math.atan2(u.pos.x - CENTER.x, u.pos.y - CENTER.y) || Math.PI;
          this.scene.add(g);
          this.units.set(u.colonistId, g);
          g.getObjectByName('figure')!.scale.setScalar(COLONIST_SIZE);
          this.addLabel(u.colonistId, g, 1.72);
        }
        g.userData.tile = { ...u.pos };
        g.position.copy(this.world(c, u.pos));
        const body = g.getObjectByName('figure')!;
        body.rotation.z = u.downed ? Math.PI / 2 : 0;
        body.position.y = u.downed ? 0.2 : 0;
        const ow = g.getObjectByName('overwatch')!;
        ow.visible = u.overwatch;
        body.rotation.x = u.carriedBy ? 0.5 : 0;
      }
      for (const k of b.creatures) {
        if (!k.alive || !k.arrived) continue;
        seen.add(k.id);
        let g = this.units.get(k.id);
        if (!g) {
          g = creatureMesh(k);
          g.userData.kind = 'creature';
          if (k.facing) g.rotation.y = Math.atan2(k.facing.x, k.facing.y);
          else faceCentre(g, k.pos);
          this.scene.add(g);
          this.units.set(k.id, g);
          this.addLabel(k.id, g, creatureLabelHeight(k.species));
        }
        g.userData.tile = { ...k.pos };
        g.position.copy(this.world(c, k.pos));
        this.dress(g, k);
        setBurrowed(g, k.burrowed);
      }
    }
    for (const [id, g] of this.units) {
      if (seen.has(id)) continue;
      this.scene.remove(g);
      this.units.delete(id);
      this.removeLabel(id);
    }
    this.refreshLabels(c);
  }

  /** What a creature's state changes about its figure. */
  private dress(g: THREE.Group, k: Creature) {
    g.userData.rider = k.carrying ?? null;
    g.userData.slowed = k.slowed;
    g.userData.kneeling = !!k.kneeling;
    g.userData.pawing = !!k.run;
    g.userData.stunned = !!k.stunned;
    if (k.species === 'thornback' && k.facing) g.rotation.y = Math.atan2(k.facing.x, k.facing.y);
  }

  clearUnits() {
    this.dropShip();
    for (const o of this.remains) this.scene.remove(o);
    this.remains = [];
    for (const ch of [...this.props.children]) this.props.remove(ch);
    this.effects.clear();
    for (const [id, g] of this.units) {
      this.scene.remove(g);
      this.removeLabel(id);
    }
    this.units.clear();
    // Damage numbers from the battle fade on their own, but not into the next phase.
    for (const f of this.floaters) f.el.remove();
    this.floaters = [];
  }

  /** Earth's ship, while it hangs over the beacon. */
  private ship: THREE.Group | null = null;

  private dropShip() {
    if (this.ship) this.scene.remove(this.ship);
    this.ship = null;
  }

  /** The ship in its place above the beacon, with its ladder down and its light on the ground. */
  private hover(c: Campaign, at: Vec): { g: THREE.Group; y: number } {
    this.dropShip();
    const g = shipMesh(false);
    g.scale.setScalar(SHIP_SIZE);
    const light = new THREE.Group();
    light.name = 'ladder';
    // Children of the ship are drawn at its scale: lengths here are the ladder's own.
    const long = (HOVER - 0.1) / SHIP_SIZE + 0.9;
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 2.6, long, 24, 1, true), new THREE.MeshBasicMaterial({ color: 0xffe2a8, transparent: true, opacity: 0.13, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    cone.position.y = 0.9 - long / 2;
    cone.raycast = () => {};
    light.add(cone);
    const steel = new THREE.MeshStandardMaterial({ color: PAL.buildingTrim, roughness: 0.6 });
    const bar = (w: number, h: number, x: number, y: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.08), steel);
      m.position.set(x, y, LADDER / SHIP_SIZE);
      light.add(m);
    };
    for (const x of [-0.36, 0.36]) bar(0.08, long, x, 0.9 - long / 2);
    for (let i = 0; i < 12; i++) bar(0.7, 0.08, 0, 0.7 - (i * long) / 12);
    g.add(light);
    const ground = this.world(c, at).add(new THREE.Vector3(0.5, 0, 0.5));
    g.position.copy(ground).add(new THREE.Vector3(0, HOVER, -0.5));
    this.scene.add(g);
    this.ship = g;
    return { g, y: ground.y + HOVER };
  }

  /** What stays lying on the map: the hill. */
  private remains: THREE.Object3D[] = [];

  // ---------------------------------------------------------------- labels (HP pips)

  private addLabel(id: string, obj: THREE.Object3D, dy: number) {
    const el = document.createElement('div');
    el.className = 'unit-label';
    this.labelLayer.appendChild(el);
    this.labels.set(id, { el, obj, dy });
  }

  private removeLabel(id: string) {
    const l = this.labels.get(id);
    if (l) l.el.remove();
    this.labels.delete(id);
  }

  /** `moving`: the world's turn is being shown, and what is heard next turn is not known yet. */
  refreshLabels(c: Campaign, moving = false) {
    const b = c.battle;
    if (!b) return;
    const listening = !moving && b.creatures.some((k) => k.alive && k.arrived && k.burrowed);
    for (const [id, l] of this.labels) {
      const k = b.creatures.find((x) => x.id === id);
      if (k) {
        if (k.burrowed) {
          if (moving) {
            l.el.innerHTML = '<span class="tag">underground</span>';
            continue;
          }
          const u = hears(c, k);
          const who = u ? c.colonists.find((x) => x.id === u.colonistId)!.name.split(' ')[0] : '';
          l.el.innerHTML = `<span class="tag">${who ? `hears ${who}` : 'hears no one'}${k.slowed ? ' · slowed' : ''}</span>`;
          continue;
        }
        const flags = [k.slowed ? 'slowed' : '', k.blinded > 0 ? 'blind' : '', k.burning ? 'burning' : '', k.marked ? 'pointed out' : '', k.kneeling ? 'heart open' : '', shelled(k) ? 'shell closed' : '', k.run ? 'about to run' : '', k.stunned ? 'stunned' : '', k.held ? 'snared' : ''].filter(Boolean);
        l.el.innerHTML = pips(k.hp, k.maxHp, 'world') + (flags.length ? `<span class="tag">${flags.join(' · ')}</span>` : '');
        continue;
      }
      const u = b.units.find((x) => x.colonistId === id);
      const col = c.colonists.find((x) => x.id === id);
      if (u && col) {
        const status = u.downed ? `<span class="tag danger">${u.stabilized ? 'stable' : `bleeding ${u.bleed}`}</span>` : u.carriedBy ? '<span class="tag danger">taken!</span>' : u.overwatch ? '<span class="tag">overwatch</span>' : '';
        const noise = listening && !u.downed && !u.carriedBy ? NOISE_NAME[u.noise ?? 0] : '';
        l.el.innerHTML = pips(col.hp, col.maxHp, 'colony') + status + (noise ? `<span class="tag loud">${noise}</span>` : '');
      }
    }
  }

  /**
   * Show where waves will come from: a red column at each entry, and a label that slides
   * to the screen edge (with an arrow) when the entry is out of view.
   */
  setWaveMarkers(c: Campaign, list: { at: Vec; label: string; imminent: boolean }[]) {
    for (const ch of [...this.markers.children]) {
      this.markers.remove(ch);
      (ch as THREE.Mesh).geometry?.dispose();
    }
    for (const l of this.markerLabels) l.el.remove();
    this.markerLabels = [];
    for (const m of list) {
      const base = this.world(c, m.at);
      const color = m.imminent ? PAL.danger : 0xd07a3a;
      const column = new THREE.Mesh(
        new THREE.BoxGeometry(0.9, 7, 0.9),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.22, depthWrite: false }),
      );
      column.position.copy(base).add(new THREE.Vector3(0, 3.5, 0));
      column.userData.pulse = true;
      this.markers.add(column);
      const ring = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(3, 0.02, 3)),
        new THREE.LineBasicMaterial({ color, depthTest: false }),
      );
      ring.position.copy(base).add(new THREE.Vector3(0, 0.08, 0));
      ring.renderOrder = 8;
      this.markers.add(ring);
      const el = document.createElement('div');
      el.className = `wave-label${m.imminent ? ' imminent' : ''}`;
      el.innerHTML = `<span class="arrow">▲</span><span class="txt">${m.label}</span>`;
      this.labelLayer.appendChild(el);
      this.markerLabels.push({ el, pos: base.clone().add(new THREE.Vector3(0, 2.2, 0)) });
    }
  }

  /** Signs for what the next turns bring: which building is about to be run into, and what it will cost. */
  setSigns(c: Campaign, list: Sign[]) {
    for (const l of this.signs) l.el.remove();
    this.signs = list.map((m) => {
      const el = document.createElement('div');
      el.className = `wave-label run-sign ${m.kind}`;
      el.innerHTML = `<span class="arrow">▲</span><span class="txt">${m.text}</span>`;
      this.labelLayer.appendChild(el);
      return { el, pos: this.world(c, m.at, m.lift) };
    });
  }

  /** Small labels over enemies: what the selected colonist could do to them from a hovered tile. */
  setPreviewLabels(c: Campaign, list: { at: Vec; text: string; good: boolean }[]) {
    for (const l of this.previewLabels) l.el.remove();
    this.previewLabels = list.map((p) => {
      const el = document.createElement('div');
      el.className = `preview-label${p.good ? ' good' : ''}`;
      el.textContent = p.text;
      this.labelLayer.appendChild(el);
      return { el, pos: this.world(c, p.at, 1.75) };
    });
  }

  /** Cargo pods still lying out, whose beacons blink. */
  private beacons: THREE.Object3D[] = [];

  private updateMarkers() {
    const blink = 0.5 + 0.5 * Math.sin(this.time * 3);
    for (const g of this.beacons) {
      const ring = g.getObjectByName('ring') as THREE.Mesh | undefined;
      if (ring) {
        (ring.material as THREE.MeshBasicMaterial).opacity = 0.25 + 0.45 * blink;
        ring.scale.setScalar(1 + 0.25 * blink);
      }
      const lamp = g.getObjectByName('lamp') as THREE.Mesh | undefined;
      if (lamp) (lamp.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.4 + 1.6 * blink;
    }
    for (const m of this.previewLabels) {
      const p = m.pos.clone().project(this.camera);
      const visible = p.z < 1 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1;
      m.el.style.display = visible ? '' : 'none';
      m.el.style.transform = `translate(${((p.x + 1) / 2) * this.renderer.domElement.clientWidth}px, ${((1 - p.y) / 2) * this.renderer.domElement.clientHeight}px) translate(-50%, -100%)`;
    }
    const w = this.renderer.domElement.clientWidth;
    const h = this.renderer.domElement.clientHeight;
    for (const ch of this.overlay.children) {
      if (ch.userData.bob !== undefined) {
        ch.position.y = ch.userData.bob + 0.08 * Math.sin(this.time * 4);
        ch.rotation.y = this.time * 1.5;
      }
      // Arrows that light up one after the other, the way it will run.
      if (ch.userData.march !== undefined) ((ch as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = ch.userData.bright * (0.35 + 0.65 * Math.max(0, Math.sin(this.time * 5 - ch.userData.march * 0.8)));
      if (ch.userData.throb) ((ch as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.65 + 0.35 * Math.sin(this.time * 5);
    }
    for (const ch of this.markers.children) {
      if (ch.userData.pulse) ((ch as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.16 + 0.1 * Math.sin(this.time * 4);
    }
    if (!this.markerLabels.length && !this.signs.length) return;
    // Where the interface and the figures are on the screen: a sign goes beside them.
    const taken: ScreenBox[] = [...(this.labelAvoid?.() ?? [])];
    const foot = new THREE.Vector3();
    const top = new THREE.Vector3();
    for (const g of this.units.values()) {
      if (!g.visible || g.userData.dead) continue;
      g.getWorldPosition(foot);
      top.copy(foot).setY(foot.y + 1.6);
      foot.project(this.camera);
      top.project(this.camera);
      if (foot.z > 1) continue;
      const cx = ((foot.x + 1) / 2) * w;
      const y1 = ((1 - foot.y) / 2) * h;
      const y0 = ((1 - top.y) / 2) * h;
      taken.push({ x0: cx - (y1 - y0) * 0.45, x1: cx + (y1 - y0) * 0.45, y0, y1: y1 + 8 });
    }
    for (const m of [...this.signs, ...this.markerLabels]) {
      const p = m.pos.clone().project(this.camera);
      const behind = p.z > 1;
      let x = behind ? -p.x : p.x;
      let y = behind ? -p.y : p.y;
      const inside = !behind && Math.abs(x) < 0.92 && Math.abs(y) < 0.86;
      const arrow = m.el.querySelector<HTMLElement>('.arrow')!;
      if (inside) {
        arrow.style.display = 'none';
      } else {
        // Clamp to the screen edge and point toward the entry.
        const k = Math.max(Math.abs(x) / 0.9, Math.abs(y) / 0.8, 1);
        x /= k;
        y /= k;
        arrow.style.display = '';
        arrow.style.transform = `rotate(${Math.atan2(x, y)}rad)`;
      }
      // Keep the whole label on screen, not just its centre.
      const lw = m.el.offsetWidth / 2 + 8;
      const lh = m.el.offsetHeight / 2 + 8;
      let px = THREE.MathUtils.clamp(((x + 1) / 2) * w, lw, w - lw);
      let py = THREE.MathUtils.clamp(((1 - y) / 2) * h, lh + 50, h - lh - 215);
      // Never under the HUD, and never over a figure or another sign: the nearest free place, up or down first.
      const free = (cx: number, cy: number) => taken.every((r) => cx + lw - 4 <= r.x0 || cx - lw + 4 >= r.x1 || cy + lh - 4 <= r.y0 || cy - lh + 4 >= r.y1);
      let spot = { x: px, y: py };
      search: for (let d = 0; d <= 480; d += 12)
        for (const [dx, dy] of [[0, 1], [0, -1], [-1, 0], [1, 0], [-1, 1], [1, 1], [-1, -1], [1, -1]]) {
          const q = { x: THREE.MathUtils.clamp(px + dx * d, lw, w - lw), y: THREE.MathUtils.clamp(py + dy * d, lh + 50, h - lh - 215) };
          if (!free(q.x, q.y)) continue;
          spot = q;
          break search;
        }
      px = spot.x;
      py = spot.y;
      taken.push({ x0: px - lw, x1: px + lw, y0: py - lh, y1: py + lh });
      m.el.style.transform = `translate(${px}px, ${py}px) translate(-50%, -50%)`;
    }
  }

  private updateLabels(dt: number) {
    this.updateMarkers();
    const w = this.renderer.domElement.clientWidth;
    const h = this.renderer.domElement.clientHeight;
    const v = new THREE.Vector3();
    // Health pips and status tags: figures that stand close together on screen would print their
    // labels on top of each other, so a label that would overlap one already placed (nearer the
    // camera, lower on screen) moves up above it.
    const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
    const shown: { l: Label; x: number; y: number; lw: number; lh: number }[] = [];
    for (const l of this.labels.values()) {
      l.obj.getWorldPosition(v);
      v.y += l.dy;
      v.project(this.camera);
      const visible = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1 && l.obj.visible;
      l.el.style.display = visible ? '' : 'none';
      if (visible) shown.push({ l, x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h, lw: l.el.offsetWidth, lh: l.el.offsetHeight });
    }
    shown.sort((a, b) => b.y - a.y);
    for (const s of shown) {
      let y = s.y;
      for (let tries = 0; tries < 6; tries++) {
        const hit = placed.find((r) => s.x - s.lw / 2 < r.x1 && s.x + s.lw / 2 > r.x0 && y - s.lh < r.y1 && y > r.y0);
        if (!hit) break;
        y = hit.y0 - 1;
      }
      placed.push({ x0: s.x - s.lw / 2, x1: s.x + s.lw / 2, y0: y - s.lh, y1: y });
      s.l.el.style.transform = `translate(${s.x}px, ${y}px) translate(-50%, -100%)`;
    }
    for (const f of [...this.floaters]) {
      f.t += dt * this.speed;
      v.copy(f.pos);
      v.y += f.t * 0.8;
      v.project(this.camera);
      f.el.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px) translate(-50%, -100%)`;
      f.el.style.opacity = String(Math.max(0, 1 - f.t / 1.4));
      if (f.t > 1.4) {
        f.el.remove();
        this.floaters.splice(this.floaters.indexOf(f), 1);
      }
    }
  }

  float(text: string, pos: THREE.Vector3, cls: string) {
    const el = document.createElement('div');
    el.className = `floater ${cls}`;
    el.textContent = text;
    this.labelLayer.appendChild(el);
    // Several numbers on the same spot in quick succession (overwatch, then a shot) stack upward
    // instead of printing over each other. So do words, which are wider, over two that stand side by side.
    const wide = text.length > 8 ? 2.6 : 0.9;
    const near = this.floaters.filter((f) => f.t < 0.9 && Math.hypot(f.pos.x - pos.x, f.pos.z - pos.z) < wide).length;
    this.floaters.push({ el, pos: pos.clone().add(new THREE.Vector3(0, 0.45 + near * 0.42, 0)), t: 0 });
  }

  // ---------------------------------------------------------------- overlay

  setOverlay(c: Campaign, o: OverlaySpec) {
    for (const ch of [...this.overlay.children]) {
      this.overlay.remove(ch);
      (ch as THREE.Mesh).geometry?.dispose();
    }
    const quad = new THREE.PlaneGeometry(0.94, 0.94).rotateX(-Math.PI / 2);
    const addTiles = (tiles: Vec[] | undefined, color: number, opacity: number, lift = 0.03, cells = true) => {
      if (!tiles?.length) return;
      const m = new THREE.InstancedMesh(cells ? quad : new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, map: cells ? tileFace() : null, transparent: true, opacity, depthWrite: false }), tiles.length);
      tiles.forEach((p, i) => m.setMatrixAt(i, new THREE.Matrix4().setPosition(p.x, this.height(c, p) + lift, p.y)));
      m.renderOrder = 2;
      this.overlay.add(m);
    };
    // An area as one shape: a light wash, and a clear line round its edge.
    const addArea = (tiles: Vec[] | undefined, color: number, opacity: number, line: number, lift = 0.04, cells = true) => {
      if (!tiles?.length) return;
      addTiles(tiles, color, opacity, lift, cells);
      const inside = new Set(tiles.map((p) => p.y * 1000 + p.x));
      const bars: THREE.Matrix4[] = [];
      for (const p of tiles)
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          if (inside.has((p.y + dy) * 1000 + p.x + dx)) continue;
          bars.push(new THREE.Matrix4().makeScale(dx ? 0.07 : 1.05, 1, dx ? 1.05 : 0.07).setPosition(p.x + dx * 0.5, this.height(c, p) + lift + 0.015, p.y + dy * 0.5));
        }
      const m = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: line, depthWrite: false }), bars.length);
      bars.forEach((x, i) => m.setMatrixAt(i, x));
      m.renderOrder = 3;
      this.overlay.add(m);
    };
    addArea(o.zone, PAL.zone, 0.12, 0.35);
    addArea(o.dash, PAL.dash, 0.07, 0.8, 0.04, false);
    addArea(o.walk, PAL.walk, 0.26, 0.95);
    addArea(o.home, PAL.zone, 0.3, 1, 0.055);
    addArea(o.danger, PAL.danger, 0.5, 1, 0.06);
    addArea(o.area, o.areaValid === false ? PAL.retired : PAL.danger, 0.45, 1, 0.07);
    if (o.footprint) addTiles(o.footprint.tiles, o.footprint.valid ? PAL.zone : PAL.danger, 0.5, 0.05);
    addTiles(o.marks, PAL.buildingTrim, 0.35, 0.05);
    if (o.preview) addTiles(o.preview.tiles, o.preview.valid ? PAL.zone : PAL.danger, 0.55, 0.06);
    addTiles(o.incoming, PAL.danger, 0.3, 0.04);
    for (const r of o.runs ?? []) {
      const color = r.next ? PAL.danger : AMBER;
      addArea(r.lane, color, r.next ? 0.5 : 0.16, 1, 0.06, r.next);
      const tiles = [r.at, ...r.lane];
      r.lane.forEach((p, i) => {
        const back = tiles[i];
        const arrow = new THREE.Mesh(chevronGeometry(), new THREE.MeshBasicMaterial({ color: r.next ? 0xffe3d6 : AMBER, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
        arrow.position.copy(this.world(c, p, 0.1));
        arrow.rotation.y = Math.atan2(p.x - back.x, p.y - back.y);
        arrow.userData.march = i;
        arrow.userData.bright = r.next ? 1 : 0.85;
        arrow.renderOrder = 4;
        this.overlay.add(arrow);
      });
      if (r.from && (r.from.x !== r.at.x || r.from.y !== r.at.y)) {
        // Still on its way: dots to where it will line up, and a ring where it will stand.
        const a = this.world(c, r.from, 0.12);
        const z = this.world(c, r.at, 0.12);
        const n = Math.max(2, Math.round(a.distanceTo(z) / 0.5));
        const dots = new THREE.InstancedMesh(new THREE.CircleGeometry(0.09, 10).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false }), n);
        for (let i = 0; i < n; i++) dots.setMatrixAt(i, new THREE.Matrix4().setPosition(a.clone().lerp(z, (i + 1) / (n + 1))));
        dots.renderOrder = 4;
        this.overlay.add(dots);
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.36, 0.46, 28).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false }));
        ring.position.copy(z);
        ring.renderOrder = 4;
        this.overlay.add(ring);
      }
      if (r.hits) {
        // A thick frame on the ground round what it will hit.
        const s = r.hits.size;
        const mid = this.world(c, r.hits.pos, 0.1).add(new THREE.Vector3((s - 1) / 2, 0, (s - 1) / 2));
        const half = s / 2 + 0.12;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const bar = new THREE.Mesh(new THREE.PlaneGeometry(dx ? 0.16 : half * 2 + 0.16, dx ? half * 2 + 0.16 : 0.16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false }));
          bar.position.copy(mid).add(new THREE.Vector3(dx * half, 0, dz * half));
          bar.userData.throb = r.next;
          bar.renderOrder = 4;
          this.overlay.add(bar);
        }
      }
      if (r.stops) {
        const cross = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.66, 4, 1).rotateX(-Math.PI / 2).rotateY(Math.PI / 4), new THREE.MeshBasicMaterial({ color: PAL.zone, depthTest: false, transparent: true }));
        cross.position.copy(this.world(c, r.stops, 0.12));
        cross.renderOrder = 6;
        this.overlay.add(cross);
      }
    }
    for (const d of o.digs ?? []) {
      // It digs in a straight line under everything, so the line is drawn over everything.
      const color = d.heard ? 0xffd166 : 0xff8a7a;
      const a = this.world(c, d.from, 0.25);
      const z = this.world(c, d.to, 0.25);
      const far = a.distanceTo(z);
      const n = Math.max(1, Math.floor(far / 0.8));
      const dashes = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.1, 0.45).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.9 }), n);
      const at = new THREE.Object3D();
      for (let i = 0; i < n; i++) {
        at.position.lerpVectors(a, z, (i + 0.5) / n);
        at.lookAt(z);
        at.updateMatrix();
        dashes.setMatrixAt(i, at.matrix);
      }
      dashes.renderOrder = 6;
      this.overlay.add(dashes);
      if (!d.heard) continue;
      // Rings like sound spreading, round whoever it hears.
      for (const r of [0.55, 0.8, 1.05]) {
        const ring = new THREE.Mesh(new THREE.RingGeometry(r, r + 0.05, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1.15 - r * 0.7, depthTest: false }));
        ring.position.copy(this.world(c, d.to, 0.08));
        ring.renderOrder = 5;
        this.overlay.add(ring);
      }
    }
    if (o.outline) {
      const { x0, y0, x1, y1 } = o.outline;
      const pts = [
        new THREE.Vector3(x0 - 0.5, 0.06, y0 - 0.5), new THREE.Vector3(x1 + 0.5, 0.06, y0 - 0.5),
        new THREE.Vector3(x1 + 0.5, 0.06, y1 + 0.5), new THREE.Vector3(x0 - 0.5, 0.06, y1 + 0.5), new THREE.Vector3(x0 - 0.5, 0.06, y0 - 0.5),
      ];
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: PAL.walk, dashSize: 0.5, gapSize: 0.25, depthTest: false }));
      line.computeLineDistances();
      line.renderOrder = 4;
      this.overlay.add(line);
    }

    const square = (p: Vec, color: number, size: number, lift: number) => {
      const s = size / 2;
      const g = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-s, 0, -s), new THREE.Vector3(s, 0, -s), new THREE.Vector3(s, 0, s), new THREE.Vector3(-s, 0, s), new THREE.Vector3(-s, 0, -s),
      ]);
      const line = new THREE.Line(g, new THREE.LineBasicMaterial({ color, depthTest: false }));
      line.position.copy(this.world(c, p, lift));
      line.renderOrder = 5;
      this.overlay.add(line);
    };
    if (o.hover) square(o.hover, PAL.select, 0.96, 0.05);
    if (o.selected) {
      // The selected colonist: a solid ring at their feet and a marker over their head that
      // bobs, in the colony's colour, so they can be found at a glance.
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.34, 0.47, 32).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: COLONY_ORANGE, transparent: true, opacity: 0.9, depthTest: false }),
      );
      ring.position.copy(this.world(c, o.selected, 0.07));
      ring.renderOrder = 5;
      this.overlay.add(ring);
      const chevron = new THREE.Mesh(
        new THREE.ConeGeometry(0.16, 0.26, 4).rotateX(Math.PI),
        new THREE.MeshBasicMaterial({ color: COLONY_ORANGE, depthTest: false }),
      );
      chevron.position.copy(this.world(c, o.selected, 2.05));
      chevron.userData.bob = chevron.position.y;
      chevron.renderOrder = 9;
      this.overlay.add(chevron);
    }
    for (const t of o.targets ?? []) {
      const big = c.battle?.creatures.some((q) => q.alive && q.species === 'hill' && q.pos.x === t.x && q.pos.y === t.y);
      const r = big ? 1.98 : 0.58;
      const frame = new THREE.Mesh(new THREE.RingGeometry(r, r + 0.09, 4, 1).rotateX(-Math.PI / 2).rotateY(Math.PI / 4), new THREE.MeshBasicMaterial({ color: PAL.danger, depthTest: false, transparent: true }));
      frame.position.copy(this.world(c, t, 0.07));
      frame.renderOrder = 5;
      this.overlay.add(frame);
    }

    if (o.path && o.path.length > 1) {
      const pts = o.path.map((p) => this.world(c, p, 0.12));
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: PAL.select, depthTest: false }));
      line.renderOrder = 6;
      this.overlay.add(line);
    }

    if (o.cover) this.coverShields(c, o.cover);
  }

  private coverShields(c: Campaign, p: Vec) {
    const here = tileAt(c.map, p.x, p.y);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = p.x + dx;
      const y = p.y + dy;
      if (!inBounds(c.map, x, y)) continue;
      const t = tileAt(c.map, x, y);
      let lvl = 0;
      if (t.base === 'rock' || t.buildingId || t.structure?.kind === 'wall' || t.elevation > here.elevation) lvl = 2;
      else if (t.structure || t.base === 'tree' || t.growth || t.rubble) lvl = 1;
      if (t.structure && t.structure.overgrowth >= 2) lvl = Math.max(0, lvl - 1);
      if (!lvl) continue;
      const h = lvl === 2 ? 0.7 : 0.35;
      const plate = new THREE.Mesh(
        new THREE.PlaneGeometry(0.6, h),
        new THREE.MeshBasicMaterial({ color: lvl === 2 ? PAL.walk : PAL.dash, transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthTest: false }),
      );
      plate.position.copy(this.world(c, p, h / 2 + 0.05)).add(new THREE.Vector3(dx * 0.45, 0, dy * 0.45));
      plate.rotation.y = dx !== 0 ? Math.PI / 2 : 0;
      plate.renderOrder = 7;
      this.overlay.add(plate);
    }
  }

  // ---------------------------------------------------------------- playback

  async play(c: Campaign, events: BattleEvent[], onStep?: (e: BattleEvent) => void) {
    for (const e of events) {
      onStep?.(e);
      switch (e.t) {
        case 'move': {
          const g = this.units.get(e.id);
          if (!g) break;
          const end = e.path[e.path.length - 1];
          if (g.userData.kind === 'colonist') {
            // Follow your own people.
            this.focus(end);
          } else if (!this.onScreen(this.world(c, e.path[0])) || !this.onScreen(this.world(c, end))) {
            // Show the world's moves that would otherwise happen off-screen.
            this.focus(end);
            await this.wait(0.35);
          }
          for (let i = 1; i < e.path.length; i++) {
            const a = this.world(c, e.path[i - 1]);
            const b = this.world(c, e.path[i]);
            // Everyone faces where they walk.
            g.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
            const big = g.userData.species === 'hill';
            await this.tween(big ? 0.9 : e.fast ? 0.055 : g.userData.species === 'thornback' ? 0.15 : 0.09, (k) => {
              g.position.lerpVectors(a, b, k);
              g.position.y += Math.sin(k * Math.PI) * 0.08;
            });
            if (big) this.effects.nudge(0.6);
            if (e.fast) this.puff(a, 0.45, 0x9a8a68);
          }
          g.userData.tile = { ...e.path[e.path.length - 1] };
          break;
        }
        case 'arrive': {
          const k = c.battle?.creatures.find((x) => x.id === e.id);
          if (!k || this.units.has(e.id)) break;
          const g = creatureMesh(k);
          g.userData.kind = 'creature';
          g.userData.tile = { ...e.at };
          g.position.copy(this.world(c, e.at));
          setBurrowed(g, k.burrowed);
          faceCentre(g, e.at);
          this.dress(g, k);
          if (k.species === 'hill') {
            // The finale's threat gets a proper entrance.
            this.focus(e.at);
            const y = g.position.y;
            this.scene.add(g);
            this.effects.nudge(1);
            this.puff(g.position, 1.8, 0x7a6a50);
            await this.tween(1.3, (q) => (g.position.y = y - 3.2 * (1 - q) ** 2));
          }
          this.scene.add(g);
          this.units.set(e.id, g);
          this.addLabel(e.id, g, creatureLabelHeight(k.species));
          break;
        }
        case 'surface': {
          const g = this.units.get(e.id);
          if (!g) break;
          g.position.copy(this.world(c, e.at));
          g.userData.tile = { ...e.at };
          setBurrowed(g, false);
          this.puff(g.position, 0.5, 0x6a5238);
          this.effects.nudge(0.35);
          await this.tween(0.35, (k) => (g.position.y = this.height(c, e.at) - 0.6 * (1 - k)));
          break;
        }
        case 'dig': {
          const g = this.units.get(e.id);
          if (!g) break;
          this.puff(g.position, 0.5, 0x6a5238);
          const y = g.position.y;
          await this.tween(0.3, (k) => (g.position.y = y - 0.6 * k));
          g.position.y = y;
          setBurrowed(g, true);
          break;
        }
        case 'shot':
        case 'strike': {
          const from = this.units.get(e.from);
          const to = this.units.get(e.to);
          if (!from || !to) break;
          // Turn to face what you are attacking.
          from.rotation.y = Math.atan2(to.position.x - from.position.x, to.position.z - from.position.z);
          if (!this.onScreen(to.position)) {
            this.focus({ x: (from.position.x + to.position.x) / 2, y: (from.position.z + to.position.z) / 2 });
            await this.wait(0.3);
          }
          from.userData.attack = 1;
          const a = from.position.clone().add(new THREE.Vector3(0, 0.92, 0));
          const tall = to.userData.species === 'skimmer' ? 1.6 : to.userData.species === 'hill' ? 1.1 : 0.62;
          const b = to.position.clone().add(new THREE.Vector3(0, tall, 0));
          if (to.userData.species === 'hill') {
            // Not into its middle: at the hide on this side, or up at the open heart.
            const side = a.clone().sub(b).setY(0).normalize();
            b.addScaledVector(side, 1.25);
            if (e.t === 'shot' && e.part === 'head') b.y += 0.9;
          }
          const isColony = e.t === 'shot';
          const melee = e.t === 'strike' ? e.kind !== 'quills' : WEAPONS[e.weapon].melee;
          if (!e.hit) b.add(new THREE.Vector3((Math.random() - 0.5) * 1.4, -0.1 + Math.random() * 0.4, (Math.random() - 0.5) * 1.4));
          const dir = b.clone().sub(a).normalize();
          if (melee) {
            const home = from.position.clone();
            const lunge = from.position.clone().lerp(to.position, 0.45);
            await this.tween(0.12, (k) => from.position.lerpVectors(home, lunge, k));
            void this.tween(0.14, (k) => from.position.lerpVectors(lunge, home, k));
          } else {
            await this.wait(0.1); // the gun comes up
            if (!this.instant) this.effects.shot(a, b, { color: isColony ? (e.weapon === 'longrifle' ? 0x9fe0ff : 0xffdc8a) : PAL.thornTip, heavy: isColony && WEAPONS[e.weapon].heavy, colony: isColony });
            await this.wait(0.07);
          }
          if (e.hit) {
            to.userData.hit = 1;
            this.flinch(to, dir);
            if (!this.instant) {
              const sp = to.userData.species as Creature['species'] | undefined;
              const [c1, c2] = sp ? BLOOD[sp] : [0xffd9a0, 0xf0ece2];
              // A glancing hit rings off in sparks; a real one takes something with it.
              const glance = isColony && e.damage <= 1;
              this.effects.burst(b, glance ? 7 : 8 + Math.min(10, e.damage * 2), { color: glance ? 0xfff0b0 : c1, color2: glance ? 0xffc050 : c2, size: glance ? 0.07 : 0.13, speed: glance ? 4.5 : 3, life: 0.65, dir: glance ? dir.clone().negate() : dir, floor: to.position.y });
              if (!isColony) this.effects.nudge(0.5);
              else if (e.damage >= 4) this.effects.nudge(0.3);
            }
          } else if (!this.instant && !melee) {
            // A miss kicks up dirt behind the target.
            const g = b.clone().addScaledVector(dir, 0.8).setY(to.position.y + 0.05);
            this.effects.burst(g, 5, { color: 0x8a7a5c, color2: 0x5c503c, size: 0.09, speed: 2.4, life: 0.5, floor: to.position.y });
          }
          this.float(e.hit ? (e.damage >= 99 ? 'kill' : `-${e.damage}`) : 'miss', to.position.clone().add(new THREE.Vector3(0, tall + 0.8, 0)), e.hit ? (isColony ? 'hit-world' : 'hit-colony') : 'miss');
          await this.wait(0.12);
          break;
        }
        case 'area': {
          const center = this.world(c, e.at, 0.3);
          const from = this.units.get(e.from);
          if (from) from.rotation.y = Math.atan2(center.x - from.position.x, center.z - from.position.z);
          if (from) from.userData.attack = 1;
          if (!this.onScreen(center)) this.focus(e.at);
          if (from && !this.instant) {
            const a = from.position.clone().add(new THREE.Vector3(0, 0.95, 0));
            if (e.weapon === 'flamer') {
              // A stream of fire from the nozzle to the tile.
              const dir = center.clone().sub(a);
              for (let i = 0; i < 6; i++) {
                this.effects.burst(a.clone().addScaledVector(dir, 0.12 + i * 0.15), 3, { color: 0xffc040, color2: 0xff6a20, size: 0.16 + i * 0.05, speed: 0.7, life: 0.5, gravity: -1.5, grow: 1, fade: true });
                await this.wait(0.035);
              }
            } else {
              const nade = new THREE.Mesh(new THREE.IcosahedronGeometry(0.11, 0), new THREE.MeshStandardMaterial({ color: 0x3a4a3a, emissive: 0xff4020, emissiveIntensity: 0.6 }));
              this.fx.add(nade);
              await this.tween(0.42, (k) => {
                nade.position.lerpVectors(a, center, k);
                nade.position.y += Math.sin(k * Math.PI) * 1.9;
                nade.rotation.set(k * 14, k * 9, 0);
              });
              this.fx.remove(nade);
              nade.geometry.dispose();
            }
          }
          if (!this.instant) this.effects.blast(center, e.radius + 0.5, e.weapon === 'flamer');
          for (const g of this.units.values()) if (Math.hypot(g.position.x - center.x, g.position.z - center.z) < e.radius + 1 && g !== from) g.userData.hit = 1;
          await this.wait(0.3);
          break;
        }
        case 'gnaw': {
          const g = this.units.get(e.from);
          if (g) {
            const home = g.position.clone();
            await this.tween(0.2, (k) => (g.position.y = home.y + Math.sin(k * Math.PI) * 0.2));
            const bld = c.buildings.find((x) => x.id === e.building);
            if (bld && !this.instant) {
              const p = new THREE.Vector3(THREE.MathUtils.clamp(home.x, bld.pos.x - 0.4, bld.pos.x + bld.size - 0.6), home.y + 0.5, THREE.MathUtils.clamp(home.z, bld.pos.y - 0.4, bld.pos.y + bld.size - 0.6));
              this.effects.burst(p, 6 + e.damage * 2, { color: PAL.building, color2: PAL.buildingTrim, size: 0.13, speed: 3, life: 0.8, floor: home.y });
              this.effects.nudge(0.12 * e.damage);
            }
            g.userData.attack = 1;
            this.float(`-${e.damage}`, home.clone().add(new THREE.Vector3(0, 1.2, 0)), 'hit-colony');
          }
          break;
        }
        case 'pod': {
          const g = this.terrain.getObjectByName(`pod:${e.id}`);
          if (!g) break;
          this.float(`+${e.stores} stores`, g.position.clone().add(new THREE.Vector3(0, 1.0, 0)), 'cargo');
          const y0 = g.position.y;
          await this.tween(0.5, (k) => {
            g.position.y = y0 + k * 1.2;
            g.scale.setScalar(1 - k * 0.8);
          });
          this.terrain.remove(g);
          this.beacons = this.beacons.filter((x) => x !== g);
          break;
        }
        case 'damage':
          break;
        case 'death': {
          const g = this.units.get(e.id);
          if (!g) break;
          g.userData.dead = true;
          this.removeLabel(e.id);
          this.units.delete(e.id);
          await this.dying(g);
          break;
        }
        case 'carried': {
          // First mission: the others carry them back to the habitat. They fade out, not fall.
          const g = this.units.get(e.id);
          if (!g) break;
          g.userData.dead = true;
          this.removeLabel(e.id);
          this.float('carried back', g.position.clone().add(new THREE.Vector3(0, 1.1, 0)), 'cargo');
          const y0 = g.position.y;
          await this.tween(0.6, (k) => {
            g.position.y = y0 + k * 0.4;
            g.scale.setScalar(1 - k * 0.9);
          });
          this.scene.remove(g);
          this.units.delete(e.id);
          break;
        }
        case 'downed': {
          const g = this.units.get(e.id);
          const fig = g?.getObjectByName('figure');
          if (fig) await this.tween(0.3, (k) => {
            fig.rotation.z = (k * Math.PI) / 2;
            fig.position.y = k * 0.2;
          });
          break;
        }
        case 'destroyed': {
          const bld = c.buildings.find((x) => x.id === e.building);
          if (bld && !this.instant) {
            const at = this.world(c, bld.pos, 0.4).add(new THREE.Vector3((bld.size - 1) / 2, 0, (bld.size - 1) / 2));
            this.effects.blast(at, bld.size * 0.7, true);
            this.effects.burst(at, 30, { color: PAL.building, color2: PAL.buildingDark, size: 0.28, speed: 6, life: 1.4, floor: at.y - 0.4, spread: bld.size });
          }
          this.buildTerrain(c);
          await this.wait(0.5);
          break;
        }
        case 'terrain':
          this.buildTerrain(c);
          break;
        case 'wall': {
          const g = this.units.get(e.from);
          const at = this.world(c, e.at, 0.3);
          if (g) g.rotation.y = Math.atan2(at.x - g.position.x, at.z - g.position.z);
          this.puff(at, 0.6, 0xb0a898);
          this.float('low wall', at.clone().add(new THREE.Vector3(0, 0.9, 0)), 'cargo');
          await this.wait(0.2);
          break;
        }
        case 'shout': {
          const g = this.units.get(e.from);
          if (!g) break;
          this.float('HEY!', g.position.clone().add(new THREE.Vector3(0, 1.8, 0)), 'shout');
          const rings = [0, 1, 2].map(() => {
            const m = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, depthTest: false }));
            m.position.copy(g.position).add(new THREE.Vector3(0, 0.12, 0));
            this.fx.add(m);
            return m;
          });
          const turned = e.turned.map((id) => this.units.get(id)).filter((x): x is THREE.Group => !!x);
          await this.tween(0.7, (q) => {
            rings.forEach((m, i) => {
              const k = Math.max(0, Math.min(1, q * 1.5 - i * 0.22));
              m.scale.setScalar(0.4 + k * 5);
              (m.material as THREE.MeshBasicMaterial).opacity = k > 0 ? 0.9 * (1 - k) : 0;
            });
            if (q > 0.45) for (const t of turned) t.rotation.y = Math.atan2(g.position.x - t.position.x, g.position.z - t.position.z);
          });
          for (const m of rings) {
            this.fx.remove(m);
            m.geometry.dispose();
          }
          break;
        }
        case 'smash':
          if (!this.instant) {
            const at = this.world(c, e.at, 0.4);
            if (!this.onScreen(at)) this.focus(e.at);
            const g = this.units.get(e.id);
            if (g) g.userData.attack = 1;
            this.effects.burst(at, 20, { color: PAL.wall, color2: PAL.rubble, size: 0.2, speed: 4.5, life: 1, floor: at.y - 0.4, spread: 0.7 });
            this.puff(at, 0.5, 0xb0a898);
            this.effects.nudge(0.8);
          }
          await this.wait(0.35);
          break;
        case 'snatch': {
          const k = this.units.get(e.from);
          const u = this.units.get(e.to);
          if (!k || !u) break;
          k.userData.attack = 1;
          if (!this.onScreen(u.position)) this.focus({ x: u.position.x, y: u.position.z });
          k.rotation.y = Math.atan2(u.position.x - k.position.x, u.position.z - k.position.z);
          const home = k.position.clone();
          await this.tween(0.25, (q) => k.position.lerpVectors(home, u.position, q * 0.8));
          if (e.hit) {
            const a = u.position.clone();
            this.float('snatched!', a.clone().add(new THREE.Vector3(0, 1.6, 0)), 'hit-colony');
            await this.tween(0.45, (q) => {
              k.position.lerpVectors(a, home, q);
              u.position.set(k.position.x, k.position.y + 0.42 * q, k.position.z);
            });
            k.userData.rider = e.to;
          } else {
            this.float('miss', u.position.clone().add(new THREE.Vector3(0, 1.4, 0)), 'miss');
            await this.tween(0.25, (q) => k.position.lerpVectors(u.position, home, 0.2 + q * 0.8));
          }
          break;
        }
        case 'dropped': {
          const u = this.units.get(e.id);
          for (const g of this.units.values()) if (g.userData.rider === e.id) g.userData.rider = null;
          if (!u) break;
          const a = u.position.clone();
          const b = this.world(c, e.at);
          u.userData.tile = { ...e.at };
          await this.tween(0.3, (q) => {
            u.position.lerpVectors(a, b, q);
            u.position.y = THREE.MathUtils.lerp(a.y, b.y, q * q);
          });
          this.puff(b, 0.4, 0x8a7a5c);
          break;
        }
        case 'taken':
          this.float('taken', (this.units.get(e.by)?.position ?? new THREE.Vector3()).clone().add(new THREE.Vector3(0, 1.8, 0)), 'hit-colony');
          break;
        case 'leave': {
          // Up and away over the edge, with whoever it has.
          const g = this.units.get(e.id);
          if (!g) break;
          this.removeLabel(e.id);
          const who = g.userData.rider as string | null;
          const a = g.position.clone();
          const out = a.clone().sub(new THREE.Vector3(CENTER.x, 0, CENTER.y)).setY(0).normalize();
          await this.tween(0.9, (q) => g.position.copy(a).addScaledVector(out, q * 7).setY(a.y + q * q * 5));
          for (const id of [e.id, who]) {
            const o = id ? this.units.get(id) : null;
            if (!o || !id) continue;
            this.scene.remove(o);
            this.units.delete(id);
            this.removeLabel(id);
          }
          break;
        }
        case 'cast': {
          const g = this.units.get(e.from);
          const at = this.world(c, e.at, 0.4);
          if (!this.onScreen(at)) {
            this.focus(e.at);
            await this.wait(0.3);
          }
          if (g) {
            g.rotation.y = Math.atan2(at.x - g.position.x, at.z - g.position.z);
            g.userData.attack = 1;
            await this.wait(0.2);
            const a = g.position.clone().add(new THREE.Vector3(0, 1.6, 0));
            const ball = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), new THREE.MeshBasicMaterial({ color: 0xc070ff }));
            this.fx.add(ball);
            await this.tween(0.6, (q) => {
              ball.position.lerpVectors(a, at, q);
              ball.position.y += Math.sin(q * Math.PI) * 3.4;
            });
            this.fx.remove(ball);
            ball.geometry.dispose();
          }
          this.puff(at, 1.3, 0xb878f0);
          this.syncProps(c);
          await this.wait(0.25);
          break;
        }
        case 'clouds':
          this.syncProps(c);
          break;
        case 'slam': {
          const g = this.units.get(e.id);
          if (g) await this.tween(0.3, (q) => (g.userData.stomp = Math.sin(q * Math.PI * 0.5)));
          if (g) await this.tween(0.1, (q) => (g.userData.stomp = 1 - q));
          this.effects.nudge(1);
          if (!this.instant) for (const t of e.tiles) if (hash(t.x * 31 + t.y) < 0.55) this.effects.burst(this.world(c, t, 0.1), 2, { color: 0x7a6a4c, color2: 0x4a3e2e, size: 0.16, speed: 3.2, life: 0.8, floor: this.height(c, t), up: 1.6 });
          await this.wait(0.3);
          break;
        }
        case 'kneel': {
          const g = this.units.get(e.id);
          if (!g) break;
          this.focus({ x: g.position.x, y: g.position.z });
          g.userData.kneeling = true;
          this.effects.nudge(1);
          this.puff(g.position, 1.8, 0x8a7a5c);
          this.float('it kneels!', g.position.clone().add(new THREE.Vector3(0, 3, 0)), 'hit-world');
          await this.wait(0.9);
          break;
        }
        case 'rise': {
          const g = this.units.get(e.id);
          if (g) g.userData.kneeling = g.userData.stunned = false;
          await this.wait(0.5);
          break;
        }
        case 'paw':
        case 'broken':
        case 'stunned': {
          const g = this.units.get(e.id);
          if (!g) break;
          g.userData.pawing = e.t === 'paw';
          if (e.t === 'stunned') g.userData.stunned = true;
          const k = c.battle?.creatures.find((x) => x.id === e.id);
          if (e.t === 'paw' && k?.facing) g.rotation.y = Math.atan2(k.facing.x, k.facing.y);
          if (!this.onScreen(g.position)) this.focus({ x: g.position.x, y: g.position.z });
          this.puff(g.position, e.t === 'stunned' ? 0.9 : 0.5, 0x9a8a68);
          this.float({ paw: 'it paws the ground', broken: 'run broken!', stunned: 'stunned!' }[e.t], g.position.clone().add(new THREE.Vector3(0, 1.7, 0)), e.t === 'paw' ? 'hit-colony' : 'hit-world');
          await this.wait(0.6);
          break;
        }
        case 'ram': {
          const g = this.units.get(e.id);
          if (!g) break;
          g.userData.attack = 1;
          this.effects.nudge(1);
          this.puff(g.position, 1.1, 0xb0a898);
          await this.wait(0.15);
          break;
        }
        case 'drag': {
          const k = this.units.get(e.from);
          const u = this.units.get(e.to);
          if (!k || !u) break;
          k.userData.attack = 1;
          if (!this.onScreen(u.position)) this.focus({ x: u.position.x, y: u.position.z });
          k.rotation.y = Math.atan2(u.position.x - k.position.x, u.position.z - k.position.z);
          const from = k.position.clone();
          const a = u.position.clone();
          await this.tween(0.22, (q) => k.position.lerpVectors(from, a, q * 0.7));
          this.float('dragged out!', a.clone().add(new THREE.Vector3(0, 1.6, 0)), 'hit-colony');
          const kEnd = this.world(c, e.by);
          const uEnd = this.world(c, e.at);
          const grab = k.position.clone();
          await this.tween(0.4, (q) => {
            k.position.lerpVectors(grab, kEnd, q);
            u.position.lerpVectors(a, uEnd, q);
            u.position.y += Math.sin(q * Math.PI) * 0.25;
          });
          k.userData.tile = { ...e.by };
          u.userData.tile = { ...e.at };
          this.puff(uEnd, 0.4, 0x9a8a68);
          await this.wait(0.25);
          break;
        }
        case 'shove': {
          const g = this.units.get(e.id);
          if (!g) break;
          const a = g.position.clone();
          const b = this.world(c, e.to);
          g.userData.tile = { ...e.to };
          await this.tween(0.2, (q) => {
            g.position.lerpVectors(a, b, q);
            g.position.y += Math.sin(q * Math.PI) * 0.7;
          });
          break;
        }
        case 'push': {
          const g = this.units.get(e.id);
          if (!g) break;
          const a = g.position.clone();
          const b = this.world(c, e.to);
          g.userData.tile = { ...e.to };
          await this.tween(0.24, (q) => {
            g.position.lerpVectors(a, b, 1 - (1 - q) * (1 - q));
            g.position.y += Math.sin(q * Math.PI) * 0.45;
          });
          this.puff(g.position, e.end ? 0.9 : 0.5, 0x9a8a68);
          if (e.end) this.float(e.end === 'fall' ? 'over the edge!' : 'slammed!', g.position.clone().add(new THREE.Vector3(0, 1.7, 0)), 'hit-world');
          await this.wait(0.15);
          break;
        }
        case 'snare':
          this.syncProps(c);
          this.puff(this.world(c, e.at), 0.35, 0xb0a898);
          await this.wait(0.2);
          break;
        case 'snared': {
          this.syncProps(c);
          const g = this.units.get(e.id);
          if (g) {
            g.userData.hit = 0.6;
            this.float('snared!', g.position.clone().add(new THREE.Vector3(0, 1.7, 0)), 'hit-world');
          }
          this.puff(this.world(c, e.at), 0.6, 0x9a8a68);
          await this.wait(0.3);
          break;
        }
        case 'mend': {
          const to = this.units.get(e.to);
          const from = this.units.get(e.from);
          if (from && to && from !== to) from.rotation.y = Math.atan2(to.position.x - from.position.x, to.position.z - from.position.z);
          if (from && to && e.thrown) {
            const kit = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.14, 0.2), new THREE.MeshStandardMaterial({ color: PAL.medic }));
            this.fx.add(kit);
            await this.tween(0.45, (q) => {
              kit.position.lerpVectors(from.position, to.position, q);
              kit.position.y += 0.8 + Math.sin(q * Math.PI) * 1.4;
              kit.rotation.set(q * 7, q * 5, 0);
            });
            this.fx.remove(kit);
            kit.geometry.dispose();
          }
          if (to) this.float(e.hp ? `+${e.hp}` : 'bleeding stopped', to.position.clone().add(new THREE.Vector3(0, 1.7, 0)), 'cargo');
          await this.wait(0.25);
          break;
        }
        case 'order': {
          const to = this.units.get(e.to);
          const from = this.units.get(e.from);
          if (from && to) {
            from.rotation.y = Math.atan2(to.position.x - from.position.x, to.position.z - from.position.z);
            this.float('Go!', from.position.clone().add(new THREE.Vector3(0, 1.8, 0)), 'shout');
            await this.wait(0.3);
            this.float('+1 action', to.position.clone().add(new THREE.Vector3(0, 1.7, 0)), 'cargo');
          }
          await this.wait(0.25);
          break;
        }
        case 'burn':
        case 'nestgone': {
          const n = c.battle?.nest;
          if (n && !this.instant) {
            const at = this.world(c, n.pos, 0.6).add(new THREE.Vector3(0.5, 0, 0.5));
            if (!this.onScreen(at)) this.focus(n.pos);
            const burst = e.t === 'nestgone' && !e.burned;
            if (burst) for (let i = 0; i < 5; i++) this.puff(at.clone().add(new THREE.Vector3(Math.cos(i * 1.3) * i, i * 0.4, Math.sin(i * 1.3) * i)), 2.2, 0xb878f0);
            else this.effects.blast(at, e.t === 'burn' ? 0.9 : 1.9, true);
          }
          this.syncProps(c);
          await this.wait(e.t === 'burn' ? 0.35 : 1);
          break;
        }
        case 'point': {
          const g = this.units.get(e.to);
          if (g) {
            this.float('pointed out', g.position.clone().add(new THREE.Vector3(0, 1.7, 0)), 'cargo');
            g.userData.hit = 0.6;
          }
          await this.wait(0.25);
          break;
        }
        case 'patch': {
          const g = this.units.get(e.from);
          if (g) this.float(`+${e.hp}`, g.position.clone().add(new THREE.Vector3(0, 1.6, 0)), 'cargo');
          await this.wait(0.25);
          break;
        }
        case 'revive': {
          const fig = this.units.get(e.id)?.getObjectByName('figure');
          if (fig) await this.tween(0.4, (k) => {
            fig.rotation.z = ((1 - k) * Math.PI) / 2;
            fig.position.y = (1 - k) * 0.2;
          });
          break;
        }
        case 'sunrise':
          await this.sunrise();
          break;
        case 'ship':
          await this.shipLands(c);
          break;
        case 'boarded':
          await this.boards(e.id);
          break;
        case 'liftoff':
          await this.shipLeaves();
          break;
        case 'carry':
          await this.carries(c, e);
          break;
        case 'log':
          await this.wait(0.04);
          break;
        default:
          break;
      }
    }
    this.sync(c);
  }

  /** A soft cloud of dust or spores that rolls outward. */
  private puff(at: THREE.Vector3, r: number, color: number) {
    if (this.instant) return;
    this.effects.burst(at.clone().setY(at.y + 0.2), 14, { color, geo: PUFF_GEO, size: r * 0.55, speed: r * 1.9, life: 1, gravity: -0.5, grow: 1.4, fade: true, up: 0.4, spread: r * 0.5 });
  }

  /** Hit: the figure is knocked back and squashed for a moment. */
  private flinch(g: THREE.Group, dir: THREE.Vector3) {
    const body = g.getObjectByName('body') ?? g.getObjectByName('figure');
    if (!body || this.instant || g.userData.species === 'hill') return;
    const local = dir.clone().setY(0).applyAxisAngle(new THREE.Vector3(0, 1, 0), -g.rotation.y).multiplyScalar(0.24);
    const size = body.scale.x;
    void this.tween(0.24, (k) => {
      const s = Math.sin(k * Math.PI);
      body.position.x = local.x * s;
      body.position.z = local.z * s;
      body.scale.set(size * (1 + s * 0.12), size * (1 - s * 0.16), size * (1 + s * 0.12));
    });
  }

  /** How each kind goes down. Only the first part is waited for; the rest happens behind the next move. */
  private async dying(g: THREE.Group) {
    const done = () => this.scene.remove(g);
    if (this.instant) return done();
    const sp = g.userData.species as Creature['species'] | undefined;
    const at = g.position.clone();
    const mid = at.clone().setY(at.y + 0.5);
    const turn = g.rotation.clone();
    if (!sp) {
      // One of yours: they fall and lie still, and are gone from the field a moment later.
      const fig = g.getObjectByName('figure');
      await this.tween(0.5, (k) => fig && (fig.rotation.z = Math.max(fig.rotation.z, (k * Math.PI) / 2)));
      void this.tween(1.2, (k) => (g.position.y = at.y - k * 0.7)).then(done);
      return;
    }
    const [c1, c2] = BLOOD[sp];
    this.effects.stain(at.clone().setY(at.y + 0.03), sp === 'hill' ? 2.6 : sp === 'thornback' ? 0.95 : 0.6, new THREE.Color(c2).multiplyScalar(0.6).getHex(), 0.6);
    const gore = (n: number, speed = 3.6) => this.effects.burst(mid, n, { color: c1, color2: c2, size: 0.17, speed, life: 0.9, floor: at.y });
    if (sp === 'hill') {
      // The hill lies down: slowly, with everything falling off it, and stays.
      g.userData.dead = false;
      g.userData.kneeling = true;
      this.focus({ x: at.x, y: at.z });
      for (let i = 0; i < 5; i++) {
        this.effects.nudge(0.8);
        this.effects.burst(at.clone().add(new THREE.Vector3(Math.cos(i * 2) * 1.2, 1.4, Math.sin(i * 2) * 1.2)), 12, { color: c1, color2: c2, size: 0.3, speed: 4, life: 1.3, floor: at.y });
        this.puff(at, 1.4 + i * 0.2, 0x8a7a5c);
        await this.wait(0.32);
      }
      await this.tween(1.4, (k) => {
        g.position.y = at.y - k * k * 0.75;
        g.rotation.z = turn.z + k * 0.09;
      });
      g.userData.dead = true;
      this.remains.push(g);
      return;
    }
    if (sp === 'skimmer') {
      // Out of the air, spinning.
      gore(8);
      await this.tween(0.5, (k) => {
        g.rotation.set(k * 1.2, turn.y + k * 9, k * 2.4);
        g.position.y = at.y - k * k * 1.25;
      });
      this.puff(at, 0.45, 0x8a7a5c);
    } else if (sp === 'sporecaster') {
      // It swells, and pops.
      await this.tween(0.22, (k) => g.scale.set(1 + k * 0.35, 1 + k * 0.2, 1 + k * 0.35));
      gore(26, 5);
      this.puff(mid, 1, 0xb878f0);
      this.effects.nudge(0.35);
      done();
      await this.wait(0.12);
      return;
    } else {
      // Thrown off its feet onto its side, one bounce.
      gore(sp === 'thornback' ? 22 : 14);
      const side = g.id % 2 ? 1 : -1;
      const heavy = sp === 'thornback';
      if (heavy) this.effects.nudge(0.6);
      await this.tween(heavy ? 0.5 : 0.32, (k) => {
        g.rotation.z = side * 1.5 * (1 - (1 - k) ** 2);
        g.position.y = at.y + Math.sin(k * Math.PI) * (heavy ? 0.2 : 0.5);
      });
      if (heavy) this.puff(at, 0.8, 0x8a7a5c);
    }
    void this.wait(0.7)
      .then(() => this.tween(0.6, (k) => {
        g.position.y -= 0.02;
        g.scale.setScalar(1 - k * 0.6);
      }))
      .then(done);
  }

  /** Mission 3 is held: the night goes, and the light comes up over the ridge. */
  private async sunrise() {
    if (this.instant) return this.setSky('morning');
    const lights = this.skybox;
    const a = { sky: (this.scene.background as THREE.Color).clone(), fog: (this.scene.fog as THREE.Fog).color.clone(), sun: lights.sun.color.clone(), power: lights.sun.intensity, pos: lights.sun.position.clone(), hemi: lights.hemi.color.clone() };
    const m = MOODS.morning;
    const to = { sky: new THREE.Color(m.sky), fog: new THREE.Color(m.fog), sun: new THREE.Color(0xffc07a), hemi: new THREE.Color(m.hemiSky), pos: new THREE.Vector3(24 + 34, 12, 24 - 6) };
    await this.tween(2.6, (k) => {
      const e = k * k * (3 - 2 * k);
      (this.scene.background as THREE.Color).lerpColors(a.sky, to.sky, e);
      (this.scene.fog as THREE.Fog).color.lerpColors(a.fog, to.fog, e);
      lights.sun.color.lerpColors(a.sun, to.sun, e);
      lights.hemi.color.lerpColors(a.hemi, to.hemi, e);
      lights.sun.intensity = a.power + (3.2 - a.power) * e;
      lights.sun.position.lerpVectors(a.pos, to.pos, e);
    });
    await this.wait(0.6);
  }

  /** The ship comes down through the clouds and stops above the beacon, on four burning engines. */
  private async shipLands(c: Campaign) {
    const beacon = c.buildings.find((x) => x.kind === 'beacon');
    if (!beacon) return;
    this.focus(beacon.pos);
    const { g, y } = this.hover(c, beacon.pos);
    if (this.instant) return;
    const ladder = g.getObjectByName('ladder')!;
    ladder.visible = false;
    let last = 0;
    await this.tween(3.4, (k) => {
      const e = 1 - (1 - k) ** 3;
      g.position.y = y + 24 * (1 - e);
      g.rotation.y = 0.5 - e * 0.5;
      const fire = g.getObjectByName('fire');
      if (fire) fire.scale.set(1, 0.7 + Math.random() * 0.5, 1);
      if (k - last > 0.05 && k > 0.35) {
        last = k;
        this.puff(g.position.clone().setY(y - HOVER).add(new THREE.Vector3((Math.random() - 0.5) * 5, 0, (Math.random() - 0.5) * 5)), 1.5, 0xc0b090);
        this.effects.nudge(0.25 + k * 0.35);
      }
    });
    ladder.visible = true;
    await this.tween(0.5, (k) => ladder.scale.set(1, Math.max(0.01, k), 1));
    await this.wait(0.6);
  }

  /** Up and away, over the clouds. */
  private async shipLeaves() {
    const g = this.ship;
    if (!g) return;
    if (!this.instant) {
      const ladder = g.getObjectByName('ladder');
      if (ladder) ladder.visible = false;
      const y = g.position.y;
      await this.tween(2.6, (k) => {
        g.position.y = y + k * k * 30;
        const fire = g.getObjectByName('fire');
        if (fire) fire.scale.set(1, 1 + Math.random() * 0.8, 1);
        this.effects.nudge(0.3 * (1 - k));
      });
    }
    this.dropShip();
  }

  /** Someone climbs the ladder. */
  private async boards(id: string) {
    const g = this.units.get(id);
    if (!g) return;
    this.removeLabel(id);
    if (!this.instant && this.ship) {
      const from = g.position.clone();
      const foot = this.ship.position.clone().add(new THREE.Vector3(0, -HOVER, LADDER));
      await this.tween(0.25, (k) => g.position.lerpVectors(from, foot, k));
      await this.tween(0.8, (k) => {
        g.position.y = foot.y + k * (HOVER + 0.6);
        g.rotation.y = Math.PI;
      });
    }
    this.scene.remove(g);
    this.units.delete(id);
  }

  /** Someone walks with a load: a friend, or the beacon on their back. */
  private async carries(c: Campaign, e: Extract<BattleEvent, { t: 'carry' }>) {
    const g = this.units.get(e.from);
    if (!g) return;
    this.focus(e.path[e.path.length - 1]);
    const friend = this.units.get(e.what) ?? null;
    let load: THREE.Object3D | null = friend;
    if (!friend && !this.instant) {
      load = beaconMesh(new THREE.Group());
      load.scale.setScalar(0.45);
      this.scene.add(load);
      // The old place is empty from now on.
      this.buildTerrain(c, e.what);
    }
    for (let i = 1; i < e.path.length; i++) {
      const a = this.world(c, e.path[i - 1]);
      const b = this.world(c, e.path[i]);
      g.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
      await this.tween(0.16, (k) => {
        g.position.lerpVectors(a, b, k);
        g.position.y += Math.sin(k * Math.PI) * 0.06;
        load?.position.copy(g.position).add(new THREE.Vector3(0, friend ? 0.95 : 1.35, 0));
      });
    }
    g.userData.tile = { ...e.path[e.path.length - 1] };
    if (friend) {
      const from = friend.position.clone();
      const to = this.world(c, e.at);
      await this.tween(0.2, (k) => friend.position.lerpVectors(from, to, k));
      friend.userData.tile = { ...e.at };
    } else if (load) {
      this.scene.remove(load);
      const at = this.world(c, e.at, 0.3).add(new THREE.Vector3(0.5, 0, 0.5));
      this.puff(at, 1.2, 0xb0a898);
    }
  }
}

const SHIP_SIZE = 0.72;
/** How far in front of the ship's middle the ladder hangs: just clear of the beacon. */
const LADDER = 1.75;
/** How high the ship hangs above the beacon's foot. */
const HOVER = 4.7;

const PUFF_GEO = new THREE.IcosahedronGeometry(0.6, 1);

let disc: THREE.Texture | null = null;
/** A round glow that fades outward. */
function softDisc(): THREE.Texture {
  if (disc) return disc;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const x = cv.getContext('2d')!;
  const g = x.createRadialGradient(64, 64, 4, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.32)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 128);
  disc = new THREE.CanvasTexture(cv);
  return disc;
}

let face: THREE.Texture | null = null;
/** One tile of a marked area: almost clear in the middle, stronger toward its rounded edge. */
function tileFace(): THREE.Texture {
  if (face) return face;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const x = cv.getContext('2d')!;
  x.fillStyle = 'rgba(255,255,255,0.62)';
  x.beginPath();
  x.roundRect(2, 2, 60, 60, 9);
  x.fill();
  x.strokeStyle = 'rgba(255,255,255,1)';
  x.lineWidth = 3;
  x.beginPath();
  x.roundRect(3, 3, 58, 58, 9);
  x.stroke();
  face = new THREE.CanvasTexture(cv);
  face.colorSpace = THREE.SRGBColorSpace;
  return face;
}

/** The nest: a heap of glowing eggs wrapped in thorn, which gets smaller and blacker as it burns. */
function nestMesh(hp: number, max: number): THREE.Group {
  const g = new THREE.Group();
  const k = hp / max;
  const flesh = new THREE.MeshStandardMaterial({ color: new THREE.Color(0x9a3a72).lerp(new THREE.Color(0x201418), 1 - k), roughness: 0.5, emissive: 0x60184a, emissiveIntensity: 0.5 * k });
  const egg = new THREE.MeshStandardMaterial({ color: 0xffd860, emissive: 0xffa820, emissiveIntensity: 0.35 + 0.9 * k, roughness: 0.35 });
  const add = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, s: number, sy = 1) => {
    const me = new THREE.Mesh(geo, m);
    me.position.set(x, y, z);
    me.scale.set(s, s * sy, s);
    me.castShadow = true;
    g.add(me);
  };
  const ball = new THREE.SphereGeometry(1, 16, 12);
  add(ball, flesh, 0, 0.1, 0, 1.05, 0.55);
  add(ball, flesh, -0.35, 0.65, -0.2, 0.55, 1.2);
  add(ball, flesh, 0.4, 0.55, -0.1, 0.5, 1);
  add(ball, flesh, 0, 0.5, 0.35, 0.5, 0.9);
  const eggs = Math.ceil(hp * 1.8);
  for (let i = 0; i < eggs; i++) {
    const a = i * 2.4;
    const h = 0.35 + (i % 4) * 0.27;
    add(ball, egg, Math.cos(a) * (0.95 - h * 0.35), h, Math.sin(a) * (0.95 - h * 0.35), 0.2 - (i % 3) * 0.03, 1.2);
  }
  const thorn = new THREE.Mesh(thornGeometry(2), new THREE.MeshStandardMaterial({ color: PAL.thorn, roughness: 0.6 }));
  thorn.scale.set(2.3, 1.9, 2.3);
  thorn.castShadow = true;
  g.add(thorn);
  return g;
}

/** A cloud of spores over nine tiles: its edge marks exactly the tiles it covers. */
function cloudMesh(turns: number): THREE.Group {
  const g = new THREE.Group();
  const wash = new THREE.Mesh(new THREE.PlaneGeometry(2.94, 2.94).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xb45cff, transparent: true, opacity: 0.34, depthWrite: false }));
  wash.position.y = 0.05;
  wash.renderOrder = 2;
  g.add(wash);
  const edge = new THREE.Mesh(new THREE.RingGeometry(2.0, 2.09, 4, 1).rotateX(-Math.PI / 2).rotateY(Math.PI / 4), new THREE.MeshBasicMaterial({ color: 0xd69aff, depthWrite: false, transparent: true, opacity: 0.9 }));
  edge.position.y = 0.06;
  edge.renderOrder = 3;
  g.add(edge);
  const mat = new THREE.MeshBasicMaterial({ color: 0xc48af0, transparent: true, opacity: turns > 1 ? 0.3 : 0.17, depthWrite: false });
  for (let i = 0; i < 9; i++) {
    const p = new THREE.Mesh(PUFF_GEO, mat);
    p.userData.puff = i * 0.72;
    p.userData.r = 0.35 + (i % 3) * 0.42;
    p.userData.h = 0.35 + (i % 4) * 0.22;
    p.scale.setScalar(0.65 + (i % 3) * 0.22);
    p.raycast = () => {};
    p.renderOrder = 4;
    g.add(p);
  }
  return g;
}

/** Earth's ship: white and orange, straight lines, four legs, four engines. */
function shipMesh(ramp = true): THREE.Group {
  const g = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xeee8da, roughness: 0.45, metalness: 0.15 });
  const trim = new THREE.MeshStandardMaterial({ color: PAL.buildingTrim, roughness: 0.5 });
  const dark = new THREE.MeshStandardMaterial({ color: PAL.buildingDark, roughness: 0.6 });
  const lit = new THREE.MeshStandardMaterial({ color: 0xffe0a0, emissive: 0xffc060, emissiveIntensity: 1.4 });
  const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, rz = 0, rx = 0) => {
    const me = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    me.position.set(x, y, z);
    me.rotation.set(rx, 0, rz);
    me.castShadow = true;
    me.receiveShadow = true;
    g.add(me);
  };
  box(2.6, 1.5, 3.8, white, 0, 1.75, 0);
  box(2.0, 0.7, 3.0, white, 0, 2.75, -0.2);
  box(2.64, 0.28, 3.84, trim, 0, 1.75, 0);
  box(1.6, 0.45, 0.5, dark, 0, 2.75, 1.2, 0, -0.35);
  box(2.2, 0.5, 1.2, white, 0, 1.55, 2.2, 0, 0.3);
  for (const s of [-1, 1]) {
    box(1.5, 0.16, 1.6, white, s * 1.9, 1.85, -0.7, s * -0.12);
    box(0.2, 0.18, 1.62, trim, s * 2.62, 1.77, -0.7, s * -0.12);
    for (let i = 0; i < 4; i++) box(0.04, 0.24, 0.34, lit, s * 1.31, 2.05, -1.3 + i * 0.8);
    for (const z of [-1.3, 1.3]) {
      box(0.16, 1.3, 0.16, dark, s * 1.25, 0.6, z, s * 0.28);
      box(0.55, 0.1, 0.55, dark, s * 1.42, 0.05, z);
    }
  }
  // The way in: an open door with light behind it, and a ramp.
  box(0.9, 0.9, 0.06, lit, 0, 1.55, 2.83, 0, 0);
  if (ramp) box(1.0, 0.08, 1.7, dark, 0, 0.62, 3.45, 0, 0.62);
  const fire = new THREE.Group();
  fire.name = 'fire';
  fire.position.y = 1.0;
  for (const x of [-0.8, 0.8]) for (const z of [-1.1, 1.1]) {
    const f = new THREE.Mesh(new THREE.ConeGeometry(0.32, 2.6, 12), new THREE.MeshBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.8 }));
    f.rotation.x = Math.PI;
    f.position.set(x, -1.3, z);
    fire.add(f);
  }
  g.add(fire);
  return g;
}

// ---------------------------------------------------------------- meshes

function pips(hp: number, max: number, side: 'colony' | 'world'): string {
  // One pip a point, for colonists always; a creature with many gets a bar.
  if (side === 'world' && max > 8) return `<span class="pips long ${side}"><b style="width:${(100 * hp) / max}%"></b></span>`;
  let s = `<span class="pips ${side}">`;
  for (let i = 0; i < max; i++) s += `<i class="${i < hp ? 'on' : ''}"></i>`;
  return s + '</span>';
}

/** A grassy bank down one side of a raised tile: from its edge, sloping out to +x. */
function bankGeometry(): THREE.BufferGeometry {
  const w = BANK;
  const g = new THREE.BufferGeometry();
  const p: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[]) => p.push(...a, ...b, ...c, ...a, ...c, ...d);
  quad([0, ELEV + 0.004, 0.5], [w, 0.01, 0.5], [w, 0.01, -0.5], [0, ELEV + 0.004, -0.5]);
  p.push(0, ELEV, 0.5, 0, 0, 0.5, w, 0, 0.5, 0, ELEV, -0.5, w, 0, -0.5, 0, 0, -0.5);
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.computeVertexNormals();
  return g;
}

/** The outside corner between two banks. */
function cornerGeometry(): THREE.BufferGeometry {
  return new THREE.ConeGeometry(BANK, ELEV, 20, 1, true).translate(0, ELEV / 2, 0);
}

/** A cargo crate: its body, or the metal frame round its edges. */
function crateGeometry(frame: boolean): THREE.BufferGeometry {
  const [w, h, d] = [0.8, 0.6, 0.62];
  if (!frame) return new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0);
  const parts: THREE.BufferGeometry[] = [];
  const b = 0.08;
  for (const x of [-1, 1]) for (const z of [-1, 1]) parts.push(new THREE.BoxGeometry(b, h + 0.04, b).translate((x * (w - b + 0.04)) / 2, h / 2, (z * (d - b + 0.04)) / 2));
  for (const y of [b / 2 - 0.01, h - b / 2 + 0.03]) {
    for (const z of [-1, 1]) parts.push(new THREE.BoxGeometry(w + 0.03, b, b).translate(0, y, (z * (d - b + 0.04)) / 2));
    for (const x of [-1, 1]) parts.push(new THREE.BoxGeometry(b, b, d + 0.03).translate((x * (w - b + 0.04)) / 2, y, 0));
  }
  return mergeGeometries(parts);
}

/** Curved thorn growth: a few tubes arcing up out of the ground. */
function thornGeometry(variant: number): THREE.BufferGeometry {
  const geos: THREE.BufferGeometry[] = [];
  const count = 4 + variant;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + variant;
    const r = 0.15 + hash(variant * 31 + i) * 0.25;
    const h = 0.35 + hash(variant * 17 + i) * 0.35;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r),
      new THREE.Vector3(Math.cos(a) * (r + 0.1), h * 0.6, Math.sin(a) * (r + 0.1)),
      new THREE.Vector3(Math.cos(a + 0.8) * (r + 0.22), h, Math.sin(a + 0.8) * (r + 0.22)),
      new THREE.Vector3(Math.cos(a + 1.4) * (r + 0.18), h * 0.75, Math.sin(a + 1.4) * (r + 0.18)),
    ]);
    geos.push(new THREE.TubeGeometry(curve, 10, 0.055, 6, false));
  }
  return mergeGeometries(geos);
}

function mergeGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  let off = 0;
  for (const g of geos) {
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
    }
    const index = g.getIndex();
    if (index) for (let i = 0; i < index.count; i++) idx.push(index.getX(i) + off);
    off += p.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setIndex(idx);
  return out;
}

/**
 * A matrix that stands a model on (x, baseY, z): centred, its base on the ground, turned by
 * `rot`. Size by height (`h`, optionally capped by `maxW`), by footprint (`w`), or per axis (`dims`).
 */
function place(m: Model, x: number, baseY: number, z: number, o: { h?: number; w?: number; maxW?: number; dims?: [number, number, number]; rot?: number }): THREE.Matrix4 {
  const size = m.box.getSize(new THREE.Vector3());
  const c = m.box.getCenter(new THREE.Vector3());
  let sx = 1;
  let sy = 1;
  let sz = 1;
  if (o.dims) {
    sx = o.dims[0] / Math.max(1e-3, size.x);
    sy = o.dims[1] / Math.max(1e-3, size.y);
    sz = o.dims[2] / Math.max(1e-3, size.z);
  } else {
    let k = o.h ? o.h / Math.max(1e-3, size.y) : o.w ? o.w / Math.max(1e-3, size.x, size.z) : 1;
    if (o.maxW) k = Math.min(k, o.maxW / Math.max(1e-3, size.x, size.z));
    sx = sy = sz = k;
  }
  return new THREE.Matrix4()
    .makeTranslation(x, baseY, z)
    .multiply(new THREE.Matrix4().makeRotationY(o.rot ?? 0))
    .multiply(new THREE.Matrix4().makeScale(sx, sy, sz))
    .multiply(new THREE.Matrix4().makeTranslation(-c.x, -m.box.min.y, -c.z));
}

/** A single placed model as a group of meshes. */
function placed(m: Model, o: Parameters<typeof place>[4] & { x?: number; y?: number; z?: number }): THREE.Group {
  const g = modelObject(m);
  g.applyMatrix4(place(m, o.x ?? 0, o.y ?? 0, o.z ?? 0, o));
  return g;
}

function buildingMesh(c: Campaign, b: Building, assets: Assets | null): THREE.Group {
  const g = new THREE.Group();
  const top = tileAt(c.map, b.pos.x, b.pos.y).elevation * ELEV;
  const cx = b.pos.x + (b.size - 1) / 2;
  const cz = b.pos.y + (b.size - 1) / 2;
  g.position.set(cx, top, cz);
  if (b.kind === 'beacon') return beaconMesh(g);
  const shell = assets?.get(b.kind === 'habitat' ? 'habitat' : b.kind === 'workshop' ? 'hangarB' : 'hangarA');
  if (shell) {
    // Kenney hangars: the door faces south. Roof equipment says what the building is.
    const w = b.size - 0.1;
    const h = b.kind === 'habitat' ? 1.5 : 1.15;
    g.add(placed(shell, { dims: [w, h, w] }));
    const roof = (k: FileKey, o: Parameters<typeof placed>[1]) => {
      const m = assets!.get(k);
      if (m) g.add(placed(m, { ...o, y: h - 0.05 }));
    };
    if (b.kind === 'habitat') {
      roof('antenna', { h: 0.55, x: 0.7, z: -0.6 });
      roof('dish', { h: 0.6, x: -0.7, z: -0.5, rot: 0.6 });
    }
    if (b.kind === 'lab') roof('dish', { h: 0.7, z: -0.1, rot: -0.5 });
    if (b.kind === 'workshop') roof('generator', { h: 0.45, rot: Math.PI / 2 });
    if (b.kind === 'infirmary') {
      const trim = new THREE.MeshStandardMaterial({ color: PAL.buildingTrim, roughness: 0.6 });
      for (const [bw, bd] of [[0.9, 0.25], [0.25, 0.9]]) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(bw, 0.12, bd), trim);
        bar.position.set(0, h + 0.03, 0);
        bar.castShadow = true;
        g.add(bar);
      }
    }
    return g;
  }
  const body = new THREE.MeshStandardMaterial({ color: PAL.building, roughness: 0.7 });
  const trim = new THREE.MeshStandardMaterial({ color: PAL.buildingTrim, roughness: 0.6 });
  const dark = new THREE.MeshStandardMaterial({ color: PAL.buildingDark, roughness: 0.6 });
  const s = b.size - 0.15;
  const h = b.kind === 'habitat' ? 1.6 : 1.3;
  const box = (w: number, hh: number, d: number, m: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, hh, d), m);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
    return mesh;
  };
  box(s, h, s, body, 0, h / 2, 0);
  box(s + 0.1, 0.1, s + 0.1, dark, 0, h + 0.05, 0);
  box(s + 0.02, 0.12, s + 0.02, trim, 0, h * 0.62, 0);
  box(0.4, 0.7, 0.05, dark, 0, 0.35, s / 2 + 0.01);
  switch (b.kind) {
    case 'habitat':
      // A long module with a window band, an airlock, a mast and solar panels.
      box(s + 0.04, 0.16, s + 0.04, dark, 0, h * 0.8, 0);
      box(0.9, 0.9, 0.5, body, 0, 0.45, s / 2 + 0.25);
      box(0.5, 0.65, 0.05, dark, 0, 0.33, s / 2 + 0.51);
      box(0.08, 1.4, 0.08, trim, s / 2 - 0.3, h + 0.7, -s / 2 + 0.3);
      for (const z of [-0.6, 0.6]) {
        const panel = box(1.1, 0.04, 0.7, dark, -s / 2 - 0.05, h + 0.35, z);
        panel.rotation.z = 0.35;
      }
      break;
    case 'lab':
      box(0.9, 0.35, 0.9, dark, 0.25, h + 0.25, -0.25);
      box(0.06, 0.9, 0.06, trim, -0.45, h + 0.5, 0.45);
      break;
    case 'infirmary':
      box(0.9, 0.2, 0.25, trim, 0, h + 0.2, 0);
      box(0.25, 0.2, 0.9, trim, 0, h + 0.2, 0);
      break;
    case 'workshop':
      box(0.35, 0.8, 0.35, dark, 0.5, h + 0.4, 0.5);
      box(1.2, 0.08, 0.5, trim, -0.2, h + 0.15, -0.4);
      break;
  }
  return g;
}

/** The beacon: a tall lattice mast with a light on top that Earth's ship can see. */
function beaconMesh(g: THREE.Group): THREE.Group {
  const white = new THREE.MeshStandardMaterial({ color: PAL.building, roughness: 0.6 });
  const trim = new THREE.MeshStandardMaterial({ color: PAL.buildingTrim, roughness: 0.6 });
  const dark = new THREE.MeshStandardMaterial({ color: PAL.buildingDark, roughness: 0.6 });
  const add = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, rx = 0, rz = 0) => {
    const me = new THREE.Mesh(geo, m);
    me.position.set(x, y, z);
    me.rotation.set(rx, 0, rz);
    me.castShadow = true;
    g.add(me);
    return me;
  };
  add(new THREE.BoxGeometry(1.8, 0.5, 1.8), white, 0, 0.25, 0);
  add(new THREE.BoxGeometry(1.86, 0.14, 1.86), trim, 0, 0.36, 0);
  for (const x of [-1, 1]) for (const z of [-1, 1]) add(new THREE.BoxGeometry(0.12, 2.9, 0.12), white, x * 0.36, 1.85, z * 0.36, -z * 0.11, x * 0.11);
  for (const y of [1, 1.7, 2.4]) add(new THREE.BoxGeometry(1.0 - y * 0.2, 0.09, 1.0 - y * 0.2), trim, 0, y, 0);
  add(new THREE.CylinderGeometry(0.34, 0.26, 0.16, 12), dark, 0, 3.3, 0);
  add(new THREE.SphereGeometry(0.27, 16, 12), new THREE.MeshStandardMaterial({ color: 0xfff0c0, emissive: 0xffc860, emissiveIntensity: 2 }), 0, 3.56, 0);
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.16, 26, 16, 1, true), new THREE.MeshBasicMaterial({ color: 0xffd890, transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
  beam.position.y = 16.6;
  beam.raycast = () => {};
  g.add(beam);
  return g;
}

/** A snare: a loop of bright cord on four pegs, flat on the ground. */
function snareMesh(): THREE.Group {
  const g = new THREE.Group();
  const cord = new THREE.MeshStandardMaterial({ color: 0xf2e2a0, roughness: 0.7, emissive: 0xf2e2a0, emissiveIntensity: 0.25 });
  const peg = new THREE.MeshStandardMaterial({ color: PAL.buildingTrim, roughness: 0.6 });
  for (const r of [0.34, 0.24]) {
    const loop = new THREE.Mesh(new THREE.TorusGeometry(r, 0.022, 6, 22), cord);
    loop.rotation.x = Math.PI / 2;
    loop.position.y = 0.05;
    g.add(loop);
  }
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.2, 0.05), peg);
    p.position.set(Math.cos(a) * 0.36, 0.08, Math.sin(a) * 0.36);
    p.rotation.z = Math.cos(a) * 0.3;
    p.castShadow = true;
    g.add(p);
  }
  return g;
}

/** A colonist with their role's weapon (a Kenney blaster model when loaded). */
function colonistMesh(role: keyof typeof ROLES, retired: boolean, portraitSeed: number, assets: Assets | null): THREE.Group {
  const gun = assets?.get(GUNS[role].key, 'colonyGun');
  let held: THREE.Object3D | null = null;
  if (gun) {
    const size = gun.box.getSize(new THREE.Vector3());
    held = placed(gun, { w: (GUNS[role].length * Math.max(size.x, size.z)) / size.z, x: 0, y: -0.02, z: 0.06 });
    held.name = 'gunModel';
  }
  return figureColonist({ role, retired, ...lookOf(portraitSeed) }, held);
}

/**
 * A cargo pod from the landing: a white capsule in the colony's colours, half dug into the
 * ground where it came down, with a blinking beacon and a ring on the ground around it.
 */
function podMesh(): THREE.Group {
  const g = new THREE.Group();
  const shell = new THREE.MeshStandardMaterial({ color: PAL.building, roughness: 0.45, metalness: 0.2 });
  const band = new THREE.MeshStandardMaterial({ color: PAL.buildingTrim, roughness: 0.5, emissive: PAL.buildingTrim, emissiveIntensity: 0.15 });
  const dark = new THREE.MeshStandardMaterial({ color: PAL.buildingDark, roughness: 0.7 });
  const body = new THREE.Group();
  body.rotation.set(0.35, 0, 1.15); // tipped over, nose up
  body.position.y = 0.22;
  g.add(body);
  const add = (geo: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D, y = 0) => {
    const me = new THREE.Mesh(geo, m);
    me.position.y = y;
    me.castShadow = true;
    me.receiveShadow = true;
    parent.add(me);
    return me;
  };
  add(new THREE.CapsuleGeometry(0.26, 0.42, 6, 14), shell, body);
  for (const y of [-0.12, 0.14]) add(new THREE.CylinderGeometry(0.272, 0.272, 0.07, 18), band, body, y);
  add(new THREE.CylinderGeometry(0.14, 0.2, 0.12, 14), dark, body, -0.42); // the burnt thruster end
  // Scorched ground and the dug-in edge.
  const scorch = new THREE.Mesh(new THREE.CircleGeometry(0.62, 20), new THREE.MeshBasicMaterial({ color: 0x1c1915, transparent: true, opacity: 0.55, depthWrite: false }));
  scorch.rotation.x = -Math.PI / 2;
  scorch.position.y = 0.012;
  g.add(scorch);
  // The beacon: a short mast with a lamp, and a ring of light on the ground.
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.55, 6), dark);
  mast.position.set(0.12, 0.55, 0.12);
  g.add(mast);
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), new THREE.MeshStandardMaterial({ color: 0xffb060, emissive: 0xff8a2a, emissiveIntensity: 1 }));
  lamp.name = 'lamp';
  lamp.position.set(0.12, 0.84, 0.12);
  g.add(lamp);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.66, 0.74, 32), new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide }));
  ring.name = 'ring';
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.02;
  g.add(ring);
  return g;
}

/** A creature that has just come onto the map looks toward the colony. */
function faceCentre(g: THREE.Object3D, p: Vec) {
  g.rotation.y = Math.atan2(CENTER.x - p.x, CENTER.y - p.y);
}

/** The gun each role carries, from the Blaster Kit, and how long it is drawn. */
const GUNS: Record<keyof typeof ROLES, { key: FileKey; length: number }> = {
  rifleman: { key: 'gunRifle', length: 0.55 },
  marksman: { key: 'gunLong', length: 0.75 },
  engineer: { key: 'gunFlamer', length: 0.5 },
  xenobiologist: { key: 'gunPistol', length: 0.3 },
  breacher: { key: 'gunFlamer', length: 0.48 },
  pathfinder: { key: 'gunRifle', length: 0.45 },
  medic: { key: 'gunPistol', length: 0.3 },
  signaller: { key: 'gunPistol', length: 0.3 },
};



