// The hour and the weather of each mission: light, fog, and what falls or blows through the air.
// Only for the eye. No rule depends on any of it, and every one keeps figures and tiles readable:
// night is blue and bright, not black.
import * as THREE from 'three';
import type { Sky } from '../sim/data';
import { WORLD_TIME } from './assets';

interface Mood {
  sky: number;
  fog: number;
  near: number;
  far: number;
  hemiSky: number;
  hemiGround: number;
  hemi: number;
  sun: number;
  sunPower: number;
  /** Where the sun stands, from the middle of the map. Low suns throw long shadows. */
  from: [number, number, number];
  rim: number;
  rimPower: number;
  exposure: number;
  fall?: 'rain' | 'dust' | 'haze';
  fallAmount?: number;
  /** Lamps on the colony's buildings are lit. */
  lamps?: boolean;
  lightning?: boolean;
}

export const MOODS: Record<Sky, Mood> = {
  morning: { sky: 0xc9b79a, fog: 0xc3b498, near: 42, far: 100, hemiSky: 0xdfe6ee, hemiGround: 0x6a5a40, hemi: 1.15, sun: 0xffdfae, sunPower: 2.7, from: [22, 24, -14], rim: 0x9fc4ff, rimPower: 0.7, exposure: 1.08 },
  rain: { sky: 0x5d6b72, fog: 0x5d6b72, near: 32, far: 82, hemiSky: 0xb9ccd6, hemiGround: 0x3e4438, hemi: 1.75, sun: 0xc8dbe4, sunPower: 1.15, from: [10, 34, -6], rim: 0x9fd0e8, rimPower: 0.8, exposure: 1.02, fall: 'rain', fallAmount: 900, lamps: true },
  night: { sky: 0x141c38, fog: 0x1a2444, near: 34, far: 86, hemiSky: 0x7f9be0, hemiGround: 0x2a2a48, hemi: 1.6, sun: 0xa9c4ff, sunPower: 1.5, from: [-18, 26, -14], rim: 0xffb070, rimPower: 0.55, exposure: 1.12, lamps: true },
  dust: { sky: 0xd08a4e, fog: 0xc98a54, near: 26, far: 78, hemiSky: 0xf6ecde, hemiGround: 0x7a5a44, hemi: 1.35, sun: 0xffd2a0, sunPower: 2.3, from: [-24, 17, 10], rim: 0xffb48a, rimPower: 0.7, exposure: 1.04, fall: 'dust', fallAmount: 700 },
  haze: { sky: 0x7d8a5c, fog: 0x838f62, near: 24, far: 70, hemiSky: 0xe4ecb4, hemiGround: 0x4a4a30, hemi: 1.45, sun: 0xf2f0a0, sunPower: 1.7, from: [14, 26, 12], rim: 0xc09af0, rimPower: 0.8, exposure: 1.04, fall: 'haze', fallAmount: 520 },
  storm: { sky: 0x3c3450, fog: 0x463d5c, near: 34, far: 90, hemiSky: 0xb6a8dc, hemiGround: 0x4a3440, hemi: 1.5, sun: 0xffb48a, sunPower: 1.9, from: [-20, 18, -16], rim: 0x9ab4ff, rimPower: 1.0, exposure: 1.1, fall: 'rain', fallAmount: 620, lamps: true, lightning: true },
};

/** Lights, fog, and weather, switched as one. */
export class SkyBox {
  readonly hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
  readonly sun = new THREE.DirectionalLight(0xffffff, 2);
  readonly rim = new THREE.DirectionalLight(0x9fc4ff, 0.8);
  mood: Mood = MOODS.morning;
  private fall: THREE.Object3D | null = null;
  private flash = 0;
  private nextFlash = 6;

  constructor(private scene: THREE.Scene, private renderer: THREE.WebGLRenderer, private low: boolean) {
    this.scene.background = new THREE.Color();
    this.scene.fog = new THREE.Fog(0, 40, 100);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -34; sc.right = 34; sc.top = 34; sc.bottom = -34; sc.near = 1; sc.far = 110;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.03;
    this.sun.target.position.set(24, 0, 24);
    this.rim.target.position.set(24, 0, 24);
    this.rim.position.set(4, 14, 50);
    scene.add(this.hemi, this.sun, this.sun.target, this.rim, this.rim.target);
  }

  set(name: Sky) {
    const m = (this.mood = MOODS[name]);
    (this.scene.background as THREE.Color).setHex(m.sky);
    const fog = this.scene.fog as THREE.Fog;
    fog.color.setHex(m.fog);
    fog.near = m.near;
    fog.far = m.far;
    this.hemi.color.setHex(m.hemiSky);
    this.hemi.groundColor.setHex(m.hemiGround);
    this.hemi.intensity = m.hemi;
    this.sun.color.setHex(m.sun);
    this.sun.intensity = m.sunPower;
    this.sun.position.set(24 + m.from[0], m.from[1], 24 + m.from[2]);
    this.rim.color.setHex(m.rim);
    this.rim.intensity = m.rimPower;
    this.renderer.toneMappingExposure = m.exposure;
    if (this.fall) {
      this.scene.remove(this.fall);
      const f = this.fall as THREE.Points;
      f.geometry.dispose();
      (f.material as THREE.Material).dispose();
      this.fall = null;
    }
    if (m.fall) {
      this.fall = m.fall === 'rain' ? rain(Math.round((m.fallAmount ?? 0) * (this.low ? 0.25 : 1))) : drift(Math.round((m.fallAmount ?? 0) * (this.low ? 0.2 : 1)), m.fall);
      this.scene.add(this.fall);
    }
    this.flash = 0;
    this.nextFlash = 4;
  }

  /** Once a frame: keep the weather around the camera, and now and then lightning. */
  frame(dt: number, target: THREE.Vector3) {
    if (this.fall) this.fall.position.set(target.x, 0, target.z);
    if (!this.mood.lightning) return;
    this.nextFlash -= dt;
    if (this.nextFlash <= 0) {
      this.nextFlash = 9 + ((WORLD_TIME.value * 7.3) % 8);
      this.flash = 1;
    }
    // One soft swell, not a strobe: slow enough to be safe to look at.
    this.flash = Math.max(0, this.flash - dt * 1.4);
    this.hemi.intensity = this.mood.hemi + Math.sin(this.flash * Math.PI) * 0.7;
  }
}

const SPAN = 44;

/** Slanting streaks of rain around the camera. */
function rain(count: number): THREE.LineSegments {
  const pos = new Float32Array(count * 6);
  const end = new Float32Array(count * 2);
  let s = 99991;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < count; i++) {
    const x = (rnd() - 0.5) * SPAN;
    const y = rnd() * 16;
    const z = (rnd() - 0.5) * SPAN;
    pos.set([x, y, z, x, y, z], i * 6);
    end.set([0, 1], i * 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('end', new THREE.BufferAttribute(end, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: WORLD_TIME },
    vertexShader: /* glsl */ `
      uniform float uTime; attribute float end; varying float vA;
      void main() {
        vec3 p = position;
        p.y = mod(p.y - uTime * 15.0, 16.0);
        p.x += (16.0 - p.y) * 0.16;
        p += vec3(-0.09, 0.55, 0.0) * end;
        vA = 1.0 - end;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `varying float vA; void main() { gl_FragColor = vec4(0.82, 0.9, 1.0, 0.34 * vA); }`,
  });
  const l = new THREE.LineSegments(g, mat);
  l.frustumCulled = false;
  l.renderOrder = 6;
  l.raycast = () => {};
  return l;
}

/** Dust blowing across, or heavy yellow spores hanging in the haze. */
function drift(count: number, kind: 'dust' | 'haze'): THREE.Points {
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  let s = 424243;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < count; i++) {
    pos.set([(rnd() - 0.5) * SPAN, 0.2 + rnd() * 5, (rnd() - 0.5) * SPAN], i * 3);
    seed[i] = rnd();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const dust = kind === 'dust';
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: WORLD_TIME, uCol: { value: new THREE.Color(dust ? 0xffdfae : 0xf6e88a) }, uWind: { value: dust ? 5.5 : 0.5 }, uSize: { value: dust ? 340 : 620 }, uAlpha: { value: dust ? 0.36 : 0.42 } },
    vertexShader: /* glsl */ `
      uniform float uTime; uniform float uWind; uniform float uSize; attribute float seed; varying float vS;
      void main() {
        vec3 p = position;
        p.x = mod(p.x + ${SPAN / 2}.0 + uTime * uWind * (0.6 + seed * 0.8), ${SPAN}.0) - ${SPAN / 2}.0;
        p.y += sin(uTime * (0.6 + seed) + seed * 30.0) * 0.4;
        p.z += sin(uTime * 0.4 + seed * 50.0) * 0.6;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = (0.10 + seed * seed * 0.28) * uSize / -mv.z;
        vS = seed;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uCol; uniform float uAlpha; varying float vS;
      void main() { float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(uCol, smoothstep(0.5, 0.05, d) * uAlpha * (0.35 + vS * 0.65)); }`,
  });
  const p = new THREE.Points(g, mat);
  p.frustumCulled = false;
  p.renderOrder = 6;
  p.raycast = () => {};
  return p;
}
