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
  float spin = E_SPIN * turn;
  float ph = atan(v.y, v.x) / TAU * arms + log(max(r / R, 1e-3)) * arms * G_TWIST + spin;
  float fr = fract(ph);
  float c = putLift(r - R, R * 0.55, base, candy(floor(ph) + palOff, 0.0), 0.75);
  if (c > 0.0) ribs(c, fr, R * 0.14);
  // the hub is a lamp that burns with the mids; the rim's lamps walk the way the wheel turns
  vec3 hub = candy(palOff + 7.0, 0.0);
  lamp(putOrn(r - R * 0.24, R * 0.24, hub, 0.95), hub, r / (R * 0.24), R * 0.24, 0.20 + 0.90 * uAudio.y);
  putBeads(v, R * 1.10, 14.0, R * 0.105, -spin * 2.0, 1.0, palOff + 2.0, (0.30 + 0.90 * X_BEAT) * sign(turn));
}

// ── tongue ──────────────────────────────────────────────────────────────────
vec2 mouthCentre() { return vec2(0.0, -0.47 - 0.07 * E_JAW); }
vec2 mouthRadii()  { return vec2(0.31 * G_MOUTHW, 0.085 + 0.20 * E_JAW); }
float sdTongue(vec2 f, out float t, out float rT) {
  vec2 Mc = mouthCentre(), Mr = mouthRadii();
  float tl = E_TONGUE;
  vec2 A = vec2(0.0, Mc.y - 0.62 * Mr.y - 0.05 * (1.0 - tl));
  float len = 0.06 + 0.60 * tl;
  vec2 C = A + vec2(E_SWAY * 0.30 * tl, -len);
  vec2 Bz = A + vec2(E_SWAY * (0.05 - 0.20 * tl), -len * 0.55);
  float d = sdBezier(f, A, Bz, C, t);
  rT = mix(0.120, 0.082, t) * G_MOUTHW * (0.55 + 0.45 * ss(0.0, 0.35, tl)) * ss(0.004, 0.06, tl);
  return d - rT;
}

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
  float cosl = inversesqrt(1.0 + sq(rho * (PI / lobe) * cs));          // how far the ribbon runs aslant here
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
  for (int i = 0; i < 2; i++) {
    float cov = i == 0 ? covK : covF;
    if (cov > 0.0) {
      float uu = i == 0 ? uK : uF;
      float st = (uu * 0.5 + 0.5) * COL_TUBES;
      float m = min(floor(st), COL_TUBES - 1.0);
      float mm = min(m, COL_TUBES - 1.0 - m);
      // (flow: the colours crowd closer along the column, and climb it faster)
      vec3 col = mix(candy(gi + mm * 2.0, flow), candy(gi + 1.0 + mm * 2.0, flow), gf);
      float bm = sqrt(max(sin(PI * (st - m)), 0.0));
      col *= (0.56 + 0.44 * sqrt(1.0 - uu * uu)) * (1.0 - 0.40 * (1.0 - bm) * keep);
      if (i == 0) col *= 1.0 - shadow;
      gCol = mix(gCol, col, cov);
      gH = mix(gH, (i == 0 ? hK : hF) - r * 0.10 * (1.0 - bm) * keep, cov);
      gGl = mix(gGl, 0.92, cov);
      gA = max(gA, cov);
      if (gWorn) {
        // laid by hand, so told by hand: a ribbon's edge and the grooves between its tubes; lacquer
        // that light comes through, each tube's film a little further on than its neighbour's
        gEdge = mix(gEdge, max(1.0 - ss(0.0, 0.5, 1.0 - abs(uu)), 0.62 * (1.0 - bm) * keep), cov);
        gTag = mix(gTag, vec4(0.30 + 0.20 * mm, 0.0, 0.4, 1.0), cov);
      }
      // highs: glints running along the tubes (brighter in a look that lights lamps)
      float gl = pow(0.5 + 0.5 * sin(th * 2.0 + m * 2.4 - uTime * 2.0), 16.0) * bm;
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
    float across = abs(vq - vr) * tau * tau * GR * sn / sqrt(sq(vr * sn) + wy * wy);   // from the arc, to first order
    // (syrup: light comes through it; with flow its colour runs out along the arc)
    tagThin(putFloat(across - wr + 4.0 * gPx * ss(gPx, 0.3 * gPx, wr), wr, 0.12, candy(jr * 2.0 + 0.5, -L_FLOW * 1.6 * tau), 0.9), 0.6);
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
    float dp = length(c - pc);
    float cv = tagBead(putFloat(dp - rb + 4.0 * gPx * ss(gPx, 0.25 * gPx, rb), rb, 0.12, bc, 0.92), n * 1.31 + j * 7.7, rb);
    lamp(cv, bc, dp / rb, rb, (0.35 + 0.90 * X_BEAT) * walk(n / 3.0));
    // highs: the pearls glint
    float h = hash11(n * 1.31 + j * 7.7);
    float tw = pow(0.5 + 0.5 * sin(uTime * (2.0 + 5.0 * h) + h * 40.0), 8.0);
    gEo += (bc * 0.10 + vec3(1.0, 0.96, 0.88) * tw * (0.05 + 0.9 * uAudio.z + 0.6 * E_BURST)) * cv;
  }
}

// ── background ──────────────────────────────────────────────────────────────
const float HZ = -0.60;
// q: the point; fx: its x after the head-split fold (whatever must split with
// the heads uses fx and is built mirror-symmetric).
vec3 background(vec2 q, float fx, vec3 skyTop, vec3 skyLow, vec2 sun) {
  float t = clamp((q.y - HZ) / 2.0, 0.0, 1.0);
  vec3 col = mix(skyLow, skyTop, pow(t, 0.65));
  // radiance: beams from behind the third eye, in the palette
  vec2 v = vec2(fx, q.y) - sun;
  float r = length(v);
  if (E_RAD > 0.003) {
    float a = abs(atan(v.x, v.y)) / TAU;
    float n = 18.0;
    float ph = a * n + uTime * 0.03;
    float beam = pow(abs(cos(PI * ph)), 5.0);
    vec3 bc = candy(floor(ph + 0.5) * 3.0);
    float fall = exp(-r * 0.55);
    col = mix(col, bc * 1.25 + 0.15 * (1.0 - uVoid), beam * fall * E_RAD * 0.85);
    // a star of light, counter-turning
    float st = abs(fract(a * 6.0 - uTime * 0.02) - 0.5) * 2.0;
    float ring = abs(r - (0.95 + 0.55 * st)) - 0.012;
    col += candy(4.0) * ss(0.03, 0.0, ring) * E_RAD * 1.3;
    col += GLOW * exp(-r * r * 1.6) * E_RAD * 0.75;
  }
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
  float m = HZ + 0.035 + 0.075 * noise2(vec2(q.x * 1.9 + G_SEED * 7.0, 1.0)) + 0.025 * noise2(vec2(q.x * 6.3, 3.0));
  col = mix(col, mix(skyLow, skyTop * 0.8 + vec3(0.10, 0.06, 0.16) * (1.0 - 0.85 * uVoid), 0.62), ss(gPx, -gPx, q.y - m));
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
  return col;
}

// Where the big features sit: shared by the features themselves and by the
// skin's beads, which shrink away from them instead of being cut by them.
vec2  gDc, gMc, gMr, gEc, gW1, gW2;
float gDr, gRm, gR1, gR2, gNw;

float sdNose(vec2 c, out float t) {
  return sdFang(c, vec2(0.0, 0.16), vec2(0.0, -0.205), 0.036, 0.086 * gNw, t);
}
// The head: an egg whose lower half a face can draw to a point or square off.
float sdHead(vec2 v, vec2 r, out float k) {
  return sdSuper(v, r, 2.0 * exp(G_CHIN * (G_CHIN > 0.0 ? 0.50 : 0.36) * ss(0.0, -0.30, v.y)), k);
}
float clearance(vec2 c) {
  c.x = abs(c.x);
  float k, t;
  float d = length(c - gEc) - gRm * 1.14;
  d = min(d, length(c - gDc) - gDr);
  d = min(d, sdSuper(c - gMc, gMr, 2.6, k) - 0.10);
  d = min(d, sdNose(c, t));
  d = min(d, length(c - vec2(0.074 * gNw, -0.222)) - 0.066 * gNw);
  d = min(d, length(c - gW1) - gR1 * 1.22);
  d = min(d, length(c - gW2) - gR2 * 1.22);
  return d;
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

  vec3 bg = background(q, f.x, skyTop, skyLow, Dc);

  kitReset();
  ripple(length(fa - Dc));                                                // a kick lands on the third eye, and its ring crosses the face from there
  float bass = uAudio.x, beat = uAudio.w;

  // ── the ribbon column, behind everything ──
  if (E_COL > 0.002) ribbonColumn(f - vec2(0.0, ${fl(COL.foot)}));

  // ── crown: two rows of cones round the dome; their reach is the spectrum ──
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
          vec3 c = mix(candy(6.0, flow), candy(0.0, flow), ss(0.0, 0.75, t) * (k == 0 ? 0.9 : 0.55));
          c = mix(c, vec3(1.0, 0.95, 0.80), ss(0.70, 1.0, t) * 0.55);
          if (k == 0) c *= 0.82;
          float cv = putForm(sd, mix(wid, 0.004, t), c, 0.80);
          if (cv > 0.0) {
            ribs(cv, fract(t * L / 0.045), wid * 0.10 * (1.0 - t));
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
      float cv = putLift(sd, mix(w0, 0.005, t), 0.14, c, 0.9);
      if (cv > 0.0) ribs(cv, fract(t * 11.0 * G_HORN), w0 * 0.30 * (1.0 - t));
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
        float s = a * R / 0.040 + tm * 0.20 * dir;
        float seg = floor(s);
        // (flow: each rib takes one colour from where it lies along the coil, so a rainbow runs down it, coil against coil)
        float flow = dir * L_FLOW * 0.20 * (seg + 0.5 - tm * 0.20 * dir);
        vec3 c = mix(candy(fk * 3.0 + 1.0, flow), candy(fk * 3.0 + 4.0, flow), step(0.5, fract(seg * 0.5)));
        c = mix(c, candy(7.0, flow), step(0.86, hash11(seg + fk * 17.0)));
        float cv = putForm(sd, wT, c, 0.7);
        if (cv > 0.0) ribs(cv, fract(s), wT * 0.34);
      }
    }
  }

  // ── ears ──
  {
    vec2 v = rot(fa - vec2(0.58 * G_HEADW + 0.09, 0.04), 0.22);
    vec2 er = vec2(0.15, 0.31) * G_EAR;
    if (length(v / er) < 1.5) {
      for (int k = 0; k < 3; k++) {
        float fk = float(k);
        float sc = 1.0 - 0.27 * fk;
        vec2 o = vec2(-0.028, -0.035) * fk * G_EAR;
        float kk;
        float sd = sdEll(v - o, er * sc, kk);
        float cv = tagThin(putForm(sd, 0.046 * G_EAR, candy(2.0 + fk * 2.0, 0.0) * (k == 2 ? 0.75 : 1.0), 0.6), 1.0);   // (light comes through an ear)
        if (cv > 0.0 && k < 2) ribs(cv, fract(atan(v.y - o.y, v.x - o.x) / TAU * (26.0 - 8.0 * fk)), 0.012 * G_EAR);
      }
    }
  }

  // ── head: a dome, skinned in creeping rows of beads ──
  vec2 Hc = vec2(0.0, -0.08);
  vec2 Hr = vec2(0.62 * G_HEADW, 0.74);
  if (length((fa - Hc) / Hr) < 1.6) {
    float hk;
    float sdH = sdHead(fa - Hc, Hr, hk);
    throwShadow(sdH, 0.10, 0.50);                                          // (the head's, on the collar, the ears and the roots of the crown)
    if (sdH < 0.25 * gWide) {
      vec3 skin = mix(candy(3.0, 0.0), candy(2.0, 0.0), 0.5 + 0.5 * sin(fa.y * 5.0 + tm * 0.2)) * 0.40;
      putDome(sdH, hk, -1.0, 0.42, skin, 0.35);
      if (sdH < 0.0) {
        vec2 id, ctr;
        vec2 org = vec2(0.0, -0.06), st = vec2(1.0, 0.84);
        float bd = beadRows((fa - org) * st, G_BEAD, E_SPIN * 1.3, id, ctr);
        vec2 c = ctr / st + org;                                          // this bead's centre on the face
        float hkc;
        float room = min(clearance(c), -sdHead(vec2(abs(c.x), c.y) - Hc, Hr, hkc) - G_BEAD * 0.15);
        float rb = G_BEAD * 0.44 * ss(0.0, G_BEAD * 0.9, room);
        if (rb > G_BEAD * 0.05) {
          // the kick's ring, taken at the bead's centre: a bead swells and turns colour as one
          float wave = gWave, turn = gTurn;
          ripple(length(vec2(abs(c.x), c.y) - Dc));
          rb *= 1.0 + 0.20 * gWave;
          tagBead(putOrn(bd - rb, rb, candy(id.y + floor(id.x * 0.34), 0.0), 0.75), id.x * 13.7 + id.y * 101.3, rb);
          gWave = wave; gTurn = turn;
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
      float cf = tagThin(putLift(sd, mix(w, 0.004, t), 0.30, c, 0.9), 0.6);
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
    if (cv > 0.0) ribs(cv, fract(ma * 46.0), lw * 0.30);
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
      tagBead(putForm(sd, mix(ra, rb, t), mix(vec3(1.0, 0.94, 0.82), candy(0.0, 0.0), ss(0.45, 1.0, t) * 0.75), 0.9), xi + 50.0 + 20.0 * top, tp);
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
      tagBead(putForm(sd, mix(ra, rb, t), mix(vec3(1.0, 0.95, 0.84), candy(0.0, 0.0), ss(0.45, 1.0, t) * 0.75), 0.9), 97.0, tp);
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
    if (cv > 0.0) ribs(cv, fract(t * 7.0), 0.006 * tk);
  }

  // ── beard: strands of beads let down from under the lip, on a dark bib that
  // keeps them apart from the collar behind ──
  if (G_BEARD > 0.001) {
    float d = Mc.y - Mr.y - 2.0 * lw + 0.014 - f.y;                        // how far below the lip
    float x = abs(f.x - E_SWAY * 0.20 * d * d);
    float grow = ss(0.0, 0.45, G_BEARD);                                   // it grows out of the middle
    float hw = 0.36 * G_MOUTHW * grow + 1e-4;
    float Lm = G_BEARD * (0.34 + 0.06 * bass);
    if (d > -0.05 && d < Lm * 1.3 + 0.12 && x < hw + 0.10) {
      float e0 = x / hw;
      float sl = 2.3 * Lm * e0 / hw;                                        // the outline's slope there
      putLift(max((d - Lm * 1.15 * (1.0 - e0 * e0) - 0.035 * grow) / sqrt(1.0 + sl * sl), -d - 0.01), 0.035, 0.30, candy(3.0, 0.0) * 0.14, 0.25);
      float p = 0.064, pb = 0.047;                                          // strands apart, beads apart
      float ci = floor(x / p + 0.5);
      float xc = ci * p;
      float Ls = Lm * max(1.0 - xc * xc / (hw * hw), 0.0) * (0.78 + 0.44 * rnd(ci * 2.3 + 5.0));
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
          float cb = tagBead(putOrn(dc - rb, rb, bc, 0.95), ci * 7.3 + (drop ? 0.5 : floor(d / pb - ph)), rb);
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
    float cv = putForm(sd, mix(0.036, 0.086 * nw, t), mix(candy(6.0, 0.0), candy(0.0, 0.0), t), 0.8);
    if (cv > 0.0) ribs(cv, fract(t * 9.0 - tm * 0.10), 0.012);
    putForm(length(fa - vec2(0.074 * nw, -0.222)) - 0.066 * nw, 0.066 * nw, candy(1.0, 0.0), 0.85);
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
    float tr = 0.0125 * sqrt(G_RING);
    vec2 rv = rot(f - vec2(0.0, -0.262), 0.22 * E_SWAY) + vec2(0.0, Rr * 0.84);
    float rl = length(rv);
    if (rl < Rr + tr * 8.0) {
      float sd = abs(rl - Rr) - tr;
      // it goes into the nose: cut where the nose is
      sd = max(sd, 0.080 * gNw - length(f - vec2(0.0, -0.205)));
      sd = max(sd, 0.060 * gNw - length(fa - vec2(0.074 * gNw, -0.222)));
      float cv = putLift(sd, tr, 0.60, mix(candy(6.0, 0.0), vec3(1.0, 0.90, 0.55), 0.5), 1.0);
      if (cv > 0.0) ribs(cv, fract(atan(rv.x, rv.y) / TAU * 26.0), tr * 0.22);
      // its jewel is a lamp
      vec3 jc = candy(1.0, 0.0);
      float jd = length(rv + vec2(0.0, Rr));
      lamp(tagBead(putOrn(jd - tr * 2.1, tr * 2.1, jc, 1.0), 61.0, tr * 2.1), jc, jd / (tr * 2.1), tr * 2.1, 0.40 + 0.90 * X_BEAT);
    }
  }

  // ── eyes ──
  float er = length(fa - gEc);
  if (er < gRm * 2.1) {
    float a = eyeA, Rm = gRm;
    vec2 e = rot(fa - gEc, -(G_EYETILT * (1.0 - 0.7 * G_ROUND) + 0.10 * E_ANGER));
    // the mount: a boss ringed with beads
    putForm(er - Rm, a * 0.36, candy(4.0, 0.0) * 0.50, 0.5);
    // (about every third bead of the rings is a lamp, burning on the beat; the kicks walk them, ring against ring)
    float lit = 0.30 + 0.90 * X_BEAT;
    putBeads(e, Rm * 0.80, 22.0, Rm * 0.105, E_SPIN * 2.0, 0.5, 5.0, lit);
    putBeads(e, Rm * 1.03, 30.0, Rm * 0.085, -E_SPIN * 2.6, 1.0, 1.0, -lit);
    // Almond … or round, with a smaller iris held high under the brow: a glare.
    // Both eyes look the same way: the left lives in a mirrored frame, so its x is turned back.
    float ae = a * (1.0 - 0.14 * G_ROUND);
    drawEye(e, ae, ae * min(0.10 + (0.42 + 0.50 * G_ROUND) * E_EYE, 0.95), mix(0.50, 0.34, G_ROUND),
            E_GAZE * vec2(f.x < 0.0 ? -0.20 : 0.20, 0.12) + vec2(0.0, 0.12 * G_ROUND), G_IRIS, 0.15 + 0.5 * beat, 2.0);
    // brow: a ribbed flame over the eye, lower at the nose when angry. An almond
    // eye never reaches it; on a round one it comes down across the lid.
    vec2 bv = rot(e - vec2(0.0, -0.36), -0.20 * E_ANGER - 0.16 * G_ROUND);
    float br = length(bv);
    float ba = atan(bv.x, bv.y);
    float span = 0.44;
    float bw = 0.042 * G_EYE * (1.0 - 0.6 * ss(0.1, span, abs(ba)));
    float bs = ba * 9.0 + tm * 0.3;
    float flow = -L_FLOW * 4.0 * ba;                                       // (flow: colour runs out along the brow)
    float cv = putForm(max(abs(br - Rb) - bw, (abs(ba) - span) * br), bw, mix(candy(6.0, flow), candy(0.0, flow), 0.5 + 0.5 * sin(bs * 2.0)), 0.75);
    if (cv > 0.0) ribs(cv, fract(bs), bw * 0.30);
  }

  // ── tongue ──
  if (E_TONGUE > 0.01) {
    float t, rT;
    float sd = sdTongue(f, t, rT);
    if (sd < 0.1) {
      float len = 0.06 + 0.60 * E_TONGUE;
      float s = t * len / 0.050;
      // (wet, and thin enough for light to come through; with flow its colours run down it stripe by stripe)
      float flow = -L_FLOW * 0.45 * floor(s);
      float cv = tagThin(putLift(sd, rT, 0.46, mix(candy(2.0, flow), candy(1.0, flow), step(0.5, fract(s * 0.5))), 0.95), 1.0);
      if (cv > 0.0) {
        ribs(cv, fract(s), rT * 0.16);
        float d = sd + rT;
        gH -= cv * rT * 0.22 * exp(-d * d / max(rT * rT * 0.03, 1e-9));      // the crease down the middle
      }
    }
  }

  // ── the dome and the third eye ──
  {
    vec2 v = fa - Dc;
    float r = length(v);
    throwShadow(r - Dr, 0.07, 0.45);                                       // (the dome's, on the brow beneath it)
    if (r < Dr * 1.3) {
      putDome(r - Dr, r / Dr, 0.34, Dr * 0.75, mix(candy(0.0, 0.0), candy(2.0, 0.0), 0.35) * 0.55, 0.5);
      // (the rings' lamps burn on the beat, and with the radiance when the sun is up)
      float lit = 0.30 + 0.90 * X_BEAT + 1.2 * E_RAD;
      putBeads(v, Dr * 0.87, 26.0, Dr * 0.085, E_SPIN * 2.2, 1.0, 2.0, lit);
      putBeads(v, Dr * 0.70, 20.0, Dr * 0.075, -E_SPIN * 2.8, 2.0, 0.0, -lit);
      // The third eye lies, or stands (the wisdom eye). Between the two it is
      // both at once: two almonds crossed, each drawn where it is the nearer,
      // a four-pointed star that is mirror-symmetric all the way through.
      float a3 = Dr * 0.56;
      float op = 0.08 + 0.50 * E_EYE3;
      float aL = a3 * ss(1.0, 0.70, G_EYE3V), aS = a3 * ss(0.15, 0.40, G_EYE3V);
      float kq = (1.0 + op * op) / (2.0 * op);                               // an almond is two arcs of radius a * kq
      bool st = length(vec2(v.y, v.x + aS * (kq - op))) - aS * kq < length(vec2(v.x, abs(v.y) + aL * (kq - op))) - aL * kq;
      // Lying, it sits on the axis unmirrored, so it can glance sideways with
      // the others without splitting its pupil. Standing, its lids are the
      // mirror pair, so it is drawn mirrored and only looks up and down (the
      // sideways glance has gone before the standing eye begins to open).
      float ax = st ? aS : aL;
      vec2 gz = E_GAZE * vec2(0.14 * ss(0.15, 0.0, G_EYE3V), 0.10) * a3 / max(ax, 1e-4);
      if (ax > 1e-4) drawEye(st ? v.yx : vec2(f.x, v.y), ax, ax * op, st ? gz.yx : gz, G_IRIS + 0.33, 0.2 + 1.6 * E_RAD + 0.4 * beat, 4.0);
      gEm += hue(G_IRIS + 0.38) * exp(-r * r / (Dr * Dr * 0.9)) * E_RAD * 0.5 * gA * (1.0 + 0.8 * L_EMIS * small(Dr));
    }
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
      vec2 jb = abs(u - vec2(0.0, -0.70)) - vec2(0.34, 0.20);                // cranium and jaw, run together
      float sd = smin(length(u - vec2(0.0, 0.12)) - 1.0, length(max(jb, 0.0)) + min(max(jb.x, jb.y), 0.0) - 0.24, 0.25) * sk;
      float cv = putLift(sd, sk * 0.62, 0.50, vec3(1.0, 0.95, 0.84) * (0.86 + 0.14 * ss(-1.0, 0.0, u.y)), 0.9);
      if (cv > 0.0) {
        // sockets (lit from inside, in the third eye's colour), the nose, the teeth
        float so = length(vec2(abs(u.x) - 0.40, u.y - 0.02)) / 0.29;
        float no = length(vec2(u.x * 1.5, u.y + 0.40)) / 0.17;
        float hole = max(clamp(0.5 - (so - 1.0) * 0.29 * sk / gPx, 0.0, 1.0), clamp(0.5 - (no - 1.0) * 0.17 * sk / gPx, 0.0, 1.0)) * cv;
        gCol = mix(gCol, vec3(0.10, 0.01, 0.05), hole);
        gH -= sk * 0.30 * hole;
        tagBare(hole);
        gEm += hue(G_IRIS + 0.33) * (0.10 + 0.9 * E_RAD) * ss(0.75, 0.0, so) * cv * (1.0 + 0.8 * L_EMIS * small(sk));
        gCol *= 1.0 - 0.55 * cv * ss(-0.62, -0.72, u.y) * ss(0.56, 0.44, abs(u.x)) * ss(0.30, 0.0, abs(fract(u.x / 0.26) - 0.5));
      }
    }
  }

  // ── satellites: eyes that leave the body and orbit it ──
  if (E_SAT > 0.01) {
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
      putLift(sd, mix(wr, 0.003, t), 0.70, mix(candy(6.0, flow), candy(0.0, flow), t), 0.8);
      putLift(length(e) - sz * 1.18, sz * 0.5, 0.74, candy(idx * 3.0 + 1.0, 0.0) * 0.7, 0.6);
      putBeads(e, sz * 1.02, 14.0, sz * 0.13, tm * 0.3, 1.0, idx, 0.5);
      drawEye(e, sz * 0.72, sz * 0.72 * (0.30 + 0.25 * sin(tm * 1.3 + idx * 1.7) + 0.2), vec2(0.0), G_IRIS + 0.17 * idx, 0.5, idx);
    }
  }

  vec3 col = shade(bg, skyTop, skyLow);
  if (refl > 0.5) col = col * vec3(0.80, 0.78, 0.92) + 0.03 * (1.0 - uVoid);
  return col;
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

// ── a life ──────────────────────────────────────────────────────────────────
// A life is a relay of large things, each an envelope over the life's phase u:
// [in from, in to, out from, out to, how far]. One of them is always on its way
// in or out, so no five seconds pass in which nothing large changes. None has
// begun when the world wakes (the world seen in a portal wears none), all are
// gone before the mouth opens wide for the dive, and since a world that is held
// on screen plays its life back and forth, each reads as well backwards.
// The lives come in five kinds, dealt in turn:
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
//
// (`away` is when whatever lacks mirror symmetry — the tongue's sway, the
// tunnel's twist, a sideways glance, which ribbon of the column passes in front
// — is put away: it has to be gone before a split begins and may only return
// once the split has closed.)
const LIVES = [
  { col: [0.08, 0.22, 0.34, 0.50, 1], sun: [0.16, 0.36, 0.60, 0.74, 1], sat: [0.30, 0.46, 0.62, 0.76, 1], man: [0.40, 0.55, 0.66, 0.78, 0.7] },
  { sun: [0.06, 0.18, 0.40, 0.56, 0.6], away: [0.10, 0.17, 0.705, 0.78, 1], split: [0.18, 0.32, 0.58, 0.70, 1], refl: [0.24, 0.38, 0.56, 0.68, 1],
    fnt: [0.30, 0.42, 0.50, 0.62, 1], man: [0.18, 0.32, 0.58, 0.70, 1] },
  { refl: [0.10, 0.26, 0.58, 0.72, 1], sat: [0.20, 0.34, 0.60, 0.72, 0.8], sun: [0.20, 0.34, 0.40, 0.56, 0.6], fnt: [0.30, 0.44, 0.52, 0.66, 1],
    man: [0.10, 0.26, 0.58, 0.72, 1] },
  { away: [0.07, 0.14, 0.705, 0.78, 1], split: [0.14, 0.28, 0.60, 0.72, 1], col: [0.26, 0.40, 0.48, 0.62, 1], sun: [0.36, 0.50, 0.58, 0.70, 0.8],
    man: [0.14, 0.28, 0.60, 0.72, 1] },
  { fnt: [0.08, 0.22, 0.58, 0.72, 1], sun: [0.20, 0.38, 0.60, 0.74, 1], man: [0.34, 0.50, 0.64, 0.78, 0.7], col: [0.40, 0.52, 0.56, 0.66, 1] },
];
/** How far along one of a life's envelopes (w, or none) the phase u is. */
const at = (u, w) => (w ? env(u, w[0], w[1], w[2], w[3]) * w[4] : 0);

export default {
  id: 'deity',
  chunk: CHUNK,
  /** Phase of a world's life at which the dive into its portal begins. */
  diveAt: 0.80,
  /** The sun, the four, the lake, the towers, the fountain (see LIVES). */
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
