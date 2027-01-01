// Cross-fx overlays: pose skeleton + sparks + aura, beat-driven ripples,
// ASCII post-process. Sits in its own Canvas2D layer above the active fx
// canvas, so any fx (Canvas2D or WebGL2) can be composited with these
// effects without per-fx duplication.
//
// Pose visuals are lifted from spectrum-pose:309–353,485–538,949–1054.
// Ripples are lifted from cymatics:1075–1143. ASCII is from
// cymatics:635–689.
//
// `tick(dt, field)` updates state (advance sparks, decay ripples, fire
// new ones on beats). `render()` paints the overlay. Both should run
// after the active fx's render() so the overlay lands on top.

import { createEdgeGL } from './post-edge-gl.js';
import { lmToCanvas } from './video.js';
import { readKnobs, onThemeChange, getTheme } from './theme.js';
import { createMoshPost } from './post-mosh.js';
import { createStitchPost } from './post-stitch.js';
import { createVoxelPost, VOXEL_DEFAULTS } from './post-voxel.js';
import {
  createCrawlerSim, createFeatureGrid, drawCrawler, themeCrawlerStyle,
  CRAWLER_STYLES, CRAWLER_DEFAULTS, CRAWLER_FOLLOW, CRAWLER_PALETTES, CRAWLER_COUNTS,
  CRAWLER_BODIES, CRAWLER_QUANTIZE, CRAWLER_MAX, clamp,
} from './crawler.js';
import {
  EMMONS_COLORS, SHOBUD_RED, SHOBUD_INK, SUITS, SPR, SHAPE_R,
  bakeAtomSprite, bakeSuitSprite,
} from './icon-sprites.js';

// ─── Pose visuals ───────────────────────────────────────────────────────────

// Built from the theme's curated accent set so skeletons stay in-family on
// every skin; under voidstar this reproduces the original hardcoded colors.
// The last entry pairs neutral white with the accent (works on every theme).
let K = readKnobs();

// Under the nightcall theme the skeleton goes cold blue — every person the
// same, a body lit by the same moon — and the red album-art eyes light every
// tracked face automatically. The theme carries the tribute; the overlay's
// nightcall toggle stays independent for the other themes.
//
// `boneGlow`, when a palette carries it, buys a wider additive pass under the
// bones so the figure reads as lit rather than merely drawn. Only nightcall
// declares it; every other palette skips the extra stroke entirely.
const NIGHTCALL_PERSON_PALETTE = [{
  boneA: 'rgba(126,176,255,0.92)', boneB: 'rgba(44,78,158,0.92)',
  spark: [225, 355],
  halo: 'rgba(88,140,235,0.16)', joint: 'rgba(186,214,252,0.95)',
  boneGlow: 'rgba(58,116,230,0.30)',
}];
let nightcallTheme = getTheme() === 'nightcall';

function buildPersonPalette() {
  if (nightcallTheme) return NIGHTCALL_PERSON_PALETTE;
  const { ac } = K;
  const mk = (a, b) => ({
    boneA: a.rgba(0.75), boneB: b.rgba(0.75),
    spark: [Math.round(a.hue), Math.round(b.hue)],
    halo: a.rgba(0.20), joint: a.rgba(0.95),
  });
  const white = { hue: 0, rgba: (al) => `rgba(255,255,255,${al})` };
  return [
    mk(ac.accent, ac.cyan),
    mk(ac.pink,   ac.green),
    mk(ac.amber,  ac.accent),
    mk(ac.green,  ac.pink),
    mk(ac.cyan,   ac.amber),
    { boneA: white.rgba(0.75), boneB: ac.accent.rgba(0.75),
      spark: [0, Math.round(ac.accent.hue)],
      halo: white.rgba(0.18), joint: white.rgba(0.95) },
  ];
}
let PERSON_PALETTE = buildPersonPalette();
onThemeChange(() => {
  K = readKnobs();
  nightcallTheme = getTheme() === 'nightcall';
  PERSON_PALETTE = buildPersonPalette();
});

const LM_WEIGHT = {
  0: 0.6, 1: 0.35, 3: 0.35, 4: 0.35, 6: 0.35,
  11: 1.0, 12: 1.0, 13: 0.9, 14: 0.9, 15: 1.5, 16: 1.5,
  23: 0.8, 24: 0.8, 25: 0.7, 26: 0.7, 27: 0.6, 28: 0.6,
};
const LM_WEIGHT_ENTRIES = Object.entries(LM_WEIGHT).map(([k, w]) => [Number(k), w]);
const LM_WEIGHT_INDICES = LM_WEIGHT_ENTRIES.map(([i]) => i);

// Bass beat → bursts at body core (head + wrists + elbows + shoulders).
const SPARK_EMITTERS       = [0, 15, 16, 13, 14, 11, 12];
// Highs transient → bursts at head + wrists only (extremities).
const SPARK_EMITTERS_HIGHS = [0, 15, 16];

const SKELETON_CONNECTIONS = [
  // Face — outer ── inner ── nose ── inner ── outer  ("-v-" pattern)
  [3, 1], [1, 0], [0, 4], [4, 6],
  // Body
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28],
  [27, 29], [27, 31], [29, 31], [28, 30], [28, 32], [30, 32],
];

// 21-point HandLandmarker topology for the `hands` (finger-skeleton) option:
// wrist 0, then thumb/index/middle/ring/pinky chains MCP→PIP→DIP→TIP, plus
// the palm arc across the knuckles.
const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],           // thumb
  [0, 5], [5, 6], [6, 7], [7, 8],           // index
  [9, 10], [10, 11], [11, 12],              // middle
  [13, 14], [14, 15], [15, 16],             // ring
  [0, 17], [17, 18], [18, 19], [19, 20],    // pinky
  [5, 9], [9, 13], [13, 17],                // palm arc
];
const HAND_TIPS = [4, 8, 12, 16, 20];

// Cheap hue-shift on rgba() strings — used to colour-modulate bones with mids.
const _hueCache = new Map();
function shiftHue(rgbaStr, shift) {
  if (shift === 0) return rgbaStr;
  const key = `${rgbaStr}|${shift}`;
  if (_hueCache.has(key)) return _hueCache.get(key);
  const m = rgbaStr.match(/rgba?\(([^)]+)\)/);
  if (!m) return rgbaStr;
  const [r, g, b, a = '1'] = m[1].split(',').map(s => parseFloat(s.trim()));
  const [h, s, l] = rgbToHsl(r, g, b);
  const out = `hsla(${Math.round((h * 360 + shift) % 360)},${Math.round(s * 100)}%,${Math.round(l * 100)}%,${a})`;
  if (_hueCache.size < 512) _hueCache.set(key, out);
  return out;
}
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h, s; const l = (max + min) / 2;
  if (max === min) { h = s = 0; }
  else {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      default: h = (r - g) / d + 4;
    }
    h /= 6;
  }
  return [h, s, l];
}

export function createOverlay({ getMainCanvas, getStageRect, parent = document.body } = {}) {
  // Overlay canvas — sits above the fx canvas and tracks the same on-screen
  // box (the "stage"). Normally that's the full viewport; in split-screen
  // mode the page hands us a half-viewport rect via getStageRect so the
  // skeleton / sparks / mosh stay pixel-aligned with the fx panel rather
  // than spilling across the camera half. position/size are set in
  // applyDpr() so a stage change re-lays-out the element too.
  // Post canvas — the ascii/mosh/edge passes render here, UNDER the pose
  // canvas (same z-index, earlier in DOM order). They live on their own
  // canvas so the cam walk can transform glitch output and pose overlays
  // independently (walks vs pinned, see cam-walk.js). display:none while no
  // post is active keeps the extra compositor layer free in the common case.
  const postCanvas = document.createElement('canvas');
  postCanvas.id = 'qualia-overlay-post';
  postCanvas.style.cssText =
    'position:fixed;left:0;top:0;width:100vw;height:100vh;display:none;' +
    'pointer-events:none;z-index:3;';
  parent.appendChild(postCanvas);
  const postCtx = postCanvas.getContext('2d');

  // Pose canvas (skeleton, sparks, crawler…) sits ABOVE Strudel's draw
  // canvas (#test-canvas, z5: .pianoroll() / .scope() / .punchcard()) so the
  // crawler walks over the pattern's visuals instead of under them. Same
  // z-index as #test-canvas; appended to <body> at runtime, so DOM order puts
  // it on top. The post canvas stays at z3 — a full-frame glitch must not
  // blank out Strudel's output.
  const canvas = document.createElement('canvas');
  canvas.id = 'qualia-overlay';
  canvas.style.cssText =
    'position:fixed;left:0;top:0;width:100vw;height:100vh;display:block;' +
    'pointer-events:none;z-index:5;';
  parent.appendChild(canvas);
  const ctx = canvas.getContext('2d');

  // Baked once: the red falloff behind the nightcall eyes. A steep curve —
  // most of the energy inside the first fifth of the radius — so the eye
  // reads as a hot point bleeding light, not a soft ball.
  //
  // Deliberately red-dominant with only a sliver of white at the very
  // centre. The flare arms are this same sprite stretched long and thin,
  // and anything wider than a sliver smears into a white bar once it's
  // scaled 40:1 — the red has to survive the stretch.
  const eyeGlow = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0.00, 'rgba(255,238,230,1)');
    grad.addColorStop(0.04, 'rgba(255,150,120,0.95)');
    grad.addColorStop(0.13, 'rgba(244,40,50,0.62)');
    grad.addColorStop(0.34, 'rgba(206,6,30,0.24)');
    grad.addColorStop(0.62, 'rgba(170,0,24,0.07)');
    grad.addColorStop(1.00, 'rgba(140,0,20,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    return c;
  })();

  let dprCap = 1.5;
  function applyDpr() {
    const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
    const r = getStageRect?.() ||
      { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    // CSS box first — keeps the overlay glued to the fx panel on screen.
    canvas.style.left   = `${r.left}px`;
    canvas.style.top    = `${r.top}px`;
    canvas.style.width  = `${r.width}px`;
    canvas.style.height = `${r.height}px`;
    // Backing buffer matches the stage in device pixels. lmToCanvas (and the
    // mosh/edge/ascii passes that read the main canvas) work in THIS canvas's
    // pixel space, so a stage-sized buffer keeps everything registered.
    canvas.width  = Math.max(1, Math.floor(r.width  * dpr));
    canvas.height = Math.max(1, Math.floor(r.height * dpr));
    // Post canvas tracks the same box + buffer so the two stay registered.
    postCanvas.style.left   = canvas.style.left;
    postCanvas.style.top    = canvas.style.top;
    postCanvas.style.width  = canvas.style.width;
    postCanvas.style.height = canvas.style.height;
    postCanvas.width  = canvas.width;
    postCanvas.height = canvas.height;
    syncCrawlerTop();
    updateAsciiGrid();
  }
  // Initial applyDpr() is deferred to the bottom of createOverlay so that
  // ASCII_* declarations (used by updateAsciiGrid) have been initialized.
  window.addEventListener('resize', applyDpr);
  window.addEventListener('orientationchange', applyDpr);

  // ── Toggleable visuals ────────────────────────────────────────────────────
  const opts = {
    skeleton: true,
    sparks:   true,
    aura:     true,
    ripples:  true,
    // Finger skeletons from the 21-point HandLandmarker. Off by default:
    // unlike the other layers this one costs a model — page-init arms the
    // hand landmarker (shared with horns 🤘 / wantsHands quales) while on.
    hands:    false,
    nightcall: false,
    ascii:    false,
    mosh:     false,
    edge:     false,
    stitch:   false,
    voxel:    false,
    negative: false,
    // Crawler — the procedural spider that walks over the active quale,
    // following the pointer / a wrist, gripping image features. Not a post
    // (it composites on the pose canvas like sparks) so it stacks with any
    // glitch. Tunables in crawlerConfig below; sim + renderer in crawler.js.
    crawler:  false,
    // Duo sets: a per-player spectrum ring around each performer's skeleton
    // (camera 1 = player a = rig side, camera 2 = player b = vox) and, in
    // dual camera, a spectrum strip along each camera's panel. Off by
    // default; drawn from field.audio.players, so every quale keeps reacting
    // to the summed mix while these show who's playing what.
    duoRings:  false,
    duoStrips: false,
    // Hat glow: a breathing ellipse traced around the tracked hat's brim
    // (field.pose.hat, hat-runtime.js), sparks shed off its rim on the beat
    // and a ripple + spark burst on a tip of the hat. Draws nothing while
    // hat tracking is off or the hat is lost.
    hatGlow:   false,
  };
  // ASCII / data-mosh / edge-detect / stitch / voxel / negative each fully repaint the
  // overlay before sparks + skeleton land on top, so they're mutually
  // exclusive — enabling one disables the others automatically.
  const POST_KEYS = ['ascii', 'mosh', 'edge', 'stitch', 'voxel', 'negative'];
  function setOption(key, val) {
    if (!(key in opts)) return;
    opts[key] = !!val;
    if (POST_KEYS.includes(key) && opts[key]) {
      for (const k of POST_KEYS) if (k !== key) opts[k] = false;
    }
  }
  function getOption(key) { return opts[key]; }

  // ── Spark style — dots (classic) or inlay-icon sprites ────────────────────
  // 'emmons' / 'shobud' swap the arc()-dot renderer for the shared inlay
  // sprites (icon-sprites.js), so the atoms/suits ride on top of ANY active
  // quale via this overlay. Sprites are baked lazily on first use; the
  // emission tuning below (fewer, bigger, longer-lived) lives in
  // emitFromJoints so the pool + renderer stay allocation-free.
  const SPARK_STYLES = ['dots', 'emmons', 'shobud'];
  let sparkStyle = 'dots';
  let iconSprites = null;   // { emmons: canvas[4], shobud: canvas[4] }
  function ensureIconSprites() {
    if (iconSprites) return;
    iconSprites = {
      // Atoms bake WITH electrons — sparks spin the whole sprite instead of
      // animating electrons live (that's the Iconism quale's job).
      emmons: EMMONS_COLORS.map(c => bakeAtomSprite(c, true)),
      // Classic red hearts/diamonds + white clubs/spades: black ink would
      // vanish over dark quales, and the overlay sits above everything.
      shobud: SUITS.map(s => bakeSuitSprite(
        s, s === 'heart' || s === 'diamond' ? SHOBUD_RED : SHOBUD_INK.white, false)),
    };
  }
  function setSparkStyle(style) {
    if (!SPARK_STYLES.includes(style)) return;
    sparkStyle = style;
    if (style !== 'dots') ensureIconSprites();
  }
  function getSparkStyle() { return sparkStyle; }

  // Data-mosh tunables. The pass itself lives in post-mosh.js (WebGL2
  // motion-vector melt); the page exposes these as sliders in a mosh-card.
  const moshConfig = {
    intensity:  0.85,   // global scaler — multiplies melt, glitch, split
    blockSize:  32,     // macroblock size, display px
    smear:      0.55,   // 0..1 — melt: how hard motion drags stale pixels
    glitchRate: 0.30,   // beat-burst block teleports (P-frame confetti)
    colorSplit: 4,      // px offset for the RGB split ghosts
    heal:       0.30,   // 0..1 — how fast still regions re-resolve
    cycle:      8,      // seconds between auto I-frame refreshes (0 = never)
    colorful:   0.65,   // rainbow residue in hard-dragged regions
  };
  function setMoshConfig(partial) {
    for (const [k, v] of Object.entries(partial || {})) {
      if (k in moshConfig && typeof v === 'number') moshConfig[k] = v;
    }
  }
  function getMoshConfig() { return { ...moshConfig }; }

  // Stitch tunables — quantized tile mosaic + word pills (post-stitch.js).
  // palette/words are strings, everything else numeric.
  const stitchConfig = {
    cellSize: 22,          // cell size, device px
    palette:  'theme',     // 'theme' | 'tatreez' | 'mono' — follow the active theme by default
    stitch:   0.35,        // cross-stitch "×" texture amount
    focus:    0.6,         // pose-bbox cell subdivision amount
    wordRate: 0.8,         // word-pill spawn rate scaler (0 = off)
    words: "what it's like, qualia, voidstar, entangle, signal, noise, bloom, static, ghost, no input",
  };
  function setStitchConfig(partial) {
    for (const [k, v] of Object.entries(partial || {})) {
      if (!(k in stitchConfig)) continue;
      const wantString = k === 'palette' || k === 'words';
      if (wantString ? typeof v === 'string' : typeof v === 'number') stitchConfig[k] = v;
    }
  }
  function getStitchConfig() { return { ...stitchConfig }; }

  // Voxel tunables — the frame extruded into lit 3D cubes under a drifting
  // camera (see post-voxel.js VOXEL_DEFAULTS for what each does). All numeric.
  const voxelConfig = { ...VOXEL_DEFAULTS };
  function setVoxelConfig(partial) {
    for (const [k, v] of Object.entries(partial || {})) {
      if (k in voxelConfig && typeof v === 'number' && Number.isFinite(v)) voxelConfig[k] = v;
    }
  }
  function getVoxelConfig() { return { ...voxelConfig }; }

  // Edge-detect post-process tunables. The look is white edges on black —
  // a Sobel filter on the active fx canvas's luminance. `intensity` scales
  // the gradient → output brightness ramp, `threshold` clips dark edges
  // below it, `glow` adds an additive blurred copy, `thickness` widens
  // edges by stamping the buffer at small offsets.
  const edgeConfig = {
    intensity: 1.20,
    threshold: 0.05,
    thickness: 0.40,
    glow:      0.45,
  };
  function setEdgeConfig(partial) {
    for (const [k, v] of Object.entries(partial || {})) {
      if (k in edgeConfig && typeof v === 'number') edgeConfig[k] = v;
    }
  }
  function getEdgeConfig() { return { ...edgeConfig }; }

  // ASCII post-process tunables. `color` picks how each character is tinted:
  // 'mono' (one theme tint, the original look), 'color' (each character
  // takes the colour of the fx pixels under it), 'theme' (each character is
  // coloured by its brightness along the theme's hue arc). `vivid` lifts dim
  // colours toward full brightness while keeping their hue, so a mid-grey
  // cell's '+' stays readable; `cell` is the character height in px.
  const ASCII_COLOR_MODES = ['mono', 'color', 'theme'];
  const asciiConfig = {
    color: 'mono',
    vivid: 0.6,
    cell:  14,
  };
  function setAsciiConfig(partial) {
    for (const [k, v] of Object.entries(partial || {})) {
      if (k === 'color') {
        if (ASCII_COLOR_MODES.includes(v)) asciiConfig.color = v;
      } else if (k in asciiConfig && typeof v === 'number' && Number.isFinite(v)) {
        asciiConfig[k] = k === 'cell' ? Math.max(6, Math.min(48, v))
                       : Math.max(0, Math.min(1, v));
      }
    }
  }
  function getAsciiConfig() { return { ...asciiConfig }; }

  // Crawler tunables (see crawler.js CRAWLER_DEFAULTS for what each does).
  // follow/palette are enums, legs is 6|8, silk boolean, the rest numeric.
  const crawlerConfig = { ...CRAWLER_DEFAULTS };
  function setCrawlerConfig(partial) {
    for (const [k, v] of Object.entries(partial || {})) {
      if (!(k in crawlerConfig)) continue;
      if (k === 'follow')       { if (CRAWLER_FOLLOW.includes(v)) crawlerConfig.follow = v; }
      else if (k === 'palette') { if (CRAWLER_PALETTES.includes(v)) crawlerConfig.palette = v; }
      else if (k === 'count')   { const c = String(v); if (CRAWLER_COUNTS.includes(c)) crawlerConfig.count = c; }
      else if (k === 'body')    { const b = v === 'hole' ? 'void' : v; if (CRAWLER_BODIES.includes(b)) crawlerConfig.body = b; }   // 'hole' (retired) → void
      else if (k === 'quantize') { const q = v === false || v == null ? 'off' : v; if (CRAWLER_QUANTIZE.includes(q)) crawlerConfig.quantize = q; }
      else if (k === 'legs')    { const n = Math.round(+v); if (n >= 4 && n <= 8) crawlerConfig.legs = n; }
      else if (k === 'silk')    { crawlerConfig.silk = !!v; }
      else if (k === 'code')    { crawlerConfig.code = !!v; }
      else if (typeof v === 'number' && Number.isFinite(v)) crawlerConfig[k] = v;
    }
  }
  function getCrawlerConfig() { return { ...crawlerConfig }; }

  // Negative post — a live "lightbox negative" of the whole scene: the frame
  // is inverted so bright marks on dark become dark marks on a soft light
  // field (invert flips lightness; hue-rotate 180 brings hues back, so colours
  // read true rather than complementary). Works on any theme — the post canvas
  // fully replaces the view like the other posts. A light field is laid down
  // first so any transparent regions of the fx canvas read as the lightbox
  // surface instead of letting the raw scene bleed through.
  const NEGATIVE_FIELD = '#e9ebee';
  function renderNegative() {
    const ctx = postCtx;
    const main = getMainCanvas?.();
    if (!main) return;
    const W = canvas.width, H = canvas.height;
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    ctx.fillStyle = NEGATIVE_FIELD;
    ctx.fillRect(0, 0, W, H);
    ctx.filter = 'invert(1) hue-rotate(180deg)';
    try {
      ctx.drawImage(main, 0, 0, W, H);
    } catch {
      ctx.filter = 'none';
      return;
    }
    ctx.filter = 'none';
  }

  // ── Sparks ring buffer ────────────────────────────────────────────────────
  const MAX_SPARKS = 2400;
  const spx   = new Float32Array(MAX_SPARKS);
  const spy   = new Float32Array(MAX_SPARKS);
  const svx   = new Float32Array(MAX_SPARKS);
  const svy   = new Float32Array(MAX_SPARKS);
  const sage  = new Float32Array(MAX_SPARKS);
  const slife = new Float32Array(MAX_SPARKS);
  const shue  = new Float32Array(MAX_SPARKS);
  const ssize = new Float32Array(MAX_SPARKS);
  // Sprite-style extras: rotation angle, spin rate, icon index (0-3).
  // Zero cost in 'dots' mode — filled at emit, only read by the blit path.
  const sang  = new Float32Array(MAX_SPARKS);
  const sspin = new Float32Array(MAX_SPARKS);
  const sicon = new Uint8Array(MAX_SPARKS);
  let sparkCursor = 0;

  function emitSpark(x, y, hue, speed, size, life) {
    const i = sparkCursor;
    sparkCursor = (sparkCursor + 1) % MAX_SPARKS;
    const a = Math.random() * Math.PI * 2;
    const s = speed * (0.4 + Math.random() * 0.9);
    spx[i] = x; spy[i] = y;
    svx[i] = Math.cos(a) * s;
    svy[i] = Math.sin(a) * s - speed * 0.25;
    sage[i] = 0; slife[i] = life;
    shue[i] = hue; ssize[i] = size;
    sang[i] = Math.random() * Math.PI * 2;
    sspin[i] = (0.6 + Math.random() * 1.8) * (Math.random() < 0.5 ? -1 : 1);
    sicon[i] = (Math.random() * 4) | 0;
  }

  function updateSparks(dt) {
    for (let i = 0; i < MAX_SPARKS; i++) {
      if (sage[i] >= slife[i]) continue;
      sage[i] += dt;
      svx[i] *= 0.965;
      svy[i] = svy[i] * 0.965 + 0.04;
      spx[i] += svx[i];
      spy[i] += svy[i];
      sang[i] += sspin[i] * dt;
    }
  }

  function drawSparks() {
    if (sparkStyle !== 'dots' && iconSprites) {
      // Inlay-icon sparks: blit the pre-baked sprite with per-spark
      // rotation + scale. ssize holds the icon radius (set at emit time);
      // source-over keeps the baked palette true instead of additive-washing.
      const sprites = iconSprites[sparkStyle] || iconSprites.emmons;
      for (let i = 0; i < MAX_SPARKS; i++) {
        const life = slife[i];
        if (sage[i] >= life) continue;
        const t = sage[i] / life;
        const r = ssize[i] * (1 - t * 0.25);
        const ds = (r / SHAPE_R) * SPR;
        ctx.globalAlpha = Math.min(t / 0.08, 1) * (1 - t) * 0.95;
        ctx.save();
        ctx.translate(spx[i], spy[i]);
        ctx.rotate(sang[i]);
        ctx.drawImage(sprites[sicon[i]], -ds / 2, -ds / 2, ds, ds);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      return;
    }
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < MAX_SPARKS; i++) {
      const life = slife[i];
      if (sage[i] >= life) continue;
      const t = sage[i] / life;
      const alpha = (1 - t) * 0.9;
      const r = ssize[i] * (1 - t * 0.6);
      ctx.fillStyle = `hsla(${shue[i]},90%,${60 + t * 20}%,${alpha})`;
      ctx.beginPath(); ctx.arc(spx[i], spy[i], r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  // Continuous emission accumulators (key per person+joint for highs sparks).
  const emitAccum = new Map();

  function emitFromJoints(field) {
    if (!opts.sparks) return;
    const audio = field.audio;
    const W = canvas.width, H = canvas.height;
    const audioOn = !!audio.spectrum;
    if (!audioOn) return;

    // Icon sparks (emmons/shobud): dozens on screen, not thousands — cut
    // counts ~10× (continuous emission harder still), size up to inlay
    // scale, slow the burst velocity, and lengthen life so the shapes read.
    // Dot sparks keep the classic tuning (all multipliers 1).
    const icon = sparkStyle !== 'dots';
    const minDim = Math.min(W, H);
    const nMul = icon ? 0.10 : 1;
    const cMul = icon ? 0.025 : 1;
    const vMul = icon ? 0.55 : 1;
    const lMul = icon ? 1.9 : 1;
    const iconSize = () => minDim * (0.016 + Math.random() * 0.022);
    const probRound = (x) => { const f = Math.floor(x); return f + (Math.random() < x - f ? 1 : 0); };

    // Bass beat — body core burst.
    if (audio.beat.active) {
      for (let p = 0; p < field.pose.people.length; p++) {
        const pal = PERSON_PALETTE[p % PERSON_PALETTE.length];
        const [hueA, hueB] = pal.spark;
        const lms = field.pose.people[p].raw;
        for (const idx of SPARK_EMITTERS) {
          const lm = lms[idx];
          if (!lm || lm.visibility < 0.4) continue;
          const [x, y] = lmToCanvas(lm.x, lm.y, W, H);
          const burst = probRound((4 + Math.floor(audio.bands.bass * 10)) * nMul);
          for (let k = 0; k < burst; k++) {
            const hue = (Math.random() < 0.5 ? hueA : hueB) + (Math.random() - 0.5) * 30;
            emitSpark(x, y, hue, (4 + audio.bands.bass * 5) * vMul,
              icon ? iconSize() : 1.4 + Math.random() * 1.5,
              (0.7 + Math.random() * 0.9) * lMul);
          }
        }
      }
    }
    // Highs transient — head + wrists.
    if (audio.highs.active) {
      for (let p = 0; p < field.pose.people.length; p++) {
        const pal = PERSON_PALETTE[p % PERSON_PALETTE.length];
        const [hueA, hueB] = pal.spark;
        const lms = field.pose.people[p].raw;
        for (const idx of SPARK_EMITTERS_HIGHS) {
          const lm = lms[idx];
          if (!lm || lm.visibility < 0.35) continue;
          const [x, y] = lmToCanvas(lm.x, lm.y, W, H);
          const burst = probRound(
            (3 + Math.floor(audio.bands.highs * 10) + Math.floor(audio.highs.pulse * 2)) * nMul);
          for (let k = 0; k < burst; k++) {
            const hue = (Math.random() < 0.5 ? hueA : hueB) + 30 + (Math.random() - 0.5) * 50;
            emitSpark(x, y, hue,
              (2.5 + audio.bands.highs * 4 + audio.highs.pulse * 1.2) * vMul,
              icon ? iconSize() : 1.1 + Math.random() * 1.2,
              (0.55 + Math.random() * 0.7) * lMul);
          }
        }
      }
    }
    // Continuous highs-driven sparks from wrists (main) + head (lighter).
    const rate = audio.bands.highs * 170 * cMul;
    if (rate > 0.5 * cMul) {
      const perSec = rate * field.dt;
      const CONT_EMIT = [[15, 1.0], [16, 1.0], [0, 0.35]];
      for (let p = 0; p < field.pose.people.length; p++) {
        const pal = PERSON_PALETTE[p % PERSON_PALETTE.length];
        const [hueA, hueB] = pal.spark;
        const lms = field.pose.people[p].raw;
        for (const [idx, w] of CONT_EMIT) {
          const lm = lms[idx];
          if (!lm || lm.visibility < 0.4) continue;
          const key = `${p}-h-${idx}`;
          const acc = (emitAccum.get(key) || 0) + perSec * w;
          const n = Math.floor(acc);
          emitAccum.set(key, acc - n);
          if (n <= 0) continue;
          const [x, y] = lmToCanvas(lm.x, lm.y, W, H);
          for (let k = 0; k < n; k++) {
            const hue = (Math.random() < 0.5 ? hueA : hueB) + (Math.random() - 0.5) * 40;
            emitSpark(x, y, hue,
              (2.0 + audio.bands.highs * 3.5) * vMul,
              icon ? iconSize() : 1.1 + Math.random() * 1.3,
              (0.7 + Math.random() * 0.9) * lMul);
          }
        }
      }
    }
  }

  // ── Hat glow (the `hatGlow` option) ──────────────────────────────────────
  // field.pose.hat is in raw frame coords (like hands); its axes are in
  // analysis-grid units (width-normalized, square pixels of a 16:9 grid), so
  // the brim ellipse is built from three mapped points (centre, end of the
  // long axis, end of the short axis) and lmToCanvas handles mirror/rotation.
  const HAT_GRID_ASPECT = 16 / 9;
  const hatGlowState = { alpha: 0, lastTipAt: -Infinity };
  function drawHatGlow(field) {
    if (!opts.hatGlow) return;
    const h = field.pose.hat;
    const dt = Math.min(field.dt || 0.016, 0.05);
    const target = h && h.seen ? 1 : 0;
    hatGlowState.alpha += (target - hatGlowState.alpha) * (1 - Math.exp(-dt * (target ? 6 : 3)));
    if (!h || hatGlowState.alpha < 0.03 || !(h.major > 0)) return;
    const W = canvas.width, H = canvas.height;
    const audio = field.audio;
    const c = Math.cos(h.angle), sn = Math.sin(h.angle);
    const minor = Math.max(h.minor, h.major * 0.25);
    const [cx, cy] = lmToCanvas(h.x, h.y, W, H);
    const [ax, ay] = lmToCanvas(h.x + h.major * c, h.y + h.major * sn * HAT_GRID_ASPECT, W, H);
    const [bx, by] = lmToCanvas(h.x - minor * sn, h.y + minor * c * HAT_GRID_ASPECT, W, H);
    const rx = Math.hypot(ax - cx, ay - cy) * 1.15, ry = Math.hypot(bx - cx, by - cy) * 1.15;
    const rot = Math.atan2(ay - cy, ax - cx);
    const pal = PERSON_PALETTE[0];
    const breathe = 1 + audio.bands.bass * 0.12 + audio.beat.pulse * 0.08;
    ctx.save();
    ctx.globalAlpha = hatGlowState.alpha;
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (const [w, style] of [[10 + audio.bands.mids * 10, pal.boneGlow || pal.halo], [1.6 + audio.beat.pulse * 1.6, pal.boneA]]) {
      ctx.lineWidth = w;
      ctx.strokeStyle = style;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx * breathe, ry * breathe, rot, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
    // Sparks shed off the rim on the beat.
    if (opts.sparks && audio.beat.active && audio.spectrum) {
      const [hueA, hueB] = pal.spark;
      const n = 4 + Math.floor(audio.bands.bass * 8);
      for (let k = 0; k < n; k++) {
        const t = Math.random() * Math.PI * 2;
        const ex = Math.cos(t) * rx, ey = Math.sin(t) * ry;
        const x = cx + ex * Math.cos(rot) - ey * Math.sin(rot);
        const y = cy + ex * Math.sin(rot) + ey * Math.cos(rot);
        emitSpark(x, y, (Math.random() < 0.5 ? hueA : hueB) + (Math.random() - 0.5) * 30,
          3 + audio.bands.bass * 4, 1.2 + Math.random() * 1.4, 0.6 + Math.random() * 0.7);
      }
    }
    // Tip of the hat: one ripple + a spark ring, once per tip.
    if (Number.isFinite(h.tipAt) && h.tipAt !== hatGlowState.lastTipAt) {
      hatGlowState.lastTipAt = h.tipAt;
      const [hueA] = pal.spark;
      spawnRipple(cx, cy, hueA, 1.2);
      for (let k = 0; k < 40; k++) {
        const t = (k / 40) * Math.PI * 2;
        emitSpark(cx + Math.cos(t) * rx, cy + Math.sin(t) * ry, hueA + (Math.random() - 0.5) * 40, 9, 1.6 + Math.random() * 1.6, 0.9 + Math.random() * 0.6);
      }
    }
  }

  // ── Finger skeletons (the `hands` option) ─────────────────────────────────
  // Draws each 21-point HandLandmarker hand in the body-skeleton style.
  // Hand results arrive at ~half the pose rate and RAW (pose.js smooths only
  // the body landmarks), so each hand slot carries its own low-pass in
  // normalized camera space plus an alpha envelope: fade in on fresh data,
  // ghost out on dropout — never snap on a missed detection (house rule).
  // Slots are keyed on the handedness label so a two-hand result can't swap
  // smoothing histories between frames. All state pre-allocated; the render
  // path allocates nothing beyond lmToCanvas's return pairs (house-accepted).
  const handSmooth = [0, 1].map(() => ({
    x: new Float32Array(21), y: new Float32Array(21),
    alpha: 0, lastSeen: -1e9,
  }));
  let lastHandsT = -1;

  function drawHandsOverlay(field) {
    if (!opts.hands) return;
    const now = performance.now();
    const dt = Math.min(field.dt || 0.016, 0.05);

    // Ingest a NEW result once (the same frame.hands repeats across renders).
    const hands = field.pose.hands;
    if (hands && Array.isArray(hands.landmarks) && hands.t !== lastHandsT) {
      // The low-pass advances once per RESULT (up to ~15 fps), not per render
      // frame, so its dt is the result gap — using the render dt here would
      // make the trail length scale with monitor refresh (the exact
      // frame-rate dependence core.js warns about).
      const rdt = lastHandsT < 0 ? 0.13 : Math.min((hands.t - lastHandsT) / 1000, 0.3);
      lastHandsT = hands.t;
      // Hands are RAW camera coords; the body skeleton is pose-scaled about
      // the frame centre. Apply the same transform so fingers stay welded to
      // the wrists when the pose-scale slider is off 1.
      const ps = field.pose.poseScale || 1;
      const pox = field.pose.poseOffsetX || 0, poy = field.pose.poseOffsetY || 0;
      let firstSlot = -1;
      for (let i = 0; i < hands.landmarks.length && i < 2; i++) {
        const lm = hands.landmarks[i];
        if (!lm || lm.length < 21) continue;
        const cat = hands.handedness?.[i]?.[0];
        const label = cat && (cat.categoryName || cat.displayName);
        let slot = label === 'Left' ? 0 : label === 'Right' ? 1
                 : (lm[0].x < 0.5 ? 0 : 1);
        if (slot === firstSlot) slot = 1 - slot;   // duplicate label → other slot
        if (firstSlot < 0) firstSlot = slot;
        const s = handSmooth[slot];
        // Long-stale slot re-seeds outright so a hand re-entering the frame
        // doesn't sail in from its months-old position.
        const seed = now - s.lastSeen > 800;
        const k = seed ? 1 : 1 - Math.exp(-rdt * 12);
        for (let j = 0; j < 21; j++) {
          s.x[j] += (0.5 + (lm[j].x - 0.5) * ps + pox - s.x[j]) * k;
          s.y[j] += (0.5 + (lm[j].y - 0.5) * ps + poy - s.y[j]) * k;
        }
        s.lastSeen = now;
      }
    }

    const W = canvas.width, H = canvas.height;
    const audio = field.audio;
    const people = field.pose.people;
    ctx.save();
    for (let h = 0; h < 2; h++) {
      const s = handSmooth[h];
      // Alpha envelope: quick rise on fresh data, slower ghost-out.
      const target = now - s.lastSeen < 500 ? 1 : 0;
      s.alpha += (target - s.alpha) * (1 - Math.exp(-dt * (target > s.alpha ? 8 : 4)));
      if (s.alpha < 0.03) continue;

      // Palette: follow the nearest tracked person (by wrist distance in
      // camera space) so a two-performer stage keeps hands in-family.
      let pal = PERSON_PALETTE[0];
      let best = Infinity;
      for (let p = 0; p < people.length; p++) {
        const w = people[p].wrists;
        if (!w) continue;
        for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
          const side = sideIdx === 0 ? w.l : w.r;
          if (!side) continue;
          const d = (side.x - s.x[0]) ** 2 + (side.y - s.y[0]) ** 2;
          if (d < best) { best = d; pal = PERSON_PALETTE[p % PERSON_PALETTE.length]; }
        }
      }

      ctx.globalAlpha = s.alpha;
      ctx.globalCompositeOperation = 'source-over';
      ctx.lineCap = 'round';
      // Bones — thinner than the body skeleton; same audio breathing.
      ctx.lineWidth = 1.1 + audio.bands.mids * 1.8 + audio.beat.pulse * 1.0;
      ctx.strokeStyle = pal.boneA;
      ctx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        const [ax, ay] = lmToCanvas(s.x[a], s.y[a], W, H);
        const [bx, by] = lmToCanvas(s.x[b], s.y[b], W, H);
        ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
      }
      ctx.stroke();
      // Knuckle dots + glowing fingertips.
      const pulse = 1 + audio.bands.bass * 1.2 + audio.beat.pulse * 0.6;
      ctx.fillStyle = pal.joint;
      for (let j = 0; j < 21; j++) {
        const [x, y] = lmToCanvas(s.x[j], s.y[j], W, H);
        ctx.beginPath(); ctx.arc(x, y, 1.2, 0, Math.PI * 2); ctx.fill();
      }
      for (const t of HAND_TIPS) {
        const [x, y] = lmToCanvas(s.x[t], s.y[t], W, H);
        ctx.globalCompositeOperation = 'lighter';
        ctx.beginPath(); ctx.arc(x, y, 4.5 * pulse, 0, Math.PI * 2);
        ctx.fillStyle = pal.halo; ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
        ctx.beginPath(); ctx.arc(x, y, 2.0 * pulse, 0, Math.PI * 2);
        ctx.fillStyle = pal.joint; ctx.fill();
      }
    }
    ctx.restore();
  }

  function drawPoseOverlay(field) {
    if (!opts.skeleton && !opts.aura && !opts.nightcall && !nightcallTheme) return;
    const people = field.pose.people;
    if (!people.length) return;
    const W = canvas.width, H = canvas.height;
    const audio = field.audio;
    const audioOn = !!audio.spectrum;
    const lmPos = lm => lmToCanvas(lm.x, lm.y, W, H);

    ctx.save();
    people.forEach((person, pIdx) => {
      const pal  = PERSON_PALETTE[pIdx % PERSON_PALETTE.length];
      const lms  = person.raw;

      // Aura — soft halo around centroid, scaled by bass.
      if (opts.aura && audioOn) {
        let cx = 0, cy = 0, n = 0;
        for (let k = 0; k < LM_WEIGHT_INDICES.length; k++) {
          const lm = lms[LM_WEIGHT_INDICES[k]];
          if (!lm || lm.visibility < 0.35) continue;
          const [x, y] = lmPos(lm);
          cx += x; cy += y; n++;
        }
        if (n > 0) {
          cx /= n; cy /= n;
          const r = 80 + audio.bands.total * 220 + audio.beat.pulse * 80;
          const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
          const baseAlpha = 0.12 + audio.bands.bass * 0.35 + audio.beat.pulse * 0.18;
          g.addColorStop(0, pal.halo.replace(/[\d.]+\)$/, `${baseAlpha})`));
          g.addColorStop(1, pal.halo.replace(/[\d.]+\)$/, '0)'));
          ctx.globalCompositeOperation = 'lighter';
          ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        }
      }

      if (opts.skeleton) {
        ctx.globalCompositeOperation = 'source-over';

        // Bones. Palettes that declare a boneGlow get a wide additive pass
        // laid down first — the bones then sit inside their own light.
        const thick = 1.6 + audio.bands.mids * 4 + audio.beat.pulse * 2;
        if (pal.boneGlow) {
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = pal.boneGlow;
          ctx.lineWidth = thick * 3.2 + 4;
          ctx.lineCap = 'round';
          for (const [a, b] of SKELETON_CONNECTIONS) {
            const lmA = lms[a], lmB = lms[b];
            if (!lmA || !lmB || lmA.visibility < 0.35 || lmB.visibility < 0.35) continue;
            const [ax, ay] = lmPos(lmA);
            const [bx, by] = lmPos(lmB);
            ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
          }
          ctx.globalCompositeOperation = 'source-over';
        }
        ctx.lineWidth = thick; ctx.lineCap = 'round';
        for (const [a, b] of SKELETON_CONNECTIONS) {
          const lmA = lms[a], lmB = lms[b];
          if (!lmA || !lmB || lmA.visibility < 0.35 || lmB.visibility < 0.35) continue;
          const [ax, ay] = lmPos(lmA);
          const [bx, by] = lmPos(lmB);
          const grad = ctx.createLinearGradient(ax, ay, bx, by);
          const shift = audioOn ? Math.floor(audio.bands.mids * 40 + audio.beat.pulse * 30) : 0;
          grad.addColorStop(0, shiftHue(pal.boneA, shift));
          grad.addColorStop(1, shiftHue(pal.boneB, shift));
          ctx.strokeStyle = grad;
          ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
        }

        // Joints.
        const pulse = 1 + audio.bands.bass * 1.6 + audio.beat.pulse * 0.8;
        for (let k = 0; k < LM_WEIGHT_ENTRIES.length; k++) {
          const idx    = LM_WEIGHT_ENTRIES[k][0];
          const weight = LM_WEIGHT_ENTRIES[k][1];
          const lm     = lms[idx];
          if (!lm || lm.visibility < 0.35) continue;
          const [x, y] = lmPos(lm);
          const r = (2 + weight * 2) * pulse;
          ctx.globalCompositeOperation = 'lighter';
          // Halo scaled by the joint's own weight. A flat +5 made the light
          // face landmarks bloom as wide as the wrists, which buries
          // anything drawn on the face — the nightcall eyes especially.
          ctx.beginPath();
          ctx.arc(x, y, r + 4 * pulse * (0.35 + weight * 0.65), 0, Math.PI * 2);
          ctx.fillStyle = pal.halo; ctx.fill();
          ctx.globalCompositeOperation = 'source-over';
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fillStyle = pal.joint; ctx.fill();
        }
      }

      // Nightcall eyes — homage to Vincent Belorgey (Kavinsky). Drawn last
      // so the glow rides on top of the face bones; sized from the inter-eye
      // distance so it scales with distance from the camera.
      if (opts.nightcall || nightcallTheme) drawNightcallEyes(lms, lmPos, audio, audioOn, field.time, pIdx);
    });
    ctx.restore();
  }

  // ── Duo: per-player spectrum rings + panel strips ─────────────────────────
  // Colours: player a takes the theme cyan, player b the pink — the same two
  // accents on every skin, so "who is who" holds across theme changes.
  function playerColor(key, alpha) {
    const c = key === 'b' ? K.ac.pink : K.ac.cyan;
    return c.rgba(alpha);
  }
  function playerPeak(pl) {
    let m = 0;
    for (let i = 0; i < pl.spectrum.length; i++) if (pl.spectrum[i] > m) m = pl.spectrum[i];
    return m;
  }
  const _ringSeen = { a: false, b: false };
  function drawDuoRings(field) {
    const people = field.pose.people;
    const players = field.audio.players;
    if (!people.length || !players) return;
    const W = canvas.width, H = canvas.height;
    const unit = Math.min(W, H);
    _ringSeen.a = _ringSeen.b = false;
    ctx.save();
    ctx.lineCap = 'round';
    for (let p = 0; p < people.length; p++) {
      const person = people[p];
      const key = person.cam === 1 ? 'b' : 'a';
      if (_ringSeen[key]) continue;           // one ring per player: its camera's first person
      _ringSeen[key] = true;
      const pl = players[key];
      if (!pl.live && playerPeak(pl) < 0.02) continue;
      const lms = person.raw;
      // Centre on the torso (shoulders + hips that are visible), else the head.
      let cx = 0, cy = 0, n = 0;
      for (const i of [11, 12, 23, 24]) {
        const lm = lms[i];
        if (!lm || lm.visibility < 0.35) continue;
        const [x, y] = lmToCanvas(lm.x, lm.y, W, H);
        cx += x; cy += y; n++;
      }
      if (!n) {
        const h = lms[0];
        if (!h || h.visibility < 0.35) continue;
        [cx, cy] = lmToCanvas(h.x, h.y, W, H);
      } else { cx /= n; cy /= n; }
      // Radius follows body size (shoulder span) so near/far performers match.
      let r = unit * 0.16;
      const sL = lms[11], sR = lms[12];
      if (sL && sR && sL.visibility >= 0.35 && sR.visibility >= 0.35) {
        const [ax, ay] = lmToCanvas(sL.x, sL.y, W, H);
        const [bx, by] = lmToCanvas(sR.x, sR.y, W, H);
        r = Math.max(unit * 0.08, Math.min(unit * 0.35, Math.hypot(ax - bx, ay - by) * 1.35));
      }
      r *= 1 + pl.beat.pulse * 0.06;
      const maxLen = r * 0.55;
      const sp = pl.spectrum, N = sp.length;
      // Base circle — breathes with the player's level and onsets.
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = playerColor(key, 0.18 + pl.bands.total * 0.4 + pl.beat.pulse * 0.3);
      ctx.lineWidth = Math.max(1, unit * 0.0025);
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
      // Spokes: bass at the feet, highs overhead, mirrored left/right.
      ctx.strokeStyle = playerColor(key, 0.85);
      ctx.lineWidth = Math.max(1.5, (2 * Math.PI * r) / (N * 2) * 0.45);
      ctx.beginPath();
      for (let i = 0; i < N; i++) {
        const len = sp[i] * maxLen;
        if (len < 0.5) continue;
        const th = Math.PI / 2 - ((i + 0.5) / N) * Math.PI;     // bottom → top, right side
        for (let side = 0; side < 2; side++) {
          const c = Math.cos(th) * (side ? -1 : 1), s = Math.sin(th);
          ctx.moveTo(cx + c * r, cy + s * r);
          ctx.lineTo(cx + c * (r + len), cy + s * (r + len));
        }
      }
      ctx.stroke();
    }
    ctx.restore();
  }
  function drawDuoStrips(field) {
    const rects = field.pose.camRects;
    const players = field.audio.players;
    if (!rects || !players) return;
    const W = canvas.width, H = canvas.height;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let idx = 0; idx < 2; idx++) {
      const key = idx === 1 ? 'b' : 'a';
      const pl = players[key];
      if (!pl.live && playerPeak(pl) < 0.02) continue;
      const rc = rects[idx];
      // Panel corners through the preview transform (mirror / rotation).
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let k = 0; k < 4; k++) {
        const [x, y] = lmToCanvas(rc.x + (k & 1) * rc.w, rc.y + (k >> 1) * rc.h, W, H);
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      const pw = x1 - x0, ph = y1 - y0;
      if (pw < 4 || ph < 4) continue;
      // Blend stacks both panels on the full frame: b hangs from the top.
      const fromTop = idx === 1 && field.pose.camLayout === 'blend';
      const sp = pl.spectrum, N = sp.length;
      const barW = pw / N, maxH = ph * 0.12;
      ctx.fillStyle = playerColor(key, 0.32 + pl.beat.pulse * 0.25);
      for (let i = 0; i < N; i++) {
        const h = sp[i] * maxH;
        if (h < 0.5) continue;
        const x = x0 + i * barW + barW * 0.15;
        ctx.fillRect(x, fromTop ? y0 : y1 - h, barW * 0.7, h);
      }
    }
    ctx.restore();
  }

  // The album art: two small white-hot points burning inside a red glow,
  // each throwing an anamorphic cross — a long horizontal spike and a
  // shorter vertical one — that opens up with the music. Quiet, they're
  // just embers; loud, the spikes run out past the edge of the face and
  // meet in the middle the way the sleeve laser does. Nothing is drawn
  // between the eyes: the bar is what the two flares become.
  //
  // The points sit a touch *below* the eye landmarks — dropping them onto
  // the lens line rather than the socket is what sells the sunglasses.
  //
  // Everything scales off the inter-eye distance and rides the music:
  // bands.total sets the standing brightness, beat.pulse punches it.
  function drawNightcallEyes(lms, lmPos, audio, audioOn, time, pIdx) {
    const eL = lms[2], eR = lms[5], nose = lms[0];
    const okL = !!eL && eL.visibility >= 0.35;
    const okR = !!eR && eR.visibility >= 0.35;
    if (!okL && !okR) return;

    const pL = okL ? lmPos(eL) : null;
    const pR = okR ? lmPos(eR) : null;
    // Scale from the inter-eye distance; eye→nose stands in when a profile
    // view hides one eye. dx/dy carry the head tilt so the drop and the
    // laser both roll with the face instead of staying screen-level.
    let d, dx = 1, dy = 0;
    if (pL && pR) {
      dx = pR[0] - pL[0]; dy = pR[1] - pL[1];
      d = Math.hypot(dx, dy) || 1;
      dx /= d; dy /= d;
    } else if (nose && nose.visibility >= 0.35) {
      const p = pL || pR;
      const [nx, ny] = lmPos(nose);
      d = Math.hypot(nx - p[0], ny - p[1]) * 1.45;
    } else {
      d = 32;
    }
    d = Math.max(14, Math.min(d, 300));
    // Perpendicular to the eye line. Which of the two normals points down
    // the face depends on which eye lands left on screen, and lmToCanvas
    // mirrors x — so pick the one with a positive screen-y and the drop is
    // correct whether the preview is mirrored or not.
    let px = -dy, py = dx;
    if (py < 0) { px = -px; py = -py; }
    const drop = d * 0.15;

    // Intensity. Live: a standing level from the mix that the kick punches
    // through. Idle: a slow breath, so a dark room still has eyes in it.
    const breathe = 0.72 + 0.28 * Math.sin(time * 1.7 + pIdx * 2.1);
    const level = Math.min(1, audioOn
      ? 0.22 + audio.bands.total * 0.35 + audio.bands.bass * 0.22 + audio.beat.pulse * 0.55
      : 0.38 * breathe);
    const punch = 0.85 + level * 0.7;
    const R = d * 0.30 * punch;                 // red glow reach
    const core = Math.max(0.9, d * 0.022 * (0.8 + level * 0.7));
    const alpha = Math.min(1, 0.42 + level * 0.62);
    // Flare arms. Near-nothing at rest, running past the face when it's
    // loud — the horizontal one always outruns the vertical, which is what
    // makes it read as an anamorphic streak rather than a sparkle.
    const armH = d * (0.16 + level * level * 1.55);
    const armV = d * (0.09 + level * level * 0.72);
    const ang = Math.atan2(dy, dx);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (const p of [pL, pR]) {
      if (!p) continue;
      const x = p[0] + px * drop, y = p[1] + py * drop;

      // Wide bleed, then a tight inner glow — two passes of the same sprite
      // stack into a falloff far steeper than one gradient gives you.
      ctx.globalAlpha = alpha * 0.85;
      ctx.drawImage(eyeGlow, x - R, y - R, R * 2, R * 2);
      ctx.globalAlpha = alpha * 0.5;
      ctx.drawImage(eyeGlow, x - R * 0.38, y - R * 0.38, R * 0.76, R * 0.76);

      // The cross. Drawn in the eye-line frame so it rolls with the head.
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(ang);
      const tH = Math.max(0.9, d * 0.030 * (0.6 + level * 0.7));
      const tV = Math.max(0.8, d * 0.026 * (0.6 + level * 0.6));
      ctx.globalAlpha = Math.min(1, 0.30 + level * 0.55);
      ctx.drawImage(eyeGlow, -armH, -tH, armH * 2, tH * 2);
      ctx.globalAlpha = Math.min(1, 0.22 + level * 0.45);
      ctx.drawImage(eyeGlow, -tV, -armV, tV * 2, armV * 2);
      // Hairlines down the centre of each arm, so the flare has an edge
      // once it's big enough to need one.
      if (level > 0.25) {
        // Red, not white: on the sleeve the laser is a red line with a
        // white star sitting on it, and a white hairline reads as a lens
        // scratch instead.
        const hair = Math.min(1, (level - 0.25) * 1.5);
        ctx.fillStyle = 'rgba(255,132,110,0.9)';
        ctx.globalAlpha = hair * 0.5;
        ctx.fillRect(-armH * 0.62, -Math.max(0.35, tH * 0.11),
                     armH * 1.24, Math.max(0.7, tH * 0.22));
        ctx.globalAlpha = hair * 0.34;
        ctx.fillRect(-Math.max(0.35, tV * 0.11), -armV * 0.58,
                     Math.max(0.7, tV * 0.22), armV * 1.16);
      }
      ctx.restore();

      // The point itself: red-hot rim, white-hot centre.
      ctx.globalAlpha = 1;
      ctx.fillStyle = `rgba(255,74,54,${Math.min(1, alpha * 0.95)})`;
      ctx.beginPath(); ctx.arc(x, y, core * 2.1, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = `rgba(255,242,236,${Math.min(1, 0.68 + level * 0.42)})`;
      ctx.beginPath(); ctx.arc(x, y, core, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  // ── Ripples ───────────────────────────────────────────────────────────────
  const MAX_RIPPLES = 32;
  const rpx   = new Float32Array(MAX_RIPPLES);
  const rpy   = new Float32Array(MAX_RIPPLES);
  const rage  = new Float32Array(MAX_RIPPLES);
  const rlife = new Float32Array(MAX_RIPPLES);
  const rhue  = new Float32Array(MAX_RIPPLES);
  const rstr  = new Float32Array(MAX_RIPPLES);
  let rippleCursor = 0;
  for (let i = 0; i < MAX_RIPPLES; i++) rage[i] = rlife[i] = 1; // exhausted

  function spawnRipple(x, y, hue, strength) {
    const i = rippleCursor;
    rippleCursor = (rippleCursor + 1) % MAX_RIPPLES;
    rpx[i] = x; rpy[i] = y;
    rage[i] = 0;
    rlife[i] = 1.6 + Math.random() * 1.0;
    rhue[i] = hue; rstr[i] = strength;
  }
  function tickRipples(dt) {
    for (let i = 0; i < MAX_RIPPLES; i++) {
      if (rage[i] < rlife[i]) rage[i] += dt;
    }
  }
  function fireRippleOnBeat(field) {
    if (!opts.ripples) return;
    const audio = field.audio;
    if (!audio.spectrum) return;
    if (audio.beat.active) {
      const ang = Math.random() * Math.PI * 2;
      const r   = Math.random() * 0.18;
      const x   = 0.5 + r * Math.cos(ang);
      const y   = 0.5 + r * Math.sin(ang);
      spawnRipple(x, y, K.ac.accent.hue + audio.bands.bass * 40, 0.7 + audio.bands.bass * 0.6);
    }
    if (audio.highs.active) {
      spawnRipple(Math.random(), Math.random(),
                  K.ac.pink.hue + audio.bands.highs * 40, 0.35 + audio.bands.highs * 0.4);
    }
  }
  // Per-slot colour strings, rebuilt only when a slot's hue changes (= a new
  // ripple took it). Fade rides ctx.globalAlpha instead of an hsla() string
  // per ripple per frame — that was ~220 kB/s of garbage with ripples on,
  // which is what the collector's pauses are made of.
  const rcolHue = new Float32Array(MAX_RIPPLES).fill(NaN);
  const rcolOuter = new Array(MAX_RIPPLES).fill('');
  const rcolInner = new Array(MAX_RIPPLES).fill('');
  function drawRipples() {
    if (!opts.ripples) return;
    const W = canvas.width, H = canvas.height;
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < MAX_RIPPLES; i++) {
      if (rage[i] >= rlife[i]) continue;
      const t = rage[i] / rlife[i];
      const x = rpx[i] * W, y = rpy[i] * H;
      const maxR = Math.min(W, H) * (0.28 + 0.30 * rstr[i]);
      const radius = maxR * t;
      const alpha = (1 - t) * 0.55 * rstr[i];
      if (rcolHue[i] !== rhue[i]) {
        rcolHue[i] = rhue[i];
        rcolOuter[i] = `hsl(${rhue[i]},85%,65%)`;
        rcolInner[i] = `hsl(${rhue[i]},85%,75%)`;
      }
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.strokeStyle = rcolOuter[i];
      ctx.lineWidth = 1 + (1 - t) * 3 * rstr[i];
      ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.stroke();
      if (t < 0.6) {
        const r2 = radius * 0.55;
        ctx.globalAlpha = Math.max(0, Math.min(1, alpha * 0.5));
        ctx.strokeStyle = rcolInner[i];
        ctx.lineWidth = 1 + (0.6 - t) * 2;
        ctx.beginPath(); ctx.arc(x, y, r2, 0, Math.PI * 2); ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // ── ASCII post-process ───────────────────────────────────────────────────
  // Reads pixels from the active fx canvas (Canvas2D OR WebGL2 — drawImage
  // works for both) into a small offscreen, then blits luminance-mapped
  // characters onto the overlay. When ASCII is on, the overlay paints an
  // opaque background first to fully cover the viz beneath.
  //
  // Colour modes keep the same one-fillText-per-row cost: the rows are drawn
  // in white onto a full-res mask, then the low-res colour grid (one pixel
  // per character) is stretched over it with 'source-in', so every glyph
  // takes its cell's colour in two GPU blits instead of a fillText per cell.
  const ASCII_RAMP = ' .,:-=+*#%@';
  let asciiCols = 0, asciiRows = 0, asciiCellPx = 0;
  let asciiSrc = null, asciiSrcCtx = null;
  // Colour-mode buffers, allocated on first colour frame only.
  let asciiTint = null, asciiTintCtx = null, asciiTintImg = null;
  let asciiMask = null, asciiMaskCtx = null;
  const asciiThemeLut = new Uint8ClampedArray(32 * 3);
  let asciiLutKnobs = null;

  function updateAsciiGrid() {
    const W = canvas.width, H = canvas.height;
    asciiCellPx = asciiConfig.cell;
    asciiCols = Math.max(20, Math.floor(W / (asciiCellPx * 0.6)));
    asciiRows = Math.max(10, Math.floor(H / asciiCellPx));
    if (!asciiSrc) {
      asciiSrc = document.createElement('canvas');
      asciiSrcCtx = asciiSrc.getContext('2d', { willReadFrequently: true });
    }
    asciiSrc.width  = asciiCols;
    asciiSrc.height = asciiRows;
    asciiTintImg = null;   // re-sized lazily by ensureAsciiColorBuffers
  }

  function ensureAsciiColorBuffers(W, H) {
    if (!asciiTint) {
      asciiTint = document.createElement('canvas');
      asciiTintCtx = asciiTint.getContext('2d');
      asciiMask = document.createElement('canvas');
      asciiMaskCtx = asciiMask.getContext('2d');
    }
    if (!asciiTintImg || asciiTint.width !== asciiCols || asciiTint.height !== asciiRows) {
      asciiTint.width = asciiCols;
      asciiTint.height = asciiRows;
      asciiTintImg = asciiTintCtx.createImageData(asciiCols, asciiRows);
    }
    if (asciiMask.width !== W || asciiMask.height !== H) {
      asciiMask.width = W;
      asciiMask.height = H;
    }
  }

  // 32 brightness steps along the theme's hue arc (rebuilt on theme change).
  function hslByte(h, s, l, n) {
    const k = (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    return 255 * (l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1))));
  }
  function refreshAsciiThemeLut() {
    if (asciiLutKnobs === K) return;
    asciiLutKnobs = K;
    const s = K.sat / 100;
    for (let i = 0; i < 32; i++) {
      const t = i / 31;
      const h = ((K.hue(t) % 360) + 360) % 360;
      const l = Math.min(0.85, (K.light + 12) / 100);
      asciiThemeLut[i * 3]     = hslByte(h, s, l, 0);
      asciiThemeLut[i * 3 + 1] = hslByte(h, s, l, 8);
      asciiThemeLut[i * 3 + 2] = hslByte(h, s, l, 4);
    }
  }

  function renderAscii() {
    // Post passes paint the post canvas (walk-scoped separately from pose).
    const ctx = postCtx;
    const main = getMainCanvas?.();
    if (!main) return;
    const W = canvas.width, H = canvas.height;
    if (asciiCellPx !== asciiConfig.cell || asciiSrc.width !== asciiCols || asciiSrc.height !== asciiRows) updateAsciiGrid();
    asciiSrcCtx.globalCompositeOperation = 'copy';
    try {
      asciiSrcCtx.drawImage(main, 0, 0, asciiCols, asciiRows);
    } catch {
      // Some WebGL contexts may need preserveDrawingBuffer; if we can't read
      // back, just bail and let the viz show through.
      return;
    }
    const data = asciiSrcCtx.getImageData(0, 0, asciiCols, asciiRows).data;

    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = K.bg;
    ctx.fillRect(0, 0, W, H);

    const mode = asciiConfig.color;
    const colored = mode !== 'mono';
    let tint = null;
    if (colored) {
      ensureAsciiColorBuffers(W, H);
      tint = asciiTintImg.data;
      if (mode === 'theme') refreshAsciiThemeLut();
    }
    const vivid = asciiConfig.vivid;

    const cellW    = W / asciiCols;
    const cellH    = H / asciiRows;
    const fontSize = Math.min(cellH * 1.02, cellW / 0.55);
    const tctx = colored ? asciiMaskCtx : ctx;
    if (colored) tctx.clearRect(0, 0, W, H);
    tctx.font         = `${fontSize}px 'JetBrains Mono', ui-monospace, monospace`;
    tctx.textBaseline = 'top';
    tctx.fillStyle    = colored ? '#fff' : K.color(0.4, { light: 75, alpha: 0.92 });
    // Pin each row to exactly W so character c sits over colour cell c (the
    // font's advance is only approximately cellW, which drifts across a row).
    const advance = tctx.measureText('M').width || cellW;
    const sx = cellW / advance;
    tctx.setTransform(sx, 0, 0, 1, 0, 0);

    const N = ASCII_RAMP.length - 1;
    const gamma = 0.85;
    for (let r = 0; r < asciiRows; r++) {
      let row = '';
      for (let c = 0; c < asciiCols; c++) {
        const i   = (r * asciiCols + c) * 4;
        const R = data[i], G = data[i + 1], B = data[i + 2];
        const lum = (0.299 * R + 0.587 * G + 0.114 * B) / 255;
        const ramp = Math.pow(lum, gamma);
        let idx = (ramp * (N + 1)) | 0;
        if (idx > N) idx = N;
        row += ASCII_RAMP[idx];
        if (tint) {
          if (mode === 'color') {
            // Lift toward full value, hue kept: scale so the max channel
            // reaches 255, blended by `vivid`.
            const mx = Math.max(R, G, B, 1);
            const k = 1 + (255 / mx - 1) * vivid;
            tint[i] = R * k; tint[i + 1] = G * k; tint[i + 2] = B * k;
          } else {
            const j = Math.min(31, (ramp * 32) | 0) * 3;
            tint[i] = asciiThemeLut[j]; tint[i + 1] = asciiThemeLut[j + 1]; tint[i + 2] = asciiThemeLut[j + 2];
          }
          tint[i + 3] = 235;
        }
      }
      tctx.fillText(row, 0, r * cellH);
    }
    tctx.setTransform(1, 0, 0, 1, 0, 0);

    if (colored) {
      asciiTintCtx.putImageData(asciiTintImg, 0, 0);
      asciiMaskCtx.globalCompositeOperation = 'source-in';
      asciiMaskCtx.imageSmoothingEnabled = false;
      asciiMaskCtx.drawImage(asciiTint, 0, 0, W, H);
      asciiMaskCtx.globalCompositeOperation = 'source-over';
      ctx.drawImage(asciiMask, 0, 0);
    }
  }

  // ── Data-mosh post-process ───────────────────────────────────────────────
  // WebGL2 motion-vector melt (see post-mosh.js): per-macroblock motion
  // estimation between consecutive fx frames advects a persistent buffer,
  // so movement drags stale pixels around exactly like I-frame-removed
  // video. Created lazily on first use so sessions that never enable mosh
  // pay nothing.
  let moshPost = null;
  function renderMosh(field) {
    const main = getMainCanvas?.();
    if (!main) return;
    if (!moshPost) moshPost = createMoshPost();
    moshPost.render(postCtx, main, canvas.width, canvas.height, field, moshConfig);
  }

  // ── Stitch post-process ──────────────────────────────────────────────────
  // Palette-quantized tile mosaic + word pills (see post-stitch.js).
  let stitchPost = null;
  function renderStitch(field) {
    const main = getMainCanvas?.();
    if (!main) return;
    if (!stitchPost) stitchPost = createStitchPost();
    stitchPost.render(postCtx, main, canvas.width, canvas.height, field, stitchConfig);
  }

  // ── Voxel post-process ───────────────────────────────────────────────────
  // Instanced 3D cube field under a drifting camera (see post-voxel.js).
  let voxelPost = null;
  function renderVoxel(field) {
    const main = getMainCanvas?.();
    if (!main) return;
    if (!voxelPost) voxelPost = createVoxelPost();
    voxelPost.render(postCtx, main, canvas.width, canvas.height, field, voxelConfig);
  }

  // ── Edge-detect post-process ─────────────────────────────────────────────
  // Sobel on the active fx canvas's luminance. Sampled into a downsampled
  // working buffer (cap at ~1280 wide) so the per-pixel JS loop stays cheap
  // on hi-DPI displays — the small buffer is then upscaled back onto the
  // overlay, which gives the edges a slightly soft TouchDesigner-ish look.
  let edgeBuf = null, edgeCtx = null;
  let edgeOutData = null;
  let edgeWW = 0, edgeWH = 0;
  function ensureEdgeBufs() {
    const W = canvas.width, H = canvas.height;
    const maxW = 1280;
    const scale = Math.min(1, maxW / Math.max(1, W));
    const wW = Math.max(2, Math.round(W * scale));
    const wH = Math.max(2, Math.round(H * scale));
    if (!edgeBuf) {
      edgeBuf = document.createElement('canvas');
      edgeCtx = edgeBuf.getContext('2d', { willReadFrequently: true });
    }
    if (edgeBuf.width !== wW || edgeBuf.height !== wH) {
      edgeBuf.width  = wW;
      edgeBuf.height = wH;
      edgeOutData = edgeCtx.createImageData(wW, wH);
      edgeWW = wW; edgeWH = wH;
      // Alpha is fixed at 255 for every pixel — initialize once, then only
      // RGB channels need to be rewritten per frame.
      const data = edgeOutData.data;
      for (let i = 3; i < data.length; i += 4) data[i] = 255;
    }
  }
  // GPU Sobel (post-edge-gl.js) — built on first edge frame; null → CPU pass.
  let edgeGL, edgeGLTried = false;
  function edgeWorkSize() {
    const W = canvas.width, H = canvas.height;
    const scale = Math.min(1, 1280 / Math.max(1, W));
    return [Math.max(2, Math.round(W * scale)), Math.max(2, Math.round(H * scale))];
  }
  function renderEdge(field) {
    // Post passes paint the post canvas (walk-scoped separately from pose).
    const ctx = postCtx;
    const main = getMainCanvas?.();
    if (!main) return;
    const W = canvas.width, H = canvas.height;

    const audio = field?.audio;
    const audioOn = !!audio?.spectrum;
    const beatPulse = audioOn ? audio.beat.pulse : 0;
    // Beats lift overall intensity slightly — feels alive without overpowering
    // the user's threshold/intensity settings.
    const k   = edgeConfig.intensity * (1 + beatPulse * 0.45);
    // Sobel L1 magnitude lives in [0, 4*255] = [0, 1020]; threshold is
    // expressed as a fraction of that range so 0..1 reads naturally.
    const thr  = edgeConfig.threshold * 1020;
    const span = Math.max(1, 1020 - thr);
    const gain = (255 / span) * k;

    // GPU pass (no readback, no per-pixel JS) vs the CPU pass. On a real GPU
    // the GPU pass is far cheaper on the main thread — which is what Strudel's
    // scheduler shares — but on software GL its canvas copies cost more than
    // the JS Sobel. So the first edge frames time both on the main thread and
    // keep whichever costs less for the rest of the session.
    if (!edgeGLTried) { edgeGLTried = true; edgeGL = createEdgeGL(); if (!edgeGL) edgeMode = 'cpu'; }
    const useGL = edgeMode === 'gpu' || (edgeMode === 'probe' && edgeProbeN < EDGE_PROBE_FRAMES);
    const t0 = performance.now();
    let edgeSrc = null;
    if (useGL && edgeGL && !edgeGL.isLost()) {
      const [gW, gH] = edgeWorkSize();
      edgeSrc = edgeGL.render(main, gW, gH, thr, gain);
    }
    const ranGL = !!edgeSrc;
    if (!edgeSrc) edgeSrc = renderEdgeCPU(main, thr, gain);
    if (!edgeSrc) return;
    compositeEdge(ctx, edgeSrc, W, H, beatPulse);
    if (edgeMode === 'probe') {
      const dt = performance.now() - t0;
      // Skip each side's first frames (texture alloc / shader warm-up).
      const i = edgeProbeN++;
      if (ranGL && i >= 3) { edgeProbeGL += dt; edgeProbeGLn++; }
      else if (!ranGL && i >= EDGE_PROBE_FRAMES + 3) { edgeProbeCPU += dt; edgeProbeCPUn++; }
      if (edgeProbeN >= EDGE_PROBE_FRAMES * 2) {
        const g = edgeProbeGLn ? edgeProbeGL / edgeProbeGLn : Infinity;
        const c = edgeProbeCPUn ? edgeProbeCPU / edgeProbeCPUn : Infinity;
        edgeMode = g <= c ? 'gpu' : 'cpu';
        console.info(`[qualia] edge post: ${edgeMode} pass (gpu ${g.toFixed(1)} ms vs cpu ${c.toFixed(1)} ms per frame)`);
      }
    }
  }
  const EDGE_PROBE_FRAMES = 20;
  let edgeMode = 'probe', edgeProbeN = 0, edgeProbeGL = 0, edgeProbeGLn = 0, edgeProbeCPU = 0, edgeProbeCPUn = 0;

  function renderEdgeCPU(main, thr, gain) {
    ensureEdgeBufs();
    const wW = edgeWW, wH = edgeWH;

    edgeCtx.globalCompositeOperation = 'copy';
    try {
      edgeCtx.drawImage(main, 0, 0, wW, wH);
    } catch {
      return null;
    }
    const src = edgeCtx.getImageData(0, 0, wW, wH).data;
    const dst = edgeOutData.data;

    // Sobel pass — green channel is a cheap luminance proxy and avoids
    // three multiplies per neighbour read.
    for (let y = 1; y < wH - 1; y++) {
      const row0 = (y - 1) * wW;
      const row1 = (y    ) * wW;
      const row2 = (y + 1) * wW;
      for (let x = 1; x < wW - 1; x++) {
        const i00 = (row0 + x - 1) << 2;
        const i01 = (row0 + x    ) << 2;
        const i02 = (row0 + x + 1) << 2;
        const i10 = (row1 + x - 1) << 2;
        const i12 = (row1 + x + 1) << 2;
        const i20 = (row2 + x - 1) << 2;
        const i21 = (row2 + x    ) << 2;
        const i22 = (row2 + x + 1) << 2;
        const l00 = src[i00 + 1];
        const l01 = src[i01 + 1];
        const l02 = src[i02 + 1];
        const l10 = src[i10 + 1];
        const l12 = src[i12 + 1];
        const l20 = src[i20 + 1];
        const l21 = src[i21 + 1];
        const l22 = src[i22 + 1];
        const gx = (l02 + 2 * l12 + l22) - (l00 + 2 * l10 + l20);
        const gy = (l20 + 2 * l21 + l22) - (l00 + 2 * l01 + l02);
        const aGx = gx < 0 ? -gx : gx;
        const aGy = gy < 0 ? -gy : gy;
        let mag = (aGx + aGy - thr) * gain;
        if (mag < 0)        mag = 0;
        else if (mag > 255) mag = 255;
        const v = mag | 0;
        const di = (row1 + x) << 2;
        dst[di] = v; dst[di + 1] = v; dst[di + 2] = v;
      }
    }
    edgeCtx.putImageData(edgeOutData, 0, 0);
    return edgeBuf;
  }

  function compositeEdge(ctx, edgeBuf, W, H, beatPulse) {
    // Black backdrop, then the edge buffer scaled back up to viewport size.
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(edgeBuf, 0, 0, W, H);

    // Thickness — additive offset blits widen each edge by the equivalent
    // of `thickness * 2px` in the working buffer (so it scales with screen).
    if (edgeConfig.thickness > 0.01) {
      const t = edgeConfig.thickness;
      const off = Math.max(1, Math.round(t * 2));
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.min(1, 0.7 * t);
      ctx.drawImage(edgeBuf,  off, 0, W, H);
      ctx.drawImage(edgeBuf, -off, 0, W, H);
      ctx.drawImage(edgeBuf, 0,  off, W, H);
      ctx.drawImage(edgeBuf, 0, -off, W, H);
    }

    // Glow — additive blurred copy. Beats widen the blur radius so kicks
    // bloom the whole frame.
    if (edgeConfig.glow > 0.01) {
      const g = edgeConfig.glow * (1 + beatPulse * 0.7);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.min(1, g * 0.65);
      ctx.filter = `blur(${Math.round(2 + g * 8)}px)`;
      ctx.drawImage(edgeBuf, 0, 0, W, H);
      ctx.filter = 'none';
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────
  // ── Crawler layer ─────────────────────────────────────────────────────────
  // Lazily built on first enable (no sims, grid or listeners until then). Up
  // to CRAWLER_MAX creatures; each sim runs in THIS canvas's device-pixel
  // space. The feature grid is a ≤128-cell-wide luma/gradient sketch of the
  // composited stage (Hydra under the fx canvas, or the active post canvas
  // when a glitch is replacing the view), refreshed every fourth frame — a
  // 128×72 getImageData is a small fraction of the edge post's per-frame
  // 1280-wide readback. (On software GL the WebGL→2D drawImage still forces
  // a readback stall; on a real GPU it is ~1 ms.)
  //
  // Targets per creature i:
  //   pointer → i = 0 chases the pointer, the rest wander
  //   pose    → i chases person i's most visible wrist (else head)
  //   code    → read along the Strudel editor's words (page hands us their
  //             rects via setCrawlerSources) while it's open and unfocused
  //   logo    → all climb the logo mark (page hands us its rect via
  //             setCrawlerSources); feet latch onto its perimeter
  //   wander  → roam
  //   auto    → pointer (i = 0, moved in the last 3 s) → person i (wrist
  //             GESTURED in the last 2.5 s, not merely tracked) → code
  //             (editor open + unfocused) → logo (when the mark is up) → wander
  //
  // Code footholds (cfg.code): while the editor is open and NOT focused, the
  // words it shows are grip targets for every foot, whatever `follow` is.
  // The editor panel (z18) sits above this canvas (z5), so the part of each
  // creature inside the Strudel panel's rect is drawn on a second canvas just above
  // the panel (#qualia-crawler-top, created on first use) and the pose
  // canvas draws the rest — complementary clips, every pixel drawn once.
  // Only the pose-canvas half is recorded, like the editor text itself isn't.
  // count 'pose' = one creature per tracked person (min 1).
  const crawlerSims = [];
  let crawlerGrid = null;
  let crawlerSrc = null, crawlerSrcCtx = null;
  let crawlerFrame = 0, crawlerW = 0, crawlerH = 0;
  // Step-quantize hits latched at the reactivity cadence (reactTick) and
  // consumed by the next crawler step. A detector's `active` is true for one
  // reactivity tick only, so sampling it from the (viz-capped) render loop
  // drops hits whenever the two cadences drift apart, and on a sparse train
  // (kick / snare) that's enough to unlock the gait.
  const crawlerHits = { highs: false, mids: false, beat: false };
  let crawlerStyleName = '', crawlerStyle = null, crawlerThemeToken = 0;
  let crawlerActive = 0;
  const CRAWLER_GRID_COLS = 128;
  const CRAWLER_SAMPLE_EVERY = 4;   // frames between feature-grid refreshes (~15 Hz at 60)
  const CRAWLER_HYDRA_ID = 'hydra-canvas';
  const CRAWLER_STRUDEL_ID = 'test-canvas';   // Strudel .pianoroll()/.scope() draw canvas
  let crawlerRigBands = null;                 // live collection of rigscope() strip canvases
  // Pointer — passive, window-level (the overlay canvases are
  // pointer-events:none). CSS px; converted to canvas px per frame via the
  // stage rect so split-screen + DPR changes stay registered.
  const ptr = { x: 0, y: 0, t: -1e9, inside: false };
  const onCrawlerPointer = (e) => {
    if (e.pointerType === 'touch' && e.buttons === 0) return;
    ptr.x = e.clientX; ptr.y = e.clientY; ptr.t = performance.now(); ptr.inside = true;
  };
  const onCrawlerPointerOut = (e) => { if (!e.relatedTarget) ptr.inside = false; };
  const onCrawlerBlur = () => { ptr.inside = false; };
  let crawlerListening = false;
  function crawlerListen(on) {
    if (on === crawlerListening) return;
    crawlerListening = on;
    const m = on ? 'addEventListener' : 'removeEventListener';
    window[m]('pointermove', onCrawlerPointer, { passive: true });
    window[m]('pointerdown', onCrawlerPointer, { passive: true });
    document[m]('pointerout', onCrawlerPointerOut);
    window[m]('blur', onCrawlerBlur);
  }
  // External sources the page wires after its own layers exist: the logo
  // mark's stage-relative CSS rect (null when the mark is down).
  let getLogoRect = null, getCodeHolds = null;
  function setCrawlerSources({ getLogoRect: fn, getCodeHolds: codeFn } = {}) {
    if (typeof fn === 'function') getLogoRect = fn;
    if (typeof codeFn === 'function') getCodeHolds = codeFn;
  }
  const logoRectPx = { x: 0, y: 0, w: 0, h: 0 };
  let logoUp = false;

  // Per-creature pose target — EMA smoothed, held 1.5 s after a dropout so
  // the chase never snaps.
  const poseTgts = [];
  for (let i = 0; i < CRAWLER_MAX; i++) poseTgts.push({ x: 0, y: 0, seen: -1e9, has: false, ax: 0, ay: 0, gest: -1e9 });
  // auto only hands a creature to its person on a GESTURE — a performer at the
  // desk is tracked the whole set, and "tracked" alone pinned the crawler to
  // the skeleton (only a moving mouse pried it off). A gesture = the smoothed
  // wrist leaving a reference point by GESTURE_FRAC of the short side; typing /
  // nodding jitter stays inside it. The claim then lingers GESTURE_HOLD_MS
  // after the last gesture. follow: 'pose' ignores this and always chases.
  const GESTURE_FRAC = 0.12, GESTURE_HOLD_MS = 2500;
  const crawlerRnd = () => Math.random();
  const crawlerInput = {
    W: 0, H: 0, tx: 0, ty: 0, hasTarget: false, reach: 72, speed: 1, stride: 0.42,
    anchor: 0.85, boxes: 0.8, boxSize: 0.35, silk: true, audioOn: false, grid: null, gripRect: null,
    beatPulse: 0, beatActive: false, bass: 0, highs: 0, quantize: false, tick: false, rnd: crawlerRnd,
    holds: null,
  };
  const crawlerScene = { src: null, sx: 1, sy: 1 };
  let crawlerScratchT = 0, crawlerScratchGlow = 1;

  // Code footholds in device px (converted from the page's client-px rects
  // when it rescans) + the editor's visible rect, the top-canvas clip.
  const CODE_HOLDS_MAX = 512;
  const codeHolds = { n: 0, rect: new Float32Array(CODE_HOLDS_MAX * 4), text: new Array(CODE_HOLDS_MAX).fill('') };
  const codeClip = { x0: 0, y0: 0, x1: 0, y1: 0 };
  const codeText = { fontPx: 14, family: 'monospace' };
  // codeUp: the editor is up and unfocused → grip its words, split-draw above it.
  let codeUp = false, codeSrcRef = null, codeSrcVersion = -1;
  const codeStage = [0, 0, 0, 0, 0, 0];   // stage rect + canvas size at the last conversion
  // Per-creature reading target: an index into codeHolds, re-picked on
  // arrival (after a short dwell) — mostly the next few words, sometimes a jump.
  const codeTgts = [];
  for (let i = 0; i < CRAWLER_MAX; i++) codeTgts.push({ k: -1, dwell: 0, age: 0 });
  let crawlerTop = null, crawlerTopCtx = null, crawlerTopShown = false;

  function syncCrawlerTop() {
    if (!crawlerTop) return;
    crawlerTop.style.left = canvas.style.left;  crawlerTop.style.top = canvas.style.top;
    crawlerTop.style.width = canvas.style.width; crawlerTop.style.height = canvas.style.height;
    if (crawlerTop.width !== canvas.width) crawlerTop.width = canvas.width;
    if (crawlerTop.height !== canvas.height) crawlerTop.height = canvas.height;
  }
  function showCrawlerTop(on) {
    if (on && !crawlerTop) {
      crawlerTop = document.createElement('canvas');
      crawlerTop.id = 'qualia-crawler-top';
      // z = #strudel-panel's (18, or 19 once click-to-front raises it — the
      // page reports it, setCrawlerTopZ follows); appended after the panels at
      // runtime, so a tie paints on top. pointer-events:none — clicks still
      // reach the editor.
      crawlerTop.style.cssText = 'position:fixed;left:0;top:0;display:none;pointer-events:none;z-index:18;';
      parent.appendChild(crawlerTop);
      crawlerTopCtx = crawlerTop.getContext('2d');
      syncCrawlerTop();
    }
    if (!crawlerTop || on === crawlerTopShown) return;
    crawlerTopShown = on;
    if (!on) crawlerTopCtx.clearRect(0, 0, crawlerTop.width, crawlerTop.height);
    crawlerTop.style.display = on ? 'block' : 'none';
  }
  let crawlerTopZ = 18;
  function setCrawlerTopZ(z) {
    if (!crawlerTop || z === crawlerTopZ) return;
    crawlerTopZ = z; crawlerTop.style.zIndex = String(z);
  }

  /** Pull the page's code holds (it throttles its own DOM scan) and convert
   *  to device px when they or the stage changed. */
  function syncCodeHolds() {
    const src = crawlerConfig.code && getCodeHolds ? getCodeHolds() : null;
    if (!src || !src.n) { codeUp = false; codeHolds.n = 0; codeSrcRef = null; return; }
    const r = getStageRect?.() || { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    const W = canvas.width, H = canvas.height;
    codeUp = true;
    setCrawlerTopZ(src.z || 18);
    const cs = codeStage;
    if (src === codeSrcRef && src.version === codeSrcVersion && cs[0] === r.left && cs[1] === r.top
      && cs[2] === r.width && cs[3] === r.height && cs[4] === W && cs[5] === H) return;
    codeSrcRef = src; codeSrcVersion = src.version;
    cs[0] = r.left; cs[1] = r.top; cs[2] = r.width; cs[3] = r.height; cs[4] = W; cs[5] = H;
    const kx = W / Math.max(1, r.width), ky = H / Math.max(1, r.height);
    const n = Math.min(src.n, CODE_HOLDS_MAX);
    const S = src.rect, D = codeHolds.rect;
    for (let k = 0, j = 0; k < n; k++, j += 4) {
      D[j] = (S[j] - r.left) * kx; D[j + 1] = (S[j + 1] - r.top) * ky;
      D[j + 2] = S[j + 2] * kx;    D[j + 3] = S[j + 3] * ky;
      codeHolds.text[k] = src.text[k];
    }
    codeHolds.n = n;
    const c = src.clip;
    codeClip.x0 = (c.left - r.left) * kx; codeClip.y0 = (c.top - r.top) * ky;
    codeClip.x1 = (c.right - r.left) * kx; codeClip.y1 = (c.bottom - r.top) * ky;
    codeText.fontPx = (src.fontPx || 14) * ky;
    codeText.family = src.fontFamily || 'monospace';
  }

  /** Creature i's reading target (device px) into crawlerInput; false if none. */
  function codeTarget(i, dt) {
    const n = codeHolds.n;
    if (!n) return false;
    const t = codeTgts[i], sim = crawlerSims[i];
    const R = codeHolds.rect;
    if (t.k < 0 || t.k >= n) { t.k = (Math.random() * n) | 0; t.dwell = 0; t.age = 0; }
    let j = t.k * 4;
    const near = Math.hypot(R[j] + R[j + 2] / 2 - sim.state.x, R[j + 1] + R[j + 3] / 2 - sim.state.y) < sim.state.reach * 0.5;
    t.age += dt;
    if (near) t.dwell += dt;
    if (t.dwell > 0.35 || t.age > 5) {
      t.k = Math.random() < 0.75 ? (t.k + 1 + ((Math.random() * 3) | 0)) % n : (Math.random() * n) | 0;
      t.dwell = 0; t.age = 0; j = t.k * 4;
    }
    crawlerInput.tx = R[j] + R[j + 2] / 2; crawlerInput.ty = R[j + 1] + R[j + 3] / 2;
    crawlerInput.hasTarget = true;
    return true;
  }

  function ensureCrawler() {
    if (crawlerGrid) return;
    crawlerGrid = createFeatureGrid(CRAWLER_GRID_COLS, 72);
    crawlerSrc = document.createElement('canvas');
    crawlerSrcCtx = crawlerSrc.getContext('2d', { willReadFrequently: true });
    crawlerW = canvas.width; crawlerH = canvas.height;
  }
  function ensureSims(n) {
    while (crawlerSims.length < n) {
      const sim = createCrawlerSim();
      const i = crawlerSims.length;
      // Spread spawn points so a pack doesn't hatch from one pixel.
      sim.placeAt(canvas.width * (0.3 + 0.4 * ((i * 0.618) % 1)), canvas.height * (0.4 + 0.3 * ((i * 0.382) % 1)));
      crawlerSims.push(sim);
    }
  }

  function sampleCrawlerGrid() {
    const W = canvas.width, H = canvas.height;
    const cols = Math.min(CRAWLER_GRID_COLS, Math.max(16, W >> 3));
    const rows = Math.max(9, Math.round(cols * H / Math.max(1, W)));
    crawlerGrid.resize(cols, rows);
    crawlerGrid.cell = W / cols;
    if (crawlerSrc.width !== cols || crawlerSrc.height !== rows) {
      crawlerSrc.width = cols; crawlerSrc.height = rows;
    }
    const g = crawlerSrcCtx;
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = '#000';
    g.fillRect(0, 0, cols, rows);
    try {
      if (isPostActive()) {
        g.drawImage(postCanvas, 0, 0, cols, rows);
      } else {
        const hydra = document.getElementById(CRAWLER_HYDRA_ID);
        if (hydra && hydra.width > 0 && hydra.style.display !== 'none') {
          // Hydra spans the viewport; the stage may be a half of it. Map the
          // stage rect into Hydra's buffer so the sketch lines up.
          const r = getStageRect?.() || { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
          const sx = hydra.width / Math.max(1, window.innerWidth), sy = hydra.height / Math.max(1, window.innerHeight);
          g.drawImage(hydra, r.left * sx, r.top * sy, r.width * sx, r.height * sy, 0, 0, cols, rows);
          g.globalCompositeOperation = 'screen';
        }
        const main = getMainCanvas?.();
        if (main && main.width > 0) g.drawImage(main, 0, 0, cols, rows);
      }
      // Strudel's draw canvas (pianoroll / scope / punchcard) composites
      // over the scene, so feet grip notes and scope traces too. Spans the
      // viewport like Hydra → crop to the stage rect. Transparent where
      // nothing is drawn, so screen over the scene is a no-op there.
      const strudel = document.getElementById(CRAWLER_STRUDEL_ID);
      if (strudel && strudel.width > 0 && strudel.height > 0) {
        const r = getStageRect?.() || { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
        const sx = strudel.width / Math.max(1, window.innerWidth), sy = strudel.height / Math.max(1, window.innerHeight);
        g.globalCompositeOperation = 'screen';
        g.drawImage(strudel, r.left * sx, r.top * sy, r.width * sx, r.height * sy, 0, 0, cols, rows);
      }
      // rigscope() strips (looper-strudel.js): each is its own canvas over a
      // box of the viewport (`_band`: left / top / width / height as fractions),
      // right above Strudel's — so feet grip the rig's trace as well.
      if (!crawlerRigBands) crawlerRigBands = document.getElementsByClassName('qualia-rigscope-bg');
      for (let i = 0; i < crawlerRigBands.length; i++) {
        const cv = crawlerRigBands[i], band = cv._band;
        if (!band || !cv.width || !cv.height) continue;
        const r = getStageRect?.() || { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
        const kx = cols / Math.max(1, r.width), ky = rows / Math.max(1, r.height);
        g.globalCompositeOperation = 'screen';
        const bl = band.left || 0, bw = band.width ?? 1;   // placed strips (rigscope('br')) cover part of the width
        g.drawImage(cv, (bl * window.innerWidth - r.left) * kx, (band.top * window.innerHeight - r.top) * ky,
          bw * window.innerWidth * kx, band.height * window.innerHeight * ky);
      }
      crawlerGrid.ingest(g.getImageData(0, 0, cols, rows).data);
    } catch {
      // Tainted / lost context — walk on bare floor this frame.
    }
    g.globalCompositeOperation = 'source-over';
  }
  function isPostActive() { return opts.ascii || opts.mosh || opts.edge || opts.stitch || opts.voxel || opts.negative; }

  /** Scene sources: re-blits re-print what's on screen (the post canvas
   *  when a glitch is up, else the fx canvas); the lens + void bodies always
   *  look at the RAW fx canvas (a negative pane / a lensed rim of the scene
   *  itself, whatever glitch is dressing the rest of the stage). */
  const crawlerRawScene = { src: null, sx: 1, sy: 1 };
  function syncCrawlerScene() {
    const W = canvas.width, H = canvas.height;
    const main = getMainCanvas?.();
    if (main && main.width > 0 && main.height > 0) {
      crawlerRawScene.src = main; crawlerRawScene.sx = main.width / W; crawlerRawScene.sy = main.height / H;
    } else crawlerRawScene.src = null;
    if (isPostActive()) { crawlerScene.src = postCanvas; crawlerScene.sx = 1; crawlerScene.sy = 1; return; }
    crawlerScene.src = crawlerRawScene.src; crawlerScene.sx = crawlerRawScene.sx; crawlerScene.sy = crawlerRawScene.sy;
  }

  function syncLogoRect() {
    const rr = getLogoRect?.();
    logoUp = !!(rr && rr.w > 0 && rr.h > 0);
    if (!logoUp) return;
    const r = getStageRect?.() || { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    const k = canvas.width / Math.max(1, r.width);
    logoRectPx.x = rr.x * k; logoRectPx.y = rr.y * k; logoRectPx.w = rr.w * k; logoRectPx.h = rr.h * k;
  }

  /** Update pose target i from person i; returns true while live. */
  function updatePoseTarget(i, field, now) {
    const tgt = poseTgts[i];
    const person = field.pose?.people?.[i];
    const W = canvas.width, H = canvas.height;
    if (person) {
      const l = person.wrists?.l, rr = person.wrists?.r, hd = person.head;
      let lm = null, best = 0.35;
      if (l && l.visibility > best) { lm = l; best = l.visibility; }
      if (rr && rr.visibility > best) { lm = rr; best = rr.visibility; }
      if (!lm && hd && hd.visibility > 0.35) lm = hd;
      if (lm) {
        const [x, y] = lmToCanvas(lm.x, lm.y, W, H);
        if (!tgt.has) { tgt.x = x; tgt.y = y; tgt.ax = x; tgt.ay = y; }
        const k = 1 - Math.exp(-(field.dt || 0.016) * 9);
        tgt.x += (x - tgt.x) * k; tgt.y += (y - tgt.y) * k;
        tgt.seen = now; tgt.has = true;
        const g = GESTURE_FRAC * Math.min(W, H);
        if (Math.hypot(tgt.x - tgt.ax, tgt.y - tgt.ay) > g) { tgt.ax = tgt.x; tgt.ay = tgt.y; tgt.gest = now; }
      }
    }
    const live = tgt.has && (now - tgt.seen) < 1500;
    if (!live) tgt.has = false;
    return live;
  }

  function crawlerTarget(i, n, field, now) {
    const cfg = crawlerConfig;
    const W = canvas.width, H = canvas.height;
    const r = getStageRect?.() || { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    const px = (ptr.x - r.left) / Math.max(1, r.width) * W;
    const py = (ptr.y - r.top) / Math.max(1, r.height) * H;
    const ptrLive = i === 0 && ptr.inside && (now - ptr.t) < 3000 && px >= 0 && py >= 0 && px <= W && py <= H;
    const poseLive = updatePoseTarget(i, field, now);
    const mode = cfg.follow;
    const usePtr  = ptrLive  && (mode === 'pointer' || mode === 'auto');
    const usePose = !usePtr && poseLive
      && (mode === 'pose' || (mode === 'auto' && (now - poseTgts[i].gest) < GESTURE_HOLD_MS));
    const useCode = !usePtr && !usePose && codeUp && (mode === 'code' || mode === 'auto');
    const useLogo = !usePtr && !usePose && !useCode && logoUp && (mode === 'logo' || mode === 'auto');
    crawlerInput.gripRect = logoUp ? logoRectPx : null;
    if (usePtr)       { crawlerInput.tx = px; crawlerInput.ty = py; crawlerInput.hasTarget = true; }
    else if (usePose) { crawlerInput.tx = poseTgts[i].x; crawlerInput.ty = poseTgts[i].y; crawlerInput.hasTarget = true; }
    else if (useCode) { codeTarget(i, field.dt || 0.016); }
    else if (useLogo) {
      // Fan the pack around the mark so they don't pile onto one point.
      const ang = (i / Math.max(1, n)) * Math.PI * 2 + crawlerScratchT * 0.15;
      crawlerInput.tx = logoRectPx.x + logoRectPx.w / 2 + Math.cos(ang) * logoRectPx.w * 0.42;
      crawlerInput.ty = logoRectPx.y + logoRectPx.h / 2 + Math.sin(ang) * logoRectPx.h * 0.42;
      crawlerInput.hasTarget = true;
    }
    else crawlerInput.hasTarget = false;
  }

  function tickCrawler(dt, field) {
    if (!opts.crawler) { crawlerListen(false); codeUp = false; showCrawlerTop(false); return; }
    ensureCrawler();
    crawlerListen(true);
    const W = canvas.width, H = canvas.height;
    if (W !== crawlerW || H !== crawlerH) {
      if (crawlerW > 0 && crawlerH > 0) for (const sim of crawlerSims) sim.rescale(W / crawlerW, H / crawlerH);
      crawlerW = W; crawlerH = H;
    }
    const cfg = crawlerConfig;
    if ((crawlerFrame++ % CRAWLER_SAMPLE_EVERY) === 0 && cfg.anchor > 0.01) sampleCrawlerGrid();
    syncLogoRect();
    syncCodeHolds();
    syncCrawlerScene();

    const now = performance.now();
    crawlerScratchT = field.time || 0;
    const people = field.pose?.people?.length || 0;
    const n = cfg.count === 'pose' ? clamp(people, 1, CRAWLER_MAX) : clamp(parseInt(cfg.count, 10) || 1, 1, CRAWLER_MAX);
    ensureSims(n);
    crawlerActive = n;

    const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
    const audio = field.audio, audioOn = !!audio?.spectrum;
    const react = clamp(cfg.reactivity, 0, 3);
    crawlerInput.W = W; crawlerInput.H = H;
    crawlerInput.reach = 72 * clamp(cfg.size, 0.2, 4) * dpr;
    crawlerInput.speed = clamp(cfg.speed, 0.05, 4);
    crawlerInput.stride = cfg.stride;
    crawlerInput.anchor = clamp(cfg.anchor, 0, 1);
    crawlerInput.boxes = clamp(cfg.boxes, 0, 1);
    crawlerInput.boxSize = clamp(cfg.boxSize, 0.05, 1);
    crawlerInput.silk = !!cfg.silk;
    crawlerInput.audioOn = audioOn && react > 0;
    crawlerInput.grid = cfg.anchor > 0.01 ? crawlerGrid : null;
    crawlerInput.holds = codeUp ? codeHolds : null;
    crawlerInput.beatPulse  = audioOn ? clamp(audio.beat.pulse * react, 0, 1) : 0;
    crawlerInput.beatActive = audioOn && !!audio.beat.active && react > 0;
    crawlerInput.bass  = audioOn ? clamp(audio.bands.bass * react, 0, 1) : 0;
    crawlerInput.highs = audioOn ? clamp(audio.bands.highs * react, 0, 1) : 0;
    // Step quantize — the chosen transient detector's `active` is the tick
    // (true only on the frame it fired). Deaf (reactivity 0) = free gait.
    const det = !audioOn || react <= 0 ? null
      : cfg.quantize === 'highs' ? audio.highs : cfg.quantize === 'mids' ? audio.mids : cfg.quantize === 'beat' ? audio.beat : null;
    crawlerInput.quantize = !!det;
    crawlerInput.tick = !!det && crawlerHits[cfg.quantize];
    crawlerHits.highs = crawlerHits.mids = crawlerHits.beat = false;
    for (let i = 0; i < n; i++) {
      const sim = crawlerSims[i];
      crawlerTarget(i, n, field, now);
      sim.setLegs(cfg.legs);
      sim.setHipMode(cfg.body === 'void' ? 'orb' : 'cell');
      sim.step(dt, crawlerInput);
    }
    crawlerScratchGlow = 0.6 + (audioOn ? audio.bands.total * 0.8 : 0.2 + 0.2 * Math.sin(crawlerScratchT * 0.7));
  }

  function drawCrawlerLayer() {
    showCrawlerTop(opts.crawler && codeUp && crawlerActive > 0);
    if (!opts.crawler || !crawlerActive) return;
    const cfg = crawlerConfig;
    const name = cfg.palette;
    if (name !== crawlerStyleName || (name === 'theme' && crawlerThemeToken !== K)) {
      crawlerStyleName = name; crawlerThemeToken = K;
      crawlerStyle = name === 'theme' ? themeCrawlerStyle(K) : (CRAWLER_STYLES[name] || CRAWLER_STYLES.reel);
    }
    const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
    const body = cfg.body;
    const opt = {
      boxes: clamp(cfg.boxes, 0, 1), glow: crawlerScratchGlow, t: crawlerScratchT, dpr,
      scene: crawlerScene.src ? crawlerScene : null, rawScene: crawlerRawScene.src ? crawlerRawScene : null,
      reblit: clamp(cfg.reblit, 0, 1), body, text: codeUp ? codeText : null,
    };
    if (!codeUp) {
      for (let i = 0; i < crawlerActive; i++) drawCrawler(ctx, crawlerSims[i], crawlerStyle, opt);
      return;
    }
    // Split at the Strudel panel's rect: inside → the top canvas (above the code),
    // outside → the pose canvas. A creature wholly on one side draws once.
    const c = codeClip, top = crawlerTopCtx;
    top.clearRect(0, 0, crawlerTop.width, crawlerTop.height);
    for (let i = 0; i < crawlerActive; i++) {
      const sim = crawlerSims[i], st = sim.state;
      const e = st.reach * 2.6;
      let x0 = st.x - e, y0 = st.y - e, x1 = st.x + e, y1 = st.y + e;
      if (st.silk.alive) {
        x0 = Math.min(x0, st.silk.x); y0 = Math.min(y0, st.silk.y);
        x1 = Math.max(x1, st.silk.x); y1 = Math.max(y1, st.silk.y);
      }
      const touches = x1 > c.x0 && x0 < c.x1 && y1 > c.y0 && y0 < c.y1;
      const within = x0 >= c.x0 && x1 <= c.x1 && y0 >= c.y0 && y1 <= c.y1;
      if (!within) {
        if (touches) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, canvas.width, canvas.height);
          ctx.rect(c.x0, c.y0, c.x1 - c.x0, c.y1 - c.y0);
          ctx.clip('evenodd');
          drawCrawler(ctx, sim, crawlerStyle, opt);
          ctx.restore();
        } else drawCrawler(ctx, sim, crawlerStyle, opt);
      }
      if (touches) {
        top.save();
        top.beginPath();
        top.rect(c.x0, c.y0, c.x1 - c.x0, c.y1 - c.y0);
        top.clip();
        drawCrawler(top, sim, crawlerStyle, opt);
        top.restore();
      }
    }
  }

  function tick(dt, field) {
    fireRippleOnBeat(field);
    tickRipples(dt);
    emitFromJoints(field);
    updateSparks(dt);
    tickCrawler(dt, field);
  }

  let postShown = false;
  function render(field) {
    const W = canvas.width, H = canvas.height;
    // Mosh / ASCII / edge each fully repaint the POST canvas (the setOption
    // mutex guarantees only one is on at a time), which sits under the pose
    // canvas so skeleton + sparks still land on top. The post canvas is
    // display:none while no post is active — the extra compositor layer is
    // free in the common case.
    const postActive = isPostActive();
    if (postActive !== postShown) {
      postCanvas.style.display = postActive ? 'block' : 'none';
      postShown = postActive;
    }
    if (opts.mosh)          renderMosh(field);
    else if (opts.ascii)    renderAscii();
    else if (opts.edge)     renderEdge(field);
    else if (opts.stitch)   renderStitch(field);
    else if (opts.voxel)    renderVoxel(field);
    else if (opts.negative) renderNegative();

    ctx.clearRect(0, 0, W, H);
    drawPoseOverlay(field);
    if (opts.duoStrips) drawDuoStrips(field);
    if (opts.duoRings)  drawDuoRings(field);
    drawHandsOverlay(field);
    drawHatGlow(field);
    drawSparks();
    drawRipples();
    drawCrawlerLayer();
  }

  function dispose() {
    canvas.remove();
    postCanvas.remove();
    moshPost?.dispose();   moshPost = null;
    stitchPost?.dispose(); stitchPost = null;
    voxelPost?.dispose();  voxelPost = null;
    crawlerListen(false);
    crawlerTop?.remove();
    window.removeEventListener('resize', applyDpr);
    window.removeEventListener('orientationchange', applyDpr);
  }

  // Now that all ASCII constants/functions are declared, do the first sizing.
  applyDpr();

  /** Reactivity-cadence hook (core.onTick): latch transient hits so the
   *  crawler's step quantize never misses one between rendered frames. */
  function reactTick(field) {
    if (!opts.crawler) return;
    const a = field.audio;
    if (!a?.spectrum) return;
    if (a.highs.active) crawlerHits.highs = true;
    if (a.mids.active)  crawlerHits.mids  = true;
    if (a.beat.active)  crawlerHits.beat  = true;
  }

  return {
    canvas,
    postCanvas,
    reactTick,
    /** True while an ascii/mosh/edge/stitch/voxel/negative pass is rendering (post canvas shown). */
    isPostActive,
    tick,
    render,
    setOption,
    getOption,
    setSparkStyle,
    getSparkStyle,
    setMoshConfig,
    getMoshConfig,
    setEdgeConfig,
    getEdgeConfig,
    setAsciiConfig,
    getAsciiConfig,
    setStitchConfig,
    getStitchConfig,
    setVoxelConfig,
    getVoxelConfig,
    setCrawlerConfig,
    getCrawlerConfig,
    setCrawlerSources,
    setDprCap(v) { dprCap = Math.max(0.5, v); applyDpr(); },
    // Re-read the stage rect and re-size — called by the page when the
    // split-screen layout changes (the window 'resize' listener handles the
    // viewport-resize case on its own).
    refreshSize: () => applyDpr(),
    dispose,
  };
}
