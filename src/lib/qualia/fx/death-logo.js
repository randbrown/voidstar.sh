// Death Logo — extreme death-metal voidstar logos as real, living 3D geometry.
//
// Each logo is a traced relief mesh (src/assets/qualia/death-logo/, see the
// README there): every thorn, web strand, drip and loop is a rounded tube in a
// gently warped shell ~2 units wide and ~0.5 deep, and the black between the
// strands is empty space, so the camera can orbit it, sweep across it, or fly
// into the web. Edge-on it reads as a curved shell, not a free-standing
// sculpture — the camera modes stay within about ±70° of the front, except
// `spin`, which shows the shell on purpose.
//
// It sits between a static logo and the voidstar_logo quale's live atom:
//   • the model is labelled by region at bake time (lettering / thorn tips /
//     drips, each with a soft 0..1 weight and the root point of its thorn —
//     scripts/death-logo-labels.py), so the vertex shader animates parts
//     without tearing the welded mesh: thorns sprout on the kick, drips
//     stretch and snap back, the lettering throbs on the bass, the web ripples.
//   • three live, thorny 3D orbit rings with electrons trailing plasma.
//     `atom` blends the rings from lying in the logo plane (like the art's
//     loops) to tilted, precessing Bohr orbits; 0 hides them. Where a logo's
//     JSON `cut` removed a baked orb's core, an empty socket ring glows and
//     flares as an electron sweeps past.
//   • `material` skins everything with procedural, UV-free surface shading
//     (rusted iron, bone, chrome, obsidian, wet flesh, or plain smooth): 3D
//     noise in mesh space drives colour, pits/cracks/veins and bump, and the
//     metals reflect a nebula-tinted environment. `smooth` is the cheap
//     fallback.
//
// Geometry ships as quantized VSM1 (death-logo-mesh.js): int16 positions, int8
// normals, u8 region weights and int16 thorn roots upload straight to the GPU,
// no CPU decode, no GLTFLoader. `live` meshes (~90–100k tris, ~1.3 MB) are the
// default; `detail` (~400k tris) is fetched only when picked. Parsed meshes
// are cached at module level.
//
// Multiple logos: every `<name>-live.vsm` in src/assets/qualia/death-logo/ is a
// logo (found at build time; scripts/bake-death-logo.mjs adds one). The `logo`
// param picks one, auto-phase walks through them, and a swap dissolves the old
// model out and the new one in.
//
// Draws: nebula backdrop · logo mesh · orbit rings (one merged mesh) · electron
// heads + plasma trails (one Points) · sockets (one Points).
//
// Modulation map (declarative):
//   audio.bass      → emission   (strands smoulder with the low end)
//   audio.beatPulse → emission   (kick flash)
//   audio.beatPulse → thorns     (kick makes the thorns lunge out)
//   audio.mids      → deform     (the shell ripples with the band)
//   audio.beatPulse → rotation   (kick shoves the spin)
//   crowd.energy    → deform     (the audience can shake it)
// Inline: beat rising edge → shockwave + thorn sprout envelope; bass →
//   lettering throb + stroke breath; highs → electron flare; pose head →
//   smoothed camera parallax.

import {
  Scene, PerspectiveCamera, Mesh, Points, BufferGeometry, BufferAttribute,
  Int16BufferAttribute, Int8BufferAttribute, Uint8BufferAttribute, ShaderMaterial,
  PlaneGeometry, AdditiveBlending, Color, Vector2, Vector3, Vector4, Group, DoubleSide,
} from 'three';
import { applyAudioUniforms, disposeObject3D } from '../three-host.js';
import { scaleAudio } from '../field.js';
import { parseVsm, buildLogoRegistry } from '../death-logo-mesh.js';

const LOGOS = buildLogoRegistry(
  import.meta.glob('../../../assets/qualia/death-logo/*.vsm', { query: '?url', import: 'default', eager: true }),
  import.meta.glob('../../../assets/qualia/death-logo/*.json', { import: 'default', eager: true }),
);
const LOGO_IDS = LOGOS.map((l) => l.id);
const DEFAULT_LOGO = LOGO_IDS.includes('voidstar') ? 'voidstar' : LOGO_IDS[0];
const QUALITY = ['live', 'detail'];
const FADE_SECONDS = 0.7;   // each half of a dissolve swap
const CAMERAS = ['orbit', 'sweep', 'fly', 'spin', 'hover'];
const PALETTES = ['bone', 'chrome', 'blood', 'void', 'ice'];
const MATERIALS = ['iron', 'bone', 'chrome', 'obsidian', 'flesh', 'smooth'];

const RINGS = 3;
const RING_SEGS = 480;      // along each ring
const RING_SIDES = 6;       // around the tube
const TRAIL_PTS = 64;       // per electron (index 0 = the electron itself)
const ELECTRON_SPEED = [0.55, 0.78, 0.4];

// palette → [base (smooth material), rim, emissive, nebula-a, nebula-b]
const PALETTE_COLORS = {
  bone:   [[0.88, 0.85, 0.80], [0.55, 0.28, 1.00], [0.95, 0.90, 1.00], [0.16, 0.06, 0.30], [0.02, 0.10, 0.22]],
  chrome: [[0.78, 0.82, 0.88], [0.20, 0.85, 1.00], [0.80, 0.95, 1.00], [0.02, 0.12, 0.22], [0.10, 0.04, 0.22]],
  blood:  [[0.55, 0.06, 0.06], [1.00, 0.18, 0.10], [1.00, 0.20, 0.12], [0.24, 0.01, 0.03], [0.08, 0.00, 0.06]],
  void:   [[0.42, 0.30, 0.62], [1.00, 0.30, 0.90], [0.75, 0.45, 1.00], [0.20, 0.02, 0.28], [0.02, 0.02, 0.16]],
  ice:    [[0.80, 0.90, 1.00], [0.45, 0.75, 1.00], [0.70, 0.90, 1.00], [0.02, 0.10, 0.24], [0.06, 0.14, 0.20]],
};

// Survives quale switches: url → Promise<parsed mesh>.
const meshCache = new Map();
// Detail meshes that failed to load this session: use the live mesh instead
// rather than refetching every frame.
const failedDetail = new Set();

function loadMesh(url) {
  if (!meshCache.has(url)) {
    const p = fetch(url)
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.arrayBuffer(); })
      .then((buf) => parseVsm(buf));
    p.catch(() => meshCache.delete(url));   // a failed fetch may retry later
    meshCache.set(url, p);
  }
  return meshCache.get(url);
}

// ─── shared fragment shading (logo + rings) ────────────────────────────────
// UV-free procedural materials: 3D value noise in mesh space (vLocal) drives
// albedo, bump and specular. ~6–10 noise evaluations per fragment.
const SHADE_GLSL = /* glsl */`
  uniform vec3  uCamPos;
  uniform vec3  uBase;
  uniform vec3  uRim;
  uniform vec3  uEmissive;
  uniform vec3  uEnvA;
  uniform float uEmission;
  uniform int   uMaterial;    // 0 iron · 1 bone · 2 chrome · 3 obsidian · 4 flesh · 5 smooth
  uniform vec2  uShock;       // (radius, amplitude)
  uniform vec3  uOrbs[3];     // live electron positions (mesh space)
  uniform int   uOrbCount;
  uniform float uOrbGlow;
  uniform vec2  uHighs;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uFade;        // 1 = solid, 0 = dissolved (logo swap)
  uniform float uLetterGlow;

  float hash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float vnoise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash3(i), hash3(i + vec3(1,0,0)), u.x),
                   mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), u.x), u.y),
               mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), u.x),
                   mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), u.x), u.y), u.z);
  }
  float fbm2(vec3 p) { return vnoise(p) * 0.65 + vnoise(p * 2.13 + 5.3) * 0.35; }
  float ridged(vec3 p) { return 1.0 - abs(2.0 * vnoise(p) - 1.0); }
  // Bump: perturb n by the gradient of a noise field (4 evaluations).
  vec3 bump(vec3 n, vec3 p, float freq, float amt) {
    float e = 0.4 / freq;
    float b = vnoise(p * freq);
    vec3 g = vec3(vnoise((p + vec3(e, 0, 0)) * freq), vnoise((p + vec3(0, e, 0)) * freq),
                  vnoise((p + vec3(0, 0, e)) * freq)) - b;
    g /= e * freq;
    g -= n * dot(g, n);
    return normalize(n - g * amt);
  }
  // Environment for reflective materials: the nebula tint plus two lights.
  vec3 envAt(vec3 d) {
    vec3 c = uEnvA * (0.5 + 0.5 * d.y);
    c += uRim * pow(max(dot(d, normalize(vec3(-0.4, 0.6, 0.7))), 0.0), 6.0) * 1.4;
    c += vec3(1.0) * pow(max(dot(d, normalize(vec3(0.6, 0.35, 0.72))), 0.0), 48.0) * 2.5;
    return c;
  }

  vec3 shade(vec3 nIn, vec3 world, vec3 loc, float letter, float tip) {
    vec3 V = normalize(uCamPos - world);
    vec3 n = nIn;
    vec3 L = normalize(vec3(-0.45, 0.7, 0.75));
    vec3 alb = uBase;
    float specPow = 32.0, specAmt = 0.45, env = 0.0, metal = 0.0;
    float rimAmt = 0.9;

    if (uMaterial == 0) {            // rusted iron: pitted metal, rust blooms, worn bright edges
      float rust = smoothstep(0.36, 0.62, fbm2(loc * 11.0) + tip * 0.2);
      float grain = vnoise(loc * 55.0);
      float pit = smoothstep(0.72, 0.9, vnoise(loc * 95.0));
      alb = mix(vec3(0.24, 0.23, 0.24), vec3(0.45, 0.16, 0.05) * (0.55 + 0.8 * grain), rust);
      alb *= 1.0 - pit * 0.6;
      n = bump(n, loc, 95.0, 1.4 + rust * 1.0);
      specPow = mix(40.0, 6.0, rust); specAmt = mix(1.0, 0.06, rust);
      metal = 1.0 - rust; env = 0.35 * (1.0 - rust);
      rimAmt = 0.5;
    } else if (uMaterial == 1) {     // bone: ivory, hairline cracks, grime toward the tips
      float crack = smoothstep(0.92, 0.985, ridged(loc * 22.0));
      float grime = smoothstep(0.35, 0.85, fbm2(loc * 9.0)) * 0.5 + tip * 0.35;
      alb = mix(vec3(0.86, 0.81, 0.68), vec3(0.32, 0.26, 0.18), clamp(grime, 0.0, 0.8));
      alb *= 1.0 - crack * 0.75;
      n = bump(n, loc, 30.0, 0.35);
      specPow = 14.0; specAmt = 0.22;
    } else if (uMaterial == 2) {     // chrome: mirror with fine scratches
      alb = vec3(0.05);
      n = bump(n, loc, 140.0, 0.12);
      specPow = 90.0; specAmt = 1.2; env = 1.0; metal = 1.0;
      rimAmt = 0.4;
    } else if (uMaterial == 3) {     // obsidian: black volcanic glass, conchoidal ripples
      alb = vec3(0.018, 0.014, 0.028);
      n = bump(n, loc, 16.0, 0.3);
      specPow = 140.0; specAmt = 1.4; env = 0.3;
      rimAmt = 0.12;
    } else if (uMaterial == 4) {     // wet flesh: dark meat, purple veins, slick highlight
      float vein = smoothstep(0.9, 0.98, ridged(loc * 9.0 + vec3(0.0, 0.0, vnoise(loc * 4.0))));
      alb = mix(vec3(0.33, 0.03, 0.04), vec3(0.14, 0.02, 0.12), vein);
      alb *= 0.8 + 0.4 * vnoise(loc * 30.0);
      n = bump(n, loc, 25.0, 0.35 + vein * 0.5);
      specPow = 60.0; specAmt = 0.9; env = 0.15;
      rimAmt = 0.35;
    }

    float dif = max(dot(n, L), 0.0);
    vec3 R = reflect(-L, n);
    float spec = pow(max(dot(R, V), 0.0), specPow);
    float fres = pow(1.0 - max(dot(n, V), 0.0), 2.5);

    vec3 col = alb * (0.10 + 0.80 * dif);
    col += mix(vec3(1.0), alb * 4.0 + 0.2, metal * 0.6) * spec * specAmt * (1.0 + uHighs.y * 0.8);
    col += envAt(reflect(-V, n)) * env * mix(1.0, 0.6 + fres, 0.5);
    if (uMaterial == 4) col += vec3(0.55, 0.04, 0.05) * fres * 0.8;   // subsurface-ish rim
    col += uRim * fres * rimAmt * 0.6;
    col += uEmissive * uEmission * 0.15;
    col += uEmissive * letter * uLetterGlow;

    // Kick shockwave: a bright band running outward through the web.
    float r = length(loc.xy);
    float band = exp(-pow((r - uShock.x) / 0.07, 2.0)) * uShock.y;
    col += uRim * band * 1.6 + vec3(band * 0.5);

    // Electron proximity glow on nearby strands.
    float og = 0.0;
    for (int i = 0; i < 3; i++) {
      if (i >= uOrbCount) break;
      vec3 d = loc - uOrbs[i];
      og += exp(-dot(d, d) * 60.0);
    }
    col += uEmissive * og * uOrbGlow * 0.7;

    float fog = smoothstep(uFogNear, uFogFar, length(uCamPos - world));
    return mix(col, vec3(0.0), fog);
  }

  // Dissolve for logo swaps: noisy burn with a glowing edge. Returns edge glow.
  float dissolve(vec3 loc) {
    if (uFade >= 0.999) return 0.0;
    float dn = vnoise(loc * 9.0) * 0.7 + vnoise(loc * 31.0) * 0.3;
    if (dn > uFade) discard;
    return smoothstep(uFade - 0.08, uFade, dn);
  }
`;

const LOGO_VERT = /* glsl */`
  attribute vec4 aAux;        // letter, tip, drip, seed (0..1)
  attribute vec2 aAnchor;     // thorn root, normalized like position.xy
  uniform float uTime;
  uniform float uDeform;
  uniform float uBreath;
  uniform float uSprout;      // thorn lunge (kick envelope × thorns)
  uniform float uThornIdle;   // idle thorn creep amplitude
  uniform float uDrip;        // drip stretch amount
  uniform float uThrob;       // lettering throb (bass)
  uniform vec2  uLetterC;
  uniform vec3  uCenter;      // VSM dequantization: mesh = pos * half + center
  uniform vec3  uHalf;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying vec3 vLocal;
  varying vec2 vRegion;       // letter, tip
  void main() {
    vec3 p = position * uHalf + uCenter;
    vec3 n = normalize(normal);
    vLocal = p;
    float letter = aAux.x, tip = aAux.y, drip = aAux.z, seed = aAux.w;
    vec2 anc = aAnchor * uHalf.xy + uCenter.xy;
    vec2 rel = p.xy - anc;

    // Thorns: lunge outward from their root on the kick, creep when idle.
    float spr = uSprout * (0.6 + 0.8 * seed) + uThornIdle * sin(uTime * 1.6 + seed * 6.2832);
    p.xy += rel * tip * (1.0 - drip) * spr;
    // Drips: stretch down from the root, then snap back (per-thorn phase).
    float cyc = fract(uTime * 0.11 + seed * 3.7);
    float stretch = smoothstep(0.0, 0.86, cyc) * (1.0 - smoothstep(0.86, 0.97, cyc));
    p.xy += rel * drip * uDrip * stretch;
    // Lettering throbs out of the web on the bass.
    p.xy += (p.xy - uLetterC) * letter * uThrob;
    p.z  += letter * uThrob * 1.5;
    // The web (not the lettering) ripples along the depth axis.
    float wave = sin(uTime * 0.7 + p.x * 3.1 + p.y * 2.3)
               + 0.5 * sin(uTime * 1.3 - p.y * 5.0 + p.x * 1.7);
    p.z += wave * uDeform * (1.0 - 0.7 * letter);
    p += n * uBreath;

    vec4 w = modelMatrix * vec4(p, 1.0);
    vWorld = w.xyz;
    vNormal = normalize(mat3(modelMatrix) * n);
    vRegion = vec2(letter, tip);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const LOGO_FRAG = /* glsl */`
  precision highp float;
  ${SHADE_GLSL}
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying vec3 vLocal;
  varying vec2 vRegion;
  void main() {
    float edge = dissolve(vLocal);
    vec3 n = normalize(vNormal);
    if (!gl_FrontFacing) n = -n;
    vec3 col = shade(n, vWorld, vLocal, vRegion.x, vRegion.y);
    col += (uRim * 2.0 + vec3(0.6)) * edge;
    gl_FragColor = vec4(col, 1.0);
  }
`;

// Orbit rings: one merged tube mesh. Each vertex carries (ring, u, θ); the
// shader places it on that ring's ellipse, so precession is uniforms only.
const RING_GLSL = /* glsl */`
  uniform vec3  uRingC;
  uniform vec3  uRingU[3];
  uniform vec3  uRingV[3];
  uniform vec2  uRingAB[3];
  vec3 ringPos(int i, float u) {
    return uRingC + uRingU[i] * (uRingAB[i].x * cos(u)) + uRingV[i] * (uRingAB[i].y * sin(u));
  }
`;

const RING_VERT = /* glsl */`
  attribute vec3 aRing;       // ring index, u (0..2π along), θ (0..2π around)
  uniform float uTubeR;
  uniform float uThornLen;
  uniform float uSprout;
  ${RING_GLSL}
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying vec3 vLocal;
  varying vec2 vRegion;
  void main() {
    int i = int(aRing.x + 0.5);
    float u = aRing.y, th = aRing.z;
    vec3 c = ringPos(i, u);
    vec3 T = normalize(ringPos(i, u + 0.01) - c);
    vec3 W = normalize(cross(uRingU[i], uRingV[i]));
    vec3 N = normalize(cross(T, W));
    vec3 dir = N * cos(th) + W * sin(th);
    // Thorns: sparse spikes, each pointing a different way around the tube.
    float k = u * 22.0 + aRing.x * 1.7;
    float cell = floor(k / 6.2832);
    float aim = 6.2832 * fract(sin(cell * 12.9898 + aRing.x * 4.1) * 43758.5453);
    float spike = pow(max(0.0, sin(k)), 28.0) * pow(max(0.0, cos(th - aim)), 3.0);
    float r = uTubeR * (1.0 + 0.25 * sin(u * 23.0 + aRing.x * 2.0))
            + uThornLen * spike * (1.0 + uSprout * 1.5);
    vec3 p = c + dir * r;
    vLocal = p;
    vec4 w = modelMatrix * vec4(p, 1.0);
    vWorld = w.xyz;
    vNormal = normalize(mat3(modelMatrix) * dir);
    vRegion = vec2(0.0, spike);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

// Electrons (k = 0) and their plasma trails (k > 0), all on the GPU.
const TRAIL_VERT = /* glsl */`
  attribute vec2 aTrail;      // ring index, k (0 = electron … 1 = tail end)
  uniform float uElec[3];
  uniform float uTrailLen;
  uniform float uSize;
  uniform float uViewH;
  uniform float uFlare;
  ${RING_GLSL}
  varying float vK;
  void main() {
    int i = int(aTrail.x + 0.5);
    float k = aTrail.y;
    vec3 p = ringPos(i, uElec[i] - k * uTrailLen);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float s = k < 0.001 ? uSize * (1.0 + uFlare) : uSize * 0.45 * (1.0 - k);
    gl_PointSize = s * uViewH * projectionMatrix[1][1] / max(0.05, -mv.z);
    vK = k;
  }
`;

const TRAIL_FRAG = /* glsl */`
  precision highp float;
  uniform vec3  uEmissive;
  uniform vec3  uRim;
  uniform float uOrbGlow;
  uniform float uFade;
  varying float vK;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r2 = dot(d, d) * 4.0;
    if (r2 > 1.0) discard;
    vec3 col;
    if (vK < 0.001) {
      col = uEmissive * exp(-r2 * 16.0) * 1.6 + uRim * exp(-r2 * 3.5) * 0.6;
    } else {
      float a = (1.0 - vK) * (1.0 - vK);
      col = mix(uRim, uEmissive, 0.3) * exp(-r2 * 5.0) * a * 0.45;
    }
    gl_FragColor = vec4(col * uOrbGlow * uFade, 1.0);
  }
`;

// Electron sockets: where a baked orb's core was cut out, a ring of light
// that flares when an electron sweeps past (and with the highs).
const SOCKET_VERT = /* glsl */`
  attribute float aSock;
  uniform float uSockR[3];
  uniform float uSockHeat[3];
  uniform float uViewH;
  varying float vHeat;
  void main() {
    int i = int(aSock + 0.5);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = uSockR[i] * 3.2 * uViewH * projectionMatrix[1][1] / max(0.05, -mv.z);
    vHeat = uSockHeat[i];
  }
`;

const SOCKET_FRAG = /* glsl */`
  precision highp float;
  uniform vec3  uEmissive;
  uniform vec3  uRim;
  uniform float uFade;
  varying float vHeat;
  void main() {
    float r = length(gl_PointCoord - 0.5) * 3.2;   // 1.0 = socket rim
    if (r > 1.6) discard;
    float ring = exp(-pow((r - 1.0) / 0.18, 2.0));
    float inner = exp(-r * r * 6.0) * 0.35;
    vec3 col = (uRim * ring + uEmissive * inner) * (0.25 + vHeat * 1.6);
    gl_FragColor = vec4(col * uFade, 1.0);
  }
`;

const NEBULA_VERT = /* glsl */`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.9999, 1.0);
  }
`;

const NEBULA_FRAG = /* glsl */`
  precision highp float;
  uniform float uTime;
  uniform float uAmount;
  uniform vec2  uAspect;      // (aspect, 1)
  uniform vec2  uShift;       // camera-driven parallax
  uniform vec3  uColA;
  uniform vec3  uColB;
  uniform vec4  uBands;
  varying vec2 vUv;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x),
               mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 7.1; a *= 0.5; }
    return s;
  }
  void main() {
    if (uAmount <= 0.001) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
    vec2 p = (vUv - 0.5) * uAspect * 2.0 + uShift;
    float ang = atan(p.y, p.x), rad = length(p);
    // Slow galactic swirl: rotate sample space more near the centre.
    float sw = 0.6 / (0.6 + rad) + uTime * 0.015;
    vec2 q = vec2(cos(ang + sw), sin(ang + sw)) * rad;
    float n = fbm(q * 1.6 + uTime * 0.02);
    float m = fbm(q * 3.2 - n * 1.5);
    float dust = smoothstep(0.35, 0.95, n * 0.7 + m * 0.6);
    vec3 col = mix(uColB, uColA, m) * dust * (0.7 + uBands.x * 0.6);
    // Stars: sparse hashed cells, twinkling with the highs.
    vec2 sc = floor(p * 90.0);
    float h = hash(sc);
    float star = step(0.9965, h) * (0.5 + 0.5 * sin(uTime * 2.0 + h * 40.0)) * (0.6 + uBands.z);
    col += vec3(star);
    // Vignette so the logo owns the centre.
    col *= 1.0 - smoothstep(0.3, 1.9, rad);
    gl_FragColor = vec4(col * uAmount, 1.0);
  }
`;

function buildRingGeometry() {
  const vpr = (RING_SEGS + 1) * (RING_SIDES + 1);
  const attr = new Float32Array(RINGS * vpr * 3);
  const pos = new Float32Array(RINGS * vpr * 3);   // placeholder; the shader places vertices
  const idx = [];
  let v = 0;
  for (let r = 0; r < RINGS; r++) {
    const base = v;
    for (let s = 0; s <= RING_SEGS; s++) {
      for (let t = 0; t <= RING_SIDES; t++) {
        attr[v * 3] = r;
        attr[v * 3 + 1] = (s / RING_SEGS) * Math.PI * 2;
        attr[v * 3 + 2] = (t / RING_SIDES) * Math.PI * 2;
        v++;
      }
    }
    for (let s = 0; s < RING_SEGS; s++) {
      for (let t = 0; t < RING_SIDES; t++) {
        const a = base + s * (RING_SIDES + 1) + t;
        const b = a + RING_SIDES + 1;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('aRing', new BufferAttribute(attr, 3));
  g.setIndex(idx);
  return g;
}

function buildTrailGeometry() {
  const n = RINGS * TRAIL_PTS;
  const a = new Float32Array(n * 2);
  for (let r = 0; r < RINGS; r++) {
    for (let k = 0; k < TRAIL_PTS; k++) {
      a[(r * TRAIL_PTS + k) * 2] = r;
      a[(r * TRAIL_PTS + k) * 2 + 1] = k / (TRAIL_PTS - 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('aTrail', new BufferAttribute(a, 2));
  return g;
}

function phaseSteps() {
  const looks = [
    { camera: 'orbit', palette: 'bone',   material: 'iron' },
    { camera: 'sweep', palette: 'chrome', material: 'chrome' },
    { camera: 'fly',   palette: 'void',   material: 'obsidian' },
    { camera: 'orbit', palette: 'blood',  material: 'flesh' },
    { camera: 'hover', palette: 'ice',    material: 'bone' },
    { camera: 'spin',  palette: 'bone',   material: 'iron' },
  ];
  const n = Math.max(looks.length, LOGO_IDS.length);
  const steps = [];
  for (let i = 0; i < n; i++) {
    steps.push({ ...looks[i % looks.length], ...(LOGO_IDS.length > 1 ? { logo: LOGO_IDS[i % LOGO_IDS.length] } : {}) });
  }
  return steps;
}

/** @type {import('../types.js').QFXModule} */
export default {
  id: 'death_logo',
  name: 'Death Logo',
  contextType: 'three',
  maxDpr: 1.25,

  params: [
    { id: 'logo',     label: 'logo',     type: 'select', options: LOGO_IDS, default: DEFAULT_LOGO },
    { id: 'material', label: 'material', type: 'select', options: MATERIALS, default: 'iron' },
    { id: 'camera',   label: 'camera',   type: 'select', options: CAMERAS, default: 'orbit' },
    { id: 'palette',  label: 'palette',  type: 'select', options: PALETTES, default: 'bone' },
    { id: 'quality',  label: 'mesh',     type: 'select', options: QUALITY, default: 'live' },
    { id: 'rotation', label: 'rotation', type: 'range', min: 0, max: 2, step: 0.02, default: 0.5,
      modulators: [
        { source: 'audio.beatPulse', mode: 'mul', amount: 0.40 },
      ] },
    { id: 'atom',     label: 'atom',     type: 'range', min: 0, max: 1, step: 0.01, default: 0.45 },
    { id: 'thorns',   label: 'thorns',   type: 'range', min: 0, max: 1, step: 0.01, default: 0.5,
      modulators: [
        { source: 'audio.beatPulse', mode: 'mul', amount: 0.60 },
      ] },
    { id: 'drips',    label: 'drips',    type: 'range', min: 0, max: 1, step: 0.01, default: 0.5 },
    { id: 'deform',   label: 'deform',   type: 'range', min: 0, max: 1, step: 0.01, default: 0.25,
      modulators: [
        { source: 'audio.mids',   mode: 'mul', amount: 0.80 },
        { source: 'crowd.energy', mode: 'add', amount: 0.40 },
      ] },
    { id: 'emission', label: 'emission', type: 'range', min: 0, max: 3, step: 0.05, default: 0.6,
      modulators: [
        { source: 'audio.bass',      mode: 'mul', amount: 0.80 },
        { source: 'audio.beatPulse', mode: 'mul', amount: 0.60 },
      ] },
    { id: 'nebula',   label: 'nebula',   type: 'range', min: 0, max: 1.5, step: 0.05, default: 0.7 },
    { id: 'poseTrack', label: 'pose tracks', type: 'toggle', default: true },
    { id: 'reactivity', label: 'reactivity', type: 'range', min: 0, max: 2, step: 0.05, default: 1.0 },
  ],

  // Each step moves to the next logo (with one logo, it stays put) and a new
  // camera / palette / material pairing, so phases read as chapters.
  autoPhase: { steps: phaseSteps() },

  presets: {
    default: { logo: DEFAULT_LOGO, material: 'iron', camera: 'orbit', palette: 'bone', quality: 'live', rotation: 0.5, atom: 0.45, thorns: 0.5, drips: 0.5, deform: 0.25, emission: 0.6, nebula: 0.7, poseTrack: true, reactivity: 1.0 },
    chrome:  { material: 'chrome', camera: 'sweep', palette: 'chrome', rotation: 0.6, atom: 0.8, deform: 0.15, emission: 0.4, nebula: 0.5 },
    blood:   { material: 'flesh', camera: 'orbit', palette: 'blood', rotation: 0.35, thorns: 0.8, drips: 0.9, deform: 0.4, emission: 1.0, nebula: 0.9 },
    into_the_web: { material: 'obsidian', camera: 'fly', palette: 'void', rotation: 0.4, atom: 1.0, deform: 0.2, emission: 0.8, nebula: 1.0 },
    relic:   { material: 'bone', camera: 'hover', palette: 'bone', rotation: 0.2, atom: 0.15, thorns: 0.3, drips: 0.3, deform: 0.05, emission: 0.3, nebula: 0.0 },
  },

  create(canvas, { renderer }) {
    const scene = new Scene();
    const camera = new PerspectiveCamera(40, canvas.width / Math.max(1, canvas.height), 0.02, 40);
    const pivot = new Group();       // rotated by the camera modes
    scene.add(pivot);

    const pal0 = PALETTE_COLORS.bone;
    // Uniform objects shared by every material that reads them.
    const U = {
      uTime:       { value: 0 },
      uCamPos:     { value: camera.position },
      uBase:       { value: new Color(...pal0[0]) },
      uRim:        { value: new Color(...pal0[1]) },
      uEmissive:   { value: new Color(...pal0[2]) },
      uEnvA:       { value: new Color(...pal0[3]) },
      uEmission:   { value: 0.6 },
      uMaterial:   { value: 0 },
      uShock:      { value: new Vector2(0, 0) },
      uOrbs:       { value: [new Vector3(), new Vector3(), new Vector3()] },
      uOrbCount:   { value: 0 },
      uOrbGlow:    { value: 0.6 },
      uHighs:      { value: new Vector2() },
      uFogNear:    { value: 2.5 },
      uFogFar:     { value: 6.0 },
      uFade:       { value: 0 },
      uLetterGlow: { value: 0 },
      uSprout:     { value: 0 },
      uRingC:      { value: new Vector3() },
      uRingU:      { value: [new Vector3(1, 0, 0), new Vector3(1, 0, 0), new Vector3(1, 0, 0)] },
      uRingV:      { value: [new Vector3(0, 1, 0), new Vector3(0, 1, 0), new Vector3(0, 1, 0)] },
      uRingAB:     { value: [new Vector2(1, 0.4), new Vector2(1, 0.4), new Vector2(1, 0.4)] },
    };

    // ── Nebula backdrop (fullscreen, drawn first, never depth-tested) ──
    const nebulaUniforms = {
      uTime:   U.uTime,
      uAmount: { value: 0.7 },
      uAspect: { value: new Vector2(1, 1) },
      uShift:  { value: new Vector2() },
      uColA:   U.uEnvA,
      uColB:   { value: new Color(...pal0[4]) },
      uBands:  { value: new Vector4() },
    };
    const nebula = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({
      uniforms: nebulaUniforms, vertexShader: NEBULA_VERT, fragmentShader: NEBULA_FRAG,
      depthTest: false, depthWrite: false,
    }));
    nebula.frustumCulled = false;
    nebula.renderOrder = -1;
    scene.add(nebula);

    // ── Logo mesh (attached once its geometry has loaded) ──
    const logoUniforms = {
      ...U,
      uDeform:    { value: 0 },
      uBreath:    { value: 0 },
      uThornIdle: { value: 0 },
      uDrip:      { value: 0 },
      uThrob:     { value: 0 },
      uLetterC:   { value: new Vector2() },
      uCenter:    { value: new Vector3() },
      uHalf:      { value: new Vector3(1, 1, 1) },
      uBands:     { value: new Vector4() },
      uBeat:      { value: new Vector2() },
      uMids:      { value: new Vector2() },
      uRms:       { value: 0 },
    };
    const logoMaterial = new ShaderMaterial({
      uniforms: logoUniforms, vertexShader: LOGO_VERT, fragmentShader: LOGO_FRAG,
      side: DoubleSide,
    });

    // ── Orbit rings + electrons (geometry is static; uniforms place it) ──
    const ringUniforms = {
      ...U,
      uTubeR:    { value: 0.009 },
      uThornLen: { value: 0.04 },
    };
    const rings = new Mesh(buildRingGeometry(), new ShaderMaterial({
      uniforms: ringUniforms, vertexShader: RING_VERT,
      fragmentShader: LOGO_FRAG,
      side: DoubleSide,
    }));
    rings.frustumCulled = false;
    rings.visible = false;
    pivot.add(rings);

    const trailUniforms = {
      ...U,
      uElec:     { value: [0, 0, 0] },
      uTrailLen: { value: 1.2 },
      uSize:     { value: 0.1 },
      uViewH:    { value: canvas.height || 1 },
      uFlare:    { value: 0 },
    };
    const trails = new Points(buildTrailGeometry(), new ShaderMaterial({
      uniforms: trailUniforms, vertexShader: TRAIL_VERT, fragmentShader: TRAIL_FRAG,
      transparent: true, depthWrite: false, blending: AdditiveBlending,
    }));
    trails.frustumCulled = false;
    trails.renderOrder = 2;
    trails.visible = false;
    pivot.add(trails);

    const socketUniforms = {
      uEmissive: U.uEmissive,
      uRim:      U.uRim,
      uFade:     U.uFade,
      uSockR:    { value: [0, 0, 0] },
      uSockHeat: { value: [0, 0, 0] },
      uViewH:    trailUniforms.uViewH,
    };
    const sockGeo = new BufferGeometry();
    sockGeo.setAttribute('position', new BufferAttribute(new Float32Array(9), 3));
    sockGeo.setAttribute('aSock', new BufferAttribute(new Float32Array([0, 1, 2]), 1));
    sockGeo.setDrawRange(0, 0);
    const sockets = new Points(sockGeo, new ShaderMaterial({
      uniforms: socketUniforms, vertexShader: SOCKET_VERT, fragmentShader: SOCKET_FRAG,
      transparent: true, depthWrite: false, blending: AdditiveBlending,
    }));
    sockets.frustumCulled = false;
    sockets.renderOrder = 1;
    pivot.add(sockets);
    const sockPos = [new Vector3(), new Vector3(), new Vector3()];
    let sockCount = 0;

    let logo = null;            // the Mesh on screen
    let shownKey = '';          // `${logoId}|${quality}` on screen
    let shownEntry = null;      // registry entry on screen
    let wantedKey = '';         // what the params ask for
    let pending = null;         // { key, entry, mesh } loaded, waiting for fade-out
    let fade = 0;               // 0..1 — drives uFade
    let disposed = false;

    function attachMesh(m, key, entry) {
      if (logo) {
        pivot.remove(logo);
        logo.geometry.dispose();
        logo = null;
      }
      const g = new BufferGeometry();
      g.setAttribute('position', new Int16BufferAttribute(m.positions, 3, true));
      g.setAttribute('normal', new Int8BufferAttribute(m.normals, 3, true));
      g.setIndex(new BufferAttribute(m.indices, 1));
      // Region weights: models baked without labels animate as one piece.
      g.setAttribute('aAux', m.aux
        ? new Uint8BufferAttribute(m.aux, 4, true)
        : new Uint8BufferAttribute(new Uint8Array(m.vertexCount * 4), 4, true));
      g.setAttribute('aAnchor', m.anchors
        ? new Int16BufferAttribute(m.anchors, 2, true)
        : new Int16BufferAttribute(new Int16Array(m.vertexCount * 2), 2, true));
      logo = new Mesh(g, logoMaterial);
      logo.frustumCulled = false;   // the vertex shader moves it; bounds are stale
      pivot.add(logo);
      logoUniforms.uCenter.value.set(m.center[0], m.center[1], m.center[2]);
      logoUniforms.uHalf.value.set(m.halfExtent[0], m.halfExtent[1], m.halfExtent[2]);
      // Rings: from the logo's JSON, else a ring around the whole mesh.
      const atom = entry.atom || { center: [m.center[0], m.center[1]], radii: [m.halfExtent[0] * 1.02, m.halfExtent[1] * 0.45] };
      U.uRingC.value.set(atom.center[0], atom.center[1], m.center[2] + 0.04);
      for (let i = 0; i < RINGS; i++) U.uRingAB.value[i].set(atom.radii[0], atom.radii[1]);
      logoUniforms.uLetterC.value.set(atom.center[0], atom.center[1]);
      // Sockets sit on the warped shell: depth = mean z of the rim vertices.
      sockCount = Math.min(3, entry.sockets.length);
      const sp = sockGeo.attributes.position;
      for (let i = 0; i < sockCount; i++) {
        const { x, y, r } = entry.sockets[i];
        let sum = 0, n = 0;
        for (let v = 0; v < m.vertexCount; v++) {
          const vx = m.center[0] + (m.positions[v * 3] / 32767) * m.halfExtent[0];
          const vy = m.center[1] + (m.positions[v * 3 + 1] / 32767) * m.halfExtent[1];
          const d2 = (vx - x) ** 2 + (vy - y) ** 2;
          if (d2 < (r * 1.8) ** 2) { sum += m.center[2] + (m.positions[v * 3 + 2] / 32767) * m.halfExtent[2]; n++; }
        }
        sockPos[i].set(x, y, n ? sum / n : m.center[2]);
        sp.setXYZ(i, x, y, sockPos[i].z);
        socketUniforms.uSockR.value[i] = r;
      }
      sp.needsUpdate = true;
      sockGeo.setDrawRange(0, sockCount);
      shownKey = key;
      shownEntry = entry;
    }

    // Ask for a logo/quality; it swaps in (via the dissolve) once loaded.
    let lastLogoParam = null, lastQualityParam = null;
    function request(logoId, quality) {
      // Per-frame call: bail before any allocation when nothing changed.
      if (logoId === lastLogoParam && quality === lastQualityParam) return;
      lastLogoParam = logoId; lastQualityParam = quality;
      const entry = LOGOS.find((l) => l.id === logoId) || LOGOS.find((l) => l.id === DEFAULT_LOGO);
      if (!entry) return;
      const q = quality === 'detail' && entry.detail && !failedDetail.has(entry.detail) ? 'detail' : 'live';
      const key = `${entry.id}|${q}`;
      if (key === wantedKey) return;
      wantedKey = key;
      loadMesh(q === 'detail' ? entry.detail : entry.live).then((m) => {
        if (!disposed && wantedKey === key) pending = { key, entry, mesh: m };
      }).catch((err) => {
        console.warn(`[death_logo] ${key} failed to load:`, err);
        // Detail failed → fall back to that logo's live mesh.
        if (q === 'detail') {
          failedDetail.add(entry.detail);
          if (!disposed && wantedKey === key) { wantedKey = ''; lastLogoParam = null; }
        }
      });
    }

    // ── Animation state ──
    let phase = 0;              // rotation phase (rotation param integrates it)
    let atomPhase = 0;          // ring precession
    let shockAge = 99;
    let sproutEnv = 0;          // kick envelope for the thorns
    let lastBeat = false;
    let poseX = 0, poseY = 0;
    let audioRef = null;
    const elec = U.uOrbs.value;
    const elecT = [0, 2.1, 4.2];
    const W = new Vector3(0, 0, 1);

    function updateRings(dt, params, audio) {
      const atom = params.atom;
      const on = atom > 0.01 && !!shownEntry;
      rings.visible = on;
      trails.visible = on;
      U.uOrbCount.value = on ? RINGS : 0;
      if (!on) return;
      atomPhase += dt * (0.25 + params.rotation * 0.3);
      const boost = 1 + audio.beat.pulse * 1.5;
      for (let i = 0; i < RINGS; i++) {
        // Flat: three ellipses 60° apart in the logo plane (like the art's
        // loops). Raising `atom` tilts each about its long axis and precesses
        // it, into a 3D Bohr atom.
        const phi = i * (Math.PI / 3) + 0.35 + atom * 0.4 * Math.sin(atomPhase * 0.31 + i * 2.1);
        const tilt = atom * (1.05 + 0.25 * Math.sin(atomPhase * 0.53 + i * 1.7)) * (i % 2 ? -1 : 1);
        const u = U.uRingU.value[i], v = U.uRingV.value[i];
        u.set(Math.cos(phi), Math.sin(phi), 0);
        v.set(-Math.sin(phi), Math.cos(phi), 0).multiplyScalar(Math.cos(tilt)).addScaledVector(W, Math.sin(tilt));
        elecT[i] += dt * ELECTRON_SPEED[i] * boost * (0.6 + atom * 0.8);
        trailUniforms.uElec.value[i] = elecT[i];
        const ab = U.uRingAB.value[i];
        elec[i].copy(U.uRingC.value)
          .addScaledVector(u, ab.x * Math.cos(elecT[i]))
          .addScaledVector(v, ab.y * Math.sin(elecT[i]));
      }
      trailUniforms.uFlare.value = audio.highs.pulse * 1.5;
      trailUniforms.uTrailLen.value = 0.9 + audio.bands.bass * 0.8;
    }

    // Socket glow: highs, plus a flare whenever an electron sweeps close.
    function updateSockets(dt, audio, ringsOn) {
      const heat = socketUniforms.uSockHeat.value;
      for (let i = 0; i < sockCount; i++) {
        let near = 0;
        if (ringsOn) {
          for (let e = 0; e < RINGS; e++) {
            const d = elec[e].distanceTo(sockPos[i]);
            near = Math.max(near, Math.exp(-d * d * 30));
          }
        }
        const target = audio.highs.pulse * 0.6 + audio.bands.highs * 0.3 + near;
        heat[i] += (target - heat[i]) * Math.min(1, dt * 8);
      }
    }

    function update(field) {
      const { dt, time, params, channels } = field;
      const audio = scaleAudio(field.audio, params.reactivity);
      audioRef = audio;

      request(params.logo, params.quality);

      // Swap state machine: fade the old model out, attach the new, fade in.
      if (pending && pending.key !== shownKey) {
        fade = logo ? Math.max(0, fade - dt / FADE_SECONDS) : 0;
        if (fade <= 0) { attachMesh(pending.mesh, pending.key, pending.entry); pending = null; }
      } else {
        pending = null;
        if (logo) fade = Math.min(1, fade + dt / FADE_SECONDS);
      }
      U.uFade.value = fade;

      // Palette + material.
      const pal = PALETTE_COLORS[params.palette] || PALETTE_COLORS.bone;
      U.uBase.value.setRGB(pal[0][0], pal[0][1], pal[0][2]);
      U.uRim.value.setRGB(pal[1][0], pal[1][1], pal[1][2]);
      U.uEmissive.value.setRGB(pal[2][0], pal[2][1], pal[2][2]);
      U.uEnvA.value.setRGB(pal[3][0], pal[3][1], pal[3][2]);
      nebulaUniforms.uColB.value.setRGB(pal[4][0], pal[4][1], pal[4][2]);
      const mi = MATERIALS.indexOf(params.material);
      U.uMaterial.value = mi < 0 ? 0 : mi;

      // Audio-driven uniforms.
      const bass = audio.bands.bass;
      U.uTime.value = time;
      U.uEmission.value = params.emission;
      U.uHighs.value.set(audio.highs.active ? 1 : 0, audio.highs.pulse);
      U.uOrbGlow.value = 0.5 + params.emission * 0.3 + audio.highs.pulse * 1.4 + audio.bands.highs * 0.6;
      logoUniforms.uDeform.value = params.deform * 0.12;
      logoUniforms.uBreath.value = bass * 0.004;
      logoUniforms.uThrob.value = bass * 0.035 * Math.min(1.5, params.reactivity);
      logoUniforms.uDrip.value = params.drips * 0.9;
      logoUniforms.uThornIdle.value = params.thorns * 0.12;
      U.uLetterGlow.value = bass * 0.06 + audio.beat.pulse * 0.08;
      nebulaUniforms.uAmount.value = params.nebula;

      // Kick → shockwave + thorn lunge (rising edge), decaying envelopes.
      const beat = audio.beat.active;
      if (beat && !lastBeat) { shockAge = 0; sproutEnv = 1; }
      lastBeat = beat;
      shockAge += dt;
      sproutEnv *= Math.exp(-dt * 4.5);
      U.uShock.value.set(shockAge * 1.7, Math.exp(-shockAge * 2.2) * Math.min(1, params.reactivity));
      U.uSprout.value = params.thorns * (0.25 + sproutEnv * 0.9);

      updateRings(dt, params, audio);
      updateSockets(dt, audio, rings.visible);

      // Smoothed pose parallax (never snaps on a dropout: target eases to 0).
      let tx = 0, ty = 0;
      if (params.poseTrack) {
        tx = channels?.['pose.head.x'] ?? 0;
        ty = channels?.['pose.head.y'] ?? 0;
      }
      const k = Math.min(1, dt * 2.5);
      poseX += (tx - poseX) * k;
      poseY += (ty - poseY) * k;

      // Camera modes.
      phase += dt * params.rotation;
      const t = phase;
      let dist = 3.6;
      let lookX = 0, lookY = 0;
      let camX = 0, camY = 0;
      switch (params.camera) {
        case 'sweep':
          // Wide side-to-side arcs that show the relief's depth.
          pivot.rotation.set(0.18 * Math.sin(t * 0.37), 1.05 * Math.sin(t * 0.45), 0.05 * Math.sin(t * 0.21));
          dist = 3.5;
          break;
        case 'fly': {
          // Dolly into the web and back out, drifting across it.
          const d = 0.5 - 0.5 * Math.cos(t * 0.35);            // 0 → 1 → 0
          dist = 3.8 - d * 3.3;
          camX = 0.45 * Math.sin(t * 0.23) * d;
          camY = 0.35 * Math.sin(t * 0.31 + 1.0) * d;
          lookX = camX * 0.6; lookY = camY * 0.6;
          pivot.rotation.set(0.12 * Math.sin(t * 0.29), 0.3 * Math.sin(t * 0.19), 0);
          break;
        }
        case 'spin':
          pivot.rotation.set(0.12 * Math.sin(t * 0.3), t * 0.6, 0);
          break;
        case 'hover':
          pivot.rotation.set(0.05 * Math.sin(t * 0.4), 0.12 * Math.sin(t * 0.3), 0);
          break;
        default: // 'orbit' — slow 3-axis wobble
          pivot.rotation.set(0.25 * Math.sin(t * 0.42), 0.65 * Math.sin(t * 0.66), 0.08 * Math.sin(t * 0.34));
      }
      camera.position.set(camX + poseX * 0.6, camY - poseY * 0.4, dist);
      camera.lookAt(lookX, lookY, 0);
      nebulaUniforms.uShift.value.set(
        pivot.rotation.y * 0.15 + camera.position.x * 0.1,
        -pivot.rotation.x * 0.15 + camera.position.y * 0.1,
      );
      U.uFogNear.value = Math.max(0.5, dist - 0.6);
      U.uFogFar.value = dist + 3.0;
    }

    function render() {
      if (audioRef) {
        applyAudioUniforms(logoUniforms, audioRef);
        applyAudioUniforms(nebulaUniforms, audioRef);
      }
      renderer.render(scene, camera);
    }

    function resize(w, h) {
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
      nebulaUniforms.uAspect.value.set(camera.aspect, 1);
      trailUniforms.uViewH.value = h;
      renderer.setSize(w, h, false);
    }

    function dispose() {
      disposed = true;
      // Renderer is core-owned. Parsed mesh arrays stay in meshCache; the GPU
      // buffers, materials, rings and backdrop go with the scene.
      disposeObject3D(scene);
      logo = null;
    }

    return { resize, update, render, dispose };
  },
};
