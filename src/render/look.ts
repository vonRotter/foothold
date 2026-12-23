// The world's surface: shaded ground, grass, and drifting spores.
// Everything here is decoration. None of it changes what a tile is or does.
import * as THREE from 'three';
import { WORLD_TIME } from './assets';

/** Per-instance surface kinds for the ground shader. */
export const SURFACE = { natural: 0, pad: 1, bed: 2 } as const;

// The noise is worked out once, into a picture that repeats, and read from there: working it out
// for every pixel of every frame cost more than everything else on the ground together.
// Red, green, and blue each hold a cloudy pattern of their own; alpha holds plain grain.
const NOISE = /* glsl */ `
uniform sampler2D uNoise;
vec4 fhTex(vec2 p) { return texture2D(uNoise, p / 16.0); }
`;
const NOISE_CELLS = 16;
let noise: THREE.DataTexture | null = null;
function noisePicture(): THREE.DataTexture {
  if (noise) return noise;
  const n = 256;
  const hash = (x: number, y: number, k: number) => {
    let h = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263) ^ Math.imul(k + 1, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const value = (x: number, y: number, cells: number, k: number) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const u = (x - ix) ** 2 * (3 - 2 * (x - ix));
    const v = (y - iy) ** 2 * (3 - 2 * (y - iy));
    const at = (a: number, b: number) => hash(a % cells, b % cells, k);
    const top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * u;
    const low = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * u;
    return top + (low - top) * v;
  };
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const px = (x / n) * NOISE_CELLS;
      const py = (y / n) * NOISE_CELLS;
      const o = (y * n + x) * 4;
      for (let ch = 0; ch < 3; ch++) {
        let v = 0;
        for (let q = 0; q < 4; q++) v += 0.5 ** (q + 1) * value(px * 2 ** q, py * 2 ** q, NOISE_CELLS * 2 ** q, ch * 10 + q);
        data[o + ch] = Math.round(v * 255);
      }
      data[o + 3] = Math.round(value(px, py, NOISE_CELLS, 99) * 255);
    }
  noise = new THREE.DataTexture(data, n, n);
  noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
  noise.magFilter = THREE.LinearFilter;
  noise.minFilter = THREE.LinearMipmapNearestFilter;
  noise.generateMipmaps = true;
  noise.needsUpdate = true;
  return noise;
}

/**
 * The ground as one surface: the colours of all tiles as a small picture, one pixel per tile,
 * which the shader reads between the pixels. Neighbouring kinds of ground melt into each other.
 */
export function groundPicture(w: number, h: number, colours: THREE.Color[], from: Int32Array): THREE.DataTexture {
  const packed = colours.map((c) => c.getHex(THREE.SRGBColorSpace));
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < from.length; i++) {
    const hex = packed[from[i]];
    data[i * 4] = (hex >> 16) & 255;
    data[i * 4 + 1] = (hex >> 8) & 255;
    data[i * 4 + 2] = hex & 255;
    data[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, w, h);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** Adds the mist of the far country to a material: it fades to the colour of the fog, not by distance to the eye but by how far out it lies. */
export function misty(shader: { vertexShader: string; fragmentShader: string }) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aMist;\nvarying float vMist;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMist = aMist;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vMist;')
    .replace('#include <fog_fragment>', '#include <fog_fragment>\n#ifdef USE_FOG\n  gl_FragColor = mix(gl_FragColor, vec4(fogColor, 1.0), vMist);\n#endif');
}

/**
 * The tile material: soil, moss, and grit in world space, with no trace of the tiles it is made
 * of. The grid is drawn only where it is needed, by the overlay (where someone can walk, build,
 * or throw). The landing pad keeps its plates: people made it. Tile sides get rock strata.
 * `margin` is how many tiles the picture reaches past the map on every side; `mist` fades the country beyond.
 */
export function groundMaterial(picture: THREE.DataTexture, w: number, h: number, wet = false, low = false, margin = 0, mist = false): THREE.MeshStandardMaterial | THREE.MeshLambertMaterial {
  // Only wet ground shines. Dry ground gets a simpler light, which looks the same and costs far less.
  // Low quality leaves out the grit as well.
  const mat = low || !wet ? new THREE.MeshLambertMaterial() : new THREE.MeshStandardMaterial({ roughness: 0.62, metalness: 0 });
  if (low) mat.defines = { FH_LOW: '' };
  if (mist) mat.defines = { ...mat.defines, FH_BEYOND: '' };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uGround = { value: picture };
    shader.uniforms.uNoise = { value: noisePicture() };
    shader.uniforms.uSize = { value: new THREE.Vector2(w + margin * 2, h + margin * 2) };
    shader.uniforms.uMargin = { value: margin };
    if (mist) misty(shader);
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
        uniform float uMargin;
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
            float plate = fhTex(floor(p + 0.5) * 3.0 + 0.5).a;
            float scuff = fhTex(p * 3.1).r;
            diffuseColor.rgb *= 0.93 + plate * 0.08 - smoothstep(0.62, 0.8, scuff) * 0.12;
            diffuseColor.rgb *= 1.0 - edge * 0.16 * top;
          } else {
            float big = fhTex(p * 0.18).r;
            float mid = fhTex(p * 0.9 + 3.0).g;
            #ifdef FH_LOW
              float fine = 0.5;
            #else
              float fine = fhTex(p * 7.0).a;
            #endif
            // Read the picture a little off, by a slow noise, so that borders wander like real ones.
            vec2 warp = fhTex(p * 1.3 + 11.0).rb - 0.47;
            vec3 soil = texture2D(uGround, (p + 0.5 + uMargin + warp * 1.1) / uSize).rgb;
            if (top > 0.5) {
              float lum = dot(soil, vec3(0.333));
              // Moss pools in the low folds; bare, paler soil on the rises.
              vec3 moss = vec3(0.56, 0.95, 0.34) * lum * 1.18;
              float mossAmt = smoothstep(0.40, 0.66, mid * 0.55 + big * 0.6) * 0.62 * (1.0 - step(1.5, vSurface));
              vec3 g = mix(soil, moss, mossAmt);
              // A wash of the planet's own violet, very low, in broad patches.
              g = mix(g, vec3(1.12, 0.82, 1.02) * lum, smoothstep(0.55, 0.8, fhTex(p * 0.13 + 4.0).b) * 0.5);
              g *= 0.80 + big * 0.30 + mid * 0.12 + fine * 0.07;
              #ifndef FH_LOW
              // Grit: small pale specks, and darker crumbs.
              float grit = fhTex(p * 13.0 + warp * 6.0).a;
              g *= 1.0 + smoothstep(0.86, 0.94, grit) * 0.2 - smoothstep(0.14, 0.06, grit) * 0.16;
              #endif
              #ifdef FH_BEYOND
              // Out of bounds: in shade, with a straight edge, so that the end of the map is plain to see.
              g = mix(vec3(dot(g, vec3(0.333))), g, 0.75) * 0.62;
              #endif
              diffuseColor.rgb = g;
            } else {
              // Exposed sides: rock strata.
              float strata = fhTex(vec2((p.x + p.y) * 0.6, vGroundPos.y * 5.0)).a;
              vec3 stone = mix(soil, vec3(0.20, 0.15, 0.12), 0.5);
              diffuseColor.rgb = stone * (0.62 + strata * 0.5) * (0.75 + 0.35 * fract(vGroundPos.y / 0.55 + 0.02));
            }
          }
        }`,
      );
  };
  mat.customProgramCacheKey = () => `fhGround4${low ? 'low' : wet ? 'wet' : ''}${mist ? 'mist' : ''}`;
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
