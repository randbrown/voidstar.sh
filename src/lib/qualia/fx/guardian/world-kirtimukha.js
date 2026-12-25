// Guardian — the kirtimukha, "face of glory": the lion-demon who guards the
// temple door. The story has him eat his own body at a god's word until only
// the face was left, and the face was set over the doorway. So this world is
// all face: a wide grin of teeth and tusks, a broad nose with flaring
// nostrils, a mane of ribbed flame tongues, curled horns, round staring eyes
// under brows of flame, a moustache that ends in coils, a jewel in the
// forehead that can open into an eye, and a beard of pearl strands. The door
// he guards is his own gullet: the portal to the next world.
//
// The face never holds still: for as long as the world is on screen it drifts
// from one dealt face to the next (see morph below). Everything is drawn in
// the mirrored half plane and every row is laid out from the mirror axis, so
// a count (tongues, teeth, facets) can be a real number: the row fans in and
// out like an accordion instead of reshuffling.

import { NP } from './kit.js';
import { SKIN, SUN, travelled } from './world-deity.js';
import { clamp, smooth, env, rng } from './util.js';

// The mouth. The upper lip keeps its place and the jaw drops away from it, so
// the gullet — the middle of the opening, and this world's portal — moves with
// the jaw and with nothing else. The shader is built from these same numbers.
const FACE_Y = -0.07;                    // the face's own frame hangs this far below the world's origin
const LIP_Y = -0.305;                    // the upper lip's line, in the face's frame
const GAPE = 0.045, GAPE_JAW = 0.36;     // the opening's height with the jaw shut, and what a full drop adds
const gulletY = (jaw) => FACE_Y + LIP_Y - 0.5 * (GAPE + GAPE_JAW * jaw);
/** A number the way GLSL wants a float written. */
const fl = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));

const CHUNK = /* glsl */`
#define KE_JAW    uE[0]
#define KE_BEARD  uE[1]
#define KE_SWAY   uE[2]
#define KE_EYE    uE[3]
#define KE_EYE3   uE[4]
#define KE_RAD    uE[5]
#define KE_SAT    uE[6]
#define KE_FLARE  uE[7]
#define KE_WHEEL  uE[8]
#define KE_SPOTS  uE[9]
#define KE_GAZE   vec2(uE[10], uE[11])
#define KE_SPIN   uE[12]
#define KE_FLOW   uE[16]
#define KE_ANGER  uE[18]
#define KE_EYES   uE[19]
#define KE_LIVE   uE[20]
#define KE_RUN    uE[21]
#define KE_WIND   uE[22]
#define KE_BURST  uE[23]
#define KE_DOOR   uE[24]

#define KG_SKY    uG[1]
#define KG_HEADW  uG[2]
#define KG_MANEN  uG[3]
#define KG_MANEL  uG[4]
#define KG_CURL   uG[5]
#define KG_EYE    uG[6]
#define KG_BROW   uG[7]
#define KG_MOUTHW uG[8]
#define KG_TUSK   uG[9]
#define KG_EAR    uG[10]
#define KG_NOSE   uG[11]
#define KG_GRIN   uG[12]
#define KG_TOOTHN uG[13]
#define KG_JEWEL  uG[14]
#define KG_IRIS   uG[15]
#define KG_STACHE uG[16]
#define KG_HORN   uG[17]
#define KG_HORNC  uG[18]
#define KG_SATN   uG[19]
#define KG_SEED   uG[20]
#define KG_SEEDA  uG[21]
#define KG_SEEDB  uG[22]
#define KG_SEEDM  uG[23]
#define KG_FANG   uG[24]
#define KG_BEARD  uG[25]
#define KG_SKINP  uG[26]
#define KG_FACET  uG[27]
#define KG_TUSKC  uG[28]
#define KG_BEARDP uG[29]

const float KDY = ${fl(FACE_Y)};         // the face's own frame hangs a little below the world's origin
const float KY0 = ${fl(LIP_Y)};          // the upper lip's line: it keeps its place, the jaw drops away from it
float kGape() { return ${fl(GAPE)} + ${fl(GAPE_JAW)} * KE_JAW; }
${SKIN}
${SUN}
// ── background ──────────────────────────────────────────────────────────────
// The face hangs in the sky with no ground under it; stars show where it is dark, and
// the set-pieces made of light stand behind it. v: the point from the middle of the
// mane, mirrored (so whatever is drawn here is symmetric about the face's axis).
vec3 kBackdrop(vec2 q, vec2 v, vec3 skyTop, vec3 skyLow) {
  float r = length(v);
  vec3 col = mix(skyTop, skyLow, 0.55 * ss(0.2, -2.2, v.y));             // the deep of the sky behind the face, paler below
  float dark = ss(0.55, 0.15, dot(skyTop, vec3(0.33)));
  if (dark > 0.01) {
    vec2 g = q * 9.0, c = floor(g);
    float h = hash21(c + KG_SEED);
    vec2 o = vec2(hash21(c + 3.1), hash21(c + 7.7)) - 0.5;
    float tw = 0.5 + 0.5 * sin(uTime * (1.0 + 4.0 * h) + h * 40.0);
    col += vec3(1.0, 0.92, 0.80) * ss(0.07, 0.0, length(fract(g) - 0.5 - o * 0.7)) * step(0.72, h) * tw * dark;
  }
  // (the sun's own light in the sky round it)
  return col + GLOW * exp(-r * r * 3.0) * ss(0.0, 0.50, KE_RAD) * 0.55;
}
// (it is worked out last, and only where the face leaves it to be seen)
vec3 kBehind(vec2 q, vec2 v, vec3 skyTop, vec3 skyLow) {
  if (gA >= 1.0) return vec3(0.0);
  return kBackdrop(q, v, skyTop, skyLow);
}

// A wheel opening behind the head like a flower: spirals wound one way and the other, and in every mesh between them a petal of
// glass with a lamp behind it, eyed like a peacock's feather. They leave the head small, travel outward and turn as they go,
// and close again at the rim; a ripple runs out through them from every kick. v: the point from the middle of the mane, mirrored.
void kWheel(vec2 v) {
  const float N = 26.0;                                                  // meshes round it (each as deep as it is wide)
  float r = length(v), l = log(max(r, 1e-3)) * N / TAU, a = atan(v.x + 1e-7, v.y) / TAU * N, on = uTime * 0.16;
  vec2 m = vec2(a + l, a - l) + vec2(-1.3, 0.7) * on, id = floor(m), c = m - id - 0.5;
  float ring = id.x - id.y, open = ss(0.10 + 1.65 * KE_WHEEL, 1.22 * KE_WHEEL, exp((0.5 * ring + on) * TAU / N));   // (by how far out this petal's middle is)
  // they lie on a dark ground, that ends before they do
  float bed = ss(0.10 + 1.35 * KE_WHEEL, 1.05 * KE_WHEEL, r);
  lay(vec3(0.030, 0.015, 0.050), 1.0, bed);
  gA = bed; gH = -0.62;
  if (open < 0.02) return;
  float u = 0.5 * TAU / N * r * open;                                    // half a mesh, in the world
  vec2 k = vec2(abs(c.x + c.y), c.x - c.y) / open;                       // the place in it: from its midrib … outward
  vec2 m1 = vec2(k.x * 1.12, abs(k.y + 0.24 * k.x - 0.02));
  float f = pow(dot(m1, sqrt(m1)), 0.6667), d = length(k), lamp = (0.75 + 1.1 * glassWave(r)) * (1.0 - 0.6 * L_NEON);   // (f: 0 in its middle, round at the root, pointed at the tip)
  vec3 pane = vivid(candy(ring, 0.0), GOLD), eye = candy(ring + 3.0, 0.0);
  pane *= pane;
  float cv = putFloat((f - 0.83) * u + gPx * ss(4.0 * gPx, gPx, u), 0.42 * u, -0.60, pane * 0.8, 0.95);   // (one too small to be seen backs away into nothing)
  if (cv <= 0.0) return;
  gEo += pane * lamp * (0.10 + 0.45 * ss(-0.6, 0.9, k.y)) * cv;
  // barbs fan out from its root; and in its heart, in a dark hollow between two wires, a drop of the light behind
  float barb = 11.0 * k.x / (k.y + 1.75);
  ribs(cv, fract(barb), 0.05 * u);
  gRib.z = (k.y + 1.75) / 11.0 * u;
  float hollow = within((f - 0.47) * u, gPx) * cv;
  lay(eye * eye * 0.10, 1.0, hollow);
  gild(max(stroke((f - 0.47) * u, 0.030 * u, gPx), stroke((f - 0.74) * u, 0.024 * u, gPx)) * cv, 0.03 * u);
  cv = putFloat((d - 0.31) * u, 0.31 * u, -0.60 + 0.20 * u, eye, 1.0);
  gEo += eye * eye * lamp * cv * (0.25 + 0.55 * ss(0.31, 0.0, d));
}

// Where the big features sit: shared by the features and by the skin, whose
// ribs run round them like the grain of a carved mask.
vec2  kEc, kJc, kMc, kMr, kCc;
float kEr, kJr, kCr, kNw, kGr;

// The mouth's own frame: the grin bends it up at the corners.
vec2 kMouth(vec2 c) {
  float x = min(c.x / kMr.x, 1.35);
  return vec2(c.x, c.y - kMc.y - kGr * x * x);
}
float kField(vec2 c) {
  float t, k;
  float d = length(c - kEc) - kEr;
  d = smin(d, length(c - kJc) - kJr * 1.40, 0.10);
  d = smin(d, sdFang(c, vec2(0.0, 0.20), vec2(0.0, -0.13), 0.040, 0.135 * kNw, t), 0.10);
  d = smin(d, sdEll(kMouth(c), kMr + 0.050, k), 0.10);
  return smin(d, length(c - kCc) - kCr * 1.10, 0.08);
}

// The hundred eyes (see SKIN): the wave leaves the jewel on the brow. (In a ring that runs up to the nose, none wakes there.)
float woken(vec2 c, float h, float r) {
  return ss(0.0, 0.32, 1.95 * KE_EYES - min(length(vec2(abs(c.x), c.y) - kJc), 1.45) - 0.12 * h) * (r > 0.0 ? ss(0.9, 1.2, (abs(c.x) - 0.045 * kNw) / r) : 1.0);
}
float wokenHue(float h) { return KG_IRIS + 0.29 + (0.08 + 0.92 * KE_SPOTS) * h; }      // (one colour looks out of the skin, all of them out of the fan)
// Where in the skin of the skull and the jaw they open: a lattice of equal triangles, one of whose rows stands on the axis.
const vec2 KNEST = vec2(0.114, 0.1975);
vec2 kNest(vec2 p) {
  p.y -= kEc.y;
  vec2 a = (floor(p / KNEST) + 0.5) * KNEST, b = floor(p / KNEST + 0.5) * KNEST;
  a = dot(p - a, p - a) < dot(p - b, p - b) ? a : b;
  return a + vec2(0.0, kEc.y);
}
// How far out the skin's line through p lies: from the nearest feature (this alone: room), and from the nearest eye that has
// opened in it; drawn aside, when the skin lives, by the whirl round the eyes. arm: see whirl().
float kLine(vec2 p, out float arm, out float room) {
  float d = kField(p);
  arm = 0.0; room = d;
  if (KE_EYES > 0.0) d = smin(d, length(p - kNest(p)) - 0.056 + 0.30 * (1.0 - woken(p, 0.5, 0.0)) + 0.25 * ss(0.05, 0.0, d), 0.05);
  if (KE_LIVE > 0.0) {
    arm = whirl(p - kEc, kEr, KE_WIND);
    d += KE_LIVE * (0.036 - 0.012 * KE_WIND + 0.030 * KE_BURST) * arm;
  }
  return d;
}

// The door. He guards one, and he is one: the face parts down its middle, from under the jewel to the lip, the halves swing
// out on their hinges, foreshortened as they turn, and in the doorway stands an eye as high as the face.
const float KDOOR_W = 0.275;                                              // half the doorway's width, wide open
float kDy, kDh;                                                           // its middle, and half its height: its foot stays where it is, its head rises as it opens
// p: the folded point; it comes back as the point of the closed face that is seen there (0 on the axis, in the doorway).
// W: half the face's width. Returns how far outside the doorway p lay (inside it: less than 0).
float ajar(inout vec2 p, float W) {
  float up = 0.06 * ss(0.0, 0.6, KE_DOOR);
  kDy = 0.090 + up; kDh = 0.295 + up;
  float y = clamp((p.y - kDy) / kDh, -1.0, 1.0), k = 1.0 - y * y, b = KDOOR_W * KE_DOOR;
  float w = b * k * sqrt(k);                                              // (drawn out to a point above and below, where it runs into the closed face without a crease)
  float edge = k > 0.0 ? (p.x - w) / sqrt(1.0 + 9.0 * k * sq(b * y / kDh)) : length(vec2(p.x, abs(p.y - kDy) - kDh));
  float out_ = 0.40 * w;                                                  // how far the hinge gives way
  p.x = p.x < W + out_ ? max(p.x - w, 0.0) * W / (W + out_ - w) : p.x - out_;
  return edge;
}

// Where along an arc (see sdArc) a point is, straight on past its root, so that what is drawn along it runs over the round of that too.
float pastRoot(float t, vec2 p, vec2 c, float a0, float sw, float R0) {
  vec2 r = vec2(cos(a0), sin(a0));
  return t > 0.0 ? t : dot(p - c - R0 * r, vec2(-r.y, r.x)) / (sw * R0);
}

vec3 world(vec2 q) {
  float tm = uTime;
  vec3 skyTop, skyLow;
  skyCols(mix(KG_SKY, 3.0, uVoid), skyTop, skyLow);
  vec2 f = q - vec2(0.0, KDY);                                            // the point in the face's frame
  vec2 fa = vec2(abs(f.x), f.y);
  vec2 whole = f;                                                         // (…as it is before the face parts)
  float edge = 1e3;
  if (KE_DOOR > 0.0) { edge = ajar(fa, 0.62 * KG_HEADW); f.x = f.x < 0.0 ? -fa.x : fa.x; }
  float bass = uAudio.x, mids = uAudio.y, highs = uAudio.z, beat = uAudio.w;

  float W = KG_HEADW, open = kGape(), lw = 0.030;                         // the face's width · the mouth's opening · the lips' roll
  kMr = vec2(0.40 * KG_MOUTHW, 0.5 * open);
  kMc = vec2(0.0, KY0 - kMr.y);
  kGr = KG_GRIN;
  kEc = vec2(0.262 * W, 0.235); kEr = 0.189 * KG_EYE;
  kJc = vec2(0.0, 0.500 + 0.140 * ss(0.0, 0.8, KE_DOOR)); kJr = 0.094 * KG_JEWEL * (1.0 + 0.30 * KE_EYE3);   // the jewel swells as it opens
  kCr = 0.100 * KG_STACHE;
  kNw = KG_NOSE;
  vec2 Mn = vec2(0.0, 0.06);                                              // the middle of the mane
  // the moustache: a sweep hung from high above, lying under the nose, that
  // ends where the coil on the cheek begins
  float Rs = 1.60;
  vec2 sc = vec2(0.0, KY0 + 0.088 + Rs);
  float a1 = asin(clamp(0.455 * W / Rs, 0.0, 0.9));
  float ae = -0.5 * PI + a1;
  kCc = sc + (Rs - kCr) * vec2(cos(ae), sin(ae));

  vec2 sky = fa - Mn;                                                     // (what stands behind the face does not sway with it)
  if (KE_LIVE > 0.0) { fa = waves(fa, E_THROAT - vec2(0.0, KDY), 0.012 * KE_LIVE * (1.0 + KE_BURST)); f = vec2(f.x < 0.0 ? -fa.x : fa.x, fa.y); }
  kitReset();
  ripple(length(fa - kJc));                                               // a kick lands on the jewel, and its ring crosses the face from there

  // The skull, the jaw and the mouth's opening. Whatever lies behind the skull or the
  // jaw is wiped by them, and whatever the opening covers is never seen: neither is drawn.
  float hk, jk, mk;
  float sdSkull = sdSuper(fa - vec2(0.0, 0.10), vec2(0.62 * W, 0.54), 2.8, hk);
  vec2 Jr = vec2(0.54 * W, 0.34), Jc = vec2(0.0, KY0 - open - 0.165 + Jr.y);
  float sdJ = sdEll(fa - Jc, Jr, jk);
  vec2 mw = kMouth(fa);
  float sdCav = sdSuper(mw, kMr, 2.3, mk);
  bool behind = (sdSkull < -gPx && hk < 0.9) || (sdJ < -gPx && jk < 0.9) || edge < -gPx;
  bool gullet = sdCav < -gPx;

  // ── the wheel or the sun, behind everything ──
  if (!behind && !gullet) {
    if (KE_WHEEL > 0.003) kWheel(sky);
    if (KE_RAD > 0.003) sunburst(sky, KE_RAD);
  }

  // ── mane: two rows of ribbed flame tongues; their reach is the spectrum ──
  // (it lies behind the head, as the ears do and the horns' roots: lower than the skull's edge)
  gB = -0.22;
  {
    vec2 v = fa - Mn;
    float rr = length(v);
    float flare = KE_FLARE;                                               // 1: the mane stands out all the way round, an aureole
    if (!behind && rr > 0.40 && rr < 0.66 + KG_MANEL * (2.4 + 1.3 * flare)) {
      float ph = atan(v.x, v.y);                                          // bearing: 0 straight up
      for (int k = 0; k < 2; k++) {
        float fk = float(k);                                              // 0: the long row behind · 1: the row in front
        float sec = TAU / (KG_MANEN * (0.80 + 0.20 * fk));
        float r0 = 0.50 + 0.05 * fk;
        // Fire climbs: the lattice is sheared round the head, more the further out, so every
        // tongue leans toward the crown and licks from side to side, and none is cut by its
        // neighbour's sector. (The shear dies on the axis, where the two halves of the face meet.)
        float g = max(rr - r0, 0.0);
        float lick = sin(g * 7.0 - tm * (1.3 + 0.4 * fk) + ph * 3.0 + fk * 2.0) * (0.45 + 0.9 * mids);
        float creep = (KE_SPIN * (2.2 * fk - 0.9) + fk * 0.5) * sec;       // counted in tongues
        float a = ph + (KG_CURL * (0.85 - 0.5 * flare) * g * sqrt(g) + 0.16 * lick * g) * sin(ph) + creep;
        float idx = floor(a / sec + 0.5);
        vec2 sl = vec2(sin(a - idx * sec), cos(a - idx * sec)) * rr;
        float aa = abs(idx * sec - creep);                                // this tongue's own bearing, at its root
        // tallest at the crown, shorter down the sides, parted round the ears, none under the chin — until it flares
        float win = ss(2.72 + 1.3 * flare, 2.02 + 1.3 * flare, aa)
                  * (1.0 - (0.36 * ss(0.5, 1.5, aa) + 0.45 * ss(0.36, 0.14, abs(aa - 1.12))) * (1.0 - flare));
        float sp = spec(aa / PI * 0.9);
        float L = KG_MANEL * (1.50 - 0.50 * fk) * (0.66 + 0.50 * rnd(idx * 1.7 + fk * 9.1))
                * win * (0.62 + 0.80 * sp + 0.06 * beat) * (1.0 + 0.45 * flare);
        float wid = 0.42 * sec * (r0 + 0.08) * ss(0.0, 0.06, L) * (1.0 + 0.30 * KE_SPOTS);
        float t;
        float sd = sdFang(sl, vec2(0.0, r0), vec2(0.0, r0 + L), wid + 0.004, 0.004, t);
        // (flow: bands of colour climb each tongue, and chase round the mane from its crown)
        float flow = -L_FLOW * (2.4 * t + 1.2 * aa);
        vec3 c = through(6.0, 3.0 - fk, ss(0.05, 0.85, t), flow) * (0.80 + 0.20 * fk);
        float cv = putForm(sd, wid * (1.0 - t) + 0.004, mix(c, vec3(1.0, 0.95, 0.80), ss(0.75, 1.0, t) * 0.35), 0.80);
        if (cv > 0.0) {
          float wt = wid * (1.0 - t) + 0.004;
          ribs(cv, fract(t * L / 0.05), wid * 0.12 * (1.0 - t));
          corded(cv, t * L / 0.05, (sl.x) / wt, wt, 0.05 / wt, fk * 5.0 + mod(idx, 2.0) * 3.0 + 1.0);
          burn(cv, c, t, wid, 0.15 + 1.5 * sp);                          // the tips burn, each with its own band of the spectrum
        }
        if (KE_SPOTS > 0.0) {
          // an eye opens on every tongue, like the eyes of a peacock's fan (level, at a height of its own: it is wider than its tongue)
          vec2 o = sl - vec2(0.0, r0 + 0.36 * L);
          // (near the axis, where the two halves of the face meet, none is open)
          float own = idx * 7.3 + fk * 50.0 + 1300.0, wake = ss(0.0, 0.65, KE_SPOTS - 0.35 * hash11(own)) * ss(0.8, 1.4, aa * (r0 + 0.36 * L) / (0.80 * wid + 1e-4)), r = 0.80 * wid * ss(0.0, 0.5, wake) * step(0.02, L);
          if (length(o) < r) gB = max(gB, -0.16 + 0.03 * fk);
          if (r > 0.0) waking(o, r, wake, own, candy(4.0 + idx, 0.0), vec2(0.62, 0.40));
        }
      }
    }
  }

  // ── horns: ribbed, out from the brow and up, the tips curling in ──
  {
    float R0 = 0.235 * KG_HORN, w0 = 0.100 * KG_HORN;
    vec2 hc = vec2(0.235 * W, 0.560 + R0);
    if (!behind && length(fa - hc) < R0 + 0.16) {
      float t;
      float sd = sdArc(fa, hc, -0.5 * PI, 2.05 + 1.30 * KG_HORNC, R0, R0 * (0.98 - 0.38 * KG_HORNC), w0, 0.006, t);
      vec3 c = mix(mix(vec3(1.0, 0.94, 0.82), vec3(0.98, 0.78, 0.50), ss(0.0, 0.6, t)), candy(1.0, -L_FLOW * 1.5 * t) * 0.8, ss(0.60, 1.0, t));
      float cv = putLift(sd, mix(w0, 0.006, t), mix(-0.14, 0.20, ss(0.0, 0.45, t)), c, 0.9);
      gEm *= 1.0 - cv;                                                    // (it hides whatever glows behind it)
      if (cv > 0.0) {
        float wt = mix(w0, 0.006, t), n = (8.0 + 5.0 * KG_HORNC) * KG_HORN;
        ribs(cv, fract(t * n), w0 * 0.30 * (1.0 - t));
        corded(cv, t * n, sd / wt + 1.0, wt, (2.05 + 1.30 * KG_HORNC) * R0 * (0.99 - 0.19 * KG_HORNC) / (n * wt), 14.0);
      }
    }
  }

  // ── ears: pricked leaves, standing out through the gap in the mane ──
  {
    vec2 v = rot(fa - vec2(0.585 * W, 0.30), 0.86);                       // y runs up the ear: out and up
    float L = 0.27 * KG_EAR;
    if (!behind && length(v) < L * 1.4) {
      for (int k = 0; k < 2; k++) {
        float fk = float(k);                                              // 0: the leaf · 1: its hollow
        float l = L * (1.0 - 0.34 * fk), w = 0.105 * KG_EAR * (1.0 - 0.42 * fk);
        float Rv = (l * l + w * w) / (2.0 * w);
        vec2 o = v + vec2(0.0, 0.03 * KG_EAR * fk);
        float sd = max(length(o - vec2(Rv - w, 0.0)), length(o + vec2(Rv - w, 0.0))) - Rv;
        float cv = tagThin(putForm(sd, 0.045 * KG_EAR, rich(4.0 - 2.0 * fk, 0.0) * (1.0 - 0.30 * fk), 0.6), 1.0);   // (light comes through an ear)
        gEm *= 1.0 - cv;
        if (cv > 0.0 && k == 0) {
          float wt = max(w - 0.55 * v.y * v.y / Rv, 0.02);
          ribs(cv, fract(v.y / (0.034 * KG_EAR)), 0.010 * KG_EAR);
          corded(cv, v.y / (0.034 * KG_EAR) + 64.0, v.x / wt, wt, 0.034 * KG_EAR / wt, 5.0);
        } else skinned(cv, sd, 0.012, 3.0);
      }
    }
  }

  // ── the lower jaw: it drops with the mouth, beaded round the lip ──
  if (sdJ < 0.25 * gWide) {
    gB = -0.10;
    gEm *= 1.0 - skinned(putDome(sdJ, jk, -1.0, 0.36, deep(2.0, 0.5) * 0.42, 0.35), sdCav - tm * 0.004, 0.020, 4.0);
    if (sdJ < 0.0) gCell = 0.5;
    if (sdJ < 0.0 && sdSkull > -0.02 && !gullet) {
      vec2 id, ctr;
      float pitch = KG_SKINP * 1.05, k1, k2;
      float bd = beadRows(fa - kMc, pitch, -KE_SPIN * 1.3, id, ctr);
      vec2 c = ctr + kMc;                                                 // this bead's centre on the face
      float room = min(sdEll(kMouth(c), kMr + 0.080, k1), -sdEll(vec2(abs(c.x), c.y) - Jc, Jr, k2) - pitch * 0.15);
      float rb = pitch * 0.44 * ss(0.0, pitch * 0.9, room);
      if (rb > pitch * 0.05) {
        // the kick's ring, taken at the bead's centre: a bead swells and turns colour as one
        float wave = gWave, turn = gTurn;
        ripple(length(vec2(abs(c.x), c.y) - kJc));
        rb *= 1.0 + 0.20 * gWave;
        inlaid(tagBead(putOrn(bd - rb, rb, candy(id.y * 2.0 + floor(id.x * 0.34), 0.0), 0.75), id.x * 13.7 + id.y * 101.3, rb), gBead, rb, id.y * 3.0 + mod(id.x, 2.0));
        gWave = wave; gTurn = turn;
      }
    }
  }

  // ── the skull: a broad mask, its skin ribbed round the features ──
  // (Where the eyes or the living skin draw its lines out wide, each parts into more: how wide that is, two neighbouring places
  // tell. A fourth place is the middle of the eye that may open here: how much room the features leave it.)
  float d = 0.0, arm = 0.0, steep = 0.0, room = 0.0;
  vec2 nest = kNest(fa);
  if (!gullet && min(sdSkull, KE_EYES > 0.0 ? sdJ : 1.0) < 0.0) {
    float e = 2.0 * gPx;
    for (int i = 0; i < (KE_EYES > 0.0 ? 4 : KE_LIVE > 0.0 ? 3 : 1); i++) {
      float a, free, x = kLine(i == 3 ? nest : fa + e * vec2(i == 1 ? 1.0 : 0.0, i == 2 ? 1.0 : 0.0), a, free);
      if (i == 0) { d = x; arm = a; } else if (i == 3) room = free; else steep += sq((x - d) / e);
    }
  }
  throwShadow(sdSkull, 0.10, 0.50);                                       // (the skull's, on the mane, the ears and the jaw)
  if (sdSkull < 0.25 * gWide) {
    vec3 skin = mix(deep(3.0, 0.0), deep(2.0, 0.0), 0.5 + 0.5 * sin(fa.y * 5.0 + tm * 0.2)) * 0.42;
    float cv = putDome(sdSkull, hk, 0.0, 0.42, skin, 0.4);
    gEm *= 1.0 - cv;
    if (sdSkull < 0.0 && !gullet) {
      float wide = 1.0;
      if (KE_EYES + KE_LIVE > 0.0) {
        wide = 1.0 / clamp(sqrt(steep), 0.2, 4.0);
        gDim *= 1.0 + KE_LIVE * (0.30 + 0.35 * arm);
        gH += KE_LIVE * 0.010 * arm;
      }
      float s = d / KG_SKINP - KE_SPIN * 1.1 - 4.0 * KE_RUN;
      float on = ss(0.0, 0.03, -sdSkull);
      // (flow: rib after rib a little further on, so a rainbow lies over the skin round every feature)
      gCol = mix(gCol, deep(2.0 + mod(floor(s), 3.0), -L_FLOW * 0.30 * floor(s)) * 0.66, cv * on * 0.9);
      ribs(cv * on, fract(s), KG_SKINP * 0.40);
      skinned(cv * on, s * KG_SKINP, KG_SKINP / 3.0, 0.0);                 // (each rib wound with lines of yarn)
      gWork.z *= wide; gCell = 0.5;
    }
  }
  if (KE_EYES > 0.0 && !gullet && min(sdSkull, sdJ) < 0.0) {
    // the hundred eyes, as large as the features and the skull's edge let each of them be
    vec2 n = floor((nest - vec2(0.0, kEc.y)) / KNEST * 2.0 + 0.5), o = abs(nest - vec2(0.0, 0.10)) / vec2(0.62 * W, 0.54);
    float own = n.x + n.y * 37.0 + 400.0, h = hash11(own * 1.9 + 4.0), wake = woken(nest, h, 0.0), k;
    if (wake > 0.0) {
      float in_ = 0.54 * (1.0 - pow(dot(o * o, o), 1.0 / 3.0));             // (very nearly: how far inside the skull's edge)
      if (in_ < 0.0) in_ = min(-in_, -sdEll(nest - Jc, Jr, k));             // (…on the jaw, below that edge)
      float r = min(0.046 + 0.011 * h, min(in_ - 0.006, room + 0.034)) * ss(0.0, 0.5, wake);
      if (r > 0.004) waking(fa - nest, r, wake, own, candy(n.x + 2.0 * n.y + 16.0, 0.0), vec2(0.62 * step(0.01, nest.x), 0.40));
    }
  }

  // ── mouth: the grin ──
  if (sdCav < 0.30) {
    // lips: a ribbed roll round the opening
    float cv = tagThin(putForm(abs(sdCav - lw) - lw, lw, mix(candy(1.0, 0.0), candy(0.0, 0.0), 0.25), 0.8), 0.35);   // (lacquer, and a little light through it)
    if (cv > 0.0) {
      float la = atan(mw.x, mw.y * 2.0 + 1e-7) / TAU * 54.0;
      ribs(cv, fract(la), lw * 0.30);
      corded(cv, la + 64.0, sdCav / lw - 1.0, lw, 1.5, 21.0);
    }
    // the cavity, and down it the tunnel to the next world
    // (one hole, that goes through the skull and the jaw behind it alike: their edges end at its rim)
    if (sdCav < gPx) {
      float cc = clamp(0.5 - sdCav / gPx, 0.0, 1.0);
      gB = mix(gB, 0.24, cc);
      throat(q - E_THROAT, cc, -sdCav, KE_FLOW, 1.0);
    }
    // teeth: two rows that mesh — blunt in front, then the fangs, then points
    float tp = 2.0 * kMr.x * 0.93 / KG_TOOTHN;
    for (int k = 0; k < 2; k++) {
      float fk = float(k), up = 1.0 - 2.0 * fk;                           // 0: the upper row · 1: the lower, half a tooth along
      float xi = floor(fa.x / tp + 0.5 * fk);
      float xc = (xi + 0.5 - 0.5 * fk) * tp;
      float e = xc / kMr.x;
      float fade = ss(0.95, 0.78, e);                                     // the row ends by shrinking, not by a cut
      if (fade > 0.0) {
        float yb = kMr.y * pow(max(1.0 - pow(e, 2.3), 0.0), 1.0 / 2.3);
        float can = 1.0 - min(abs(xi - 2.0), 1.0);                        // the fang
        float blunt = ss(1.9, 1.4, xi + 0.5 - 0.5 * fk);                  // the front teeth
        float L = (0.056 - 0.012 * fk + 0.022 * rnd(xi * 3.1 + fk * 7.0) + (0.125 - 0.045 * fk) * can * KG_FANG - 0.012 * blunt)
                * (0.72 + 0.60 * KE_JAW) * fade;
        float ra = tp * (0.46 + 0.10 * can) * fade, rb = tp * mix(0.07, 0.30, blunt) * fade;
        float t;
        float sd = sdFang(mw, vec2(xc, up * (yb + 0.012)), vec2(xc * (1.0 + 0.03 * can), up * (yb - L)), ra, rb, t);
        // (teeth glint as beads do, while they are small)
        float wt = mix(ra, rb, t);
        // (they stand level with the lips, at a height of their own: on the skull's rim, where it falls away, they would hang in its shade)
        corded(tagBead(putLift(sd, wt, 0.34 - 0.08 * fk, mix(vec3(1.0, 0.95, 0.84), candy(0.0, 0.0), ss(0.45, 1.0, t) * (0.25 + 0.5 * (1.0 - blunt))), 0.9), xi + 50.0 + 20.0 * fk, tp),
               t * 4.0, (mw.x - xc) / wt, wt, 0.25 * L / wt, xi + 30.0);
      }
    }
  }

  // ── moustache: a ribbed sweep under the nose, ending in a coil on the cheek ──
  if (fa.y < kCc.y + kCr + 0.06 && fa.y > KY0 - 0.02 && fa.x < kCc.x + kCr + 0.06) {
    float t;
    float sd = sdArc(fa, sc, -0.5 * PI + 0.012, a1 - 0.012, Rs, Rs, 0.024, 0.038, t);
    float on = 9.0 * KE_RUN, s = t * a1 * Rs / 0.030 - on;                 // (when the skin lives it pours: rib after rib off the sweep and into the coil's heart)
    // (flow: a rainbow runs down the sweep, rib by rib, and on into the coil)
    float flow = -L_FLOW * 0.16 * floor(s + on);
    float cv = putForm(sd, mix(0.024, 0.038, t), rich(5.0 + step(0.5, fract(s * 0.5)), flow), 0.8);
    if (cv > 0.0) {
      float wt = mix(0.024, 0.038, t);
      ribs(cv, fract(s), 0.011);
      corded(cv, s + 64.0, sd / wt + 1.0, wt, 0.030 / wt, 9.0);
    }
    // the coil takes over where the sweep ends, and winds in
    sd = sdArc(fa, kCc, ae, 5.3, kCr, kCr * 0.26, 0.038, 0.011, t);
    s = pastRoot(t, fa, kCc, ae, 5.3, kCr) * 5.3 * kCr * 0.63 / 0.027 - on;
    flow = -L_FLOW * 0.16 * (a1 * Rs / 0.030 + floor(s + on));
    cv = putForm(sd, mix(0.038, 0.011, t), rich(6.0 - step(0.5, fract(s * 0.5)), flow), 0.8);
    if (cv > 0.0) {
      float wt = mix(0.038, 0.011, t);
      ribs(cv, fract(s), 0.010 * (1.0 - 0.6 * t));
      corded(cv, s + 64.0, sd / wt + 1.0, wt, 0.027 / wt, 9.0);
    }
    // the pearl in its heart is a lamp
    vec3 pc = candy(7.0, 0.0);
    float pr = kCr * 0.21, pd = length(fa - kCc);
    lamp(inlaid(tagBead(putOrn(pd - pr, pr, pc, 1.0), 71.0, pr), fa - kCc, pr, 4.0), pc, pd / pr, pr, 0.40 + 0.90 * X_BEAT);
  }

  // ── tusks: from the corners of the grin, out round the coils and up ──
  {
    vec2 rv = vec2(0.92 * kMr.x, KY0 + 0.846 * kGr - 0.28 * open + 0.012) - kCc;
    float R = length(rv), w0 = 0.034 + 0.028 * KG_TUSK;
    if (length(fa - kCc) < R + 0.12) {
      float t;
      float sd = sdArc(fa, kCc, atan(rv.y, rv.x), 1.85 + 0.95 * KG_TUSK, R, R * (0.94 - 0.30 * KG_TUSKC), w0, 0.006, t);
      float cv = putLift(sd, mix(w0, 0.006, t), 0.46, mix(vec3(1.0, 0.94, 0.82), vec3(0.97, 0.74, 0.46), ss(0.3, 1.0, t)), 0.9);
      if (cv > 0.0) {
        float wt = mix(w0, 0.006, t);
        t = pastRoot(t, fa, kCc, atan(rv.y, rv.x), 1.85 + 0.95 * KG_TUSK, R);
        ribs(cv, fract(t * 9.0 * KG_TUSK), 0.006 * (1.0 - max(t, 0.0)));
        corded(cv, t * 9.0 * KG_TUSK, sd / wt + 1.0, wt, (1.85 + 0.95 * KG_TUSK) * R * 0.85 / (9.0 * KG_TUSK * wt), 17.0);
      }
    }
  }

  // ── nose: broad, the nostrils flaring with anger and with the bass ──
  {
    float t;
    float sd = sdFang(fa, vec2(0.0, 0.215), vec2(0.0, -0.07), 0.032, 0.070 * kNw, t);
    float cv = putForm(sd, mix(0.032, 0.070 * kNw, t), through(6.0, 2.0, t, 0.0), 0.8);
    if (cv > 0.0) {
      float wt = mix(0.032, 0.070 * kNw, t);
      ribs(cv, fract(t * 7.0 - tm * 0.10), 0.013);
      corded(cv, t * 7.0 - tm * 0.10 + 640.0, fa.x / wt, wt, 0.0407 / wt, 8.0);
    }
    float snort = clamp(0.20 + 0.60 * KE_ANGER + 0.55 * bass, 0.0, 1.3);
    float fl = 1.0 + 0.20 * snort;
    vec2 wc = vec2(0.088 * kNw * fl, -0.150);
    float wr = 0.064 * kNw * (0.92 + 0.16 * snort);
    // (wings and tip at heights of their own: half on the nose and half beside it, they would show its edge through themselves)
    skinned(putLift(length(fa - wc) - wr, wr, 0.45, candy(1.0, 0.0) * 0.86, 0.85), length(fa - wc - vec2(-0.012, -0.018) * kNw), 0.012, 1.0);
    float nk = length(rot(fa - wc - vec2(-0.012, -0.018) * kNw, 0.45) / (vec2(0.036, 0.022) * kNw * fl));
    if (nk < 1.6) {
      float cc = clamp(0.5 - (nk - 1.0) * 0.022 * kNw / gPx, 0.0, 1.0);
      gCol = mix(gCol, vec3(0.10, 0.01, 0.05), cc);
      gH -= 0.018 * cc * ss(1.0, 0.3, nk);
      tagBare(cc);
    }
    vec2 tip = fa - vec2(0.0, -0.122);
    float tr = 0.078 * kNw;
    inlaid(putLift(length(tip) - tr, tr, 0.49, candy(1.0, 0.0), 0.9), tip, tr, 0.0);
  }

  // ── eyes: round and staring, each in its socket; and between them, in the forehead, the jewel: a faceted stone, which opens into an eye ──
  {
    vec2 e = fa - kEc, v = fa - kJc + vec2(1e-7, 0.0);
    float a = 0.128 * KG_EYE, er = length(e), r = length(v), R = kJr;
    float shut = 1.0 - ss(0.0, 0.6, KE_EYE3);                             // the jewel: 1 a stone … 0 an open eye
    float blaze = KE_RAD * (1.0 - 0.75 * KE_DOOR) + 0.8 * KE_WHEEL;      // (over the open door it only glows: the eye there has the stage)
    vec3 jc = vivid(candy(4.0, 0.0), hue(KG_IRIS + 0.33));
    bool stone = r < R + gPx;
    if (er < kEr * 1.8) {
      // the socket: a boss ringed with beads (it leans with the skull, at a height of its own: the nose may reach under it)
      skinned(putLift(er - kEr, a * 0.40, 0.385 - 0.25 * e.x, rich(4.0, 0.0) * 0.50, 0.5), er - tm * 0.004 - 0.144 * KE_RUN, 0.012, 2.0);
    }
    bool set = r < R * 1.34;                                              // (inside the jewel's setting: a dome of its own, ringed as the socket is)
    if (r < R * 1.8) skinned(putDome(r - R * 1.34, r / (R * 1.34), 0.40, R * 0.55, mix(rich(6.0, 0.0), candy(0.0, 0.0), 0.3) * 0.62, 0.6), R * 1.34 - r, 0.010, 5.0);
    if (set || er < kEr * 1.8) {
      float creep = (KE_SPIN + 2.5 * KE_RUN) * 2.0, ground = gB;
      if (!set) gB = max(gB, 0.385 + 0.36 * a - 0.25 * e.x);               // (the socket's ring lies across its edge, on a ground of its own: it would show the edge through itself)
      putBeads(set ? v : e, set ? R * 1.17 : kEr * 0.985, set ? 18.0 : 24.0, set ? R * 0.115 : kEr * 0.105, set ? KE_SPIN * 2.0 : creep, set ? 1.0 : 0.5, set ? 1.0 : 5.0,
               0.30 + 0.90 * X_BEAT + (set ? 0.8 * blaze : 0.0));
      if (KE_EYES > 0.0 && !set) {
        vec2 c;
        float own = ringBead(e, kEr * 0.985, 24.0, creep, c), h = hash11(own * 1.9 + 4.0), wake = woken(kEc + c, h, kEr * 0.235);
        if (wake > 0.0) waking(e - c, kEr * mix(0.105, 0.20 + 0.035 * h, ss(0.0, 0.5, wake)), wake, own + 155.0, candy(own * 0.5 + 5.0, 0.0), vec2(0.62, 0.40));
      }
      gB = ground;
      if (stone) {
        // the stone: a table and two tiers of facets, turning slowly
        float cv = clamp(0.5 - (r - R) / gPx, 0.0, 1.0);
        float i1, i2, n = KG_FACET, cs = cos(PI / n);
        vec2 s1 = polarRep(v, n, KE_SPIN * 0.6 * TAU / n, i1);
        vec2 s2 = polarRep(v, n, (KE_SPIN * 0.6 + 0.5) * TAU / n, i2);
        float hgt = clamp(min(1.55 - 1.30 * s1.y / (R * cs), 1.95 - 1.80 * s2.y / (R * cs)), 0.0, 1.0);
        float tw = glint(cos(i1 * 2.4 + i2 * 1.3 + tm * 1.9), 10.0) * (0.25 + 1.3 * highs);
        lay(jc, 0.50 + 0.40 * hgt, cv);
        gB = mix(gB, 0.44 + R * 0.60 * hgt, cv);
        gH = mix(gH, gB, cv);
        gGl = mix(gGl, 1.0, cv);
        gA = max(gA, cv);
        if (gWorn) {
          // (cut glass: light comes through it, and neon runs along the edges of its facets)
          float fy = max(1.55 - 1.30 * s1.y / (R * cs), 0.0), fz = max(1.95 - 1.80 * s2.y / (R * cs), 0.0);
          gEdge = mix(gEdge, max(ss(0.10, 0.0, abs(fy - fz)) * 0.8, ss(0.88, 1.0, r / R)), cv);
          gTag = mix(gTag, vec4(0.62, 0.0, 0.8, 0.5), cv);
        }
        gEm += (jc * (0.16 + (0.42 * blaze + 0.20 * beat) * hgt) * hgt + vec3(1.0, 0.95, 0.85) * tw) * cv * (0.12 + 0.88 * shut);
      }
    }
    if (stone ? KE_EYE3 > 0.01 : er < kEr * 1.8) {
      // the eyes. Both look the same way: the left one lives in a mirrored frame, so its x is turned back
      vec2 at = rot(e, -(0.06 + 0.10 * KE_ANGER)), gz = KE_GAZE * vec2(f.x < 0.0 ? -0.22 : 0.22, 0.16);
      float b = min(0.09 + 1.08 * KE_EYE, 0.85), ih = KG_IRIS, lit = 0.15 + 0.5 * beat, lid = 2.0;
      if (stone) {
        // …and the one inside the stone (on the axis: drawn unmirrored, or a sideways glance would split its pupil)
        at = vec2(f.x, v.y); gz = KE_GAZE * vec2(0.14, 0.10);
        a = R * 0.86 * (1.0 - shut); b = 0.14 + 0.48 * KE_EYE3; ih += 0.33; lit = 0.15 + 0.35 * KE_RAD + 0.25 * beat; lid = 4.0;
      }
      drawEye(at, a, a * b, gz, ih, lit, lid);
      a = 0.128 * KG_EYE;
    }
    if (er < kEr * 4.2) {
      // The brow: a heavy ribbed ridge, low at the nose and high at the temple, that cuts across the
      // top of the eye (the glare), with flames standing on it, taller toward the temple and swept back.
      // (it runs under the jewel's setting: in_ is how far in there a point lies)
      float ag = KE_ANGER, in_ = R * 1.34 - r;
      vec2 Pi = a * vec2(-1.32, 0.70 - 0.36 * ag), ch = a * vec2(1.58, 1.10 + 0.14 * ag) - Pi;   // its inner end, and the chord to its outer end
      float hl = 0.5 * length(ch), sag = 0.30 * a, Rb = (hl * hl + sag * sag) / (2.0 * sag);
      vec2 bq = e - Pi - 0.5 * ch + vec2(-ch.y, ch.x) / (2.0 * hl) * (Rb - sag);                 // the point from the centre of its arc
      float sw = -2.0 * asin(clamp(hl / Rb, 0.0, 1.0)), a0 = atan(ch.x, -ch.y) - 0.5 * sw;
      float sPar = (mod(atan(bq.y, bq.x + 1e-7) - a0 + PI, TAU) - PI) / sw;  // 0 at the nose … 1 at the temple
      float len = -sw * Rb, up = length(bq) - Rb, bw = 0.048 * KG_EYE;
      if (sPar > -0.6 && sPar < 1.9 && up > -bw * 2.0) {
        // flames first, so the ridge covers their roots
        float cell = len / 4.0, vv = max(up, 0.0);
        float sp = sPar * len - 0.62 * vv - 0.012 * sin(vv * 34.0 - tm * 2.6);
        float fi = clamp(floor(sp / cell), 0.0, 3.0);
        float hgt = KG_BROW * a * (0.80 + 0.46 * fi) * (1.0 + 0.35 * ag + 0.15 * beat);
        float t = clamp(up / hgt, 0.0, 1.0);
        float fw = 0.50 * cell * (1.0 - t * t) + 0.003;                   // a flame: full, then drawn to a point
        float flow = -L_FLOW * (1.6 * t + 0.7 * fi);                      // (flow: colour climbs them, flame after flame)
        // (they stand across the skull's rim, before the mane and the horns: at a height of their own)
        float cv = putLift(max(length(vec2(sp - (fi + 0.5) * cell, up - hgt * t)) - fw, in_), fw, 0.44, through(6.0, 3.0, ss(0.10, 0.85, t), flow), 0.8);
        if (cv > 0.0) {
          ribs(cv, fract(t * hgt / 0.026), fw * 0.16);
          corded(cv, t * hgt / 0.026, (sp - (fi + 0.5) * cell) / fw, fw, 0.026 / fw, fi + 6.0);
          burn(cv, candy(1.0, flow), t, fw, 0.20 + 0.90 * X_HIGH);
        }
        float tc = clamp(sPar, 0.0, 1.0);
        float wr = bw * mix(1.0, 0.62, tc), bs = clamp(sPar, -0.3, 1.3) * len / 0.024 + tm * 0.3;   // (its ribs go on to the very ends)
        flow = -L_FLOW * 2.8 * tc;                                        // (…and runs out along the ridge)
        cv = putLift(max(length(bq - Rb * vec2(cos(a0 + sw * tc), sin(a0 + sw * tc))) - wr, in_), wr, 0.52, through(6.0, 2.0, 0.5 + 0.5 * sin(bs * 1.5), flow), 0.8);
        if (cv > 0.0) {
          ribs(cv, fract(bs), wr * 0.30);
          corded(cv, bs + 640.0, up / wr, wr, 0.024 / wr, 12.0);
        }
        // (the setting stands above it, and shades it)
        float k = 1.0 - 0.30 * exp(min(in_, 0.0) / 0.06) * step(in_, 0.0);
        gCol *= k; gDim *= k;
      }
    }
    // the blaze: over the whole stone, or round the eye once it has opened
    gEm += jc * ss(1.75 * R, 0.90 * R, r) * mix(ss(0.60 * R, 1.30 * R, r), mix(0.35, 1.0, ss(0.70 * R, 1.10 * R, r)), shut) * blaze * 0.34 * gA;
  }

  // ── the door ──
  if (KE_DOOR > 0.0 && edge < 0.6) {
    // the halves stand out toward us, most at the opening, and light falls through it onto them
    float near = exp(-max(edge, 0.0) / 0.14) * gA * ss(-0.02, 0.0, edge);
    gH += 0.11 * KE_DOOR * near;
    gEm += hue(KG_IRIS + 0.33) * near * near * (0.10 + 0.10 * X_BEAT) * KE_DOOR;
    float y = (whole.y - kDy) / kDh, b = KDOOR_W * KE_DOOR;
    float cv = clamp(0.5 - edge / gPx, 0.0, 1.0);
    if (cv > 0.0) {
      // the eye. Its white is wound with yarn, line outside line, that never stops leaving the iris
      float Ri = 0.74 * KDOOR_W, rr = length(vec2(whole.x / KDOOR_W, y));
      vec2 iv = vec2(whole.x, whole.y - kDy) - KE_GAZE * vec2(0.034, 0.030);
      float ir = length(iv), on = step(0.5, cv);
      gEm *= 1.0 - cv;
      lay(vec3(0.10, 0.02, 0.05), (0.35 + 0.75 * ss(0.0, 0.40 * b + 0.01, -edge)) * (1.0 - 0.45 * ss(1.35 * Ri, 1.05 * Ri, ir)), cv);
      gGl = mix(gGl, 0.9, cv);
      gA = max(gA, cv);
      tagBare(cv);
      gB = mix(gB, 0.26 + 0.17 * sqrt(max(1.0 - rr * rr, 0.0)), on);
      gH = mix(gH, gB, on);
      skinned(cv, ir - uTime * 0.012, 0.0155, 2.0);
      putBeads(iv, 1.10 * Ri, 36.0, 0.070 * Ri, KE_SPIN * 3.0, 1.0, 3.0, (0.30 + 0.90 * X_BEAT) * cv);
      if (cv >= 0.5 && ir < Ri + gPx) { lay(vec3(0.03, 0.02, 0.06), gDim, 1.0); gGl = 1.0; gCraft = C_IRIS; gWork = vec4(iv / Ri, Ri, KG_IRIS + 0.33); gCell = 0.45 + 0.20 * X_BEAT; }
    }
    // the jambs: a rope down either edge, paid out as they part
    float wr = 0.030 * ss(0.0, 0.30, KE_DOOR);
    cv = putLift(abs(edge) - wr, wr, 0.56, candy(1.0, 0.0), 0.9);
    if (cv > 0.0) {
      float s = kDh * y * (1.0 + 4.5 * sq(b / kDh) * y * y * (1.0 / 3.0 - 0.2 * y * y)) / 0.046;    // (how far along the edge, counted in the rope's ribs)
      gEm *= 1.0 - cv;
      ribs(cv, fract(s), wr * 0.30);
      corded(cv, s + 64.0, edge / wr, wr, 0.046 / wr, 27.0);
    }
  }

  // ── beard: strands of pearls let down from under the lip ──
  {
    float d = KY0 - open - 2.0 * lw - 0.012 - f.y;                        // depth below the lip
    if (d > -0.04 && d < 1.35) {
      float p = KG_BEARDP;
      float x = abs(f.x - KE_SWAY * 0.22 * d * d);
      float ci = floor(x / p + 0.5);
      float xc = ci * p, e = xc / (0.37 * W);
      float Ls = KG_BEARD * (0.30 + 0.50 * KE_BEARD + 0.06 * bass) * max(1.0 - e * e, 0.0) * (0.80 + 0.40 * rnd(ci * 2.3 + 5.0));
      if (Ls > 0.004 && d < Ls + p) {
        float pb = p * 0.74;
        float ph = KE_FLOW * 1.6 + 0.5 * mod(ci, 2.0);                    // the pearls run down the strand
        float bi = floor(d / pb - ph), rd = p * 0.46 * ss(0.0, 0.05, Ls), wake = 0.0;
        bool drop = d > Ls - 0.5 * rd;                                    // (at its end hangs a drop)
        float yc = drop ? Ls + 0.5 * rd : (bi + 0.5 + ph) * pb;           // this pearl's depth
        float rb = drop ? rd : pb * 0.47 * ss(-0.5 * pb, 0.6 * pb, yc) * ss(Ls, Ls - 1.2 * pb, yc);
        if (KE_EYES > 0.0 && !drop) {
          // (every second pearl wakes with the skin, and swells over its neighbours)
          float b2 = 2.0 * floor((d / pb - ph) * 0.5 + 0.25), y2 = (b2 + 0.5 + ph) * pb;
          float w2 = woken(vec2(xc, f.y + d - y2), hash11(b2 * 1.31 + ci * 7.7 + 900.0), 0.0);
          float r2 = pb * mix(0.47, 0.64, ss(0.0, 0.5, w2)) * ss(-0.5 * pb, 0.6 * pb, y2) * ss(Ls, Ls - 1.2 * pb, y2);
          if (w2 > 0.0 && length(vec2(x - xc, d - y2)) < r2 + gPx) { bi = b2; yc = y2; rb = r2; wake = w2; }
        }
        if (rb > pb * 0.04) {
          vec3 bc = candy(drop ? 7.0 : bi + ci * 3.0, 0.0);
          vec2 l = vec2(x - xc, yc - d);
          float dc = length(l), own = drop ? ci * 5.3 + 0.5 : bi * 1.31 + ci * 7.7;
          float cb = tagBead(putOrn(dc - rb, rb, bc, 0.95), own, rb);
          // (every third pearl of a strand is a lamp, and the kicks walk them down it; so is each drop)
          if (wake > 0.0) lidded(cb, l, rb, wake, own + 900.0, vec2(0.62 * min(ci, 1.0), 0.40));
          else lamp(inlaid(cb, l, rb, ci + (drop ? 23.0 : mod(bi, 3.0) * 4.0)), bc, dc / rb, rb, drop ? 0.30 + 0.60 * X_BEAT : (0.25 + 0.90 * X_BEAT) * walk(bi / 3.0));
        }
      }
    }
  }

  // ── satellites: eyes that leave the face and circle it, a flame above and below each ──
  if (KE_SAT > 0.01) {
    float idx, t;
    vec2 sl = polarRep(fa - vec2(-1e-7, 0.10), KG_SATN, tm * 0.16 * TAU / KG_SATN, idx);  // the orbit, counted in satellites
    float sz = 0.105 * KE_SAT * (0.8 + 0.4 * rnd(idx + 31.0));
    vec2 e = sl - vec2(0.0, mix(0.66, 0.98 + 0.10 * sin(tm * 0.7 + idx * 2.0), KE_SAT));
    if (length(e) < sz * 3.2) {
      float sd = sdFang(vec2(e.x, abs(e.y)), vec2(0.0, sz * 0.8), vec2(0.0, sz * 2.1), sz * 0.40, 0.003, t);
      float flow = -L_FLOW * 2.0 * t;                                     // (flow: colour runs out along the flames)
      float wt = mix(sz * 0.40, 0.003, t), cv = putLift(sd, wt, mix(0.60, 0.30, KE_SAT), mix(candy(6.0, flow), candy(0.0, flow), t), 0.8);
      gEm *= 1.0 - cv;
      ribs(cv, fract(t * 5.0), wt * 0.24);
      corded(cv, t * 5.0, e.x / wt, wt, sz * 0.26 / wt, idx + 18.0);
      putLift(length(e) - sz * 1.18, sz * 0.5, mix(0.64, 0.34, KE_SAT), candy(idx * 3.0 + 1.0, 0.0) * 0.7, 0.6);
      putBeads(e, sz * 1.02, 14.0, sz * 0.13, tm * 0.3, 1.0, idx, 0.5);
      drawEye(e, sz * 0.72, sz * 0.72 * (0.50 + 0.25 * sin(tm * 1.3 + idx * 1.7)), vec2(0.0), KG_IRIS + 0.17 * idx, 0.5, idx);
    }
  }

  openEye();
  deepen();
  return shade(kBehind(q, sky, skyTop, skyLow));
}
`;

// ── the faces ───────────────────────────────────────────────────────────────
// A face is a row of traits; a world is dealt an endless chain of them (face 0
// is the one it wakes with) and drifts along it. Slots with a meaning of their
// own:
const PAL = 0;                           // the palette shift candy() adds (0..8, and round again)
const SKY = 1;                           // day → sunset → dusk
const IRIS = 15;                         // iris hue (0..1, and round again)
const SEED = 20;                         // the world's own seed (its stars): the same for every face it wears
const SEEDA = 21, SEEDB = 22, SEEDM = 23;// two faces' seeds for per-element chance, and how far from the first to the second
// The plain ones: slot, least, most. Counts are real numbers on purpose.
const TRAITS = [
  2, 0.92, 1.08,       // face width
  3, 13, 22,           // mane tongues
  4, 0.26, 0.46,       // mane length
  5, 0.0, 1.0,         // how far the flames lean toward the crown
  6, 0.86, 1.16,       // eye size
  7, 0.55, 1.35,       // brow flames
  8, 0.90, 1.08,       // grin width
  9, 0.55, 1.30,       // tusks
  10, 0.85, 1.20,      // ears
  11, 0.88, 1.22,      // nose width
  12, 0.05, 0.14,      // how far the corners of the mouth turn up
  13, 9, 15,           // teeth
  14, 0.85, 1.25,      // forehead jewel
  16, 0.75, 1.25,      // moustache coils
  17, 0.75, 1.30,      // horns
  18, 0.0, 1.0,        // horn curl
  19, 7, 13,           // satellites
  24, 0.80, 1.50,      // fang length
  25, 0.55, 1.20,      // beard length
  26, 0.034, 0.056,    // pitch of the skin's ribs
  27, 5, 9,            // jewel facets
  28, 0.0, 1.0,        // tusk curl
  29, 0.050, 0.075,    // beard strand pitch
];

const frac = (x) => x - Math.floor(x);
// The seed face j lends to per-element chance, and the world's own.
const faceSeed = (seed, j) => 10 * frac(seed * 0.754877666 + j * 0.569840291 + 0.31);
const worldSeed = (seed) => 10 * frac(seed * 0.618033989 + 0.17);
/** The short way round from one value to another on a circle of length n. */
const turn = (d, n) => ((d % n) + 1.5 * n) % n - 0.5 * n;

/** Face j of the chain a world drifts along. */
function deal(seed, j, g) {
  const r = rng(seed * 6151 + 977 + j * 104729);
  for (let i = 0; i < 8; i++) r();
  g.fill(0);
  g[PAL] = Math.floor(r() * 8);
  g[SKY] = r() * 2.6;
  g[IRIS] = r();
  for (let i = 0; i < TRAITS.length; i += 3) g[TRAITS[i]] = TRAITS[i + 1] + (TRAITS[i + 2] - TRAITS[i + 1]) * r();
  g[SEED] = worldSeed(seed);
  return g;
}

/**
 * The traits f of the way from face j (a) to face j + 1 (b). Circular traits
 * go the short way round. Per-element chance is not blended here: both faces'
 * seeds are handed over with the mix, and the shader cross-fades each
 * element's own two numbers. Which of the two slots a face's seed sits in
 * alternates with j, so a seed is only ever replaced while it has no weight.
 */
function blend(seed, j, a, b, f, g) {
  for (let i = 0; i < NP; i++) g[i] = a[i] + (b[i] - a[i]) * f;
  g[PAL] = (a[PAL] + turn(b[PAL] - a[PAL], 8) * f + 8) % 8;
  g[IRIS] = (a[IRIS] + turn(b[IRIS] - a[IRIS], 1) * f + 1) % 1;
  const even = j % 2 === 0;
  g[SEEDA] = faceSeed(seed, even ? j : j + 1);
  g[SEEDB] = faceSeed(seed, even ? j + 1 : j);
  g[SEEDM] = even ? f : 1 - f;
  return g;
}

export default {
  id: 'kirtimukha',
  sky: SKY,                  // which of its traits is the hour of its sky (what is lit takes a little of its colour)
  chunk: CHUNK,
  /** Phase of a world's life at which the dive into its gullet begins. */
  diveAt: 0.80,
  lifeSec: 22,
  /** The figure's visual centre (the middle of the face) and its radius about it, in world units. */
  anchor: [0, FACE_Y],
  reach: 1.0,
  /** Four set-pieces: the glory, the wheel, the peacock's fan, the door (see events). */
  kinds: 4,

  /** The face a world wakes with. */
  genome(seed, g) {
    deal(seed, 0, g);
    g[SEEDA] = faceSeed(seed, 0);
    g[SEEDB] = faceSeed(seed, 1);
    return g;
  },

  /**
   * The face after drifting mu faces on from the one the world woke with: an
   * eased glide from face floor(mu) to the next. mem keeps the two faces being
   * blended, so a step deals nothing until floor(mu) moves on.
   */
  morph(seed, kind, mu, g, mem) {
    const m = mem.kirtimukha || (mem.kirtimukha = { seed: NaN, j: -1, a: new Float32Array(NP), b: new Float32Array(NP) });
    const j = Math.floor(Math.max(0, mu));
    if (m.seed !== seed || m.j !== j) {
      if (m.seed === seed && m.j === j - 1) {
        // one face on: the far face becomes the near one
        const near = m.b; m.b = m.a; m.a = near;
      } else deal(seed, j, m.a);
      deal(seed, j + 1, m.b);
      m.seed = seed; m.j = j;
    }
    return blend(seed, j, m.a, m.b, smooth(0, 1, mu - j), g);
  },

  /**
   * This frame's envelopes. c: { t, u, kind, piece, bass, kick, build, drop, gazeX,
   * gazeY, wrath } — t the animation clock, u the phase of this world's life (0..1),
   * piece how much of the set-piece may show (1, but 0 when the world is hurried to
   * its dive).
   */
  events(c, e) {
    const { t, u, bass, kick, piece } = c;
    const kind = c.kind;
    e.fill(0);
    // a world's life: wake → set-piece → open wide → dive
    const wide = smooth(0.72, 0.84, u);
    // (the jaw never quite shuts: the star in the gullet is always to be seen between the teeth)
    const jawDrift = 0.36 + 0.14 * Math.sin(t * 0.37) + 0.08 * Math.sin(t * 0.91 + 1.0);
    e[0] = clamp(jawDrift + 0.22 * bass + 0.10 * kick, 0, 1) * (1 - wide) + wide;               // jaw
    e[1] = env(u, 0.06, 0.24, 0.66, 0.76) * (0.62 + 0.30 * Math.sin(t * 0.23 + 2.0) + 0.08 * kick);   // the beard is let down
    e[2] = Math.sin(t * 0.83);                                                                  // …and sways
    const blink = 1 - Math.pow(Math.max(0, Math.sin(t * 0.61 + 0.3)), 40);
    e[3] = clamp(0.55 + 0.25 * Math.sin(t * 0.29) + 0.20 * kick, 0.05, 1) * blink;               // eyes
    // The set-pieces, one per kind:
    //   0 the glory: the jewel opens into an eye and blazes, a sun of glass rises behind the head, the mane flares into a full aureole;
    //                as it sinks back a wave runs out from the jewel, and all over the skin and down the beard a hundred eyes open
    //   1 the wheel: a wheel of lit glass petals opens behind the head and eyes leave the face to circle it; the jewel burns as a stone,
    //                and the skin comes alive: its lines stream and wind round the eyes
    //   2 the fan: the mane spreads like a peacock's tail and an eye opens on every tongue, the jewel's among them
    //   3 the door: the face parts down its middle, and an eye as high as the face looks out; the sun stands behind it all
    const glory = kind === 0 ? piece * env(u, 0.16, 0.36, 0.60, 0.74) : 0;
    const wheel = kind === 1 ? piece * env(u, 0.16, 0.38, 0.60, 0.74) : 0;
    const fan = kind === 2 ? piece * env(u, 0.16, 0.36, 0.60, 0.74) : 0;
    e[4] = glory + fan;                                                                         // the jewel: 0 a stone … 1 an open eye
    e[5] = (glory + 0.30 * fan + (kind === 3 ? piece * env(u, 0.24, 0.44, 0.58, 0.72) : 0)) * (0.90 + 0.10 * kick);   // radiance
    e[6] = kind === 1 ? piece * env(u, 0.24, 0.42, 0.62, 0.76) : 0;                             // satellites
    e[7] = kind === 0 ? piece * env(u, 0.18, 0.34, 0.42, 0.60) : 0.6 * fan;                     // the mane's flare
    e[8] = wheel;
    e[9] = kind === 2 ? piece * env(u, 0.24, 0.42, 0.58, 0.72) : 0;                             // eyes on the mane
    e[10] = c.gazeX;
    e[11] = c.gazeY;
    e[12] = t * 0.11;                                                                           // ornament creep
    e[14] = 0;                                                                                  // the portal: the gullet
    e[15] = gulletY(e[0]);
    e[16] = t * 0.22;                                                                           // swallow
    e[18] = clamp(0.35 + 0.4 * Math.sin(t * 0.19) + 0.25 * kick + 0.4 * (c.wrath - 1), 0, 1);    // anger
    e[19] = kind === 0 ? piece * env(u, 0.38, 0.58, 0.64, 0.79) : 0;                            // the hundred eyes: how far their wave has run
    e[20] = kind === 1 ? piece * env(u, 0.16, 0.34, 0.60, 0.77) : 0;                            // the living skin
    e[21] = kind === 1 ? 5 * travelled(u, 0.16, 0.34, 0.60, 0.77) : 0;                          // …and how far its lines have streamed
    e[22] = c.build;                                                                            // (the music's build winds them up, the drop lets them go)
    e[23] = c.drop;
    e[24] = kind === 3 ? piece * env(u, 0.14, 0.38, 0.58, 0.76) : 0;                            // the door
    return e;
  },

  /** The camera that frames this world given its events: cam = [cx, cy, scale]. */
  frame(aspect, e, cam) {
    // how far the set-piece reaches beyond the face (the aureole, the circling eyes, the wheel)
    const out = 1 - (1 - e[7]) * (1 - e[6]) * (1 - 0.5 * e[8]);
    cam[0] = 0;
    cam[1] = 0;
    // the mane and the ears stand wider than the head: a narrow frame sits the face a little smaller
    cam[2] = Math.min(0.78 - 0.08 * out, aspect / (0.86 + 0.22 * out));
    return cam;
  },
};
