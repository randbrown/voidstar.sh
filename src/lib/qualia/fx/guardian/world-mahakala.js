// Guardian — the Mahākāla mask: a carved and painted protector, photographed,
// that dissolves into a mosaic of candy beads and comes back. The photograph is
// the mask as it hangs: its colour, and a relief baked from it that the kit's
// light can model. The beads are the same picture retold in this quale's own
// language: every bead takes the paint under it, the mask's blue stays the
// canon blue whatever the palette does, and the warm paint takes the palette.
//
// What moves is what a mask can lend to a face. The jaw drops along the real
// gap between the tooth rows (measured from the cutout, see JAW below), and the
// throat behind it is this world's portal. Living irises look out of the
// painted sockets, and the lids that blink over them are the mask's own skin
// until the beads arrive and bring lids of candy. A flame stands on each of the
// five skulls in the five wisdoms' colours, and strings of beads stream out
// from behind the silhouette: their reach is the spectrum.
//
// It has one face (single): what the journey varies is its set-piece, the size
// of its beads and the sky it hangs in.

import { clamp, smooth, env, rng } from './util.js';

// ── the art ─────────────────────────────────────────────────────────────────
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
    { at: [0.105, 0.262], top: [0.065, 0.225], r: 0.060, lean: -52 },
    { at: [0.205, 0.165], top: [0.170, 0.100], r: 0.085, lean: -27 },
    { at: [0.513, 0.125], top: [0.513, 0.040], r: 0.085, lean: 0 },
    { at: [0.805, 0.160], top: [0.840, 0.095], r: 0.085, lean: 27 },
    { at: [0.893, 0.250], top: [0.925, 0.210], r: 0.055, lean: 50 },
  ],
  mouth: { at: [0.525, 0.757], r: [0.185, 0.050] },
  jaw: { fadeFrom: 0.17, fadeTo: 0.30 },
};
// What scripts/bake-guardian-jaw.mjs measured from the cutout when it baked
// home-jaw.png (it prints this block: paste it here after a re-bake).
export const JAW = {
  strip: [0.274414, 0.774414, 0.661451, 0.811522],
  hole: [0.0405, -0.4644, 0.2653, 0.0946],
  gap: [-0.504, -0.5176],
};
// JAW.strip: the strip spans u0..u1 of the art, and its red channel v0..v1.
// JAW.hole:  the mouth hole's box in the cutout, centre and half-size.
// JAW.gap:   the gap between the tooth rows at the mouth's centre column: its
//            top, and the cut under it (figure y, see below).

// Figure units: the mask spans x ±ASPECT, y ±1, y up.
const ASPECT = ART.aspect;
const fig = ([u, v]) => [(u - 0.5) * 2 * ASPECT, (0.5 - v) * 2];
const eye = (e) => [...fig(e.at), e.r * 2 * ASPECT];                 // x, y, iris radius
const EYE_L = eye(ART.eyes.left), EYE_3 = eye(ART.eyes.third), EYE_R = eye(ART.eyes.right);
const MOUTH = [...fig(ART.mouth.at), ART.mouth.r[0] * 2 * ASPECT, ART.mouth.r[1] * 2];
const SKULLS = ART.skulls.map((s) => {
  const at = fig(s.at), top = fig(s.top), lean = s.lean * Math.PI / 180;
  return { at, top, r: s.r * 2 * ASPECT, len: Math.hypot(top[0] - at[0], top[1] - at[1]), axis: [Math.sin(lean), Math.cos(lean)] };
});
// The world is the figure, moved so that the face's midline (third eye, mouth)
// is x = 0 and the mask hangs a little low, leaving the crown its room.
const ORIGIN = [-EYE_3[0], -0.10];
// The jaw's travel, figure units: its drop at rest, and what a full roar adds.
const JAW_REST = 0.008, JAW_DROP = 0.16;
// The throat — this world's portal — is the middle of the gap the jaw opens at
// the mouth's centre column. It moves with the jaw and with nothing else.
const throatY = (jaw) => 0.5 * (JAW.gap[0] + JAW.gap[1] - (JAW_REST + JAW_DROP * jaw)) + ORIGIN[1];
// How far the bloom's front lags from the third eye to the chin (see mGrow),
// and when its front brings a pair of eyes their candy lids.
const SPREAD = 1.7, SPAN = 1.42;
const lidsAt = (mosaic, x, y) => smooth(0, 1, mosaic * (1 + SPREAD) - SPREAD * Math.hypot(x - EYE_3[0], y - EYE_3[1]) / SPAN);

/** A number the way GLSL wants a float written. */
const fl = (x) => { const r = +x.toFixed(5); return Number.isInteger(r) ? r.toFixed(1) : String(r); };
const vec = (...v) => `vec${v.length}(${v.map(fl).join(', ')})`;

const CHUNK = /* glsl */`
uniform sampler2D uMaskColor;    // the cutout: straight alpha, its colour bled under alpha 0; the mouth is cut out
uniform sampler2D uMaskRelief;   // R height (0 the back plane, 1 nearest) / G distance to the outline (0.5 on it,
                                 // more outside; a quarter of a figure unit either way; the mouth filled in)
uniform sampler2D uMaskJaw;      // a strip across the mouth: R the jaw cut's row / G how rigid the column's jaw is /
                                 // B 1 where the column has a gap between the tooth rows

#define ME_JAW    uE[0]
#define ME_WIND   uE[1]
#define ME_MANE   uE[2]
#define ME_EYE    uE[3]
#define ME_EYE3   uE[4]
#define ME_RAD    uE[5]
#define ME_SUN    uE[6]
#define ME_LIDS   uE[7]
#define ME_GAZE   vec2(uE[10], uE[11])
#define ME_SPIN   uE[12]
#define ME_FLOW   uE[16]
#define ME_MOSAIC uE[17]
#define ME_ANGER  uE[18]

#define MG_SKY    uG[1]
#define MG_BEAD   uG[2]
#define MG_IRIS   uG[3]
#define MG_SEED   uG[4]

// Spaces: q the world / m the figure (the mask spans x +-M_ASPECT, y +-1) / a the art: the figure with the
// jaw put back, which is where the textures are read.
const float M_ASPECT = ${fl(ASPECT)};
const vec2  M_ORIGIN = ${vec(...ORIGIN)};                // the figure's origin in the world
const vec3  M_EYE_L = ${vec(...EYE_L)};       // the eyes: xy, iris radius
const vec3  M_EYE_3 = ${vec(...EYE_3)};
const vec3  M_EYE_R = ${vec(...EYE_R)};
const vec4  M_MOUTH = ${vec(...MOUTH)};   // centre, radii
const vec4  M_HOLE = ${vec(...JAW.hole)};     // the mouth hole's box as cut out: centre, half-size
const vec4  M_STRIP = ${vec(...JAW.strip)};   // the jaw strip spans u0..u1 of the art; its R spans v0..v1
const vec2  M_JAW_FADE = ${vec(ART.jaw.fadeFrom * 2 * ASPECT, ART.jaw.fadeTo * 2 * ASPECT)};         // the drop dies away over this |x| from the mouth's centre
const float M_JAW_REST = ${fl(JAW_REST)}, M_JAW_DROP = ${fl(JAW_DROP)};
// the five skulls, left to right: centre, radius, length / crown point, the axis its flame stands along
const vec4  M_SKULL[5] = vec4[5](${SKULLS.map((s) => vec(...s.at, s.r, s.len)).join(', ')});
const vec4  M_CROWN[5] = vec4[5](${SKULLS.map((s) => vec(...s.top, ...s.axis)).join(', ')});
// the five wisdoms' colours, in the crown's order
const vec3  M_WISDOM[5] = vec3[5](vec3(0.16, 0.42, 1.00), vec3(1.00, 0.80, 0.16), vec3(0.98, 0.95, 0.90), vec3(1.00, 0.20, 0.26), vec3(0.20, 0.90, 0.48));
// How the eyes are painted, in iris radii: the white's half width / its half height over that / how far its
// middle stands above the iris / where beside the iris the white is clean (the painted iris is painted out with it).
const vec4  M_FIT = vec4(2.70, 0.62, 0.15, 1.75);
const vec4  M_FIT_3 = vec4(2.50, 0.86, 0.0, -1.90);
const float M_TILT = 0.20;                               // the two eyes slant up and out
const float M_MID = ${fl(0.5 * (EYE_L[0] + EYE_R[0]))};                             // the line between them
const vec3  M_BLUE = vec3(0.071, 0.231, 0.604);          // the canon blue
const vec3  M_LUMA = vec3(0.30, 0.59, 0.11);
const vec3  M_KEY = vec3(-0.4795, 0.6193, 0.6193);       // the kit's key light
const float M_KEPT = 0.55;                               // how much of its own light the photograph keeps in a dark look
const float M_DEPTH = 0.42;                              // height of relief 1, world units
const float M_SPREAD = ${fl(SPREAD)}, M_SPAN = ${fl(SPAN)};          // how far the bloom's front lags from brow to chin; the mask's span from the third eye

vec2 mUv(vec2 a) { return vec2(a.x / (2.0 * M_ASPECT) + 0.5, 0.5 - a.y * 0.5); }
// The photograph's paint, a little richer than the camera caught it.
vec3 mPaint(vec3 c) { return max(mix(vec3(dot(c, M_LUMA)), c, 1.22) * 1.06, 0.0); }

// ── the jaw ──
// The jaw at column x. x: the cut's height there (the top edge of the lower teeth) / y: how far the art below
// it has dropped / z: 1 where the column has a gap between the tooth rows (the jaw moves as a block), easing
// to 0 just beyond the gap's ends (lips and cheeks, which stretch instead) / w: 1 where the column has a gap.
vec4 mJawAt(float x) {
  float u = (x / (2.0 * M_ASPECT) + 0.5 - M_STRIP.x) / (M_STRIP.y - M_STRIP.x);
  vec3 k = textureLod(uMaskJaw, vec2(u, 0.5), 0.0).rgb;
  return vec4((0.5 - mix(M_STRIP.z, M_STRIP.w, k.r)) * 2.0,
              (M_JAW_REST + M_JAW_DROP * ME_JAW) * ss(M_JAW_FADE.y, M_JAW_FADE.x, abs(x - M_MOUTH.x)), k.g, k.b);
}
// Figure to art. Below the cut the art has moved down by the drop j: as a block where there is a gap (so the
// gap reads the cut itself, which is hole); where there is none it stretches, the 2j below the cut drawn out
// of the first j of art (d*d/4j, which meets the block's d - j with the same slope at d = 2j).
vec2 mJawQ(vec2 m, vec4 jl) {
  float d = jl.x - m.y, j = jl.y;
  if (d > 0.0) m.y = jl.x - mix(d < 2.0 * j ? d * d / max(4.0 * j, 1e-5) : d - j, max(d - j, 0.0), jl.z);
  return m;
}
// …and back: where a point of the art sits once the jaw has dropped.
vec2 mJawBack(vec2 c, vec4 jl) {
  float da = jl.x - c.y, j = jl.y, z = jl.z;
  if (da > 0.0) {
    float A = (1.0 - z) / max(4.0 * j, 1e-5), zj = z * j + da;
    c.y = jl.x - (da >= j ? da + j
                : da < A * j * j ? sqrt(da / max(A, 1e-6))
                : 2.0 * zj / (z + sqrt(z * z + 4.0 * A * zj)));
  }
  return c;
}

// The relief, smoothed. Its 8 bits terrace under the light (which is the height's screen derivative), so
// height and distance are read as a cubic B-spline over the 4x-reduced mip: four bilinear taps, smooth at
// any zoom. lod >= 2.
vec4 mRelief(vec2 uv, float lod) {
  vec2 sz = max(floor(vec2(textureSize(uMaskRelief, 0)) * 0.25), 1.0);
  vec2 st = uv * sz - 0.5, i = floor(st), f = st - i, f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w3 = f3 / 6.0, w2 = 1.0 - w0 - w1 - w3, g0 = w0 + w1, g1 = w2 + w3;
  vec2 p0 = (i - 0.5 + w1 / g0) / sz, p1 = (i + 1.5 + w3 / g1) / sz;
  return g0.y * (g0.x * textureLod(uMaskRelief, p0, lod) + g1.x * textureLod(uMaskRelief, vec2(p1.x, p0.y), lod))
       + g1.y * (g0.x * textureLod(uMaskRelief, vec2(p0.x, p1.y), lod) + g1.x * textureLod(uMaskRelief, p1, lod));
}
// Distance from the art point a to the mask's outline (+ outside), given the relief's G read at clamp(uv).
// The baked distance is true only near the mask (it saturates a quarter of a unit out and ends at the art's
// box): further out a plain oval takes over. (Well clear of the box nothing need be read: pass 1.)
float mOutline(vec2 a, vec2 uv, float baked) {
  vec2 o = (uv - clamp(uv, 0.0, 1.0)) * vec2(2.0 * M_ASPECT, 2.0);
  float sd = (baked - 0.5) * 0.5 + length(o), k;
  float far = max(sdEll(a - vec2(M_MOUTH.x, 0.0), vec2(0.70, 0.96), k), 0.0) + 0.10;
  return mix(sd, far, ss(0.08, 0.22, sd));
}

// ── beads ──
// The mouth's own room (c in the art): its teeth and lips. < 0: inside.
float mMouth(vec2 c) { float k; return sdSuper(c - M_MOUTH.xy - vec2(0.0, 0.025), M_MOUTH.zw * vec2(1.12, 1.42), 4.0, k); }
// Room round the features the beads keep clear of (c in the art): the three eyes, the mouth, and the five
// skulls, which stay bone. > 0: free.
float mRoom(vec2 c) {
  vec3 ep = c.x < M_MID ? M_EYE_L : M_EYE_R;
  float d = length((c - ep.xy - vec2(0.0, M_FIT.z * ep.z)) / vec2(1.0, 0.76)) - 1.02 * M_FIT.x * ep.z;
  d = min(min(d, length(c - M_EYE_3.xy) - 1.16 * M_FIT_3.x * M_EYE_3.z), mMouth(c));
  for (int i = 0; i < 5; i++) {
    vec4 sp = M_SKULL[i], st = M_CROWN[i];
    vec2 v = c - sp.xy;
    d = min(d, (length(vec2(dot(v, vec2(st.w, -st.z)) / (sp.z * 0.98), dot(v, st.zw) / (sp.w * 1.02))) - 1.0) * sp.z);
  }
  return d;
}
// How far a bead has grown, 0 none to 1 full, d3 from the third eye and inset inside the outline: the bloom,
// whose front runs out from the third eye; the rings every kick sends through the mask while the third eye is
// a sun; and a build's creep in from the rim.
float mGrow(float d3, float inset, float chance) {
  float g = ss(0.0, 1.0, ME_MOSAIC * (1.0 + M_SPREAD) - M_SPREAD * (d3 / M_SPAN + chance));
  vec4 kd = d3 - 0.06 - 1.5 * uKick;
  g += ME_SUN * dot(exp(-kd * kd * 70.0), exp(-uKick * 1.6) * (1.0 - exp(-uKick * 14.0)));
  g += ss(0.0, 1.0, ME_WIND * 1.25 - inset * 6.4);
  return min(g, 1.0);
}
// A palette colour turned to the warm side of the wheel (pink, red, orange, yellow) and kept saturated:
// wherever the palette has drifted to, the mask's warm paint stays warm against its blue, and never goes to mud.
vec3 mWarm(vec3 c) {
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), d = max(mx - mn, 1e-4);
  float h = mx == c.r ? (c.g - c.b) / d : (mx == c.g ? 2.0 + (c.b - c.r) / d : 4.0 + (c.r - c.g) / d);
  float x = fract(h / 6.0 + 0.10);                                      // the warm arc is x in 0 .. 0.25
  x = x < 0.25 ? x : (x < 0.625 ? (0.625 - x) * 0.6667 : (x - 0.625) * 0.6667);
  vec3 p = clamp(abs(fract(x - 0.10 + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
  return mix(vec3(1.0), p, max(d / max(mx, 1e-4), 0.82));
}
// A bead's colour from the paint under it. The mask's own blue is the anchor: it is kept, and deepened along
// the canon blue's ramp, whatever the palette does. Warm paint (flame brows, cheeks, beard) takes the
// palette's colours, turned warm; pale bone becomes pearl; what is neither (headband, shadows, ink) goes to
// cool glass rather than mud.
vec3 mBeadPaint(vec3 p, float chance) {
  float l = dot(p, M_LUMA);
  float mx = max(p.r, max(p.g, p.b)), mn = min(p.r, min(p.g, p.b));
  float sat = (mx - mn) / max(mx, 0.05);
  float cool = ss(-0.03, 0.10, p.b - p.r) * ss(0.10, 0.30, sat);
  float warm = ss(0.03, 0.16, p.r - p.b) * ss(0.22, 0.50, sat);
  float yel = ss(0.30, 0.82, p.g / max(p.r, 0.02));
  vec3 wt = mWarm(mix(mix(candy(1.0, 0.0), candy(0.0, 0.0), ss(0.0, 0.5, yel)), candy(6.0, 0.0), ss(0.5, 1.0, yel)));
  wt = mix(wt * wt * 0.55, wt * 1.10, ss(0.06, 0.60, l));               // its shade is deeper, not browner
  vec3 bt = mix(M_BLUE * 1.10, vec3(0.08, 0.36, 0.95), ss(0.06, 0.20, l));
  bt = mix(bt, vec3(0.14, 0.60, 1.00), ss(0.18, 0.40, l));
  bt = mix(bt, vec3(0.45, 0.95, 1.00), ss(0.40, 0.75, l));
  float neither = 1.0 - max(cool, warm);
  vec3 c = mix(max(mix(vec3(l), p, 1.45), 0.0), wt, warm * 0.85);
  c = mix(c, bt, cool * 0.88);
  c = mix(c, vec3(1.00, 0.93, 0.80) * (0.25 + 0.85 * l), neither * ss(0.45, 0.70, l) * 0.60);   // pearl
  vec3 dk = mix(vec3(0.10, 0.20, 0.62), vec3(0.30, 0.14, 0.55), step(0.5, chance)) * (0.45 + 1.5 * l);
  c = mix(c, dk, neither * ss(0.48, 0.30, l) * 0.80);                                           // cool glass
  // here and there on the blue, a pearl of the palette
  c = mix(c, mix(candy(6.0, 0.0), vec3(0.40, 0.94, 1.00), step(0.965, chance)) * (0.55 + 0.5 * l), cool * step(0.93, chance) * 0.8);
  return c * (0.92 + 0.20 * chance);
}

// A drawing of the mask in light, for a look that turns its body dark: a line wherever one paint meets the
// next, in the colour of the brighter of the two. a: the point in the art.
vec3 mLines(vec2 a, float lodC, float texH) {
  float h = max(0.0075, 1.25 * gPx), lod = max(lodC, log2(h * texH * 0.40));
  vec3 l = textureLod(uMaskColor, mUv(a - vec2(h, 0.0)), lod).rgb, r = textureLod(uMaskColor, mUv(a + vec2(h, 0.0)), lod).rgb;
  vec3 d = textureLod(uMaskColor, mUv(a - vec2(0.0, h)), lod).rgb, u = textureLod(uMaskColor, mUv(a + vec2(0.0, h)), lod).rgb;
  vec3 gx = r - l, gy = u - d;
  float ln = sqrt(dot(gx, gx) + dot(gy, gy));
  vec3 c = max(max(l, r), max(d, u));
  c = max(mix(vec3(dot(c, M_LUMA)), c, 1.9), 0.0);
  return c / max(max(c.r, max(c.g, c.b)), 0.12) * ss(0.16, 0.62, ln);
}

// ── backdrop: the sky, a few stars where it is dark, a breath of blue round the figure ──
// sd: distance outside the mask's outline. v: the point from the third eye.
vec3 mBackdrop(vec2 q, float sd, vec2 v, vec3 skyTop, vec3 skyLow) {
  vec3 col = mix(skyLow, skyTop, pow(clamp(q.y * 0.40 + 0.60, 0.0, 1.0), 0.65));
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
  float mids = uAudio.y, highs = uAudio.z, beat = uAudio.w;
  // (a photograph brings its own light: under a bright sky, whose ambient the kit adds, it is stopped down)
  float expo = 0.74 + 0.26 * uVoid;

  // ── where this pixel is on the mask ──
  vec2 m = q - M_ORIGIN;
  vec4 jl = vec4(-9.0, 0.0, 1.0, 0.0);
  bool jawed = abs(m.x - M_MOUTH.x) < M_JAW_FADE.y && m.y < M_MOUTH.y + M_MOUTH.w * 2.4;
  if (jawed) jl = mJawAt(m.x);
  vec2 a = mJawQ(m, jl);
  vec2 uv = mUv(a), cuv = clamp(uv, 0.0, 1.0);
  bool inBox = uv == cuv;
  float texH = float(textureSize(uMaskColor, 0).y);
  float lodC = max(0.0, log2(gPx * texH * 0.5));                         // the mip that puts a texel on a pixel
  // (a pixel well clear of the art's box reads no texture at all)
  vec4 rel = vec4(0.0, 1.0, 0.0, 0.0), tex = vec4(0.0);
  vec2 over = (uv - cuv) * vec2(2.0 * M_ASPECT, 2.0);
  if (dot(over, over) < 0.04) {
    rel = mRelief(cuv, max(2.0, log2(gPx * float(textureSize(uMaskRelief, 0).y) * 0.5)));
    if (inBox) tex = textureLod(uMaskColor, cuv, lodC);
  }
  float sd = mOutline(a, uv, rel.g);
  // coverage: the cutout's alpha, kept a pixel wide however far the camera has gone in, less the gap the jaw has opened
  float d = jl.x - m.y;
  float cov = clamp((tex.a - 0.5) * max(1.0, 3.6 / (gPx * texH)) + 0.5, 0.0, 1.0)
            * (1.0 - jl.w * ss(0.0, gPx, d) * ss(jl.y, jl.y - gPx, d));

  vec3 bg = mBackdrop(q, sd, m - M_EYE_3.xy, skyTop, skyLow);
  kitReset();
  ripple(length(m - M_EYE_3.xy));                                        // a kick lands on the third eye, and its ring crosses the mask from there

  // ── aureole: strings of beads streaming out from behind the silhouette; their reach is the spectrum ──
  // A build draws them in tight; a roar, or the drop, stands them out like a mane and throws beads off their ends.
  float mane = ME_MANE;
  if (sd > -0.08 && sd < 0.95 + 0.9 * mane) {
    vec2 org = vec2(M_MOUTH.x, -0.04), v = m - org;
    float r = length(v);
    const float N = 60.0, pitch = 0.056;                                  // strings round the mask; a bead's pitch along one
    float fa = atan(v.x, v.y + 1e-7) / TAU * N, ai = floor(fa);
    float thc = (ai + 0.5) / N * TAU;                                     // this string's own bearing
    float h = hash11(ai * 1.7 + MG_SEED);
    float L = (0.10 + 0.20 * h + 0.52 * spec(abs(thc) / PI * 0.9) + 0.05 * beat) * (1.0 - 0.55 * ME_WIND) * (1.0 + 1.5 * mane);
    float s = r / pitch - ME_FLOW * 0.8 + 0.5 * mod(ai, 2.0) + 3.0 * ME_WIND - 7.0 * mane;
    float k = floor(s);
    float dr = (s - k - 0.5) * pitch;                                     // along the string, from the bead's centre
    // the bead's own centre, and how far that is from the outline (the chin's drop carried along)
    vec2 c = org + (r - dr) * vec2(sin(thc), cos(thc));
    c.y += (M_JAW_REST + M_JAW_DROP * ME_JAW) * ss(M_JAW_FADE.y, M_JAW_FADE.x, abs(c.x - M_MOUTH.x)) * ss(-0.58, -0.82, c.y);
    vec2 cu = mUv(c), cc = clamp(cu, 0.0, 1.0), co = (cu - cc) * vec2(2.0 * M_ASPECT, 2.0);
    float sdc = mOutline(c, cu, dot(co, co) < 0.04 ? textureLod(uMaskRelief, cc, 2.0).g : 1.0);
    // … beads thrown clear of the string's end fly on alone, one here and there
    float spark = mane * step(0.55, hash21(vec2(ai, k) + MG_SEED)) * ss(L * 1.9, L * 1.1, sdc);
    float size = ss(-0.035, 0.025, sdc) * max(ss(L, L * 0.40, sdc), 0.8 * spark);
    float arc = (r - dr) * TAU / N;
    float rb = min(0.47 * pitch, 0.45 * arc) * size;
    if (rb > gPx * 0.3) {
      vec2 l = vec2((fa - ai - 0.5) * r * TAU / N, dr);
      vec3 col = mix(candy(k + 6.0, 0.0), candy(7.0, 0.0), 0.25 * ss(L * 0.5, L, sdc));
      float dl = length(l);
      rb *= 1.0 + 0.12 * gWave;
      float cb = tagBead(putOrn(dl - rb + gPx * ss(1.5 * gPx, 0.0, rb), rb, col, 0.9), k * 3.1 + ai * 17.3, rb);
      // (every third bead of a string is a lamp, and the kicks walk them out along it)
      lamp(cb, col, dl / rb, rb, (0.25 + 0.90 * X_BEAT) * walk(k / 3.0));
    }
  }

  // ── crown: on each of the five skulls a flame in its wisdom's colour ──
  // Three ribbed tongues to a flame, the tall one between two that lean out, and a hot core up the middle of
  // each. A flame leaves its skull along the skull's own lean and bends upright as it climbs. Its height is
  // its band of the spectrum; the mids make it lick; all five stand tall while the third eye is a sun.
  if (m.y > 0.30) {
    for (int k = 0; k < 5; k++) {
      vec4 st = M_CROWN[k];
      vec2 dv = m - st.xy;
      float al = dot(dv, st.zw), ac = dot(dv, vec2(st.w, -st.z));         // along the flame's axis, and across it
      float fk = float(k);
      float L = (0.17 + 0.34 * spec((fk + 0.5) / 5.0 * 0.92) + 0.05 * beat) * (1.0 + 0.9 * ME_SUN + 0.4 * mane);
      float w0 = 0.60 * M_SKULL[k].z;
      ac += 0.85 * st.z * (L + 0.10) * sq(clamp((al + 0.10) / (L + 0.10), 0.0, 1.0));  // the bend
      if (al > -0.16 && al < L + 0.04 && abs(ac) < 2.5 * w0 + 0.08) {
        float sdF = 1e3, rF = 0.01, uF = 0.0;
        for (int j = 0; j < 3; j++) {
          float fj = float(j), side = fj < 0.5 ? 0.0 : (fj < 1.5 ? -1.0 : 1.0);
          float Lj = L * (fj < 0.5 ? 1.0 : 0.66 + 0.12 * sin(tm * 1.9 + fk * 2.3 + fj * 1.7));
          float u = clamp((al + 0.10) / (Lj + 0.10), 0.0, 1.0);
          float lick = sin(u * 5.5 - tm * (1.6 + 0.2 * fk) + fk * 1.9 + fj * 2.1) * (0.5 + 0.9 * mids);
          float x = ac - side * w0 * (0.55 + 1.5 * u * (1.0 - 0.55 * u)) - 0.06 * lick * u * u;   // its spine leans out, and licks
          float fw = w0 * (fj < 0.5 ? 1.0 : 0.72) * (1.0 - u) * (0.80 + 1.5 * u) + 0.003;      // a belly, then drawn to a point
          float sdj = length(vec2(x, al - clamp(al, -0.10, Lj))) - fw;
          if (sdj < sdF) { sdF = sdj; rF = fw; uF = u; }
        }
        vec3 wis = M_WISDOM[k];
        // (light comes through a flame; and it keeps its wisdom's colour, whatever film the look lays on it)
        float cv = tagFilm(tagThin(putForm(sdF, rF, mix(wis, vec3(1.0, 0.96, 0.84), 0.45 * ss(0.45, 1.0, uF)) * 1.15 * expo, 0.80), 0.7), 0.4);
        if (cv > 0.0) {
          ribs(cv, fract((al + 0.10) / 0.040 - tm * 0.5), rF * 0.20);
          cv = tagFilm(putOrn(sdF + 0.70 * rF, 0.30 * rF, mix(wis, vec3(1.0, 0.97, 0.88), 0.40), 0.95), 0.4);
          gEm += wis * (0.16 + 0.55 * highs + 0.55 * ME_SUN) * ss(0.0, 0.6, uF) * cv * (1.0 + 1.6 * L_EMIS * small(rF));
        }
      }
    }
  }

  // ── the mouth: where the cutout is open, the throat ──
  if (inBox && cov < 1.0 && abs(a.x - M_MOUTH.x) < M_MOUTH.z * 1.30 && abs(a.y - M_MOUTH.y - 0.03) < M_MOUTH.w * 1.9) {
    // how deep in, from the hole's own box grown by the jaw's drop (the art cannot say: across the opened
    // gap it is one smeared row)
    float hj = 0.5 * (M_JAW_REST + M_JAW_DROP * ME_JAW), kk;
    float inset = -sdSuper(m - M_HOLE.xy + vec2(0.0, hj), M_HOLE.zw + vec2(0.0, hj), 3.0, kk);
    throat(q - E_THROAT, 1.0 - cov, inset + 0.03, ME_FLOW, 1.0);
    // Seen whole, the mouth is small and the light at the tunnel's end is under a pixel, so the cavity has
    // a glow of its own size; it hands over as the camera goes in.
    gEm += GLOW * exp(-length(q - E_THROAT) * 11.0) * (0.16 + 0.30 * uAudio.x + 0.40 * mane) * ss(14.0, 2.0, uDisc / gPx) * (1.0 - cov);
  }

  // ── the mask ──
  // Everything on it is painted into a layer of its own, then laid over what is behind by the cutout's coverage.
  if (cov > 0.0) {
    vec3 uC = gCol, uEm = gEm;
    float uH = gH, uB = gB, uGl = gGl, uAl = gA, uEdge = gEdge;
    vec4 uTag = gTag;
    float hM = 0.10 + rel.r * M_DEPTH;
    gCol = mPaint(tex.rgb) * expo; gB = hM; gH = hM; gGl = 0.42; gEm = vec3(0.0);
    // The photograph stays itself in every look: next to no film, and most of its own light where the look
    // turns bodies dark. There the paint draws itself in lines of light instead.
    tagBare(1.0); tagFilm(1.0, 0.12); tagKeep(1.0, M_KEPT);
    float drawn = L_NEON * uVoid;
    if (drawn > 0.0) gEm += mLines(a, lodC, texH) * (drawn * (0.55 + 0.35 * X_BASS) * ss(0.0, 0.03, -sd) * ss(0.0, 1.0, small(0.02)));

    // Beads: the photograph retold in candy. Concentric rows round the point between the eyes, laid in the
    // art so that they ride the jaw; each takes the paint under its centre. Inside the mouth's own room they
    // are seed beads, and come only as the camera closes in: the photograph has no more to give there, and
    // teeth and lips resolve into pearls instead of blurring.
    float mouthRoom = mMouth(a), close = ME_MOSAIC * ss(1.5, 4.0, 2.0 / (texH * gPx));
    bool seeds = mouthRoom < 0.0;
    if (seeds ? close > 0.002 : ME_MOSAIC + ME_SUN + ME_WIND > 0.002) {
      float pitch = seeds ? MG_BEAD * 0.30 : MG_BEAD;
      vec2 org = vec2(M_MID, M_EYE_L.y);
      vec2 id, ctr;
      float bd = beadRows(a - org, pitch, ME_SPIN * 0.5, id, ctr);
      ctr += org;
      float nb = max(floor(PI * (id.y + 0.5)), 1.0) * 2.0;                // beads in this row (as beadRows counts them)
      float chance = hash21(vec2(mod(id.x, nb), id.y) + MG_SEED);
      // the paint under the bead's centre, the form there, and its slope: beads carry small normals of their
      // own, which would drown the sculpted form's light, so each is lit as a piece of the form it sits on
      vec2 cu = mUv(ctr);
      float st = pitch * 0.8, lodB = log2(pitch * texH * 0.25);
      vec4 paint = textureLod(uMaskColor, cu, max(lodC, lodB));
      vec4 form = textureLod(uMaskRelief, cu, lodB - 1.5);
      vec2 slope = vec2(textureLod(uMaskRelief, cu + vec2(st / (2.0 * M_ASPECT), 0.0), lodB - 1.5).r,
                        textureLod(uMaskRelief, cu - vec2(0.0, st * 0.5), lodB - 1.5).r) - form.r;
      float formLit = dot(normalize(vec3(-slope * (M_DEPTH / st), 1.0)), M_KEY);
      float inset = (0.5 - form.g) * 0.5;
      float room = seeds ? min(-mMouth(ctr) * 2.0, (paint.a - 0.62) * pitch * 2.4) : min(mRoom(ctr), inset - pitch * 0.15);
      float grow = seeds ? close : mGrow(length(ctr - M_EYE_3.xy), inset, (chance - 0.5) * 0.12);
      // (the kick's ring, taken at the bead's centre: a bead swells and turns colour as one)
      float wave = gWave, turnP = gTurn;
      ripple(length(ctr - M_EYE_3.xy));
      float rb = pitch * 0.47 * grow * ss(0.0, pitch * 0.9, room) * (1.0 + 0.16 * gWave);
      // the paint between the beads sinks into shadow as they close up (worked out at the pixel, not per
      // bead, so the cells' borders never show)
      float growP = seeds ? close : mGrow(length(a - M_EYE_3.xy), -sd, 0.0);
      gCol *= 1.0 - 0.60 * growP * growP * ss(0.0, pitch * 0.7, seeds ? -mouthRoom * 2.0 : min(mRoom(a), -sd));
      if (rb > 0.0) {
        // Where the jaw moves the skin, a bead keeps its place on it but stays round: the beads part.
        if (jawed) {
          vec4 jc = mJawAt(ctr.x);
          vec2 cb = mJawBack(ctr, jc);
          bd = length(m - cb);
          float dc = jc.x - cb.y;
          if (dc > 0.0) {
            // Across the cheek, where the drop dies away, the skin shears: a bead there is as much smaller
            // as keeps it whole. Where the skin is drawn out too far to carry any there are none to tear:
            // close under the cut beside the gap, and at the mouth's corners.
            float t = clamp((M_JAW_FADE.y - abs(ctr.x - M_MOUTH.x)) / (M_JAW_FADE.y - M_JAW_FADE.x), 0.0, 1.0);
            float shear = (M_JAW_REST + M_JAW_DROP * ME_JAW) * 6.0 * t * (1.0 - t) / (M_JAW_FADE.y - M_JAW_FADE.x);
            rb *= inversesqrt(1.0 + shear * shear) * (1.0 - (1.0 - jc.z) * ss(0.6, 0.25, dc / max(2.0 * jc.y, 1e-4)))
                * (1.0 - 4.0 * jc.z * (1.0 - jc.z) * ss(0.0, 0.04, jc.y));
          }
        }
        float fade = ss(0.0, 1.5 * gPx, rb);                              // a bead under a pixel fades, it does not pop
        float sb = bd - rb, w = rb * 0.8 + gPx * 1.5;
        if (sb < w * 3.5) {
          float cv = clamp(0.5 - sb / gPx, 0.0, 1.0) * fade;
          gCol *= 1.0 - 0.40 * exp(-max(sb, 0.0) / w) * (1.0 - cv) * fade * ss(0.50 * pitch, 0.36 * pitch, bd);
          float t = clamp(-sb / rb, 0.0, 1.0);
          float prof = sqrt(t * (2.0 - t));
          gCol = mix(gCol, mBeadPaint(paint.rgb, chance) * (0.56 + 0.44 * prof) * (0.62 + 0.62 * ss(0.15, 0.95, formLit)) * expo, cv);
          gH = mix(gH, gB + rb * prof, cv);
          gGl = mix(gGl, 0.86, cv);
          wear(cv, sb, rb, 0.86);
          tagBead(cv, chance * 97.0, rb);
          tagKeep(cv, 0.6 * M_KEPT);
          gEm *= 1.0 - 0.85 * cv;                                         // (a bead covers the lines drawn under it)
        }
      }
      gWave = wave; gTurn = turnP;
    }

    // ── the eyes ──
    // One is drawn: whichever this pixel is nearest (the left one in the right one's mirror frame, so both
    // look the same way). While the mask is the photograph its painted sockets are kept and only the iris
    // lives; the lids that close over it are the mask's own skin. The candy lids come with the beads, as the
    // bloom's front reaches each eye: the almond draws in, in skin, then they grow over it from the rim.
    {
      bool third = m.y > M_EYE_3.y - 0.20;
      float sg = third || m.x > M_MID ? 1.0 : -1.0;
      vec3 ep = third ? M_EYE_3 : (sg < 0.0 ? M_EYE_L : M_EYE_R);
      vec4 fit = third ? M_FIT_3 : M_FIT;
      float a0 = fit.x * ep.z;                                            // the painted white's half width
      vec2 e = vec2(sg * (m.x - ep.x), m.y - ep.y - fit.z * ep.z);
      if (dot(e, e) < a0 * a0 * 2.6) {
        float lids = ss(0.0, 1.0, ME_LIDS * (1.0 + M_SPREAD) - M_SPREAD * length(ep.xy - M_EYE_3.xy) / M_SPAN);
        float drawn = ss(0.0, 0.5, lids), grown = ss(0.35, 1.0, lids);
        float tilt = third ? 0.0 : M_TILT + 0.10 * ME_ANGER * lids;
        e = rot(e, -tilt);
        float open = third ? ME_EYE3 : ME_EYE;
        float ea = a0 * mix(1.0, 0.72, drawn), eb = ea * fit.y * (0.08 + 0.92 * open);
        // the socket as it is painted (the almond at its widest), and the almond now (the kit's: see drawEye)
        float bO = a0 * fit.y, kO = 0.5 * (a0 * a0 / bO - bO), kA = 0.5 * (ea * ea / eb - eb);
        float sdO = max(length(e + vec2(0.0, kO)), length(e - vec2(0.0, kO))) - kO - bO;
        float sdA = max(length(e + vec2(0.0, kA)), length(e - vec2(0.0, kA))) - kA - eb;
        float cvA = clamp(0.5 - sdA / gPx, 0.0, 1.0);
        float socket = ss(0.0, -0.22 * ep.z, sdO);
        // the painted iris is painted out with the white beside it, so that the living one can move
        vec3 white = textureLod(uMaskColor, mUv(ep.xy + vec2((m.x - ep.x) * 0.8, fit.w * ep.z)), max(lodC, 3.0)).rgb;
        gCol = mix(gCol, mPaint(white) * expo, ss(1.66, 1.42, length(m - ep.xy) / ep.z) * socket);
        // Lids of the mask's own skin, and their shade on the white under their edge. A blink closes over
        // the whole painted white, whatever its outline: the pale, warm paint is its own matte.
        float mx = max(gCol.r, max(gCol.g, gCol.b)), mn = min(gCol.r, min(gCol.g, gCol.b));
        float matte = ss(0.45, 0.62, mx / expo) * ss(0.55, 0.35, (mx - mn) / max(mx, 1e-3)) * ss(0.0, 0.08, gCol.r - gCol.b)
                    * ss(0.55 * a0, 0.35 * a0, sdO);
        float lid = max(socket, matte * ss(0.80, 0.30, open) * (1.0 - lids)) * (1.0 - cvA);
        gCol = mix(gCol, M_BLUE * (0.36 + 1.0 * dot(gCol, M_LUMA)) * (0.70 + 0.30 * ss(0.0, 0.6 * ep.z, sdA)), lid * 0.92);
        gB += 0.10 * ep.z * lid;
        gH = mix(gH, gB, lid);
        gCol *= 1.0 - 0.30 * ss(0.35 * ep.z, 0.0, -sdA) * ss(0.0, -0.4 * ep.z, sdO) * cvA;
        // The kit's eye is whole: white, iris, ribbed lids. Of it the iris is always kept; its white comes as
        // the lids do, and the lids as far in from their outer edge as they have grown.
        vec3 pC = gCol, pEm = gEm;
        float pH = gH, pB = gB, pGl = gGl, pEdge = gEdge, pKeep = gKeep;
        vec4 pTag = gTag;
        vec2 gaze = (rot(vec2(0.0, -fit.z * ep.z), -tilt) + ME_GAZE * vec2(0.30 * sg, 0.16) * ep.z * (third ? 0.55 : 1.0)) / ea;
        float glow = third ? 0.10 + 1.6 * ME_RAD + 0.3 * beat : mix(0.25 * beat, 0.15 + 0.5 * beat, lids);   // (painted pupils are black)
        drawEye(e, ea, eb, 1.26 * ep.z / ea, gaze, MG_IRIS + (third ? 0.62 : 0.0), glow, third ? 4.0 : 2.0);
        float Ri = min(1.26 * ep.z, eb * 1.08), lw = 0.38 * ea;           // (the kit's iris, and its lids' width)
        float keep = mix(ss(0.0, 0.08, grown) * ss(lw * (0.76 - grown), lw * (1.0 - grown), sdA),
                         max(grown, ss(Ri + gPx, Ri - gPx, length(e - gaze * ea))), cvA);
        gCol = mix(pC, gCol, keep); gEm = mix(pEm, gEm, keep);
        gH = mix(pH, gH, keep); gB = mix(pB, gB, keep); gGl = mix(pGl, gGl, keep);
        gEdge = mix(pEdge, gEdge, keep); gTag = mix(pTag, gTag, keep); gKeep = mix(pKeep, gKeep, keep);
        if (third) gEm += hue(MG_IRIS + 0.62) * exp(-dot(e, e) / (ea * ea * 2.0)) * ME_RAD * 0.35;
      }
      vec2 v3 = m - M_EYE_3.xy;
      gEm += GLOW * exp(-dot(v3, v3) * 26.0) * ME_RAD * 0.40;             // the sun's light on the brow
    }

    // lay the layer over what is behind it
    gCol = mix(uC * (1.0 - 0.40 * exp(-max(sd, 0.0) / 0.05) * (1.0 - cov)), gCol, cov);
    gB = mix(uB, gB, cov); gH = mix(uH, gH, cov); gGl = mix(uGl, gGl, cov);
    gEm = mix(uEm, gEm, cov); gA = max(uAl, cov);
    gEdge = mix(uEdge, gEdge, cov); gTag = mix(uTag, gTag, cov); gKeep *= cov;
  } else if (sd < 0.25) {
    gCol *= 1.0 - 0.40 * exp(-max(sd, 0.0) / 0.05);                       // the mask's shadow on its aureole
  }

  return shade(bg, skyTop, skyLow);
}
`;

// ── the genome ──────────────────────────────────────────────────────────────
// One face, so little is dealt: the palette shift, the sky it hangs in when
// the backdrop is a sky, the size of its beads, and a seed for chance.
const PAL = 0, SKY = 1, BEAD = 2, IRIS = 3, SEED = 4;

// ── the events ──────────────────────────────────────────────────────────────
const JAW_E = 0, WIND = 1, MANE = 2, EYE = 3, EYE3 = 4, RAD = 5, SUN = 6, LIDS = 7, REACH = 8, MOSAIC = 17;

// How much of the mask is beads over a life, set-piece aside: it arrives
// through the throat as beads (u = 0 is what the world in the portal shows),
// sheds them to be the photograph, and blooms again before the dive.
const beadLife = (u) => 1 - smooth(0.03, 0.14, u) + smooth(0.62, 0.76, u);

export default {
  id: 'mahakala',
  chunk: CHUNK,
  textures: [
    { uniform: 'uMaskColor', asset: 'mahakala-color' },
    { uniform: 'uMaskRelief', asset: 'mahakala-relief' },
    { uniform: 'uMaskJaw', asset: 'mahakala-jaw', mips: false },
  ],
  /** Phase of a world's life at which the dive into its throat begins. */
  diveAt: 0.80,
  lifeSec: 26,
  /** It has one face, so it never follows itself. */
  single: true,
  opens: true,
  /** Three set-pieces: the bloom, the sun, the roar (see events). */
  kinds: 3,

  genome(seed, g) {
    const r = rng(seed * 4421 + 29);
    for (let i = 0; i < 8; i++) r();
    g.fill(0);
    g[PAL] = Math.floor(r() * 8);
    g[SKY] = r() * 2.6;
    g[BEAD] = 0.036 + 0.012 * r();
    g[IRIS] = 0.86 + 0.05 * r();                   // gold, as they are painted (the third eye's is the hue opposite)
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
    // a world's life: beads → the photograph → its set-piece → beads → open wide → dive
    const wide = smooth(0.72, 0.84, u);
    // The set-pieces, one per kind, each over the photograph:
    //   0 the bloom: beads flower from the third eye out over the whole mask, and fold back into it
    //   1 the sun:   the third eye opens into a sun: rays stand behind the crown, the five flames stand tall,
    //                and every kick sends a ring of beads out through the photograph
    //   2 the roar:  the jaw drops wide, the aureole stands out like a mane and throws beads off its ends
    // (hurried to its dive it lets go of sun and roar, and of the photograph: it dives as beads, as it woke)
    const bloom = kind === 0 ? env(u, 0.24, 0.36, 0.44, 0.56) : 0;
    const sun = kind === 1 ? piece * env(u, 0.18, 0.32, 0.50, 0.62) : 0;
    const roar = kind === 2 ? piece * env(u, 0.22, 0.32, 0.46, 0.58) : 0;
    const beads = Math.max(beadLife(u), bloom, 1 - piece);

    // the jaw rests all but shut and breathes; the bass rolls it open, a kick knocks it
    const idle = 0.05 + 0.04 * Math.sin(t * 0.37) + 0.03 * Math.sin(t * 0.91 + 1.0);
    const jaw = clamp(idle + 0.40 * c.swell + 0.14 * kick + 0.6 * c.drop, 0, 1);
    e[JAW_E] = (jaw + (1 - jaw) * roar * (0.90 + 0.10 * kick)) * (1 - wide) + wide;
    e[WIND] = c.build;                                                    // a build winds it up…
    e[MANE] = 1 - (1 - roar) * (1 - c.drop);                              // …and the drop lets go
    // The eyes stare as they are painted while the mask is the photograph, and blink; with their candy lids
    // they narrow and widen like any of this quale's eyes.
    const blink = 1 - Math.pow(Math.max(0, Math.sin(t * 0.61 + 0.3)), 40);
    const lids = lidsAt(beads, EYE_R[0], EYE_R[1]);
    const stare = 0.92 + 0.08 * kick, live = clamp(0.62 + 0.22 * Math.sin(t * 0.29) + 0.30 * kick, 0.05, 1);
    e[EYE] = Math.max(stare + (live - stare) * lids, roar) * blink;
    e[EYE3] = clamp(0.90 - 0.34 * lidsAt(beads, EYE_3[0], EYE_3[1]) + sun + 0.12 * kick, 0, 1);
    e[RAD] = sun * (0.85 + 0.15 * kick);
    e[SUN] = sun;
    e[LIDS] = beads;
    e[REACH] = 1 - (1 - sun) * (1 - 0.7 * roar);                          // how far the set-piece stands out (for the camera)
    e[10] = c.gazeX;
    e[11] = c.gazeY;
    e[12] = t * 0.11;                                                     // the beads' creep along their rows
    e[14] = MOUTH[0] + ORIGIN[0];                                         // the portal: the throat
    e[15] = throatY(e[JAW_E]);
    e[16] = t * 0.22;                                                     // the swallow, and the aureole's stream
    // a kick pushes the bloom's front a little way out from the third eye (a quiet passage leaves the photograph clean)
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
