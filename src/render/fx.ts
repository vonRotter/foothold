// Short-lived effects: muzzle flashes, tracers, sparks and debris, smoke, scorch marks.
// Everything is pooled in one place and cleans up after itself; none of it is waited for, so a
// slow computer never makes the game slower to play, only plainer.
import * as THREE from 'three';

interface Bit {
  m: THREE.Mesh;
  v: THREE.Vector3;
  spin: THREE.Vector3;
  t: number;
  life: number;
  size: number;
  gravity: number;
  floor: number;
  grow: number;
  fade: boolean;
}

const CUBE = new THREE.BoxGeometry(1, 1, 1);
const SHARD = new THREE.TetrahedronGeometry(0.8);
const PUFF = new THREE.IcosahedronGeometry(0.6, 1);
const BEAM = new THREE.CylinderGeometry(0.5, 0.5, 1, 6).rotateX(Math.PI / 2);
const STAR = (() => {
  // A flash: three crossed spikes, seen from any side.
  const g = new THREE.OctahedronGeometry(0.5);
  g.scale(0.5, 0.5, 1.6);
  return g;
})();

export class Effects {
  readonly group = new THREE.Group();
  private bits: Bit[] = [];
  private flashes: { o: THREE.Object3D; t: number; life: number }[] = [];
  private stains: THREE.Mesh[] = [];
  private lamp: THREE.PointLight | null = null;
  private lampT = 0;
  private lampPeak = 0;
  /** Camera nudge: how strong, dying away. The scene adds `offset` to the camera. */
  private shake = 0;
  readonly offset = new THREE.Vector3();
  /** No camera movement for people who asked their system for less motion. */
  private still = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(private low: boolean) {
    if (!low) {
      this.lamp = new THREE.PointLight(0xffc070, 0, 9, 1.6);
      this.group.add(this.lamp);
    }
  }

  nudge(amount: number) {
    if (!this.still) this.shake = Math.min(1, Math.max(this.shake, amount));
  }

  private light(at: THREE.Vector3, color: number, power: number, life = 0.16) {
    if (!this.lamp) return;
    this.lamp.position.copy(at);
    this.lamp.color.setHex(color);
    this.lampPeak = power;
    this.lampT = life;
  }

  /** Muzzle flash, tracer, and (for a hit) what comes off the target. */
  shot(a: THREE.Vector3, b: THREE.Vector3, o: { color: number; heavy: boolean; colony: boolean }) {
    const dir = b.clone().sub(a);
    const len = dir.length();
    dir.normalize();
    const muzzle = a.clone().addScaledVector(dir, 0.55);
    const flash = new THREE.Mesh(STAR, new THREE.MeshBasicMaterial({ color: o.colony ? 0xfff0c0 : 0xff9ad0, transparent: true }));
    flash.position.copy(muzzle);
    flash.lookAt(b);
    flash.scale.setScalar(o.heavy ? 1.0 : 0.65);
    this.group.add(flash);
    this.flashes.push({ o: flash, t: 0, life: 0.1 });
    this.light(muzzle, o.color, o.heavy ? 26 : 15);
    // The tracer: a bright bar that runs the length of the shot, with a thinner trail behind it.
    for (const [w, op, life] of [[o.heavy ? 0.09 : 0.055, 1, 0.13], [o.heavy ? 0.03 : 0.02, 0.6, 0.3]] as const) {
      const beam = new THREE.Mesh(BEAM, new THREE.MeshBasicMaterial({ color: o.color, transparent: true, opacity: op, depthWrite: false }));
      beam.position.copy(muzzle).lerp(b, 0.5);
      beam.lookAt(b);
      beam.scale.set(w, w, Math.max(0.1, len - 0.55));
      this.group.add(beam);
      this.flashes.push({ o: beam, t: 0, life });
    }
    // A spent case, or smoke, at the muzzle.
    if (!this.low) this.burst(muzzle, 2, { color: 0xcfc6b8, geo: PUFF, size: 0.1, speed: 0.4, life: 0.5, gravity: -0.6, grow: 1.6, fade: true });
    if (o.heavy) this.nudge(0.35);
  }

  /** Bits thrown from a point: sparks, plates, splinters, dirt. */
  burst(at: THREE.Vector3, count: number, o: { color: number; color2?: number; size: number; speed: number; life?: number; gravity?: number; floor?: number; grow?: number; fade?: boolean; geo?: THREE.BufferGeometry; up?: number; dir?: THREE.Vector3; spread?: number }) {
    const n = this.low ? Math.ceil(count * 0.4) : count;
    for (let i = 0; i < n; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: o.color2 !== undefined && i % 2 ? o.color2 : o.color, transparent: true });
      const m = new THREE.Mesh(o.geo ?? (i % 3 ? SHARD : CUBE), mat);
      const s = o.size * (0.6 + Math.random() * 0.8);
      const spread = o.spread ?? 0.15;
      m.position.copy(at).add(new THREE.Vector3((Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread));
      m.scale.setScalar(s);
      const a = Math.random() * Math.PI * 2;
      const v = new THREE.Vector3(Math.cos(a), (o.up ?? 0.9) * (0.4 + Math.random()), Math.sin(a)).multiplyScalar(o.speed * (0.4 + Math.random() * 0.8));
      if (o.dir) v.addScaledVector(o.dir, o.speed * 0.9);
      this.group.add(m);
      this.bits.push({ m, v, spin: new THREE.Vector3(Math.random() * 12, Math.random() * 12, Math.random() * 12), t: 0, life: (o.life ?? 0.7) * (0.7 + Math.random() * 0.6), size: s, gravity: o.gravity ?? 9, floor: o.floor ?? 0, grow: o.grow ?? 0, fade: o.fade ?? false });
    }
  }

  /** An explosion or a gout of fire over an area. */
  blast(at: THREE.Vector3, radius: number, fire: boolean) {
    const core = new THREE.Mesh(PUFF, new THREE.MeshBasicMaterial({ color: fire ? 0xffa030 : 0xfff2c8, transparent: true }));
    core.position.copy(at);
    core.scale.setScalar(radius * 1.5);
    this.group.add(core);
    this.flashes.push({ o: core, t: 0, life: 0.16 });
    this.light(at.clone().setY(at.y + 1), fire ? 0xff7a20 : 0xffd890, 60, 0.4);
    const floor = at.y - 0.3;
    this.burst(at, fire ? 22 : 12, { color: fire ? 0xffb030 : 0xffd070, color2: 0xff5a20, geo: PUFF, size: 0.42, speed: radius * (fire ? 1.4 : 2.2), life: fire ? 0.9 : 0.4, gravity: -1.6, grow: 1.2, fade: true, spread: radius });
    this.burst(at, 10, { color: 0x4a443e, geo: PUFF, size: 0.5, speed: radius, life: 1.3, gravity: -1.2, grow: 1.8, fade: true, spread: radius });
    if (!fire) this.burst(at, 18, { color: 0x6a5a44, color2: 0x3e352a, size: 0.13, speed: 5, life: 1, floor });
    this.stain(at.clone().setY(floor + 0.03), radius * 0.9, 0x1a1612, 0.5);
    this.nudge(fire ? 0.3 : 0.9);
  }

  /** A flat mark on the ground. The oldest goes when there are many. */
  stain(at: THREE.Vector3, r: number, color: number, opacity = 0.55) {
    const m = new THREE.Mesh(blob(this.stains.length), new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
    m.position.copy(at);
    m.scale.setScalar(r);
    m.renderOrder = 1;
    this.group.add(m);
    this.stains.push(m);
    if (this.stains.length > (this.low ? 12 : 36)) this.drop(this.stains.shift()!);
  }

  clear() {
    for (const m of this.stains) this.drop(m);
    this.stains = [];
  }

  private drop(o: THREE.Object3D) {
    this.group.remove(o);
    ((o as THREE.Mesh).material as THREE.Material)?.dispose();
  }

  frame(dt: number) {
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.t += dt;
      const k = 1 - f.t / f.life;
      if (k <= 0) {
        this.drop(f.o);
        this.flashes.splice(i, 1);
      } else ((f.o as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = k;
    }
    for (let i = this.bits.length - 1; i >= 0; i--) {
      const b = this.bits[i];
      b.t += dt;
      const k = b.t / b.life;
      if (k >= 1) {
        this.drop(b.m);
        this.bits.splice(i, 1);
        continue;
      }
      b.v.y -= b.gravity * dt;
      if (b.gravity < 0) b.v.multiplyScalar(1 - dt * 2.5);
      b.m.position.addScaledVector(b.v, dt);
      if (b.gravity > 0 && b.m.position.y < b.floor + 0.05) {
        b.m.position.y = b.floor + 0.05;
        b.v.set(b.v.x * 0.5, Math.abs(b.v.y) * 0.35, b.v.z * 0.5);
        b.spin.multiplyScalar(0.5);
      }
      b.m.rotation.x += b.spin.x * dt;
      b.m.rotation.y += b.spin.y * dt;
      b.m.scale.setScalar(b.size * (b.grow ? 1 + k * b.grow : 1 - k * k));
      if (b.fade) (b.m.material as THREE.MeshBasicMaterial).opacity = (1 - k) * 0.8;
    }
    if (this.lamp) {
      this.lampT = Math.max(0, this.lampT - dt);
      this.lamp.intensity = this.lampT > 0 ? this.lampPeak * Math.min(1, this.lampT / 0.16) : 0;
    }
    // A short, damped knock, never more than a third of a tile.
    this.shake = Math.max(0, this.shake - dt * 2.8);
    const s = this.shake * this.shake * 0.32;
    const t = performance.now() / 1000;
    this.offset.set(Math.sin(t * 61) * s, Math.sin(t * 73 + 1) * s * 0.7, Math.sin(t * 53 + 2) * s);
  }
}

const blobs: THREE.BufferGeometry[] = [];
/** An uneven round patch, one of a few shapes. */
function blob(n: number): THREE.BufferGeometry {
  const i = n % 4;
  if (!blobs[i]) {
    const sh = new THREE.Shape();
    for (let a = 0; a <= 18; a++) {
      const th = (a / 18) * Math.PI * 2;
      const r = 0.72 + 0.28 * Math.sin(th * 3 + i * 1.7) * Math.cos(th * 2 + i);
      if (a) sh.lineTo(Math.cos(th) * r, Math.sin(th) * r);
      else sh.moveTo(Math.cos(th) * r, Math.sin(th) * r);
    }
    blobs[i] = new THREE.ShapeGeometry(sh).rotateX(-Math.PI / 2);
  }
  return blobs[i];
}
