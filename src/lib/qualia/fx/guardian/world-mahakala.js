// Guardian — the Mahākāla mask: the protector with five skulls in his crown,
// retold in this quale's own language. The mask itself lends his shape: where
// each feature sits is measured from the model (ART below), and its carved
// relief is the ground his face stands on. What he is made of is candy: brows
// and beard of flame feathers, a headband of jewels, rolls of cord round
// staring eyes, five skulls of sugar.
//
// His skin is alive. It is lines of yarn that run round every feature, or it is
// beads, strung in rings round the third eye, in bands of colour that travel
// outward from the features; and it goes from the one to the other and back.
// The jaw drops, and the throat behind the teeth is this world's portal. On
// each skull stands a flame in one of the five wisdoms' colours, behind the
// crown opens a fan of peacock feathers with an eye in every tip, and strings of
// beads stream out from behind it all: their reach is the spectrum.
//
// It has one face (single), and it is mirror-symmetric. What the journey varies
// is its set-piece, its colours, the size of its beads and the sky it hangs in.
// The set-pieces: a lotus opens over the brow while beads break out all over the
// skin (0); the third eye becomes a sun (1); he roars, the jaw at its lowest and
// the tongue out (2); the mask draws aside like a curtain, and something far
// larger looks out from behind it (3).

import { clamp, smooth, env, rng } from './util.js';

// ── the model ───────────────────────────────────────────────────────────────
// A copy of what this world needs of src/assets/qualia/mahakala/home.json, in
// that file's own units (fractions of the art, y down; lean in degrees). The
// checks read the file and fail if the two disagree.
export const ART = {
  aspect: 0.7283,
  eyes: {
    left:  { at: [0.303, 0.529], r: 0.045 },
    third: { at: [0.5251, 0.3057], r: 0.022 },
    right: { at: [0.770, 0.529], r: 0.045 },
  },
  skulls: [
    { at: [0.105, 0.262], r: 0.060, lean: -52 },
    { at: [0.205, 0.165], r: 0.085, lean: -27 },
    { at: [0.513, 0.125], r: 0.085, lean: 0 },
    { at: [0.805, 0.160], r: 0.085, lean: 27 },
    { at: [0.893, 0.250], r: 0.055, lean: 50 },
  ],
  mouth: { at: [0.525, 0.757], r: [0.185, 0.050] },
};

// Figure units: y up, the mask about 2 high; x from the middle of the face,
// the two sides of the model averaged into one (it was carved by hand, and
// hangs a little turned; this one is folded about x = 0).
const ASPECT = ART.aspect;
const fig = ([u, v]) => [(u - 0.5) * 2 * ASPECT, (0.5 - v) * 2];
const MID = 0.5 * (fig(ART.eyes.third.at)[0] + fig(ART.mouth.at)[0]);
const pair = (l, r) => {
  const a = fig(l.at), b = fig(r.at);
  return { x: 0.5 * (Math.abs(a[0] - MID) + Math.abs(b[0] - MID)), y: 0.5 * (a[1] + b[1]), r: (l.r + r.r) * ASPECT, lean: 0.5 * (Math.abs(l.lean) + Math.abs(r.lean)) * Math.PI / 180 };
};
const EYES = pair({ lean: 0, ...ART.eyes.left }, { lean: 0, ...ART.eyes.right });
const EYE_3 = [0, fig(ART.eyes.third.at)[1], ART.eyes.third.r * 2 * ASPECT];
// the skulls: the middle one, and one of each pair beside it
const SKULLS = [
  { x: 0, y: fig(ART.skulls[2].at)[1], r: ART.skulls[2].r * 2 * ASPECT, lean: 0 },
  pair(ART.skulls[1], ART.skulls[3]),
  pair(ART.skulls[0], ART.skulls[4]),
];
// The opening of the mouth at rest: its middle, half its width, half its height
// (between the lips; the model's own numbers run between the rows of teeth).
export const MOUTH = [0, fig(ART.mouth.at)[1] + 0.012, ART.mouth.r[0] * 2 * ASPECT * 0.97, ART.mouth.r[1] * 2 * 1.04];
const LIP = MOUTH[1] + MOUTH[3];                       // the upper lip's edge, which stays where it is
// The jaw's travel, figure units: its drop at rest, and what a full roar adds;
// and over how much skin under the upper lip most of the drop is taken up.
const JAW_REST = 0.006, JAW_DROP = 0.20, SLACK = 0.05;
const TAKEN = 2 * MOUTH[3] / (2 * MOUTH[3] + SLACK);    // …how much of it the lower lip has
// The world is the figure, moved so that the mask hangs a little low, leaving the crown its room.
const ORIGIN = [0, -0.10];
// The throat — this world's portal — is the middle of the mouth.
const throatY = (jaw) => MOUTH[1] - 0.5 * TAKEN * (JAW_REST + JAW_DROP * jaw) + ORIGIN[1];
// How far the bloom's front lags from the third eye to the chin (see mGrow).
const SPREAD = 1.7, SPAN = 1.42;

/** A number the way GLSL wants a float written. */
const fl = (x) => { const r = +x.toFixed(5); return Number.isInteger(r) ? r.toFixed(1) : String(r); };
const vec = (...v) => `vec${v.length}(${v.map(fl).join(', ')})`;

const CHUNK = /* glsl */`
uniform sampler2D uMaskRelief;   // the model's carving: R height (0 the back plane, 1 nearest)

#define ME_JAW    uE[0]
#define ME_WIND   uE[1]
#define ME_MANE   uE[2]
#define ME_EYE    uE[3]
#define ME_EYE3   uE[4]
#define ME_RAD    uE[5]
#define ME_SUN    uE[6]
#define ME_PART   uE[7]
#define ME_LOTUS  uE[9]
#define ME_GAZE   vec2(uE[10], uE[11])
#define ME_SPIN   uE[12]
#define ME_FLOW   uE[16]
#define ME_MOSAIC uE[17]
#define ME_ANGER  uE[18]

#define MG_SKY    uG[1]
#define MG_BEAD   uG[2]
#define MG_IRIS   uG[3]
#define MG_SEED   uG[4]

// Spaces: q the world / m the mask, x from its midline / f its one half (x mirrored; and drawn aside, when the
// mask parts) / a the same with the jaw put back, which is where the skin and whatever rides on it are laid out.
const vec2  M_ORIGIN = ${vec(...ORIGIN)};
const vec3  M_EYE = ${vec(EYES.x, EYES.y, EYES.r)};         // the iris: where it is, how large
const vec3  M_EYE3 = ${vec(...EYE_3)};
const vec4  M_MOUTH = ${vec(...MOUTH)};      // its opening at rest: middle, half size
const float M_LIP = ${fl(LIP)}, M_SLACK = ${fl(SLACK)}, M_TAKEN = ${fl(TAKEN)};
const float M_JAW_REST = ${fl(JAW_REST)}, M_JAW_DROP = ${fl(JAW_DROP)};
const vec4  M_SKULL[3] = vec4[3](${SKULLS.map((s) => vec(s.x, s.y, s.r, s.lean)).join(', ')});   // where, radius, lean
const vec2  M_FACE = vec2(0.0, -0.17);                                  // the face: an egg, a little square: its middle…
const vec2  M_FACER = vec2(0.555, 0.69);                                // …and its half axes
const vec2  M_BROW = vec2(0.170, 0.130), M_BROWD = vec2(0.8480, 0.5300); // a brow: where it starts, and which way it runs
const vec3  M_BLUE = vec3(0.071, 0.231, 0.604);                         // his own blue, whatever the palette does
// the five wisdoms' colours, in the crown's order (the middle, the inner pair, the outer pair; left, then right)
const vec3  M_WISDOM[5] = vec3[5](vec3(0.98, 0.95, 0.90), vec3(1.00, 0.80, 0.16), vec3(0.16, 0.42, 1.00), vec3(1.00, 0.20, 0.26), vec3(0.20, 0.90, 0.48));
const float M_SPREAD = ${fl(SPREAD)}, M_SPAN = ${fl(SPAN)};
const vec3  M_PART = vec3(-0.25, 0.60, 0.27);                           // where the mask parts: the middle of the gap, half its height, half its width

// ── the jaw ──
// How far the jaw has dropped, x from the midline: it dies away over the cheeks.
float mDrop(float x) { return (M_JAW_REST + M_JAW_DROP * ME_JAW) * ss(0.50, 0.26, x); }
// The skin under the upper lip comes down with it: at the lip not at all, soon after by nearly the whole of it.
float mDown(float y, float j) { float d = max(M_LIP - y, 0.0); return y - j * d / (d + M_SLACK); }
// …and the other way: where on the mask at rest the skin at height y belongs.
float mUp(float y, float j) {
  float d = M_LIP - y;
  if (d <= 0.0) return y;
  float b = M_SLACK + j - d;
  return M_LIP - 0.5 * (sqrt(b * b + 4.0 * d * M_SLACK) - b);
}

// ── the form ──
// The relief's height at a point of the mask, smooth at any distance: a cubic B-spline over the mip that is a
// quarter its size, in four taps.
float mRelief(vec2 a) {
  vec2 uv = vec2(0.5 + (${fl(MID)} - a.x) / ${fl(2 * ASPECT)}, 0.5 - a.y * 0.5);
  vec2 sz = vec2(textureSize(uMaskRelief, 2));
  vec2 st = uv * sz - 0.5, i = floor(st), f = st - i, f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w3 = f3 / 6.0, w2 = 1.0 - w0 - w1 - w3, g0 = w0 + w1, g1 = w2 + w3;
  vec2 p0 = (i - 0.5 + w1 / g0) / sz, p1 = (i + 1.5 + w3 / g1) / sz;
  return g0.y * (g0.x * textureLod(uMaskRelief, p0, 2.0).r + g1.x * textureLod(uMaskRelief, vec2(p1.x, p0.y), 2.0).r)
       + g1.y * (g0.x * textureLod(uMaskRelief, vec2(p0.x, p1.y), 2.0).r + g1.x * textureLod(uMaskRelief, p1, 2.0).r);
}
float mFace(vec2 c, out float k) { return sdSuper(c - M_FACE, M_FACER, 2.4, k); }
// How far a point of the skin is from whatever stands on it (and from its own rim): what its lines run round, and
// the bands of its beads.
float mField(vec2 c) {
  float d = length((c - vec2(M_EYE.x, 0.010)) / vec2(1.0, 0.80)) - 0.225;                   // the eye and its rolls
  d = min(d, (length((c - vec2(0.385, -0.215)) / vec2(1.0, 0.66)) - 0.185) * 0.8);          // the pouch under it
  d = smin(d, (length((c - M_MOUTH.xy) / vec2(1.0, 0.62)) - 0.345) * 0.8, 0.05);            // the mouth
  d = smin(d, length((c - vec2(0.0, -0.18)) / vec2(1.0, 1.45)) - 0.150, 0.04);              // the nose
  d = smin(d, length(c - M_EYE3.xy) - 0.140, 0.05);
  vec2 b = c - M_BROW;
  d = smin(d, length(b - clamp(dot(b, M_BROWD), 0.0, 0.42) * M_BROWD) - 0.045, 0.04);
  return smin(d, (1.0 - length((c - M_FACE) / M_FACER)) * 0.60, 0.06);
}
// A leaf, a feather, a tongue of fire: p from its root (y along it), l long, w half its width where it is widest.
// r: how thick it is here; t: 0 at the root … 1 at the point.
float mLeaf(vec2 p, float l, float w, out float r, out float t) {
  t = clamp(p.y / max(l, 1e-4), 0.0, 1.0);
  r = w * (1.0 - t * t) * (0.62 + 0.95 * t) * 1.24;
  float x = abs(p.x) - r;
  r = max(r, 0.003);
  if (p.y < 0.0 || p.y > l) return length(vec2(max(x, 0.0), p.y - clamp(p.y, 0.0, l)));
  return x / sqrt(1.0 + 4.0 * w * w / (l * l + 1e-6));
}

// ── colour ──
// A palette colour turned to the warm side of the wheel (pink, red, orange, yellow) and kept saturated: wherever
// the palette has drifted to, his fire stays fire against his blue.
vec3 mWarm(vec3 c) {
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), d = max(mx - mn, 1e-4);
  float h = mx == c.r ? (c.g - c.b) / d : (mx == c.g ? 2.0 + (c.b - c.r) / d : 4.0 + (c.r - c.g) / d);
  float x = fract(h / 6.0 + 0.10);                                      // the warm arc is x in 0 .. 0.25
  x = x < 0.25 ? x : (x < 0.625 ? (0.625 - x) * 0.6667 : (x - 0.625) * 0.6667);
  vec3 p = clamp(abs(fract(x - 0.10 + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
  return mix(vec3(1.0), p, max(d / max(mx, 1e-4), 0.82));
}
// Fire, t from its root to its tip: crimson, orange, yellow, each leaning toward the palette.
vec3 mFire(float t, float i, float ph) {
  vec3 root = mix(vec3(0.86, 0.02, 0.20), mWarm(candy(i, ph)), 0.45), tip = mix(vec3(1.00, 0.74, 0.12), mWarm(candy(i + 6.0, ph)), 0.35);
  return mix(mix(root, vec3(1.00, 0.30, 0.04), ss(0.0, 0.50, t)), tip, ss(0.30, 0.95, t));
}
// Lips, gums, tongue.
vec3 mRose(float i) { return mix(vec3(1.00, 0.10, 0.26), mWarm(candy(i, 0.0)), 0.28); }
// His blue, from the navy of the deepest folds (0) to the turquoise of the crests (1).
vec3 mBlue(float l) {
  return mix(mix(vec3(0.020, 0.035, 0.200), M_BLUE * 1.15, ss(0.0, 0.35, l)), mix(vec3(0.09, 0.46, 1.00), vec3(0.38, 0.92, 1.00), ss(0.65, 1.0, l)), ss(0.28, 0.72, l));
}
// How far a bead has grown, 0 none … 1 full, d3 from the third eye and inset inside the face's rim: the bloom, whose
// front runs out from the third eye; the rings every kick sends through the skin while the third eye is a sun; and
// a build's creep in from the rim.
float mGrow(float d3, float inset, float chance) {
  float g = ss(0.0, 1.0, ME_MOSAIC * (1.0 + M_SPREAD) - M_SPREAD * (d3 / M_SPAN + chance));
  vec4 kd = d3 - 0.06 - 1.5 * uKick;
  g += ME_SUN * dot(exp(-kd * kd * 70.0), exp(-uKick * 1.6) * (1.0 - exp(-uKick * 14.0)));
  g += ss(0.0, 1.0, ME_WIND * 1.25 - inset * 6.4);
  return min(g, 1.0);
}
// Band k of the pattern the beads are strung in: his blues, and between them the palette.
vec3 mBand(float k) {
  float j = mod(k, 5.0);
  return j < 0.5 ? candy(k * 1.4, 0.0) : j < 1.5 ? mBlue(0.52) : j < 2.5 ? mBlue(0.95) : j < 3.5 ? candy(k * 1.4 + 3.0, 0.0) : mBlue(0.26);
}

// ── backdrop: the sky, a few stars where it is dark, a breath of blue round the figure ──
// sd: distance outside the mask's outline. v: the point from the third eye.
vec3 mBackdrop(vec2 q, float sd, vec2 v, vec3 skyTop, vec3 skyLow) {
  vec3 col = mix(skyLow, skyTop, ss(-2.2, 1.1, q.y));
  float dark = ss(0.55, 0.15, dot(skyTop, vec3(0.33)));
  if (dark > 0.01) {
    vec2 g = q * 9.0, c = floor(g);
    float h = hash21(c + MG_SEED);
    vec2 o = vec2(hash21(c + 3.1), hash21(c + 7.7)) - 0.5;
    float tw = 0.5 + 0.5 * sin(uTime * (1.0 + 4.0 * h) + h * 40.0);
    col += vec3(1.0, 0.92, 0.80) * ss(0.07, 0.0, length(fract(g) - 0.5 - o * 0.7)) * step(0.72, h) * tw * dark;
  }
  float dOut = max(sd, 0.0);
  col += M_BLUE * exp(-dOut * 7.0) * (0.34 + 0.40 * uAudio.x);
  col += vec3(0.0, 0.83, 1.0) * exp(-dOut * 22.0) * 0.22 * uAudio.w;     // the kick: a rim, not a flash
  if (ME_RAD > 0.003) {
    // the third eye as a sun: long rays and short ones between them, turning slowly, a ring running out
    // along them from every kick, and its glow behind the crown
    float r = length(v);
    float ph = abs(atan(v.x, v.y + 1e-7)) / TAU * 16.0 + uTime * 0.03;
    float ray = pow(abs(cos(PI * ph)), 7.0) * exp(-r * 0.85) + 0.6 * pow(abs(sin(PI * ph)), 12.0) * exp(-r * 2.0);
    vec4 kd = r - 0.10 - 1.5 * uKick;
    float wave = dot(exp(-kd * kd * 26.0), exp(-uKick * 1.6) * (1.0 - exp(-uKick * 14.0)));
    col = mix(col, candy(floor(ph + 0.5) * 3.0) * 1.35 + 0.15 * (1.0 - uVoid), min(ray * (0.85 + 0.9 * wave), 1.0) * ME_RAD * 0.92);
    col += GLOW * (exp(-r * r * 1.6) * 0.42 + wave * exp(-r * 1.2) * 0.12) * ME_RAD;
  }
  return col;
}

vec3 world(vec2 q) {
  float tm = uTime;
  vec3 skyTop, skyLow;
  skyCols(mix(MG_SKY, 3.0, uVoid), skyTop, skyLow);
  float bass = uAudio.x, mids = uAudio.y, highs = uAudio.z, beat = uAudio.w;

  // ── where this pixel is on the mask ──
  // The mask can part down its middle, below the third eye: the halves draw aside like the lids of an eye.
  vec2 m = q - M_ORIGIN;
  float gb = M_PART.z * ME_PART, yg = m.y - M_PART.x, part = 0.0, across = 1.0;
  if (gb > 1e-3 && abs(yg) < M_PART.y) {
    float R = (M_PART.y * M_PART.y + gb * gb) / (2.0 * gb);
    part = max(sqrt(R * R - yg * yg) - (R - gb), 0.0);
    across = sqrt(1.0 - yg * yg / (R * R));                               // (from a way across to a distance from the edge)
  }
  vec2 f = vec2(abs(m.x) - part, m.y);
  float side = m.x < 0.0 ? 0.0 : 1.0;
  float jx = mDrop(max(f.x, 0.0));
  vec2 a = vec2(f.x, mUp(f.y, jx));

  float ko, so = sdSuper(f - vec2(0.0, -0.02), vec2(0.66, 0.90), 2.4, ko);     // the outline, near enough: what streams out from behind it
  vec3 bg = mBackdrop(q, so, vec2(f.x, m.y) - M_EYE3.xy, skyTop, skyLow);
  kitReset();
  ripple(length(f - M_EYE3.xy));                                         // a kick lands on the third eye, and its ring crosses the mask from there
  float mane = ME_MANE;

  // ── aureole: strings of beads streaming out from behind the mask; their reach is the spectrum ──
  // A build draws them in tight; a roar, or the drop, stands them out like a mane and throws beads off their ends.
  // It hangs well behind him (as the fan and the beard do, each a little nearer): what is painted over it stands higher.
  gB = -0.38;
  if (so > -0.10 && so < 0.95 + 0.9 * mane) {
    vec2 org = vec2(0.0, -0.04), v = f - org;
    float r = length(v);
    const float N = 60.0, pitch = 0.058;                                 // strings round the mask; a bead's pitch along one
    float fa = atan(v.x, v.y + 1e-7) / TAU * N, ai = floor(fa);
    float thc = (ai + 0.5) / N * TAU;                                    // this string's own bearing
    float h = hash11(ai * 1.7 + MG_SEED);
    float L = (0.14 + 0.20 * h + 0.52 * spec(abs(thc) / PI * 0.9) + 0.05 * beat) * (1.0 - 0.55 * ME_WIND) * (1.0 + 1.5 * mane);
    float s = r / pitch - ME_FLOW * 0.8 + 0.5 * mod(ai, 2.0) + 3.0 * ME_WIND - 7.0 * mane;
    float k = floor(s), dr = (s - k - 0.5) * pitch;                      // along the string, from the bead's centre
    vec2 c = org + (r - dr) * vec2(sin(thc), cos(thc));
    float kc, sdc = sdSuper(c - vec2(0.0, -0.02), vec2(0.66, 0.90), 2.4, kc);
    // … beads thrown clear of the string's end fly on alone, one here and there
    float spark = mane * step(0.55, hash21(vec2(ai, k) + MG_SEED)) * ss(L * 1.9, L * 1.1, sdc);
    float size = ss(-0.10, -0.02, sdc) * max(ss(L, L * 0.40, sdc), 0.8 * spark);
    float rb = min(0.47 * pitch, 0.45 * (r - dr) * TAU / N) * size;
    if (rb > gPx * 0.3) {
      vec2 l = vec2((fa - ai - 0.5) * r * TAU / N, dr);
      vec3 col = mix(candy(k + 6.0, 0.0), candy(7.0, 0.0), 0.25 * ss(L * 0.5, L, sdc));
      float dl = length(l);
      rb *= 1.0 + 0.12 * gWave;
      float cb = inlaid(tagBead(putOrn(dl - rb + gPx * ss(1.5 * gPx, 0.0, rb), rb, col, 0.9), k * 3.1 + ai * 17.3, rb), l, rb, k + 3.0 * ai);
      // (every third bead of a string is a lamp, and the kicks walk them out along it)
      lamp(cb, col, dl / rb, rb, (0.25 + 0.90 * X_BEAT) * walk(k / 3.0));
    }
  }
  gB = 0.0;

  // ── behind the crown: a fan of peacock feathers from ear to ear, an eye on each that looks about ──
  {
    vec2 v = f - vec2(0.0, 0.06);
    float r = length(v), an = atan(v.x, v.y + 1e-7);                     // 0 straight up
    if (r > 0.40 && r < 1.30 && an < 1.70) {
      const float SEC = 0.170;                                           // from feather to feather
      for (int k = 0; k < 2; k++) {
        float fk = float(k), i = floor(an / SEC + 0.5 - 0.5 * fk), at = (i + 0.5 * fk) * SEC, off = an - at;
        if (at > 1.55) continue;
        vec2 p = r * vec2(sin(off), cos(off));
        float R = (0.93 - 0.12 * fk - 0.05 * at * at) * (1.0 + 0.10 * ME_SUN + 0.20 * mane - 0.12 * ME_WIND) + 0.07 * spec(at * 0.45) + 0.006 * sin(tm * 1.1 + i * 1.7 + fk);
        float w = 0.5 * SEC * R * 0.94, t;
        float sd = sdFang(p, vec2(0.0, 0.40), vec2(0.0, R - w), 0.030, w, t);
        float cv = putFloat(sd, 0.7 * mix(0.030, w, t), -0.30 + 0.07 * fk, mix(mBlue(0.12), candy(4.0 + 2.0 * fk, 0.0) * 0.55, 0.65 * t), 0.75);
        if (cv > 0.0) {
          skinned(cv, p.y - 1.3 * abs(p.x), 0.0150, 5.0 + 3.0 * fk, 0.62);                      // its barbs
          vec2 l = p - vec2(0.0, R - 1.05 * w);
          float d = length(l), re = 0.62 * w;
          putFloat(d - re, 0.5 * re, -0.24 + 0.07 * fk, mix(GOLD, candy(2.0 + i, 0.0), 0.35), 0.9);
          cv = putFloat(d - 0.76 * re, 0.4 * re, -0.22 + 0.07 * fk, mBlue(0.95), 0.95);
          if (cv >= 0.5) { gCraft = C_IRIS; gWork = vec4((l - 0.10 * re * vec2(ME_GAZE.x * (2.0 * side - 1.0), ME_GAZE.y)) / (0.60 * re), 0.60 * re, MG_IRIS + 0.45 + 0.11 * i); gCell = 0.15 + 0.5 * beat; }
        }
      }
    }
  }

  // ── crown: on each of the five skulls a flame in its wisdom's colour ──
  // Three tongues to a flame, the tall one between two that lean out, each lined with its own fire. A flame leaves
  // its skull along the skull's lean and bends upright as it climbs. Its height is its band of the spectrum; the
  // mids make it lick; all five stand tall while the third eye is a sun.
  if (m.y > 0.42) {
    for (int k = 2; k >= 0; k--) {
      vec4 sk = M_SKULL[k];
      float fk = float(k), who = k == 0 ? 0.0 : 2.0 * fk - 1.0 + side;
      vec2 ax = vec2(sin(sk.w), cos(sk.w)), dv = f - sk.xy - ax * sk.z * 1.05;
      float al = dot(dv, ax), ac = dot(dv, vec2(ax.y, -ax.x));           // along the flame's axis, and across it
      float L = (0.20 + 0.36 * spec((fk + 0.5) / 3.0 * 0.92) + 0.05 * beat) * (1.0 + 0.9 * ME_SUN + 0.4 * mane) * (1.0 - 0.18 * fk);
      float w0 = 0.52 * sk.z;
      ac += 0.85 * ax.x * (L + 0.10) * sq(clamp((al + 0.10) / (L + 0.10), 0.0, 1.0));   // the bend
      if (al > -0.16 && al < L + 0.04 && abs(ac) < 3.0 * w0 + 0.08) {
        float sdF = 1e3, rF = 0.01, uF = 0.0;
        for (int j = 0; j < 3; j++) {
          float fj = float(j), lean = fj < 0.5 ? 0.0 : (fj < 1.5 ? -1.0 : 1.0);
          float Lj = L * (fj < 0.5 ? 1.0 : 0.66 + 0.12 * sin(tm * 1.9 + fk * 2.3 + fj * 1.7));
          float u = clamp((al + 0.10) / (Lj + 0.10), 0.0, 1.0);
          float lick = sin(u * 5.5 - tm * (1.6 + 0.2 * fk) + fk * 1.9 + fj * 2.1) * (0.5 + 0.9 * mids);
          float x = ac - lean * w0 * (0.55 + 1.5 * u * (1.0 - 0.55 * u)) - (k == 0 && j == 0 ? 0.0 : 0.06) * lick * u * u;   // its spine leans out, and licks
          float fw = w0 * (fj < 0.5 ? 1.0 : 0.72) * (1.0 - u) * (0.80 + 1.5 * u) + 0.003;       // a belly, then drawn to a point
          float sdj = length(vec2(x, al - clamp(al, -0.10, Lj))) - fw;
          if (sdj < sdF) { sdF = sdj; rF = fw; uF = u; }
        }
        vec3 wis = M_WISDOM[int(who + 0.5)] * (k == 0 ? vec3(0.62, 0.56, 0.72) : vec3(1.0));
        // (light comes through a flame; and it keeps its wisdom's colour, whatever film the look lays on it. Under a
        // bright sky its own light would only bleach it: there it is all paint, deep at the root)
        float day = 1.0 - uVoid;
        float cv = tagFilm(tagThin(putForm(sdF, rF, mix(wis * wis * mix(1.0, 0.62, uF) * day + wis * uVoid, vec3(1.0, 0.96, 0.84), 0.35 * ss(0.45, 1.0, uF) * uVoid), 0.85), 0.7), 0.4);
        if (cv > 0.0) {
          skinned(cv, -sdF + tm * 0.006, 0.015, 4.0 + who, 0.72);
          gEm += wis * (0.14 + 0.45 * highs + 0.55 * ME_SUN) * (1.0 - 0.8 * day) * ss(0.0, 0.6, uF) * cv * (1.0 + 1.6 * L_EMIS * small(rF));
        }
      }
    }
  }

  // ── ears: long, and hung with hoops ──
  if (f.x > 0.46 && abs(f.y + 0.16) < 0.50) {
    float k;
    vec2 v = rot(f - vec2(0.640, -0.020), 0.10), er = vec2(0.080, 0.205);
    float sd = sdEll(v, er, k);
    gB = -0.16;
    float cv = tagThin(putForm(sd, 0.040, mBlue(0.62), 0.7), 0.8);
    if (cv > 0.0) {
      float s = atan(v.y, v.x) / TAU * 34.0 + 64.0;
      ribs(cv, fract(s), 0.010);
      corded(cv, s, (k - 0.80) / 0.20, 0.022, 1.2, 5.0);
    }
    vec2 vi = v - vec2(-0.012, 0.010);
    sd = sdEll(vi, er * vec2(0.62, 0.74), k);
    skinned(tagThin(putForm(sd, 0.026, mFire(0.5 - 1.5 * vi.y, 0.0, 0.0), 0.7), 1.0), -sd, 0.012, 3.0, 0.35);
    sd = sdEll(f - vec2(0.655, -0.275), vec2(0.040, 0.080), k);
    skinned(putForm(sd, 0.036, mBlue(0.80), 0.8), -sd + tm * 0.003, 0.012, 6.0, 0.6);
    // the hoop swings a little on the beat
    vec2 hv = f - vec2(0.655 + 0.012 * sin(tm * 1.3), -0.415);
    putBeads(hv, 0.066, 15.0, 0.0145, ME_SPIN * 1.5, 1.0, 3.0, 0.30 + 0.90 * X_BEAT);
    float hr = length(hv);
    inlaid(tagBead(putOrn(hr - 0.036, 0.036, candy(1.0, 0.0), 1.0), 61.0, 0.036), hv, 0.036, 120.5);
    gB = 0.0;
  }

  // ── beard: two rows of flame feathers round the jaw ──
  {
    vec2 v = (a - M_FACE) / M_FACER;
    float r = length(v), an = atan(v.x, -v.y);                           // 0 straight down, a quarter turn at the ear
    if (an < 2.05 && r > 0.80 && r < 1.55) {
      for (int k = 0; k < 2; k++) {
        float fk = float(k), sec = 0.128, w = 0.60 * sec * (0.52 + 0.10 * r);
        float hang = an + (0.10 + 0.06 * sin(tm * 0.7 + 3.0 * r)) * sq(max(r - 0.9, 0.0)) * 14.0;    // they curl up at the ends
        float i = max(floor(hang / sec + 0.5 * fk), 0.0), off = hang - (i + 0.5 - 0.5 * fk) * sec;
        float L = (k == 0 ? 0.150 : 0.098) * (0.82 + 0.30 * hash11(i * 3.7 + fk * 9.0) + 0.75 * spec((i + 0.5) * sec / 2.0 * 0.9)) * (1.0 + 0.55 * mane) * ss(2.05, 1.65, (i + 0.5) * sec);
        float th, t, scale = 0.62;
        vec2 p = vec2(off * r * scale, (r - 0.90) * scale);
        float sd = mLeaf(p, L + 0.05, w, th, t);
        float cv = tagThin(putFloat(sd, th * 0.9, -0.12 + 0.07 * fk, mFire(t, k == 0 ? 0.0 : 1.0, -L_FLOW * (1.6 * t + 0.2 * i)), 0.85), 0.5);
        if (cv > 0.0) {
          if (k == 0) { float s = t * (L + 0.05) / 0.022; ribs(cv, fract(s), th * 0.22); corded(cv, s, p.x / th, th, 0.022 / th, mod(i, 3.0) * 3.0 + 1.0); }
          else skinned(cv, -sd, 0.011, i + 2.0, 0.45);
          burn(cv, mFire(1.0, 0.0, 0.0), t, w, 0.20 + 0.8 * beat);
        }
      }
    }
  }

  if (f.x > -2.0 * gPx) {
    // ── the face ──
    float kf, sf = mFace(a, kf);
    throwShadow(sf, 0.08, 0.45);
    if (sf < 0.25 * gWide) {
      float field = sf < 0.0 ? mField(a) : 0.0, rel = sf < 0.0 ? mRelief(a) : 0.0;
      float cv = putDome(sf, kf, 0.0, 0.16, mBlue(0.22 + 0.50 * ss(0.0, 0.11, field) + 0.30 * (rel - 0.5)), 0.6);
      if (sf < 0.0) {
        if (cv >= 0.5) { gB += 0.40 * rel; gH = gB; }
        if (gWorn) gEdge = mix(gEdge, 1.0 - ss(0.0, 0.020, -sf), cv);     // (its outline: a line, not the whole turn of the cheek)
        skinned(cv, field - tm * 0.004, 0.022, 2.0, 0.50);
        // the beads, in rings round the third eye
        vec2 id, ctr;
        beadRows(a - M_EYE3.xy, MG_BEAD, ME_SPIN * 0.5, id, ctr);
        vec2 c = ctr + M_EYE3.xy;                                         // this bead's centre
        c.x = abs(c.x);
        float kc, inset = -mFace(c, kc), chance = hash21(id + MG_SEED);
        float grow = mGrow(length(ctr), inset, (chance - 0.5) * 0.12);
        if (grow > 0.0) {
          float fc = mField(c);
          // (the kick's ring, taken at the bead's centre: a bead swells and turns colour as one)
          float wave = gWave, turnP = gTurn;
          ripple(length(ctr));
          float rb = MG_BEAD * 0.47 * grow * ss(0.0, MG_BEAD * 0.9, min(fc + 0.35 * MG_BEAD, inset - 0.1 * MG_BEAD)) * (1.0 + 0.16 * gWave);
          if (rb > 0.03 * MG_BEAD) {
            // Where the jaw draws the skin out a bead keeps its place on it but stays round: the beads part.
            float jc = mDrop(c.x);
            vec2 to = vec2(a.x - ctr.x, f.y - mDown(c.y, jc));
            float shear = (M_JAW_REST + M_JAW_DROP * ME_JAW) * 6.3 * ss(0.50, 0.44, c.x) * ss(0.26, 0.32, c.x) * step(c.y, M_LIP);
            rb *= inversesqrt(1.0 + shear * shear);
            // bands of colour, a zigzag of six beads, travelling outward from every feature
            float b = fc / 0.044 + 0.55 * abs(mod(id.x, 6.0) - 2.5) / 2.5 - ME_FLOW * 0.55 + 40.0, kb = floor(b);
            vec3 col = mix(mBand(kb), mBand(kb + 1.0), ss(0.30, 0.70, b - kb)) * (0.92 + 0.20 * chance);
            gCol *= 1.0 - 0.45 * grow * cv; gDim *= 1.0 - 0.45 * grow * cv;   // (the ground between the beads sinks into their shade)
            inlaid(tagBead(putOrn(length(to) - rb, rb, col, 0.86), chance * 97.0, rb), to, rb, id.y * 3.0 + mod(id.x, 2.0) + 7.0);
          }
          gWave = wave; gTurn = turnP;
        }
      }
    }

    // ── cheeks: a fan of flame petals springing from each corner of the mouth ──
    {
      vec2 v = a - vec2(0.262, -0.440);
      float r = length(v);
      if (r < 0.33 && v.x > -0.05) {
        float an = atan(v.y, v.x + 1e-7) + 0.98 + 0.05 * sin(tm * 0.8), sec = 0.375, i = clamp(floor(an / sec), 0.0, 4.0), off = an - (i + 0.5) * sec;
        float R = (0.245 + 0.020 * sin(i * 2.1) + 0.035 * spec(0.15 + 0.16 * i)) * (1.0 - 0.10 * abs(i - 2.0));
        float t = clamp((r - 0.05) / (R - 0.05), 0.0, 1.0), th = r * 0.170 * sqrt(max(1.0 - pow(t, 5.0), 0.0));
        float sd = max(abs(r * sin(off)) - th, r - R);
        th = max(th, 0.006);
        float cv = tagThin(putForm(sd, th, mFire(1.1 - t, 0.0, -L_FLOW * 1.2 * t), 0.85), 0.4);
        if (cv > 0.0) skinned(cv, -sd, 0.0125, i * 3.0 + 1.0, 0.45);
        // a pinwheel where they meet
        inlaid(tagBead(putOrn(r - 0.052, 0.052, candy(4.0, 0.0), 0.95), 71.0, 0.052), v, 0.052, 117.5);
      }
    }

    // ── the pouch under each eye ──
    {
      float k;
      vec2 v = rot(a - vec2(0.375, -0.205), -0.10);
      float sd = sdEll(v, vec2(0.178, 0.100), k);
      float cv = putForm(sd, 0.075, mix(mBlue(0.30), mBlue(0.88), ss(0.02, -0.09, v.y)), 0.8);
      skinned(cv, -sd - tm * 0.003, 0.017, 7.0, 0.66);
    }

    // ── on the chin: two coils of gold and a stone ──
    {
      vec2 v = a - vec2(0.062, -0.762);
      if (dot(v, v) < 0.014) {
        float r = length(v), th = atan(v.x, v.y + 1e-7) / TAU;
        float cv = putForm(r - 0.054, 0.030, GOLD * 0.9, 0.95);
        if (cv > 0.0) { tagMetal(cv, 0.8); skinned(cv, r + 0.0135 * th, 0.0135, 3.0, 1.0); }
        inlaid(tagBead(putOrn(r - 0.017, 0.017, candy(0.0, 0.0), 1.0), 81.0, 0.017), v, 0.017, 110.5);
      }
      v = a - vec2(0.0, -0.718);
      inlaid(tagBead(putForm(length(v) - 0.026, 0.026, candy(5.0, 0.0), 1.0), 82.0, 0.026), v, 0.026, 116.0);
    }

    // ── mouth ──
    float drop = M_TAKEN * (M_JAW_REST + M_JAW_DROP * ME_JAW);
    vec2 Mr = vec2(M_MOUTH.z - 0.03 * ME_JAW, M_MOUTH.w + 0.5 * drop), mv = f - vec2(0.0, M_MOUTH.y - 0.5 * drop);
    float mk, sdCav = sdSuper(mv, Mr, 2.6, mk);
    const float LW = 0.036;                                               // half the lips' width
    if (sdCav < 0.22) {
      // the cavity, and down it the tunnel to the next world
      if (sdCav < LW) {
        gB = mix(gB, 0.20, clamp(0.5 - (sdCav - LW) / gPx, 0.0, 1.0));
        throat(vec2(m.x < 0.0 ? -f.x : f.x, f.y) + M_ORIGIN - E_THROAT, clamp(0.5 - (sdCav - LW) / gPx, 0.0, 1.0), -sdCav, ME_FLOW, 0.0);
        // the gums, and two rows of teeth that face each other, laid out from the midline
        float ma = atan(mv.x, mv.y + 1e-7) / TAU;
        float cg = tagThin(putForm(abs(sdCav + 0.002) - 0.017, 0.017, mix(mRose(2.0), vec3(1.0, 0.45, 0.55), 0.5), 0.9), 0.6);
        if (cg > 0.0) ribs(cg, fract(ma * 38.0), 0.006);
        float tp = Mr.x * 0.187, i = floor(f.x / tp), xc = (i + 0.5) * tp, top = step(0.0, mv.y);
        float yb = Mr.y * pow(max(1.0 - pow(min(abs(xc) / Mr.x, 1.0), 2.6), 0.0), 1.0 / 2.6) + 0.006;
        float L = min((mix(0.044, 0.056, top) + 0.012 * hash11(i * 3.1 + top * 40.0)) * (1.0 + 0.35 * ME_JAW), 0.90 * yb), t;
        if (i < 5.0) {
          float sd = sdFang(vec2(f.x, abs(mv.y)), vec2(xc, yb), vec2(xc, yb - L), tp * 0.47, tp * 0.26, t), wt = tp * mix(0.47, 0.26, t);
          corded(tagBead(putForm(sd, wt, vec3(1.0, 0.95, 0.84), 0.92), i + 50.0 + 20.0 * top, tp), min(t * 3.0, 2.999), (f.x - xc) / wt, wt, L / (3.0 * wt), 30.0 + i + 8.0 * top);
        }
      }
      // the lips: a roll of cord, and a thinner one of gold outside it
      float ma = atan(mv.x, mv.y + 1e-7) / TAU;
      float cv = putForm(abs(sdCav - 2.0 * LW - 0.012) - 0.013, 0.013, GOLD, 0.95);
      if (cv > 0.0) { tagMetal(cv, 1.0); ribs(cv, fract(ma * 110.0), 0.004); }
      cv = tagThin(putForm(abs(sdCav - LW) - LW, LW, mRose(1.0), 0.9), 0.35);
      if (cv > 0.0) { ribs(cv, fract(ma * 52.0), LW * 0.30); corded(cv, ma * 52.0 + 64.0, sdCav / LW - 1.0, LW, 0.72, 21.0); }
    }
    // the tongue: the roar puts it out, over the lower lip and down over the beard, its tip curling up
    if (mane > 0.01 && f.x < 0.14 && mv.y < 0.02) {
      float up = ss(0.0, 0.25, mane), len = 0.52 * mane + 0.03 * beat * mane, y0 = -Mr.y + 0.05, t = clamp((y0 - mv.y) / max(len, 1e-3), 0.0, 1.0);
      float w = up * (0.066 + 0.018 * sin(PI * t) - 0.022 * t) * (1.0 + 0.05 * sin(tm * 2.3 + 6.0 * t)) + 1e-3;
      float sd = length(vec2(f.x, mv.y - clamp(mv.y, y0 - len, y0))) - w, s = t * len / 0.036;
      float cv = tagThin(putLift(sd, w, 0.50 + 0.06 * sq(t), mix(mRose(2.0), mix(mRose(0.0), vec3(1.0, 0.45, 0.62), 0.4), t), 0.95), 1.0);
      if (cv > 0.0) {
        gH -= 0.022 * exp(-sq(f.x / (0.16 * w))) * ss(1.0, 0.7, t);
        ribs(cv, fract(s), w * 0.12);
        corded(cv, s, 2.0 * f.x / w - 1.0, 0.5 * w, 0.072 / w, 25.0);
      }
    }
    if (sdCav < 0.22) {
      // two pairs of tusks stand over them, the lower ones a little further in
      for (int k = 0; k < 2; k++) {
        float fk = float(k), way = 1.0 - 2.0 * fk, xc = mix(0.176, 0.128, fk) * Mr.x / M_MOUTH.z;
        float yb = Mr.y * pow(max(1.0 - pow(xc / Mr.x, 2.6), 0.0), 1.0 / 2.6) + 0.036, L = mix(0.135, 0.115, fk) * (1.0 + 0.25 * ME_JAW), t;
        float sd = sdArc(vec2(f.x, mv.y * way), vec2(xc - 1.15 * L, yb), 0.0, -0.92, 1.15 * L, 1.15 * L, 0.0225, 0.004, t), wt = mix(0.0225, 0.004, t);
        float cv = corded(tagBead(putLift(sd, wt, 0.46, mix(vec3(1.0, 0.95, 0.84), candy(0.0, 0.0), ss(0.55, 1.0, t) * 0.7), 0.95), 70.0 + fk, wt), t * 6.0, 0.0, wt, 0.92 * 1.15 * L / (6.0 * wt), 40.0 + 3.0 * fk);
        if (cv > 0.0) { gWork.y = (length(vec2(f.x, mv.y * way) - vec2(xc - 1.15 * L, yb)) - 1.15 * L) / wt; ribs(cv, fract(t * 6.0), wt * 0.12); }
      }
    }

    // ── nose: a ridge of cord, a broad bulb with a stone on it, and a curl round each nostril ──
    if (f.x < 0.30 && f.y > -0.46 && f.y < 0.14) {
      float k, t;
      vec2 c = vec2(0.150, -0.262), v = f - c;
      float hole = clamp(0.5 - (length(v / vec2(0.044, 0.050)) - 1.0) * 0.044 / gPx, 0.0, 1.0);
      lay(vec3(0.20, 0.01, 0.08), 0.8, hole);
      tagBare(hole);
      float flare = 1.0 + 0.10 * ME_ANGER + 0.12 * bass;
      float sd = sdArc(v, vec2(0.0), 2.75, -5.2, 0.066 * flare, 0.028, 0.0305, 0.010, t), w = mix(0.0305, 0.010, t);
      float cv = putForm(sd, w, mBlue(0.55 + 0.25 * t), 0.85);
      if (cv > 0.0) { float s = t * 11.0; ribs(cv, fract(s), w * 0.28); corded(cv, s, (length(v) - mix(0.066 * flare, 0.028, t)) / w, w, 0.0215 / w, 9.0); }
      sd = sdFang(f, vec2(0.0, 0.070), vec2(0.0, -0.200), 0.036, 0.066, t);
      w = mix(0.036, 0.066, t);
      cv = putForm(sd, w, mix(mBlue(0.95), mBlue(0.62), t), 0.85);
      if (cv > 0.0) { float s = t * 8.0 - tm * 0.10; ribs(cv, fract(s), 0.012); corded(cv, s + 640.0, f.x / w, w, 0.0338 / w, 8.0); }
      v = f - vec2(0.0, -0.262);
      sd = sdEll(v, vec2(0.112, 0.094), k);
      skinned(putForm(sd, 0.088, mBlue(0.80), 0.9), -sd + tm * 0.003, 0.0160, 2.0, 0.55);
      v = f - vec2(0.0, -0.278);
      inlaid(tagBead(putForm(length(v) - 0.054, 0.054, candy(3.0, 0.0), 1.0), 83.0, 0.054), v, 0.054, 102.5);
    }

    // ── eyes: staring, in rolls of cord, under a fold of the brow ──
    {
      float open = ME_EYE, ea = 0.138, eb = ea * 0.70 * (0.08 + 0.92 * open);
      vec2 e = rot(f - vec2(M_EYE.x, 0.004), -(0.16 + 0.10 * ME_ANGER));
      if (dot(e, e) < 0.085) {
        // the fold: two rolls over the lids, one thicker than the other (they follow the lids at their widest)
        float bO = ea * 0.70, kO = 0.5 * (ea * ea / bO - bO);
        float sdO = max(length(e + vec2(0.0, kO)), length(e - vec2(0.0, kO))) - kO - bO;
        for (int k = 1; k >= 0; k--) {
          float fk = float(k), up = ss(-0.115, 0.02, e.y), w = (0.017 - 0.002 * fk) * up + 1e-4, R = 0.39 * ea + 0.017 + 0.033 * fk;
          float cv = putForm(abs(sdO - R) - w + 0.05 * (1.0 - ss(0.0, 0.25, up)), w, k == 0 ? candy(6.0, 0.0) : mBlue(0.72), 0.8);
          if (cv > 0.0) { float s = atan(e.x, e.y + 0.10) * (15.0 + 3.0 * fk) + 640.0 + tm * 0.3 * (1.0 - 2.0 * fk); ribs(cv, fract(s), w * 0.32); corded(cv, s, (sdO - R) / w, w, 0.0150 / w, 11.0 + 5.0 * fk); }
        }
        float mir = m.x < 0.0 ? -1.0 : 1.0;                              // both eyes look the same way
        drawEye(e, ea, eb, 0.46, rot(vec2(0.0, -0.030) + ME_GAZE * vec2(0.022 * mir, 0.012), -0.2) / ea, MG_IRIS, 0.15 + 0.5 * beat, 2.0);
      }
    }

    // ── brows: a wing of flame feathers on each, springing from a coil by the nose ──
    {
      vec2 b = f - M_BROW;
      float s = dot(b, M_BROWD), h = dot(b, vec2(-M_BROWD.y, M_BROWD.x)) + 0.9 * sq(s - 0.20) - 0.030;
      if (s > -0.09 && s < 0.80 && h > -0.08 && h < 0.34) {
        const float P = 0.080;                                            // from feather to feather, along the brow
        float lean = 1.30 - 0.45 * ME_ANGER, up = inversesqrt(1.0 + lean * lean);     // they sweep back; anger raises them
        for (int k = 0; k < 2; k++) {
          float fk = float(k), i = clamp(floor((s - lean * h) / P + 0.5 * fk), 0.0, 5.0);
          float L = (0.150 + 0.070 * sin(PI * (i + 1.5) / 7.0) + 0.12 * spec(0.12 + 0.13 * i) + 0.02 * beat) * (k == 0 ? 1.0 : 0.68) * (1.0 + 0.35 * mane + 0.25 * ME_SUN);
          vec2 d = vec2(s - (i + 0.5 - 0.5 * fk) * P, h + 0.010), l = vec2(d.x - lean * d.y, lean * d.x + d.y) * up;
          l.x -= 0.18 * l.y * l.y / L * (1.0 + 0.5 * sin(tm * 2.1 + i * 1.3 + fk));                // their tips curl up, and lick
          float th, t, sd = mLeaf(l, L, 0.0275, th, t);
          float cv = tagThin(putLift(sd, th, 0.42 + 0.03 * fk, mFire(t, 3.0 * fk, -L_FLOW * 1.6 * t), 0.88), 0.5);
          if (cv > 0.0) {
            skinned(cv, -sd, 0.0105, i * 2.0 + 5.0 * fk, 0.40);
            burn(cv, mFire(0.8, 0.0, 0.0), t, 0.025, 0.25 + 1.0 * highs);
          }
        }
        // the cord they stand on, and the coil it starts from
        float w = mix(0.030, 0.006, ss(0.0, 0.46, s)), sd = length(vec2(s - clamp(s, 0.0, 0.46), h + 0.006)) - w;
        float cv = putLift(sd, w, 0.47, candy(5.0, -L_FLOW * 5.0 * s), 0.9);
        if (cv > 0.0) { ribs(cv, fract(s / 0.026 + 8.0), w * 0.3); corded(cv, s / 0.026 + 64.0, (h + 0.006) / w, w, 0.026 / w, 12.0); }
        vec2 v = f - M_BROW + vec2(0.004, 0.012);
        float r = length(v);
        cv = putLift(r - 0.046, 0.038, 0.49, GOLD, 0.95);
        if (cv > 0.0) { tagMetal(cv, 0.7); skinned(cv, r - 0.0140 * atan(v.x, v.y + 1e-7) / TAU, 0.0140, 9.0, 0.7); }
      }
    }
  }

  // ── headband: a row of stones between two ropes ──
  {
    float y = f.y + 0.20 * f.x * f.x - 0.555, x = f.x;
    if (abs(y) < 0.16 && x < 0.62) {
      float end = x - 0.545;
      throwShadow(max(abs(y) - 0.085, end), 0.05, 0.5);
      float sd = max(abs(y) - 0.078, end);
      skinned(putLift(sd, 0.030, 0.42, mix(candy(4.0, 0.0), mBlue(0.2), 0.45) * 0.55, 0.6), abs(y) + tm * 0.002, 0.013, 8.0, 0.4);
      const float P = 0.098;
      float i = min(floor(x / P + 0.5), 5.0);
      vec2 v = vec2(x - i * P, y);
      const float rg = 0.036;
      float cg = inlaid(tagBead(putOrn(length(v) - rg, rg, candy(i * 3.0 + 1.0, 0.0), 1.0), i + 90.0, rg), v, rg, mod(i, 2.0) < 0.5 ? 118.0 : 116.0);
      lamp(cg, candy(i * 3.0 + 1.0, 0.0), length(v) / rg, rg, 0.25 + 0.7 * X_BEAT);
      v = vec2(x - (floor(x / P) + 0.5) * P, abs(y) - 0.026);
      inlaid(tagBead(putOrn(length(v) - 0.0145, 0.0145, candy(7.0, 0.0), 1.0), floor(x / P) + 97.0, 0.0145), v, 0.0145, 103.0);
      for (int k = 0; k < 2; k++) {
        float o = y - (k == 0 ? -0.080 : 0.078), w = k == 0 ? 0.0245 : 0.020;
        float cv = putLift(length(vec2(max(end, 0.0), o)) - w, w, 0.44, k == 0 ? GOLD : candy(1.0, 0.0), 0.9);
        if (cv > 0.0) { float s = x / 0.030 + (k == 0 ? 1.0 : -1.0) * tm * 0.15 + 64.0; if (k == 0) tagMetal(cv, 0.8); ribs(cv, fract(s), w * 0.32); corded(cv, s, o / w, w, 0.030 / w, k == 0 ? 4.0 : 15.0); }
      }
    }
  }

  // ── the third eye: in a lotus, over a wing of gold ──
  {
    vec2 v = f - M_EYE3.xy;
    float r = length(v);
    // the wing: a crescent under the eye, and its stem down to the nose
    if (v.y < 0.10 && v.y > -0.42 && v.x < 0.30) {
      float t, sd = length(vec2(f.x, f.y - clamp(f.y, 0.105, 0.24))) - 0.017;
      float sc = sdArc(f, vec2(0.0, 0.505), -0.5 * PI, 1.12, 0.262, 0.262, 0.0215, 0.003, t);
      bool stem = sd < sc;
      float w = stem ? 0.017 : mix(0.0215, 0.003, t);
      float cv = putForm(min(sd, sc), w, GOLD, 0.95);
      if (cv > 0.0) { float s = stem ? f.y / 0.026 + 64.0 : t * 12.0 + 0.5; tagMetal(cv, 0.85); ribs(cv, fract(s), w * 0.30); corded(cv, s, stem ? f.x / w : (length(f - vec2(0.0, 0.505)) - 0.262) / w, w, 0.0255 / w, 18.0); }
    }
    float grown = 1.0 + 1.1 * ME_LOTUS + 0.10 * gWave, Rp = 0.150 * grown;
    if (r < Rp * 1.25 + 0.05) {
      for (int k = 0; k < 2; k++) {
        float fk = float(k), n = 14.0, x = atan(v.x, v.y + 1e-7) / TAU * n + 0.5 * fk, i = floor(x + 0.5);
        float th, t, off = (x - i) / n * TAU, sd = mLeaf(vec2(r * sin(off), r * cos(off) - 0.050), (Rp - 0.050) * (k == 0 ? 1.0 : 0.78), 0.0245 * (0.6 + 0.4 * grown), th, t);
        float cv = tagThin(putLift(sd, th, 0.44 + 0.03 * fk, mix(candy(2.0 + 3.0 * fk, -L_FLOW * t), candy(5.0 + 3.0 * fk, -L_FLOW * t), t), 0.85), 0.6);
        if (cv > 0.0) skinned(cv, -sd, 0.0095, i + 3.0 * fk, 0.35);
      }
      putLift(r - 0.086, 0.030, 0.47, mBlue(0.15), 0.6);
      putBeads(v, 0.087, 22.0, 0.0105, ME_SPIN, 1.0, 2.0, 0.30 + 0.90 * X_BEAT + 1.2 * ME_RAD);
      float a3 = 0.070;
      drawEye(vec2(m.x, v.y), a3, a3 * (0.10 + 0.72 * ME_EYE3), 0.56, ME_GAZE * vec2(0.10, 0.06), MG_IRIS + 0.62, 0.10 + 1.6 * ME_RAD + 0.3 * beat, 4.0);
      gEm += hue(MG_IRIS + 0.62) * exp(-r * r * 180.0) * ME_RAD * 0.35;
    }
    gEm += GLOW * exp(-r * r * 26.0) * ME_RAD * 0.40 * gA;               // the sun's light on the brow
  }

  // ── the five skulls ──
  if (f.y > 0.30) {
    for (int k = 2; k >= 0; k--) {
      vec4 sk = M_SKULL[k];
      vec2 v = f - sk.xy, ax = vec2(sin(sk.w), cos(sk.w));
      float s = sk.z * (k == 0 ? 1.16 : 1.04);
      vec2 u = vec2(dot(v, vec2(ax.y, -ax.x)), dot(v, ax)) / s;
      if (dot(u, u) < 2.6) {
        float fk = float(k), who = k == 0 ? 0.0 : 2.0 * fk - 1.0 + side;
        skull(u, s, 0.44 + 0.05 * (2.0 - fk), fk * 3.0 + 1.0, MG_IRIS + 0.30 + 0.17 * fk, 0.30 + 0.9 * ME_SUN + 0.4 * beat, ME_GAZE);
      }
    }
  }

  // ── what looks out where the mask has parted: an eye in a flower that fills the gap ──
  if (gb > 1e-3 && abs(yg) < M_PART.y + 0.05) {
    float sg = f.x * across, w = 0.026 * ss(0.0, 0.30, ME_PART) * ss(0.0, 0.10, part) + 1e-4;
    vec2 look = ME_GAZE * vec2(0.035, 0.05), v = vec2(m.x, yg);
    float Ri = min(0.90 * gb, 0.225);
    eyeball(v, sg, M_PART.y, gb, Ri, look, MG_IRIS + 0.31, 0.35 + 0.5 * beat);
    // the petals: ring on ring, each ring larger than the one inside it, opening outward without end
    vec2 l = v - look * M_PART.y;
    float r = length(l);
    if (sg < 0.0 && r > 0.95 * Ri) {
      const float NP_ = 14.0, STEP = 0.30;                                // petals round a ring; how much larger the next one is (log)
      for (int k = 1; k >= 0; k--) {
        float lr = log(r / Ri) / STEP - ME_FLOW * 0.5, ring = floor(lr) - float(k), y = lr - ring;       // 0 … 2 over the petals of two rings
        float an = atan(l.x, l.y) / TAU * NP_ + 0.5 * mod(ring, 2.0), i = floor(an + 0.5), px_ = r * TAU / NP_;
        float hw = 0.62 * sqrt(clamp(1.0 - sq(max(y - 0.6, 0.0) / 1.2), 0.0, 1.0)) * ss(-0.2, 0.5, y);
        float sd = max((abs(an - i) - hw) * px_ * 0.9, (y - 1.8) * r * STEP), th = 0.42 * px_;
        float cv = putLift(max(sd, 0.95 * Ri - r), th, 0.10 - 0.04 * y, mix(candy(ring * 3.0 + 1.0, 0.0), candy(ring * 3.0 + 3.0, 0.0), ss(0.4, 1.7, y)), 0.9);
        if (cv > 0.0) skinned(cv, -sd, 0.05 * r, ring, 0.35);
      }
    }
    float o = sg - 0.6 * w;
    float cv = putLift(abs(o) - w, w, 0.62, mRose(1.0), 0.9);
    if (cv > 0.0) { float s = yg / 0.036 + 64.0 + tm * 0.2; ribs(cv, fract(s), w * 0.32); corded(cv, s, o / w, w, 0.036 / w, 22.0); }
  }

  return shade(bg);
}
`;

// ── the genome ──────────────────────────────────────────────────────────────
// One face, so little is dealt: the palette shift, the sky it hangs in when
// the backdrop is a sky, the size of its beads, and a seed for chance.
const PAL = 0, SKY = 1, BEAD = 2, IRIS = 3, SEED = 4;

// ── the events ──────────────────────────────────────────────────────────────
const JAW = 0, WIND = 1, MANE = 2, EYE = 3, EYE3 = 4, RAD = 5, SUN = 6, PART = 7, REACH = 8, LOTUS = 9, MOSAIC = 17;

// How much of his skin is beads over a life, set-piece aside: he arrives
// through the throat in beads (u = 0 is what the world in the portal shows),
// sheds them for the lines of yarn, and blooms again before the dive.
const beadLife = (u) => 1 - smooth(0.03, 0.14, u) + smooth(0.62, 0.76, u);

export default {
  id: 'mahakala',
  sky: SKY,                  // which of its traits is the hour of its sky (what is lit takes a little of its colour)
  chunk: CHUNK,
  textures: [{ uniform: 'uMaskRelief', asset: 'mahakala-relief' }],
  /** Phase of a world's life at which the dive into its throat begins. */
  diveAt: 0.80,
  lifeSec: 46,
  /** It has one face, so it never follows itself. */
  single: true,
  opens: true,
  /** Four set-pieces: the bloom, the sun, the roar, the parting (see events). */
  kinds: 4,

  genome(seed, g) {
    const r = rng(seed * 4421 + 29);
    for (let i = 0; i < 8; i++) r();
    g.fill(0);
    g[PAL] = Math.floor(r() * 8);
    g[SKY] = r() * 2.6;
    g[BEAD] = 0.036 + 0.010 * r();
    g[IRIS] = 0.86 + 0.05 * r();                   // gold, as he is painted (the third eye's is the hue opposite)
    g[SEED] = r() * 10;
    return g;
  },

  /**
   * This frame's envelopes. c: { t, u, kind, piece, bass, mids, highs, kick,
   * swell, gazeX, gazeY, wrath, build, drop } — t the animation clock, u the
   * phase of this world's life (0..1), piece how much of the set-piece may show
   * (1, but 0 when the world is hurried to its dive).
   */
  events(c, e) {
    const { t, u, kind, kick, piece } = c;
    e.fill(0);
    // a world's life: beads → yarn → its set-piece → beads → open wide → dive
    const wide = smooth(0.72, 0.84, u);
    // The set-pieces, one per kind:
    //   0 the bloom:   beads flower from the third eye out over the whole mask, and fold back into it, while the
    //                  lotus round that eye opens over his brow
    //   1 the sun:     the third eye opens into a sun: rays stand behind the crown, the five flames stand tall,
    //                  and every kick sends a ring of beads out through the skin
    //   2 the roar:    the jaw drops wide, the tongue comes out, and the aureole stands out like a mane and throws
    //                  beads off its ends
    //   3 the parting: the mask draws aside down its middle like a curtain, and what wears it looks out
    // (hurried to its dive he lets go of all of them, and of the yarn: he dives in beads, as he woke)
    const bloom = kind === 0 ? env(u, 0.24, 0.36, 0.44, 0.56) : 0;
    const sun = kind === 1 ? piece * env(u, 0.18, 0.32, 0.50, 0.62) : 0;
    const roar = kind === 2 ? piece * env(u, 0.22, 0.32, 0.46, 0.58) : 0;
    const part = kind === 3 ? piece * env(u, 0.20, 0.34, 0.50, 0.64) : 0;
    const beads = Math.max(beadLife(u), bloom, 1 - piece);

    // the jaw rests all but shut and breathes; the bass rolls it open, a kick knocks it
    const idle = 0.05 + 0.04 * Math.sin(t * 0.37) + 0.03 * Math.sin(t * 0.91 + 1.0);
    const jaw = clamp(idle + 0.40 * c.swell + 0.14 * kick + 0.6 * c.drop, 0, 1);
    e[JAW] = (jaw + (1 - jaw) * roar * (0.90 + 0.10 * kick)) * (1 - wide) + wide;
    e[WIND] = c.build;                                                    // a build winds it up…
    e[MANE] = 1 - (1 - roar) * (1 - c.drop);                              // …and the drop lets go
    // the eyes narrow and widen, and blink now and then
    const blink = 1 - Math.pow(Math.max(0, Math.sin(t * 0.61 + 0.3)), 40);
    e[EYE] = Math.max(clamp(0.72 + 0.20 * Math.sin(t * 0.29) + 0.28 * kick, 0.05, 1), roar) * blink;
    e[EYE3] = clamp(0.62 + 0.20 * Math.sin(t * 0.23 + 2.0) + sun + 0.4 * bloom + 0.12 * kick, 0, 1);
    e[RAD] = sun * (0.85 + 0.15 * kick);
    e[SUN] = sun;
    e[PART] = part;
    e[LOTUS] = kind === 0 ? piece * env(u, 0.22, 0.38, 0.46, 0.60) : 0;
    e[REACH] = 1 - (1 - sun) * (1 - 0.7 * roar) * (1 - 0.3 * part);       // how far the set-piece stands out (for the camera)
    e[10] = c.gazeX;
    e[11] = c.gazeY;
    e[12] = t * 0.11;                                                     // the beads' creep along their rows
    e[14] = ORIGIN[0];                                                    // the portal: the throat
    e[15] = throatY(e[JAW]);
    e[16] = t * 0.22;                                                     // the swallow, the aureole's stream, the bands' travel
    // a kick pushes the bloom's front a little way out from the third eye
    e[MOSAIC] = clamp(beads + Math.max(0, 0.20 * kick + 0.06 * c.bass - 0.05) * (1 - beads), 0, 1);
    e[18] = clamp(0.35 + 0.4 * Math.sin(t * 0.19) + 0.25 * kick + 0.4 * (c.wrath - 1) + 0.5 * roar, 0, 1);   // anger
    return e;
  },

  /** The camera that frames this world given its events: cam = [cx, cy, scale]. */
  frame(aspect, e, cam) {
    // (the camera gives way to a set-piece, which comes slowly; never to the music's drop, which is a push)
    const out = e[REACH];
    // A wide frame is as tall as the mask and its crown of flames; a narrow one is as wide as the crown,
    // from the outermost flame to the outermost flame.
    const s = Math.min(0.70 - 0.15 * out, aspect / (0.90 + 0.22 * out));
    cam[0] = 0;
    cam[1] = (0.04 - 0.07 * smooth(0.7, 1.3, aspect)) * s;              // (a wide frame gives the room it has to the flames)
    cam[2] = s;
    return cam;
  },
};
