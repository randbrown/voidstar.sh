// Death Logo — the extreme death-metal VOIDSTAR logo as real 3D geometry.
//
// The mesh is the art pipeline's traced relief (src/assets/qualia/death-logo/,
// see the README there): every thorn, web strand, drip and orbit loop of the
// logo is a rounded tube in a gently saddle-warped shell ~2 units wide and
// 0.44 deep. The black between the strands is genuinely empty space, so the
// camera can orbit it, sweep across it, or fly into the web. Edge-on it reads
// as a curved shell, not a free-standing sculpture — modes keep the camera
// within about ±70° of the front, except `spin`, which shows the shell on
// purpose.
//
// Geometry ships as quantized VSM1 (death-logo-mesh.js): int16 positions +
// int8 normals upload straight to the GPU, no CPU decode, no GLTFLoader. The
// `live` mesh (VOIDSTAR: 90k tris, 0.9 MB) is the default; `detail` (420k
// tris, 6.6 MB) is fetched only when picked. Parsed meshes are cached at
// module level, so switching away and back doesn't refetch.
//
// Multiple logos: every `<name>-live.vsm` in src/assets/qualia/death-logo/ is
// a logo (discovered at build time — `node scripts/bake-death-logo.mjs <name>
// <live.glb> [<detail.glb>]` is all it takes to add one). The `logo` param
// picks one, auto-phase walks through them, and a swap dissolves the old
// model out and the new one in. A logo is fetched the first time it's shown.
//
// Layers (one draw each):
//   nebula — fullscreen procedural backdrop (fbm dust + stars), drawn first
//   logo   — the mesh: lambert + fresnel rim + emission, depth fog, a light
//            shockwave that runs outward along the strands on each kick, and
//            a subtle vertex deformation along the depth axis
//   orbs   — additive halos on the three electron spheres baked into the mesh;
//            they flare with the highs
//
// Modulation map (declarative):
//   audio.bass      → emission   (strands smoulder with the low end)
//   audio.beatPulse → emission   (kick flash)
//   audio.mids      → deform     (the shell ripples with the band)
//   audio.beatPulse → rotation   (kick shoves the spin)
//   crowd.energy    → deform     (the audience can shake it)
// Inline: beat rising edge → shockwave launch; highs pulse → orb flare;
//   bass → stroke breath (vertex push along normals); pose head → smoothed
//   camera parallax.

import {
  Scene, PerspectiveCamera, Mesh, Points, BufferGeometry, BufferAttribute,
  Int16BufferAttribute, Int8BufferAttribute, ShaderMaterial, PlaneGeometry,
  AdditiveBlending, Color, Vector2, Vector3, Vector4, Group, DoubleSide,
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


// palette → [base, rim, emissive, nebula-a, nebula-b]
const PALETTE_COLORS = {
  bone:   [[0.88, 0.85, 0.80], [0.55, 0.28, 1.00], [0.95, 0.90, 1.00], [0.16, 0.06, 0.30], [0.02, 0.10, 0.22]],
  chrome: [[0.78, 0.82, 0.88], [0.20, 0.85, 1.00], [0.80, 0.95, 1.00], [0.02, 0.12, 0.22], [0.10, 0.04, 0.22]],
  blood:  [[0.55, 0.06, 0.06], [1.00, 0.18, 0.10], [1.00, 0.20, 0.12], [0.24, 0.01, 0.03], [0.08, 0.00, 0.06]],
  void:   [[0.42, 0.30, 0.62], [1.00, 0.30, 0.90], [0.75, 0.45, 1.00], [0.20, 0.02, 0.28], [0.02, 0.02, 0.16]],
  ice:    [[0.80, 0.90, 1.00], [0.45, 0.75, 1.00], [0.70, 0.90, 1.00], [0.02, 0.10, 0.24], [0.06, 0.14, 0.20]],
};

// Survives quale switches: url → Promise<prepared mesh>.
const meshCache = new Map();
// Detail meshes that failed to load this session: use the live mesh instead
// rather than refetching every frame.
const failedDetail = new Set();

function loadMesh(url, orbXY) {
  if (!meshCache.has(url)) {
    const p = fetch(url)
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.arrayBuffer(); })
      .then((buf) => prepareMesh(parseVsm(buf), orbXY));
    p.catch(() => meshCache.delete(url));   // a failed fetch may retry later
    meshCache.set(url, p);
  }
  return meshCache.get(url);
}

// One-time CPU pass per mesh: find each orb's depth (mean z of the vertices
// around its x/y centre), so the halos sit on the warped shell.
function prepareMesh(vsm, orbXY) {
  const { positions, center, halfExtent, vertexCount } = vsm;
  const orbs = orbXY.map(([ox, oy]) => {
    let sum = 0, n = 0;
    for (let v = 0; v < vertexCount; v++) {
      const x = center[0] + (positions[v * 3] / 32767) * halfExtent[0];
      const y = center[1] + (positions[v * 3 + 1] / 32767) * halfExtent[1];
      const dx = x - ox, dy = y - oy;
      if (dx * dx + dy * dy < 0.0016) {
        sum += center[2] + (positions[v * 3 + 2] / 32767) * halfExtent[2];
        n++;
      }
    }
    return [ox, oy, n ? sum / n : center[2]];
  });
  return { ...vsm, orbs };
}

const LOGO_VERT = /* glsl */`
  uniform float uTime;
  uniform float uDeform;
  uniform float uBreath;
  uniform vec3  uCenter;      // VSM dequantization: mesh = pos * half + center
  uniform vec3  uHalf;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying vec3 vLocal;
  void main() {
    // Positions arrive normalized to [-1,1]; restore mesh units here so the
    // modelMatrix is pure rotation (the camera-mode pivot).
    vec3 p = position * uHalf + uCenter;
    vec3 n = normalize(normal);
    vLocal = p;
    // Subtle deformation along the depth axis + stroke breath along normals.
    float wave = sin(uTime * 0.7 + p.x * 3.1 + p.y * 2.3)
               + 0.5 * sin(uTime * 1.3 - p.y * 5.0 + p.x * 1.7);
    p.z += wave * uDeform;
    p += n * uBreath;
    vec4 w = modelMatrix * vec4(p, 1.0);
    vWorld = w.xyz;
    vNormal = normalize(mat3(modelMatrix) * n);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const LOGO_FRAG = /* glsl */`
  precision highp float;
  uniform vec3  uCamPos;
  uniform vec3  uBase;
  uniform vec3  uRim;
  uniform vec3  uEmissive;
  uniform float uEmission;
  uniform vec2  uShock;       // (radius, amplitude)
  uniform vec3  uOrbs[3];
  uniform int   uOrbCount;
  uniform float uOrbGlow;
  uniform vec2  uHighs;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uFade;        // 1 = solid, 0 = fully dissolved (logo swap)
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying vec3 vLocal;
  float hash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float noise3(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash3(i), hash3(i + vec3(1,0,0)), u.x),
                   mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), u.x), u.y),
               mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), u.x),
                   mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), u.x), u.y), u.z);
  }
  void main() {
    // Dissolve: strands burn away in noisy patches, with a glowing edge.
    float dn = 0.0, edge = 0.0;
    if (uFade < 0.999) {
      dn = noise3(vLocal * 9.0) * 0.7 + noise3(vLocal * 31.0) * 0.3;
      if (dn > uFade) discard;
      edge = smoothstep(uFade - 0.08, uFade, dn);
    }
    vec3 n = normalize(vNormal);
    vec3 V = normalize(uCamPos - vWorld);
    if (!gl_FrontFacing) n = -n;
    vec3 L = normalize(vec3(-0.45, 0.7, 0.75));
    float dif = max(dot(n, L), 0.0);
    float spec = pow(max(dot(reflect(-L, n), V), 0.0), 32.0);
    float rim = pow(1.0 - max(dot(n, V), 0.0), 2.5);

    vec3 col = uBase * (0.10 + 0.80 * dif);
    col += spec * (0.45 + uHighs.y * 0.8);
    col += uRim * rim * 0.9;
    col += uEmissive * uEmission * 0.35;

    // Kick shockwave: a bright band running outward through the web.
    float r = length(vLocal.xy);
    float band = exp(-pow((r - uShock.x) / 0.07, 2.0)) * uShock.y;
    col += uRim * band * 1.6 + vec3(band * 0.5);

    // Orb proximity glow on the strands around each electron.
    float og = 0.0;
    for (int i = 0; i < 3; i++) {
      if (i >= uOrbCount) break;
      vec3 d = vLocal - uOrbs[i];
      og += exp(-dot(d, d) * 90.0);
    }
    col += uEmissive * og * uOrbGlow * 0.8;
    col += (uRim * 2.0 + vec3(0.6)) * edge;

    float depth = length(uCamPos - vWorld);
    float fog = smoothstep(uFogNear, uFogFar, depth);
    gl_FragColor = vec4(mix(col, vec3(0.0), fog), 1.0);
  }
`;

const ORB_VERT = /* glsl */`
  uniform float uSize;
  uniform float uViewH;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = uSize * uViewH * projectionMatrix[1][1] / max(0.05, -mv.z);
  }
`;

const ORB_FRAG = /* glsl */`
  precision highp float;
  uniform vec3  uEmissive;
  uniform vec3  uRim;
  uniform float uOrbGlow;
  uniform float uFade;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r2 = dot(d, d) * 4.0;
    if (r2 > 1.0) discard;
    float core = exp(-r2 * 18.0);
    float halo = exp(-r2 * 4.0) * 0.5;
    vec3 col = uEmissive * core + uRim * halo;
    gl_FragColor = vec4(col * uOrbGlow * uFade, 1.0);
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
    col *= smoothstep(1.9, 0.3, rad);
    gl_FragColor = vec4(col * uAmount, 1.0);
  }
`;

function phaseSteps() {
  const looks = [
    { camera: 'orbit', palette: 'bone' },
    { camera: 'sweep', palette: 'chrome' },
    { camera: 'fly',   palette: 'void' },
    { camera: 'orbit', palette: 'blood' },
    { camera: 'hover', palette: 'ice' },
    { camera: 'spin',  palette: 'bone' },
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
    { id: 'camera',   label: 'camera',   type: 'select', options: CAMERAS, default: 'orbit' },
    { id: 'quality',  label: 'mesh',     type: 'select', options: QUALITY, default: 'live' },
    { id: 'palette',  label: 'palette',  type: 'select', options: PALETTES, default: 'bone' },
    { id: 'rotation', label: 'rotation', type: 'range', min: 0, max: 2, step: 0.02, default: 0.5,
      modulators: [
        { source: 'audio.beatPulse', mode: 'mul', amount: 0.40 },
      ] },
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
  // camera/palette pairing, so phases read as chapters.
  autoPhase: { steps: phaseSteps() },

  presets: {
    default: { logo: DEFAULT_LOGO, camera: 'orbit', quality: 'live', palette: 'bone', rotation: 0.5, deform: 0.25, emission: 0.6, nebula: 0.7, poseTrack: true, reactivity: 1.0 },
    chrome:  { camera: 'sweep', palette: 'chrome', rotation: 0.6, deform: 0.15, emission: 0.4, nebula: 0.5 },
    blood:   { camera: 'orbit', palette: 'blood', rotation: 0.35, deform: 0.4, emission: 1.2, nebula: 0.9 },
    into_the_web: { camera: 'fly', palette: 'void', rotation: 0.4, deform: 0.2, emission: 0.8, nebula: 1.0 },
    monolith: { camera: 'hover', palette: 'bone', rotation: 0.2, deform: 0.05, emission: 0.3, nebula: 0.0 },
  },

  create(canvas, { renderer }) {
    const scene = new Scene();
    const camera = new PerspectiveCamera(40, canvas.width / Math.max(1, canvas.height), 0.02, 40);
    const pivot = new Group();       // rotated by the camera modes
    scene.add(pivot);

    const pal0 = PALETTE_COLORS.bone;
    const shared = {
      uEmissive: { value: new Color(...pal0[2]) },
      uRim:      { value: new Color(...pal0[1]) },
      uOrbGlow:  { value: 0.6 },
    };

    // ── Nebula backdrop (fullscreen, drawn first, never depth-tested) ──
    const nebulaUniforms = {
      uTime:   { value: 0 },
      uAmount: { value: 0.7 },
      uAspect: { value: new Vector2(1, 1) },
      uShift:  { value: new Vector2() },
      uColA:   { value: new Color(...pal0[3]) },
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
      uTime:     { value: 0 },
      uDeform:   { value: 0 },
      uBreath:   { value: 0 },
      uCamPos:   { value: camera.position },
      uBase:     { value: new Color(...pal0[0]) },
      uRim:      shared.uRim,
      uEmissive: shared.uEmissive,
      uEmission: { value: 0.6 },
      uShock:    { value: new Vector2(0, 0) },
      uOrbs:     { value: [new Vector3(), new Vector3(), new Vector3()] },
      uOrbGlow:  shared.uOrbGlow,
      uHighs:    { value: new Vector2() },
      uFogNear:  { value: 2.5 },
      uFogFar:   { value: 6.0 },
      uFade:     { value: 0 },
      uCenter:   { value: new Vector3() },
      uHalf:     { value: new Vector3(1, 1, 1) },
      uOrbCount: { value: 0 },
      uBands:    { value: new Vector4() },
      uBeat:     { value: new Vector2() },
      uMids:     { value: new Vector2() },
      uRms:      { value: 0 },
    };
    const logoMaterial = new ShaderMaterial({
      uniforms: logoUniforms, vertexShader: LOGO_VERT, fragmentShader: LOGO_FRAG,
      side: DoubleSide,
    });
    let logo = null;            // the Mesh on screen
    let orbs = null;            // its orb halos (Points), or null
    let shownKey = '';          // `${logoId}|${quality}` on screen
    let wantedKey = '';         // what the params ask for
    let pending = null;         // { key, mesh } loaded, waiting for fade-out
    let fade = 0;               // 0..1 — drives uFade
    let disposed = false;

    const orbUniforms = {
      uSize:     { value: 0.16 },
      uViewH:    { value: canvas.height || 1 },
      uEmissive: shared.uEmissive,
      uRim:      shared.uRim,
      uOrbGlow:  shared.uOrbGlow,
      uFade:     logoUniforms.uFade,
    };
    const orbMaterial = new ShaderMaterial({
      uniforms: orbUniforms, vertexShader: ORB_VERT, fragmentShader: ORB_FRAG,
      transparent: true, depthWrite: false, blending: AdditiveBlending,
    });

    function attachMesh(m, key) {
      if (logo) {
        pivot.remove(logo);
        logo.geometry.dispose();
        logo = null;
      }
      if (orbs) {
        pivot.remove(orbs);
        orbs.geometry.dispose();
        orbs = null;
      }
      const g = new BufferGeometry();
      g.setAttribute('position', new Int16BufferAttribute(m.positions, 3, true));
      g.setAttribute('normal', new Int8BufferAttribute(m.normals, 3, true));
      g.setIndex(new BufferAttribute(m.indices, 1));
      logo = new Mesh(g, logoMaterial);
      logo.frustumCulled = false;   // the vertex shader moves it; bounds are stale
      pivot.add(logo);
      logoUniforms.uCenter.value.set(m.center[0], m.center[1], m.center[2]);
      logoUniforms.uHalf.value.set(m.halfExtent[0], m.halfExtent[1], m.halfExtent[2]);
      logoUniforms.uOrbCount.value = m.orbs.length;
      for (let i = 0; i < m.orbs.length; i++) logoUniforms.uOrbs.value[i].set(...m.orbs[i]);
      if (m.orbs.length) {
        const og = new BufferGeometry();
        og.setAttribute('position', new BufferAttribute(new Float32Array(m.orbs.flat()), 3));
        orbs = new Points(og, orbMaterial);
        orbs.frustumCulled = false;
        orbs.renderOrder = 2;
        pivot.add(orbs);
      }
      shownKey = key;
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
      loadMesh(q === 'detail' ? entry.detail : entry.live, entry.orbs).then((m) => {
        if (!disposed && wantedKey === key) pending = { key, mesh: m };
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
    let shockAge = 99;
    let lastBeat = false;
    let poseX = 0, poseY = 0;
    let audioRef = null;
    let aspect = canvas.width / Math.max(1, canvas.height);

    function update(field) {
      const { dt, time, params, channels } = field;
      const audio = scaleAudio(field.audio, params.reactivity);
      audioRef = audio;

      request(params.logo, params.quality);

      // Swap state machine: fade the old model out, attach the new, fade in.
      if (pending && pending.key !== shownKey) {
        fade = logo ? Math.max(0, fade - dt / FADE_SECONDS) : 0;
        if (fade <= 0) { attachMesh(pending.mesh, pending.key); pending = null; }
      } else {
        pending = null;
        if (logo) fade = Math.min(1, fade + dt / FADE_SECONDS);
      }
      logoUniforms.uFade.value = fade;

      // Palette.
      const pal = PALETTE_COLORS[params.palette] || PALETTE_COLORS.bone;
      logoUniforms.uBase.value.setRGB(pal[0][0], pal[0][1], pal[0][2]);
      shared.uRim.value.setRGB(pal[1][0], pal[1][1], pal[1][2]);
      shared.uEmissive.value.setRGB(pal[2][0], pal[2][1], pal[2][2]);
      nebulaUniforms.uColA.value.setRGB(pal[3][0], pal[3][1], pal[3][2]);
      nebulaUniforms.uColB.value.setRGB(pal[4][0], pal[4][1], pal[4][2]);

      // Audio-driven uniforms.
      const bass = audio.bands.bass;
      logoUniforms.uTime.value = time;
      logoUniforms.uDeform.value = params.deform * 0.12;
      logoUniforms.uBreath.value = bass * 0.004;
      logoUniforms.uEmission.value = params.emission;
      shared.uOrbGlow.value = 0.45 + params.emission * 0.3 + audio.highs.pulse * 1.4 + audio.bands.highs * 0.6;
      nebulaUniforms.uTime.value = time;
      nebulaUniforms.uAmount.value = params.nebula;

      // Kick → shockwave launch (rising edge), outward through the web.
      const beat = audio.beat.active;
      if (beat && !lastBeat) shockAge = 0;
      lastBeat = beat;
      shockAge += dt;
      logoUniforms.uShock.value.set(shockAge * 1.7, Math.exp(-shockAge * 2.2) * Math.min(1, params.reactivity));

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
      pivot.rotation.set(0, 0, 0);
      let lookX = 0, lookY = 0, lookZ = 0;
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
          dist = 3.6;
          break;
        case 'hover':
          pivot.rotation.set(0.05 * Math.sin(t * 0.4), 0.12 * Math.sin(t * 0.3), 0);
          dist = 3.6;
          break;
        default: // 'orbit' — slow 3-axis wobble
          pivot.rotation.set(0.25 * Math.sin(t * 0.42), 0.65 * Math.sin(t * 0.66), 0.08 * Math.sin(t * 0.34));
          dist = 3.6;
      }
      camera.position.set(camX + poseX * 0.6, camY - poseY * 0.4, dist);
      camera.lookAt(lookX, lookY, lookZ);
      nebulaUniforms.uShift.value.set(
        pivot.rotation.y * 0.15 + camera.position.x * 0.1,
        -pivot.rotation.x * 0.15 + camera.position.y * 0.1,
      );
      logoUniforms.uFogNear.value = Math.max(0.5, dist - 0.6);
      logoUniforms.uFogFar.value = dist + 3.0;
    }

    function render() {
      if (audioRef) {
        applyAudioUniforms(logoUniforms, audioRef);
        applyAudioUniforms(nebulaUniforms, audioRef);
      }
      renderer.render(scene, camera);
    }

    function resize(w, h) {
      aspect = w / Math.max(1, h);
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      nebulaUniforms.uAspect.value.set(aspect, 1);
      orbUniforms.uViewH.value = h;
      renderer.setSize(w, h, false);
    }

    function dispose() {
      disposed = true;
      // Renderer is core-owned. The parsed mesh arrays stay in meshCache;
      // the GPU buffers, materials and backdrop go with the scene.
      disposeObject3D(scene);
      logo = null; orbs = null;
    }

    return { resize, update, render, dispose };
  },
};
