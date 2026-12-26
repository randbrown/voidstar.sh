// Guardian — the bead deity: a wrathful protector's face built from candy
// beads, ribbed coils, fangs and a crown of cones whose reach is the spectrum.
// Bilaterally symmetric on purpose: the head can part into two (|x| - s) with
// no seam, and a mirror line can rise under it for four.
//
// The face never settles. For as long as a world lives it glides from one
// genome to the next, so every trait is a real number: a count fans its row in
// and out from the mirror axis, what a face can lack (horns, tusks, a crown of
// skulls, a beard, a nose ring, brow flames) is a size that runs down to
// nothing, and each element's own chance cross-fades between two seeds.

import { NP } from './kit.js';
import { clamp, lerp, smooth, env, rng } from './util.js';

// The genome's slots: uG[i] in the shader, where slot NAME reads as G_NAME.
// (PAL is the shift every world's candy() adds; SEEDA, SEEDB and SEEDM are the
// face's seeds at either end of a glide and the mix, for the kit's rnd().)
// Exported so that the checks can name what they look at.
export const G = {
  PAL: 0,       // palette shift, circular over the eight colours
  WARM: 1,      // how far the ground takes the palette's warmth
  ROUND: 2,     // eyes: 0 almond … 1 round and staring
  SPIKEN: 3,    // crown cones (how many: a real number)
  SPIKEL: 4,    // cone length
  BEAD: 5,      // skin bead pitch
  EYE: 6,       // eye size
  EYETILT: 7,   // eye slant
  MOUTHW: 8,    // mouth width
  TUSK: 9,      // tusks, 0 = none
  EAR: 10,      // ears
  NOSE: 11,     // nose
  SKY: 12,      // sky: day → sunset → dusk
  TOOTHN: 13,   // teeth (how many: a real number)
  DOME: 14,     // dome
  IRIS: 15,     // iris hue, circular
  TEMPLE: 16,   // pinwheels
  HEADW: 17,    // head width
  EYE3V: 18,    // third eye: 0 lying … 1 standing
  SATN: 19,     // satellites (how many: a real number)
  SEED: 20,     // the world's own seed (stars, hills): the same for every face it wears
  SEEDA: 21,
  SEEDB: 22,
  SEEDM: 23,
  HORN: 24,     // horns, 0 = none
  SKULL: 25,    // crown of skulls, 0 = none
  BEARD: 26,    // beard of bead strands, 0 = none
  RING: 27,     // nose ring, 0 = none
  FANG: 28,     // canine length
  FANGC: 29,    // canine curve: a sabre
  TWIST: 30,    // pinwheel twist: 0 spokes … 1 tight spirals; its sign is the handedness
  BROWF: 31,    // brow flames, 0 = none
  FAN: 32,      // how far round the dome the crown reaches (radians): a crest … a fan
  CHIN: 33,     // jaw: -1 pointed … 0 an egg … 1 square
};

// ── the set-pieces ──────────────────────────────────────────────────────────
// Two things a life can raise over the head: a column of twisted candy ribbon
// out of the crown, and a fountain of beads from behind the dome. Their event
// slots (uE[i] in the shader, where slot NAME reads as E_NAME):
export const SP = {
  COL: 19,      // the column: 0 gone … 1 at its full height
  FNT: 20,      // the fountain: 0 dry … 1 at full pressure
  ROLL: 21,     // the slow bass: what is far from a set-piece's source swells with this, what is near with the fast
  WIND: 22,     // the music's build: the column twists tighter and climbs, the fountain's pressure rises
  BURST: 23,    // the drop: the column lets go, the fountain bursts
  EYES: 24,     // the hundred eyes: how far the wave that wakes them has run, from the third eye to the chin
  LIVE: 25,     // the living skin: how far its lines have turned liquid
  RUN: 26,      // …and how far they have streamed since, in dozens of lines
};
// Their measures, shared by the shader, which draws them, and by frame(), which
// makes room for them. Both take the shape the frame has room for: `tall` on an
// upright screen, `wide` on a broad one.
const DOME_Y = 0.60;                              // the dome's centre: the fountain's source
const COL = {
  foot: 0.38,                                     // where the column stands, inside the head
  tall: 2.55, wide: 2.00,                         // its full height
  climb: 0.10,                                    // how much of that again a build draws out of the crown
};
const FNT = {
  tall: 0.18, wide: 0.33,                         // how far the launch leans from the vertical (radians)
  open: 0.55,                                     // how far a mirror line under it opens the tall plume toward the wide
  v0: 1.50, dv: 0.29, n: 5,                       // at full pressure: the slowest string's speed, the step to the next; how many strings
  g: 2.0,                                         // gravity
  lift: 0.13,                                     // how much of its pressure is the slow bass's to give
  wind: 0.10,                                     // how much harder a build drives it
};
/** How upright the frame is: 0 a broad screen … 1 a tall one (upright() in the shader). */
const upright = (aspect) => clamp((1.5 - aspect) / 0.9, 0, 1);
/** A number the way GLSL wants a float written. */
const fl = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));

// ── what a skin can do ──────────────────────────────────────────────────────
// Two things both faces know. The hundred eyes: a wave runs over the skin, and
// where it has come a bead swells, the inlay on it shrinks to a point, a lid
// parts there and an iris looks about; then the wave runs back, and they are
// beads again. And the living skin: its lines turn liquid and wind round the
// eyes. The face it is built into says, in woken(), how far the wave has come
// to a place, and in wokenHue() what colour looks out of there.
export const SKIN = /* glsl */`
float woken(vec2 c, float h, float r);                                 // c: a bead's centre on the face; h: its chance (0 … 1); r: how large its eye grows → 0 a bead … 1 an eye wide awake
float wokenHue(float h);

// A bead just laid (cv: its coverage), awake as far as the wave has woken it. l: the place from its centre, upright on the face;
// r: its radius, as far as it has swollen; own: its number; look: how far it may look aside and up. The eye in it is only noted
// here, as a craft is, and opens at the end, if nothing has been laid over it (see openEye()); until then its metal counts how
// much of it the edges of what lies beside it leave to be seen.
const float C_EYE = 9.0;
vec2 gLook;
void lidded(float cv, vec2 l, float r, float wake, float own, vec2 look) {
  wake *= ss(0.30, 0.13, gPx / r);                                     // (one too small to hold an eye stays a bead)
  gEm *= 1.0 - cv * ss(0.0, 0.3, wake);                                // (if it was a lamp, it goes out)
  if (cv >= 0.5) { gCraft = C_EYE; gWork = vec4(l / r, r, wake); gCell = own; gLook = look; gMetal = 1.0; }
}
// …and one laid with it. col: its paint.
void waking(vec2 l, float r, float wake, float own, vec3 col, vec2 look) {
  lidded(tagBead(putOrn(length(l) - r, r, col, 0.85), own, r), l, r, wake, own, look);
}
void openEye() {
  if (gCraft == C_EYE) {
    vec2 k = gWork.xy, look = gLook;                                   // (the place in it, in its own radii)
    float r = gWork.z, wake = gWork.w, own = gCell, cv = gMetal, px = gPx / r;
    float shrink = 1.0 - ss(0.10, 0.55, wake);
    gCraft = 0.0; gMetal = 0.0;
    if (length(k) < shrink) inlaid(1.0, k * r, r * shrink, own);
    if (wake > 0.3) {
      float h1 = hash11(own * 3.7 + 1.0), h2 = hash11(own * 5.3 + 2.0);
      gH += 0.6 * r * (1.0 - sqrt(max(1.0 - dot(k, k), 0.0))) * ss(0.3, 0.8, wake);   // (it is flatter than a bead: its white would lie in its own shade)
      // it blinks, each when it likes
      float shut = ss(0.980, 1.0, sin(uTime * (0.55 + 0.5 * h1) + h2 * TAU));
      float op = 0.80 * ss(0.45, 1.0, wake) * (1.0 - shut) * (0.86 + 0.14 * h2 + 0.10 * gWave);
      // d: how far outside the opening between the lids (an almond, nearly as wide as the bead)
      float d = (abs(k.y) - op * (1.0 - sq(k.x / 0.88))) / sqrt(1.0 + sq(2.0 * op * k.x / 0.774));
      float side = within(abs(k.x) - 0.88, px) * cv, in_ = within(d, px) * side * ss(0.0, 0.08, op);
      if (d > 0.0 && length(k) >= shrink) skinned(1.0, d * r, 0.15 * r, own);   // (creases in the lids)
      lay(mix(vec3(1.0, 0.97, 0.92), vec3(0.98, 0.70, 0.66), ss(0.55, 0.95, length(k)) * 0.6), mix(gDim, 1.0, 0.7) * (0.60 + 0.40 * ss(0.0, 0.25, -d)), in_);
      gGl = mix(gGl, 1.0, in_);
      gH -= 0.04 * r * ss(0.0, 0.10, -d) * in_;                        // the ball lies under its lids
      gTag = mix(gTag, vec4(0.5, 0.0, 0.0, 0.25), in_);
      // it glances somewhere, rests there, and glances elsewhere
      float n = uTime * (0.30 + 0.40 * h2) + h1 * 40.0, i = floor(n), to = ss(0.0, 0.20, n - i);
      vec2 at = mix(vec2(hash11(i + own), hash11(i * 1.3 + own + 17.0)), vec2(hash11(i + 1.0 + own), hash11(i * 1.3 + 1.3 + own + 17.0)), to);
      vec2 iv = (k - (at - 0.5) * look) / 0.56;
      if (in_ >= 0.5 && length(iv) < 1.0 + px / 0.56) { gCraft = C_IRIS; gWork = vec4(iv, 0.56 * r, wokenHue(h1)); gCell = 0.30 + 0.40 * X_BEAT; }
      // the lids' rim, a line of gold; shut, it is the line they meet in
      float rim = stroke(d, 0.055, px) * side * ss(0.30, 0.50, wake);
      gild(rim, 0.07 * r);
      if (rim >= 0.5) gCraft = 0.0;
    }
  }
}
// Of a ring of beads (see putBeads) every second one may wake: which of those is the nearest to v, and where on the ring it is (c).
// (Counted round: straight below the ring's middle, where the bearing wraps, the last meets the first.)
float ringBead(vec2 v, float R, float n, float flow, out vec2 c) {
  float id = 2.0 * floor((atan(v.x, v.y) / TAU * n + flow) * 0.5 + 0.25), a = (id + 0.5 - flow) / n * TAU;
  c = R * vec2(sin(a), cos(a));
  return mod(id + 0.5, n) - 0.5;
}

// In the shade a colour goes deeper, as a painter would have it, and not greyer: yellow to amber, lime to green. (What has next
// to no colour, a tooth or the white of an eye, stays as it is.)
void deepen() {
  vec3 pure = gCol / max(max(gCol.r, max(gCol.g, gCol.b)), 1e-3);
  gCol *= mix(vec3(1.0), pure, clamp(0.30 + 1.3 * (1.0 - gDim), 0.0, 1.0) * ss(0.90, 0.55, min(pure.r, min(pure.g, pure.b))));
}

// Two arms wound round an eye like those of a whirl: -1 between two of them … 1 on one. v: the point from the eye's
// middle; R: how far out they begin; wind: how far the music's build has wound them up.
float whirl(vec2 v, float R, float wind) {
  return sin(2.0 * atan(v.x, v.y + 1e-7) + (4.0 + 9.0 * wind) * log(max(length(v), 0.05) / R) - uTime * 1.1);
}
// Slow waves that carry a whole figure with them (big: how far). None at its throat, which has to stay where the next world is;
// and none across the axis, where its two halves meet. p: the folded point.
vec2 waves(vec2 p, vec2 throatAt, float big) {
  vec2 w = vec2(sin(p.y * 7.0 + uTime * 0.9) + 0.6 * sin(p.y * 13.0 - p.x * 5.0 - uTime * 1.3), sin(p.x * 9.0 - uTime * 0.8) + 0.6 * sin(p.x * 6.0 + p.y * 11.0 + uTime * 1.1));
  return p + big * ss(0.05, 0.45, length(p - throatAt)) * w * vec2(ss(0.0, 0.25, p.x), 1.0);
}
`;

// ── the sun behind a head ───────────────────────────────────────────────────
// Light with a drawing in it, for the sky behind either face.
export const SUN = /* glsl */`
// Coloured glass wants a colour: where the palette has only a pale one to give (c), another stands in for it.
vec3 vivid(vec3 c, vec3 other) { return mix(other, c, ss(0.35, 0.60, max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b)))); }
// The palette's colour i (see candy()) for a body that lies in the shade: the pearl, its eighth, would turn grey there, and the
// deep one, its third, stands in for it.
vec3 rich(float i, float ph) {
  float pearl = 1.0 - ss(0.28, 0.72, abs(mod(floor(i) + uG[0] + uFlow + ph + gTurn - 3.0, 8.0) - 4.0));   // (how much of colour i is pearl)
  return candy(i, ph) + (uPal[2] - uPal[7]) * pearl;
}
// …and for a skin, which is dark and wide, and mud in every light colour: round the palette it goes to and fro between the second
// and the fifth, which stay colours in any shade.
vec3 deep(float i, float ph) {
  float at = uG[0] + uFlow + gTurn;
  return candy(0.0, 2.5 - 1.5 * cos((floor(i) + at + ph) * 0.25 * PI) - at);
}
// From colour i to the n-th after it, the way the palette goes (t: 0 … 1): two that lie far apart would be mud half way between them.
vec3 through(float i, float n, float t, float ph) { return vivid(candy(i, ph + n * t), GOLD); }
// The ripple every kick sends out through the glass: how bright it is, r out from the middle.
float glassWave(float r) {
  vec4 d = r - 0.45 - 1.4 * uKick;
  return dot(exp(-d * d * 30.0), exp(-uKick * 2.0) * (1.0 - exp(-uKick * 14.0)));
}
// The sun: feathers of glass with a lamp behind them. Twelve long ones, each with a cut stone in its broadest place; and before
// the gaps between them shorter ones, that waver like flames. They shoot out from behind the head as it comes up, and pulses of
// light run out along their barbs. (Large shapes, and dark ones: what stands before them is all small and bright. The sun is
// laid before everything else, and lies far behind it.) v: the point from its middle, mirrored; up: how far it has risen (0 … 1).
const float SUN_R = 1.80;                                              // how far out the long ones reach
void sunburst(vec2 v, float up) {
  const float N = 12.0;                                                // of either kind, all the way round
  float r = length(v);
  if (r > SUN_R) return;
  float at = atan(v.x + 1e-7, v.y) / TAU * N + uTime * 0.035, cell = TAU * r / N;
  float lamp = exp(-0.42 * r) * (0.60 + 0.40 * up) * (0.80 + 1.4 * glassWave(r)) * (1.0 - 0.6 * L_NEON);   // (neon is light against the dark)
  up = ss(0.0, 0.50, up);                                              // (half risen it has all its reach, and grows brighter from there)
  for (int k = 0; k < 2; k++) {
    float fk = float(k), i = floor(at + 0.5 * (1.0 - fk)), R = mix(0.20, k == 0 ? SUN_R : 1.30, up), t = r / R;
    if (t >= 1.0) continue;
    float s = (at - i - 0.5 * fk) * cell + fk * 0.050 * sin(r * 9.0 - uTime * 1.6) * ss(0.45, 1.1, r);      // across the feather
    float wide = 0.47 - 0.22 * fk, w = cell * wide * (1.0 - t * t * t), y = abs(s) / max(w, 1e-4);
    float sd = (abs(s) - w) / sqrt(1.0 + sq(TAU / N * wide * (1.0 - 4.0 * t * t * t))), base = -0.62 + 0.06 * fk;
    // its glass is one colour at the root and the palette's next at the tip
    float own = i * 3.0 + 4.0 * fk;
    vec3 pane = vivid(mix(candy(own, 0.0), candy(own + 1.0, 0.0), ss(0.35, 0.95, t)), GOLD);
    pane *= pane;
    float cv = putFloat(sd, max(w, 1e-4), base, pane * mix(0.75, 0.45, y * y), 0.95);
    if (cv <= 0.0) continue;
    // barbs, from its spine out and up
    float barb = 0.050, run = r - 0.8 * abs(s);
    gEo += pane * lamp * (0.40 + 1.10 * glint(cos(TAU * (1.5 * run - 0.20 * uTime)), 3.0)) * (1.0 - 0.8 * y * y) * cv;
    if (sd < -0.030) { ribs(cv, fract((run - uTime * 0.04) / barb), 0.012); gRib.z = 0.78 * barb; }
    // its spine and its rim are gold
    float quill = abs(s) - 0.012 * (1.0 - t), wire = max(stroke(sd + 0.022, 0.006, gPx), within(quill, gPx)) * cv;
    gild(wire, 0.006);
    if (wire >= 0.5) gRib.y = 0.0;
    if (k == 0) {
      // The stone, in a dark hollow of its own. (Both close where their feather comes to the line the picture is mirrored
      // at, and open again beyond it: there they would be cut, and a pair.)
      float rg = 0.081 * 0.60 * R, d;
      rg *= ss(0.0, 2.6 * rg, abs(sin((i - uTime * 0.035) * TAU / N)) * 0.60 * R);
      vec2 l = vec2(s, r - 0.60 * R);
      d = length(l * vec2(1.0, l.y > 0.0 ? 0.62 : 1.0));
      if (rg > gPx && d < 2.0 * rg) {
        vec3 eye = vivid(candy(own + 4.0, 0.0), GOLD);
        float in_ = within(d - 1.62 * rg, gPx) * cv;
        gEo *= 1.0 - in_;
        gMetal *= 1.0 - in_;
        lay(eye * eye * 0.30, 0.7, in_);
        if (in_ >= 0.5) gH = base + 0.11 + 0.04 * sq(d / (1.62 * rg));
        gild(stroke(d - 1.62 * rg, 0.006, gPx) * cv, 0.006);
        d = length(l);
        gEo += eye * eye * inlaid(putFloat(d - rg, rg, base + 0.16, eye, 1.0), l, rg, 37.0) * within(d - 0.8 * rg, gPx) * (0.10 + 0.50 * X_BEAT);
      }
    }
  }
}
`;

const CHUNK = /* glsl */`
#define E_JAW     uE[0]
#define E_TONGUE  uE[1]
#define E_SWAY    uE[2]
#define E_EYE     uE[3]
#define E_EYE3    uE[4]
#define E_RAD     uE[5]
#define E_SAT     uE[6]
#define E_FOLD1   uE[7]
#define E_FOLD2   uE[8]
#define E_MANDALA uE[9]
#define E_GAZE    vec2(uE[10], uE[11])
#define E_SPIN    uE[12]
#define E_SYM     uE[13]
#define E_FLOW    uE[16]
#define E_ANGER   uE[18]
${Object.keys(SP).map((k) => `#define E_${k} uE[${SP[k]}]`).join('\n')}

${Object.keys(G).map((k) => `#define G_${k} uG[${G[k]}]`).join('\n')}

// A pinwheel boss: log-spiral ribs in the palette, a hub, a beaded rim.
// turn: how fast it turns with the ornaments' creep, and which way.
void wheel(vec2 v, float R, float arms, float turn, float palOff, float base) {
  float r = length(v);
  if (r > R * 1.35) return;
  float spin = E_SPIN * turn, x = log(max(r / R, 1e-3)), t2 = 1.0 + sq(TAU * G_TWIST);
  float ph = atan(v.y, v.x) / TAU * arms + x * arms * G_TWIST + spin;
  float fr = fract(ph);
  ph = floor(mod(ph, arms));                                               // (counted round: the last arm meets the first)
  float c = putLift(r - R, R * 0.55, base, candy(ph + palOff, 0.0), 0.75);
  if (c > 0.0) {
    // every arm is a cord that thickens outward (the tighter the twist, the finer it is), and its marks climb it
    float w = 0.5 * TAU * r / (arms * sqrt(t2));
    ribs(c, fr, min(R * 0.14, w));
    corded(c, x * arms * t2 / (TAU * 1.5) - uTime * 0.35 + 0.5 * ph + 1024.0, fr * 2.0 - 1.0, w, 3.0, palOff + 1.0);
    gRib.z = 2.0 * w;
  }
  // the hub is a lamp that burns with the mids; the rim's lamps walk the way the wheel turns
  vec3 hub = candy(palOff + 7.0, 0.0);
  lamp(inlaid(putOrn(r - R * 0.24, R * 0.24, hub, 0.95), v, R * 0.24, palOff + 6.0), hub, r / (R * 0.24), R * 0.24, 0.20 + 0.90 * uAudio.y);
  putBeads(v, R * 1.10, 14.0, R * 0.105, -spin * 2.0, 1.0, palOff + 2.0, (0.30 + 0.90 * X_BEAT) * sign(turn));
}

${SKIN}
${SUN}
// ── mouth and tongue ────────────────────────────────────────────────────────
const float TOOTH_Z = 0.36;                                            // the height the teeth stand at: level with the lips, whatever falls away under them, so the light finds them
vec2 mouthCentre() { return vec2(0.0, -0.47 - 0.07 * E_JAW); }
vec2 mouthRadii()  { return vec2(0.31 * G_MOUTHW, 0.085 + 0.20 * E_JAW); }
float tongueLength() { return 0.06 + 0.60 * E_TONGUE; }
// The line it hangs along: from its root, by way of, to its tip.
void tongueLine(out vec2 A, out vec2 B, out vec2 C) {
  float tl = E_TONGUE, len = tongueLength();
  A = vec2(0.0, mouthCentre().y - 0.62 * mouthRadii().y - 0.05 * (1.0 - tl));
  B = A + vec2(E_SWAY * (0.05 - 0.20 * tl), -len * 0.55);
  C = A + vec2(E_SWAY * 0.30 * tl, -len);
}
// t: 0 at its root … 1 at its tip, and straight on past either end, so that what is drawn along it runs over the round of both.
float sdTongue(vec2 f, out float t, out float rT) {
  vec2 A, B, C;
  tongueLine(A, B, C);
  float d = sdBezier(f, A, B, C, t), len = tongueLength();
  rT = mix(0.120, 0.082, t) * G_MOUTHW * (0.55 + 0.45 * ss(0.0, 0.35, E_TONGUE)) * ss(0.004, 0.06, E_TONGUE);
  if (t <= 0.0) t = dot(f - A, normalize(B - A)) / len;
  else if (t >= 1.0) t = 1.0 + dot(f - C, normalize(C - B)) / len;
  return d - rT;
}
// The same for a fang, a cone, a nose: where along it a point is, straight on past its root and its tip.
float past(float t, vec2 p, vec2 a, vec2 b) { return t > 0.0 && t < 1.0 ? t : dot(p - a, b - a) / dot(b - a, b - a); }

// ── the set-pieces ──────────────────────────────────────────────────────────
// How upright the frame is (0 a broad screen … 1 a tall one): a set-piece takes
// the shape there is room for, and the camera reads the same number.
float upright() { return clamp((1.5 - uRes.x / max(uRes.y, 1.0)) / 0.9, 0.0, 1.0); }

// The ribbon column: two fat candy ribbons twisted round each other, pushed up
// out of the crown from inside the head, tip first, and drawn back the way they
// came. The two are mirror twins (centre lines at x = rho sin th and its
// opposite), so outline and colour are always symmetric about the axis; all
// that tells a left-hand twist from a right-hand one is which ribbon passes in
// front, and that depth is scaled by E_SYM: at 0 the pair lies flat, a chain.
// c: the point, from the column's foot.
const float COL_LOBE = 0.40;                                           // the height of half a turn
const float COL_RATE = 0.62;                                           // half-turns a second that the twist climbs
const float COL_TUBES = 5.0;                                           // candy tubes across a ribbon
const float COL_CELLS = 9.0;                                           // cells of rope along half a turn of it
void ribbonColumn(vec2 c) {
  float H = mix(${fl(COL.wide)}, ${fl(COL.tall)}, upright()) * E_COL * (1.0 + ${fl(COL.climb)} * E_WIND);
  if (c.y < 0.0 || c.y > H || abs(c.x) > 0.75) return;
  float d = H - c.y;                                                   // down from the tip
  float up = c.y / ${fl(COL.tall)};
  // Girth: a point at the tip, a stem at the foot (narrow enough to stay behind
  // the dome), and between them as fat as the bass makes it — at the foot at
  // once and at the tip late, so that a kick rolls up it. A build winds it
  // thin; the drop lets it out (squared: what moves swells into the drop,
  // what only shines may flare at once).
  float girth = pow(min(d / 0.92, 1.0), 0.72) * (0.90 + 0.36 * mix(uAudio.x, E_ROLL, up)) * (1.0 - 0.14 * E_WIND + 0.30 * sq(E_BURST));
  float r = 0.140 * mix(0.50, 1.0, ss(0.0, 0.75, c.y)) * girth;        // a ribbon's radius
  float rho = 0.185 * mix(0.25, 1.0, ss(0.08, 1.0, c.y)) * girth;      // how far its centre swings off the axis
  c.x -= E_SYM * 0.045 * sin(uTime * 0.83 + up * 3.2) * up * up * (0.45 + uAudio.y);   // it sways, as far as symmetry lets it
  if (abs(c.x) > rho + r * 1.8 + 0.22) return;
  float lobe = COL_LOBE / (1.0 + 0.45 * E_WIND);                       // a build twists it tighter
  float th = PI * (d / lobe + uTime * COL_RATE);
  float sn = sin(th), cs = cos(th);
  float lean = rho * (PI / lobe) * cs;                                 // how far aslant the ribbon runs here (its twin leans the other way)
  float cosl = inversesqrt(1.0 + sq(lean));
  float rh = max(r / cosl, 1e-5);                                      // …so its half-width across
  // colour drifts along the column; the tubes of a ribbon read the same from either edge
  float g = d * 1.15 + uTime * COL_RATE * 0.25;
  float gi = floor(g), gf = ss(0.25, 0.75, g - gi);
  float flow = L_FLOW * 2.0 * d;
  // ribbon A and its twin B; then which is in front, which behind
  float dA = c.x - rho * sn, dB = c.x + rho * sn;
  float uA = clamp(dA / rh, -1.0, 1.0), uB = clamp(dB / rh, -1.0, 1.0);
  float sdA = (abs(dA) - rh) * cosl, sdB = (abs(dB) - rh) * cosl;
  float zc = rho * cs * E_SYM;                                         // A's depth; B's is the opposite
  float hA = zc + r * sqrt(1.0 - uA * uA), hB = -zc + r * sqrt(1.0 - uB * uB);
  bool aF = zc >= 0.0;
  float sdF = aF ? sdA : sdB, sdK = aF ? sdB : sdA;
  float hF = aF ? hA : hB, hK = aF ? hB : hA;
  float uF = aF ? uA : uB, uK = aF ? uB : uA;
  float covK = clamp(0.5 - sdK / gPx, 0.0, 1.0);
  float covF = clamp(0.5 - sdF / gPx, 0.0, 1.0);
  // the front ribbon's shadow on the one behind, and a depth test where they run into each other
  float shadow = 0.45 * clamp(abs(zc) / max(0.5 * r, 1e-4), 0.0, 1.0) * exp(-max(sdF, 0.0) / (r * 0.8 + gPx * 1.5)) * (1.0 - covF);
  if (covK > 0.0) covF *= clamp(0.5 + (hF - hK) / (2.5 * gPx), 0.0, 1.0);
  float keep = ss(0.9, 0.35, COL_TUBES * 0.5 * gPx / rh);              // the tubes fade when finer than a pixel
  // Where along its ribbon this is, counted in the cells of the ropes that are wound into it: they ride up with the twist. (It is
  // the length along the ribbon and not the height: a ribbon that runs aslant is the longer for it.)
  float cell = lobe * 1.40 / COL_CELLS;
  float along = COL_CELLS / PI * (th + 0.136 * sin(2.0 * th));
  for (int i = 0; i < 2; i++) {
    float cov = i == 0 ? covK : covF;
    if (cov > 0.0) {
      float uu = i == 0 ? uK : uF;
      float st = (uu * 0.5 + 0.5) * COL_TUBES;
      float m = min(floor(st), COL_TUBES - 1.0);
      float mm = min(m, COL_TUBES - 1.0 - m);
      // (flow: the colours crowd closer along the column, and climb it faster)
      vec3 col = mix(candy(gi + mm * 2.0, flow), candy(gi + 1.0 + mm * 2.0, flow), gf);
      float bm = roundOf((st - m) * 2.0 - 1.0, r / COL_TUBES);
      float dim = (0.56 + 0.44 * sqrt(1.0 - uu * uu)) * (1.0 - 0.40 * (1.0 - bm) * keep);
      if (i == 0) dim *= 1.0 - shadow;
      col *= dim;
      gCol = mix(gCol, col, cov);
      gDim = mix(gDim, dim, cov);
      gH = mix(gH, 0.8 * (i == 0 ? hK : hF) - 0.50 - r * 0.10 * (1.0 - bm) * keep, step(0.5, cov));
      gGl = mix(gGl, 0.92, cov);
      gA = max(gA, cov);
      if (gWorn) {
        // laid by hand, so told by hand: a ribbon's edge and the grooves between its tubes; lacquer
        // that light comes through, each tube's film a little further on than its neighbour's
        gEdge = mix(gEdge, max(1.0 - ss(0.0, 0.5, 1.0 - abs(uu)), 0.62 * (1.0 - bm) * keep), cov);
        gTag = mix(gTag, vec4(0.30 + 0.20 * mm, 0.0, 0.4, 1.0), cov);
      }
      // Every other tube is a rope: lozenges down the middle one, studs of gold along the two at the edges, plain lacquer between them.
      if (cov >= 0.5) { gCraft = 0.0; gRib = vec3(0.0); }
      if (mm != 1.0) {
        float wt = r / COL_TUBES, at = along + uu * rh * lean * cosl * abs(cs) * ((i == 0) == aF ? -1.0 : 1.0) / cell;
        ribs(cov * keep, fract(at), mm > 1.0 ? wt * 0.30 : 0.0);
        corded(cov, at + 512.0, (st - m) * 2.0 - 1.0, wt, cell / wt, mm > 1.0 ? 1.0 : 25.0);
      }
      // highs: glints running along the tubes (brighter in a look that lights lamps)
      float gl = glint(sin(th * 2.0 + m * 2.4 - uTime * 2.0), 16.0) * bm;
      gEo = gEo * (1.0 - cov) + (col * 0.10 + vec3(1.0, 0.95, 0.85) * gl * (0.08 + 0.9 * uAudio.z) * keep * (1.0 + 1.5 * L_EMIS)) * cov * E_COL;
    }
  }
  // a breath of light round it
  gEo += mix(candy(gi + 1.0, 0.0), GLOW, 0.5) * exp(-max(min(sdA, sdB), 0.0) / 0.05) * (0.16 + 0.30 * E_BURST) * E_COL * min(d / 0.92, 1.0) * (1.0 - max(covK, covF));
}

// The bead fountain: strings of pearls thrown up from behind the dome, falling
// past the ears. One launch direction and a spread of speeds, so the arcs nest
// and never cross, and a point's place in the family is closed-form (tau: its
// time of flight; vq: the speed that passes through it): any number of arcs
// costs the same. Painted in the mirrored half-plane, so always symmetric.
// c: the point (x mirrored), from the source.
const float FNT_RATE = 2.1;                                            // pearls a second leaving the source
const float SYRUP_TURN = 0.034;                                        // seconds of flight between two turns of the syrup's twist
void beadFountain(vec2 c) {
  // An upright frame gets a tall plume; a broad one, or two heads side by side,
  // an umbrella; and a mirror line under it opens the plume out.
  float lean = mix(${fl(FNT.wide)}, ${fl(FNT.tall)}, upright() * (1.0 - E_FOLD1) * (1.0 - ${fl(FNT.open)} * E_FOLD2));
  float sn = sin(lean), cs = cos(lean);
  // pressure: the bass lifts the whole fountain, a build drives it harder, the drop bursts it
  float P = sqrt(max(E_FNT, 0.0)) * (1.0 - ${fl(FNT.lift)} * (1.0 - E_ROLL)) * (1.0 + ${fl(FNT.wind)} * E_WIND + 0.08 * sq(E_BURST));
  float D = c.x * cs / sn - c.y;                                       // the drop below the launch line
  if (D <= 1e-5 || P < 1e-3) return;
  const float GR = ${fl(FNT.g)}, V0 = ${fl(FNT.v0)}, DV = ${fl(FNT.dv)}, NS = ${fl(FNT.n)};
  float x2g = c.x * c.x * GR;
  float k = 2.0 * D * sq(P * sn);
  if (x2g > k * sq(V0 + (NS - 0.45) * DV) || x2g < k * sq(V0 - 0.55 * DV)) return;
  float tau = sqrt(2.0 * D / GR);
  float vq = c.x / (sn * tau);
  float a = (vq / P - V0) / DV;                                        // …counted in strings

  // Ribbons of syrup between the strings, each of one colour. (Whatever is too
  // fine to draw, a ribbon's tail or a pearl just leaving the source, backs
  // away into nothing instead of going out.)
  float jr = clamp(floor(a), 0.0, NS - 2.0) + 0.5;
  float vr = (V0 + jr * DV) * P;
  float wy = vr * cs - GR * tau;
  float wr = min(0.012 + 0.03 * tau, 0.030) * ss(2.5, 1.7, tau * GR / (vr * cs)) * ss(0.0, 0.3, E_FNT);
  if (wr > 0.3 * gPx) {
    float fast = sqrt(sq(vr * sn) + wy * wy);
    float across = (vq - vr) * tau * tau * GR * sn / fast;             // from the arc, to first order
    // (syrup: light comes through it; with flow its colour runs out along the arc)
    float cr = tagThin(putFloat(abs(across) - wr + 4.0 * gPx * ss(gPx, 0.3 * gPx, wr), wr, -0.16, candy(jr * 2.0 + 0.5, -L_FLOW * 1.6 * tau), 0.9), 0.6);
    if (cr > 0.0) {
      // it leaves the source twisted, a turn every so often, so where it runs fast its turns are drawn out long
      float v = clamp(across / wr, -1.0, 1.0), at = tau / SYRUP_TURN - uTime * 0.55 + 0.55 * v;
      ribs(cr, fract(at), wr * 0.30);
      // (its marks come out as it slows, and only where it is broad enough on screen to show them: on a thin jet they would glitter)
      corded(cr, at + 512.0, v, wr * ss(0.30, 0.80, tau) * ss(3.5, 6.5, onScreen(wr)), fast * SYRUP_TURN / wr, jr * 2.0 + 40.0);
    }
  }

  // pearls: the nearest one on the nearest string
  float j = clamp(floor(a + 0.5), 0.0, NS - 1.0);
  float vj = (V0 + j * DV) * P;
  float vx = vj * sn, vy = vj * cs;
  vec2 vel = vec2(vx, vy - GR * tau);
  float ts = tau + (vq - vj) * tau * (sn * vel.x + cs * vel.y) / dot(vel, vel);   // the string's nearest moment
  float w = vy - GR * ts;
  float spd = sqrt(vx * vx + w * w);
  // How far along the string that is. A pearl keeps its place in the line, and
  // the line runs out from the source.
  float sA = 0.5 * (vj * vj * (cs + sn * sn * log((1.0 + cs) / sn)) - w * spd - vx * vx * log(max(w + spd, 1e-6) / vx)) / GR;
  float rj = 0.030 + 0.007 * j;
  float pitch = rj * 2.3;
  float run = uTime * FNT_RATE + j * 0.37;
  float n = floor(sA / pitch - run);
  float tc = ts + ((n + 0.5 + run) * pitch - sA) / spd;
  vec2 pc = vec2(vx * tc, (vy - 0.5 * GR * tc) * tc);
  float life = tc * GR / vy;                                           // 1 at the top of the arc, 2 back at launch height
  float room = GR * sn * tc * tc * DV * P / spd;                       // between this string and the next
  // mass: the bass swells the pearls, those at the source first, so a kick runs out along the strings
  float rb = min(rj * (0.76 + 0.26 * mix(uAudio.x, E_ROLL, clamp(life * 0.45, 0.0, 1.0)) + 0.14 * sq(E_BURST)), 0.46 * room)
           * ss(2.7, 2.0, life) * step(0.0, tc);
  if (rb > 0.25 * gPx) {
    // (flow: colour runs out along a string as its pearls fly; every third pearl is a lamp, and the kicks walk them along it)
    vec3 bc = candy(n + j * 3.0, -L_FLOW * 1.2 * life);
    vec2 off = c - pc;
    float dp = length(off);
    float cv = tagBead(putFloat(dp - rb + 4.0 * gPx * ss(gPx, 0.25 * gPx, rb), rb, -0.16, bc, 0.92), n * 1.31 + j * 7.7, rb);
    inlaid(cv, vec2(off.x * w - off.y * vx, off.x * vx + off.y * w) / spd, rb, mod(n, 7.0) + j * 7.0 + 60.0);   // (it lies the way it flies)
    lamp(cv, bc, dp / rb, rb, (0.35 + 0.90 * X_BEAT) * walk(n / 3.0));
    // highs: the pearls glint
    float h = hash11(n * 1.31 + j * 7.7);
    float tw = glint(sin(uTime * (2.0 + 5.0 * h) + h * 40.0), 8.0);
    gEo += (bc * 0.10 + vec3(1.0, 0.96, 0.88) * tw * (0.05 + 0.9 * uAudio.z + 0.6 * E_BURST)) * cv;
  }
}

// ── background ──────────────────────────────────────────────────────────────
const float HZ = -0.60;
// How high the far hills stand at x.
float hills(float x) { return HZ + 0.035 + 0.075 * noise2(vec2(x * 1.9 + G_SEED * 7.0, 1.0)) + 0.025 * noise2(vec2(x * 6.3, 3.0)); }
// q: the point; fx: its x after the head-split fold (whatever must split with
// the heads uses fx and is built mirror-symmetric).
vec3 background(vec2 q, float fx, vec3 skyTop, vec3 skyLow, vec2 sun) {
  float t = clamp((q.y - HZ) / 2.0, 0.0, 1.0);
  vec3 col = mix(skyLow, skyTop, pow(t, 0.65));
  // stars, when the sky is dark enough to carry them
  float dark = ss(0.55, 0.15, dot(skyTop, vec3(0.33)));
  if (dark > 0.01 && q.y > HZ) {
    vec2 g = q * 9.0, c = floor(g);
    float h = hash21(c + G_SEED);
    vec2 o = vec2(hash21(c + 3.1), hash21(c + 7.7)) - 0.5;
    float d = length(fract(g) - 0.5 - o * 0.7);
    float tw = 0.5 + 0.5 * sin(uTime * (1.0 + 4.0 * h) + h * 40.0);
    col += vec3(1.0, 0.92, 0.80) * ss(0.07, 0.0, d) * step(0.72, h) * tw * dark;
  }
  // far hills
  col = mix(col, mix(skyLow, skyTop * 0.8 + vec3(0.10, 0.06, 0.16) * (1.0 - 0.85 * uVoid), 0.62), ss(gPx, -gPx, q.y - hills(q.x)));
  // the plain
  if (q.y < HZ) {
    float d = HZ - q.y;
    float zd = 0.32 / (d + 0.015);
    vec2 gp = vec2(q.x * zd * 2.4, zd);
    vec3 sand = mix(vec3(0.86, 0.60, 0.33), vec3(0.60, 0.38, 0.24), noise2(gp * vec2(2.5, 0.7) + G_SEED));
    sand = mix(sand, candy(0.0) * 0.85, 0.22 * G_WARM);
    sand *= mix(vec3(1.0), skyLow * 1.15, 0.35) * (1.0 - 0.95 * uVoid);
    sand = mix(sand, skyLow, exp(-d * 10.0) * 0.7);
    col = sand;
    if (E_MANDALA > 0.003) {
      // a mandala drawn in light on the ground under the figure
      vec2 mp = vec2(fx * zd * 2.4, zd - 0.95);
      float mr = length(mp);
      float ma = abs(atan(mp.x, mp.y)) / TAU;
      float aa = zd * zd * gPx * 7.0;                               // footprint of a pixel out there
      float k = mr * 5.0 - uTime * 0.20;
      float ln = ss(0.16 + aa * 5.0, 0.05, abs(fract(k) - 0.5));
      vec3 mc = candy(floor(k) + 1.0);
      float zig = abs(fract(ma * 16.0 + 0.5 * floor(mr * 2.5)) - 0.5) * 2.0;
      float web = ss(0.10 + aa * 4.0, 0.03, abs(fract(mr * 2.5) - 0.25 - 0.5 * zig));
      float fade = exp(-mr * 0.30) * ss(0.0, 0.04, d);
      col = mix(col, mc * 1.5 + 0.1, ln * fade * E_MANDALA * 0.9);
      col = mix(col, candy(floor(ma * 16.0) + 4.0) * 1.6, web * fade * E_MANDALA * 0.8);
    }
  }
  // (the sun's own light in the sky round it)
  if (E_RAD > 0.0) { vec2 v = vec2(fx, q.y) - sun; col += GLOW * exp(-dot(v, v) * 3.0) * ss(0.0, 0.50, E_RAD) * 0.55; }
  return col;
}
// (it is worked out last, and only where the figure leaves it to be seen)
vec3 behind(vec2 q, float fx, vec3 skyTop, vec3 skyLow, vec2 sun) {
  if (gA >= 1.0) return vec3(0.0);
  return background(q, fx, skyTop, skyLow, sun);
}

// Where the big features sit: shared by the features themselves and by the
// skin's beads, which shrink away from them instead of being cut by them.
vec2  gDc, gMc, gMr, gEc, gW1, gW2;
float gDr, gRm, gR1, gR2, gNw;

const vec2 NOSE_A = vec2(0.0, 0.16), NOSE_B = vec2(0.0, -0.205);          // its root, between the brows, and its tip
float sdNose(vec2 c, out float t) { return sdFang(c, NOSE_A, NOSE_B, 0.036, 0.086 * gNw, t); }
// The head: an egg whose lower half a face can draw to a point or square off.
float sdHead(vec2 v, vec2 r, out float k) {
  return sdSuper(v, r, 2.0 * exp(G_CHIN * (G_CHIN > 0.0 ? 0.50 : 0.36) * ss(0.0, -0.30, v.y)), k);
}
// c: the point; m: how far the creases are rounded where two features are equally near.
float clearance(vec2 c, float m) {
  c.x = abs(c.x);
  float k, t;
  float d = length(c - gEc) - gRm * 1.14;
  d = smin(d, length(c - gDc) - gDr, m);
  d = smin(d, sdSuper(c - gMc, gMr, 2.6, k) - 0.10, m);
  d = smin(d, min(sdNose(c, t), length(c - vec2(0.074 * gNw, -0.222)) - 0.066 * gNw), m);
  d = smin(d, length(c - gW1) - gR1 * 1.22, m);
  return smin(d, length(c - gW2) - gR2 * 1.22, m);
}
// The living skin (see SKIN): how far out the line through p lies, drawn aside by the whirl round each eye.
float drawnAside(vec2 p, out float arm) {
  arm = E_LIVE > 0.0 ? whirl(p - gEc, gRm, E_WIND) : 0.0;
  return clearance(p, 0.05 * E_LIVE) + E_LIVE * (0.036 - 0.012 * E_WIND + 0.030 * E_BURST) * arm;
}
// The hundred eyes: the wave leaves the third eye, and what looks out has its colour. (Near the axis, where the two halves of
// the face meet, none wakes.)
float woken(vec2 c, float h, float r) {
  float x = abs(c.x);
  return ss(0.0, 0.32, 1.95 * E_EYES - length(vec2(x, c.y) - gDc) - 0.12 * h) * ss(0.6, 1.2, x / r);
}
float wokenHue(float h) { return G_IRIS + 0.29 + 0.08 * h; }
const vec2 SKIN_AT = vec2(0.0, -0.06), SKIN_ST = vec2(1.0, 0.84);          // where the skin's rows of beads have their middle, and how they are drawn out
// Of its beads every second one of every second row may wake: where the nearest of those is (v and the answer as beadRows() counts), and its number.
vec2 skinEye(vec2 v, out float own) {
  float row = max(2.0 * floor(0.5 * length(v) / G_BEAD - 0.25) + 1.0, 1.0), R = (row + 0.5) * G_BEAD;
  float nb = max(floor(PI * R / G_BEAD), 1.0) * 2.0, fl = -E_SPIN * 1.3;
  float id = 2.0 * floor((atan(v.x, v.y) / TAU * nb + fl) * 0.5 + 0.25), a = (id + 0.5 - fl) / nb * TAU;
  own = id * 13.7 + row * 101.3;
  return R * vec2(sin(a), cos(a));
}

vec3 world(vec2 q) {
  float tm = uTime;
  vec3 skyTop, skyLow;
  skyCols(mix(G_SKY, 3.0, uVoid), skyTop, skyLow);

  // folds. The reflection first: a mirror line rising from below.
  float refl = 0.0;
  if (E_FOLD2 > 0.0005) {
    float yL = mix(-3.3, -1.04, E_FOLD2);
    if (q.y < yL) {
      refl = 1.0;
      q.y = 2.0 * yL - q.y;
      q.x += 0.010 * sin(q.y * 46.0 + tm * 1.7) * ss(0.0, 0.5, q.y - yL);
    }
  }
  // …then the split: the face is bilaterally symmetric, so |x| - s parts it
  // into two with no seam.
  float s1 = E_FOLD1 * 0.84;
  vec2 f = q;
  if (s1 > 0.0) f.x = abs(q.x) - s1;
  vec2 fa = vec2(abs(f.x), f.y);

  gDc = vec2(0.0, 0.60); gDr = 0.27 * G_DOME;
  gMc = mouthCentre(); gMr = mouthRadii();
  float eyeA = 0.165 * G_EYE;
  float Rb = 0.36 + eyeA * (1.52 - 0.50 * G_ROUND);                       // the brow's arc: lower over a round eye
  gEc = vec2(0.275 * G_HEADW, 0.07); gRm = eyeA * 1.36;
  gW1 = vec2(0.52 * G_HEADW, 0.47);  gR1 = 0.125 * G_TEMPLE;
  gW2 = vec2(0.50 * G_HEADW, -0.20); gR2 = 0.090 * G_TEMPLE;
  gNw = G_NOSE;
  vec2 Dc = gDc, Mc = gMc, Mr = gMr;
  float Dr = gDr;
  vec2 sun = fa - Dc;
  if (E_LIVE > 0.0) { fa = waves(fa, E_THROAT, 0.012 * E_LIVE * (1.0 + E_BURST)); f = vec2(f.x < 0.0 ? -fa.x : fa.x, fa.y); }

  kitReset();
  ripple(length(fa - Dc));                                                // a kick lands on the third eye, and its ring crosses the face from there
  float bass = uAudio.x, beat = uAudio.w;

  // ── the sun, behind everything (the hills stand before it; but in the void, where there are none, it is seen whole) ──
  if (E_RAD > 0.003) {
    vec2 h = (fa - vec2(0.0, -0.08)) / vec2(0.62 * G_HEADW, 0.74);         // (well inside the head's outline nothing of it can be seen)
    float seen = uVoid < 1.0 ? max(ss(-gPx, gPx, q.y - hills(q.x)), uVoid) : 1.0;
    if (dot(h, h) > 0.55 && seen > 0.0) { sunburst(sun, E_RAD); gA *= seen; gEo *= seen; }
  }

  // ── the ribbon column ──
  if (E_COL > 0.002) ribbonColumn(f - vec2(0.0, ${fl(COL.foot)}));

  // ── crown: two rows of cones round the dome; their reach is the spectrum ──
  // (what is behind the head stands back from it, one thing before the other: the crown, the ears and the collar, what orbits them)
  gB = -0.34;
  {
    vec2 v = fa - Dc;
    float rr = length(v);
    if (rr < Dr + G_SPIKEL * 2.4 + 0.1) {
      for (int k = 0; k < 2; k++) {
        float fk = float(k);
        // How many is a real number: a row is laid out from the mirror axis and
        // creeps in units of one cone, so a changing count fans it in or out.
        float n = max(G_SPIKEN * (k == 0 ? 0.55 : 1.0), 3.0);
        float sec = TAU / n;
        float ro = (E_SPIN * (k == 0 ? -0.5 : 1.3) + fk * 0.5) * sec;
        float idx;
        vec2 sl = polarRep(v, n, ro, idx);
        float ang = idx * sec - ro;                                   // this cone's own bearing
        float win = ss(G_FAN + 0.35, G_FAN - 0.35, abs(ang));         // a crest, or a fan most of the way round
        float sp = spec(abs(ang) / PI * 0.9);
        float L = G_SPIKEL * (k == 0 ? 1.55 : 1.0) * (0.62 + 0.50 * rnd(idx * 1.7 + fk * 9.1))
                * win * (0.72 + 0.85 * sp + 0.12 * beat);
        float r0 = Dr * (0.80 + 0.10 * fk);
        float wid = 0.40 * sec * (r0 + 0.06) * (k == 0 ? 1.0 : 0.9);
        if (L > 0.01) {
          float t;
          float sd = sdFang(sl, vec2(0.0, r0), vec2(0.0, r0 + L), wid, 0.004, t);
          // (flow: bands of colour climb each cone, and chase round the crown from its top)
          float flow = -L_FLOW * (2.6 * t + 1.4 * abs(ang));
          vec3 c = through(6.0, 3.0 - fk, ss(0.05, 0.85, t), flow);
          c = mix(c, vec3(1.0, 0.95, 0.80), ss(0.75, 1.0, t) * 0.35);
          if (k == 0) c *= 0.82;
          float cv = putForm(sd, mix(wid, 0.004, t), c, 0.80);
          if (cv > 0.0) {
            float wt = mix(wid, 0.004, t);
            ribs(cv, fract(t * L / 0.045), wid * 0.10 * (1.0 - t));
            corded(cv, t * L / 0.045, sl.x / wt, wt, 0.045 / wt, fk * 5.0 + mod(idx, 2.0) * 3.0 + 1.0);
            burn(cv, c, t, wid, 0.15 + 1.5 * sp);                      // the tips burn, each with its own band of the spectrum
          }
        }
      }
    }
  }

  // ── the bead fountain: out from behind the dome and over the crown ──
  if (E_FNT > 0.002) beadFountain(fa - Dc);

  // ── horns: out of the temple pinwheels, up, and in at the tips ──
  if (G_HORN > 0.001) {
    float R0 = 0.25 * G_HORN;
    float a0 = 0.45 - 0.5 * PI;
    vec2 hc = gW1 - R0 * vec2(cos(a0), sin(a0));
    float w0 = 0.078 * G_HORN * ss(0.0, 0.3, G_HORN);
    if (length(fa - hc) < R0 + w0 + 0.05) {
      float t;
      float sd = sdArc(fa, hc, a0, 2.25, R0, R0 * 0.70, w0, 0.005, t);
      vec3 c = mix(vec3(1.0, 0.94, 0.82), vec3(0.98, 0.78, 0.50), ss(0.0, 0.6, t));
      c = mix(c, candy(1.0, 0.0) * 0.85, ss(0.60, 1.0, t));
      float cv = putLift(sd, mix(w0, 0.005, t), -0.07, c, 0.9);
      if (cv > 0.0) {
        float wt = mix(w0, 0.005, t);
        ribs(cv, fract(t * 11.0 * G_HORN), w0 * 0.30 * (1.0 - t));
        corded(cv, t * 11.0 * G_HORN, sd / wt + 1.0, wt, 0.044 / wt, 14.0);
      }
    }
  }

  // ── collar: ribbed coils round the jaw ──
  {
    vec2 v = fa - vec2(0.0, -0.26);
    float r = length(v);
    float a = atan(v.x, -v.y);                                        // 0 straight down
    if (r > 0.58 && r < 1.02) {
      for (int k = 2; k >= 0; k--) {
        float fk = float(k);
        float R = 0.685 + 0.092 * fk;
        float span = 2.05 - 0.36 * fk;
        float wT = 0.046 * (1.0 - 0.80 * ss(span - 0.7, span, a));
        float sd = max(abs(r - R) - wT, (a - span) * R);
        float dir = mod(fk, 2.0) < 0.5 ? 1.0 : -1.0;
        float on = (tm * 0.20 + 9.0 * E_RUN) * dir;                      // (how many ribs it has crept on: a skin that lives draws the coils along with it)
        float s = a * R / 0.040 + on;
        float seg = floor(s);
        // (flow: each rib takes one colour from where it lies along the coil, so a rainbow runs down it, coil against coil)
        float flow = dir * L_FLOW * 0.20 * (seg + 0.5 - on);
        vec3 c = mix(candy(fk * 3.0 + 1.0, flow), candy(fk * 3.0 + 4.0, flow), step(0.5, fract(seg * 0.5)));
        c = mix(c, candy(7.0, flow), step(0.86, hash11(seg + fk * 17.0)));
        float cv = putForm(sd, wT, c, 0.7);
        if (cv > 0.0) {
          ribs(cv, fract(s), wT * 0.34);
          corded(cv, s + 64.0, (r - R) / wT, wT, 0.040 / wT, fk * 4.0 + 2.0);
        }
      }
    }
  }

  // ── ears ──
  {
    vec2 v = rot(fa - vec2(0.58 * G_HEADW + 0.09, 0.04), 0.22);
    vec2 er = vec2(0.15, 0.31) * G_EAR;
    if (length(v / er) < 1.5) {
      gB = max(gB, -0.11);                                                 // (the fountain falls past behind them)
      for (int k = 0; k < 3; k++) {
        float fk = float(k);
        float sc = 1.0 - 0.27 * fk;
        vec2 o = vec2(-0.028, -0.035) * fk * G_EAR;
        float kk;
        float sd = sdEll(v - o, er * sc, kk);
        float cv = tagThin(putForm(sd, 0.046 * G_EAR, rich(2.0 + fk * 2.0, 0.0) * (k == 2 ? 0.75 : 1.0), 0.6), 1.0);   // (light comes through an ear)
        if (cv > 0.0 && k < 2) {
          float ea = atan(v.y - o.y, v.x - o.x) / TAU * (26.0 - 8.0 * fk) + 64.0;
          ribs(cv, fract(ea), 0.012 * G_EAR);
          corded(cv, ea, (kk - 0.84) / 0.16, 0.16 * er.x * sc, 1.9, fk * 3.0 + 5.0);
        } else skinned(cv, sd, 0.012, 3.0);
      }
    }
  }

  // ── satellites: eyes that come out from behind the head and orbit it, in front of the crown and the collar ──
  if (E_SAT > 0.01) {
    float ground = gB;
    vec2 v = fa - vec2(0.0, 0.12);
    float idx;
    float n = max(G_SATN, 3.0);
    vec2 sl = polarRep(v, n, tm * 0.16 * TAU / n, idx);                     // the orbit too is counted in satellites
    float h = hash11(idx + G_SEED * 3.0);
    float R = (0.98 + 0.10 * sin(tm * 0.7 + idx * 2.0)) * mix(0.35, 1.0, E_SAT);
    float sz = 0.085 * E_SAT * (0.8 + 0.4 * h);
    vec2 e = sl - vec2(0.0, R);
    if (length(e) < sz * 3.2) {
      // a ray outward and a shorter one inward (one shape, folded about the eye)
      float t;
      float wr = sz * (e.y > 0.0 ? 0.42 : 0.36);
      float sd = sdFang(vec2(e.x, abs(e.y)), vec2(0.0, sz * 0.8), vec2(0.0, sz * (e.y > 0.0 ? 2.3 : 1.9)), wr, 0.003, t);
      float flow = -L_FLOW * 2.0 * t;                                       // (flow: colour runs out along the rays)
      float wt = mix(wr, 0.003, t), cv = putLift(sd, wt, 0.06, mix(candy(6.0, flow), candy(0.0, flow), t), 0.8);
      ribs(cv, fract(t * 5.0), wt * 0.24);
      corded(cv, t * 5.0, e.x / wt, wt, sz * 0.26 / wt, idx + 18.0);
      putLift(length(e) - sz * 1.18, sz * 0.5, 0.10, candy(idx * 3.0 + 1.0, 0.0) * 0.7, 0.6);
      putBeads(e, sz * 1.02, 14.0, sz * 0.13, tm * 0.3, 1.0, idx, 0.5);
      drawEye(e, sz * 0.72, sz * 0.72 * (0.30 + 0.25 * sin(tm * 1.3 + idx * 1.7) + 0.2), vec2(0.0), G_IRIS + 0.17 * idx, 0.5, idx);
    }
    gB = ground;                                                            // (they float: the head does not stand on them)
  }

  // ── head: a dome, skinned in creeping rows of beads ──
  vec2 Hc = vec2(0.0, -0.08);
  vec2 Hr = vec2(0.62 * G_HEADW, 0.74);
  if (length((fa - Hc) / Hr) < 1.6) {
    float hk;
    float sdH = sdHead(fa - Hc, Hr, hk);
    throwShadow(sdH, 0.10, 0.50);                                          // (the head's, on the collar, the ears and the roots of the crown)
    if (sdH < 0.25 * gWide) {
      vec3 skin = mix(deep(3.0, 0.0), deep(2.0, 0.0), 0.5 + 0.5 * sin(fa.y * 5.0 + tm * 0.2)) * 0.40;
      float ch = putDome(sdH, hk, 0.0, 0.42, skin, 0.35);
      if (sdH < 0.0) {
        // Lines of yarn, run round every feature of the face. (Where the living skin draws them out wide, each parts into
        // more: how wide that is, two neighbouring places tell.)
        float d = 0.0, arm = 0.0, steep = 0.0, pitch = 0.024, e = 2.0 * gPx;
        for (int i = 0; i < (E_LIVE > 0.0 ? 3 : 1); i++) {
          float a, x = drawnAside(fa + e * vec2(i == 1 ? 1.0 : 0.0, i == 2 ? 1.0 : 0.0), a);
          if (i == 0) { d = x; arm = a; } else steep += sq(x - d);
        }
        if (E_LIVE > 0.0) {
          pitch /= clamp(sqrt(steep) / e, 0.2, 4.0);
          gDim *= 1.0 + E_LIVE * (0.40 + 0.35 * arm);
          gH += E_LIVE * 0.010 * arm;
        }
        skinned(ch, d - tm * 0.004 - 0.288 * E_RUN, 0.024, 0.0);
        gWork.z = pitch; gCell = 0.5;
        // Beads in creeping rows, and among them those that may wake (every second bead of every second row: an eye lies over
        // its neighbours, as wide as two of them). Each has the room its centre leaves it.
        vec2 id, at[2];
        float own, bd = beadRows((fa - SKIN_AT) * SKIN_ST, G_BEAD, E_SPIN * 1.3, id, at[0]);
        at[1] = skinEye((fa - SKIN_AT) * SKIN_ST, own);
        float gap[2], rim[2], none;
        for (int i = 0; i < (E_EYES > 0.0 ? 2 : 1); i++) {
          at[i] = at[i] / SKIN_ST + SKIN_AT;                               // (its centre on the face)
          gap[i] = clearance(at[i], 0.0);
          rim[i] = -sdHead(vec2(abs(at[i].x), at[i].y) - Hc, Hr, none);
        }
        float rb = G_BEAD * 0.44 * ss(0.0, G_BEAD * 0.9, min(gap[0], rim[0] - G_BEAD * 0.15)) * (1.0 - 0.8 * E_LIVE);   // (they sink into a skin that lives)
        if (rb > G_BEAD * 0.05) {
          // the kick's ring, taken at the bead's centre: a bead swells and turns colour as one
          float wave = gWave, turn = gTurn;
          ripple(length(vec2(abs(at[0].x), at[0].y) - Dc));
          rb *= 1.0 + 0.20 * gWave;
          inlaid(tagBead(putOrn(bd - rb, rb, candy(id.y + floor(id.x * 0.34), 0.0), 0.75), id.x * 13.7 + id.y * 101.3, rb), gBead, rb, id.y * 3.0 + mod(id.x, 2.0));
          gWave = wave; gTurn = turn;
        }
        if (E_EYES > 0.0) {
          float h = hash11(own * 1.9 + 4.0), wake = woken(at[1], h, G_BEAD * 0.9);
          rb = G_BEAD * 0.44 * ss(0.0, G_BEAD * 0.9, min(gap[1], rim[1] - G_BEAD * 0.15));
          // (it keeps inside the head's outline; behind a feature's edge it may well peep out)
          float r = mix(rb, max(rb, min(G_BEAD * (0.70 + 0.28 * h), min(rim[1] - G_BEAD * 0.10, gap[1] + G_BEAD * 0.75))), ss(0.0, 0.5, wake));
          if (wake > 0.0 && r > G_BEAD * 0.05) waking(fa - at[1], r, wake, own, candy(floor(own * 0.171), 0.0), vec2(0.62, 0.40));
        }
      }
    }
  }

  // ── brow flames: a tongue of fire standing on each brow, in the gap between
  // the dome and the temple wheel (as thick and as tall as the gap lets it be) ──
  if (G_BROWF > 0.001) {
    float xi = Dr * 0.96, xo = gW1.x - gR1 * 1.12;
    float w = min(0.066 * G_BROWF, 0.42 * (xo - xi)) * ss(0.0, 0.25, G_BROWF);
    float H = 0.30 * G_BROWF * (1.0 + 0.20 * E_ANGER + 0.25 * beat) * ss(0.0, 0.03, w);
    vec2 p = fa - vec2(0.5 * (xi + xo), gEc.y + Rb - 0.41);
    if (w > 0.001 && abs(p.x) < w + 0.09 && p.y > -0.06 && p.y < H + 0.05) {
      float h = clamp(p.y / max(H, 1e-4), 0.0, 1.0);
      p.x -= (0.030 * sin(h * 5.0 - tm * 2.6) + 0.020) * h;                // it wavers, more toward the tip
      float t;
      float sd = sdFang(p, vec2(0.0, w * 0.8), vec2(0.0, H), w, 0.004, t);
      // (flow: colour climbs the flame; light comes through it; a look that lights lamps turns it up)
      float flow = -L_FLOW * 1.5 * t;
      vec3 c = mix(mix(candy(1.0, flow), candy(0.0, flow), ss(0.0, 0.55, t)), vec3(1.0, 0.95, 0.80), ss(0.45, 1.0, t) * 0.6);
      float wt = mix(w, 0.004, t), cf = tagThin(putLift(sd, wt, 0.30, c, 0.9), 0.6);
      skinned(cf, -sd, 0.016, 2.0);
      gEm += candy(0.0, flow) * cf * (0.20 + 0.75 * t) * (0.7 + 0.5 * E_ANGER) * (1.0 + 0.6 * L_EMIS * small(w));
    }
  }

  // ── temples and cheeks: pinwheels (whichever of the two is nearer; they never touch) ──
  bool up = length(fa - gW1) - gR1 < length(fa - gW2) - gR2;
  wheel(fa - (up ? gW1 : gW2), up ? gR1 : gR2, up ? 9.0 : 7.0, up ? 0.9 : -1.2, up ? 0.0 : 3.0, up ? 0.26 : 0.30);

  // ── mouth ──
  vec2 mv = fa - Mc;
  float mk;
  float sdCav = sdSuper(mv, Mr, 2.6, mk);
  float lw = 0.046;                                                       // the lips' roll
  if (sdCav < 0.24) {
    // lips: a ribbed roll round the opening
    float ma = atan(mv.x, mv.y) / TAU;
    float cv = tagThin(putForm(abs(sdCav - lw) - lw, lw, mix(candy(1.0, 0.0), candy(0.0, 0.0), 0.25), 0.8), 0.35);   // (lacquer, and a little light through it)
    if (cv > 0.0) {
      ribs(cv, fract(ma * 46.0), lw * 0.30);
      corded(cv, ma * 46.0 + 64.0, sdCav / lw - 1.0, lw, 0.80, 21.0);
    }
    // the cavity, and down it the tunnel to the next world
    if (sdCav < gPx) throat(f - E_THROAT, clamp(0.5 - sdCav / gPx, 0.0, 1.0), -sdCav, E_FLOW, E_SYM);
    // Teeth: two rows that face each other, drawn as one folded about the
    // mouth's middle. A row too is laid out from the axis, so how many it has
    // is a real number: the last tooth at either end grows out of the corner.
    float tp = 2.0 * Mr.x * 0.90 / max(G_TOOTHN, 6.0);
    float open = 0.80 + 0.75 * E_JAW;
    float top = step(0.0, mv.y);
    float xi = floor(fa.x / tp);
    float xc = (xi + 0.5) * tp;
    float fade = ss(0.98, 0.86, xc / Mr.x);
    // (the lower canine is the second from the middle; the upper is the third, and is drawn on its own below)
    if (sdCav < 0.10 && fade > 0.0 && top * step(abs(xi - 2.0), 0.5) < 0.5) {
      float yb = Mr.y * pow(max(1.0 - pow(xc / Mr.x, 2.6), 0.0), 1.0 / 2.6) + 0.012;
      float L = mix(0.050, 0.070, top) + mix(0.030, 0.035, top) * rnd(xi * 3.1 + top * 40.0);
      L += 0.050 * (0.5 + 0.5 * G_FANG) * (1.0 - top) * step(abs(xi - 1.0), 0.5);
      L = min(L * open * fade, yb - 0.004);                                // the rows meet; they do not cross
      float ra = tp * mix(0.43, 0.45, top) * fade, rb = tp * 0.06 * fade;
      float t;
      float sd = sdFang(vec2(fa.x, abs(mv.y)), vec2(xc, yb), vec2(xc * 0.985, yb - L), ra, rb, t);
      // (teeth glint as beads do, while they are small)
      float wt = mix(ra, rb, t);
      corded(tagBead(putLift(sd, wt, TOOTH_Z + 0.06 * top, mix(vec3(1.0, 0.94, 0.82), candy(0.0, 0.0), ss(0.45, 1.0, t) * 0.75), 0.9), xi + 50.0 + 20.0 * top, tp),
             t * 4.0, (fa.x - xc) / wt, wt, 0.25 * L / wt, xi + 30.0);
    }
    // The upper canines: as long as the genome makes them and bent like sabres,
    // hanging across their neighbours and the lower lip.
    xc = 2.5 * tp;
    float y0 = Mc.y + Mr.y * pow(max(1.0 - pow(xc / Mr.x, 2.6), 0.0), 1.0 / 2.6) + 0.012;
    float L = (0.070 + 0.035 * rnd(6.2) + 0.085 * G_FANG) * open;
    if (abs(fa.x - xc) < 0.16 && abs(fa.y - y0 + 0.5 * L) < 0.5 * L + 0.08) {
      float hd = clamp((y0 - fa.y) / L, 0.0, 1.3);
      float ra = tp * 0.55, rb = tp * 0.06;
      float t;
      float sd = sdFang(vec2(fa.x - G_FANGC * 0.20 * L * hd * hd, fa.y), vec2(xc, y0), vec2(xc * 0.985, y0 - L), ra, rb, t);
      float wt = mix(ra, rb, t);
      corded(tagBead(putLift(sd, wt, TOOTH_Z + 0.08, mix(vec3(1.0, 0.95, 0.84), candy(0.0, 0.0), ss(0.45, 1.0, t) * 0.75), 0.9), 97.0, tp), t * 6.0, sd / wt + 1.0, wt, 0.167 * L / wt, 33.0);
    }
  }
  // tusks, for the faces that have them
  if (G_TUSK > 0.001) {
    float t;
    float tk = ss(0.0, 0.25, G_TUSK);
    vec2 a0 = vec2(Mr.x * 0.98, Mc.y + 0.01);
    vec2 a1 = a0 + vec2(0.10, 0.30) * G_TUSK;
    float ra = (0.075 * G_TUSK + 0.01) * tk;
    float sd = sdFang(fa, a0, a1, ra, 0.012 * tk, t);
    float cv = putLift(sd, mix(ra, 0.012 * tk, t), 0.40, mix(vec3(1.0, 0.93, 0.80), vec3(0.96, 0.76, 0.50), t), 0.85);
    if (cv > 0.0) {
      float wt = mix(ra, 0.012 * tk, t);
      t = past(t, fa, a0, a1);
      ribs(cv, fract(t * 7.0), 0.006 * tk);
      corded(cv, t * 7.0, sd / wt + 1.0, wt, 0.045 * G_TUSK / wt, 17.0);
    }
  }

  // ── beard: strands of beads let down from under the lip, on a dark woven bib
  // that keeps them apart from the collar behind ──
  if (G_BEARD > 0.001) {
    float d = Mc.y - Mr.y - 2.0 * lw + 0.014 - f.y;                        // how far below the lip at its lowest
    float x = abs(f.x - E_SWAY * 0.20 * sq(max(d, 0.0)));
    float grow = ss(0.0, 0.45, G_BEARD);                                   // it grows out of the middle
    float hw = 0.36 * G_MOUTHW * grow + 1e-4;
    float Lm = G_BEARD * (0.34 + 0.06 * bass);
    if (d > -0.22 && d < Lm * 1.3 + 0.12 && x < hw + 0.10) {
      // (the bib is a crescent round the lower lip, deepest in the middle)
      float e0 = x / hw, deep = Lm * 1.15 + 0.035 * grow, e3 = e0 * e0 * e0;
      float out_ = (sdCav - 2.0 * lw - deep * (1.0 - e3 * e0)) / sqrt(1.0 + sq(4.0 * deep * e3 / hw));
      float cv = putLift(max(out_, 2.0 * lw - 0.012 - sdCav), 0.035, 0.30, candy(3.0, 0.0) * 0.14, 0.25);
      gDim *= 1.0 - 0.62 * cv;
      skinned(cv, -out_, 0.014, 7.0);
      float p = 0.064, pb = 0.047;                                          // strands apart, beads apart
      float ci = floor(x / p + 0.5);
      float xc = ci * p;
      float Ls = Lm * max(1.0 - xc * xc / (hw * hw), 0.0) * (0.78 + 0.44 * rnd(ci * 2.3 + 5.0));
      // (each hangs from the lip where it is, higher the farther out)
      vec2 M2 = Mr + 2.0 * lw;
      float up_ = M2.y * (1.0 - pow(max(1.0 - pow(xc / M2.x, 2.6), 0.0), 1.0 / 2.6));
      up_ *= step(0.004, Ls); d += up_; Ls += up_;
      if (Ls > 0.004 && d < Ls + p) {
        // Each strand has its own colour; its beads run down it, smaller toward
        // the end, and the last of them is a drop.
        bool drop = d > Ls - 0.25 * p;
        float ph = E_FLOW * 1.6 + 0.5 * mod(ci, 2.0);
        float yc = drop ? Ls + 0.25 * p : (floor(d / pb - ph) + 0.5 + ph) * pb;
        float rb = drop ? p * 0.50 * ss(0.0, 0.05, Ls)
                        : pb * mix(0.50, 0.30, clamp(yc / Ls, 0.0, 1.0)) * ss(-0.5 * pb, 0.6 * pb, yc) * ss(Ls, Ls - 1.2 * pb, yc);
        if (rb > 0.002) {
          // (flow: colour runs down a strand as its beads do; the drop at its end is a lamp)
          vec3 bc = candy(drop ? 1.0 : ci * 3.0 + 5.0, drop ? 0.0 : -L_FLOW * 6.0 * yc);
          float dc = length(vec2(x - xc, d - yc));
          float cb = inlaid(tagBead(putOrn(dc - rb, rb, bc, 0.95), ci * 7.3 + (drop ? 0.5 : floor(d / pb - ph)), rb), vec2(x - xc, yc - d), rb, ci + (drop ? 9.0 : 0.0));
          if (drop) lamp(cb, bc, dc / rb, rb, 0.40 + 0.90 * X_BEAT);
        }
      }
    }
  }

  // ── nose ──
  {
    float nw = gNw;
    float t;
    float sd = sdNose(fa, t);
    // (nose and nostrils at heights of their own: they hang over the lip, and would show its edge through themselves)
    float wt = mix(0.036, 0.086 * nw, t), cv = putLift(sd, wt, 0.42, through(6.0, 2.0, t, 0.0), 0.8);
    if (cv > 0.0) {
      t = past(t, fa, NOSE_A, NOSE_B);
      ribs(cv, fract(t * 9.0 - tm * 0.10), 0.012);
      corded(cv, t * 9.0 - tm * 0.10 + 640.0, fa.x / wt, wt, 0.0405 / wt, 8.0);
    }
    vec2 nv = fa - vec2(0.074 * nw, -0.222);
    skinned(putLift(length(nv) - 0.066 * nw, 0.066 * nw, 0.50, candy(1.0, 0.0), 0.85), length(fa - vec2(0.052 * nw, -0.250)), 0.013, 1.0);
    float nk = length((fa - vec2(0.052 * nw, -0.250)) / vec2(0.026, 0.016));
    if (nk < 1.6) {
      float cc = clamp(0.5 - (nk - 1.0) * 0.016 / gPx, 0.0, 1.0);
      gCol = mix(gCol, vec3(0.10, 0.01, 0.05), cc);
      gH -= 0.014 * cc * ss(1.0, 0.3, nk);
      tagBare(cc);
    }
  }

  // ── nose ring: through the septum, swinging with the tongue ──
  if (G_RING > 0.001) {
    float Rr = 0.066 * G_RING;
    float tr = 0.0125 * sqrt(G_RING) * ss(0.0, 0.3, G_RING);                 // (it dwindles before the ring has closed, and leaves no lone bead under the nose)
    vec2 rv = rot(f - vec2(0.0, -0.262), 0.22 * E_SWAY) + vec2(0.0, Rr * 0.84);
    float rl = length(rv);
    if (rl < Rr + tr * 8.0) {
      float sd = abs(rl - Rr) - tr;
      // it goes into the nose: cut where the nose is
      sd = max(sd, 0.080 * gNw - length(f - vec2(0.0, -0.205)));
      sd = max(sd, 0.060 * gNw - length(fa - vec2(0.074 * gNw, -0.222)));
      float cv = putLift(sd, tr, 0.60, mix(candy(6.0, 0.0), vec3(1.0, 0.90, 0.55), 0.5), 1.0);
      if (cv > 0.0) {
        float ra = abs(atan(rv.x, rv.y)) / TAU * 26.0;
        ribs(cv, fract(ra), tr * 0.22);
        corded(cv, ra, (rl - Rr) / tr, tr, TAU * Rr / (26.0 * tr), 29.0);
      }
      // its jewel is a lamp
      vec3 jc = candy(1.0, 0.0);
      float jd = length(rv + vec2(0.0, Rr));
      lamp(tagBead(putOrn(jd - tr * 2.1, tr * 2.1, jc, 1.0), 61.0, tr * 2.1), jc, jd / (tr * 2.1), tr * 2.1, 0.40 + 0.90 * X_BEAT);
    }
  }

  // ── the eyes, each on its mount, and the third eye on its dome ──
  vec2 e = rot(fa - gEc, -(G_EYETILT * (1.0 - 0.7 * G_ROUND) + 0.10 * E_ANGER)), dv = fa - Dc;
  float er = length(e), dr = length(dv);
  if (er < gRm * 2.1) {
    // the mount: a boss ringed with beads (it leans with the head, at a height of its own: the nose may reach under it)
    skinned(putLift(er - gRm, eyeA * 0.36, 0.37 - 0.35 * (fa.x - gEc.x), rich(4.0, 0.0) * 0.50, 0.5), er - tm * 0.004 - 0.144 * E_RUN, 0.012, 2.0);
    // (about every third bead of the rings is a lamp, burning on the beat; the kicks walk them, ring against ring)
    // (the outer one lies across the mount's edge, on a ground of its own: it would show the edge through itself)
    float lit = 0.30 + 0.90 * X_BEAT, ground = gB;
    for (int k = 0; k < 2; k++) {
      bool in_ = k == 0;                                                   // the inner ring, then the outer
      if (!in_) gB = max(gB, 0.37 + 0.30 * eyeA - 0.35 * (fa.x - gEc.x));
      putBeads(e, gRm * (in_ ? 0.80 : 1.03), in_ ? 22.0 : 30.0, gRm * (in_ ? 0.105 : 0.085), (E_SPIN + 2.5 * E_RUN) * (in_ ? 2.0 : -2.6), in_ ? 0.5 : 1.0, in_ ? 5.0 : 1.0, in_ ? lit : -lit);
    }
    gB = ground;
  }
  throwShadow(dr - Dr, 0.07, 0.45);
  if (dr < Dr * 1.3) {
    skinned(putDome(dr - Dr, dr / Dr, 0.46, Dr * 0.70, mix(rich(0.0, 0.0), candy(2.0, 0.0), 0.35) * 0.55, 0.5), Dr - dr + tm * 0.004, 0.016, 5.0);
    // (the rings' lamps burn on the beat, and with the radiance when the sun is up)
    float lit = 0.30 + 0.90 * X_BEAT + 1.2 * E_RAD;
    for (int k = 0; k < 2; k++) {
      bool in_ = k == 1;                                                   // the outer ring, then the inner
      putBeads(dv, Dr * (in_ ? 0.70 : 0.87), in_ ? 20.0 : 26.0, Dr * (in_ ? 0.075 : 0.085), (E_SPIN + 2.5 * E_RUN) * (in_ ? -2.8 : 2.2), in_ ? 2.0 : 1.0, in_ ? 0.0 : 2.0, in_ ? -lit : lit);
    }
  }
  if (min(er - gRm * 2.1, dr - Dr) < 0.0) {
    // Almond … or round, with a smaller iris held high under the brow: a glare.
    // Both eyes look the same way: the left lives in a mirrored frame, so its x is turned back.
    vec2 at = e, gz = E_GAZE * vec2(f.x < 0.0 ? -0.20 : 0.20, 0.12) + vec2(0.0, 0.12 * G_ROUND);
    float a = eyeA * (1.0 - 0.14 * G_ROUND), b = min(0.10 + (0.42 + 0.50 * G_ROUND) * E_EYE, 0.95), ik = mix(0.50, 0.34, G_ROUND);
    float ih = G_IRIS, lit = 0.15 + 0.5 * beat, lid = 2.0;
    if (dr < Dr) {
      // The third eye lies, or stands (the wisdom eye). Between the two it is
      // both at once: two almonds crossed, each drawn where it is the nearer,
      // a four-pointed star that is mirror-symmetric all the way through.
      float a3 = Dr * 0.56;
      b = 0.08 + 0.50 * E_EYE3;
      float aL = a3 * ss(1.0, 0.70, G_EYE3V), aS = a3 * ss(0.15, 0.40, G_EYE3V);
      float kq = (1.0 + b * b) / (2.0 * b);                                // an almond is two arcs of radius a * kq
      bool st = length(vec2(dv.y, dv.x + aS * (kq - b))) - aS * kq < length(vec2(dv.x, abs(dv.y) + aL * (kq - b))) - aL * kq;
      // Lying, it sits on the axis unmirrored, so it can glance sideways with
      // the others without splitting its pupil. Standing, its lids are the
      // mirror pair, so it is drawn mirrored and only looks up and down (the
      // sideways glance has gone before the standing eye begins to open).
      a = max(st ? aS : aL, 1e-4);
      at = st ? dv.yx : vec2(f.x, dv.y);
      gz = E_GAZE * vec2(0.14 * ss(0.15, 0.0, G_EYE3V), 0.10) * a3 / a;
      if (st) gz = gz.yx;
      ik = 0.50; ih += 0.33; lit = 0.2 + 1.6 * E_RAD + 0.4 * beat; lid = 4.0;
    }
    drawEye(at, a, a * b, ik, gz, ih, lit, lid);
  }
  if (er < gRm * 2.1) {
    // brow: a ribbed flame over the eye, lower at the nose when angry. An almond
    // eye never reaches it; on a round one it comes down across the lid.
    vec2 bv = rot(e - vec2(0.0, -0.36), -0.20 * E_ANGER - 0.16 * G_ROUND);
    float br = length(bv);
    float ba = atan(bv.x, bv.y);
    // (its tail lifts off the arc and runs out to a point; toward the nose it thins, and meets the other; the dome lies over it)
    float span = 0.47, lift = br - Rb - 0.055 * G_EYE * ss(0.12, span, ba);
    float bw = 0.044 * G_EYE * (1.0 - 0.6 * ss(0.1, span, -ba)) * sqrt(clamp(1.0 - ba / span, 1e-6, 1.0)) * (1.0 + 0.3 * ss(0.0, 0.2, ba));
    float bs = ba * 9.0 + tm * 0.3;
    float flow = -L_FLOW * 4.0 * ba;                                       // (flow: colour runs out along the brow)
    float cv = putLift(max(max(abs(lift) - bw, (abs(ba) - span) * br), Dr - dr), bw, min(0.46 - 0.30 * (fa.x - gEc.x), 0.49), through(6.0, 2.0, 0.5 + 0.5 * sin(bs * 2.0), flow), 0.75);
    if (cv > 0.0) {
      ribs(cv, fract(bs), bw * 0.30);
      corded(cv, bs + 640.0, lift / bw, bw, Rb / 9.0 / bw, 12.0);
      if (dr > Dr) throwShadow(dr - Dr, 0.07, 0.45);
    }
  }
  // while the sun stands, the eye's own light lies on the beads round it (each keeps its colour, and the gaps stay dark)
  gEm += (0.04 + 1.5 * gCol) * hue(G_IRIS + 0.38) * exp(-dr * dr / (Dr * Dr * 0.5)) * E_RAD * 0.5 * (1.0 - 0.6 * E_EYES) * gA * (1.0 + 0.8 * L_EMIS * small(Dr)) * step(dr, Dr * 1.3);

  // ── tongue ──
  float tongueS = -1.0, tongueR = 0.0;                                      // (how far down it this pixel is, counted in its stripes, and how wide it is there)
  if (E_TONGUE > 0.01) {
    float t, rT;
    float sd = sdTongue(f, t, rT);
    if (sd < 0.1) {
      float len = tongueLength(), s = t * len / 0.050;
      // (wet, and thin enough for light to come through; with flow its colours run down it stripe by stripe)
      float flow = -L_FLOW * 0.45 * floor(s);
      float cv = tagThin(putLift(sd, rT, 0.46, mix(candy(2.0, flow), candy(1.0, flow), step(0.5, fract(s * 0.5))), 0.95), 1.0);
      if (cv > 0.0) {
        ribs(cv, fract(s), rT * 0.16);
        corded(cv, s, sd / rT + 1.0, rT, 0.050 / rT, 25.0);
        float d = sd + rT;
        gH -= cv * rT * 0.22 * exp(-d * d / max(rT * rT * 0.03, 1e-9));      // the crease down the middle
        if (sd < 0.0) { tongueS = s; tongueR = rT; }
      }
    }
  }

  // ── the last of the hundred eyes: on the ring round the dome and round each eye, and one to every three stripes of the tongue ──
  if (E_EYES > 0.0) {
    vec2 l;
    float r, own, wake;
    vec3 col = candy(1.0, 0.0);
    if (tongueS > 0.0) {
      own = 3.0 * floor(tongueS / 3.0) + 1.5;
      float t = own * 0.050 / tongueLength();
      vec2 A, B, C;
      tongueLine(A, B, C);
      vec2 dn = normalize(mix(B - A, C - B, t)), o = f - mix(mix(A, B, t), mix(B, C, t), t);
      l = vec2(dot(o, vec2(-dn.y, dn.x)), -dot(o, dn));
      wake = ss(0.0, 0.32, 1.95 * E_EYES - min(1.10 + 0.02 * own, 1.45)) * ss(0.98, 0.90, t);
      r = tongueR * 0.62 * ss(0.0, 0.5, wake);
    } else {
      bool dome = length(fa - Dc) - 1.10 * Dr < length(fa - gEc) - 1.26 * gRm;
      vec2 at = dome ? Dc : gEc, c;
      float R = dome ? Dr : gRm;
      own = ringBead(fa - at, R * (dome ? 0.87 : 1.03), dome ? 26.0 : 30.0, (E_SPIN + 2.5 * E_RUN) * (dome ? 2.2 : -2.6), c);
      l = fa - at - c;
      wake = woken(at + c, hash11(own * 1.9 + 4.0), R * 0.17) * (dome ? 1.0 : ss(0.60, 0.35, c.y / R));   // (none under the brow)
      r = R * mix(0.085, 0.17, ss(0.0, 0.5, wake));
      col = candy(own + (dome ? 2.0 : 1.0), 0.0);
      // (these lie across the edge of the dome, or of the mount, and would show it through themselves)
      gB = mix(gB, max(gB, dome ? 0.50 : 0.37 + 0.30 * eyeA - 0.35 * (fa.x - gEc.x)), dome ? ss(0.0, 0.5, wake) : 1.0);
    }
    if (wake > 0.0) waking(l, r, wake, own + 7.0, col, vec2(0.62, 0.40));
  }

  // ── a crown of five skulls along the top of the dome ──
  if (G_SKULL > 0.001) {
    vec2 v = fa - Dc;
    float r = length(v), sk = 0.070 * G_SKULL, Rk = Dr * 1.03;              // sk: a skull's radius
    if (abs(r - Rk) < sk * 2.2) {
      float sec = 2.30 * sk / Rk;
      float al = atan(v.x, v.y);
      al -= clamp(floor(al / sec + 0.5), 0.0, 2.0) * sec;                    // the middle one, and two either side
      vec2 u = vec2(sin(al) * r, cos(al) * r - Rk) / sk;                     // the skull's own frame, in its radii
      skull(u, sk, 0.60, clamp(floor(atan(v.x, v.y) / sec + 0.5), 0.0, 2.0) * 3.0 + 1.0, G_IRIS + 0.33, 0.25 + 1.6 * E_RAD + 0.4 * beat, vec2(0.0));
    }
  }

  openEye();
  deepen();
  vec3 bg = behind(q, f.x, skyTop, skyLow, Dc);
  // (what the mirror line shows is a little darker, and cooler, than what stands above it)
  if (refl > 0.5) { vec3 wet = vec3(0.80, 0.78, 0.92); gCol *= wet; gEm = gEm * wet + 0.03 * (1.0 - uVoid); gEo *= wet; bg *= wet; }
  return shade(bg);
}
`;

const mouthCentreY = (jaw) => -0.47 - 0.07 * jaw;     // must match mouthCentre() above

// ── the genome ──────────────────────────────────────────────────────────────
const wrap = (v, n) => v - n * Math.floor(v / n);
/** The difference d on a circle of circumference n, taken the short way round. */
const shortWay = (d, n) => wrap(d + n / 2, n) - n / 2;

// What a face wears on its head comes in four kinds, dealt in a round, so no
// two faces running wear the same: horns, a crown of skulls, both, or neither
// (and then the cones are the whole show).
const HEADGEAR = [
  { horn: [0.85, 1.25], skull: null, fan: [0.85, 1.45], reach: 1.0 },
  { horn: null, skull: [0.85, 1.10], fan: [1.50, 2.30], reach: 1.0 },
  { horn: [0.70, 1.00], skull: [0.75, 0.95], fan: [1.00, 1.90], reach: 0.95 },
  { horn: null, skull: null, fan: [1.70, 2.30], reach: 1.15 },
];

/**
 * Face j of the world `seed`: a pure function of the two. What belongs to the
 * world rather than to a face (its place, where its colours and its traits
 * start out) comes from the world's own draws, so every face of it shares it.
 */
function deal(seed, j, g) {
  g.fill(0);
  const w = rng(seed * 7919 + 13);
  for (let i = 0; i < 8; i++) w();
  g[G.SEED] = w() * 10;
  g[G.WARM] = w();
  const pal0 = Math.floor(w() * 8), palStep = w() < 0.5 ? 3 : 5;
  const iris0 = w(), sky0 = w() * 5.2, start = w();
  const order = [0, 1, 2, 3];
  for (let i = 3; i > 0; i--) { const k = Math.floor(w() * (i + 1)), t = order[i]; order[i] = order[k]; order[k] = t; }

  const r = rng(seed * 7919 + 13 + (j + 1) * 104729);
  for (let i = 0; i < 8; i++) r();
  const R = (lo, hi) => lo + (hi - lo) * r();
  // A trait does not jump about its range from face to face, it walks it: on by
  // a stride of its own each time, give or take a little (the strides are
  // irrational, so no trait falls into a short round, and each starts where
  // the world puts it). Two faces running are then always a good part of the
  // range apart, which is what makes the glide between them worth watching.
  let n = 0;
  const at = (stride) => wrap(start * 7.31 * ++n + j * stride + R(-0.06, 0.06), 1);
  const walk = (lo, hi, stride) => lo + (hi - lo) * at(stride);
  // …and what a face may lack comes and goes the same way: p of the faces have it.
  const some = (p, stride, lo, hi) => { const on = at(stride) < p, v = R(lo, hi); return on ? v : 0; };

  // colour moves on by a stride too: never the same shift or the same iris twice running
  g[G.PAL] = wrap(pal0 + palStep * j + Math.floor(R(0, 2)), 8);
  g[G.IRIS] = wrap(iris0 + 0.382 * j + R(-0.07, 0.07), 1);
  const sky = wrap(sky0 + 0.8 * j + R(-0.2, 0.2), 5.2);
  g[G.SKY] = sky < 2.6 ? sky : 5.2 - sky;          // the day turns, and turns back
  g[G.SEEDA] = g[G.SEEDB] = R(0, 10);

  g[G.SPIKEN] = walk(11, 21, 0.382);
  g[G.SPIKEL] = walk(0.32, 0.50, 0.449);
  g[G.BEAD] = walk(0.040, 0.062, 0.414);
  g[G.EYE] = walk(0.92, 1.18, 0.586);
  g[G.EYETILT] = walk(0.06, 0.30, 0.618);
  g[G.MOUTHW] = walk(0.90, 1.12, 0.464);
  g[G.EAR] = walk(0.80, 1.25, 0.551);
  g[G.NOSE] = walk(0.85, 1.25, 0.382);
  g[G.TOOTHN] = walk(8, 14, 0.449);
  g[G.DOME] = walk(0.90, 1.20, 0.414);
  g[G.TEMPLE] = walk(0.80, 1.25, 0.586);
  g[G.HEADW] = walk(0.92, 1.08, 0.618);
  g[G.SATN] = walk(7, 13, 0.464);
  g[G.FANG] = walk(0.80, 2.10, 0.551);
  g[G.FANGC] = walk(-0.20, 1.00, 0.382);
  g[G.TWIST] = walk(-0.95, 0.95, 0.449);
  g[G.CHIN] = walk(-1, 1, 0.414);
  g[G.TUSK] = some(0.50, 0.618, 0.70, 1.10);
  g[G.RING] = some(0.40, 0.414, 0.85, 1.25);
  // A beard is a lot of beads over the collar's: now and then, and never twice
  // running (its share is under the shortest step its walk can take).
  g[G.BEARD] = some(0.26, 0.382, 0.50, 0.85);
  // round eyes stare; they only glare while the brow still comes down across them
  g[G.ROUND] = at(0.586) < 0.40 ? R(0.40, 0.70) : R(0, 0.20);
  g[G.EYE3V] = at(0.464) < 0.5 ? 0 : 1;

  const gear = HEADGEAR[order[wrap(j, 4)]];
  g[G.HORN] = gear.horn ? R(gear.horn[0], gear.horn[1]) : 0;
  g[G.SKULL] = gear.skull ? R(gear.skull[0], gear.skull[1]) : 0;
  g[G.FAN] = R(gear.fan[0], gear.fan[1]);
  g[G.SPIKEL] *= gear.reach;
  // Brow flames need the gap between the dome and the temple wheels, and a
  // crown that does not reach round behind them: only a face without skulls
  // gets them, and it gives them the room.
  const fl = R(0.75, 1.10);
  if (!gear.skull && r() < 0.5) {
    g[G.BROWF] = fl;
    g[G.TEMPLE] = Math.min(g[G.TEMPLE], 0.92);
    g[G.DOME] = Math.min(g[G.DOME], 1.02);
    g[G.FAN] = Math.min(g[G.FAN], 1.45);
  }
  return g;
}

// How a morph moves between two faces: the face is held, then glides.
const HOLD = 0.4;

/**
 * How far something has come by the phase u that moves only while an envelope
 * (see env()) is up, and as fast as it is: the area under it so far. A clock
 * that stands still, starts, and stops, and still depends on u alone.
 */
export function travelled(u, a, b, c, d) {
  const rise = (p, q) => { const x = clamp((u - p) / (q - p), 0, 1); return (q - p) * x * x * x * (1 - 0.5 * x) + Math.max(u - q, 0); };
  return rise(a, b) - rise(c, d);
}

// ── a life ──────────────────────────────────────────────────────────────────
// A life is a relay of large things, each an envelope over the life's phase u:
// [in from, in to, out from, out to, how far]. One of them is always on its way
// in or out, so no fifth of a life passes in which nothing large changes. None has
// begun when the world wakes (the world seen in a portal wears none), all are
// gone before the mouth opens wide for the dive, and since a world that is held
// on screen plays its life back and forth, each reads as well backwards.
// The lives come in six kinds, dealt in turn:
//
//   0  the sun       the column climbs out of the crown and the sun comes up behind it; satellites
//                    leave the body as the column sinks back; a mandala opens on the ground
//   1  the four      rays; the head parts in two and a mirror line makes four; the fountain plays
//                    over all of them, its arcs meeting at the fold lines as pointed arches
//   2  the lake      a mirror line rises under the head and satellites leave it; the fountain
//                    opens over head and reflection, its arcs closing into rings on the line
//   3  the towers    the head parts in two and a column climbs out of each crown; two suns come
//                    up behind them
//   4  the fountain  the fountain plays over the one head, a tall plume; the sun comes up behind
//                    it and the mandala opens under it; at its height the column stands up
//                    through the spray
//   5  the eyes      the fountain plays, and dries up; the sun comes up in the third eye, and a wave
//                    runs out from there over the whole face: a hundred eyes open in it
//
// Two of them bring the skin to life as well (`live`), when the head stands alone
// and near: the sun once its column has sunk back, the lake before the mirror line
// has come far.
//
// (`away` is when whatever lacks mirror symmetry — the tongue's sway, the
// tunnel's twist, a sideways glance, which ribbon of the column passes in front
// — is put away: it has to be gone before a split begins and may only return
// once the split has closed.)
const LIVES = [
  { col: [0.08, 0.22, 0.34, 0.50, 1], sun: [0.16, 0.36, 0.60, 0.74, 1], sat: [0.30, 0.46, 0.62, 0.76, 1], man: [0.40, 0.55, 0.66, 0.78, 0.7],
    live: [0.42, 0.56, 0.66, 0.78, 1] },
  { sun: [0.06, 0.18, 0.40, 0.56, 0.6], away: [0.10, 0.17, 0.705, 0.78, 1], split: [0.18, 0.32, 0.58, 0.70, 1], refl: [0.24, 0.38, 0.56, 0.68, 1],
    fnt: [0.30, 0.42, 0.50, 0.62, 1], man: [0.18, 0.32, 0.58, 0.70, 1] },
  { refl: [0.10, 0.26, 0.58, 0.72, 1], sat: [0.20, 0.34, 0.60, 0.72, 0.8], sun: [0.20, 0.34, 0.40, 0.56, 0.6], fnt: [0.30, 0.44, 0.52, 0.66, 1],
    man: [0.10, 0.26, 0.58, 0.72, 1], live: [0.06, 0.18, 0.34, 0.48, 1] },
  { away: [0.07, 0.14, 0.705, 0.78, 1], split: [0.14, 0.28, 0.60, 0.72, 1], col: [0.26, 0.40, 0.48, 0.62, 1], sun: [0.36, 0.50, 0.58, 0.70, 0.8],
    man: [0.14, 0.28, 0.60, 0.72, 1] },
  { fnt: [0.08, 0.22, 0.58, 0.72, 1], sun: [0.20, 0.38, 0.60, 0.74, 1], man: [0.34, 0.50, 0.64, 0.78, 0.7], col: [0.40, 0.52, 0.56, 0.66, 1] },
  { fnt: [0.06, 0.18, 0.24, 0.38, 1], sun: [0.28, 0.44, 0.62, 0.76, 1], eyes: [0.36, 0.56, 0.62, 0.78, 1], man: [0.46, 0.60, 0.64, 0.78, 0.7] },
];
/** How far along one of a life's envelopes (w, or none) the phase u is. */
const at = (u, w) => (w ? env(u, w[0], w[1], w[2], w[3]) * w[4] : 0);

export default {
  id: 'deity',
  sky: G.SKY,                  // which of its traits is the hour of its sky (what is lit takes a little of its colour)
  chunk: CHUNK,
  /** Phase of a world's life at which the dive into its portal begins. */
  diveAt: 0.80,
  /** The sun, the four, the lake, the towers, the fountain, the eyes (see LIVES). */
  kinds: LIVES.length,
  /** The figure's visual centre (between the eyes and the mouth) and its radius about it, in world units. */
  anchor: [0, -0.08],
  reach: 1.0,

  /** The face a world wakes with. */
  genome(seed, g) {
    return deal(seed, 0, g);
  },

  /**
   * The face `mu` genomes on from the one the world woke with: face floor(mu),
   * held for a while and then gliding into the next. `mem` keeps the two faces
   * being blended (under its own key: the same object serves whatever world
   * comes next); they are dealt again only when the seed or floor(mu) moves on.
   */
  morph(seed, kind, mu, g, mem) {
    let m = mem.deity;
    if (!m) m = mem.deity = { seed: NaN, j: -1, a: new Float32Array(NP), b: new Float32Array(NP) };
    const j = Math.floor(mu);
    if (m.seed !== seed || m.j !== j) {
      if (m.seed === seed && m.j === j - 1) {
        // the usual step: the face we were gliding toward is the one we now leave
        const t = m.a; m.a = m.b; m.b = t;
      } else deal(seed, j, m.a);
      deal(seed, j + 1, m.b);
      m.seed = seed; m.j = j;
    }
    const a = m.a, b = m.b;
    const x = smooth(HOLD, 1, mu - j);
    for (let i = 0; i < NP; i++) g[i] = a[i] + (b[i] - a[i]) * x;
    // what is circular goes the short way round
    g[G.PAL] = wrap(a[G.PAL] + shortWay(b[G.PAL] - a[G.PAL], 8) * x, 8);
    g[G.IRIS] = wrap(a[G.IRIS] + shortWay(b[G.IRIS] - a[G.IRIS], 1) * x, 1);
    // the two faces' seeds are not blended: the shader cross-fades each element's own two chances
    g[G.SEEDA] = a[G.SEEDA]; g[G.SEEDB] = b[G.SEEDA]; g[G.SEEDM] = x;
    return g;
  },

  /**
   * This frame's envelopes. c: { t, u, kind, piece, bass, kick, swell, build,
   * drop, gazeX, gazeY, wrath } — t the animation clock, u the phase of this
   * world's life (0..1), kind which of the LIVES it leads, piece how much of
   * the life's large things may show (1, but 0 when the world is hurried to
   * its dive).
   */
  events(c, e) {
    const { t, u, bass, kick, piece } = c;
    const life = LIVES[c.kind] || LIVES[0];
    // a world's life: wake → set-piece → open wide → dive
    const wide = smooth(0.72, 0.84, u);
    const jawDrift = 0.30 + 0.16 * Math.sin(t * 0.37) + 0.10 * Math.sin(t * 0.91 + 1.0);
    e[0] = clamp(jawDrift + 0.30 * bass + 0.22 * kick, 0, 1) * (1 - wide) + wide;               // jaw
    const tongueOut = env(u, 0.06, 0.24, 0.66, 0.76);
    e[1] = tongueOut * (0.62 + 0.30 * Math.sin(t * 0.23 + 2.0) + 0.10 * kick);                  // tongue
    // A life hurried to its dive lets go in two movements: a split closes first, and only then does what was
    // put away for it come back (never while the head is parted). `piece` falls as one smooth step; undone to
    // the even run beneath it, each movement gets a smooth step of its own.
    const run = 0.5 - Math.sin(Math.asin(1 - 2 * clamp(piece, 0, 1)) / 3);
    const split = smooth(0.3, 1, run) * at(u, life.split);
    const sym = 1 - Math.max(at(u, life.away) * smooth(0, 0.3, run), smooth(0, 0.03, split));
    e[2] = Math.sin(t * 0.83) * sym;                                                            // tongue sway
    const blink = 1 - Math.pow(Math.max(0, Math.sin(t * 0.61 + 0.3)), 40);
    e[3] = clamp(0.55 + 0.25 * Math.sin(t * 0.29) + 0.35 * kick, 0.05, 1) * blink;               // eyes
    const sunUp = piece * at(u, life.sun);
    e[4] = clamp(0.18 + 0.30 * smooth(0.02, 0.14, u) + 0.9 * sunUp + 0.2 * kick, 0, 1);          // third eye
    e[5] = sunUp * (0.85 + 0.25 * kick);                                                        // radiance
    e[6] = piece * at(u, life.sat);                                                             // satellites
    e[7] = split;                                                                               // the head parts in two
    e[8] = piece * at(u, life.refl);                                                            // the mirror line rises
    e[9] = piece * at(u, life.man);                                                             // mandala
    e[10] = c.gazeX * sym;                                                                      // gaze (a sideways glance is not mirror-symmetric)
    e[11] = c.gazeY;
    e[12] = t * 0.11;                                                                           // ornament creep
    e[13] = sym;
    e[14] = 0;                                                                                  // the portal: the throat
    e[15] = mouthCentreY(e[0]) + 0.012;
    e[16] = t * 0.22;                                                                           // swallow
    e[18] = clamp(0.35 + 0.4 * Math.sin(t * 0.19) + 0.5 * kick + 0.4 * (c.wrath - 1), 0, 1);     // anger
    // the set-pieces, and what of the music they answer
    e[SP.COL] = piece * at(u, life.col);
    e[SP.FNT] = piece * at(u, life.fnt);
    e[SP.ROLL] = c.swell;
    e[SP.WIND] = c.build;
    e[SP.BURST] = c.drop;
    // the skin
    e[SP.EYES] = piece * at(u, life.eyes);
    e[SP.LIVE] = piece * at(u, life.live);
    e[SP.RUN] = life.live ? 5 * travelled(u, ...life.live) : 0;
    return e;
  },

  /**
   * The camera that frames this world given its events: cam = [cx, cy, scale].
   * At rest the head fills the frame. A set-piece is given the room it needs,
   * eased in with its own envelope, so the camera has made way before the
   * thing arrives and is back when it has gone.
   */
  frame(aspect, e, cam) {
    const f1 = e[7], f2 = e[8];
    const e2 = f2 * f2 * (3 - 2 * f2);
    // The plain framing, as the half-height of the frame. Above ground: a head
    // fills it, and two heads side by side need its width. With a reflection:
    // the mirror line in the middle, and head and image above and below.
    const top = 1 / 0.78, deep = 1 / 0.40, line = 1.04;
    const wide = 0.72 + 0.84 * f1 * 1.12;
    const above = Math.max(top, wide / aspect), mirrored = Math.max(above, deep);
    const plain = 1 / (1 / above + (1 / mirrored - 1 / above) * e2);
    // What stands over the head. The column's tip at its full height; the
    // fountain's outermost string at full pressure: how high it rises, and how
    // far out it comes down again.
    const wind = e[SP.WIND], tall = upright(aspect);
    const tip = COL.foot + lerp(COL.wide, COL.tall, tall) * (1 + COL.climb * wind);
    const lean = lerp(FNT.wide, FNT.tall, tall * (1 - f1) * (1 - FNT.open * f2));
    const v = (FNT.v0 + (FNT.n - 1) * FNT.dv) * (1 + FNT.wind * wind);
    const rise = (v * Math.cos(lean)) ** 2 / (2 * FNT.g), reach = v * v * Math.sin(2 * lean) / FNT.g;
    // head-room for whichever stands the taller (both can be up at once) …
    const upC = (tip + 0.15 - top) * e[SP.COL], upF = (DOME_Y + rise + 0.12 - top) * e[SP.FNT];
    const up = Math.sqrt(Math.hypot(upC * upC, upF * upF));
    // … and elbow-room for the fountain where the frame is narrower than its spread
    // (over two heads it is left to run out of the frame: a pattern from edge to edge)
    const side = Math.max(0, reach + 0.10 - 0.72) * (1 - f1) * e[SP.FNT];
    // Above ground the frame grows upward and keeps its lower edge, so its
    // centre climbs by half of what is added; about a mirror line it grows the
    // same both ways.
    const aboveNow = Math.max(top + 0.5 * up, (wide + side) / aspect), mirroredNow = Math.max(aboveNow, deep + up);
    const half = plain + (aboveNow - above) * (1 - e2) + (mirroredNow - mirrored) * e2;
    cam[0] = 0;
    cam[1] = (line * e2 - 0.5 * up * (1 - e2)) / half;
    cam[2] = 1 / half;
    return cam;
  },
};
