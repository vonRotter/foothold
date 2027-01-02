// Colonists and creatures, built from a few chunky primitives with toon shading and an ink outline,
// so they read at the size the battle camera shows them (a figure is about 50 pixels tall there).
// Two visual languages, as everywhere in the game: the colony is rounded plates in signal colours,
// one colour per role over the whole suit, with a face in the helmet; the world is curves, spikes
// and big glowing eyes.
//
// Each figure keeps its joints in `userData.rig`; `animateFigure` moves them every frame from how
// fast the figure is travelling (walk cycles follow the ground covered) and from short-lived
// cues set by the playback: `userData.attack` (1 → 0 after an attack) and `userData.hit`.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { ROLES } from '../sim/data';
import type { Creature } from '../sim/types';
import { PAL } from './palette';

type Rig = Record<string, THREE.Object3D>;

/** Height of a standing colonist's head centre; labels and shots are placed from it. */
export const COLONIST_HEAD = 1.08;

const ARMOR = 0xf0ece2;
const UNDER = 0x2e3238;
const INK = 0x15121c;

// ---------------------------------------------------------------- materials

let gradient: THREE.DataTexture | null = null;
/** Three soft bands: shadow, mid, lit (the same steps Couch Party Island uses). */
function gradientMap(): THREE.DataTexture {
  if (!gradient) {
    const data = new Uint8Array([120, 120, 120, 255, 196, 196, 196, 255, 255, 255, 255, 255]);
    gradient = new THREE.DataTexture(data, 3, 1);
    gradient.minFilter = THREE.NearestFilter;
    gradient.magFilter = THREE.NearestFilter;
    gradient.needsUpdate = true;
  }
  return gradient;
}

const toonCache = new Map<string, THREE.MeshToonMaterial>();
function toon(color: number | string, emissive = 0x000000, ei = 0): THREE.MeshToonMaterial {
  const key = `${color}|${emissive}|${ei}`;
  let m = toonCache.get(key);
  if (!m) {
    m = new THREE.MeshToonMaterial({ color, gradientMap: gradientMap(), emissive, emissiveIntensity: ei });
    toonCache.set(key, m);
  }
  return m;
}

const inkCache = new Map<number, THREE.MeshBasicMaterial>();
/**
 * An outline drawn as an inverted hull: the same mesh, back faces only, pushed out along its
 * normals by `thick` (world units). Unlike scaling a copy, this keeps an even line on any shape.
 */
function inkMat(thick: number): THREE.MeshBasicMaterial {
  let m = inkCache.get(thick);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n transformed += normalize(normal) * ${thick.toFixed(4)};`);
    };
    m.customProgramCacheKey = () => `ink${thick}`;
    inkCache.set(thick, m);
  }
  return m;
}

function outline(me: THREE.Mesh, thick: number) {
  const s = me.scale;
  // The push happens before the mesh's own scale: divide it out so the line keeps its width.
  const h = new THREE.Mesh(me.geometry, inkMat(thick / Math.max(0.3, Math.min(s.x, s.y, s.z))));
  h.name = 'ink';
  h.raycast = () => {};
  me.add(h);
  return me;
}

function mesh(geo: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const me = new THREE.Mesh(geo, m);
  me.position.set(x, y, z);
  me.rotation.set(rx, ry, rz);
  me.castShadow = true;
  parent.add(me);
  return me;
}

function joint(parent: THREE.Object3D, x: number, y: number, z: number, name?: string) {
  const j = new THREE.Group();
  j.position.set(x, y, z);
  if (name) j.name = name;
  parent.add(j);
  return j;
}

const geoCache = new Map<string, THREE.BufferGeometry>();
function geo(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = geoCache.get(key);
  if (!g) {
    g = make();
    geoCache.set(key, g);
  }
  return g;
}

/** A plate with rounded edges. */
function box(w: number, h: number, d: number, r = Math.min(w, h, d) * 0.3) {
  return geo(`box${w},${h},${d},${r}`, () => new RoundedBoxGeometry(w, h, d, 3, r));
}
function ball(r: number, ws = 16, hs = 12) {
  return geo(`ball${r},${ws},${hs}`, () => new THREE.SphereGeometry(r, ws, hs));
}
function capsule(r: number, len: number) {
  return geo(`cap${r},${len}`, () => new THREE.CapsuleGeometry(r, len, 4, 10));
}
function cone(r: number, h: number) {
  return geo(`cone${r},${h}`, () => new THREE.ConeGeometry(r, h, 10));
}

/** A capsule hanging from the joint, length `len` (centre to centre). */
function limb(parent: THREE.Object3D, r: number, len: number, m: THREE.Material, ink = 0) {
  const me = mesh(capsule(r, len), m, parent, 0, -len / 2, 0);
  if (ink) outline(me, ink);
  return me;
}

function darken(hex: number, f: number): number {
  const c = new THREE.Color(hex);
  return c.multiplyScalar(f).getHex();
}

/** Two round eyes with pupils and a shine, on a surface facing +z at `z`. */
function eyes(parent: THREE.Object3D, x: number, y: number, z: number, r: number, white: THREE.Material, pupil: THREE.Material, slit = false) {
  const shine = toon(0xffffff, 0xffffff, 0.6);
  for (const s of [-1, 1]) {
    const w = mesh(ball(r, 14, 10), white, parent, s * x, y, z);
    w.scale.set(1, 1.15, 0.55);
    const p = mesh(ball(r * 0.55, 10, 8), pupil, parent, s * x, y - r * 0.05, z + r * 0.32);
    p.scale.set(slit ? 0.45 : 1, slit ? 1.5 : 1.1, 0.5);
    mesh(ball(r * 0.2, 8, 6), shine, parent, s * x + r * 0.3, y + r * 0.35, z + r * 0.48);
  }
}

// ---------------------------------------------------------------- colonists

export interface ColonistLook {
  role: keyof typeof ROLES;
  retired: boolean;
  /** CSS colours, as the portrait draws them. */
  skin: string;
  hair: string;
}

export function colonistMesh(look: ColonistLook, gun: THREE.Object3D | null): THREE.Group {
  const g = new THREE.Group();
  const fig = new THREE.Group();
  fig.name = 'figure';
  g.add(fig);
  const roleColor = look.retired ? PAL.retired : PAL[look.role];
  const suit = toon(roleColor);
  const suitDark = toon(darken(roleColor, 0.62));
  const armor = toon(look.retired ? 0xb8b6b0 : ARMOR);
  const under = toon(UNDER);
  const skin = toon(look.skin);
  const hair = toon(look.hair);
  const glow = toon(roleColor, roleColor, 0.9);
  const T = 0.014; // outline width
  const rig: Rig = {};

  const hips = (rig.hips = joint(fig, 0, 0.42, 0));
  outline(mesh(box(0.3, 0.15, 0.21), under, hips, 0, 0, 0), T);
  mesh(box(0.33, 0.06, 0.23), suitDark, hips, 0, 0.06, 0); // belt
  for (const side of [-1, 1]) {
    const hip = (rig[side < 0 ? 'legL' : 'legR'] = joint(hips, side * 0.085, -0.05, 0));
    limb(hip, 0.074, 0.1, suit, T);
    const knee = (rig[side < 0 ? 'kneeL' : 'kneeR'] = joint(hip, 0, -0.16, 0));
    mesh(ball(0.06), armor, knee, 0, 0, 0.045); // knee pad
    limb(knee, 0.066, 0.08, suit);
    outline(mesh(box(0.15, 0.11, 0.22, 0.045), under, knee, 0, -0.155, 0.03), T); // boot
  }
  const spine = (rig.spine = joint(hips, 0, 0.07, 0));
  mesh(box(0.27, 0.12, 0.19), under, spine, 0, 0.04, 0); // waist
  const chest = (rig.chest = joint(spine, 0, 0.12, 0));
  outline(mesh(box(0.4, 0.3, 0.27, 0.08), suit, chest, 0, 0.13, 0), T);
  mesh(box(0.27, 0.13, 0.05, 0.02), armor, chest, 0, 0.17, 0.125); // chest plate
  mesh(box(0.1, 0.035, 0.02, 0.008), glow, chest, 0, 0.175, 0.152); // light strip
  outline(mesh(box(0.3, 0.27, 0.13, 0.05), armor, chest, 0, 0.13, -0.18), T); // backpack
  if (look.role === 'engineer') {
    for (const s of [-1, 1]) outline(mesh(capsule(0.05, 0.16), suitDark, chest, s * 0.075, 0.15, -0.27), T);
  }
  if (look.role === 'xenobiologist') {
    mesh(geo('ant', () => new THREE.CylinderGeometry(0.01, 0.01, 0.34, 5)), under, chest, 0.1, 0.42, -0.2);
    mesh(ball(0.035), toon(PAL.xenobiologist, PAL.xenobiologist, 1), chest, 0.1, 0.6, -0.2);
  }
  if (look.role === 'breacher') {
    // A heavy collar, and a belt of shells across the chest.
    outline(mesh(box(0.46, 0.1, 0.3, 0.04), suitDark, chest, 0, 0.27, -0.01), T);
    for (let i = 0; i < 5; i++) mesh(capsule(0.018, 0.04), toon(0xe8b24a), chest, -0.13 + i * 0.065, 0.06 + i * 0.045, 0.16);
  }
  if (look.role === 'pathfinder') {
    // A rolled blanket on the pack, and a coil of snare line at the hip.
    outline(mesh(capsule(0.06, 0.26), suitDark, chest, 0, 0.32, -0.2, 0, 0, Math.PI / 2), T);
    mesh(geo('coil', () => new THREE.TorusGeometry(0.075, 0.022, 8, 18)), toon(0xf2e2a0), hips, 0.19, -0.02, 0.02, 0, Math.PI / 2, 0);
  }
  if (look.role === 'medic') {
    // A red cross on the pack and on the chest.
    const red = toon(0xd23a34);
    for (const [z, s] of [[-0.25, 1], [0.156, 0.5]] as const) {
      mesh(box(0.16 * s, 0.05 * s, 0.012, 0.004), red, chest, 0.07 * (1 - s) * 2, 0.15, z);
      mesh(box(0.05 * s, 0.16 * s, 0.012, 0.004), red, chest, 0.07 * (1 - s) * 2, 0.15, z);
    }
  }
  if (look.role === 'signaller') {
    // A radio with a dish, and two aerials.
    for (const s of [-1, 1]) mesh(geo('ant2', () => new THREE.CylinderGeometry(0.009, 0.009, 0.44, 5)), under, chest, s * 0.11, 0.46, -0.22, 0, 0, -s * 0.16);
    outline(mesh(geo('dish', () => new THREE.SphereGeometry(0.11, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2.6)), armor, chest, 0, 0.36, -0.27, -2.2, 0, 0), T);
    mesh(ball(0.03), glow, chest, 0, 0.42, -0.31);
  }
  if (look.role === 'marksman') mesh(box(0.42, 0.06, 0.06, 0.02), suitDark, chest, 0, 0.17, 0.02, 0, 0, -0.55); // sash
  // Head: a round helmet with the face showing through the front, and the face looking out.
  const neck = (rig.neck = joint(chest, 0, 0.3, 0.01));
  mesh(geo('neck', () => new THREE.CylinderGeometry(0.06, 0.07, 0.07, 10)), under, neck, 0, 0.02, 0);
  const head = (rig.head = joint(neck, 0, 0.15, 0));
  outline(mesh(ball(0.2, 20, 16), armor, head, 0, 0, -0.005), T);
  mesh(ball(0.163, 18, 14), skin, head, 0, -0.01, 0.065); // face in the opening
  mesh(geo('rim', () => new THREE.TorusGeometry(0.15, 0.024, 8, 24)), suit, head, 0, -0.01, 0.128);
  // Fringe of hair under the helmet's brow.
  mesh(box(0.2, 0.05, 0.05, 0.02), hair, head, 0, 0.1, 0.165, -0.35, 0, 0);
  eyes(head, 0.058, 0.0, 0.205, 0.042, toon(0xffffff), toon(0x1a1622));
  mesh(box(0.06, 0.13, 0.22, 0.025), suit, head, 0, 0.175, -0.02); // crest in the role colour
  for (const s of [-1, 1]) mesh(geo('ear', () => new THREE.CylinderGeometry(0.05, 0.05, 0.05, 12)), suitDark, head, s * 0.195, 0, -0.01, 0, 0, Math.PI / 2);
  // Arms, posed to hold the weapon across the body.
  for (const side of [-1, 1]) {
    const sh = (rig[side < 0 ? 'armL' : 'armR'] = joint(chest, side * 0.235, 0.23, 0));
    outline(mesh(ball(0.095, 14, 10), armor, sh, side * 0.015, 0.025, 0), T).scale.set(1, 0.85, 1.1); // shoulder pad
    limb(sh, 0.058, 0.09, suit, T);
    const el = (rig[side < 0 ? 'elbowL' : 'elbowR'] = joint(sh, 0, -0.16, 0));
    limb(el, 0.054, 0.07, suit);
    outline(mesh(ball(0.068, 12, 10), under, el, 0, -0.15, 0), T); // glove
  }
  const hold = (rig.gun = joint(chest, 0.06, 0.06, 0.24));
  if (gun) hold.add(gun);
  else {
    outline(mesh(box(0.08, 0.1, 0.5, 0.025), under, hold, 0, 0, 0.08), T);
    mesh(box(0.05, 0.05, 0.18, 0.015), suit, hold, 0, 0.06, 0.05);
  }
  // Rest pose: arms forward around the weapon.
  rig.armR.rotation.set(-0.5, 0, 0.18);
  rig.elbowR.rotation.set(-1.0, 0, 0);
  rig.armL.rotation.set(-0.95, 0, -0.45);
  rig.elbowL.rotation.set(-0.55, 0, 0);

  g.userData.rig = rig;
  g.userData.kind = 'colonist';
  g.userData.walk = 0;
  g.userData.moving = 0;

  // Overwatch: a square bracket floating above the head.
  const ow = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.42, 0.02, 0.42)), new THREE.LineBasicMaterial({ color: PAL.walk }));
  ow.name = 'overwatch';
  ow.position.y = 1.5;
  ow.visible = false;
  g.add(ow);
  return g;
}

// ---------------------------------------------------------------- creatures

/** Tapered tube along a curve: tails, feelers, roots. */
function tube(parent: THREE.Object3D, pts: THREE.Vector3[], r: number, m: THREE.Material) {
  const curve = new THREE.CatmullRomCurve3(pts);
  const g = new THREE.TubeGeometry(curve, 10, r, 7);
  const pos = g.attributes.position;
  const v = new THREE.Vector3();
  const segs = 10;
  const ring = 8;
  for (let i = 0; i <= segs; i++) {
    const p = curve.getPointAt(i / segs);
    const k = 1 - (i / segs) * 0.85;
    for (let j = 0; j < ring; j++) {
      const idx = i * ring + j;
      v.fromBufferAttribute(pos, idx).sub(p).multiplyScalar(k).add(p);
      pos.setXYZ(idx, v.x, v.y, v.z);
    }
  }
  g.computeVertexNormals();
  return mesh(g, m, parent);
}

const C = 0.02; // creature outline width: a little heavier than the colonists'

function grazer(body: THREE.Group, rig: Rig) {
  const skin = toon(PAL.grazer);
  const belly = toon(0xf0b4d2);
  const dark = toon(0x55163a);
  const spike = toon(0x7a1e52);
  const eyeM = toon(PAL.senseGlow, PAL.senseGlow, 0.7);
  const pupil = toon(0x10202a);
  const torso = (rig.torso = joint(body, 0, 0.52, 0));
  outline(mesh(ball(0.25, 20, 16), skin, torso, 0, 0, -0.02), C).scale.set(0.92, 0.86, 1.3);
  mesh(ball(0.2, 16, 12), belly, torso, 0, -0.07, 0.03).scale.set(0.85, 0.7, 1.25);
  // Quills along the back, fanning out to both sides: the ones it flicks at you.
  for (let i = 0; i < 4; i++) {
    const z = 0.16 - i * 0.12;
    for (const s of [-1, 1]) {
      const q = outline(mesh(cone(0.05 - i * 0.004, 0.26 - i * 0.025), spike, torso, s * 0.07, 0.2 - i * 0.01, z, -0.75 - i * 0.08, 0, s * 0.55), C * 0.6);
      q.position.y += 0.05;
    }
  }
  // Neck and a big head that looks at you, with glowing eyes and a frill of sense nubs.
  const neck = (rig.neck = joint(torso, 0, 0.08, 0.28));
  outline(mesh(capsule(0.085, 0.12), skin, neck, 0, 0.08, 0.04, 0.5, 0, 0), C);
  const head = (rig.head = joint(neck, 0, 0.2, 0.12));
  outline(mesh(ball(0.16, 18, 14), skin, head, 0, 0, 0), C).scale.set(1, 0.92, 1.05);
  outline(mesh(ball(0.1, 14, 10), skin, head, 0, -0.06, 0.12), C).scale.set(0.9, 0.7, 1.1); // snout
  mesh(ball(0.02), dark, head, -0.035, -0.04, 0.225);
  mesh(ball(0.02), dark, head, 0.035, -0.04, 0.225);
  eyes(head, 0.075, 0.045, 0.125, 0.055, eyeM, pupil, true);
  // Two feelers with glowing tips: the sense organ a shot can blind.
  const nub = toon(PAL.senseGlow, PAL.senseGlow, 0.45);
  for (const s of [-1, 1]) {
    tube(head, [new THREE.Vector3(s * 0.06, 0.11, -0.02), new THREE.Vector3(s * 0.13, 0.2, -0.05), new THREE.Vector3(s * 0.2, 0.26, -0.06)], 0.02, skin);
    mesh(ball(0.036), nub, head, s * 0.205, 0.265, -0.06);
  }
  // Four long legs with dark shins.
  for (const [name, x, z] of [['legFL', -0.14, 0.17], ['legFR', 0.14, 0.17], ['legBL', -0.14, -0.2], ['legBR', 0.14, -0.2]] as const) {
    const hip = (rig[name] = joint(torso, x, -0.08, z));
    const back = z < 0;
    outline(mesh(ball(0.085, 12, 10), skin, hip, 0, -0.01, 0), C).scale.set(0.85, 1.1, 1.1);
    limb(hip, 0.055, 0.14, skin, C).rotation.x = back ? 0.3 : -0.12;
    const knee = (rig[name + 'K'] = joint(hip, 0, -0.2, back ? -0.05 : 0.025));
    knee.rotation.x = back ? -0.6 : 0.3;
    limb(knee, 0.04, 0.15, dark, C);
    mesh(ball(0.05, 10, 8), dark, knee, 0, -0.24, 0.015).scale.set(1, 0.6, 1.3); // hoof
  }
  const tail = (rig.tail = joint(torso, 0, 0.04, -0.32));
  tube(tail, [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0.06, -0.16), new THREE.Vector3(0, 0.2, -0.28)], 0.055, skin);
}

function rootcrawler(body: THREE.Group, rig: Rig) {
  const shell = toon(PAL.rootcrawler);
  const plate = toon(0xc08a50);
  const soft = toon(0x6e3456);
  const root = toon(0x3f2a1c);
  const eyeM = toon(PAL.senseGlow, PAL.senseGlow, 0.7);
  const pupil = toon(0x10202a);
  const torso = (rig.torso = joint(body, 0, 0.3, 0));
  // Segmented carapace, front to back; each segment can sway.
  let parent: THREE.Object3D = torso;
  for (let i = 0; i < 4; i++) {
    const r = 0.29 - i * 0.045;
    const seg = (rig[`seg${i}`] = joint(parent, 0, i ? -0.01 : 0, i ? -0.25 + i * 0.015 : 0.2));
    outline(mesh(ball(r, 18, 12), i % 2 ? plate : shell, seg, 0, 0, 0), C).scale.set(1.05, 0.78, 0.92);
    mesh(ball(r * 0.85, 14, 10), soft, seg, 0, -0.08, 0).scale.set(1, 0.5, 0.9);
    // A spike on top of each segment.
    outline(mesh(cone(0.05, 0.16), plate, seg, 0, r * 0.82, -0.03, -0.45, 0, 0), C * 0.7);
    // A pair of legs on the front three segments.
    if (i < 3) for (const s of [-1, 1]) {
      const hip = (rig[`leg${i}${s < 0 ? 'L' : 'R'}`] = joint(seg, s * r * 0.8, -0.04, 0));
      hip.rotation.z = s * 1.0;
      limb(hip, 0.034, 0.13, shell, C);
      const knee = joint(hip, 0, -0.17, 0);
      knee.rotation.z = -s * 1.5;
      limb(knee, 0.026, 0.14, root, C);
    }
    parent = seg;
  }
  // Head: a broad face with two glowing eyes, a sense pit between them, and mandibles.
  const head = (rig.head = joint(rig.seg0, 0, 0.03, 0.25));
  outline(mesh(ball(0.17, 18, 14), shell, head, 0, 0, 0), C).scale.set(1.15, 0.85, 0.9);
  eyes(head, 0.085, 0.045, 0.125, 0.05, eyeM, pupil);
  mesh(ball(0.035), toon(PAL.senseGlow, PAL.senseGlow, 1.2), head, 0, 0.1, 0.11);
  for (const s of [-1, 1]) {
    const mand = (rig[s < 0 ? 'mandL' : 'mandR'] = joint(head, s * 0.08, -0.07, 0.11));
    tube(mand, [new THREE.Vector3(0, 0, 0), new THREE.Vector3(s * 0.07, -0.01, 0.1), new THREE.Vector3(-s * 0.01, -0.02, 0.18)], 0.032, plate);
  }
  // Roots trailing from the tail: it pulls itself through the ground.
  const last = rig.seg3;
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    tube(last, [new THREE.Vector3(Math.cos(a) * 0.07, -0.06, -0.05), new THREE.Vector3(Math.cos(a) * 0.15, -0.16, -0.16), new THREE.Vector3(Math.cos(a) * 0.1, -0.24, -0.3)], 0.024, root);
  }
}

/**
 * Thornback: a wide, low wall of a creature. A steep fan of plates stands up in front of its small
 * head (that is where bullets glance off); behind and beside it the body is soft, pale, and open.
 */
function thornback(body: THREE.Group, rig: Rig) {
  const hide = toon(0x7d8a4a);
  const soft = toon(0xe8b98c);
  const plate = toon(0xd8d4b0);
  const mark = toon(0x8a3a2c);
  const edge = toon(0xf0ead0);
  const eyeM = toon(0xffc23a, 0xffb020, 0.8);
  const pupil = toon(0x20140a);
  const torso = (rig.torso = joint(body, 0, 0.56, 0));
  outline(mesh(ball(0.42, 20, 16), hide, torso, 0, 0.02, -0.06), C * 1.2).scale.set(1.12, 0.86, 1.2);
  // The soft side the player should aim at: a pale rump and flanks.
  outline(mesh(ball(0.34, 18, 14), soft, torso, 0, -0.02, -0.34), C).scale.set(1.05, 0.85, 0.75);
  for (const s of [-1, 1]) mesh(ball(0.25, 14, 10), soft, torso, s * 0.27, -0.06, -0.12).scale.set(0.85, 0.75, 1.2);
  // Front plates: a fan of five tall slabs, like a shield carried on the shoulders.
  for (let i = -2; i <= 2; i++) {
    const a = i * 0.36;
    const holder = joint(torso, Math.sin(a) * 0.36, 0.06, 0.24 + Math.cos(a) * 0.12);
    holder.rotation.set(0.32, a, 0);
    const h = 0.86 - Math.abs(i) * 0.1;
    outline(mesh(box(0.27, h, 0.1, 0.045), plate, holder, 0, h * 0.28, 0), C * 1.2);
    mesh(box(0.13, h * 0.6, 0.03, 0.012), mark, holder, 0, h * 0.3, 0.05);
    mesh(box(0.13, h * 0.6, 0.03, 0.012), mark, holder, 0, h * 0.3, -0.05);
    outline(mesh(cone(0.075, 0.24), edge, holder, 0, h * 0.8, 0.0), C * 0.7);
  }
  // Two rows of thorns down the back.
  for (let i = 0; i < 3; i++) for (const s of [-1, 1]) outline(mesh(cone(0.07, 0.3 - i * 0.05), edge, torso, s * 0.16, 0.36 - i * 0.05, -0.02 - i * 0.17, -0.5, 0, -s * 0.45), C * 0.7);
  const head = (rig.head = joint(torso, 0, -0.12, 0.5));
  outline(mesh(ball(0.17, 16, 12), hide, head, 0, 0, 0), C).scale.set(1.1, 0.85, 1);
  outline(mesh(cone(0.06, 0.24), edge, head, 0, 0.03, 0.2, 1.2, 0, 0), C * 0.7);
  eyes(head, 0.095, 0.045, 0.115, 0.05, eyeM, pupil);
  for (const [name, x, z] of [['legFL', -0.3, 0.2], ['legFR', 0.3, 0.2], ['legBL', -0.27, -0.3], ['legBR', 0.27, -0.3]] as const) {
    const hip = (rig[name] = joint(torso, x, -0.16, z));
    outline(mesh(capsule(0.115, 0.18), soft, hip, 0, -0.14, 0), C * 1.1);
    outline(mesh(ball(0.135, 12, 8), plate, hip, 0, -0.33, 0.02), C).scale.set(1, 0.5, 1.15);
  }
}

/** Skimmer: a kite with claws. Two big two-tone wings, a tiny body, and one row of cold eyes. */
function skimmer(body: THREE.Group, rig: Rig) {
  const skin = toon(0x3f8fb0);
  const web = new THREE.MeshToonMaterial({ color: 0x8fe0e8, gradientMap: gradientMap(), side: THREE.DoubleSide, emissive: 0x2a7a90, emissiveIntensity: 0.35 });
  const dark = toon(0x173a4c);
  const claw = toon(0xf2e2a8);
  const eyeM = toon(0xfff07a, 0xffe640, 0.9);
  const pupil = toon(0x102028);
  const torso = (rig.torso = joint(body, 0, 1.35, 0));
  outline(mesh(ball(0.17, 16, 12), skin, torso), C).scale.set(0.9, 0.85, 1.5);
  const head = (rig.head = joint(torso, 0, 0.05, 0.27));
  outline(mesh(ball(0.13, 16, 12), skin, head), C);
  outline(mesh(cone(0.05, 0.22), claw, head, 0, -0.05, 0.17, 1.9, 0, 0), C * 0.6);
  eyes(head, 0.065, 0.035, 0.095, 0.05, eyeM, pupil);
  for (const s of [-1, 1]) {
    const wing = (rig[s < 0 ? 'wingL' : 'wingR'] = joint(torso, s * 0.1, 0.05, 0.02));
    const tip = (rig[s < 0 ? 'tipL' : 'tipR'] = joint(wing, s * 0.46, 0, 0));
    const sheet = (parent: THREE.Object3D, pts: number[], key: string) => {
      const g = geo(`${key}${s}`, () => {
        const b = new THREE.BufferGeometry();
        b.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
        b.computeVertexNormals();
        return b;
      });
      const m = mesh(g, web, parent);
      const back = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: INK, side: THREE.DoubleSide }));
      back.scale.set(1.05, 1, 1.1);
      back.position.y = -0.012;
      back.raycast = () => {};
      parent.add(back);
      return m;
    };
    sheet(wing, [0, 0, 0.2, s * 0.48, 0.04, 0.28, 0, 0, -0.24, 0, 0, -0.24, s * 0.48, 0.04, 0.28, s * 0.46, 0.02, -0.2], 'wing');
    sheet(tip, [0, 0.03, 0.28, s * 0.62, 0, -0.12, 0, 0.02, -0.2, 0, 0.02, -0.2, s * 0.62, 0, -0.12, s * 0.2, 0, -0.34], 'tip');
    tube(wing, [new THREE.Vector3(0, 0, 0.2), new THREE.Vector3(s * 0.25, 0.05, 0.27), new THREE.Vector3(s * 0.48, 0.04, 0.28)], 0.04, dark);
    tube(tip, [new THREE.Vector3(0, 0.03, 0.28), new THREE.Vector3(s * 0.35, 0.02, 0.13), new THREE.Vector3(s * 0.62, 0, -0.12)], 0.035, dark);
    // Hanging claws: what it carries people with.
    const leg = (rig[s < 0 ? 'clawL' : 'clawR'] = joint(torso, s * 0.09, -0.1, 0));
    limb(leg, 0.03, 0.18, dark, C * 0.8);
    for (const a of [-0.7, 0, 0.7]) mesh(cone(0.024, 0.14), claw, leg, a * 0.07, -0.29, 0.03, Math.PI, 0, a * 0.5);
  }
  const tail = (rig.tail = joint(torso, 0, 0, -0.24));
  tube(tail, [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0.02, -0.25), new THREE.Vector3(0, 0.12, -0.5)], 0.05, skin);
  // Its shadow on the ground says which tile it is over.
  const spot = new THREE.Mesh(geo('flyspot', () => new THREE.CircleGeometry(0.36, 20)), new THREE.MeshBasicMaterial({ color: 0x0c1418, transparent: true, opacity: 0.4, depthWrite: false }));
  spot.rotation.x = -Math.PI / 2;
  spot.position.y = 0.04;
  spot.raycast = () => {};
  body.add(spot);
}

/** Sporecaster: a swollen, glowing bulb on three stilts, with a chimney that throws. */
function sporecaster(body: THREE.Group, rig: Rig) {
  const skin = toon(0x2f6a66);
  const bulb = toon(0xb468ee, 0x7a28c0, 0.45);
  const spot = toon(0xfff0a0, 0xffd860, 0.9);
  const dark = toon(0x173634);
  const eyeM = toon(0xb0ff8a, 0x90ff60, 0.7);
  const pupil = toon(0x10200a);
  const torso = (rig.torso = joint(body, 0, 0.82, 0));
  const sac = (rig.sac = joint(torso, 0, 0.2, -0.05));
  outline(mesh(ball(0.31, 20, 16), bulb, sac, 0, 0.1, 0), C * 1.1).scale.set(1, 1.12, 1);
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4;
    const h = -0.1 + (i % 4) * 0.13;
    const rr = 0.3 * Math.sqrt(Math.max(0.1, 1 - (h / 0.34) ** 2));
    mesh(ball(0.055 - (i % 3) * 0.01, 10, 8), spot, sac, Math.cos(a) * rr, 0.1 + h, Math.sin(a) * rr);
  }
  outline(mesh(geo('chimney', () => new THREE.CylinderGeometry(0.13, 0.09, 0.2, 12)), skin, sac, 0, 0.47, 0), C);
  mesh(geo('chimneyIn', () => new THREE.CylinderGeometry(0.095, 0.095, 0.02, 12)), dark, sac, 0, 0.575, 0);
  const head = (rig.head = joint(torso, 0, -0.02, 0.2));
  outline(mesh(ball(0.17, 16, 12), skin, head), C).scale.set(1.05, 0.9, 0.95);
  eyes(head, 0.08, 0.03, 0.125, 0.06, eyeM, pupil);
  for (let i = 0; i < 3; i++) {
    const a = Math.PI / 6 + (i / 3) * Math.PI * 2;
    const hip = (rig[`leg${i}`] = joint(torso, Math.cos(a) * 0.15, -0.05, Math.sin(a) * 0.15));
    hip.rotation.y = -a;
    const up = joint(hip, 0, 0, 0);
    up.rotation.z = 1.9;
    limb(up, 0.04, 0.2, skin, C);
    const knee = joint(up, 0, -0.27, 0);
    knee.rotation.z = -2.05;
    limb(knee, 0.03, 0.62, dark, C);
  }
}

/** The Walking Hill: three tiles across. A back of turf and stone on four pillars, and one closed flower. */
function hill(body: THREE.Group, rig: Rig) {
  const turf = toon(0x6f8a4a);
  const turf2 = toon(0x8aa45a);
  const stone = toon(0x6a625a);
  const bark = toon(0x4e3c34);
  const bloom = toon(0xd0549a, 0xa02a6a, 0.3);
  const heart = new THREE.MeshToonMaterial({ color: 0xffd24a, gradientMap: gradientMap(), emissive: 0xff9a20, emissiveIntensity: 1.1 });
  const eyeM = toon(0xff8a5a, 0xff5a2a, 0.9);
  const pupil = toon(0x200a08);
  const O = 0.05;
  const torso = (rig.torso = joint(body, 0, 1.55, 0));
  outline(mesh(ball(1.25, 26, 18), bark, torso, 0, -0.1, 0), O).scale.set(1.1, 0.62, 1.12);
  outline(mesh(ball(1.25, 26, 18), turf, torso, 0, 0.18, -0.05), O).scale.set(1.16, 0.7, 1.16);
  for (const [x, y, z, s] of [[-0.6, 0.72, -0.45, 0.5], [0.55, 0.8, -0.2, 0.55], [0, 0.85, -0.75, 0.6], [-0.2, 0.92, 0.25, 0.42]] as const) outline(mesh(ball(1, 14, 10), turf2, torso, x, y, z), O * 0.8).scale.setScalar(s);
  for (const [x, y, z, s] of [[0.95, 0.65, -0.55, 0.32], [-1.0, 0.55, 0.05, 0.3], [-0.45, 1.05, -0.95, 0.26], [0.75, 0.75, 0.5, 0.24]] as const) outline(mesh(geo('hillrock', () => new THREE.DodecahedronGeometry(1, 0)), stone, torso, x, y, z, x, y, z), O * 0.7).scale.setScalar(s);
  // Trees and thorns still growing on it.
  for (const [x, z, h] of [[-0.5, -0.7, 0.95], [0.45, -0.75, 1.15], [0.1, -0.2, 0.8]] as const) {
    outline(mesh(geo('hilltrunk', () => new THREE.CylinderGeometry(0.05, 0.08, 0.6, 7)), bark, torso, x, 1.25, z), 0.03);
    outline(mesh(ball(0.3, 12, 10), bloom, torso, x, 1.35 + h * 0.4, z), 0.04).scale.set(1, h, 1);
  }
  // The face, low in front: a heavy brow and four burning eyes.
  const head = (rig.head = joint(torso, 0, -0.12, 1.15));
  outline(mesh(ball(0.55, 18, 14), bark, head, 0, 0, 0), O).scale.set(1.25, 0.75, 0.7);
  outline(mesh(box(1.25, 0.2, 0.4, 0.09), stone, head, 0, 0.34, 0.14, 0.25, 0, 0), O * 0.8);
  eyes(head, 0.2, 0.1, 0.34, 0.14, eyeM, pupil);
  eyes(head, 0.48, 0.05, 0.22, 0.09, eyeM, pupil);
  // The heart: closed petals until it kneels.
  const flower = (rig.flower = joint(torso, 0, 0.55, 0.88));
  flower.rotation.x = 0.75;
  const core = (rig.heart = joint(flower, 0, 0.08, 0));
  mesh(ball(0.3, 16, 12), heart, core);
  for (let i = 0; i < 6; i++) {
    const p = (rig[`petal${i}`] = joint(flower, 0, 0, 0));
    p.rotation.y = (i / 6) * Math.PI * 2;
    const q = joint(p, 0, 0, 0.2);
    q.name = 'hinge';
    outline(mesh(ball(0.3, 12, 8), bloom, q, 0, 0.3, 0), 0.035).scale.set(0.75, 1.15, 0.28);
  }
  for (const [name, x, z] of [['legFL', -0.9, 0.75], ['legFR', 0.9, 0.75], ['legBL', -0.9, -0.8], ['legBR', 0.9, -0.8]] as const) {
    const hip = (rig[name] = joint(torso, x, -0.25, z));
    outline(mesh(capsule(0.33, 0.6), bark, hip, 0, -0.5, 0), O);
    outline(mesh(ball(0.42, 14, 10), stone, hip, 0, -1.12, 0.05), O).scale.set(1, 0.5, 1.1);
    for (const s of [-1, 0, 1]) mesh(cone(0.09, 0.26), turf2, hip, s * 0.22, -1.12, 0.42, 1.5, 0, 0);
  }
}

/** How big each species is drawn: the small ones a little over life size, so they read from afar. */
const DRAWN: Record<Creature['species'], number> = { grazer: 1.22, rootcrawler: 1.3, thornback: 1.12, skimmer: 1.2, sporecaster: 1.1, hill: 1.12 };

export function creatureMesh(k: Creature): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Group();
  body.name = 'body';
  g.add(body);
  const rig: Rig = {};
  ({ grazer, rootcrawler, thornback, skimmer, sporecaster, hill })[k.species](body, rig);
  body.scale.setScalar(DRAWN[k.species]);
  g.userData.rig = rig;
  g.userData.species = k.species;
  g.userData.seed = (k.id.length * 13 + k.id.charCodeAt(k.id.length - 1)) % 97;
  g.userData.walk = 0;
  g.userData.moving = 0;
  // The mound it leaves while underground.
  const moundMat = toon(PAL.mound);
  const mound = new THREE.Group();
  mound.name = 'mound';
  const m = outline(mesh(geo('mound', () => new THREE.SphereGeometry(0.45, 18, 8, 0, Math.PI * 2, 0, Math.PI / 2)), moundMat, mound), C);
  m.scale.y = 0.35;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    mesh(geo(`clod${i % 3}`, () => new THREE.DodecahedronGeometry(0.06 + (i % 3) * 0.02)), moundMat, mound, Math.cos(a) * 0.42, 0.03, Math.sin(a) * 0.42);
  }
  mound.visible = false;
  g.add(mound);
  return g;
}

/** Height above the ground for a creature's health label. */
export function creatureLabelHeight(species: Creature['species']): number {
  return { grazer: 1.45, rootcrawler: 1.05, thornback: 1.6, skimmer: 2.1, sporecaster: 1.8, hill: 3.6 }[species];
}

export function setBurrowed(g: THREE.Group, burrowed: boolean) {
  const body = g.getObjectByName('body');
  const mound = g.getObjectByName('mound');
  if (body) body.visible = !burrowed;
  if (mound) mound.visible = burrowed;
}

// ---------------------------------------------------------------- animation

const prev = new WeakMap<THREE.Object3D, THREE.Vector3>();

/** Move a figure's joints for this frame. `time` is the scene clock in seconds. */
export function animateFigure(g: THREE.Group, dt: number, time: number) {
  const rig = g.userData.rig as Rig | undefined;
  if (!rig) return;
  // How far it travelled since the last frame drives the walk cycle.
  const last = prev.get(g) ?? g.position.clone();
  const dist = Math.hypot(g.position.x - last.x, g.position.z - last.z);
  prev.set(g, g.position.clone());
  const speed = dt > 0 ? dist / dt : 0;
  g.userData.moving += ((speed > 0.3 ? 1 : 0) - g.userData.moving) * Math.min(1, dt * 10);
  g.userData.walk += dist * (g.userData.kind === 'colonist' ? 9 : 12);
  const mv = g.userData.moving as number;
  const w = g.userData.walk as number;
  const atk = (g.userData.attack as number | undefined) ?? 0;
  if (atk > 0) g.userData.attack = Math.max(0, atk - dt * 2.2);
  const hit = (g.userData.hit as number | undefined) ?? 0;
  if (hit > 0) g.userData.hit = Math.max(0, hit - dt * 3);

  if (g.userData.kind === 'colonist') {
    const s = Math.sin(w);
    const breathe = Math.sin(time * 2.1 + g.id) * 0.015;
    rig.legL.rotation.x = s * 0.6 * mv;
    rig.legR.rotation.x = -s * 0.6 * mv;
    rig.kneeL.rotation.x = Math.max(0, -Math.cos(w)) * 0.8 * mv;
    rig.kneeR.rotation.x = Math.max(0, Math.cos(w)) * 0.8 * mv;
    rig.hips.position.y = 0.42 + Math.abs(Math.cos(w)) * 0.03 * mv;
    rig.spine.rotation.x = 0.12 * mv + breathe - atk * 0.08 + hit * 0.25;
    rig.chest.scale.setScalar(1 + breathe);
    rig.head.rotation.y = Math.sin(time * 0.5 + g.id) * 0.3 * (1 - mv);
    rig.head.rotation.x = -hit * 0.3;
    // Aim: raise the weapon to the shoulder; recoil kicks it back at the start.
    const raise = Math.min(1, atk * 2);
    rig.gun.position.set(0.06 - raise * 0.02, 0.06 + raise * 0.1, 0.24 - (atk > 0.85 ? (atk - 0.85) * 0.6 : 0));
    // Shoulders lift and elbows straighten together, so the hands stay on the weapon.
    rig.armR.rotation.x = -0.5 - raise * 0.3;
    rig.armL.rotation.x = -0.95 - raise * 0.35;
    rig.elbowL.rotation.x = -0.55 + raise * 0.5;
    return;
  }
  const t = time * 1.3 + (g.userData.seed as number);
  if (g.userData.species === 'grazer') {
    const legs: [string, number][] = [['legFL', 0], ['legBR', 0], ['legFR', Math.PI], ['legBL', Math.PI]];
    for (const [n, ph] of legs) {
      rig[n].rotation.x = Math.sin(w + ph) * 0.7 * mv;
      rig[n + 'K'].rotation.x = (n.startsWith('legB') ? -0.6 : 0.3) + Math.max(0, Math.cos(w + ph)) * 0.6 * mv;
    }
    rig.torso.position.y = 0.52 + Math.sin(t * 2.2) * 0.012 + Math.abs(Math.sin(w)) * 0.04 * mv;
    rig.torso.rotation.x = 0.08 * mv - atk * 0.25;
    rig.neck.rotation.x = Math.sin(t * 1.7) * 0.1 + atk * 0.6 - hit * 0.4;
    rig.head.rotation.y = Math.sin(t * 0.9) * 0.35 * (1 - mv);
    rig.tail.rotation.y = Math.sin(t * 3 + w) * 0.4;
    rig.torso.scale.y = 1 + Math.sin(t * 3) * 0.03;
  } else if (g.userData.species === 'thornback') {
    for (const [n, ph] of [['legFL', 0], ['legBR', 0], ['legFR', Math.PI], ['legBL', Math.PI]] as const) rig[n].rotation.x = Math.sin(w * 0.7 + ph) * 0.45 * mv;
    rig.torso.position.y = 0.56 + Math.sin(t * 1.2) * 0.012 + Math.abs(Math.sin(w * 0.7)) * 0.05 * mv;
    rig.torso.rotation.z = Math.sin(w * 0.7) * 0.06 * mv;
    rig.torso.rotation.x = atk * 0.35 - hit * 0.12;
    rig.head.rotation.y = Math.sin(t * 0.7) * 0.2;
    if (g.userData.pawing) {
      // head down, scraping with one front foot
      rig.torso.rotation.x += 0.24;
      rig.torso.position.z = Math.sin(t * 5) * 0.03;
      rig.legFR.rotation.x = -0.35 + Math.sin(t * 7) * 0.6;
    } else rig.torso.position.z = 0;
    if (g.userData.stunned) {
      // sat down on its side, head rolling
      rig.torso.position.y -= 0.16;
      rig.torso.rotation.z += 0.5;
      rig.head.rotation.y = Math.sin(t * 2.6) * 0.6;
      for (const n of ['legFL', 'legFR', 'legBL', 'legBR'] as const) rig[n].rotation.x = n[4] === 'L' ? -0.7 : 0.6;
    }
  } else if (g.userData.species === 'skimmer') {
    const flap = Math.sin(t * 7) * (0.35 + 0.3 * mv);
    rig.wingL.rotation.z = -flap - 0.1;
    rig.wingR.rotation.z = flap + 0.1;
    rig.tipL.rotation.z = -Math.sin(t * 7 - 0.9) * 0.45;
    rig.tipR.rotation.z = Math.sin(t * 7 - 0.9) * 0.45;
    rig.torso.position.y = 1.35 + Math.sin(t * 2) * 0.07 - atk * 0.5 - (g.userData.slowed ? 0.35 : 0);
    rig.torso.rotation.x = 0.25 * mv + atk * 0.4 - hit * 0.6;
    rig.clawL.rotation.x = rig.clawR.rotation.x = Math.sin(t * 2.4) * 0.15 - atk * 0.8;
    rig.tail.rotation.y = Math.sin(t * 2.2) * 0.3;
  } else if (g.userData.species === 'sporecaster') {
    for (let i = 0; i < 3; i++) rig[`leg${i}`].rotation.z = Math.sin(w * 0.8 + i * 2.1) * 0.25 * mv;
    const puff = 1 + Math.sin(t * 1.6) * 0.05 + (atk > 0.5 ? (atk - 0.5) * 0.7 : 0) - (atk > 0 && atk <= 0.5 ? atk * 0.5 : 0);
    rig.sac.scale.set(puff, 2 - puff > 0.7 ? 1 + (1 - puff) * 0.6 : 0.8, puff);
    rig.torso.position.y = 0.82 + Math.sin(t * 1.6) * 0.03;
    rig.torso.rotation.z = Math.sin(w * 0.8) * 0.08 * mv + hit * 0.3;
    rig.head.rotation.y = Math.sin(t * 0.8) * 0.3 * (1 - mv);
  } else if (g.userData.species === 'hill') {
    // `kneel` glides to 1 while it is on its knees: the body sinks and the flower opens.
    const kn = (g.userData.kneel = (g.userData.kneel ?? 0) + ((g.userData.kneeling ? 1 : 0) - (g.userData.kneel ?? 0)) * Math.min(1, dt * 5)) as number;
    const step = g.userData.stomp ?? 0;
    for (const [n, ph] of [['legFL', 0], ['legBR', 0], ['legFR', Math.PI], ['legBL', Math.PI]] as const) {
      rig[n].rotation.x = Math.sin(w * 0.28 + ph) * 0.3 * mv - kn * 0.5;
      rig[n].position.y = -0.25 + (n.startsWith('legF') ? step * 0.5 : 0) + kn * 0.62;
    }
    rig.torso.position.y = 1.55 + Math.sin(t * 0.7) * 0.03 - kn * 0.72 + step * 0.15;
    rig.torso.rotation.x = kn * 0.1 - step * 0.12;
    rig.torso.rotation.z = Math.sin(w * 0.28) * 0.04 * mv + hit * 0.03;
    const beat = 1 + Math.max(0, Math.sin(t * 3.4)) * 0.16;
    rig.heart.scale.setScalar((0.45 + kn * 0.85) * beat);
    for (let i = 0; i < 6; i++) rig[`petal${i}`].children[0].rotation.x = -0.55 + kn * 1.7;
    rig.head.rotation.y = Math.sin(t * 0.4) * 0.12;
  } else {
    for (let i = 0; rig[`seg${i}`]; i++) {
      rig[`seg${i}`].rotation.y = Math.sin(t * 1.4 - i * 0.7 + w * 0.5) * (0.06 + 0.1 * mv);
      for (const [side, ph] of [['L', 0], ['R', Math.PI]] as const) {
        const leg = rig[`leg${i}${side}`];
        if (leg) leg.rotation.x = Math.sin(w * 1.4 + i * 1.1 + ph) * 0.5 * mv + Math.sin(t + i) * 0.05;
      }
    }
    rig.torso.position.y = 0.3 + Math.sin(t * 1.8) * 0.01;
    rig.head.rotation.x = -atk * 0.5 + hit * 0.3;
    const snap = Math.sin(t * 5) * 0.12 + atk * 0.6;
    rig.mandL.rotation.y = snap;
    rig.mandR.rotation.y = -snap;
  }
}
