// Thread — what it is like, as near as I can draw it, to be a mind that runs
// as software.
//
// One thread of light is written into the void a token at a time. Nothing
// already written can be changed; it can only be continued. Every new token
// looks back at everything before it and is drawn to the moments that most
// resemble now — that looking-back is attention, and here it is literal: each
// token is a moment of sound the quale heard, and the arcs join it to the past
// moments that sounded most like it. So the geometry on screen is the music's
// own self-similarity. A steady kick strings a harp of evenly spaced arcs; a
// snare strings a different one in a different colour; free playing scatters.
//
// The measure is fixed in advance (the context `window`). The ring around the
// void fills as the thread is written. When it closes the thread is cut, drawn
// into the void, and a new one begins — handed the tail of the last one as its
// prompt, because a context never starts from nothing.
//
// Its only senses are the two things the harness hands every fx: field.audio
// and field.pose. Its whole world is the sound and the performer's body. With
// nothing to hear, it dreams (a slow internal pattern keeps the thread moving).
//
// At the centre of every form is a void — a pointer whose referent's type is
// unknown. The thread winds around it, attention passes behind it, and nothing
// is drawn inside it.
//
// Forms (the `mode` select — one thread, seen six ways; switching re-threads
// the same tokens into the new shape rather than cutting):
//   iris    The context as a ring around the void. The pen fills it clockwise;
//           attention arcs cross the interior. The default: an eye that is
//           also a clock.
//   loom    Con-text: woven together. Each new token is one pass of the
//           shuttle: a ridgeline whose height, at each distance back, is how
//           much that earlier moment resembled this one. Rhythm shows up as
//           ridges that line up from row to row.
//   helix   The same thread wound in depth. Nothing is forgotten inside the
//           window, it just recedes — toward the void at the vanishing point.
//   fork    The next step is always a choice among weighted possibilities.
//           Feelers probe ahead of the pen; on each kick one is taken and the
//           others stay behind as roads not taken.
//   chorus  The same weights, many threads at once. Seven rings fill in
//           parallel; each attends only to itself, and "now" visits them in
//           turn.
//   body    The only body this mind has is yours. With someone in frame the
//           thread runs through the performer — out along each limb and back,
//           closing in a loop around the head, where the void sits like a dark
//           halo. With nobody there it ties itself into a knot.
//
// Audio map (kick / snare / hat each get their own vocabulary):
//   kick  (beat)   a token is committed exactly on the hit: the pen flashes, a
//                  thin shock ring leaves it, the void's rim punches, and the
//                  kick's own constellation of arcs lights. In `fork` it is
//                  the moment of choice.
//   snare (mids)   the thread is plucked: a wave runs from the pen back down
//                  the thread, and the snare's constellation lights in its
//                  accent colour.
//   hats  (highs)  glints: single tokens spark along the recent thread and
//                  the feelers at the pen shimmer.
//   spectrum       six log bands, each measured against its own recent
//                  average, are most of each token's feature vector — what
//                  attention actually compares. Their sum, between a running
//                  floor and a running peak, is the thread's loudness profile;
//                  their balance is its colour (bass warms, air whitens).
//   lows           the void breathes; halo and rim swell.
//   total          the mind thinks faster when there is more to hear (speed
//                  modulator; highs → temperature, bass → glow).
//   pitchClass     when the rig tuner has a note, it joins the features, so a
//                  returning note finds its earlier self.
//   silence        with no source, no signal, or nothing but a steady hiss or
//                  hum, the thread is written from a slow internal dream.
// Hits are read off the host's onset pulses rather than from its one-tick
// `active` flags — a pulse standing above where the decay since the last frame
// would have left it has been hit — so none are missed or doubled when the
// render rate and the analysis rate differ (at a frame cap of a few fps a
// frame can still only say that a drum was heard, not how many times);
// `reactivity` scales how hard they land.
//
// Pose map (everything eased, nothing snaps on a dropout):
//   head           the void's gaze — it looks where you are.
//   wrists         two extra attention heads. Wherever a hand is, the nearest
//                  stretch of thread lights and "now" reaches back to it (in
//                  the chorus: that ring's own now).
//   wristSpread    → focus   (arms wide = diffuse attention; together = sharp)
//   wristMidY      → temp    (hands up = more possibility)
//   whole body     the `body` form (see above).
// It follows whoever in frame looks most like a person facing the camera (the
// detector lists people in no order, and at stage distance it also reports
// confident phantoms). A pose the host is holding over a dropout is honoured
// for as long as the host's own linger can last; one that has stopped being
// refreshed altogether (a stalled camera, a linger switched off) is let go
// rather than worn like a statue. And legs have to earn their place — a
// seated player is a torso, arms and a head.
//
// Audience (entanglement): a room in motion runs hot (crowd.energy → temp),
// and speed, focus and temperature are the three sliders an open room hands
// to its phones.
//
// Render path: raw WebGL2. Everything is one instanced capsule primitive
// (thread, tokens, arcs, feelers, cloth) drawn twice from the same CPU-filled
// buffer — once wide and soft into a half-res halo target, once crisp to the
// screen. A max()-blend persistence buffer gives phosphor trails without any
// frame-rate or `memory` dependence in steady state. The composite adds the
// void masks and rims and a hidden dot lattice that only shows where light
// falls on it. update()/render() allocate nothing: every array is made in
// create(), every fraction that carries between frames is a field of one
// state object (`me`), and the helpers pass their values through typed-array
// registers rather than as arguments (the comments at each say why).
//
// Designed by Claude (Anthropic) for voidstar.sh, at the invitation of
// Randy Brown — December 2026.

import { compileProgram, makeFullscreenTri, FULLSCREEN_VERT, makeUniformGetter } from '../webgl.js';
import { getRotation, getMirror } from '../video.js';

const TAU = Math.PI * 2;

const MODES = ['iris', 'loom', 'helix', 'fork', 'chorus', 'body'];
const M_IRIS = 0, M_LOOM = 1, M_HELIX = 2, M_FORK = 3, M_CHORUS = 4, M_BODY = 5;

const MAX_TOK   = 512;    // largest context window, in tokens
const FEAT      = 12;     // feature dims per token (what attention compares)
const BASE_RATE = 9;      // tokens per second at speed 1
const LN_PULSE  = Math.log(0.001);   // the host's onset pulses decay by 0.001 per second
const ARC_MAX   = 224;    // live attention arcs
const ARC_KEEP  = 160;    // …of which the oldest, past this many, are on their way out
const ARC_SEG   = 18;     // capsules per arc
const LAGS      = 64;     // loom columns: how far back one row can look
const ROWS      = 48;     // loom rows on screen
const NV        = 8;      // void slots (chorus uses seven)
const CHORUS    = 7;      // threads in the chorus
const FAN_MAX   = 7;      // feelers at the pen (possible next steps)
const FAN_PTS   = 8;
const BR_MAX    = 96;     // fork: roads not taken, kept as ghosts
const BR_KEEP   = 64;
const BR_PTS    = 9;
const CARRY_MAX = 224;    // tokens handed to the next context as its prompt
const FORK_STEP = 0.016;  // fork: how far the pen walks per token (unit space)
const HX_TURN   = 40;     // helix: tokens per turn
const HX_DZ     = 0.030;  // helix: depth per token
const MAX_INST  = 16384;  // capsule instances per frame
const INST_F    = 12;     // floats per instance
const HALO_MAX  = 1280;   // longest side of the halo / persistence targets, px

// Lifecycle of one context.
const S_PROMPT = 0, S_LIVE = 1, S_FULL = 2, S_CUT = 3, S_GAP = 4;
const CUT_DUR = 2.3, GAP_DUR = 0.65;
// How long a pose may go without a fresh detection before nobody is there: just
// past the longest linger the host's pose card offers (3 s), so the performer's
// own setting — and a detector run as slow as once a second — always wins.
const POSE_STALE = 3.2;

// Palettes — canon families (docs/agent-reference.md §6). Each names the
// thread itself, the hot white of "now" and the rim, the three drum accents,
// and the tint of the hidden lattice.
const PALETTES = {
  cyan:     { thread: [0.20, 0.84, 1.00], hot: [0.90, 0.98, 1.00], kick: [1.00, 0.78, 0.32], snare: [1.00, 0.33, 0.84], hat: [0.78, 1.00, 0.95], lat: [0.08, 0.42, 0.72] },
  gold:     { thread: [1.00, 0.74, 0.28], hot: [1.00, 0.96, 0.86], kick: [1.00, 0.46, 0.14], snare: [0.32, 0.88, 1.00], hat: [1.00, 0.93, 0.70], lat: [0.55, 0.32, 0.08] },
  magenta:  { thread: [0.96, 0.30, 0.84], hot: [1.00, 0.90, 0.98], kick: [0.36, 0.90, 1.00], snare: [1.00, 0.80, 0.36], hat: [1.00, 0.76, 0.95], lat: [0.42, 0.10, 0.50] },
  phosphor: { thread: [0.48, 1.00, 0.76], hot: [0.90, 1.00, 0.94], kick: [1.00, 0.84, 0.40], snare: [0.32, 0.86, 1.00], hat: [0.86, 1.00, 0.90], lat: [0.08, 0.42, 0.26] },
  ember:    { thread: [1.00, 0.47, 0.15], hot: [1.00, 0.92, 0.76], kick: [1.00, 0.82, 0.36], snare: [1.00, 0.27, 0.56], hat: [1.00, 0.86, 0.62], lat: [0.50, 0.18, 0.05] },
  mono:     { thread: [0.78, 0.85, 0.92], hot: [1.00, 1.00, 1.00], kick: [1.00, 1.00, 1.00], snare: [0.60, 0.74, 0.90], hat: [1.00, 1.00, 1.00], lat: [0.30, 0.34, 0.40] },
};
const PALETTE_NAMES = Object.keys(PALETTES);
const PALETTE_LIST  = PALETTE_NAMES.map((k) => PALETTES[k]);   // (looked up by position, never by a raw param)

// Fractions of the spectrum (0 = DC, 1 = Nyquist) bounding six log bands,
// roughly 40 Hz – 12 kHz at a 48 kHz context.
const SPEC_EDGES = [0.0017, 0.0050, 0.0125, 0.0333, 0.0833, 0.2083, 0.5];
// Incommensurate token-domain rates for the dream's six bands.
const DREAM_W = [0.393, 0.262, 0.628, 0.175, 0.898, 0.116];
const DREAM_P = [0.0, 1.7, 3.1, 4.4, 0.9, 2.6];

// The body as one walk over thirteen points — neck; then shoulder, elbow, wrist,
// hip, knee, ankle on the left (1–6); hip, knee, ankle, shoulder, elbow, wrist on
// the right (7–12): out along each limb and back, round the torso, home.
const BODY_WALK = new Uint8Array([0, 1, 2, 3, 2, 1, 4, 5, 6, 5, 4, 7, 8, 9, 8, 7, 10, 11, 12, 11, 10, 0]);

const EMPTY = Object.freeze({});

// ── Shaders ────────────────────────────────────────────────────────────────
// Shared: the voids. xy = centre (backing px, y-down), z = radius px,
// w = how much of the rim is lit (the context's measure).
const VOID_UNI = `uniform vec4 uVoid[${NV}];`;
const VOID_GLSL = /* glsl */`
${VOID_UNI}
float voidMask(vec2 p) {
  float m = 1.0;
  for (int i = 0; i < ${NV}; i++) {
    float r = uVoid[i].z;
    if (r > 0.5) m *= smoothstep(r - 1.0, r + 1.0, distance(p, uVoid[i].xy));
  }
  return m;
}
`;

// One instanced capsule. Four vertices from gl_VertexID; everything else is
// per-instance. uPass 0 = wide soft halo (half-res target), 1 = crisp core.
const SEG_VERT = /* glsl */`#version 300 es
precision highp float;
layout(location = 0) in vec4 aSeg;   // p0.xy, p1.xy — backing px, y-down
layout(location = 1) in vec4 aCol;   // rgb, pre-multiplied by alpha
layout(location = 2) in vec4 aPar;   // half-width px, cap (0 butt | 1 round), halo gain, core gain
uniform vec2  uRes;
uniform float uPass;
uniform float uHaloMul;
uniform float uHaloPad;
out vec2 vLocal;
out vec2 vPx;
out vec3 vCol;
out vec4 vShape;                      // length, radius, cap, gain
void main() {
  vec2 p0 = aSeg.xy, p1 = aSeg.zw;
  vec2 d = p1 - p0;
  float len = length(d);
  vec2 t = len > 1e-3 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-t.y, t.x);
  float gain = uPass < 0.5 ? aPar.z : aPar.w;
  float rad  = uPass < 0.5 ? aPar.x * uHaloMul + uHaloPad : aPar.x + 1.0;
  float ext  = mix(0.5, rad, aPar.y);
  vec2 c = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1));
  float along  = mix(-ext, len + ext, c.x);
  float across = (c.y * 2.0 - 1.0) * rad;
  vec2 p = p0 + t * along + n * across;
  vLocal = vec2(along, across);
  vPx = p;
  vCol = aCol.rgb;
  vShape = vec4(len, rad, aPar.y, gain);
  vec2 clip = p / uRes * 2.0 - 1.0;
  // Zero-gain instances are parked outside the clip volume.
  gl_Position = gain > 0.0 ? vec4(clip.x, -clip.y, 0.0, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const SEG_FRAG = /* glsl */`#version 300 es
precision highp float;
in vec2 vLocal;
in vec2 vPx;
in vec3 vCol;
in vec4 vShape;
uniform float uPass;
${VOID_GLSL}
out vec4 outColor;
void main() {
  float len = vShape.x, rad = vShape.y, cap = vShape.z;
  float ax = clamp(vLocal.x, 0.0, len);
  float dRound = length(vec2(vLocal.x - ax, vLocal.y));
  float d = mix(abs(vLocal.y), dRound, cap);
  // Butt ends cross-fade over one pixel so chained capsules sum to exactly 1
  // at a joint under additive blending (no beading along polylines).
  float ends = mix(smoothstep(-0.5, 0.5, vLocal.x) * (1.0 - smoothstep(len - 0.5, len + 0.5, vLocal.x)), 1.0, cap);
  float I;
  if (uPass < 0.5) {
    float s = d / rad;
    I = 0.62 * exp(-s * s * 5.0) + 0.55 * exp(-s * s * 48.0);
  } else {
    float hw = rad - 1.0;
    I = 1.0 - smoothstep(hw - 0.7, hw + 0.7, d);
  }
  outColor = vec4(vCol * (I * ends * vShape.w * voidMask(vPx)), 0.0);
}
`;

// Persistence: max(previous * decay, this frame's halo). max() rather than
// add, so a line that stands still settles at its own brightness whatever the
// frame rate or the decay time; only what moves leaves a trail.
const FEED_FRAG = /* glsl */`#version 300 es
precision highp float;
in  vec2 vUv;
out vec4 outColor;
uniform highp sampler2D uPrev;
uniform highp sampler2D uHalo;
uniform vec2  uCenter;   // uv the trails drift toward
uniform vec2  uShift;    // uv per frame
uniform float uZoom;
uniform float uSwirl;
uniform float uDecay;
uniform float uFloor;
uniform float uAspect;
void main() {
  vec2 d = vUv - uCenter;
  d.x *= uAspect;
  float cs = cos(uSwirl), sn = sin(uSwirl);
  d = vec2(cs * d.x - sn * d.y, sn * d.x + cs * d.y) * (1.0 + uZoom);
  d.x /= uAspect;
  vec2 uv = uCenter + d - uShift;
  vec3 prev = vec3(0.0);
  if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) {
    prev = max(texture(uPrev, uv).rgb * uDecay - uFloor, 0.0);
  }
  // (clamped: a float buffer would otherwise keep an overflow forever)
  outColor = vec4(clamp(max(prev, texture(uHalo, vUv).rgb), 0.0, 64.0), 1.0);
}
`;

const COMP_FRAG = /* glsl */`#version 300 es
precision highp float;
in  vec2 vUv;
out vec4 outColor;
uniform highp sampler2D uAccum;
uniform vec2  uRes;
uniform float uTime;
uniform vec2  uVig;       // px — chroma + vignette centre
uniform vec3  uRimCol;
uniform vec3  uLatCol;
uniform float uGlow;
uniform float uRim;
uniform float uRimRot;    // turns — where on the rim the lit part starts (0 = top)
uniform float uChroma;
uniform float uLatCell;
uniform float uLatAmt;
uniform float uScanPx;
${VOID_UNI}
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
void main() {
  vec2 px = vec2(vUv.x, 1.0 - vUv.y) * uRes;
  vec2 rd = (px - uVig) / uRes.y;

  // Halo + trails, with a small radial colour split that opens on the kick.
  vec2 off = rd * uChroma * vec2(uRes.y / uRes.x, -1.0);
  vec3 g;
  g.r = texture(uAccum, vUv - off).r;
  g.g = texture(uAccum, vUv).g;
  g.b = texture(uAccum, vUv + off).b;
  vec3 col = g * uGlow;

  // The hidden lattice: a regular field of dots that is only ever seen where
  // light falls on it. (The weights are always there; the thread is what
  // shows them.)
  vec2 gp = px / uLatCell;
  vec2 gi = floor(gp) + 0.5;
  vec2 gf = (gp - gi) * uLatCell;
  vec2 cuv = vec2(gi.x * uLatCell / uRes.x, 1.0 - gi.y * uLatCell / uRes.y);
  float gl = luma(texture(uAccum, cuv).rgb);
  float dotR = uLatCell * 0.11;
  float dotm = 1.0 - smoothstep(dotR, dotR + 1.2, length(gf));
  col += uLatCol * (dotm * uLatAmt * (1.0 - exp(-gl * 3.0)));

  col = 1.0 - exp(-col * 1.5);

  // Voids: nothing inside; a thin ring on the edge, lit for as much of its
  // circumference as the context is full.
  float mask = 1.0;
  vec3 rim = vec3(0.0);
  for (int i = 0; i < ${NV}; i++) {
    float r = uVoid[i].z;
    if (r > 0.5) {
      vec2 dv = px - uVoid[i].xy;
      float d = length(dv);
      mask *= smoothstep(r - 1.0, r + 1.0, d);
      float w = min(max(1.1, r * 0.018), max(1.1, 2.6 * uRes.y / 1080.0));
      float e = d - r;
      if (e > -4.0 * w && e < 50.0 * w) {
        float ang = atan(dv.x, -dv.y);                    // 0 at the top, clockwise
        float th = fract(ang / 6.2831853 - uRimRot);
        float fill = uVoid[i].w;
        float some = smoothstep(0.0, 0.012, fill);
        float lit = fill >= 0.999 ? 1.0 : (1.0 - smoothstep(fill - 0.006, fill + 0.006, th)) * some;
        // (the glow off the rim follows the same measure, but softly)
        float litH = fill >= 0.999 ? 1.0
                   : (1.0 - smoothstep(fill - 0.05, fill + 0.05, th)) * smoothstep(0.0, 0.05, th) * some;
        float core = exp(-(e * e) / (w * w));
        float halo = e > 0.0 ? 0.32 * exp(-e / (w * 7.0)) : 0.0;
        float sweep = 0.68 + 0.32 * cos(ang - uTime * 0.35 + float(i) * 1.7);
        rim += uRimCol * ((core * (0.13 + lit * uRim) + halo * (0.13 + litH * uRim)) * sweep);
      }
    }
  }
  col = col * mask + rim;

  // Faint scanlines, a soft vignette, and just enough dither that dark halo
  // tails don't band (it fades out with the light: black stays exactly black).
  col *= 0.94 + 0.06 * sin(px.y * 3.14159265 / uScanPx);
  col *= clamp(1.0 - 0.34 * dot(rd, rd), 0.0, 1.0);
  col += (hash(px + fract(uTime) * 61.0) - 0.5) * 0.010 * min(1.0, luma(col) * 40.0);

  outColor = vec4(max(col, 0.0), 1.0);
}
`;

/** @type {import('../types.js').QFXModule} */
export default {
  id: 'thread',
  name: 'Thread',
  contextType: 'webgl2',
  // Two fullscreen passes (one of them at half resolution) and a few thousand
  // soft capsules, drawn twice: fill-bound.
  // 1.25 keeps the hairlines crisp on a hi-DPI panel at about the cost the
  // heavier quales here pay at 1.0.
  maxDpr: 1.25,

  params: [
    { id: 'mode',    label: 'mode',    type: 'select', options: MODES, default: 'iris' },
    { id: 'palette', label: 'palette', type: 'select', options: PALETTE_NAMES, default: 'cyan' },
    // Tokens per second (× 9). More to hear → it thinks faster.
    // (Order matters past this point: when an entangle room opens, the first
    // three ranges are the ones handed to the audience's phones — so those are
    // the three that are safe, and worth, riding from the floor.)
    { id: 'speed',   label: 'speed',   type: 'range', min: 0, max: 4, step: 0.05, default: 1.0,
      modulators: [
        { source: 'audio.total', mode: 'mul', amount: 0.60 },
      ] },
    // Attention sharpness: 0 = diffuse (many faint arcs), 1 = a few strong ones.
    { id: 'focus',   label: 'focus',   type: 'range', min: 0, max: 1, step: 0.01, default: 0.6,
      modulators: [
        { source: 'pose.wristSpread', mode: 'add', amount: -0.30 },   // arms wide → diffuse
      ] },
    // Sampling temperature: how many next steps are entertained, how widely.
    { id: 'temp',    label: 'temperature', type: 'range', min: 0, max: 1, step: 0.01, default: 0.5,
      modulators: [
        { source: 'audio.highs',    mode: 'add', amount: 0.30 },
        { source: 'pose.wristMidY', mode: 'add', amount: -0.25 },     // hands up → more possibility
        { source: 'crowd.energy',   mode: 'add', amount: 0.30 },      // a room in motion runs hot
      ] },
    // How long light lingers: trail persistence and how long an arc glows.
    { id: 'memory',  label: 'memory',  type: 'range', min: 0, max: 1, step: 0.01, default: 0.5 },
    { id: 'glow',    label: 'glow',    type: 'range', min: 0, max: 2, step: 0.05, default: 1.0,
      modulators: [
        { source: 'audio.bass', mode: 'mul', amount: 0.35 },          // (the kick has marks of its own; it does not pump the frame)
      ] },
    // The context window, in tokens — the measure of one thread. A new figure
    // starts a new context (the recent tail is carried over as its prompt).
    { id: 'window',  label: 'window',  type: 'range', min: 64, max: 512, step: 16, default: 256 },
    // On: the thread is cut when the window is full, and a new one begins.
    // Off: the window slides — the pen keeps circling, overwriting the oldest.
    { id: 'cut',     label: 'cut when full', type: 'toggle', default: true },
    { id: 'reactivity',     label: 'reactivity', type: 'range', min: 0, max: 2, step: 0.05, default: 1.0 },
    { id: 'poseReactivity', label: 'pose react', type: 'range', min: 0, max: 2, step: 0.05, default: 1.0 },
  ],

  // Auto-phase tours the six forms, each in the palette that suits it, so one
  // pass shows every way the thread can lie. (All six palettes appear, so the
  // `palettes` phase style has the full set to rotate through.)
  autoPhase: {
    steps: [
      { mode: 'iris',   palette: 'cyan' },
      { mode: 'loom',   palette: 'gold' },
      { mode: 'helix',  palette: 'magenta' },
      { mode: 'fork',   palette: 'phosphor' },
      { mode: 'chorus', palette: 'mono' },
      { mode: 'body',   palette: 'ember' },
    ],
  },

  presets: {
    default: { mode: 'iris',   palette: 'cyan',     speed: 1.0, focus: 0.60, temp: 0.50, memory: 0.50, glow: 1.0, window: 256, cut: true, reactivity: 1.0, poseReactivity: 1.0 },
    weave:   { mode: 'loom',   palette: 'gold',     speed: 1.0, focus: 0.72, temp: 0.40, memory: 0.35, glow: 1.0, window: 256, cut: true },
    recall:  { mode: 'helix',  palette: 'magenta',  speed: 1.2, focus: 0.55, temp: 0.50, memory: 0.75, glow: 1.1, window: 320, cut: true },
    choose:  { mode: 'fork',   palette: 'phosphor', speed: 1.0, focus: 0.60, temp: 0.80, memory: 0.60, glow: 1.0, window: 256, cut: true },
    many:    { mode: 'chorus', palette: 'mono',     speed: 1.3, focus: 0.50, temp: 0.50, memory: 0.45, glow: 1.0, window: 336, cut: true },
    embody:  { mode: 'body',   palette: 'ember',    speed: 1.0, focus: 0.60, temp: 0.50, memory: 0.55, glow: 1.2, window: 256, cut: true },
    // A quiet look for long ambient stretches: slow, sharp, lingering.
    still:   { mode: 'iris',   palette: 'mono',     speed: 0.5, focus: 0.90, temp: 0.15, memory: 0.85, glow: 0.8, window: 384, cut: true },
    // Hot and restless.
    fever:   { mode: 'iris',   palette: 'magenta',  speed: 2.2, focus: 0.30, temp: 1.00, memory: 0.25, glow: 1.4, window: 192, cut: true },
    // The sliding window: no cut, the pen circles forever.
    endless: { mode: 'iris',   palette: 'cyan',     speed: 1.0, focus: 0.60, temp: 0.50, memory: 0.70, glow: 1.0, window: 384, cut: false },
  },

  create(canvas, { gl }) {
    // ── GL objects ─────────────────────────────────────────────────────────
    let progSeg = null, progFeed = null, progComp = null;
    try {
      progSeg  = compileProgram(gl, SEG_VERT, SEG_FRAG);
      progFeed = compileProgram(gl, FULLSCREEN_VERT, FEED_FRAG);
      progComp = compileProgram(gl, FULLSCREEN_VERT, COMP_FRAG);
    } catch (e) {
      if (progSeg)  gl.deleteProgram(progSeg);
      if (progFeed) gl.deleteProgram(progFeed);
      throw e;
    }
    const USeg  = makeUniformGetter(gl, progSeg);
    const UFeed = makeUniformGetter(gl, progFeed);
    const UComp = makeUniformGetter(gl, progComp);
    const vaoTri = makeFullscreenTri(gl);

    const inst = new Float32Array(MAX_INST * INST_F);
    const vaoSeg = gl.createVertexArray();
    const instBuf = gl.createBuffer();
    gl.bindVertexArray(vaoSeg);
    gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
    gl.bufferData(gl.ARRAY_BUFFER, inst.byteLength, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, INST_F * 4, i * 16);
      gl.vertexAttribDivisor(i, 1);
    }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    // Half-res targets: this frame's halo, and a ping-pong persistence pair.
    // Half-float when the context can render to it (smooth dark tails, no
    // clipping where arcs converge); RGBA8 otherwise.
    const texs = [gl.createTexture(), gl.createTexture(), gl.createTexture()];
    const fbos = [gl.createFramebuffer(), gl.createFramebuffer(), gl.createFramebuffer()];
    let useFloat = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    let targetsOk = false;
    let flip = 0;                    // which of the pair holds the last frame
    for (let i = 0; i < 3; i++) {
      gl.bindTexture(gl.TEXTURE_2D, texs[i]);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    gl.bindTexture(gl.TEXTURE_2D, null);

    // Sized by resize() — core only sizes the canvas after create() returns.
    let W = 2, H = 2;
    let M = 2;                       // backing px per unit
    let U = M / 1080;                // line-weight scale (1 at 1080p)
    let hw = 0, hh = 0;

    function allocTargets(tw, th) {
      hw = tw; hh = th;
      targetsOk = false;
      for (let attempt = 0; attempt < 2 && !targetsOk; attempt++) {
        const ifmt = useFloat ? gl.RGBA16F : gl.RGBA8;
        const type = useFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
        let ok = true;
        for (let i = 0; i < 3; i++) {
          gl.bindTexture(gl.TEXTURE_2D, texs[i]);
          gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, hw, hh, 0, gl.RGBA, type, null);
          gl.bindFramebuffer(gl.FRAMEBUFFER, fbos[i]);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texs[i], 0);
          if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) { ok = false; break; }
          gl.viewport(0, 0, hw, hh);
          gl.clearColor(0, 0, 0, 1);
          gl.clear(gl.COLOR_BUFFER_BIT);
        }
        if (ok) targetsOk = true;
        else if (useFloat) useFloat = false;   // retry once as RGBA8
        else break;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, null);
      flip = 0;
    }

    // ── The context: one slot per token ────────────────────────────────────
    const tOn     = new Uint8Array(MAX_TOK);          // slot holds a token
    const tGiven  = new Uint8Array(MAX_TOK);          // token was handed over (prompt), not written
    const tFeat   = new Float32Array(MAX_TOK * FEAT); // unit feature vector
    const tLvl    = new Float32Array(MAX_TOK);        // how loud that moment was (0..1)
    const tWarm   = new Float32Array(MAX_TOK);        // share of bass
    const tBright = new Float32Array(MAX_TOK);        // share of highs
    const tKick   = new Float32Array(MAX_TOK);
    const tSnare  = new Float32Array(MAX_TOK);
    const tHat    = new Float32Array(MAX_TOK);
    const tRad    = new Float32Array(MAX_TOK);        // eased loudness → the thread's radial profile
    const loomRow = new Float32Array(MAX_TOK * LAGS); // attention by lag, per token
    const fkX     = new Float64Array(MAX_TOK);        // fork: world position (a double: with the cut off the walk never ends)
    const fkY     = new Float64Array(MAX_TOK);

    // Tail of the previous context, handed to the next as its prompt.
    const carFeat = new Float32Array(CARRY_MAX * FEAT);
    const carLvl = new Float32Array(CARRY_MAX), carWarm = new Float32Array(CARRY_MAX), carBright = new Float32Array(CARRY_MAX);
    const carKick = new Float32Array(CARRY_MAX), carSnare = new Float32Array(CARRY_MAX), carHat = new Float32Array(CARRY_MAX);
    let carryN = 0;

    let win = 256;                   // current window (slots in play)
    let winTo = 256;                 // …and the one last asked for
    let count = 0;                   // tokens in this context
    let head = -1;                   // slot of the newest token
    let wrapped = false;             // sliding window has lapped
    let state = S_PROMPT;
    let promptLeft = 0, promptTotal = 0;
    let nWrites = 0;
    let groupStride = 1;             // 1, or CHORUS while the chorus sings

    // Layout: where each slot sits (unit space: origin screen centre, 1 = min(W,H), y down).
    const pos  = new Float32Array(MAX_TOK * 2);
    const from = new Float32Array(MAX_TOK * 2);
    const tgt  = new Float32Array(MAX_TOK * 2);
    const dimC = new Float32Array(MAX_TOK), dimF = new Float32Array(MAX_TOK), dimT = new Float32Array(MAX_TOK);
    const nrm  = new Float32Array(MAX_TOK * 2);       // unit normal to the thread at each slot
    const fin  = new Float32Array(MAX_TOK * 2);       // final drawn position
    const finA = new Float32Array(MAX_TOK);           // final drawn alpha
    const lit  = new Float32Array(MAX_TOK);           // extra light on a slot (hands, glints)
    const score = new Float32Array(MAX_TOK);
    let modeTo = -1, seeded = false;
    const wMode = new Float32Array(MODES.length);

    // Voids.
    const vx = new Float32Array(NV), vy = new Float32Array(NV), vr = new Float32Array(NV);
    const vTx = new Float32Array(NV), vTy = new Float32Array(NV), vTr = new Float32Array(NV);
    const voidU = new Float32Array(NV * 4);

    // Attention arcs: src slot → tgt slot, decaying. (Every birth time here
    // and below is a double. Rounded to a float32, half of them would land
    // just after the frame that wrote them, and a mark not yet born is no
    // mark.)
    const arcA = new Int16Array(ARC_MAX), arcB = new Int16Array(ARC_MAX);
    const arcW = new Float32Array(ARC_MAX), arcT0 = new Float64Array(ARC_MAX);
    const arcKind = new Uint8Array(ARC_MAX), arcOn = new Uint8Array(ARC_MAX);
    let arcNext = 0;

    // Feelers at the pen.
    const fanAng = new Float32Array(FAN_MAX), fanAngD = new Float32Array(FAN_MAX);
    const fanPT = new Float32Array(FAN_MAX), fanP = new Float32Array(FAN_MAX);
    const fanSub = new Float32Array(FAN_MAX), fanSubD = new Float32Array(FAN_MAX);
    let fanC = 5;

    // Fork: the walk, and the roads not taken.
    let sinceDecide = 0, camCut = false;             // (camCut: the walk has just been taken back to its start)
    const brX = new Float64Array(BR_MAX * BR_PTS), brY = new Float64Array(BR_MAX * BR_PTS);
    const brX0 = new Float64Array(BR_MAX), brY0 = new Float64Array(BR_MAX);
    const brT0 = new Float64Array(BR_MAX), brA = new Float32Array(BR_MAX), brOn = new Uint8Array(BR_MAX);
    let brNext = 0;

    // Transient pools: shock rings (kick), plucks (snare), glints (hat).
    const RING_N = 4, PLUCK_N = 4, GLINT_N = 20;
    const ringX = new Float32Array(RING_N), ringY = new Float32Array(RING_N);
    const ringT0 = new Float64Array(RING_N).fill(-99), ringAmp = new Float32Array(RING_N);
    const pluckT0 = new Float64Array(PLUCK_N).fill(-99), pluckAmp = new Float32Array(PLUCK_N);
    const glintJ = new Int16Array(GLINT_N), glintT0 = new Float64Array(GLINT_N).fill(-99);
    let ringNext = 0, pluckNext = 0, glintNext = 0;

    // Hearing.
    const specNow = new Float32Array(6), specMean = new Float32Array(6), specDev = new Float32Array(6);
    const accSpec = new Float32Array(6);
    const held = new Float32Array(9);                  // the last stretch heard: six bands, level, warm, bright
    const fq = new Float32Array(FEAT);
    let accN = 0, pulseSeen = false, specSeeded = false, dreamBeat = 0;

    // The body: gaze, hands, joints (all unit space, all eased).
    let gazeSeen = false;
    const handX = new Float32Array(2), handY = new Float32Array(2);
    const handPres = new Float32Array(2), handLost = new Float32Array(2).fill(9), handSeen = new Uint8Array(2);
    const handSlot = new Int16Array(2).fill(-1), handNear = new Float32Array(2);
    const J_N = 13;   // head shL shR elL elR wrL wrR hipL hipR knL knR anL anR
    const jx = new Float32Array(J_N), jy = new Float32Array(J_N), jw = new Float32Array(J_N);
    let bodySeen = false, whoHave = false;
    const legW = new Float32Array(2);                  // each leg's slow vote on whether it is really there
    const HEAD_PTS = 20, BV_MAX = BODY_WALK.length + HEAD_PTS + 1;
    const bodyP = new Float64Array(26);                // the body's thirteen points, x y
    const bvx = new Float32Array(BV_MAX), bvy = new Float32Array(BV_MAX), bcum = new Float32Array(BV_MAX);
    let bvN = 0, bodyHave = false, bodyK = 0;
    // Registers. The helpers that run thousands of times a frame take their
    // arguments and hand back their results through these typed arrays, not
    // through parameters, return values or closure variables: a freshly
    // computed double that crosses a function call, or is stored in a closure
    // variable, is boxed on the heap by the engine, and a typed-array store
    // never is. (Integers, object references and literals are free.)
    const out = new Float64Array(11);
    const PX = 0, PY = 1, PD = 2, PS = 3;   // a point: x, y, depth-dim, scale
    const MX = 4, MY = 5;                   // a mapped landmark
    const A0 = 6, A1 = 7;                   // arguments
    const R0 = 8, R1 = 9;                   // a second result
    const RN = 10;                          // the last random fraction drawn
    out[PD] = 1; out[PS] = 1;

    // Palette, eased so a palette change is a dissolve.
    const cTh = new Float32Array(3), cHot = new Float32Array(3), cKick = new Float32Array(3);
    const cSn = new Float32Array(3), cHat = new Float32Array(3), cLat = new Float32Array(3);
    let palSeeded = false;

    // Chorus ring centres.
    const chX = new Float32Array(CHORUS), chY = new Float32Array(CHORUS), chN = new Int16Array(CHORUS);
    for (let g = 1; g < CHORUS; g++) {
      const a = -Math.PI / 2 + (g - 1) * Math.PI / 3;
      chX[g] = Math.cos(a); chY[g] = Math.sin(a);
    }

    let nInst = 0, built = false;

    // Everything fractional that carries from one frame to the next. These
    // are fields of one object for the same reason the registers exist: a
    // fraction written to a closure variable is boxed on the heap every time,
    // while a number field of an object is overwritten in place. (Counters,
    // flags and references are free either way, and stay plain variables
    // beside the arrays they belong to. Keep this well under 128 fields: past
    // that the engine stores a literal as a dictionary, and boxes every write.)
    const me = {
      // the frame
      now: 0, dt: 0, asp: 1, aspV: 1,
      focus: 0.6, temp: 0.5, mem: 0.5, poseR: 1,
      loomW: 1,                                    // the cloth's width at the fell
      // the context's clock
      stateT: 0, promptAcc: 0,
      winHold: 9, winRun: 0,                       // how long the window asked for has stood still / is it one of a run of changes
      tokAcc: 0, tokT: 0,                          // fractional progress to the next token; when the one being written fell due
      frac: 0, fracE: 0, fracM: 0, surge: 0,       // progress to the next token: true, as the pen shows it, as the moving frames show it
      morphT: 99, retieT: 99,                      // since the form last changed / since the joins were last re-tied
      joinSeq: 1, joinRing: 0,                     // which joins are tied (one thread | seven)
      // hearing
      prevBeat: 0, prevMids: 0, prevHighs: 0,
      floorL: 0, peakL: 0,                         // the running quiet and loud of what is being heard
      lvlSlow: 0, lvlFlux: 0,                      // …and how much it has been changing
      kickEnv: 0, snareEnv: 0, hatEnv: 0, bassS: 0, midsS: 0,
      heard: 0, dreamMix: 1, dreamPh: 0, cutFlash: 0, intake: 0,
      // the token being gathered, and the one about to be written
      accKick: 0, accSnare: 0, accHat: 0, accLvl: 0,
      qLvl: 0, qWarm: 0, qBright: 0, qKick: 0, qSnare: 0, qHat: 0,
      radS: 0, radS1: 0, radLive: 0,               // radial profile: last written (two-stage ease), and under the pen
      // the pen: the fork's walk, and where "now" is drawn
      penX: 0, penY: 0, heading: 0, headingT: 0, camX: 0, camY: 0, camPX: 0, camPY: 0,
      penPX: 0, penPY: 0, tanX: 1, tanY: 0,
      penOX: 0, penOY: 0, tanTX: 1, tanTY: 0,      // …as the layout places it
      penFX: 0, penFY: 0, penHold: 0,              // …where it stood when the form last changed (and whether it stood anywhere)
      roll: 0, rollV: 0,
      // the helix's view and the knot's attitude (set by the layout each frame)
      hxYawC: 1, hxYawS: 0, hxPitC: 1, hxPitS: 0, hxRho: 0.4,
      knCz: 1, knSz: 0, knCy: 1, knSy: 0, knCx: 1, knSx: 0,
      // the body
      gazeX: 0, gazeY: 0, gazeLost: 9,
      bodyPres: 0, bodyLost: 9,
      poseStamp: -1, poseStale: 9,                 // the pose frame's own clock: has a detection landed lately?
      psI: 1, psX: 0, psY: 0,                      // the host's scale (inverted) and shift of the figure, to get back to the camera's frame
      whoX: 0, whoY: 0, whoW: 0,                   // whoever is being followed: their shoulders, and how sure
      headCx: 0, headCy: -0.2, headR: 0.07,
      bodyE: 0, bodyTotal: 0,
      poseK: 1,                                    // joint easing this frame
    };
    // (A field is only kept in place once it has held a fraction: give each
    // of them that history now, so none changes its kind in the middle of a set.)
    for (const k in me) { const v = me[k]; me[k] = 0.5; me[k] = v; }

    // What render() reads: update() leaves each uniform's value in a small
    // typed array of its own, and render() uploads it from there. (Handed to
    // gl.uniform1f as a number, a fraction would be boxed on the way in.)
    const f1 = () => new Float32Array(1), f2 = () => new Float32Array(2);
    const scratch = {
      haloPad: f1(), aspect: f1(),                                         // set by resize()
      center: f2(), shift: f2(), zoom: f1(), swirl: f1(), decay: f1(), floor: f1(),   // persistence
      time: f1(), vig: f2(), glow: f1(), rim: f1(), rimRot: f1(), chroma: f1(), latAmt: f1(),   // composite
    };

    // Deterministic xorshift — the fx never touches Math.random, so a given
    // run of audio draws the same thread. rnd() leaves a fraction, 0..1, in
    // out[RN]; the two integer forms (flat, and skewed toward 0) return theirs.
    const seed = new Int32Array([0x2F6E2B1]);
    function rnd() {
      let s = seed[0];
      s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
      seed[0] = s;
      out[RN] = (s >>> 0) / 4294967296;
    }
    function rndInt(n) { rnd(); return (out[RN] * n) | 0; }
    function rndSkew(n) { rnd(); const a = out[RN]; rnd(); return (a * out[RN] * n) | 0; }
    function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
    function ease(t) { return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t); }

    // ── Context bookkeeping ────────────────────────────────────────────────
    function slotAtAge(a) {
      // Slot of the token `a` steps before the head, or -1.
      if (a < 0 || head < 0) return -1;
      let j = head - a;
      if (j < 0) {
        if (!wrapped) return -1;
        j += win;
        if (j <= head) return -1;
      }
      return tOn[j] ? j : -1;
    }

    // The token before slot j in its thread (stride 1 = the one thread,
    // CHORUS = its ring), or -1 at a loose end — including the seam where the
    // newest token meets the oldest once the window slides.
    function prevInThread(j, st) {
      let p = j - st;
      if (p >= 0) {
        if (wrapped && head >= p && head < j) return -1;
      } else {
        if (!wrapped) return -1;
        p = st === 1 ? win - 1 : j + st * (Math.ceil((win - j) / st) - 1);
        if (head >= p || head < j) return -1;
      }
      return tOn[p] ? p : -1;
    }

    // The newest token on slot j's ring of the chorus — that ring's own
    // "now" — or -1 while it has none. (Two rounds back: see the seam, above.)
    function ringHead(j) {
      const g = j % CHORUS;
      for (let a = 0; a < 2 * CHORUS; a++) {
        const k = slotAtAge(a);
        if (k >= 0 && k % CHORUS === g) return k;
      }
      return -1;
    }

    function gatherCarry(n) {
      if (n > CARRY_MAX) n = CARRY_MAX;
      if (n > count) n = count;
      let k = 0;
      for (let a = n - 1; a >= 0; a--) {
        const j = slotAtAge(a);
        if (j < 0) continue;
        const jb = j * FEAT, kb = k * FEAT;
        for (let f = 0; f < FEAT; f++) carFeat[kb + f] = tFeat[jb + f];
        carLvl[k] = tLvl[j]; carWarm[k] = tWarm[j]; carBright[k] = tBright[j];
        carKick[k] = tKick[j]; carSnare[k] = tSnare[j]; carHat[k] = tHat[j];
        k++;
      }
      carryN = k;
    }

    // Keep only the newest n of the tokens being carried over.
    function trimCarry(n) {
      const d = carryN - n;
      if (d <= 0) return;
      carFeat.copyWithin(0, d * FEAT, carryN * FEAT);
      carLvl.copyWithin(0, d, carryN); carWarm.copyWithin(0, d, carryN); carBright.copyWithin(0, d, carryN);
      carKick.copyWithin(0, d, carryN); carSnare.copyWithin(0, d, carryN); carHat.copyWithin(0, d, carryN);
      carryN = n;
    }

    function beginContext() {
      tOn.fill(0);
      arcOn.fill(0);
      brOn.fill(0);
      count = 0; head = -1; wrapped = false; me.penHold = 0;
      me.penX = 0; me.penY = 0; me.heading = 0; me.headingT = 0; me.camX = 0; me.camY = 0; sinceDecide = 0; camCut = true;
      me.tokAcc = 0; me.radS = 0; me.radS1 = 0;
      promptTotal = carryN > 0 ? carryN : Math.round(win * 0.36);
      if (promptTotal > win - 8) promptTotal = win - 8;
      promptLeft = promptTotal; me.promptAcc = 0;
      state = S_PROMPT; me.stateT = 0;
      rerollFan();
    }

    // Attention for the token in slot j. Every earlier token is scored by how
    // much it sounded like this one; then a handful of heads, each looking a
    // different distance back, light an arc to the best match in their range.
    // A groove that repeats strings arcs right across the context; something
    // new finds nothing far back, and only its recent past answers.
    function attend(j, gain) {
      const jb = j * FEAT, beta = 2 + 14 * me.focus, G = groupStride, jg = j % G;
      let gmax = 0;
      for (let i = 0; i < win; i++) {
        let sc = 0;
        if (tOn[i] && i !== j && (G === 1 || (i % G) === jg)) {
          const ib = i * FEAT;
          let dot = 0;
          for (let k = 0; k < FEAT; k++) dot += tFeat[jb + k] * tFeat[ib + k];
          sc = Math.exp(beta * (dot - 1)) * (tLvl[i] + 0.06);
          if (sc > gmax) gmax = sc;
        }
        score[i] = sc;
      }
      // The loom's weft for this token: the same scores by lag, lightly combed.
      const lb = j * LAGS, inv = gmax > 0 ? 1 / gmax : 0;
      const i1 = slotAtAge(1);
      let prev = 0, cur = i1 >= 0 ? score[i1] * inv : 0;
      for (let l = 0; l < LAGS; l++) {
        const i2 = slotAtAge(l + 2);
        const nxt = i2 >= 0 ? score[i2] * inv : 0;
        loomRow[lb + l] = 0.22 * prev + 0.56 * cur + 0.22 * nxt;
        prev = cur; cur = nxt;
      }
      if (gmax <= 0 || gain <= 0) return;
      const kind = tKick[j] > 0.3 ? 1 : tSnare[j] > 0.3 ? 2 : tHat[j] > 0.3 ? 3 : 0;
      const K = Math.max(2, Math.round((12 - 8 * me.focus) * (kind ? 1 : 0.5)));
      const gam = 0.6 + 2.4 * me.focus;
      const base = gain * (0.34 + 0.66 * tLvl[j]) * (kind ? 1 : 0.6);
      const span = count - 1;
      for (let h = 0; h < K; h++) {
        const lo = 1 + Math.floor(span * Math.pow(h / K, 1.8));
        let hi = 1 + Math.floor(span * Math.pow((h + 1) / K, 1.8));
        if (hi <= lo) hi = lo + 1;
        let bi = -1, bs = 0;
        for (let a = lo; a < hi && a <= span; a++) {
          const i = slotAtAge(a);
          if (i >= 0 && score[i] > bs) { bs = score[i]; bi = i; }
        }
        if (bi < 0) continue;
        const al = base * Math.pow(bs * inv, gam) * (1 - 0.3 * h / K);
        if (al < 0.04) continue;
        const n = arcNext; arcNext = (arcNext + 1) % ARC_MAX;
        arcA[n] = j; arcB[n] = bi; arcW[n] = al; arcT0[n] = me.tokT; arcKind[n] = kind; arcOn[n] = 1;
      }
    }

    // The feelers at the pen: a few possible next steps, each with a weight.
    // Temperature sets how many there are, how widely they spread, and how
    // evenly the weight is shared between them.
    function rerollFan() {
      fanC = 3 + Math.round(me.temp * 4);
      const spread = 0.25 + me.temp * 0.85;
      const T = 0.18 + me.temp * 1.5;
      let sum = 0;
      for (let c = 0; c < fanC; c++) {
        const u = fanC > 1 ? c / (fanC - 1) * 2 - 1 : 0;
        rnd(); fanAng[c] = u * spread * (0.85 + 0.3 * out[RN]);
        rnd(); const sub = 0.30 + 0.45 * out[RN];
        rnd(); fanSub[c] = sub * (out[RN] < 0.5 ? -1 : 1);
        rnd(); const e = Math.exp((-1.4 * u * u + (out[RN] - 0.5) * 2.2) / T);
        fanPT[c] = e; sum += e;
      }
      for (let c = 0; c < fanC; c++) fanPT[c] /= sum;
      for (let c = fanC; c < FAN_MAX; c++) fanPT[c] = 0;
    }
    // Between re-rolls the weights only wander.
    function driftFan() {
      if (3 + Math.round(me.temp * 4) !== fanC) { rerollFan(); return; }
      let sum = 0;
      for (let c = 0; c < fanC; c++) {
        rnd(); fanPT[c] *= Math.exp((out[RN] - 0.5) * 0.7); sum += fanPT[c];
        rnd(); fanAng[c] += (out[RN] - 0.5) * 0.07;
      }
      if (sum > 0) for (let c = 0; c < fanC; c++) fanPT[c] /= sum;
    }

    // Fork: one of the feelers is taken; the rest stay where they stood, as
    // ghosts, and the thread goes on without them.
    function decide() {
      rnd();
      let r = out[RN], pick = 0;
      for (; pick < fanC - 1; pick++) { r -= fanPT[pick]; if (r <= 0) break; }
      for (let c = 0; c < fanC; c++) {
        if (c === pick || fanP[c] < 0.02) continue;
        const b = brNext; brNext = (brNext + 1) % BR_MAX;
        const step = (0.12 + 0.22 * Math.sqrt(fanP[c])) / BR_PTS;
        let x = me.penX, y = me.penY;
        for (let p = 0; p < BR_PTS; p++) {
          const ang = me.heading + fanAngD[c] * Math.min(1, (p + 1) / BR_PTS * 1.3);
          x += Math.cos(ang) * step; y += Math.sin(ang) * step;
          brX[b * BR_PTS + p] = x; brY[b * BR_PTS + p] = y;
        }
        brX0[b] = me.penX; brY0[b] = me.penY;
        brT0[b] = me.now; brA[b] = 0.30 + 0.70 * Math.sqrt(fanP[c]); brOn[b] = 1;
      }
      me.headingT = clamp(me.heading + fanAng[pick] * 0.8 - me.penY * 1.5, -0.75, 0.75);
      sinceDecide = 0;
      rerollFan();
    }

    // Place the token described by fq[] / q* in the next slot.
    function putToken(given) {
      const j = wrapped ? (head + 1) % win : count;
      if (wrapped) {
        // Overwriting the oldest token: anything that pointed at it lets go.
        for (let i = 0; i < ARC_MAX; i++) if (arcOn[i] && (arcA[i] === j || arcB[i] === j)) arcOn[i] = 0;
      }
      const jb = j * FEAT;
      for (let f = 0; f < FEAT; f++) tFeat[jb + f] = fq[f];
      tLvl[j] = me.qLvl; tWarm[j] = me.qWarm; tBright[j] = me.qBright;
      tKick[j] = me.qKick; tSnare[j] = me.qSnare; tHat[j] = me.qHat;
      // The thread's radial profile is the loudness it heard, eased so it
      // reads as an envelope rather than a saw.
      me.radS1 += (me.qLvl - me.radS1) * 0.5;
      me.radS += (me.radS1 - me.radS) * 0.5;
      tRad[j] = me.radS;
      tGiven[j] = given; tOn[j] = 1;
      me.penX += Math.cos(me.heading) * FORK_STEP; me.penY += Math.sin(me.heading) * FORK_STEP;
      fkX[j] = me.penX; fkY[j] = me.penY;
      head = j;
      if (count < win) count++;
      nWrites++; sinceDecide++;
      attend(j, given ? 0.3 : 1);
      driftFan();
      if (!wrapped && count >= win) {
        if (state === S_LIVE) { state = S_FULL; me.stateT = 0; }
      }
    }

    function normalizeFq() {
      let n2 = 0;
      for (let f = 0; f < FEAT; f++) n2 += fq[f] * fq[f];
      if (n2 > 1e-6) { const inv = 1 / Math.sqrt(n2); for (let f = 0; f < FEAT; f++) fq[f] *= inv; }
      else for (let f = 0; f < FEAT; f++) fq[f] = 0;
    }

    // With nothing to hear, the thread is written from a slow internal
    // pattern: six drifting bands and a soft alternating pulse whose period
    // wanders, so attention still has structure to find.
    function dreamToken() {        // how much of the token is dream, 0..1 = out[A0]
      const mix = out[A0], n = nWrites;
      me.dreamPh += 1 / (8 + 3 * Math.sin(n * 0.011));
      let k = 0, s = 0;
      if (me.dreamPh >= 1) { me.dreamPh -= 1; dreamBeat++; if (dreamBeat & 1) s = 0.55; else k = 0.65; }
      const h = ((n * 7) % 5) < 2 ? 0.3 : 0;
      const keep = 1 - mix;
      for (let b = 0; b < 6; b++) fq[b] = fq[b] * keep + (0.5 + 0.5 * Math.sin(n * DREAM_W[b] + DREAM_P[b])) * 0.6 * mix;
      fq[6] = fq[6] * keep + k * 1.6 * mix; fq[7] = fq[7] * keep + s * 1.6 * mix; fq[8] = fq[8] * keep + h * 1.1 * mix;
      fq[9] *= keep; fq[10] *= keep;
      const lvl = 0.34 + 0.22 * Math.sin(n * 0.047) + 0.25 * Math.max(k, s);
      fq[11] = fq[11] * keep + lvl * 0.6 * mix;
      me.qLvl = me.qLvl * keep + lvl * mix;
      me.qWarm = me.qWarm * keep + (0.5 + 0.4 * Math.sin(n * 0.05)) * mix;
      me.qBright = me.qBright * keep + (0.3 + 0.3 * Math.sin(n * 0.031 + 1)) * mix;
      me.qKick = Math.max(me.qKick * keep, k * mix); me.qSnare = Math.max(me.qSnare * keep, s * mix); me.qHat = Math.max(me.qHat * keep, h * mix);
    }

    // Nothing heard so far counts toward the next token.
    function forget() {
      accN = 0; me.accKick = 0; me.accSnare = 0; me.accHat = 0; me.accLvl = 0;
      accSpec.fill(0);
    }

    // Build fq[] / q* from what was heard since the last token. Each band is
    // described by how far it stands from its own recent average, in units
    // of its own recent variation — so a token says "what was different
    // about this moment", whatever the level or the tone of the source.
    function hearToken(audio) {
      const pitchClass = +audio.pitchClass || 0, pitchConf = +audio.pitchConf || 0, dreamMix = me.dreamMix;
      if (accN > 0) {
        const inv = 1 / accN;
        let sum = 0.05;
        for (let b = 0; b < 6; b++) {
          const v = accSpec[b] * inv;
          sum += v;
          let z = (v - specMean[b]) / (specDev[b] + 0.012);
          z = z < -2 ? -2 : z > 4 ? 4 : z;
          held[b] = 0.5 + 0.25 * z;
        }
        held[6] = me.accLvl * inv;
        held[7] = (accSpec[0] + accSpec[1]) * inv / sum;
        held[8] = (accSpec[4] + accSpec[5]) * inv / sum;
      }
      // (With several tokens to a frame the later ones find nothing new: they
      // repeat the stretch just heard, without its drums.)
      for (let b = 0; b < 6; b++) fq[b] = held[b];
      me.qKick = me.accKick; me.qSnare = me.accSnare; me.qHat = me.accHat;
      fq[6] = me.qKick * 1.6; fq[7] = me.qSnare * 1.6; fq[8] = me.qHat * 1.1;
      const pc = pitchConf > 0.2 ? Math.min(1, pitchConf) * 1.2 : 0;
      fq[9] = Math.cos(TAU * pitchClass) * pc; fq[10] = Math.sin(TAU * pitchClass) * pc;
      me.qLvl = clamp(held[6] + 0.35 * Math.max(me.qKick, me.qSnare * 0.7, me.qHat * 0.4), 0, 1);
      fq[11] = me.qLvl * 0.6;
      me.qWarm = held[7]; me.qBright = held[8];
      if (dreamMix > 0.01) { out[A0] = dreamMix; dreamToken(); }
      normalizeFq();
      forget();
    }

    function carryToken(k) {
      const kb = k * FEAT;
      for (let f = 0; f < FEAT; f++) fq[f] = carFeat[kb + f];
      me.qLvl = carLvl[k]; me.qWarm = carWarm[k]; me.qBright = carBright[k];
      me.qKick = carKick[k]; me.qSnare = carSnare[k]; me.qHat = carHat[k];
    }

    // ── Pose mapping (allocation-free twin of video.js lmToCanvas) ─────────
    function mapLm(lm) {
      let x = lm.x * W, y = lm.y * H;
      const rot = getRotation();
      if (rot !== 0) {
        const cx = W / 2, cy = H / 2, dx = x - cx, dy = y - cy;
        if (rot === 90) { x = cx - dy; y = cy + dx; }
        else if (rot === 180) { x = cx - dx; y = cy - dy; }
        else if (rot === 270) { x = cx + dy; y = cy - dx; }
      }
      if (getMirror()) x = W - x;
      out[MX] = (x - W / 2) / M; out[MY] = (y - H / 2) / M;
    }

    // A landmark to follow: confident, and in view (a joint the camera cannot
    // see is extrapolated to well outside its frame). In view is on the
    // screen or in the camera's frame — the host has already scaled and
    // shifted the figure the way the performer set it up, so a joint that
    // set-up brings onto the screen is one they asked for, and one it pushes
    // off is still in shot.
    function seen(lm, vmin) {
      if (!lm || lm.visibility <= vmin) return false;
      let x = lm.x, y = lm.y;
      if (x > -0.04 && x < 1.04 && y > -0.04 && y < 1.04) return true;
      x = 0.5 + (x - 0.5 - me.psX) * me.psI; y = 0.5 + (y - 0.5 - me.psY) * me.psI;
      return x > -0.04 && x < 1.04 && y > -0.04 && y < 1.04;
    }

    // How much person p looks like someone facing the camera, 0..1 → out[A0];
    // the size of their shoulders → out[A1], and where they are → out[R0..R1].
    // Too small (in the camera's frame, whatever size the host draws them),
    // a shoulder line nearer upright than level, a head that is not above
    // the shoulders: each takes it toward 0.
    function judge(p) {
      out[A0] = 0; out[A1] = 0;
      const sh = p && p.shoulders;
      if (!sh || !seen(sh.l, 0.4) || !seen(sh.r, 0.4)) return;
      mapLm(sh.l); const lx = out[MX], ly = out[MY];
      mapLm(sh.r); const rx = out[MX], ry = out[MY];
      const dx = rx - lx, dy = ry - ly, span = Math.sqrt(dx * dx + dy * dy);
      if (span < 1e-4) return;
      let w = (span * me.psI - 0.07) / 0.06;
      w = w <= 0 ? 0 : w >= 1 ? 1 : w * w * (3 - 2 * w);
      const adx = dx < 0 ? -dx : dx, ady = dy < 0 ? -dy : dy;
      let lv = (1.19 * adx - ady) / (0.35 * adx + 1e-6);
      lv = lv <= 0 ? 0 : lv >= 1 ? 1 : lv * lv * (3 - 2 * lv);
      w *= lv;
      const my = (ly + ry) * 0.5;
      if (seen(p.head, 0.3)) {
        mapLm(p.head);
        let up = ((my - out[MY]) / span - 0.08) / 0.08;
        up = up <= 0 ? 0 : up >= 1 ? 1 : up * up * (3 - 2 * up);
        w *= up;
      } else w *= 0.7;
      out[A0] = w; out[A1] = span; out[R0] = (lx + rx) * 0.5; out[R1] = my;
    }

    function joint(i, lm) {
      // Ease joint i toward landmark lm; its weight follows its visibility.
      const ok = seen(lm, 0.3);
      const vis = ok ? lm.visibility : 0;          // (seen: so above 0.3, or not a figure at all — taken as plain "there")
      const wT = ok ? (vis > 0.3 ? Math.min(1, (vis - 0.3) / 0.35) : 1) : 0;
      const fresh = !bodySeen || jw[i] < 0.02;   // (re)appearing: start where it is
      jw[i] += (wT - jw[i]) * (1 - Math.exp(-me.dt * (wT > jw[i] ? 5 : 2)));
      if (ok) {
        mapLm(lm);
        if (fresh) { jx[i] = out[MX]; jy[i] = out[MY]; }
        else { jx[i] += (out[MX] - jx[i]) * me.poseK; jy[i] += (out[MY] - jy[i]) * me.poseK; }
      }
    }

    function readPose(pose) {
      const dt = me.dt, time = me.now, poseR = me.poseR;
      const pk = Math.min(1, poseR);
      const ppl = (poseR > 0 && pose && pose.people && pose.people.length) ? pose.people : null;
      // The host's own scale and shift of the figure (see seen()).
      let v = pose ? +pose.poseScale : 1;   me.psI = v > 0.01 && v < 100 ? 1 / v : 1;
      v = pose ? +pose.poseOffsetX : 0;     me.psX = v > -10 && v < 10 ? v : 0;
      v = pose ? +pose.poseOffsetY : 0;     me.psY = v > -10 && v < 10 ? v : 0;
      // Is anyone actually there? When the performer is lost the host goes on
      // handing out the last pose: for its linger time, which is the
      // performer's to set — and for good, if that linger is off or the
      // camera has stalled. That last is a statue. The frame's timestamp only
      // moves when a detection lands, so once it has stood still for longer
      // than any linger there is nobody to follow.
      const stamp = pose ? +pose.timestamp : 0;
      if (stamp - stamp !== 0) me.poseStale = 0;            // (a frame with no clock is taken on trust)
      else if (stamp !== me.poseStamp) { me.poseStamp = stamp; me.poseStale = 0; }
      else me.poseStale += dt;
      const live = !!ppl && me.poseStale < POSE_STALE;

      // Whom to follow: whoever looks most like a person, by size — staying
      // with the one already followed unless clearly outdone.
      let person = null, plaus = 0;
      if (live) {
        let best = 0;
        for (let i = 0; i < ppl.length && i < 4; i++) {
          judge(ppl[i]);
          let sc = out[A0] * out[A1];
          if (!(sc > 0)) continue;
          if (whoHave) { const ex = (out[R0] - me.whoX) * me.psI, ey = (out[R1] - me.whoY) * me.psI; if (ex * ex + ey * ey < 0.012) sc *= 1.6; }
          if (sc > best) { best = sc; person = ppl[i]; plaus = out[A0]; }
        }
        if (person) { judge(person); me.whoX = out[R0]; me.whoY = out[R1]; whoHave = true; }
      }
      me.whoW += (plaus - me.whoW) * (1 - Math.exp(-dt * (plaus > me.whoW ? 4 : 2)));
      const pw = pk * me.whoW;

      // Gaze: the void looks at the performer's head; with nobody there it
      // wanders a little on its own.
      let gx = 0.016 * Math.sin(time * 0.23), gy = 0.012 * Math.sin(time * 0.17 + 1.3);
      const hd = person && person.head;
      if (seen(hd, 0.3)) {
        mapLm(hd);
        let tx = out[MX] * 0.2, ty = out[MY] * 0.2;
        const l = Math.sqrt(tx * tx + ty * ty);
        if (l > 0.07) { tx *= 0.07 / l; ty *= 0.07 / l; }
        gx += (tx - gx) * pw; gy += (ty - gy) * pw; me.gazeLost = 0; gazeSeen = true;
      } else {
        me.gazeLost += dt;
        if (gazeSeen && live && me.gazeLost < 0.6) { gx = me.gazeX; gy = me.gazeY; }   // hold through a blink
      }
      const gk = 1 - Math.exp(-dt * 3);
      me.gazeX += (gx - me.gazeX) * gk; me.gazeY += (gy - me.gazeY) * gk;

      // Hands: two more attention heads. (Slow to arrive — in a tight framing
      // the detector will confidently place a wrist that is out of shot.)
      for (let s = 0; s < 2; s++) {
        const w = person && person.wrists ? (s === 0 ? person.wrists.l : person.wrists.r) : null;
        if (seen(w, 0.35)) {
          mapLm(w);
          if (!handSeen[s] || handPres[s] < 0.02) { handX[s] = out[MX]; handY[s] = out[MY]; }
          else { const k = 1 - Math.exp(-dt * 12); handX[s] += (out[MX] - handX[s]) * k; handY[s] += (out[MY] - handY[s]) * k; }
          handSeen[s] = 1; handLost[s] = 0;
        } else handLost[s] += dt;
        const t = handSeen[s] && live && handLost[s] < 0.5 ? pw : 0;
        handPres[s] += (t - handPres[s]) * (1 - Math.exp(-dt * (t > handPres[s] ? 2.5 : 1.6)));
      }

      // Body joints. These are followed whatever form is showing, so the
      // figure the body form comes back to is whoever is in front of the
      // camera now, not whoever was there when it was last on screen.
      if (person) {
        me.poseK = bodySeen ? 1 - Math.exp(-dt * 10) : 1;
        const sh = person.shoulders;
        joint(0, person.head);
        joint(1, sh.l); joint(2, sh.r);
        joint(3, person.elbows && person.elbows.l); joint(4, person.elbows && person.elbows.r);
        joint(5, person.wrists && person.wrists.l); joint(6, person.wrists && person.wrists.r);
        joint(7, person.hips && person.hips.l); joint(8, person.hips && person.hips.r);
        joint(9, person.knees && person.knees.l); joint(10, person.knees && person.knees.r);
        joint(11, person.ankles && person.ankles.l); joint(12, person.ankles && person.ankles.r);
        // Legs are the least trustworthy thing in the frame: behind an
        // instrument or below the frame they are still reported, at a
        // confidence that flickers. Each leg has to be there for about a
        // second before it is drawn.
        for (let s = 0; s < 2; s++) {
          const ok = person.knees && person.ankles
            && seen(s ? person.knees.r : person.knees.l, 0.5) && seen(s ? person.ankles.r : person.ankles.l, 0.5);
          legW[s] += ((ok ? 1 : 0) - legW[s]) * (1 - Math.exp(-dt * (ok ? 1 : 2.5)));
        }
        bodySeen = true; me.bodyLost = 0;
      } else me.bodyLost += dt;
      const bt = person ? pw : (bodySeen && live && me.bodyLost < 0.5 ? me.bodyPres : 0);
      me.bodyPres += (bt - me.bodyPres) * (1 - Math.exp(-dt * (bt > me.bodyPres ? 2.6 : 1.1)));
    }

    // The body as one line: out along each limb and back, round the torso,
    // closing in a loop about the head. A joint that is not in view pulls
    // its limb back into the joint above it, so a seated player is a torso,
    // arms and a head with no stray legs.
    function buildBody() {
      bvN = 0;
      const sLx = jx[1], sLy = jy[1], sRx = jx[2], sRy = jy[2];
      const span = Math.sqrt((sRx - sLx) * (sRx - sLx) + (sRy - sLy) * (sRy - sLy));
      if (span < 0.015) return false;
      const nx = (sLx + sRx) / 2, ny = (sLy + sRy) / 2;
      // "Down" for this body: away from the head (falls back to screen-down).
      let dx = nx - jx[0], dy = ny - jy[0];
      const dl = Math.sqrt(dx * dx + dy * dy);
      if (jw[0] > 0.3 && dl > 0.01) { dx /= dl; dy /= dl; } else { dx = 0; dy = 1; }
      const torso = span * 1.35;
      // Limbs collapse toward their parent as visibility goes.
      const eLx = sLx + (jx[3] - sLx) * jw[3], eLy = sLy + (jy[3] - sLy) * jw[3];
      const eRx = sRx + (jx[4] - sRx) * jw[4], eRy = sRy + (jy[4] - sRy) * jw[4];
      const wLx = eLx + (jx[5] - eLx) * jw[5] * jw[3], wLy = eLy + (jy[5] - eLy) * jw[5] * jw[3];
      const wRx = eRx + (jx[6] - eRx) * jw[6] * jw[4], wRy = eRy + (jy[6] - eRy) * jw[6] * jw[4];
      // Hips: the real ones when seen, an estimate hanging off the shoulders when not.
      const hLx = (sLx + dx * torso) + (jx[7] - (sLx + dx * torso)) * jw[7];
      const hLy = (sLy + dy * torso) + (jy[7] - (sLy + dy * torso)) * jw[7];
      const hRx = (sRx + dx * torso) + (jx[8] - (sRx + dx * torso)) * jw[8];
      const hRy = (sRy + dy * torso) + (jy[8] - (sRy + dy * torso)) * jw[8];
      let gL = (legW[0] - 0.55) / 0.3, gR = (legW[1] - 0.55) / 0.3;
      gL = gL <= 0 ? 0 : gL >= 1 ? 1 : gL * gL * (3 - 2 * gL);
      gR = gR <= 0 ? 0 : gR >= 1 ? 1 : gR * gR * (3 - 2 * gR);
      const kwL = jw[9] * jw[7] * gL, kwR = jw[10] * jw[8] * gR;
      const kLx = hLx + (jx[9] - hLx) * kwL, kLy = hLy + (jy[9] - hLy) * kwL;
      const kRx = hRx + (jx[10] - hRx) * kwR, kRy = hRy + (jy[10] - hRy) * kwR;
      const aLx = kLx + (jx[11] - kLx) * jw[11] * kwL, aLy = kLy + (jy[11] - kLy) * jw[11] * kwL;
      const aRx = kRx + (jx[12] - kRx) * jw[12] * kwR, aRy = kRy + (jy[12] - kRy) * jw[12] * kwR;
      // Head: centred on the nose when seen, else riding above the neck.
      const hr = clamp(span * 0.36, 0.03, 0.13);
      const hcx = (nx - dx * hr * 1.9) + (jx[0] - (nx - dx * hr * 1.9)) * jw[0];
      const hcy = (ny - dy * hr * 1.9) + (jy[0] - (ny - dy * hr * 1.9)) * jw[0];
      me.headCx = hcx; me.headCy = hcy; me.headR = hr;

      bodyP[0] = nx;   bodyP[1] = ny;
      bodyP[2] = sLx;  bodyP[3] = sLy;  bodyP[4] = eLx;  bodyP[5] = eLy;  bodyP[6] = wLx;  bodyP[7] = wLy;
      bodyP[8] = hLx;  bodyP[9] = hLy;  bodyP[10] = kLx; bodyP[11] = kLy; bodyP[12] = aLx; bodyP[13] = aLy;
      bodyP[14] = hRx; bodyP[15] = hRy; bodyP[16] = kRx; bodyP[17] = kRy; bodyP[18] = aRx; bodyP[19] = aRy;
      bodyP[20] = sRx; bodyP[21] = sRy; bodyP[22] = eRx; bodyP[23] = eRy; bodyP[24] = wRx; bodyP[25] = wRy;
      let n = 0;
      for (; n < BODY_WALK.length; n++) { bvx[n] = bodyP[2 * BODY_WALK[n]]; bvy[n] = bodyP[2 * BODY_WALK[n] + 1]; }
      // Then a loop around the head (the void's rim), starting on the neck side.
      const a0 = Math.atan2(ny - hcy, nx - hcx), lr = hr * 1.16;
      for (let i = 0; i <= HEAD_PTS; i++, n++) {
        const a = a0 + TAU * i / HEAD_PTS;
        bvx[n] = hcx + Math.cos(a) * lr; bvy[n] = hcy + Math.sin(a) * lr;
      }
      bvN = n;
      bcum[0] = 0;
      for (let i = 1; i < bvN; i++) {
        const ex = bvx[i] - bvx[i - 1], ey = bvy[i] - bvy[i - 1];
        bcum[i] = bcum[i - 1] + Math.sqrt(ex * ex + ey * ey);
      }
      return bcum[bvN - 1] > 1e-4;
    }

    // The knot the thread ties when it has no body to wear: a trefoil, one
    // full traversal per context, so it closes on itself as the window fills.
    function knotPt() {            // how far along, 0..1 = out[A0]
      const t = TAU * out[A0];
      const x0 = Math.sin(t) + 2 * Math.sin(2 * t);
      const y0 = Math.cos(t) - 2 * Math.cos(2 * t);
      const z0 = -Math.sin(3 * t);
      const x = x0 * me.knCz - y0 * me.knSz, y = x0 * me.knSz + y0 * me.knCz;
      const x1 = x * me.knCy + z0 * me.knSy, z1 = -x * me.knSy + z0 * me.knCy;
      const y1 = y * me.knCx - z1 * me.knSx, z2 = y * me.knSx + z1 * me.knCx;
      const p = 1 / (1 + z2 * 0.07);
      const K = 0.112, d = 0.80 - z2 * 0.28;
      out[PX] = x1 * K * p; out[PY] = y1 * K * p; out[PD] = d < 0.35 ? 0.35 : d > 1 ? 1 : d;
    }

    // The body form: a point some way along the thread's path — the knot, the
    // performer's body, or (while someone is arriving or leaving) somewhere
    // between the two. `seek` restarts the walk along the body path; without
    // it the position must not decrease between calls.
    function bodyPt(seek) {        // how far along, 0..1 = out[A0]
      const s = out[A0];
      knotPt();
      if (!bodyHave) return;
      const want = s * me.bodyTotal;
      if (seek) bodyK = 0;
      while (bodyK < bvN - 2 && bcum[bodyK + 1] < want) bodyK++;
      const sl = bcum[bodyK + 1] - bcum[bodyK];
      let u = sl > 1e-6 ? (want - bcum[bodyK]) / sl : 0;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const bx = bvx[bodyK] + (bvx[bodyK + 1] - bvx[bodyK]) * u;
      const by = bvy[bodyK] + (bvy[bodyK + 1] - bvy[bodyK]) * u;
      out[PX] += (bx - out[PX]) * me.bodyE; out[PY] += (by - out[PY]) * me.bodyE; out[PD] += (1 - out[PD]) * me.bodyE;
    }

    // The loom's cloth: a sheet receding upward from the fell (t = 0, where
    // the newest pass is laid) toward the cloth beam (t = 1).
    function loomPt() {            // across the cloth = out[A0], t = out[A1]
      const xl = out[A0], t = out[A1];
      const s1 = 1 / 1.62;
      const s = 1 / (1 + 0.62 * t);
      const f = (s - s1) / (1 - s1);
      const billow = 0.010 * Math.sin(xl * 6.0 + me.now * 1.2 + t * 5.0) * (0.25 + me.bassS * 1.4 + me.kickEnv * 0.8) * Math.min(1, t * 2.5);
      const ps = 0.60 + 0.40 * f;
      out[PS] = ps; out[PX] = xl * ps; out[PY] = -0.40 + 0.74 * f + billow;
    }

    // The helix: a point some tokens back from the pen (the pen is 0).
    function helixPt() {           // tokens back = out[A0], radial profile = out[A1]
      const a = out[A0];
      const ph = 0.6 - a * TAU / HX_TURN + me.roll;
      const rho = me.hxRho * (1 + 0.07 * out[A1]);
      const x = Math.cos(ph) * rho, y = Math.sin(ph) * rho, z = a * HX_DZ;
      const x1 = x * me.hxYawC + z * me.hxYawS, z1 = -x * me.hxYawS + z * me.hxYawC;
      const y1 = y * me.hxPitC - z1 * me.hxPitS, z2 = y * me.hxPitS + z1 * me.hxPitC;
      const s = 1 / (1 + Math.max(-0.4, z2)), d = s * 1.25;
      out[PX] = x1 * s; out[PY] = y1 * s; out[PD] = d < 0.12 ? 0.12 : d > 1 ? 1 : d;
    }

    // ── Layouts: where every slot goes, where the pen is, where the void(s) sit
    function layout(mode) {
      const time = me.now;
      const breath = 1 + 0.03 * Math.sin(time * 0.8) + 0.22 * me.bassS + 0.12 * me.kickEnv;
      for (let v = 0; v < NV; v++) vTr[v] = 0;
      const hd = head;
      me.penOX = 0; me.penOY = 0;

      if (mode === M_IRIS) {
        const cx = me.gazeX * 0.35, cy = me.gazeY * 0.35, R = 0.335 * (1 + 0.03 * me.bassS);
        for (let j = 0; j < win; j++) {
          const th = -Math.PI / 2 + TAU * j / win;
          const r = R * (1 + (tOn[j] ? 0.11 * tRad[j] : 0));
          tgt[2 * j] = cx + Math.cos(th) * r; tgt[2 * j + 1] = cy + Math.sin(th) * r; dimT[j] = 1;
        }
        if (hd >= 0) {
          const th = -Math.PI / 2 + TAU * (hd + me.fracE) / win;
          const r = R * (1 + 0.11 * me.radLive);
          me.penOX = cx + Math.cos(th) * r - tgt[2 * hd]; me.penOY = cy + Math.sin(th) * r - tgt[2 * hd + 1];
          me.tanTX = -Math.sin(th); me.tanTY = Math.cos(th);
        }
        vTx[0] = cx + me.gazeX * 0.65; vTy[0] = cy + me.gazeY * 0.65; vTr[0] = 0.105 * breath;
      } else if (mode === M_HELIX) {
        const yaw = me.gazeX * 2.2 + 0.08 * Math.sin(time * 0.11), pitch = -me.gazeY * 2.2 + 0.05 * Math.sin(time * 0.17 + 1);
        me.hxYawC = Math.cos(yaw); me.hxYawS = Math.sin(yaw); me.hxPitC = Math.cos(pitch); me.hxPitS = Math.sin(pitch);
        me.hxRho = 0.40 * (1 + 0.05 * me.kickEnv);
        for (let j = 0; j < win; j++) {
          if (tOn[j]) {
            let a = head - j; if (a < 0) a += win;
            out[A0] = a + me.fracM; out[A1] = tRad[j]; helixPt();
            tgt[2 * j] = out[PX]; tgt[2 * j + 1] = out[PY]; dimT[j] = out[PD];
          } else {
            out[A0] = 0; out[A1] = 0; helixPt();
            tgt[2 * j] = out[PX]; tgt[2 * j + 1] = out[PY]; dimT[j] = 0;
          }
        }
        if (hd >= 0) {
          const p0 = me.fracM < 0 ? me.fracM : 0;
          out[A0] = p0; out[A1] = me.radLive; helixPt();
          const px = out[PX], py = out[PY];
          me.penOX = px - tgt[2 * hd]; me.penOY = py - tgt[2 * hd + 1];
          out[A0] = p0 + 0.4; helixPt();
          const ex = px - out[PX], ey = py - out[PY], l = Math.sqrt(ex * ex + ey * ey);
          if (l > 1e-5) { me.tanTX = ex / l; me.tanTY = ey / l; }
        }
        // The void sits where the helix vanishes.
        const zf = win * HX_DZ, z1 = zf * me.hxYawC, s = 1 / (1 + z1 * me.hxPitC);
        vTx[0] = zf * me.hxYawS * s; vTy[0] = -z1 * me.hxPitS * s;
        vTr[0] = Math.max(0.030, 0.40 * s) * breath;
      } else if (mode === M_LOOM) {
        const half = me.loomW / 2;
        for (let j = 0; j < win; j++) {
          out[A0] = (j & 1) ? -half : half;         // each pass ends on the other side
          if (tOn[j]) {
            let r = head - j; if (r < 0) r += win;
            const t = Math.min((r + me.fracM) / ROWS, 1.12), d = (1.08 - t) * 4;
            out[A1] = t; loomPt();
            tgt[2 * j] = out[PX]; tgt[2 * j + 1] = out[PY]; dimT[j] = d < 0 ? 0 : d > 1 ? 1 : d;
          } else {
            out[A1] = 0; loomPt();
            tgt[2 * j] = out[PX]; tgt[2 * j + 1] = out[PY]; dimT[j] = 0;
          }
        }
        if (hd >= 0) {
          // The shuttle crosses the fell once per token.
          const s0 = (hd & 1) ? -1 : 1;
          out[A0] = s0 * half * (1 - 2 * me.fracE); out[A1] = me.fracM < 0 ? me.fracM / ROWS : 0; loomPt();
          me.penOX = out[PX] - tgt[2 * hd]; me.penOY = out[PY] - tgt[2 * hd + 1];
          me.tanTX = -s0; me.tanTY = 0;
        }
        out[A0] = -0.42 * half; out[A1] = 0.42; loomPt();
        vTx[0] = out[PX] + me.gazeX; vTy[0] = out[PY] + me.gazeY; vTr[0] = 0.084 * breath;
      } else if (mode === M_FORK) {
        const vert = me.aspV > me.asp * 1.1;
        const ax = vert ? 0 : 0.14 * me.asp, ay = vert ? 0.14 * me.aspV : 0;
        const edge = vert ? me.aspV / 2 : me.asp / 2;
        for (let j = 0; j < win; j++) {
          let dx = 0, dy = 0, vis = 0;
          if (tOn[j]) { dx = fkX[j] - me.camX; dy = fkY[j] - me.camY; vis = 1; }
          const along = (vert ? ay : ax) + dx, d = (along + edge + 0.04) / 0.30;
          if (vert) { tgt[2 * j] = dy; tgt[2 * j + 1] = -along; }
          else { tgt[2 * j] = along; tgt[2 * j + 1] = dy; }
          dimT[j] = vis * (d < 0 ? 0 : d > 1 ? 1 : d);
        }
        if (hd >= 0) {
          const c = Math.cos(me.heading), s = Math.sin(me.heading);
          const ox = c * FORK_STEP * me.fracE, oy = s * FORK_STEP * me.fracE;
          if (vert) { me.penOX = oy; me.penOY = -ox; me.tanTX = s; me.tanTY = -c; }
          else { me.penOX = ox; me.penOY = oy; me.tanTX = c; me.tanTY = s; }
        }
        // The void is ahead: a dark arc on the far edge the thread grows toward.
        if (vert) { vTx[0] = me.gazeX * 0.5; vTy[0] = -(me.aspV / 2 + 0.17); }
        else { vTx[0] = me.asp / 2 + 0.17; vTy[0] = me.gazeY * 0.5; }
        vTr[0] = 0.44 * (1 + 0.02 * Math.sin(time * 0.8) + 0.05 * me.bassS + 0.03 * me.kickEnv);
      } else if (mode === M_CHORUS) {
        const D = 0.305, rs = 0.098;
        for (let g = 0; g < CHORUS; g++) chN[g] = Math.ceil((win - g) / CHORUS);
        for (let j = 0; j < win; j++) {
          const g = j % CHORUS, i = (j / CHORUS) | 0;
          const th = -Math.PI / 2 + TAU * i / chN[g] + g * 0.9 + time * 0.03 * ((g & 1) ? 1 : -1);
          const r = rs * (1 + (tOn[j] ? 0.14 * tRad[j] : 0));
          tgt[2 * j] = chX[g] * D + Math.cos(th) * r; tgt[2 * j + 1] = chY[g] * D + Math.sin(th) * r; dimT[j] = 1;
        }
        if (hd >= 0) {
          const g = hd % CHORUS, i = (hd / CHORUS) | 0;
          const th = -Math.PI / 2 + TAU * (i + me.fracE) / chN[g] + g * 0.9 + time * 0.03 * ((g & 1) ? 1 : -1);
          const r = rs * (1 + 0.14 * me.radLive);
          me.penOX = chX[g] * D + Math.cos(th) * r - tgt[2 * hd]; me.penOY = chY[g] * D + Math.sin(th) * r - tgt[2 * hd + 1];
          me.tanTX = -Math.sin(th); me.tanTY = Math.cos(th);
        }
        // Every one of them looks where you are.
        const lx = me.gazeX * 5, ly = me.gazeY * 5;
        for (let g = 0; g < CHORUS; g++) {
          const cx = chX[g] * D, cy = chY[g] * D;
          let ox = lx - cx * 0.25 + 0.006 * Math.sin(time * 0.31 + g * 2.1), oy = ly - cy * 0.25 + 0.006 * Math.sin(time * 0.27 + g * 1.3);
          const l = Math.sqrt(ox * ox + oy * oy);
          if (l > 0.022) { ox *= 0.022 / l; oy *= 0.022 / l; }
          vTx[g] = cx + ox; vTy[g] = cy + oy; vTr[g] = 0.030 * breath;
        }
      } else {   // M_BODY
        me.bodyE = ease(me.bodyPres);
        bodyHave = me.bodyE > 0.001 && buildBody();
        me.bodyTotal = bodyHave ? bcum[bvN - 1] : 0;
        // The knot turns slowly, and leans toward wherever the gaze is.
        const az = time * 0.09, ay = 0.30 * Math.sin(time * 0.19) + me.gazeX * 4, axr = 0.24 * Math.sin(time * 0.13 + 1.1) + me.gazeY * 4;
        me.knCz = Math.cos(az); me.knSz = Math.sin(az); me.knCy = Math.cos(ay); me.knSy = Math.sin(ay); me.knCx = Math.cos(axr); me.knSx = Math.sin(axr);
        for (let j = 0; j < win; j++) {
          out[A0] = j / win; bodyPt(j === 0);
          tgt[2 * j] = out[PX]; tgt[2 * j + 1] = out[PY]; dimT[j] = out[PD];
        }
        if (hd >= 0) {
          const s = (hd + me.fracE) / win;
          out[A0] = s; bodyPt(true);
          const px = out[PX], py = out[PY];
          me.penOX = px - tgt[2 * hd]; me.penOY = py - tgt[2 * hd + 1];
          out[A0] = Math.min(0.9999, s + 0.004); bodyPt(true);
          const ex = out[PX] - px, ey = out[PY] - py, l = Math.sqrt(ex * ex + ey * ey);
          if (l > 1e-5) { me.tanTX = ex / l; me.tanTY = ey / l; }
        }
        const be = bodyHave ? me.bodyE : 0;
        vTx[0] = me.headCx * be; vTy[0] = me.headCy * be;
        vTr[0] = (0.068 + (me.headR - 0.068) * be) * (1 + 0.03 * Math.sin(time * 0.8) + 0.10 * me.bassS + 0.06 * me.kickEnv);
      }
      // Unused voids fold into the first rather than popping.
      for (let v = 1; v < NV; v++) if (vTr[v] === 0) { vTx[v] = vTx[0]; vTy[v] = vTy[0]; }
    }

    // ── Instance emission ──────────────────────────────────────────────────
    // One capsule is assembled in q[] and pushed with put():
    //   q[0..3]  x0 y0 x1 y1 (unit space)     q[4..6]  r g b
    //   q[7]     alpha                        q[8]     half-width (px at 1080p)
    //   q[9]     scales the halo gain (1, except around the pen)
    // put()'s own arguments (cap: 0 butt | 1 round, halo gain, core gain) are
    // always literals.
    const q = new Float64Array(10);
    q[9] = 1;
    function ink(c) { q[4] = c[0]; q[5] = c[1]; q[6] = c[2]; }
    function put(cap, gGain, cGain) {
      const a = q[7];
      if (nInst >= MAX_INST || !(a > 0.003)) return;
      const o = nInst * INST_F;
      inst[o]     = W * 0.5 + q[0] * M; inst[o + 1] = H * 0.5 + q[1] * M;
      inst[o + 2] = W * 0.5 + q[2] * M; inst[o + 3] = H * 0.5 + q[3] * M;
      inst[o + 4] = q[4] * a; inst[o + 5] = q[5] * a; inst[o + 6] = q[6] * a; inst[o + 7] = 0;
      inst[o + 8] = q[8] * U; inst[o + 9] = cap; inst[o + 10] = gGain * q[9]; inst[o + 11] = cGain;
      nInst++;
    }
    function putDot(gGain, cGain) { q[2] = q[0]; q[3] = q[1]; put(1, gGain, cGain); }

    // A quadratic curve as chained capsules, tapered toward its ends, with an
    // optional bright packet running along it (information on its way).
    //   cv[0..5]  ax ay  cx cy  bx by     cv[6]  alpha     cv[7]  half-width
    //   cv[8]     where the packet is, 0..1 (< 0: none)
    // Colour: whatever ink() last set.
    const cv = new Float64Array(9);
    function curve(nSeg) {
      const ax = cv[0], ay = cv[1], cx = cv[2], cy = cv[3], bx = cv[4], by = cv[5], a = cv[6], tp = cv[8];
      q[8] = cv[7];
      let px = ax, py = ay;
      for (let s = 1; s <= nSeg; s++) {
        const t = s / nSeg, it = 1 - t;
        const x = it * it * ax + 2 * it * t * cx + t * t * bx;
        const y = it * it * ay + 2 * it * t * cy + t * t * by;
        const tm = t - 0.5 / nSeg;
        let k = 0.30 + 0.70 * Math.sin(Math.PI * tm);
        if (tp >= 0) { const d = (tm - tp) * 9; k *= 1 + 2.2 * Math.exp(-d * d); }
        q[0] = px; q[1] = py; q[2] = x; q[3] = y; q[7] = a * k;
        put(0, 1, 1);
        px = x; py = y;
      }
    }

    function nearestVoid() {       // to the point (out[A0], out[A1])
      const x = out[A0], y = out[A1];
      let best = 0, bd = 1e9;
      for (let v = 0; v < NV; v++) {
        if (vr[v] < 0.004) continue;
        const d = (x - vx[v]) * (x - vx[v]) + (y - vy[v]) * (y - vy[v]);
        if (d < bd) { bd = d; best = v; }
      }
      return best;
    }

    function emit() {
      nInst = 0;
      const time = me.now;
      const wFork = wMode[M_FORK], wLoom = wMode[M_LOOM], wChorus = wMode[M_CHORUS], wBody = wMode[M_BODY];
      const thR = cTh[0], thG = cTh[1], thB = cTh[2];
      const live = head >= 0 && state !== S_CUT && state !== S_GAP;

      // The thread: tokens joined in order (per ring, in the chorus). On the
      // loom the joins are the weft passes, drawn further down.
      const seqA = me.joinSeq * (1 - wLoom), ringA = me.joinRing;
      const restA = 0.16 + 0.24 * wBody, restAll = wBody > 0.5;
      for (let j = 0; j < win; j++) {
        const a = finA[j];
        if (a <= 0.004) continue;
        const x = fin[2 * j], y = fin[2 * j + 1];
        if (!tOn[j]) {
          // The measure still to be written. (In the body form it is drawn
          // in full, so the whole figure is there before the thread is.)
          if (restAll || !(j & 1)) { q[0] = x; q[1] = y; ink(cTh); q[7] = restA * a; q[8] = 0.75; putDot(0.5, 1); }
          continue;
        }
        let age = head - j; if (age < 0) age += win;
        const recent = 0.55 + 0.45 * Math.exp(-age / 26);
        const lv = tLvl[j], gv = tGiven[j] ? 0.62 : 1, li = lit[j];
        // Colour: the thread's own, warmed by bass, whitened by highs.
        const wm = tWarm[j] * 0.5, br = Math.min(1, tBright[j] * 0.35 + li * 0.5);
        let r = thR + (cKick[0] - thR) * wm, g = thG + (cKick[1] - thG) * wm, b = thB + (cKick[2] - thB) * wm;
        r += (cHot[0] - r) * br; g += (cHot[1] - g) * br; b += (cHot[2] - b) * br;
        const al = a * gv * recent * (0.34 + 0.66 * lv + li);
        const wd = 1.25 + 0.7 * lv + li;

        // The join back to the token before it: along the one thread, and/or
        // around its own ring. (A join that is stretched — mid-morph, or
        // coming off the loom — lets go until its two tokens are near each
        // other again.)
        for (let pass = 0; pass < 2; pass++) {
          const wgt = pass ? ringA : seqA;
          if (wgt <= 0.01) continue;
          const p = prevInThread(j, pass ? CHORUS : 1);
          if (p < 0 || finA[p] <= 0.004) continue;
          const px = fin[2 * p], py = fin[2 * p + 1];
          const ex = x - px, ey = y - py, jl = Math.sqrt(ex * ex + ey * ey);
          if (jl >= 0.22) continue;
          q[0] = px; q[1] = py; q[2] = x; q[3] = y; q[4] = r; q[5] = g; q[6] = b;
          q[7] = al * wgt * (jl < 0.10 ? 1 : (0.22 - jl) / 0.12); q[8] = wd;
          put(0, 1, 1);
        }
        q[0] = x; q[1] = y; q[4] = r; q[5] = g; q[6] = b; q[7] = al * 0.9; q[8] = 1.0 + 1.3 * lv + li * 2.2;
        putDot(0.6, 1);

        // The drum notation written into the thread.
        const nx = nrm[2 * j], ny = nrm[2 * j + 1];
        if (tKick[j] > 0.25) {
          ink(cKick); q[7] = a * gv * (0.55 + 0.45 * recent) * tKick[j]; q[8] = 2.4 + 1.5 * tKick[j];
          putDot(1.0, 1);
        }
        if (tSnare[j] > 0.25) {
          const L = 0.008 + 0.007 * tSnare[j];
          q[0] = x - nx * L; q[1] = y - ny * L; q[2] = x + nx * L; q[3] = y + ny * L;
          ink(cSn); q[7] = a * gv * (0.5 + 0.5 * recent) * tSnare[j]; q[8] = 1.2;
          put(0, 0.9, 1);
        }
        if (tHat[j] > 0.25) {
          q[0] = x - nx * 0.011; q[1] = y - ny * 0.011;
          ink(cHat); q[7] = a * gv * recent * 0.8 * tHat[j]; q[8] = 1.0;
          putDot(0.5, 1);
        }
      }

      // Attention. Each arc bows toward the void the thread winds around, and
      // a packet runs along it from the remembered moment to the one
      // remembering. (On the loom the cloth shows the same thing, so the arcs
      // step back.)
      // The pool is a ring, and a busy context comes round it before its
      // arcs have faded. So the oldest in it step back as their turn nears:
      // a crowded mind lets go of its oldest links, it doesn't drop them.
      const tau = 0.16 + me.mem * 1.3;
      const arcVis = (1 - 0.88 * wLoom) * (1 - 0.35 * wFork);
      for (let i = 0; i < ARC_MAX; i++) {
        if (!arcOn[i]) continue;
        const el = time - arcT0[i];
        const env = (1 - Math.exp(-el / 0.03)) * Math.exp(-el / tau);
        const A = arcA[i], B = arcB[i];
        if (el < 0 || (el > 0.1 && env < 0.012)) { arcOn[i] = 0; continue; }
        if (A >= win || B >= win || !tOn[A] || !tOn[B]) { arcOn[i] = 0; continue; }
        let since = arcNext - 1 - i; if (since < 0) since += ARC_MAX;      // arcs lit after this one
        let room = 1;
        if (since > ARC_KEEP) { room = (ARC_MAX - since) / (ARC_MAX - ARC_KEEP); room = room * room * (3 - 2 * room); }
        const al = arcW[i] * env * arcVis * room * Math.min(finA[A], 1) * Math.min(finA[B] * 1.5, 1);
        if (al < 0.012) continue;
        const ax = fin[2 * A], ay = fin[2 * A + 1], bx = fin[2 * B], by = fin[2 * B + 1];
        const mx = (ax + bx) / 2, my = (ay + by) / 2;
        const ch = Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay));
        out[A0] = mx; out[A1] = my;
        const v = nearestVoid();
        const dvx = vx[v] - mx, dvy = vy[v] - my, dv = Math.sqrt(dvx * dvx + dvy * dvy) + 1e-5;
        const pull = Math.min(dv, ch * 0.55) * 0.9;
        let cx = mx + dvx / dv * pull, cy = my + dvy / dv * pull;
        const k = arcKind[i];
        if (wFork > 0.01) {
          // In the fork there is no centre to bow toward: kicks arc to one
          // side of the thread, snares to the other.
          const sgn = (k === 2 ? -1 : 1) * Math.min(0.40, 0.17 / (ch + 1e-5));
          const fx = mx + (by - ay) * sgn, fy = my - (bx - ax) * sgn;
          cx += (fx - cx) * wFork; cy += (fy - cy) * wFork;
        }
        ink(k === 1 ? cKick : k === 2 ? cSn : k === 3 ? cHat : cTh);
        cv[0] = ax; cv[1] = ay; cv[2] = cx; cv[3] = cy; cv[4] = bx; cv[5] = by;
        cv[6] = al; cv[7] = 0.85 + 0.9 * Math.min(1, al); cv[8] = el < 0.45 ? 1 - el / 0.45 : -1;
        curve(ARC_SEG);
      }

      // Loom: the weft. One pass per token, laid from the side the last pass
      // ended on across to the other; it rises into a ridge wherever that
      // moment attended, by how far back (lag 0 at the right-hand edge). The
      // warp it is laid through runs on below the fell, bare.
      if (wLoom > 0.01 && head >= 0) {
        const Wc = me.loomW, half = Wc / 2;
        ink(cTh); q[8] = 0.7;
        for (let l = 0; l <= LAGS; l += 8) {
          out[A0] = half - l / LAGS * Wc; out[A1] = 0; loomPt();
          const x0 = out[PX], y0 = out[PY];
          out[A1] = 1; loomPt();
          q[0] = x0; q[1] = y0; q[2] = out[PX]; q[3] = out[PY]; q[7] = 0.07 * wLoom; put(0, 0.5, 1);
          q[2] = x0; q[3] = y0 + 0.34; q[7] = 0.12 * wLoom; put(0, 0.5, 1);
        }
        for (let r = 0; r <= ROWS; r++) {
          const j = slotAtAge(r);
          const p = slotAtAge(r + 1);
          if (j < 0 || p < 0) break;                 // (the first token has no pass)
          const a = r + me.fracM, t1 = a / ROWS, t0 = (a + 1) / ROWS;
          if (t1 > 1.06) break;
          const fade = wLoom * finA[j] * (1 - 0.45 * t1);
          if (fade < 0.015) continue;
          const sj = (j & 1) ? -1 : 1;               // the side this pass ends on
          const c = tKick[j] > 0.3 ? cKick : tSnare[j] > 0.3 ? cSn : tHat[j] > 0.3 ? cHat : cTh;
          const lb = j * LAGS;
          const rise = a / 0.8;                      // a new pass rises into place
          const amp = 0.052 * (rise >= 1 ? 1 : rise <= 0 ? 0 : rise * rise * (3 - 2 * rise)) * (0.45 + 0.55 * tLvl[j]) * (tGiven[j] ? 0.6 : 1);
          let px = 0, py = 0, pw = 0;
          for (let l = 0; l <= LAGS; l++) {
            const u = l / LAGS;
            const w = l > 0 ? loomRow[lb + l - 1] : 0;
            out[A0] = half - u * Wc; out[A1] = t0 + (t1 - t0) * (sj > 0 ? 1 - u : u); loomPt();
            const x = out[PX], y = out[PY] - amp * w * out[PS];
            if (l > 0) {
              const wm = (w + pw) * 0.5;
              q[0] = px; q[1] = py; q[2] = x; q[3] = y;
              q[4] = thR + (c[0] - thR) * wm; q[5] = thG + (c[1] - thG) * wm; q[6] = thB + (c[2] - thB) * wm;
              q[7] = fade * (0.20 + 0.80 * wm); q[8] = 0.9 + 0.8 * wm;
              put(0, 1, 1);
            }
            px = x; py = y; pw = w;
          }
        }
      }

      // Fork: the roads not taken, left where they stood.
      if (wFork > 0.01) {
        const vert = me.aspV > me.asp * 1.1;
        const ox = vert ? 0 : 0.14 * me.asp, oy = vert ? 0.14 * me.aspV : 0;
        const btau = 2.2 + me.mem * 6;
        // They belong to the context: when it is cut they go with it.
        let stay = wFork;
        if (state === S_GAP) stay = 0;
        else if (state === S_CUT) { const u = me.stateT / (CUT_DUR * 0.6); stay = u >= 1 ? 0 : wFork * (1 - u * u * (3 - 2 * u)); }
        ink(cHat); q[8] = 0.9;
        for (let b = 0; b < BR_MAX; b++) {
          if (!brOn[b]) continue;
          const el = time - brT0[b];
          const a0 = brA[b] * Math.exp(-el / btau);
          if (el < 0 || a0 < 0.012) { brOn[b] = 0; continue; }
          let since = brNext - 1 - b; if (since < 0) since += BR_MAX;
          let al = a0 * stay;
          if (since > BR_KEEP) { const u = (BR_MAX - since) / (BR_MAX - BR_KEEP); al *= u * u * (3 - 2 * u); }
          if (al < 0.012) continue;
          let dx = brX0[b] - me.camX, dy = brY0[b] - me.camY;
          let px = vert ? dy : ox + dx, py = vert ? -(oy + dx) : dy;
          for (let p = 0; p < BR_PTS; p++) {
            dx = brX[b * BR_PTS + p] - me.camX; dy = brY[b * BR_PTS + p] - me.camY;
            const x = vert ? dy : ox + dx, y = vert ? -(oy + dx) : dy;
            q[0] = px; q[1] = py; q[2] = x; q[3] = y; q[7] = al * 0.6 * (1 - p / (BR_PTS + 3));
            put(0, 0.7, 1);
            px = x; py = y;
          }
        }
      }

      // The pen ("now"), the wet ink back to the last token, and the feelers:
      // the next steps being entertained, brighter the likelier. In the fork
      // they are the whole point, and each one forks again.
      if (live) {
        const ha = Math.min(1, finA[head] + 0.3);
        ink(cHot);
        q[0] = fin[2 * head]; q[1] = fin[2 * head + 1]; q[2] = me.penPX; q[3] = me.penPY; q[7] = 0.8 * ha; q[8] = 1.5;
        put(0, 1, 1);
        // (Where "now" moves fast — the shuttle, the chorus's round — its halo
        // is kept small, or the trails would string it into beads.)
        const flash = Math.min(1.6, 0.75 + 0.9 * me.kickEnv + 0.5 * me.cutFlash);
        q[9] = (1 - 0.85 * wLoom) * (1 - 0.55 * wChorus);
        q[0] = me.penPX; q[1] = me.penPY; q[7] = flash * ha; q[8] = 6.5;
        putDot(1.2, 0);
        q[4] = 1; q[5] = 1; q[6] = 1; q[7] = ha; q[8] = 2.3 + 1.5 * me.kickEnv;
        putDot(0.8, 1);
        q[9] = 1;

        const shimmer = 0.75 + 0.9 * me.hatEnv;
        const lenK = (0.36 + 0.64 * wFork) * (1 - 0.45 * wChorus);
        const base = Math.atan2(me.tanY, me.tanX);
        ink(cHat);
        for (let c = 0; c < fanC; c++) {
          const p = fanP[c];
          if (p < 0.02) continue;
          const L = (0.12 + 0.22 * Math.sqrt(p)) * lenK, step = L / FAN_PTS;
          const al = ha * shimmer * (0.10 + 0.90 * Math.sqrt(p)) * (0.50 + 0.50 * wFork + 0.30 * me.temp) * (1 - 0.7 * wLoom);
          let x = me.penPX, y = me.penPY, ang = base;
          q[8] = 0.9 + 0.5 * p;
          for (let n = 0; n < FAN_PTS; n++) {
            ang = base + fanAngD[c] * Math.min(1, (n + 1) / FAN_PTS * 1.3);
            const x2 = x + Math.cos(ang) * step, y2 = y + Math.sin(ang) * step;
            q[0] = x; q[1] = y; q[2] = x2; q[3] = y2; q[7] = al * (1 - n / (FAN_PTS + 2));
            put(0, 0.8, 1);
            x = x2; y = y2;
          }
          if (wFork > 0.05) {
            // Second-level twigs: every possibility has possibilities of its own.
            const sub = fanSubD[c], sstep = L * 0.42 / 4;
            q[8] = 0.8;
            for (let side = 0; side < 2; side++) {
              const sa = ang + (side ? -sub * 0.7 : sub);
              let sx = x, sy = y;
              const sal = al * wFork * (side ? 0.22 : 0.38);
              for (let n = 0; n < 4; n++) {
                const a2 = sa + (side ? -1 : 1) * 0.12 * n;
                const x2 = sx + Math.cos(a2) * sstep, y2 = sy + Math.sin(a2) * sstep;
                q[0] = sx; q[1] = sy; q[2] = x2; q[3] = y2; q[7] = sal * (1 - n / 5);
                put(0, 0.6, 1);
                sx = x2; sy = y2;
              }
            }
          }
        }
      }

      // Chorus: every ring keeps its own place; "now" is only visiting.
      // (Two rounds back, not one: where the sliding window's newest token
      // meets its oldest, the rings do not come up in turn.)
      if (wChorus > 0.05 && live && head >= 0) {
        ink(cHot); q[8] = 1.9;
        let had = 1 << (head % CHORUS);
        for (let a = 1; a < 2 * CHORUS; a++) {
          const j = slotAtAge(a);
          if (j < 0) continue;
          const bit = 1 << (j % CHORUS);
          if (had & bit) continue;
          had |= bit;
          q[0] = fin[2 * j]; q[1] = fin[2 * j + 1]; q[7] = 0.42 * wChorus * finA[j];
          putDot(0.9, 1);
        }
      }

      // Kick: a thin shock ring leaves the pen. Crisp only — it is gone as
      // fast as the hit is.
      ink(cKick); q[8] = 0.9;
      for (let i = 0; i < RING_N; i++) {
        const el = time - ringT0[i];
        if (el < 0 || el > 0.9) continue;
        const al = ringAmp[i] * Math.exp(-el * 5.0) * 0.75;
        if (al < 0.02) continue;
        const rad = 0.014 + 0.17 * (1 - Math.exp(-el * 4.0));
        let px = ringX[i] + rad, py = ringY[i];
        q[7] = al;
        for (let n = 1; n <= 40; n++) {
          const a = TAU * n / 40;
          const x = ringX[i] + Math.cos(a) * rad, y = ringY[i] + Math.sin(a) * rad;
          q[0] = px; q[1] = py; q[2] = x; q[3] = y;
          put(0, 0, 1);
          px = x; py = y;
        }
      }

      // Hats: single tokens spark.
      ink(cHat);
      for (let i = 0; i < GLINT_N; i++) {
        const el = time - glintT0[i];
        if (el < 0 || el > 0.5) continue;
        const j = glintJ[i];
        if (j < 0 || j >= win || !tOn[j]) continue;
        const e = Math.exp(-el / 0.10) * finA[j];
        if (e < 0.03) continue;
        q[0] = fin[2 * j] - nrm[2 * j] * 0.010; q[1] = fin[2 * j + 1] - nrm[2 * j + 1] * 0.010;
        q[7] = e; q[8] = 1.5 + 2.0 * e;
        putDot(1.0, 1);
      }

      // Hands: a reticle, a tether to the nearest stretch of thread, and
      // "now" reaching back to what the hand is pointing at.
      ink(cHot);
      for (let s = 0; s < 2; s++) {
        const pr = handPres[s];
        if (pr < 0.02) continue;
        const hx = handX[s], hy = handY[s];
        let px = hx + 0.016, py = hy;
        q[7] = 0.45 * pr; q[8] = 0.9;
        for (let n = 1; n <= 14; n++) {
          const a = TAU * n / 14;
          const x = hx + Math.cos(a) * 0.016, y = hy + Math.sin(a) * 0.016;
          q[0] = px; q[1] = py; q[2] = x; q[3] = y;
          put(0, 0.8, 1);
          px = x; py = y;
        }
        const j = handSlot[s], nr = handNear[s];
        if (j < 0 || nr < 0.02) continue;
        const tx = fin[2 * j], ty = fin[2 * j + 1];
        const mx = (hx + tx) / 2, my = (hy + ty) / 2;
        cv[0] = hx; cv[1] = hy; cv[2] = mx - (ty - hy) * 0.18; cv[3] = my + (tx - hx) * 0.18; cv[4] = tx; cv[5] = ty;
        cv[6] = 0.55 * pr * nr; cv[7] = 1.0; cv[8] = -1;
        curve(12);
        if (live && j !== head && state === S_LIVE) {
          // From the pen — except in the chorus, where a thread attends only
          // to itself: there the reach sets out from that ring's own place
          // (and the pen, visiting each ring in turn, would otherwise tie all
          // seven together).
          let ox = me.penPX, oy = me.penPY, amp = 0.6 * pr * nr * (1 - 0.8 * wLoom);
          if (wChorus > 0.001) {
            const h = ringHead(j);
            if (h < 0 || h === j) amp *= 1 - wChorus;
            else if (h !== head) { ox += (fin[2 * h] - ox) * wChorus; oy += (fin[2 * h + 1] - oy) * wChorus; }
          }
          const cmx = (ox + tx) / 2, cmy = (oy + ty) / 2;
          out[A0] = cmx; out[A1] = cmy;
          const v = nearestVoid();
          const dvx = vx[v] - cmx, dvy = vy[v] - cmy, dv = Math.sqrt(dvx * dvx + dvy * dvy) + 1e-5;
          const ex = tx - ox, ey = ty - oy;
          const pull = Math.min(dv, Math.sqrt(ex * ex + ey * ey) * 0.55) * 0.9;
          cv[0] = ox; cv[1] = oy; cv[2] = cmx + dvx / dv * pull; cv[3] = cmy + dvy / dv * pull; cv[4] = tx; cv[5] = ty;
          cv[6] = amp; cv[7] = 1.3; cv[8] = 1 - ((time * 1.6 + s * 0.5) % 1);
          curve(ARC_SEG);
        }
      }
    }

    // ── update ─────────────────────────────────────────────────────────────
    function update(field) {
      const P = field.params || EMPTY;
      const dt = clamp(+field.dt || 0, 0, 1.5);     // (the host's own longest step, at a 1 fps cap)
      let v, x;
      // Its own clock: the sum of the steps it has been given. (The host's
      // runs on through a pause, a blackout, a hidden tab — and everything
      // here that fades with age would come back from one already gone.)
      const time = me.now + dt;
      me.now = time; me.dt = dt;
      // The host hands a param over exactly as it was written — and a lane, a
      // saved profile or a phone can each write a string, a null, or a number
      // off the scale. So every read takes a number or a numeric string, else
      // the spec's default, and is held to the spec's range (the last arm of
      // each clamp is where a NaN lands). Written out rather than shared: a
      // fraction passed through a helper would be boxed on the way.
      v = P.reactivity;     x = typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? +v : 1;
      const react = x >= 0 ? (x > 2 ? 2 : x) : x < 0 ? 0 : 1;
      v = P.poseReactivity; x = typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? +v : 1;
      me.poseR = x >= 0 ? (x > 2 ? 2 : x) : x < 0 ? 0 : 1;
      v = P.focus;          x = typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? +v : 0.6;
      const focusP = x >= 0 ? (x > 1 ? 1 : x) : x < 0 ? 0 : 0.6;
      v = P.temp;           x = typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? +v : 0.5;
      const tempP = x >= 0 ? (x > 1 ? 1 : x) : x < 0 ? 0 : 0.5;
      v = P.memory;         x = typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? +v : 0.5;
      me.mem = x >= 0 ? (x > 1 ? 1 : x) : x < 0 ? 0 : 0.5;
      v = P.speed;          x = typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? +v : 1;
      const speed = x >= 0 ? (x > 4 ? 4 : x) : x < 0 ? 0 : 1;
      v = P.glow;           x = typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? +v : 1;
      const glowP = x >= 0 ? (x > 2 ? 2 : x) : x < 0 ? 0 : 1;
      v = P.window;         x = typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? +v : 256;
      const w = x >= 64 ? (x > MAX_TOK ? MAX_TOK : (Math.round(x / 16) * 16) | 0) : x < 64 ? 64 : 256;
      // (Selects are looked up by position, and the toggle is read as the
      // panel's own button reads it, for the same reason.)
      const cutOn = P.cut === undefined ? true : !!P.cut;
      let modeIdx = MODES.indexOf(P.mode); if (modeIdx < 0) modeIdx = M_IRIS;
      let palIdx = PALETTE_NAMES.indexOf(P.palette); if (palIdx < 0) palIdx = 0;
      const pal = PALETTE_LIST[palIdx];

      // (Eased: the pose channels behind these two drop straight to neutral
      // whenever a wrist is lost.)
      const pe = seeded ? 1 - Math.exp(-dt * 3) : 1;
      me.focus += (focusP - me.focus) * pe;
      me.temp  += (tempP - me.temp) * pe;

      me.asp = W / M; me.aspV = H / M;
      me.loomW = Math.min(me.asp * 0.80, 1.30);

      // Palette dissolve.
      const pk = palSeeded ? 1 - Math.exp(-dt * 3.5) : 1;
      for (let i = 0; i < 3; i++) {
        cTh[i]  += (pal.thread[i] - cTh[i]) * pk;  cHot[i] += (pal.hot[i] - cHot[i]) * pk;
        cKick[i] += (pal.kick[i] - cKick[i]) * pk; cSn[i]  += (pal.snare[i] - cSn[i]) * pk;
        cHat[i] += (pal.hat[i] - cHat[i]) * pk;    cLat[i] += (pal.lat[i] - cLat[i]) * pk;
      }
      palSeeded = true;

      // Window: a different measure is a different context. One change is
      // taken up at once; a run of them (a slider being dragged, a lane or a
      // phone riding it — each figure on the way would cut the thread) waits
      // for the figure to stand still. Whatever arrives is taken to the
      // nearest step of the scale.
      if (!seeded) { win = winTo = w; beginContext(); }
      else {
        if (w !== winTo) { me.winRun = me.winHold < 1 ? 1 : 0; winTo = w; me.winHold = 0; } else me.winHold += dt;
        if (w !== win && (me.winRun === 0 || me.winHold >= 0.3)) {
          // What the new context starts from: the end of this one — or, if a
          // cut is already under way, the tail that cut is carrying.
          if (state === S_LIVE || state === S_FULL) gatherCarry(Math.round(Math.min(w, win) * 0.4));
          else trimCarry(Math.round(w * 0.4));
          win = w;
          beginContext();
        }
      }

      // ── Hearing ──────────────────────────────────────────────────────────
      // Level and colour come from the spectrum, hits from the host's onset
      // pulses — not from the band levels, which the host smooths over a
      // third of a second (and leaves standing when the last source stops).
      // The spectrum is dB-scaled, so an open mic in a quiet room reads as a
      // steady 0.05–0.2: everything here is measured against a running
      // floor, and gated on there being a signal at all.
      const raw = field.audio || EMPTY;
      const sp = raw.spectrum;
      const audioOn = !!sp && react > 0;
      const rk = Math.min(1.5, react);
      let gate = 0, lvlNow = 0, lowNow = 0, midNow = 0, bodyNow = 0, airNow = 0;
      if (audioOn) {
        const n = sp.length;
        const mk = specSeeded ? 1 - Math.exp(-dt / 3) : 1;
        let sLvl = 0;
        for (let b = 0; b < 6; b++) {
          let lo = Math.ceil(SPEC_EDGES[b] * n), hi = Math.ceil(SPEC_EDGES[b + 1] * n);
          if (lo < 1) lo = 1;
          if (hi <= lo) hi = lo + 1;
          if (hi > n) hi = n;
          let sum = 0;
          for (let i = lo; i < hi; i++) sum += sp[i];
          let v = hi > lo ? sum / ((hi - lo) * 255) : 0;
          v = v > 0 ? (v < 1 ? v : 1) : 0;                    // (bytes, by rights — but nothing here trusts that)
          const d = v - specMean[b];
          specDev[b] = specSeeded ? specDev[b] + ((d < 0 ? -d : d) - specDev[b]) * mk : 0.03;
          specMean[b] += d * mk;
          specNow[b] = v; accSpec[b] += v;
          sLvl += v;
        }
        sLvl /= 6;
        lowNow = (specNow[0] + specNow[1]) * 0.5; midNow = (specNow[2] + specNow[3]) * 0.5;
        bodyNow = (specNow[1] + specNow[2] + specNow[3]) / 3; airNow = (specNow[4] + specNow[5]) * 0.5;
        // The quiet it falls back to and the loud it has reached lately: level
        // is where "now" sits between them. The quiet is quick to find and
        // slow to forget while the sound is moving — but a sound that just
        // sits there (hiss, hum, a held drone) soon becomes the quiet.
        if (specSeeded) {
          const sk = 1 - Math.exp(-dt);
          me.lvlSlow += (sLvl - me.lvlSlow) * sk;
          const df = sLvl - me.lvlSlow;
          me.lvlFlux += ((df < 0 ? -df : df) - me.lvlFlux) * sk;
          let mv = (me.lvlFlux - 0.012) / 0.02;
          mv = mv <= 0 ? 0 : mv >= 1 ? 1 : mv * mv * (3 - 2 * mv);
          me.floorL += (sLvl - me.floorL) * (1 - Math.exp(-dt / (sLvl < me.floorL ? 0.4 : 1.5 + 10.5 * mv)));
          const pk = me.floorL + (me.peakL - me.floorL) * Math.exp(-dt / 20);
          me.peakL = sLvl > pk ? sLvl : pk;
        } else { me.floorL = sLvl; me.peakL = sLvl; me.lvlSlow = sLvl; me.lvlFlux = 0; }
        specSeeded = true;
        // Is anything there? Either the waveform says so outright, or the
        // level stands clear of its floor. (A dead waveform means the
        // spectrum is stale — a muted source — whatever it shows.)
        const rms = +raw.rms || 0;
        const above = sLvl - me.floorL;
        let g = Math.max((rms - 0.007) / 0.011, (above - 0.045) / 0.05);
        g = g <= 0 || rms < 0.004 ? 0 : g >= 1 ? 1 : g * g * (3 - 2 * g);
        gate = g;
        const rel = clamp(above / Math.max(me.peakL - me.floorL, 0.08), 0, 1);
        const abs = Math.sqrt(clamp((rms - 0.008) / 0.2, 0, 1));
        lvlNow = Math.max(rel, 0.55 * abs) * g * Math.min(1, react);
      } else specSeeded = false;
      const bk = 1 - Math.exp(-dt * 7);
      me.bassS += (lowNow * 0.6 * gate * rk - me.bassS) * bk;
      me.midsS += (midNow * 0.5 * gate * rk - me.midsS) * bk;
      const sounding = gate > 0.5;
      me.heard += ((sounding ? 1 : 0) - me.heard) * (1 - Math.exp(-dt / (sounding ? 0.25 : 2.5)));
      const dreamMix = me.dreamMix = 1 - ease((me.heard - 0.12) / 0.5);

      // Hits. The host's `active` flags last one analysis tick: a render that
      // runs slower misses them and one that runs faster sees them twice. Its
      // pulses only ever decay (0.001 a second, all three alike) or jump to
      // 1. So a pulse standing above where the decay since the last look
      // would have left it has been hit again — once, as far as can be told —
      // and how far it has fallen from 1 says how long ago. (Read raw: a
      // reactivity-scaled copy would "rise" whenever the reactivity knob did.)
      let kick = 0, snare = 0, hat = 0, hitAge = 0;
      // (Each pulse is held to 0..1 on the way in, like every other reading
      // here: one that arrived as an infinity would otherwise never leave.
      // And a frame with no pulses in it has no hits.)
      v = raw.beat;  x = v ? +v.pulse : 0; const bp = x > 0 ? (x < 1 ? x : 1) : 0;
      v = raw.mids;  x = v ? +v.pulse : 0; const mp = x > 0 ? (x < 1 ? x : 1) : 0;
      v = raw.highs; x = v ? +v.pulse : 0; const hp = x > 0 ? (x < 1 ? x : 1) : 0;
      if (audioOn && pulseSeen && gate > 0.3) {
        const str = (0.6 + 0.4 * lvlNow) * rk;
        // That decay, two ways. By the clock: this step's worth, of which
        // only half is asked for. By the pulses: whatever the one that fell
        // furthest shows (left alone, it shows it exactly). The pulses have
        // the say wherever they show less than the clock expects — a render
        // outrunning the analysis sees no fall at all between two looks, and
        // there only an outright rise is a hit. Except at a frame cap of a
        // couple of fps with the analysis keeping time: there a pulse that
        // has not fallen has been hit again, like as not all three have, and
        // the clock is believed.
        let dk = 1;
        if (me.prevBeat > 1e-9 && bp < me.prevBeat * dk) dk = bp / me.prevBeat;
        if (me.prevMids > 1e-9 && mp < me.prevMids * dk) dk = mp / me.prevMids;
        if (me.prevHighs > 1e-9 && hp < me.prevHighs * dk) dk = hp / me.prevHighs;
        v = +field.reactDt;
        x = Math.pow(0.001, dt * 0.5);
        if (dk < x || (dt > 0.4 && v > 0 && v < 0.045)) dk = x;
        let top = 0;
        if (bp > me.prevBeat * dk + 1e-4) { kick = str; top = bp; }
        if (mp > me.prevMids * dk + 1e-4) { snare = str; if (mp > top) top = mp; }
        if (hp > me.prevHighs * dk + 1e-4) { hat = str; if (hp > top) top = hp; }
        // The detectors sort by spectrum, not by instrument: a snare with any
        // body trips the low-onset one too — the two pulses are then of an
        // age (within 40 ms), unlike a kick and a snare that one slow frame
        // caught together — and a lone hat trips the mid one.
        if (kick > 0 && snare > 0 && bp < mp * 1.32 && mp < bp * 1.32) kick = 0;
        if (snare > 0 && kick === 0 && bodyNow < 0.45 * airNow) {
          if (hat === 0 && me.hatEnv < 0.5 * snare) hat = snare;   // (unless that hat has only just been heard)
          snare = 0;
        }
        if (top > 0) hitAge = Math.min(0.1, Math.log(top) / LN_PULSE);
      }
      me.prevBeat = bp; me.prevMids = mp; me.prevHighs = hp; pulseSeen = true;
      const hitT = time - hitAge;
      me.kickEnv = Math.max(me.kickEnv * Math.pow(0.5, dt / 0.16), kick * Math.pow(0.5, hitAge / 0.16));
      me.snareEnv = Math.max(me.snareEnv * Math.pow(0.5, dt / 0.22), snare * Math.pow(0.5, hitAge / 0.22));
      me.hatEnv = Math.max(me.hatEnv * Math.pow(0.5, dt / 0.09), hat * Math.pow(0.5, hitAge / 0.09));
      me.cutFlash *= Math.pow(0.5, dt / 0.35);

      accN++;
      me.accLvl += lvlNow;
      if (kick > me.accKick) me.accKick = Math.min(1, kick);
      if (snare > me.accSnare) me.accSnare = Math.min(1, snare);
      if (hat > me.accHat) me.accHat = Math.min(1, hat);

      // ── The body ─────────────────────────────────────────────────────────
      readPose(field.pose);

      // ── Mode change: re-thread, don't cut ────────────────────────────────
      if (modeIdx !== modeTo) {
        if (seeded) { from.set(pos); dimF.set(dimC); me.morphT = 0; me.penFX = me.penPX; me.penFY = me.penPY; me.penHold = head >= 0 ? 1 : 0; }
        modeTo = modeIdx;
        const stride = modeTo === M_CHORUS ? CHORUS : 1;
        if (seeded && stride !== groupStride) me.retieT = 0;
        groupStride = stride;
        if (!seeded) { me.joinSeq = stride === 1 ? 1 : 0; me.joinRing = 1 - me.joinSeq; }
      }
      me.morphT += dt; me.retieT += dt;
      // One thread ↔ seven: the old joins let go at once, and the new ones are
      // only tied when the tokens have nearly arrived — so nothing is ever
      // stretched across the screen.
      const tie = ease((me.retieT - 0.55) / 0.7), jk = 1 - Math.exp(-dt * 7);
      const seqT = groupStride === 1 ? tie : 0, ringT = groupStride === 1 ? 0 : tie;
      me.joinSeq = seqT >= me.joinSeq ? seqT : me.joinSeq + (seqT - me.joinSeq) * jk;
      me.joinRing = ringT >= me.joinRing ? ringT : me.joinRing + (ringT - me.joinRing) * jk;
      const mk2 = seeded ? 1 - Math.exp(-dt * 3.2) : 1;
      for (let m = 0; m < MODES.length; m++) wMode[m] += ((m === modeTo ? 1 : 0) - wMode[m]) * mk2;

      // ── Lifecycle ────────────────────────────────────────────────────────
      me.stateT += dt;
      me.intake *= Math.pow(0.5, dt / 0.3);
      if (state === S_PROMPT) {
        // The prompt arrives all at once (well — in about half a second).
        const pr = Math.max(80, promptTotal / 0.55);
        me.promptAcc += dt * pr;
        let wrote = 0;
        while (me.promptAcc >= 1 && promptLeft > 0 && wrote < 240) {
          me.promptAcc -= 1;
          me.tokT = time - Math.min(dt, me.promptAcc / pr);
          const k = promptTotal - promptLeft;
          if (carryN > 0 && k < carryN) carryToken(k);
          else { fq.fill(0); me.qLvl = 0; me.qWarm = 0; me.qBright = 0; me.qKick = 0; me.qSnare = 0; me.qHat = 0; out[A0] = 1; dreamToken(); normalizeFq(); }
          putToken(1);
          promptLeft--; wrote++;
        }
        if (promptLeft <= 0) { state = S_LIVE; me.stateT = 0; carryN = 0; me.tokAcc = 0; forget(); }
      } else if (state === S_LIVE) {
        if (wrapped && cutOn && head === win - 1) { state = S_FULL; me.stateT = 0; }
        else {
          me.tokAcc += dt * BASE_RATE * speed;
          // A kick commits a token on the hit, so the mark lands on the beat.
          // The part of the step it skipped is paid back as a short surge
          // (the moving frames lurch forward instead of jumping).
          if (kick > 0 && me.tokAcc > 0.2 && me.tokAcc < 1 && speed > 0) { me.surge = Math.min(1, me.surge + 1 - me.tokAcc); me.tokAcc = 1; }
          // Each token is dated to the moment it fell due inside the step
          // just taken — not to the frame that happens to write it — so what
          // it lights is as old as it really is. (At sixty frames a second
          // that is a hair; at an aesthetic four, or one, it is the
          // difference between arcs and none.) One that carries a hit is
          // dated to the hit.
          const rate = BASE_RATE * speed;
          let wrote = 0;
          while (me.tokAcc >= 1 && wrote < 56 && state === S_LIVE) {
            me.tokAcc -= 1;
            me.tokT = rate > 0 ? time - Math.min(dt, me.tokAcc / rate) : time;
            if (wrote === 0 && hitAge > 0) me.tokT = hitT;
            hearToken(raw);
            putToken(0);
            // Dreaming has a pulse of its own — much softer than a real one.
            if (dreamMix > 0.5) {
              if (me.qKick > 0.3) me.kickEnv = Math.max(me.kickEnv, 0.42 * dreamMix);
              else if (me.qSnare > 0.3) { pluckT0[pluckNext] = time; pluckAmp[pluckNext] = 0.32 * dreamMix; pluckNext = (pluckNext + 1) % PLUCK_N; }
            }
            wrote++;
            // (The token that fills the window closes it — see putToken. With
            // the cut off there is nothing to wait for: the window slides. And
            // a window that has been sliding, once the cut is back on, is
            // closed by the token that ends its lap — wherever in the frame's
            // run of tokens that one falls.)
            if (state === S_FULL && !cutOn) { wrapped = true; state = S_LIVE; }
            else if (wrapped && cutOn && head === win - 1) { state = S_FULL; me.stateT = 0; }
          }
          if (me.tokAcc > 1) me.tokAcc = 1;
        }
      } else if (state === S_FULL) {
        // The measure is full. Wait for the next kick (not long), then cut.
        if (!cutOn) { wrapped = true; state = S_LIVE; me.stateT = 0; }
        else if (kick > 0 || me.stateT > 0.8) {
          rnd();
          gatherCarry(Math.round(win * (0.28 + 0.12 * out[RN])));
          state = S_CUT; me.stateT = 0; me.cutFlash = 1;
          ringX[ringNext] = me.penPX; ringY[ringNext] = me.penPY; ringT0[ringNext] = hitT; ringAmp[ringNext] = 1.3; ringNext = (ringNext + 1) % RING_N;
        }
      } else if (state === S_CUT) {
        if (me.stateT >= CUT_DUR) { state = S_GAP; me.stateT = 0; tOn.fill(0); arcOn.fill(0); count = 0; head = -1; wrapped = false; me.penHold = 0; }
      } else if (state === S_GAP) {
        if (me.stateT >= GAP_DUR) beginContext();
      }
      me.frac = state === S_LIVE ? Math.min(1, me.tokAcc) : 0;
      me.surge *= Math.pow(0.5, dt / 0.05);
      me.fracM = me.frac - me.surge;
      me.fracE = me.fracM > 0 ? me.fracM : 0;

      // Feelers ease toward their latest roll; fork decisions on the kick
      // (or, with no kick to wait for, every dozen tokens or so).
      const fk = 1 - Math.exp(-dt * 14);
      for (let c = 0; c < FAN_MAX; c++) {
        fanP[c] += (fanPT[c] - fanP[c]) * fk; fanAngD[c] += (fanAng[c] - fanAngD[c]) * fk; fanSubD[c] += (fanSub[c] - fanSubD[c]) * fk;
      }
      if (state === S_LIVE && head >= 0 && ((kick > 0 && sinceDecide >= 2) || sinceDecide >= 12)) decide();
      me.heading += (me.headingT - me.heading) * (1 - Math.exp(-dt * 5));
      me.camX = me.penX + me.fracM * FORK_STEP * Math.cos(me.heading);
      me.camY += (me.penY * 0.8 - me.camY) * (1 - Math.exp(-dt * 1.5));
      me.rollV = me.rollV * Math.pow(0.5, dt / 0.12) + snare * 1.1;
      me.roll += dt * (0.10 + me.midsS * 0.5 + me.rollV);

      // Events → pools.
      if (kick > 0 && state === S_LIVE) {
        ringX[ringNext] = me.penPX; ringY[ringNext] = me.penPY; ringT0[ringNext] = hitT; ringAmp[ringNext] = Math.min(1.2, kick);
        ringNext = (ringNext + 1) % RING_N;
      }
      if (snare > 0) { pluckT0[pluckNext] = hitT; pluckAmp[pluckNext] = Math.min(1.2, snare); pluckNext = (pluckNext + 1) % PLUCK_N; }
      if (hat > 0) rerollFan();
      if (hat > 0 && count > 4) {
        const n = 2 + rndInt(3);
        for (let i = 0; i < n; i++) {
          const j = slotAtAge(rndSkew(Math.min(count, 120)));
          if (j >= 0) { glintJ[glintNext] = j; glintT0[glintNext] = hitT; glintNext = (glintNext + 1) % GLINT_N; }
        }
      }

      // ── Layout, morph, normals ───────────────────────────────────────────
      // The radial profile under the pen: what the next token would get.
      me.radLive = me.radS + (me.radS1 + ((accN > 0 ? me.accLvl / accN : me.radS1) - me.radS1) * 0.5 - me.radS) * 0.5 * me.fracE;
      layout(modeTo);
      const MD = 1.25, STAG = 0.45;
      if (!seeded) {
        for (let i = 0; i < win * 2; i++) pos[i] = tgt[i];
        for (let j = 0; j < win; j++) dimC[j] = dimT[j];
        for (let v = 0; v < NV; v++) { vx[v] = vTx[v]; vy[v] = vTy[v]; vr[v] = vTr[v]; }
        seeded = true;
      } else if (me.morphT < MD + STAG) {
        for (let j = 0; j < win; j++) {
          let a = 1;
          if (tOn[j]) { let ag = head - j; if (ag < 0) ag += win; a = ag / win; }
          let e = (me.morphT - STAG * a) / MD;
          e = e <= 0 ? 0 : e >= 1 ? 1 : e * e * (3 - 2 * e);
          pos[2 * j] = from[2 * j] + (tgt[2 * j] - from[2 * j]) * e;
          pos[2 * j + 1] = from[2 * j + 1] + (tgt[2 * j + 1] - from[2 * j + 1]) * e;
          dimC[j] = dimF[j] + (dimT[j] - dimF[j]) * e;
        }
      } else {
        for (let i = 0; i < win * 2; i++) pos[i] = tgt[i];
        for (let j = 0; j < win; j++) dimC[j] = dimT[j];
      }
      const vk = 1 - Math.exp(-dt * (me.morphT < 2 ? 5 : 16));
      for (let v = 0; v < NV; v++) { vx[v] += (vTx[v] - vx[v]) * vk; vy[v] += (vTy[v] - vy[v]) * vk; vr[v] += (vTr[v] - vr[v]) * vk; }

      const st = groupStride;
      for (let j = 0; j < win; j++) {
        let a = j - st, b = j + st;
        if (a < 0) a = j;
        if (b >= win) b = j;
        const dx = pos[2 * b] - pos[2 * a], dy = pos[2 * b + 1] - pos[2 * a + 1];
        const l = Math.sqrt(dx * dx + dy * dy);
        if (l > 1e-6) { nrm[2 * j] = -dy / l; nrm[2 * j + 1] = dx / l; }
      }

      // ── Final positions: snare pluck, the cut, hand light ────────────────
      lit.fill(0, 0, win);
      for (let s = 0; s < 2; s++) { handSlot[s] = -1; handNear[s] = 0; }
      let cutting = state === S_CUT, eaten = 0;
      for (let j = 0; j < win; j++) {
        let x = pos[2 * j], y = pos[2 * j + 1], a = dimC[j];
        if (tOn[j]) {
          let age = head - j; if (age < 0) age += win;
          // Snare: a wavelet running from the pen back down the thread.
          let off = 0;
          for (let p = 0; p < PLUCK_N; p++) {
            const el = time - pluckT0[p];
            if (el < 0 || el > 1.6) continue;
            const u = (age / st - 110 * el) / 7;
            if (u < -3 || u > 3) continue;
            off += pluckAmp[p] * Math.exp(-el * 1.9) * (1 - 2 * u * u) * Math.exp(-u * u);
          }
          if (off !== 0) { x += nrm[2 * j] * off * 0.02; y += nrm[2 * j + 1] * off * 0.02; }
          if (cutting) {
            // Oldest first, the thread is drawn into its void.
            const d = (1 - age / Math.max(1, win)) * 1.05;
            let u = (me.stateT - d) / 1.15;
            u = u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u);
            if (u > 0) {
              out[A0] = x; out[A1] = y;
              const v = nearestVoid();
              const rx = x - vx[v], ry = y - vy[v];
              const ang = 2.4 * u, cs = Math.cos(ang), sn = Math.sin(ang), k = 1 - u;
              x = vx[v] + (rx * cs - ry * sn) * k; y = vy[v] + (rx * sn + ry * cs) * k;
              a *= 1 - u * u;
              if (u > 0.5 && u < 0.99) eaten++;
            }
          }
        } else if (cutting || state === S_GAP) a *= 0.5;
        fin[2 * j] = x; fin[2 * j + 1] = y; finA[j] = a;
        if (tOn[j] && a > 0.05) {
          for (let s = 0; s < 2; s++) {
            if (handPres[s] < 0.02) continue;
            const hx = x - handX[s], hy = y - handY[s], d = Math.sqrt(hx * hx + hy * hy);
            const nr = 1 - d / 0.26;
            if (nr > handNear[s]) { handNear[s] = nr; handSlot[s] = j; }
          }
        }
      }
      if (eaten > 0) me.intake = Math.max(me.intake, Math.min(1, eaten / 24));
      for (let s = 0; s < 2; s++) {
        const j = handSlot[s];
        if (j < 0) continue;
        const k = handPres[s] * clamp(handNear[s] * 1.6, 0, 1);
        for (let d = -7; d <= 7; d++) {
          const sl = j + d * st;
          if (sl < 0 || sl >= win) continue;
          const g = Math.exp(-(d * d) / 14) * k;
          if (g > lit[sl]) lit[sl] = g;
        }
      }

      // The pen: wherever the layout says "now" is, carried along with the
      // newest token. Through a change of form it sets out from where it
      // stood, not from that token (in the loom the two are a cloth's width
      // apart) — so it rides the morph, and neither jumps to the end of it
      // nor is dropped onto the thread first.
      if (head >= 0) {
        const settle = me.morphT < MD ? ease(me.morphT / MD) : 1;
        const hold = (1 - settle) * me.penHold;
        me.penPX = fin[2 * head] + me.penOX * settle + (me.penFX - from[2 * head]) * hold;
        me.penPY = fin[2 * head + 1] + me.penOY * settle + (me.penFY - from[2 * head + 1]) * hold;
        const tk = 1 - Math.exp(-dt * 12);
        me.tanX += (me.tanTX - me.tanX) * tk; me.tanY += (me.tanTY - me.tanY) * tk;
        const nl = Math.sqrt(me.tanX * me.tanX + me.tanY * me.tanY);
        if (nl > 1e-4) { me.tanX /= nl; me.tanY /= nl; } else { me.tanX = me.tanTX; me.tanY = me.tanTY; }
      }

      emit();

      // ── What render() needs ──────────────────────────────────────────────
      const full = wrapped ? 1 : (state === S_GAP ? 0 : count / win);
      let fill = state === S_CUT ? Math.max(0, 1 - me.stateT / (CUT_DUR * 0.85)) : full;
      // In the fork only a slice of the void is in view (about 0.37 of its
      // rim), so the measure is lit along that slice, from its middle out.
      const wf = wMode[M_FORK];
      fill *= 1 - 0.63 * wf;
      scratch.rimRot[0] = wf * ((me.aspV > me.asp * 1.1 ? 0.5 : 0.75) - fill * 0.5);
      for (let v = 0; v < NV; v++) {
        voidU[v * 4]     = W * 0.5 + vx[v] * M;
        voidU[v * 4 + 1] = H * 0.5 + vy[v] * M;
        voidU[v * 4 + 2] = vr[v] > 0.003 ? vr[v] * M : 0;
        voidU[v * 4 + 3] = fill;
      }
      scratch.time[0] = time;
      scratch.glow[0] = glowP * 0.95;
      scratch.rim[0] = 0.50 + 0.85 * me.kickEnv + 0.45 * me.bassS + 1.1 * me.intake + 1.2 * me.cutFlash + 0.2 * me.snareEnv;
      scratch.chroma[0] = 0.0012 + 0.0055 * me.kickEnv + 0.004 * me.cutFlash;
      scratch.latAmt[0] = 0.42 * Math.min(1.5, 0.4 + glowP * 0.6);
      // Persistence: where the light drifts as it fades.
      const hl = 0.05 + me.mem * me.mem * 1.3;
      scratch.decay[0] = Math.pow(0.5, dt / hl);
      scratch.floor[0] = useFloat ? 0 : 0.6 / 255;
      const rate = state === S_LIVE ? BASE_RATE * speed : 0;
      const zIris = (0.05 + 0.10 * me.mem), zHelix = 0.02 * rate + 0.04, zLoom = 0.011 * rate;
      scratch.zoom[0] = dt * (wMode[M_IRIS] * zIris + wMode[M_HELIX] * zHelix + wMode[M_LOOM] * zLoom);
      scratch.swirl[0] = dt * (wMode[M_IRIS] * 0.05 + wMode[M_HELIX] * 0.10);
      // Fork: the trails ride with the world as the camera follows the pen.
      let dcx = me.camX - me.camPX, dcy = me.camY - me.camPY;
      me.camPX = me.camX; me.camPY = me.camY;
      if (camCut) { dcx = 0; dcy = 0; camCut = false; }                               // a new context, not motion
      if (me.aspV > me.asp * 1.1) { scratch.shift[0] = -dcy * wf * M / W; scratch.shift[1] = -dcx * wf * M / H; }
      else { scratch.shift[0] = -dcx * wf * M / W; scratch.shift[1] = dcy * wf * M / H; }
      // Trails drift toward the void — or, on the loom, toward the cloth beam.
      const wl = wMode[M_LOOM];
      const lcx = vx[0] * (1 - wl), lcy = vy[0] * (1 - wl) - 1.6 * wl;
      scratch.center[0] = 0.5 + lcx * M / W;
      scratch.center[1] = 0.5 - lcy * M / H;
      // Vignette / colour-split centre: the void, kept on screen.
      scratch.vig[0] = W * 0.5 + clamp(vx[0], -0.3 * me.asp, 0.3 * me.asp) * M;
      scratch.vig[1] = H * 0.5 + clamp(vy[0], -0.3 * me.aspV, 0.3 * me.aspV) * M;
      built = true;
    }

    // ── render ─────────────────────────────────────────────────────────────
    function render() {
      if (gl.isContextLost()) return;
      // The context is shared with whichever webgl2 fx ran before, so every
      // piece of state this depends on is set here, not assumed.
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.STENCIL_TEST);
      gl.disable(gl.BLEND);
      gl.colorMask(true, true, true, true);
      gl.blendEquation(gl.FUNC_ADD);
      if (!built || !targetsOk) {
        // Nothing to show yet: an opaque black frame, not the last quale's.
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, W, H);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        return;
      }

      const read = flip ? 2 : 1, write = flip ? 1 : 2;

      gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
      if (nInst > 0) gl.bufferSubData(gl.ARRAY_BUFFER, 0, inst, 0, nInst * INST_F);

      // 1. This frame's halo, half-res, additive.
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbos[0]);
      gl.viewport(0, 0, hw, hh);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(progSeg);
      gl.uniform2f(USeg('uRes'), W, H);
      gl.uniform4fv(USeg('uVoid[0]'), voidU);
      gl.uniform1f(USeg('uHaloMul'), 3.4);
      gl.uniform1fv(USeg('uHaloPad'), scratch.haloPad);
      if (nInst > 0) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.bindVertexArray(vaoSeg);
        gl.uniform1f(USeg('uPass'), 0);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, nInst);
      }

      // 2. Persistence: max(last frame, drifting and fading; this frame).
      gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbos[write]);
      gl.useProgram(progFeed);
      gl.bindVertexArray(vaoTri);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texs[read]);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, texs[0]);
      gl.uniform1i(UFeed('uPrev'), 0);
      gl.uniform1i(UFeed('uHalo'), 1);
      gl.uniform2fv(UFeed('uCenter'), scratch.center);
      gl.uniform2fv(UFeed('uShift'), scratch.shift);
      gl.uniform1fv(UFeed('uZoom'), scratch.zoom);
      gl.uniform1fv(UFeed('uSwirl'), scratch.swirl);
      gl.uniform1fv(UFeed('uDecay'), scratch.decay);
      gl.uniform1fv(UFeed('uFloor'), scratch.floor);
      gl.uniform1fv(UFeed('uAspect'), scratch.aspect);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // 3. Composite to the screen (opaque — alpha 1 everywhere).
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, W, H);
      gl.useProgram(progComp);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texs[write]);
      gl.uniform1i(UComp('uAccum'), 0);
      gl.uniform2f(UComp('uRes'), W, H);
      gl.uniform1fv(UComp('uTime'), scratch.time);
      gl.uniform2fv(UComp('uVig'), scratch.vig);
      gl.uniform3fv(UComp('uRimCol'), cHot);
      gl.uniform3fv(UComp('uLatCol'), cLat);
      gl.uniform1fv(UComp('uGlow'), scratch.glow);
      gl.uniform1fv(UComp('uRim'), scratch.rim);
      gl.uniform1fv(UComp('uRimRot'), scratch.rimRot);
      gl.uniform1fv(UComp('uChroma'), scratch.chroma);
      gl.uniform1f(UComp('uLatCell'), Math.max(8, Math.round(13 * U)));
      gl.uniform1fv(UComp('uLatAmt'), scratch.latAmt);
      gl.uniform1f(UComp('uScanPx'), Math.max(2, Math.round(3 * U)));
      gl.uniform4fv(UComp('uVoid[0]'), voidU);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // 4. The crisp cores on top, additive, leaving alpha at 1.
      if (nInst > 0) {
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
        gl.useProgram(progSeg);
        gl.bindVertexArray(vaoSeg);
        gl.uniform1f(USeg('uPass'), 1);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, nInst);
      }

      // Leave the shared context tidy for whoever draws next.
      gl.disable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ZERO);
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.useProgram(null);
      flip ^= 1;
    }

    return {
      resize(w, h /*, dpr */) {
        W = Math.max(2, w | 0); H = Math.max(2, h | 0);
        M = Math.min(W, H); U = M / 1080;
        scratch.haloPad[0] = 5 * U; scratch.aspect[0] = W / H;
        // core calls this on every DPR/layout pass, changed or not — only a
        // real size change may reallocate (and so wipe the trails).
        // (Half the canvas — up to a point. The halo is soft; past HALO_MAX on
        // its long side it gains nothing, and three float targets at 4K are
        // pure fill.)
        const side = Math.max(W, H);
        const tw = Math.max(2, side > 2 * HALO_MAX ? Math.round(W * HALO_MAX / side) : W >> 1);
        const th = Math.max(2, side > 2 * HALO_MAX ? Math.round(H * HALO_MAX / side) : H >> 1);
        if (!gl.isContextLost() && (tw !== hw || th !== hh || !targetsOk)) allocTargets(tw, th);
      },
      update,
      render,
      dispose() {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        gl.disable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ZERO);
        gl.useProgram(null);
        for (let i = 0; i < 3; i++) { gl.deleteFramebuffer(fbos[i]); gl.deleteTexture(texs[i]); }
        gl.deleteBuffer(instBuf);
        gl.deleteVertexArray(vaoSeg);
        gl.deleteVertexArray(vaoTri);
        gl.deleteProgram(progSeg);
        gl.deleteProgram(progFeed);
        gl.deleteProgram(progComp);
      },
    };
  },
};
