// Colonists and creatures, built from primitives with real joints so they can walk, breathe and
// aim. Two visual languages, as everywhere in the game: the colony is straight lines and plates
// (armour, visor, signal colours); the world is curves, segments and glowing sense organs.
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

const SUIT = 0xcfcabd;
const ARMOR = 0xe8e4da;
const UNDER = 0x2c3036;
const VISOR = 0x9fe8ff;

function mat(color: number, o: { rough?: number; metal?: number; emissive?: number; ei?: number } = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: o.rough ?? 0.7,
    metalness: o.metal ?? 0,
    emissive: o.emissive ?? 0x000000,
    emissiveIntensity: o.ei ?? 0,
  });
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

/** A plate with bevelled edges (catches the light on its rims); r defaults to a quarter of the thinnest side. */
function box(w: number, h: number, d: number, r = Math.min(w, h, d) * 0.25) {
  return new RoundedBoxGeometry(w, h, d, 2, r);
}

/** A capsule from the joint downward, length `len` (centre to centre). */
function limb(parent: THREE.Object3D, r: number, len: number, m: THREE.Material) {
  return mesh(new THREE.CapsuleGeometry(r, len, 4, 8), m, parent, 0, -len / 2, 0);
}

// ---------------------------------------------------------------- colonists

export function colonistMesh(role: keyof typeof ROLES, retired: boolean, gun: THREE.Object3D | null): THREE.Group {
  const g = new THREE.Group();
  const fig = new THREE.Group();
  fig.name = 'figure';
  g.add(fig);
  const roleColor = retired ? PAL.retired : PAL[role];
  const suit = mat(retired ? 0x9c9a94 : SUIT, { rough: 0.85 });
  const armor = mat(retired ? 0xa9a7a1 : ARMOR, { rough: 0.45, metal: 0.15 });
  const under = mat(UNDER, { rough: 0.8 });
  const accent = mat(roleColor, { rough: 0.45, emissive: roleColor, ei: 0.18 });
  const visor = mat(0x0f1c24, { rough: 0.15, metal: 0.4, emissive: retired ? 0x404040 : VISOR, ei: 0.55 });
  const rig: Rig = {};

  const hips = (rig.hips = joint(fig, 0, 0.5, 0));
  mesh(box(0.3, 0.13, 0.19), under, hips, 0, 0, 0);
  mesh(box(0.32, 0.05, 0.2), accent, hips, 0, 0.05, 0); // belt
  mesh(box(0.08, 0.07, 0.06), armor, hips, 0.13, 0.01, 0.1); // pouch
  for (const side of [-1, 1]) {
    const hip = (rig[side < 0 ? 'legL' : 'legR'] = joint(hips, side * 0.085, -0.04, 0));
    limb(hip, 0.068, 0.17, suit);
    mesh(box(0.12, 0.13, 0.05), armor, hip, 0, -0.12, 0.06); // thigh plate
    const knee = (rig[side < 0 ? 'kneeL' : 'kneeR'] = joint(hip, 0, -0.23, 0));
    mesh(box(0.1, 0.08, 0.06), armor, knee, 0, 0, 0.05); // knee pad
    limb(knee, 0.058, 0.15, suit);
    mesh(box(0.12, 0.09, 0.2, 0.035), under, knee, 0, -0.21, 0.03); // boot
    mesh(box(0.13, 0.025, 0.215, 0.01), mat(0x16181c, { rough: 0.9 }), knee, 0, -0.255, 0.03); // sole
    mesh(box(0.1, 0.035, 0.05), armor, knee, 0, -0.19, 0.13); // toe cap
  }
  const spine = (rig.spine = joint(hips, 0, 0.06, 0));
  mesh(box(0.26, 0.14, 0.17), suit, spine, 0, 0.07, 0); // waist
  const chest = (rig.chest = joint(spine, 0, 0.15, 0));
  mesh(box(0.36, 0.24, 0.22), armor, chest, 0, 0.1, 0);
  mesh(box(0.2, 0.06, 0.02), accent, chest, 0, 0.14, 0.115); // chest stripe
  mesh(box(0.3, 0.3, 0.13), under, chest, 0, 0.1, -0.16); // backpack
  mesh(box(0.22, 0.06, 0.04), accent, chest, 0, 0.2, -0.23);
  if (role === 'engineer') {
    for (const s of [-1, 1]) mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.28, 10), mat(0xc9a43a, { rough: 0.4, metal: 0.5 }), chest, s * 0.07, 0.1, -0.24);
  }
  if (role === 'xenobiologist') {
    mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.3, 4), under, chest, 0.1, 0.38, -0.18);
    mesh(new THREE.SphereGeometry(0.025, 8, 6), mat(PAL.xenobiologist, { emissive: PAL.xenobiologist, ei: 0.8 }), chest, 0.1, 0.53, -0.18);
  }
  if (role === 'marksman') mesh(box(0.34, 0.05, 0.06), accent, chest, 0, 0.25, 0.02, 0, 0, -0.5); // sash
  // Head: helmet, visor band, role stripe.
  const neck = (rig.neck = joint(chest, 0, 0.25, 0.01));
  mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.06, 8), under, neck, 0, 0.02, 0);
  const head = (rig.head = joint(neck, 0, 0.13, 0));
  mesh(new THREE.SphereGeometry(0.13, 16, 12), armor, head, 0, 0, 0).scale.set(1, 1.02, 1.08);
  mesh(box(0.2, 0.07, 0.07), visor, head, 0, 0.005, 0.105);
  mesh(box(0.035, 0.12, 0.22), accent, head, 0, 0.08, -0.01);
  for (const s of [-1, 1]) mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.04, 10), under, head, s * 0.13, -0.01, 0, 0, 0, Math.PI / 2);
  // Arms, posed to hold the weapon across the body.
  for (const side of [-1, 1]) {
    const sh = (rig[side < 0 ? 'armL' : 'armR'] = joint(chest, side * 0.215, 0.18, 0));
    mesh(box(0.13, 0.08, 0.15), accent, sh, side * 0.02, 0.04, 0, 0, 0, side * -0.25); // shoulder pad
    limb(sh, 0.05, 0.13, suit);
    const el = (rig[side < 0 ? 'elbowL' : 'elbowR'] = joint(sh, 0, -0.19, 0));
    limb(el, 0.045, 0.12, suit);
    const glove = mesh(new THREE.SphereGeometry(0.048, 12, 10), under, el, 0, -0.19, 0); // glove
    glove.scale.set(0.95, 1.1, 1.05);
    mesh(box(0.06, 0.03, 0.05), armor, el, 0, -0.15, 0.02); // cuff plate
  }
  const hold = (rig.gun = joint(chest, 0.08, 0.02, 0.2));
  if (gun) hold.add(gun);
  else {
    mesh(box(0.06, 0.08, 0.5), under, hold, 0, 0, 0.08);
    mesh(box(0.04, 0.04, 0.16), accent, hold, 0, 0.05, 0.05);
  }
  // Rest pose: arms forward around the weapon.
  rig.armR.rotation.set(-0.55, 0, 0.12);
  rig.elbowR.rotation.set(-0.9, 0, 0);
  rig.armL.rotation.set(-0.95, 0, -0.35);
  rig.elbowL.rotation.set(-0.6, 0, 0);

  g.userData.rig = rig;
  g.userData.kind = 'colonist';
  g.userData.walk = 0;
  g.userData.moving = 0;

  // Overwatch: a square bracket floating above the head.
  const ow = new THREE.LineSegments(new THREE.EdgesGeometry(box(0.34, 0.02, 0.34)), new THREE.LineBasicMaterial({ color: PAL.walk }));
  ow.name = 'overwatch';
  ow.position.y = 1.4;
  ow.visible = false;
  g.add(ow);
  return g;
}

// ---------------------------------------------------------------- creatures

function sense(parent: THREE.Object3D, x: number, y: number, z: number, r: number) {
  const m = mat(PAL.senseGlow, { rough: 0.3, emissive: PAL.senseGlow, ei: 1.1 });
  return mesh(new THREE.SphereGeometry(r, 10, 8), m, parent, x, y, z);
}

/** Tapered tube along a curve: quills, tails, feelers, roots. */
function tube(parent: THREE.Object3D, pts: THREE.Vector3[], r: number, m: THREE.Material) {
  const curve = new THREE.CatmullRomCurve3(pts);
  const geo = new THREE.TubeGeometry(curve, 10, r, 6);
  // Taper toward the tip.
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  const segs = 10;
  const ring = 7;
  for (let i = 0; i <= segs; i++) {
    const p = curve.getPointAt(i / segs);
    const k = 1 - (i / segs) * 0.85;
    for (let j = 0; j < ring; j++) {
      const idx = i * ring + j;
      v.fromBufferAttribute(pos, idx).sub(p).multiplyScalar(k).add(p);
      pos.setXYZ(idx, v.x, v.y, v.z);
    }
  }
  geo.computeVertexNormals();
  return mesh(geo, m, parent);
}

function grazer(body: THREE.Group, rig: Rig) {
  const skin = mat(PAL.grazer, { rough: 0.5, emissive: 0x2a0818, ei: 0.4 });
  const belly = mat(0xe2a0c0, { rough: 0.6 });
  const dark = mat(0x4a1230, { rough: 0.5 });
  const quill = mat(PAL.thornTip, { rough: 0.35, emissive: PAL.thornTip, ei: 0.25 });
  const torso = (rig.torso = joint(body, 0, 0.48, 0));
  mesh(new THREE.SphereGeometry(0.22, 18, 14), skin, torso, 0, 0, -0.02).scale.set(0.85, 0.78, 1.45);
  mesh(new THREE.SphereGeometry(0.17, 14, 10), belly, torso, 0, -0.08, 0.02).scale.set(0.8, 0.6, 1.4);
  // Dorsal quill fan.
  for (let i = 0; i < 7; i++) {
    const z = 0.18 - i * 0.07;
    const lean = -0.35 - i * 0.06;
    for (const s of [-1, 0, 1]) {
      if (s && i % 2) continue;
      tube(torso, [new THREE.Vector3(s * 0.05, 0.12, z), new THREE.Vector3(s * 0.1, 0.3, z + lean * 0.3), new THREE.Vector3(s * 0.14, 0.42 - i * 0.02, z + lean * 0.5)], 0.022, quill);
    }
  }
  // Neck and head, with the sense organ as a glowing frill.
  const neck = (rig.neck = joint(torso, 0, 0.06, 0.26));
  tube(neck, [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0.12, 0.1), new THREE.Vector3(0, 0.2, 0.2)], 0.075, skin);
  const head = (rig.head = joint(neck, 0, 0.2, 0.2));
  mesh(new THREE.SphereGeometry(0.1, 14, 10), skin, head, 0, 0, 0.03).scale.set(0.85, 0.8, 1.3);
  mesh(new THREE.ConeGeometry(0.05, 0.14, 8), dark, head, 0, -0.03, 0.17, Math.PI / 2, 0, 0);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) sense(head, s * (0.07 + i * 0.025), 0.05 + i * 0.03, 0.02 - i * 0.04, 0.022 - i * 0.004);
  }
  // Four long digitigrade legs.
  for (const [name, x, z] of [['legFL', -0.13, 0.17], ['legFR', 0.13, 0.17], ['legBL', -0.13, -0.2], ['legBR', 0.13, -0.2]] as const) {
    const hip = (rig[name] = joint(torso, x, -0.06, z));
    const back = z < 0;
    mesh(new THREE.SphereGeometry(0.07, 10, 8), skin, hip, 0, -0.02, 0).scale.set(0.8, 1, 1.1);
    limb(hip, 0.045, 0.16, skin).rotation.x = back ? 0.35 : -0.15;
    const knee = (rig[name + 'K'] = joint(hip, 0, -0.2, back ? -0.06 : 0.03));
    knee.rotation.x = back ? -0.7 : 0.35;
    limb(knee, 0.03, 0.18, dark);
    mesh(new THREE.ConeGeometry(0.04, 0.08, 6), dark, knee, 0, -0.26, 0.02, Math.PI, 0, 0);
  }
  const tail = (rig.tail = joint(torso, 0, 0.02, -0.3));
  tube(tail, [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0.05, -0.18), new THREE.Vector3(0, 0.16, -0.32)], 0.045, skin);
}

function rootcrawler(body: THREE.Group, rig: Rig) {
  const shell = mat(PAL.rootcrawler, { rough: 0.4, metal: 0.1 });
  const plate = mat(0xa8763f, { rough: 0.45 });
  const soft = mat(0x5e2c4a, { rough: 0.65, emissive: 0x1e0614, ei: 0.4 });
  const root = mat(0x3f2a1c, { rough: 0.9 });
  const torso = (rig.torso = joint(body, 0, 0.3, 0));
  // Segmented carapace, front to back; each segment can sway.
  const segs: THREE.Object3D[] = [];
  let parent: THREE.Object3D = torso;
  for (let i = 0; i < 5; i++) {
    const r = 0.27 - i * 0.035;
    const seg = joint(parent, 0, i ? -0.015 : 0, i ? -0.22 + i * 0.01 : 0.22);
    mesh(new THREE.SphereGeometry(r, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), i % 2 ? plate : shell, seg, 0, -0.02, 0).scale.set(1.05, 0.85, 0.9);
    mesh(new THREE.SphereGeometry(r * 0.9, 12, 8), soft, seg, 0, -0.06, 0).scale.set(1, 0.5, 0.9);
    // Ridge spines along the top.
    mesh(new THREE.ConeGeometry(0.035, 0.12, 6), plate, seg, 0, r * 0.82, -0.02, -0.4, 0, 0);
    // A pair of legs per segment.
    for (const s of [-1, 1]) {
      const hip = (rig[`leg${i}${s < 0 ? 'L' : 'R'}`] = joint(seg, s * r * 0.85, -0.02, 0));
      hip.rotation.z = s * 0.9;
      limb(hip, 0.028, 0.14, shell);
      const knee = joint(hip, 0, -0.17, 0);
      knee.rotation.z = -s * 1.5;
      limb(knee, 0.022, 0.16, root);
    }
    segs.push(seg);
    parent = seg;
  }
  rig.segs = segs[0];
  segs.forEach((s, i) => (rig[`seg${i}`] = s));
  // Head: mandibles and a sense pit.
  const head = (rig.head = joint(segs[0], 0, 0.02, 0.24));
  mesh(new THREE.SphereGeometry(0.14, 14, 10), shell, head, 0, 0, 0).scale.set(1.1, 0.8, 0.9);
  sense(head, 0, 0.06, 0.1, 0.05);
  for (const s of [-1, 1]) {
    sense(head, s * 0.07, 0.03, 0.09, 0.025);
    const mand = (rig[s < 0 ? 'mandL' : 'mandR'] = joint(head, s * 0.07, -0.05, 0.1));
    tube(mand, [new THREE.Vector3(0, 0, 0), new THREE.Vector3(s * 0.06, -0.01, 0.1), new THREE.Vector3(-s * 0.01, -0.02, 0.17)], 0.025, plate);
  }
  // Roots trailing from the underside: it pulls itself through the ground.
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    tube(segs[4], [new THREE.Vector3(Math.cos(a) * 0.08, -0.08, 0), new THREE.Vector3(Math.cos(a) * 0.16, -0.18, -0.12), new THREE.Vector3(Math.cos(a) * 0.12, -0.26, -0.28)], 0.02, root);
  }
}

export function creatureMesh(k: Creature): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Group();
  body.name = 'body';
  g.add(body);
  const rig: Rig = {};
  if (k.species === 'grazer') grazer(body, rig);
  else rootcrawler(body, rig);
  g.userData.rig = rig;
  g.userData.species = k.species;
  g.userData.seed = (k.id.length * 13 + k.id.charCodeAt(k.id.length - 1)) % 97;
  g.userData.walk = 0;
  g.userData.moving = 0;
  // The mound it leaves while underground.
  const moundMat = mat(PAL.mound, { rough: 1 });
  const mound = new THREE.Group();
  mound.name = 'mound';
  const m = mesh(new THREE.SphereGeometry(0.45, 18, 8, 0, Math.PI * 2, 0, Math.PI / 2), moundMat, mound);
  m.scale.y = 0.35;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    mesh(new THREE.DodecahedronGeometry(0.06 + (i % 3) * 0.02), moundMat, mound, Math.cos(a) * 0.42, 0.03, Math.sin(a) * 0.42);
  }
  mound.visible = false;
  g.add(mound);
  return g;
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
    rig.hips.position.y = 0.5 + Math.abs(Math.cos(w)) * 0.025 * mv;
    rig.spine.rotation.x = 0.12 * mv + breathe - atk * 0.08 + hit * 0.25;
    rig.chest.scale.setScalar(1 + breathe);
    rig.head.rotation.y = Math.sin(time * 0.5 + g.id) * 0.25 * (1 - mv);
    // Aim: raise the weapon to the shoulder; recoil kicks it back at the start.
    const raise = Math.min(1, atk * 2);
    rig.gun.position.set(0.08 - raise * 0.03, 0.02 + raise * 0.1, 0.2 - (atk > 0.85 ? (atk - 0.85) * 0.6 : 0));
    // Shoulders lift and elbows straighten together, so the hands stay on the weapon.
    rig.armR.rotation.x = -0.55 - raise * 0.3;
    rig.armL.rotation.x = -0.95 - raise * 0.35;
    rig.elbowL.rotation.x = -0.6 + raise * 0.55;
    return;
  }
  const t = time * 1.3 + (g.userData.seed as number);
  if (g.userData.species === 'grazer') {
    const legs: [string, number][] = [['legFL', 0], ['legBR', 0], ['legFR', Math.PI], ['legBL', Math.PI]];
    for (const [n, ph] of legs) {
      rig[n].rotation.x = Math.sin(w + ph) * 0.7 * mv;
      rig[n + 'K'].rotation.x = (n.startsWith('legB') ? -0.7 : 0.35) + Math.max(0, Math.cos(w + ph)) * 0.6 * mv;
    }
    rig.torso.position.y = 0.48 + Math.sin(t * 2.2) * 0.012 + Math.abs(Math.sin(w)) * 0.04 * mv;
    rig.torso.rotation.x = 0.08 * mv - atk * 0.25;
    rig.neck.rotation.x = Math.sin(t * 1.7) * 0.12 + atk * 0.7 - hit * 0.4;
    rig.head.rotation.y = Math.sin(t * 0.9) * 0.35 * (1 - mv);
    rig.tail.rotation.y = Math.sin(t * 3 + w) * 0.4;
    rig.torso.scale.y = 1 + Math.sin(t * 3) * 0.03;
  } else {
    for (let i = 0; i < 5; i++) {
      rig[`seg${i}`].rotation.y = Math.sin(t * 1.4 - i * 0.7 + w * 0.5) * (0.06 + 0.1 * mv);
      for (const [side, ph] of [['L', 0], ['R', Math.PI]] as const) {
        const leg = rig[`leg${i}${side}`];
        leg.rotation.x = Math.sin(w * 1.4 + i * 1.1 + ph) * 0.5 * mv + Math.sin(t + i) * 0.05;
      }
    }
    rig.torso.position.y = 0.3 + Math.sin(t * 1.8) * 0.01;
    rig.head.rotation.x = -atk * 0.5 + hit * 0.3;
    const snap = Math.sin(t * 5) * 0.12 + atk * 0.6;
    rig.mandL.rotation.y = snap;
    rig.mandR.rotation.y = -snap;
  }
}
