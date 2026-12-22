// The world's surface: shaded ground, grass, and drifting spores.
// Everything here is decoration. None of it changes what a tile is or does.
import * as THREE from 'three';
import { WORLD_TIME } from './assets';

/** Per-instance surface kinds for the ground shader. */
export const SURFACE = { natural: 0, pad: 1, bed: 2 } as const;

const NOISE = /* glsl */ `
float fhHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float fhNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(fhHash(i), fhHash(i + vec2(1.0, 0.0)), u.x), mix(fhHash(i + vec2(0.0, 1.0)), fhHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fhFbm(vec2 p) { float v = 0.0; float a = 0.5; for (int k = 0; k < 4; k++) { v += a * fhNoise(p); p = p * 2.03 + 7.1; a *= 0.5; } return v; }
`;

/**
 * The ground as one surface: the colours of all tiles as a small picture, one pixel per tile,
 * which the shader reads between the pixels. Neighbouring kinds of ground melt into each other.
 */
export function groundPicture(w: number, h: number, colour: (x: number, y: number) => THREE.Color): THREE.DataTexture {
  const data = new Uint8Array(w * h * 4);
  const c = new THREE.Color();
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const hex = c.copy(colour(x, y)).getHex(THREE.SRGBColorSpace);
      data.set([(hex >> 16) & 255, (hex >> 8) & 255, hex & 255, 255], (y * w + x) * 4);
    }
  const t = new THREE.DataTexture(data, w, h);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/**
 * The tile material: soil, moss, and grit in world space, with no trace of the tiles it is made
 * of. The grid is drawn only where it is needed, by the overlay (where someone can walk, build,
 * or throw). The landing pad keeps its plates: people made it. Tile sides get rock strata.
 */
export function groundMaterial(picture: THREE.DataTexture, w: number, h: number, wet = false): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ roughness: wet ? 0.62 : 0.95, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uGround = { value: picture };
    shader.uniforms.uSize = { value: new THREE.Vector2(w, h) };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aSurface;
        varying vec3 vGroundPos;
        varying vec3 vGroundNormal;
        varying float vSurface;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          mat4 groundM = modelMatrix * instanceMatrix;
        #else
          mat4 groundM = modelMatrix;
        #endif
        vGroundPos = (groundM * vec4(transformed, 1.0)).xyz;
        vGroundNormal = normalize(mat3(groundM) * objectNormal);
        vSurface = aSurface;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vGroundPos;
        varying vec3 vGroundNormal;
        varying float vSurface;
        uniform sampler2D uGround;
        uniform vec2 uSize;
        ${NOISE}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec2 p = vGroundPos.xz;
          float top = step(0.5, vGroundNormal.y);
          vec2 e = abs(fract(p + 0.5) - 0.5);
          float edge = 1.0 - smoothstep(0.0, 0.03, 0.5 - max(e.x, e.y));
          if (vSurface > 0.5 && vSurface < 1.5) {
            // Landing pad: plates, scuffs, and oil stains. Human and tidy.
            float plate = fhHash(floor(p + 0.5));
            float scuff = fhFbm(p * 3.1);
            diffuseColor.rgb *= 0.93 + plate * 0.08 - smoothstep(0.62, 0.8, scuff) * 0.12;
            diffuseColor.rgb *= 1.0 - edge * 0.16 * top;
          } else {
            float big = fhFbm(p * 0.18);
            float mid = fhFbm(p * 0.9 + 3.0);
            float fine = fhNoise(p * 7.0);
            // Read the picture a little off, by a slow noise, so that borders wander like real ones.
            vec2 warp = vec2(fhFbm(p * 1.3 + 11.0), fhFbm(p * 1.3 + 31.0)) - 0.47;
            vec3 soil = texture2D(uGround, (p + 0.5 + warp * 1.1) / uSize).rgb;
            if (top > 0.5) {
              float lum = dot(soil, vec3(0.333));
              // Moss pools in the low folds; bare, paler soil on the rises.
              vec3 moss = vec3(0.56, 0.95, 0.34) * lum * 1.18;
              float mossAmt = smoothstep(0.40, 0.66, mid * 0.55 + big * 0.6) * 0.62 * (1.0 - step(1.5, vSurface));
              vec3 g = mix(soil, moss, mossAmt);
              // A wash of the planet's own violet, very low, in broad patches.
              g = mix(g, vec3(1.12, 0.82, 1.02) * lum, smoothstep(0.55, 0.8, fhFbm(p * 0.13 + 40.0)) * 0.5);
              g *= 0.80 + big * 0.30 + mid * 0.12 + fine * 0.07;
              // Grit: small pale specks, and darker crumbs.
              float grit = fhNoise(p * 13.0 + warp * 6.0);
              g *= 1.0 + smoothstep(0.86, 0.94, grit) * 0.2 - smoothstep(0.14, 0.06, grit) * 0.16;
              diffuseColor.rgb = g;
            } else {
              // Exposed sides: rock strata.
              float strata = fhNoise(vec2((p.x + p.y) * 0.6, vGroundPos.y * 5.0));
              vec3 stone = mix(soil, vec3(0.20, 0.15, 0.12), 0.5);
              diffuseColor.rgb = stone * (0.62 + strata * 0.5) * (0.75 + 0.35 * fract(vGroundPos.y / 0.55 + 0.02));
            }
          }
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'fhGround2';
  return mat;
}

/** Blades of grass in tufts, swaying in the wind. One instance is one tuft. */
export function grassTufts(spots: { x: number; y: number; z: number; s: number; r: number }[]): THREE.InstancedMesh | null {
  if (!spots.length) return null;
  const pos: number[] = [];
  const shade: number[] = [];
  const BLADES = 7;
  for (let b = 0; b < BLADES; b++) {
    const a = (b / BLADES) * Math.PI * 2 + b * 0.7;
    const d = 0.04 + ((b * 37) % 7) * 0.012;
    const cx = Math.cos(a) * d;
    const cz = Math.sin(a) * d;
    const h = 0.18 + ((b * 53) % 5) * 0.035;
    const lean = 0.05 + ((b * 29) % 3) * 0.03;
    const w = 0.022;
    const nx = -Math.sin(a) * w;
    const nz = Math.cos(a) * w;
    // A blade: one triangle, wide at the root, leaning outward.
    // Both windings, so each side is front-facing and lit from above (a double-sided
    // material would flip the normal on the back and turn half the blades black).
    const tip = [cx + Math.cos(a) * lean, h, cz + Math.sin(a) * lean];
    pos.push(cx - nx, 0, cz - nz, cx + nx, 0, cz + nz, ...tip);
    pos.push(cx + nx, 0, cz + nz, cx - nx, 0, cz - nz, ...tip);
    shade.push(0.6, 0.6, 1.2, 0.6, 0.6, 1.2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('shade', new THREE.Float32BufferAttribute(shade, 1));
  g.computeVertexNormals();
  // Grass lit from above regardless of blade facing.
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  const mat = new THREE.MeshStandardMaterial({ color: 0x8a9a5a, roughness: 0.9, });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWorldTime = WORLD_TIME;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWorldTime;\nattribute float shade;\nvarying float vShade;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vShade = shade;
        float ph = instanceMatrix[3].x * 0.61 + instanceMatrix[3].z * 0.47;
        float hh = position.y * position.y * 18.0;
        transformed.x += sin(uWorldTime * 1.7 + ph) * 0.05 * hh;
        transformed.z += cos(uWorldTime * 1.3 + ph * 1.4) * 0.035 * hh;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vShade;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vShade;');
  };
  mat.customProgramCacheKey = () => 'fhGrass1';
  const mesh = new THREE.InstancedMesh(g, mat, spots.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const c = new THREE.Color();
  spots.forEach((s, i) => {
    q.setFromAxisAngle(up, s.r * Math.PI * 2);
    m.compose(new THREE.Vector3(s.x, s.y, s.z), q, new THREE.Vector3(s.s, s.s * (0.8 + s.r * 0.5), s.s));
    mesh.setMatrixAt(i, m);
    // Mostly olive; some tufts take the planet's bruise colour.
    c.setHex(s.r < 0.18 ? 0x9a5a7a : s.r < 0.5 ? 0x7f9455 : 0x96a062);
    mesh.setColorAt(i, c);
  });
  mesh.receiveShadow = true;
  mesh.userData.decor = true;
  return mesh;
}

/** Spores that hang and drift over the battlefield. */
export function spores(w: number, h: number, count: number): THREE.Points {
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  let s = 1234567;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = rnd() * w;
    pos[i * 3 + 1] = 0.3 + rnd() * 3.5;
    pos[i * 3 + 2] = rnd() * h;
    seed[i] = rnd();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: WORLD_TIME, uScale: { value: 300 } },
    vertexShader: /* glsl */ `
      uniform float uTime; uniform float uScale;
      attribute float seed; varying float vA; varying float vSeed;
      void main() {
        vec3 p = position;
        float t = uTime * (0.08 + seed * 0.06) + seed * 20.0;
        p.y = 0.3 + mod(p.y + t, 3.8);
        p.x += sin(uTime * 0.3 + seed * 30.0) * 0.6;
        p.z += cos(uTime * 0.25 + seed * 17.0) * 0.6;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = (1.5 + seed * 2.5) * uScale / -mv.z;
        float life = mod(p.y - 0.3, 3.8) / 3.8;
        vA = smoothstep(0.0, 0.15, life) * (1.0 - smoothstep(0.75, 1.0, life)) * (0.5 + 0.5 * sin(uTime * 2.0 + seed * 40.0));
        vSeed = seed;
      }`,
    fragmentShader: /* glsl */ `
      varying float vA; varying float vSeed;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.0, d) * vA * 0.55;
        vec3 c = mix(vec3(0.55, 1.0, 0.9), vec3(1.0, 0.75, 0.9), step(0.7, vSeed));
        gl_FragColor = vec4(c * a, a);
      }`,
  });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 5;
  return pts;
}
