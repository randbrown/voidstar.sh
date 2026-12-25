// Guardian — the Evil Eye: one colossal eye is the whole world. Lids of ribbed
// candy over a ball of night glass (or pearl) that is jewelled all over: ropes,
// beads and living eyes, ring on ring, travel out from the iris without end, and
// from time to time three ropes run out over it and wind the rings into a spiral,
// or a spiral back into rings. On it the iris as a mandala — a lotus of petals
// whose reach is the spectrum, pearls, and rows of fibres that roll up out of the
// pupil and down at the limbus — round a pupil that is the portal, its tunnel hung
// with beads and eyes. In every petal of the lotus an eye can open, and the whole
// iris can catch fire. It looks about, blinks, and its rings counter-turn: it is
// not mirror-symmetric and must never be drawn through a fold.

import { NP } from './kit.js';
import { clamp, smooth, env, rng } from './util.js';

const CHUNK = /* glsl */`
#define E_LID     uE[0]      // lids: 0 shut ... 1 drawn right back
#define E_PUPIL   uE[1]      // pupil: 0 a pin ... 1 blown (the dive)
#define E_BLOOM   uE[2]      // petals: 0.5 furled ... 1 full; past 1 when the lotus opens
#define E_GLINT   uE[3]      // glints (highs)
#define E_SWELL   uE[4]      // the bead rings swell (bass, kick)
#define E_RAD     uE[5]      // the aureole behind the eye
#define E_KICK    uE[6]      // the kick: petals leap
#define E_SUN     uE[7]      // the iris alight
#define E_SAT     uE[8]      // small eyes open on an orbit round the big one
#define E_WIND    uE[9]      // tension wound into the iris and the petals
#define E_ARGUS   uE[10]     // the petals open: 0 shut ... 1 an eye looks out of every one of them
#define E_RISE    uE[11]     // the ball's rings travel out from the iris (accumulates)
#define E_SPIN    uE[12]     // creep of every ring (accumulates)
#define E_WHIRL   uE[13]     // the bead rings' swing to and fro
#define E_FLOW    uE[16]     // flow down the pupil's tunnel (accumulates)
#define E_ROLL    uE[20]     // the iris rolls out of the pupil, row after row (accumulates)

#define G_PETN    vec2(uG[1], uG[2])       // petals in the back row, the front row (multiples of 4)
#define G_PETG    vec2(uG[4], uG[5])       // how far out each row is (0 while its count changes)
#define G_PETL    uG[3]                    // petal length
#define G_FIB     uG[6]                    // iris fibres (a multiple of 4)
#define G_FIBG    uG[7]                    // their relief (0 while the count changes)
#define G_BEADN   uG[8]                    // beads round the pupil
#define G_BEADG   uG[9]
#define G_PEARLN  uG[10]                   // pearls on the limbus (a multiple of 4)
#define G_PEARLG  uG[11]
#define G_SCLERA  uG[12]                   // 0 pearl ... 1 night glass
#define G_LONG    uG[13]                   // half length of the lid opening
#define G_OPEN    uG[14]                   // how far the lids stand open
#define G_LASH    uG[15]                   // lashes (0: none)
#define G_MIX     uG[16]                   // how far each paint has gone from its first slot to its second
#define G_RAYN    uG[18]                   // rays in the aureole (a multiple of 4)
#define G_SATN    uG[19]                   // satellites (even)
#define G_SEED    uG[20]
#define G_SKY     uG[22]                   // the sky, when there is one: 0 day ... 1 sunset ... 2 dusk
#define G_IRIS    vec2(uG[23], uG[24])     // palette slots, first and second, of the iris
#define G_BACK    vec2(uG[25], uG[26])     // ... the back petals
#define G_FRONT   vec2(uG[27], uG[28])     // ... the front petals
#define G_ROLL    vec2(uG[29], uG[30])     // ... the first roll of the lids
#define G_COIL    vec2(uG[31], uG[32])     // arms the ball's rings are wound into (0: they are rings): beyond the front ... behind it
#define G_COILAT  uG[33]                   // how far out that front has come (e-folds from the limbus)
#define G_RIM     vec2(uG[34], uG[35])     // palette slots, first and second, of the lids' rim
#define G_ROPE    vec2(uG[36], uG[37])     // ... of the rope round the socket

const float IRIS   = 0.48;                 // iris radius
const vec2  ORBIT  = vec2(2.00, 1.36);     // nothing of the eye reaches beyond here
const vec2  SOCKET = vec2(1.80, 1.17);     // the rope its lids are set in
const vec3  VOIDC  = vec3(0.004, 0.004, 0.016);

// What lies between two paints may be a grey. It goes round that, by the hottest paint of the palette, and is
// pushed out to the full hues. half_: 1 half way ... 0 at either.
vec3 yClear(vec3 c, float half_) {
  float hue_ = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  c = mix(c, uPal[1], 0.8 * half_ * ss(0.55, 0.15, hue_));
  return max(mix(vec3(dot(c, vec3(0.333))), c, 1.0 + 1.2 * half_), 0.0);
}
// Palette slot i. This world paints from fixed slots, so its colours keep their places whatever the time: what moves
// them is told apart, as a turn round the wheel of hues (yBend).
// (yHue: how many slots further on this whole eye paints: 0 for the great one, and each of the small ones has its own)
// A slot that is all but black in some palette is lifted to where its hue shows.
float yHue;
vec3 yPal(float i) { vec3 c = uPal[int(mod(i + yHue + 0.5, 8.0))]; return c * max(0.78 / max(max(c.r, c.g), max(c.b, 0.1)), 1.0); }
// From one paint to another.
vec3 yTurn(vec3 a, vec3 b, float m) { return yClear(mix(a, b, m), 4.0 * m * (1.0 - m)); }
// A paint on its way from one palette slot to another: the face keeps changing, and a colour is never switched.
// The change is a wave that runs over whatever wears the paint. at: when it comes by here (0 first ... 1 last).
vec3 yPaint(vec2 s, float at) { return yTurn(yPal(s.x), yPal(s.y), clamp(G_MIX * 9.0 - 8.0 * at, 0.0, 1.0)); }
// The iris alight: the fire spreads outward from the pupil, and dies back into it. at: how far out this is (0 at
// the pupil ... 1 at the tips of the petals).
float yFire(float at) { return clamp(E_SUN * 3.0 - 2.0 * at, 0.0, 1.0); }
// A colour no brighter than l: the dark of whatever hue the palette has there.
vec3 yDark(vec3 c, float l) { return c * (l / max(dot(c, vec3(0.30, 0.59, 0.11)), l)); }
// A distance for something of radius rad that must vanish, its shadow with it,
// as rad runs to zero: nothing is left to glitter at the size of a pixel.
float ySmall(float sd, float rad) { return sd + 6.0 * gPx * ss(1.6 * gPx, 0.6 * gPx, rad); }

// How far p stands above the arc through the eye's two corners (+-a, 0) that
// peaks at (0, b). Exact for any b: arched, flat (b = 0) or hanging (b < 0).
float yArc(vec2 p, float a, float b) {
  float a2 = a * a, b2 = b * b;
  float h = b * p.y + 0.5 * (a2 - b2);
  return (b * (dot(p, p) - a2) + p.y * (a2 - b2)) / (sqrt(b2 * p.x * p.x + h * h) + 0.5 * (a2 + b2));
}

// One of a row of pointed petals standing side by side. a: the place along the row, in petals; y: how far up
// from its foot, 1 at its tip; w: half its width, l: its height, in the world. Returns the distance to its edge;
// h: 0 on its midrib ... 1 where it meets the next.
float yArch(float a, float y, float w, float l, out float h) {
  h = abs(2.0 * fract(a) - 1.0);
  y = max(y, 0.0);
  return (h + y * y - 1.0) / sqrt(1.0 / (w * w) + 4.0 * y * y / (l * l));
}

// A ring of n beads at radius R from polar coordinates already in hand (an in
// turns): the place from the nearest bead's centre, and which bead it is.
vec2 yRing(float an, float r, float R, float n, float flow, out float idx) {
  n = max(n, 1.0);
  float a = an * n + flow;
  float i = floor(a);
  idx = mod(i, n);
  return vec2((a - i - 0.5) * (TAU * R / n), r - R);
}
// Which of a ring's n beads are lamps: about every third, and the kicks walk
// them round it (dir: which way). A whole number goes round, whatever n is.
float yLamps(float id, float n, float dir) { return walk(dir * id * max(floor(n / 3.0 + 0.5), 1.0) / max(n, 1.0)); }

// A paint as it is in the shade: darker, and deeper with it, a yellow going down through orange (one that only
// darkens is an olive, and an orange a brown).
vec3 yShade(vec3 c, float light) { return mix(c * c * vec3(0.76, 0.52, 0.66), c, light); }

// Where somebody small looks, and how far its eye is open: each about and in its own time.
vec2 yLook(float id) { return vec2(sin(uTime * 0.83 + id * 2.1 + 1.6 * sin(uTime * 0.31 + id)), sin(uTime * 0.61 + id * 4.7)); }
float yWake(float id) { return 1.0 - glint(sin(uTime * (0.42 + 0.38 * hash11(id * 3.1)) + id * 5.3), 70.0); }
// ...but from time to time they all follow the same thing, that nobody else sees, on its way round the picture.
// turned: how far, clockwise, the eye's own up lies from the picture's (less than -9: it minds its own business).
vec2 yFollow(float id, float turned) {
  float a = uTime * 0.9 - turned;
  return mix(yLook(id), vec2(sin(a), cos(a)), ss(0.35, 0.75, sin(uTime * 0.37 + G_SEED)) * step(-9.0, turned));
}
// Whoever looks out from here: its number, how far it is turned, and how far its look wanders (in radii of its iris).
// Eyes are set in looking straight ahead, and world() turns the one uppermost.
vec3 yWho;
void yStare(vec2 l, float r, float hue_, float glow, vec3 who) { gCraft = C_IRIS; gWork = vec4(l / r, r, hue_); gCell = glow; yWho = who; }

// What the parts of the eye have to know of each other (world() sets them).
vec2  yV;                  // the place, from the middle of the pupil (the picture's own up is up)
float yR, yA;              // ... how far out, and its bearing in turns (0 is straight up)
float yP, yW;              // the pupil's radius, the iris' width round it
float yB;                  // the ball's own height here
float yBeat, yHot;         // the kick as light, how bright a fire may be
float yBend;               // how far round the wheel of hues the paint uppermost here is turned (radians: yellow goes to orange, to red, to violet)
vec3  yOwn;                // the paint that is on its way from slot to slot here: of the rope, a lid or a petal, or the one the iris has from far off

// A bead with all a bead wears, on whatever lies here. l: the place from its centre, rb: its radius, id: the
// number that stays with it, own: which inlay it has (less than 0: it is an eye), lit: how bright a lamp it is.
void yBead(vec2 l, float rb, vec3 col, float id, float own, float lit) {
  rb = max(rb * (1.0 + 0.28 * gWave), 1e-5);
  float d = length(l), c = tagBead(putOrn(ySmall(d - rb, rb), rb, col, 0.92), id, rb);
  if (own >= 0.0) inlaid(c, l, rb, own);
  else if (c >= 0.5) yStare(l, 0.61 * rb, 0.10 - 0.2 * own, 0.2, vec3(id, -10.0, 0.52));
  lamp(c, col, d / rb, rb, lit);
}
// A rope. v: how far off its middle line this is, w: half its width, i: its ribs, counted along it, len: how
// long one is. (A rib carries one sign, and a sign is whole if its rib is about as long as half the width of the
// rope, or about as long as the whole of it: in between, the outer studs of three would be cut by its edges.)
void yRope(float v, float w, vec3 col, float i, float len, float own) {
  float c = putForm(ySmall(abs(v) - w, w), max(w, 1e-5), col, 0.8);
  yBend *= 1.0 - c;
  if (c > 0.0) { ribs(c, fract(i), 0.30 * w); corded(c, i, v / w, w, len / w, own); }
}
// The bead and the rope that are nearest to this place on the ball: yDome() and yIris() find them, world() lays them.
vec2  yBl;                 // the bead: this place from its centre
vec3  yBc;                 // ... its paint
vec4  yBx;                 // ... its radius, its number, which inlay it has, how bright a lamp it is
vec3  yRc;                 // the rope: its paint
vec4  yRx;                 // ... how far off its middle line this is, half its width, its ribs counted along it, how long one is
float yRo;                 // ... which pattern it has

// What lies beyond the lids: the void or a sky, a few stars, the aureole's light.
vec3 yBackdrop(vec2 q, vec2 e, float ko) {
  if (ko < 0.86) return VOIDC;                              // behind the eye: never seen
  float m = G_SKY;
  vec3 top = mix(mix(vec3(0.13, 0.35, 0.86), vec3(0.30, 0.27, 0.72), clamp(m, 0.0, 1.0)), vec3(0.22, 0.09, 0.46), clamp(m - 1.0, 0.0, 1.0));
  vec3 low = mix(mix(vec3(0.60, 0.80, 0.98), vec3(1.00, 0.62, 0.40), clamp(m, 0.0, 1.0)), vec3(0.96, 0.44, 0.66), clamp(m - 1.0, 0.0, 1.0));
  vec3 col = mix(mix(low, top, ss(-2.6, 2.6, q.y)), VOIDC, uVoid);
  // stars, when the sky is dark enough to carry them
  float dark = ss(0.55, 0.15, dot(mix(top, VOIDC, uVoid), vec3(0.33)));
  if (dark > 0.01) {
    vec2 g = q * 9.0, c = floor(g);
    float h = hash21(c + G_SEED);
    vec2 o = vec2(hash21(c + 3.1), hash21(c + 7.7)) - 0.5;
    float d = length(fract(g) - 0.5 - o * 0.7);
    float tw = 0.5 + 0.5 * sin(uTime * (1.0 + 4.0 * h) + h * 40.0);
    col += vec3(1.0, 0.92, 0.80) * ss(0.07, 0.0, d) * step(0.72, h) * tw * dark;
  }
  // the aureole's light: beams in the palette from behind the lids, long when it stands at its full
  if (E_RAD > 0.003) {
    float ph = atan(e.x, e.y) / TAU * 24.0 + uTime * 0.02;
    float beam = pow(abs(cos(PI * ph)), 6.0);
    float fall = exp(-max(ko - 0.78, 0.0) * (5.0 - 3.6 * min(E_RAD, 1.0)));
    col = mix(col, candy(floor(ph + 0.5) * 3.0 + 1.0) * 1.25 + 0.15 * (1.0 - uVoid), beam * fall * min(E_RAD, 1.0) * 0.50);
  }
  return col;
}

// ── the dome: the ball of the eye, jewelled ─────────────────────────────────
// Ring on ring round the iris: a rope, a ring of beads, a rope, a ring of living eyes, and
// again the same, each round larger than the one inside it. They travel outward without
// end, turning against each other, and slide under the lids.
const float ROUND = 0.64;                                    // a round is this many e-folds deep
const float ROPE_A = 0.04, ROPE_B = 0.27, ROPE_W = 0.034;    // where its two ropes lie in it, and half their width
void yDome() {
  float lr = log(yR / IRIS);
  // Wound into arms, the rings are a spiral. What winds them is three ropes that run out from the iris side by
  // side: all they come to folds away before them, and unfolds behind them in the other order.
  float fr = lr - G_COILAT, arms = fr < 0.0 ? G_COIL.y : G_COIL.x;
  float lean = arms * ROUND / TAU, cs = inversesqrt(1.0 + lean * lean);
  float u = lr / ROUND - E_RISE + arms * yA, k = floor(u), y = (u - k) * ROUND;
  // the nearest rope
  float rk = 2.0 * k, yc = ROPE_A, rw = ROPE_W * ss(0.05, 0.24, abs(fr)), rcs = cs;
  if (y > 0.5 * (ROPE_A + ROPE_B)) { yc = ROPE_B; rk += 1.0; }
  if (y > 0.5 * (ROPE_B + ROUND + ROPE_A)) { yc = ROUND + ROPE_A; rk += 1.0; }
  float ry = (y - yc) * cs, rwho = mod(rk, 6.0);
  if (abs(fr) < 0.15) {                                      // (one of the three)
    float side = floor(fr / 0.10 + 0.5);
    ry = fr - 0.10 * side; rcs = 1.0; rwho = side == 0.0 ? 0.0 : 5.0;
    rw = side == 0.0 ? 0.052 : 0.030;
  }
  yRx = vec4(ry * yR, rw * yR, (yA + (mod(rk, 2.0) < 0.5 ? 0.05 : -0.05) * E_SPIN) * 96.0 + 640.0, TAU * yR / (96.0 * rcs)); yRo = rwho * 3.0 + 42.0;
  // the ground: scales, each row springing from between those of the row inside it
  const float SROWS = 6.0, SN = 54.0;
  float ru = u * SROWS, rr = floor(ru), sy = ru - rr, sh, sw = PI * yR / SN, sl = ROUND / SROWS * yR, under = 1.0;
  float ssd = yArch(yA * SN + 0.5 * mod(rr, 2.0) + 0.5 * SN, sy, sw, sl, sh);
  if (ssd > 0.0) { under = 1.0 - 0.60 * exp(-ssd / (0.35 * sw)); rr += 1.0; sy -= 1.0; sh = 1.0 - sh; ssd = (sh - 1.0) * sw; }
  float swho = mod(rr, 3.0), st = clamp(-ssd / (0.8 * sw), 0.0, 1.0), sprof = sqrt(st * (2.0 - st));
  // (a rope hides what it lies on: one paint does for both)
  yRc = yPal(abs(ry) < rw + gPx ? (rwho == 3.0 ? 0.0 : rwho == 5.0 ? 1.0 : rwho > 0.5 ? rwho + 1.0 : 0.0) : 2.0 + swho);
  lay(mix(yRc * yRc * 0.55, yRc, ss(-0.2, 1.0, sy)), (0.35 + 0.65 * sprof) * under, 1.0);
  gH += 0.55 * sw * sprof + 0.40 * sw * sy;
  gGl = 0.75;
  ribs(1.0, fract(sy * 2.0 + 4.0), 0.10 * sw);
  // between the ropes: beads, or eyes
  bool bead = y > ROPE_A && y < ROPE_B;
  float kk = k, yy = y;
  if (y < ROPE_A) { yy += ROUND; kk -= 1.0; }
  float who = mod(kk, 3.0), dir = mod(kk * (1.0 + mod(arms, 2.0)), 2.0) < 0.5 ? 1.0 : -1.0;    // (an odd number of arms all creep one way, or they would not close)
  float n = bead ? 40.0 : 14.0, cell = TAU / n;
  float slide = dir * E_SPIN * (bead ? -0.10 : 0.05), a = (yA + slide) * n, j = floor(a);
  float x = (a - j - 0.5) * cell;
  vec2 l = vec2(x, yy - (bead ? 0.5 * (ROPE_A + ROPE_B) : 0.5 * (ROPE_B + ROPE_A + ROUND)) - lean * x);
  float fold = ss(0.05, 0.28, abs(fr - l.y));                // (told at the middle of the thing: it folds as one)
  l = vec2(l.x - lean * l.y, l.y + lean * l.x) * cs * yR;
  j = mod(j, n);
  float id = j + who * 41.0;
  if (!bead && fold > 0.02) {
    float wake = yWake(id), ea = 0.158 * yR * fold;
    vec2 look = yFollow(id, TAU * ((j + 0.5) / n - slide) - lean * (1.0 - 0.28 * lean * lean));      // (the last is an arctangent)
    yWho = vec3(0.0);
    // (the last number picks the paint of its lids, out of eight, and the pattern on them: by tens, all three kinds have eyes in theirs)
    drawEye(l, ea, ea * (0.07 + 0.46 * wake), 0.52, 0.17 * look, who * 0.37 + 0.52, 0.15 + 0.40 * X_BEAT, who * 10.0 + 1.0);
    if (gGl == 1.0) {                                        // (their whites shine, for they lie in the shade of the lids; asleep, there is only a dark seam)
      wake = ss(0.05, 0.40, wake);
      gCol *= 1.35 * wake; gDim *= wake;
      if (wake < 0.5) gCraft = 0.0;
    }
  }
  // (a small bead above and below where two eyes meet)
  if (!bead) {
    j += step(0.0, l.x);
    l -= vec2(l.x < 0.0 ? -0.5 : 0.5, l.y < 0.0 ? -0.108 : 0.108) * vec2(cell / cs, 1.0) * yR;
    fold = ss(0.05, 0.28, abs(fr - (l.y - lean * l.x) * cs / yR));
    j = mod(j, n);
  }
  float odd = mod(j, 2.0);
  yBl = l; yBc = who < 0.5 ? mix(uPal[4], uPal[6], odd) : who < 1.5 ? mix(uPal[1], uPal[7], odd) : mix(uPal[5], uPal[0], odd);
  yBx = vec4((bead ? 0.066 : 0.038) * yR * fold, (j + who * 41.0) * 3.7, who * 5.0 + odd + 3.0, bead ? (0.25 + 0.80 * X_BEAT) * yLamps(j, n, dir) : 0.0);
}

// ── the lotus: two rows of petals round the iris, their reach the spectrum ──
// They are measured first and painted later: whatever lies wholly under a petal need not be painted at all.
// The same two rows, small, stand round the socket.
const float CROWN = 48.0;  // petals in either row there
vec4 yBackP, yFrontP;      // the petal of each row that is here: this place in its frame, half its length, half its width
vec4 yBackS, yFrontS;      // ... how far out along it this is, which one it is, its band of the spectrum, the distance to its edge
float yBear;               // ... the bearing of the one in the back row
// way: 0, or, for the petals that stand round the socket (yR: how far out from its rope), how far it is round it to a radian.
void yPetals(float way) {
  bool crown = way > 0.0;
  float reach = G_PETL * (0.42 + 0.58 * E_BLOOM), r0 = crown ? -0.045 : IRIS * 0.95;
  if (yR > IRIS + 2.0 * reach + 0.30) return;
  for (int k = 0; k < 2; k++) {
    float fk = float(k), n = crown ? CROWN : max(k == 0 ? G_PETN.x : G_PETN.y, 4.0), gain = k == 0 ? G_PETG.x : (0.60 - 0.16 * E_ARGUS) * G_PETG.y;
    float ro = (crown ? 0.0 : E_SPIN * (0.030 - 0.075 * fk)) + 0.5 * fk / n;
    float a = (yA + ro) * n, idx = floor(a + 0.5), bear = (idx / n - ro) * TAU;                  // (bear: its bearing)
    a = (a - idx) * TAU / n; idx = mod(idx, n);
    // bass on the diagonals, air on the axes: four arms that pump with the kick
    float sp = spec(0.92 * abs(cos(2.0 * bear))), live = 1.0;
    if (E_WIND + E_SUN > 0.0) live += 0.05 * E_WIND * sin(uTime * 29.0 + idx * 2.4) + 0.10 * E_SUN * sin(uTime * 7.0 + idx * 1.9);
    float L = crown ? (0.235 - 0.055 * fk) * (0.80 + 0.20 * sp) : reach * gain * (0.60 + 1.05 * sp + 0.20 * E_KICK) * live;
    if (L < 0.004 || yR > r0 + L + 0.30) continue;              // beyond its reach, and its shadow's
    vec2 sl = crown ? vec2(a * way, yR) : vec2(a - a * a * a / 6.0, 1.0 - 0.5 * a * a) * yR;      // this petal's frame, y outward
    float hl = 0.5 * L, hw = min((crown ? way : r0 + hl) * 2.75 / n, hl * 0.66);
    float t = clamp((sl.y - r0) / L, 0.0, 1.0);
    vec2 pc = sl - vec2(1.1 * hw * E_WIND * t * t, r0 + hl);    // wound up, the petals lean like a pinwheel; alight, they sway
    if (E_SUN > 0.0) pc.x -= 0.55 * hw * E_SUN * t * sin(5.0 * t - uTime * 2.6 + idx * 1.9);
    float Rq = (hl * hl + hw * hw) / (2.0 * hw);                // a lens: two arcs, tip to tip...
    float og = 1.0 - 0.46 * t * t;                              // ...drawn in toward the tip: a lotus point
    vec4 s = vec4(t, idx, sp, ySmall((length(vec2(abs(pc.x) / og + Rq - hw, pc.y)) - Rq) * og, hw));
    if (k == 0) { yBackP = vec4(pc, hl, hw); yBackS = s; yBear = bear; } else { yFrontP = vec4(pc, hl, hw); yFrontS = s; }
  }
}
void yLotus() {
  for (int k = yFrontS.w < -gPx ? 1 : 0; k < 2; k++) {
    vec4 p = k == 0 ? yBackP : yFrontP, s = k == 0 ? yBackS : yFrontS;
    vec2 pc = p.xy;
    float sd = s.w, hl = p.z, hw = p.w, L = 2.0 * hl, t = s.x, idx = s.y, sp = s.z, fk = float(k);
    if (sd > 0.30) continue;
    throwShadow(sd, 0.05, 0.5);
    // the back row lies on the ball, the front row over it at a height of its own
    // (deep at its root and bright at its tip; light comes through it)
    vec3 pcol = vec3(0.0);
    float fire = yFire(0.5 + 0.5 * t);
    if (sd < gPx) {
      pcol = mix(yShade(yOwn, ss(-0.3, 0.4, t)), uPal[6], ss(0.70, 1.0, t) * 0.70);
      pcol = yTurn(pcol, mix(uPal[6], uPal[1], t), 0.85 * fire);     // alight, they are flames
    }
    float cv = tagThin(putLift(sd, hw * 0.70, yB + 0.075 + 0.060 * fk, pcol, 0.62), 0.8);
    if (cv <= 0.0) continue;
    gEm *= 1.0 - cv;
    tagFilm(cv, 0.6);
    yBend = mix(yBend, 1.15 * (1.0 - fire) * ss(0.75, 0.0, t), cv);
    // a wire along its edge, and inside that its fine work: the front row ribbed straight across, the back row
    // like a leaf, its ribs rising from a midrib of gold
    float wire = 0.055 * hw, wide = max(hw * (1.0 - 0.46 * t * t) * (1.0 - pc.y * pc.y / (hl * hl)), 1e-4), x = abs(pc.x), leaf = 1.0 - fk;
    bool hem = -sd < 2.2 * wire;
    if (!hem) {
      float i = (t * L - 0.7 * x * leaf) / 0.045 + 64.0;
      wide *= 1.0 - 0.5 * leaf;
      ribs(cv, fract(i), 0.013);
      corded(cv, i, k == 0 ? x / wide - 1.0 : pc.x / wide, wide, 0.045 / wide, 4.0 - 3.0 * leaf);
    }
    if (hem || k == 0) gild(stroke(hem ? -sd - 1.4 * wire : x, 0.6 * wire, gPx) * ss(1.0, 2.5, wire / gPx) * cv, 0.6 * wire);
    gH += cv * hw * 0.16 * (1.0 - exp(-x * x / (hw * hw * 0.02 + 3.0 * gPx * gPx)));
    gEm += pcol * cv * fire * yHot * (0.12 + 0.44 * t + 1.6 * (1.0 - fire));
    burn(cv, pcol, t, hw, 0.08 + 0.80 * sp);
    // It opens down its middle like a pod, and an eye looks out: each in its own time.
    if (k == 0 && E_ARGUS > 0.0) {
      float g = clamp(E_ARGUS * 1.6 - 0.6 * hash11(idx * 3.3 + G_SEED), 0.0, 1.0), id = idx + 60.0;
      float la = 0.74 * hl * ss(0.0, 0.5, g), top = min(0.74 * hw, 0.6 * la), lb = top * ss(0.2, 1.0, g) * yWake(id);
      vec2 l = vec2(pc.x, pc.y - 0.10 * hl);
      float m = l.y / max(la, 1e-4), d = (abs(l.x) - lb * (1.0 - m * m)) * 0.85;
      if (lb > 0.6 * gPx && abs(m) < 1.2) {
        float in_ = within(d, gPx) * cv, ri = 0.78 * top;
        lay(mix(vec3(1.35, 1.30, 1.22), vec3(1.25, 0.70, 0.72), m * m), 0.62 + 0.38 * ss(0.0, 0.5 * lb + gPx, -d), in_);
        tagBare(in_);
        gH += 0.5 * lb * in_ * ss(0.0, -lb, d);
        gGl = mix(gGl, 1.0, in_);
        gild(stroke(d, 0.05 * hw, gPx) * cv * step(abs(m), 1.08), 0.05 * hw);
        if (in_ > 0.5) yStare(l, ri, 0.10 + 0.37 * mod(idx, 3.0), 0.2 + 0.5 * X_BEAT, vec3(id, yBear, 0.25));
      }
    }
  }
}

// ── the iris ────────────────────────────────────────────────────────────────
// It is the back of a ring that never stops rolling: rows of narrow petals come up out of the pupil, ride over
// its crest and go down at the limbus, each springing from between two in the row inside it.
void yIris() {
  yBl = vec2(0.0); yBx = yRx = vec4(0.0);                    // (none yet: 0, for however small it were, a dive would reach a pixel that is smaller)
  float ci = cover(yR - IRIS, 0.04);
  if (ci <= 0.0) return;
  float x = yR / IRIS, f = clamp((yR - yP) / yW, 0.0, 1.0);
  gB = mix(gB, yB + IRIS * 0.24 * sqrt(max(1.0 - x * x, 0.0)), ci);
  const float ROWS = 4.0;
  float roll = acos(1.0 - 2.0 * f) / PI * ROWS - E_ROLL, k = floor(roll), y = roll - k;
  float n = 0.5 * G_FIB;
  // (tension winds them into a spiral; while their count changes they have run together into plain rings)
  float lag = 0.5 * mod(k, 2.0) + 1.6 * E_WIND * (1.0 - f) * (1.0 - f), a = yA * n + 0.5 * n + lag;
  float side = 2.0 * fract(a) - 1.0, h = abs(side);
  float l = PI * yW * sqrt(max(f * (1.0 - f), 0.002)) / ROWS, w = mix(0.4 * l, PI * yR / n, G_FIBG), under = 1.0;
  float sd = yArch(0.5 + 0.5 * G_FIBG * h, y, w, l, h);
  // this place is on that petal, or beside it at the foot of one in the next row out
  if (sd > 0.0) { under = 1.0 - 0.60 * exp(-sd / (0.35 * w)); k += 1.0; y -= 1.0; h = G_FIBG - h; sd = (h - 1.0) * w; }
  // the rows by turns in the paint of the iris, a deep one, the paint across the palette, and a deep one again:
  // light rings and dark ones, leaving the pupil without end (a change of paint runs round them both ways, and a little outward)
  float who = mod(k, 4.0), up = clamp(y, 0.0, 1.0), at = 1.30 * abs(yA) + 0.35 * clamp((k + 0.5 + E_ROLL) / ROWS, 0.0, 1.0);
  vec3 c = yPaint(who == 1.0 ? vec2(2.0) : who == 3.0 ? vec2(3.0) : G_IRIS + 2.0 * who, at);
  c = mix(c, yOwn * 1.6, 0.85 * ss(24.0, 13.0, yW / gPx));         // (rows only a few pixels wide would run together into a grey: from far off it has the one paint)
  vec3 glow = c;
  c = mix(yShade(c, ss(-0.3, 0.6, y)), uPal[6], 0.35 * ss(0.5, 1.0, up) * ss(0.7, 0.0, h));
  c = yShade(c, mix(1.0, 0.35, ss(0.76, 1.0, f)));
  // (alight, it is a sun, every petal of it a flame with a bright heart)
  float fire = yFire(0.5 * f);
  vec3 sun = mix(mix(uPal[6], uPal[0], ss(0.0, 0.6, f)), uPal[1], ss(0.5, 1.0, f));
  if (fire > 0.0) c = yTurn(c, sun * 0.8, 0.85 * fire);
  float t = clamp(-sd / (0.8 * w), 0.0, 1.0), prof = sqrt(t * (2.0 - t));
  lay(yShade(c, 0.40 + 0.60 * prof), (0.62 + 0.38 * prof) * under, ci);
  gH = mix(gH, gB + 0.55 * w * prof + 0.40 * w * y, ci);
  gGl = mix(gGl, 0.72, ci);
  tagBare(ci); tagFilm(ci, 0.35);
  if (gWorn) gEdge = max(gEdge, ci * (1.0 - ss(0.0, 0.5, t)));
  // their fine work lies across a petal, or, where they are rings, along the ring: the one closes up before the other opens
  // (and a ring has as many signs whatever the count of the fibres is, for that changes while they lie open)
  ribs(ci, fract(y * 3.0 + 4.0), 0.16 * w);
  float top = max(1.0 - up * up, 0.05), i = y * 3.0 + 6.0 * k + 640.0, v = (side < 0.0 ? -h : h) / (top * max(ss(0.30, 0.60, G_FIBG), 1e-3));
  float own = who < 0.5 ? 37.0 : who < 1.5 ? 1.0 : who < 2.5 ? 5.0 : 31.0;       // (studs round an eye, stones round studs, studs round a stone, a zigzag round an eye)
  w *= top;
  float len = l / (3.0 * w);
  if (G_FIBG < 0.30) {
    i = yA * 36.0 + lag + 640.0; v = (2.0 * y - 1.0) / max(ss(0.30, 0.10, G_FIBG), 1e-3);
    w = 0.5 * l; len = TAU * yR / (36.0 * w);
  }
  corded(ci, i, v, w, len, own);
  // every row gives off a little light in its own paint: rings of it leave the pupil without end, and it takes the kick
  gEm += (glow * ss(1.0, 0.45, f) * (0.05 + 0.36 * yBeat + 0.45 * L_EMIS * glint(sin(TAU * (1.3 * f - 0.16 * uTime)), 4.0)) * (1.0 - fire)
        + sun * fire * yHot * (0.55 + 0.20 * yBeat + 1.6 * (1.0 - fire)) * under * prof * ss(1.1, 0.2, h) * ss(-0.3, 0.7, y)) * ci;
  // beads near the pupil, turning one way (about every third is a lamp, burning on the beat), and the pupil's lip
  float id;
  yBl = yRing(yA, yR, yP + 0.23 * yW, G_BEADN, E_SPIN * 2.2 + E_WHIRL, id);
  yBx = vec4(0.085 * yW * (0.86 + 0.40 * E_SWELL) * G_BEADG, id * 3.1 + 7.0, mod(id, 2.0) + 21.0, (0.30 + 0.90 * X_BEAT) * yLamps(id, G_BEADN, 1.0));
  yBc = length(yBl) < 1.5 * yBx.x + gPx ? candy(id * 3.0, 0.0) : vec3(0.0);
  yRc = mix(uPal[0], uPal[7], 0.25);
  yRx = vec4(yR - yP - 0.060 * yW, 0.060 * yW, yA * 72.0 + E_SPIN * 2.2 + 64.0, TAU * yP / 72.0); yRo = 5.0;
}

// ── the pupil ───────────────────────────────────────────────────────────────
// Dark at its rim, as a pupil must be, and down it a tunnel of beads in log-polar
// rings (the same rings at every scale, so the fall into it never ends), its wall
// wound with cord, with the light of the next world at its far end.
// inset: distance inside the pupil's edge. cc: coverage of the opening.
void yPupil(float inset, float cc) {
  const float NB = 16.0, LS = TAU / NB;
  float r = yR, disc = clamp(uDisc, 1e-6, 0.1), lr = log(r), ld = log(disc);
  float farK = 1.0 - clamp((lr - ld) / (-1.204 - ld), 0.0, 1.0);    // 1 at the far end
  float deep = ss(0.12, 0.75, farK);                         // alight with depth
  float woken = max(deep, 0.30 + 0.50 * ss(95.0, 280.0, onScreen(0.30)));      // ...and its beads wake as we fall in: a pupil is dark from outside only
  float dim = 0.35 + 0.65 * ss(0.0, 0.06, inset), in_ = r / disc;
  // the cord comes out as we fall in, from the far end to the rim; too fine to be seen it is an even shade
  // (two turns of it to a ring of beads, one under the beads and one between them and the next: finer, and at the full
  // speed of a fall its turns would come round once a frame and seem to stand still)
  const float CORDS = 2.0;
  float v = (lr / LS - E_FLOW) * CORDS + 0.5, row = floor(v), w = 0.5 * LS / CORDS * r, lit = yP * (0.001 + 0.75 * log2(max(onScreen(0.30) / 95.0, 1.0)));
  float come = ss(lit, 0.6 * lit, r) * ss(1.2, 4.0, w / gPx);
  v = 2.0 * (v - row) - 1.0;
  float round_ = mix(0.7, sqrt(max(1.0 - v * v, 0.0)), come);
  vec3 swirl = mix(uPal[2], uPal[1], 0.5 + 0.5 * sin(TAU * (yA * 2.0 + lr * 0.40) - uTime * 0.3));
  lay(mix(vec3(0.016, 0.010, 0.040), mix(swirl, uPal[3], 0.75 * come * mod(row, 2.0)) * 0.62, 0.04 + 0.70 * deep), dim * (0.40 + 0.60 * round_), cc);
  gDim = mix(gDim, dim * woken * 0.60 * round_, cc);
  gH = mix(gH, gB + 0.8 * w * round_, cc);
  gGl = mix(gGl, 0.12 + 0.40 * come, cc);                    // matt at the rim: there a glossy wall draws a hair of light
  tagBare(cc);
  gEm *= 1.0 - cc;
  w = max(w * come, 1e-6);                                   // (its marks are as narrow as it still is)
  if (come > 0.05) corded(cc, yA * 64.0 + 640.0, v / come, w, TAU * r / (64.0 * w), mod(row, 5.0) * 3.0 + 42.0);
  if (in_ > 1.05) {
    // the beads, and seed pearls in the gaps between them: whichever is nearer (.x a bead, .y a seed). They lie on top of the cord
    gB += 0.8 * w;
    vec2 fl = lr / LS - E_FLOW + vec2(0.0, 0.5), rings = floor(fl), ys = fl - rings - 0.5;
    vec2 ta = yA * NB + fract(rings * 0.31) + 0.5 * mod(rings, 2.0) + vec2(0.0, 0.5), xs = fract(ta) - 0.5;      // each ring turned a little: a spiral
    bool seed = length(vec2(xs.y, ys.y)) - 0.17 < length(vec2(xs.x, ys.x)) - 0.40;
    float ring = seed ? rings.y : rings.x, x = seed ? xs.y : xs.x, y = seed ? ys.y : ys.x, wide = (seed ? 0.17 : 0.40) * LS;
    float id = ring * 7.3 + mod(floor(seed ? ta.y : ta.x), NB) + (seed ? 300.0 : 0.0);
    vec2 l = vec2(x, y) * LS * r;
    // a bead is whole once well inside the rim (they come out from under it) and well clear
    // of the window; too small to draw it is dim, then gone: the last of the tunnel is dark round its star
    y *= -LS;
    float to = 1.0 + y + 0.5 * y * y;                        // (how much further out than this place its centre is)
    float rb = wide * r * ss(0.3, 1.6, ((r + inset) / (r * to) - 1.0) / wide) * ss(1.05, 1.6, in_ * to);
    float big = woken * ss(1.2, 4.0, rb / gPx);
    // (every fourth ring of them is living eyes, that open as they wake)
    bool alive = !seed && mod(ring, 4.0) == 1.0;
    vec3 c = uPal[1 + int(mod(ring + (seed ? 2.0 : 0.0), 5.0))] * mix(0.55, 1.10, big);
    if (alive) c = mix(c, 0.55 * mix(vec3(1.0, 0.94, 0.86), c, 0.40), big);      // (never white: rings of white and dark rushing past would flicker)
    float cb = tagBead(big * putOrn(ySmall(length(l) - rb, rb), max(rb, 1e-5), c, 0.30 + 0.60 * big), id, rb);
    if (cb > 0.0) {
      // (and what is set into a bead comes out as it wakes: told smaller than it is, a craft is still too fine to be seen)
      float out_ = max(ss(0.50, 0.78, big), 1e-3), ri = 0.56 * rb * out_;
      if (!alive) inlaid(cb, l * out_, rb * out_, mod(ring, 5.0) + (seed ? 50.0 : 40.0));
      else if (cb >= 0.5 && ri > gPx) yStare(l, ri, 0.13 * ring, 0.3 + 0.5 * X_BEAT, vec3(id, TAU * (yA - x / NB), 0.54));
      // (the beads nearest the light take it up, while they are small; and rings of light come up the tunnel, one after another)
      gEm += c * cb * (L_EMIS * (0.55 * farK * ss(16.0, 5.0, onScreen(rb)) + 0.45 * glint(sin(TAU * (0.45 * lr - 0.30 * uTime)), 5.0) * small(rb)));
    }
  }
  // the light at the far end (the next world, once it is big enough to draw)
  if (in_ < 5.0) gEm += GLOW * (1.6 * ss(disc + gPx, disc - gPx, r) + 0.40 * ss(5.0, 3.0, in_) * exp(-max(in_ - 1.0, 0.0) * 5.0)) * cc;
  gEm += GLOW * 0.03 * farK * cc;
}

vec3 world(vec2 q) {
  float tm = uTime;
  // the kick as light: let go once the iris fills the picture (the dive), where it would flash the whole frame
  yBeat = uAudio.w * ss(0.7, 2.2, gPx * uRes.y);
  // The eye lies along the longer side of the picture: across a wide frame,
  // upright in a tall one (frame(), below, makes the same choice).
  float turn = 0.5 * PI * ss(1.0, 0.8, uRes.x / max(uRes.y, 1.0));
  mat2 lie = mat2(cos(turn), -sin(turn), sin(turn), cos(turn));      // (lie * v: from the picture's frame into the eye's own; v * lie: back)
  vec2 e = lie * q;                                     // the eye's own frame: x along the lids
  vec2 pe = lie * E_THROAT;                             // the pupil's place in it
  float ko = length(e / ORBIT);                         // 0 at the centre ... 1 where the eye ends

  vec3 bg = yBackdrop(q, e, ko);
  float far = length(e - pe);
  kitReset();
  ripple(far);                                          // a kick lands in the pupil, and its ring runs out over iris, petals and lids
  yBend = 0.0;
  yOwn = yWho = vec3(0.0);
  float lid = E_LID;
  yHue = 0.0;
  yHot = 0.62 + 0.38 * uVoid;                           // (less of it against a bright sky)

  // ── the aureole: rays standing out from behind the lids, their reach the spectrum ──
  float rays = ss(0.35, 1.0, E_RAD) * (1.0 - E_SAT) * (1.0 - E_SUN);   // (never where the small eyes go, nor round the sun: it has its flames)
  if (rays > 0.004 && ko > 0.86) {
    float idx, n = max(G_RAYN, 4.0), sec = TAU / n;
    vec2 sl = polarRep(e, n, tm * 0.012, idx);
    float ang = idx * sec - tm * 0.012;                               // this ray's own bearing
    float r0 = 0.90 / length(vec2(sin(ang), cos(ang)) / ORBIT);       // its root, under the petals of the socket
    float tall = mod(idx, 2.0) < 0.5 ? 1.0 : 0.58;                    // long and short by turns
    float L = rays * tall * (0.55 + 0.70 * spec(0.92 * abs(cos(2.0 * ang))) + 0.08 * E_KICK);
    float wid = 0.40 * sec * r0 * (0.55 + 0.45 * tall);
    if (L > 0.01) {
      float t;
      float sd = sdFang(sl, vec2(0.0, r0), vec2(0.0, r0 + L), wid, 0.004, t);
      vec3 c = mix(uPal[0], uPal[1], ss(0.05, 0.45, t));
      float wt = mix(wid, 0.004, t), cv = putForm(sd, wt, c, 0.75);
      if (cv > 0.0) {
        yBend = 1.2 * cv * ss(0.45, 1.0, t);
        ribs(cv, fract(t * L / 0.060), wid * 0.12 * (1.0 - t));
        corded(cv, t * L / 0.060, sl.x / wt, wt, 0.060 / wt, mod(idx, 2.0) * 3.0 + 1.0);
        gEm += c * cv * 0.22 * rays;
        burn(cv, c, t, wid, 0.15 + 0.90 * X_HIGH);
      }
    }
  }

  // ── satellites: the eye itself, small, a wheel of them opening one after another on an
  // orbit round the lids, the largest at its ends. From here on such a pixel is worked out in a
  // small eye's own frame, so all of them cost one eye. (Nothing else may lie where they go.) ──
  float show = 1.0;
  if (E_SAT > 0.004 && ko > 1.0) {
    float sec = TAU / max(G_SATN, 2.0);
    vec2 orb = ORBIT * vec2(1.33, 1.215);
    vec2 w = e / orb;
    float a = atan(w.x, w.y) + tm * 0.05;
    float idx = floor(a / sec + 0.5);
    float ac = idx * sec - tm * 0.05;
    idx = mod(idx, max(G_SATN, 2.0));
    float g = clamp(E_SAT * 1.7 - 0.7 * hash11(idx + G_SEED * 3.0), 0.0, 1.0);   // each in its own time
    vec2 dir = vec2(sin(ac), cos(ac));
    float s = (0.185 + 0.115 * dir.x * dir.x) * (0.55 + 0.45 * ss(0.0, 1.0, g));
    vec2 l = (e - orb * dir) / s;
    if (g > 0.0 && length(l / ORBIT) < 1.0) {
      e = l;
      gPx /= s;
      ko = length(e / ORBIT);
      show = ss(0.0, 0.30, g);
      // it opens as it comes, blinks in its own time, looks about for itself, and wears paints of its own
      lid = 0.78 * ss(0.25, 1.0, g) * (1.0 - pow(max(sin(tm * 0.61 + idx * 1.7), 0.0), 40.0));
      pe = 0.5 * pe + lie * (0.10 * yFollow(idx + 30.0, 0.0));
      yHue = idx + 1.0;
    }
  }

  if (ko < 1.0) {
    float ks, sdS = sdEll(e, SOCKET, ks);
    float A = max(G_LONG, 0.5);
    float b = 0.69 * A * G_OPEN * lid;                  // half the opening across the eye
    // as they close the lids meet on the pupil: no lid ever crosses the portal
    float seam = pe.y / max(1.0 - pe.x * pe.x / (A * A), 0.5) * ss(0.5, 0.0, lid);
    float dU = yArc(e, A, b + seam), dL = yArc(vec2(e.x, -e.y), A, b - seam);
    float sdA = max(dU, dL), ends = max(abs(e.x) - A, 0.0);   // the lid opening, negative inside; and how far past its corners, where there is only lid
    yB = 0.40 * (1.0 - ko * ko);                        // the ball's own curve, which the lids ride too
    yP = IRIS * (0.25 + 0.30 * E_PUPIL);
    yW = IRIS - yP;

    // what of the eye is here: its ball, the lids, the rope they are set in, or the petals that stand round it
    bool ball = sdA + ends < 2.0 * gPx && sdS < 0.0, lids = sdS < 0.05 && ySmall(sdA, b) + ends > -0.5 * gPx, rope = abs(sdS) < 0.052 + gPx, crown = sdS > 0.03;
    float th = 0.0, way = 0.0;                          // the bearing round the socket, and how far it is round it to a radian
    if (sdS > -0.06) { th = atan(e.x / SOCKET.x, e.y / SOCKET.y); way = length(SOCKET * vec2(cos(th), sin(th))); }
    if (crown) { yR = sdS; yA = (th - turn) / TAU; }
    else {
      yV = (e - pe) * lie;                              // (the rings on the ball keep the picture's own up)
      yV = dot(yV, yV) > 0.0 ? yV : vec2(0.0, 1e-6);
      yR = max(length(yV), 1e-6);
      yA = atan(yV.x, yV.y) / TAU;
    }
    if (ball) {
      gA = 1.0; gEm = vec3(0.0);                        // (opaque: no ray behind it shows through)
      tagBare(1.0);
      gB = gH = yB;
    }
    // (deep in the pupil nothing shows but the tunnel: for most of a dive that is the whole frame. Then the iris, and beyond
    // the band that lies round it the petals, and where they leave it bare the dome)
    bool face = ball && yR > yP - 2.0 * gPx, dome = face && yR > IRIS + 0.080 - 2.0 * gPx;
    yBackS = yFrontS = vec4(0.0, 0.0, 0.0, 9.0);
    if (dome || crown) yPetals(crown ? way : 0.0);

    // where on a lid this is: how far out from its edge (d), and how far along it from its middle (s: it lies above an arc
    // of its own). The rim is a tube, and roll after roll lies out from it: the first in a colour of its own, the second a
    // bed for the pearls, and then by turns a banded one and a strand of three
    const float LW = 0.055, PITCH = 0.115;
    float d = max(sdA, 0.0), dr = (d - 2.0 * LW) / PITCH, row = floor(dr), odd = mod(row, 2.0), s = 0.0, bE = dU > dL ? b + seam : b - seam;
    bE = bE < 0.0 ? min(bE, -1e-3) : max(bE, 1e-3);
    if (lids) {
      float Rv = (A * A + bE * bE) / (2.0 * bE), den = (dU > dL ? e.y : -e.y) + Rv - bE;
      s = Rv * atan(e.x / (abs(den) > 1e-4 ? den : 1e-4));
    }

    // The paint of whatever lies uppermost here, mixed once: petals, lids and rope share a place only along a hair of
    // their edges. (Where the iris is, it is the one paint that has from far off.)
    if (face || lids || rope || crown) {
      vec2 ps = G_IRIS;
      float at = 0.5;
      if (dome || crown) {
        bool front = yFrontS.w < 0.5 * gPx;
        ps = front ? G_FRONT : G_BACK;
        at = (front ? yFrontS.y : yBackS.y) / (crown ? CROWN : max(front ? G_PETN.y : G_PETN.x, 4.0));
      }
      if (lids) { ps = dr < 0.0 ? G_RIM : row < 0.5 ? G_ROLL : vec2(2.0 + odd); at = min(abs(s) / A, 1.0); }
      if (rope) { ps = G_ROPE; at = abs(th) / PI; }
      yOwn = yPaint(ps, at);
    }
    if (face && min(yBackS.w, yFrontS.w) > -gPx) {
      if (dome) yDome(); else yIris();
      if (yBx.x > 0.3 * gPx) yBead(yBl, yBx.x, yBc, yBx.y, yBx.z, yBx.w);
      if (yRx.y > 0.3 * gPx) yRope(yRx.x, yRx.y, yRc, yRx.z, yRx.w, yRo);
    }
    yBx = vec4(0.0);
    // ── the sun: the fibres let go of the limbus and stream out as flames, behind
    // the petals for the most part, and a little of their light over them ──
    if (E_SUN > 0.003 && face && yR > IRIS * 0.96) {
      float an = yA, r = yR;
      float tongue = 0.22 + 0.50 * (0.5 + 0.5 * sin(TAU * an * 7.0 + tm * 0.9 + 1.7 * sin(TAU * an * 3.0 - tm * 0.6)));
      float fl = (r - IRIS) / (tongue * E_SUN);                 // 0 at the limbus ... 1 at this tongue's tip
      if (fl < 1.0) {
        float hair = 0.5 + 0.5 * cos(TAU * (an * G_FIB * 0.5 + 0.5 * sin(r * 14.0 - tm * 5.0 + an * TAU * 5.0)));
        hair = mix(0.5, hair * hair, G_FIBG);
        vec3 c = mix(uPal[6], uPal[1], ss(0.0, 0.9, fl)) * (ss(1.0, 0.0, fl) * ss(IRIS * 0.96, IRIS * 1.04, r) * (0.25 + 0.75 * hair) * yHot * E_SUN);
        gEo += c; gEm += 0.30 * c;
      }
    }
    if (dome || crown) yLotus();
    if (face) {
      // the limbus: a dark band with its own height over the petals' roots, between two wires, and pearls set in
      // it turning the other way (while there are none, it is a band of colour, and small eyes open along it;
      // seen from so far off that they are too small to draw, it is a ring of gold)
      const float RL = IRIS + 0.030;
      float dl = abs(yR - RL) - 0.050;
      if (dl < 0.22) {
        vec3 band = mix(uPal[1], mix(yDark(uPal[3], 0.10), uPal[0] * 0.90, ss(1.6, 0.6, 0.024 / gPx)), ss(0.0, 0.6, G_PEARLG));
        float cl = putLift(dl, 0.050, yB + 0.150, band, 0.75), rb = 0.024 * (0.86 + 0.40 * E_SWELL) * G_PEARLG, id;      // (beads swell with the bass)
        gEm *= 1.0 - cl; yBend *= 1.0 - cl;
        if (cl > 0.0) {
          corded(cl, yA * 72.0 - E_SPIN * 2.1 + 64.0, (yR - RL) / (0.044 * max(1.0 - ss(0.0, 0.5, G_PEARLG), 1e-3)), 0.044, TAU * RL / 72.0 / 0.044, 14.0);
          gild(stroke(dl + 0.012, 0.0055, gPx) * cl, 0.006);
          yBl = yRing(yA, yR, RL, G_PEARLN, -E_SPIN * 2.8 - 1.5 * E_WHIRL, id);
          yBc = mod(id, 4.0) < 0.5 ? uPal[0] : uPal[7];
          yBx = vec4(rb, id * 5.7 + 90.0, mod(id, 4.0) + 31.0, (0.30 + 0.90 * X_BEAT) * yLamps(id, G_PEARLN, -1.0));
          float db = length(yBl);
          if (db < rb * 1.25) {                                     // highs: a few of the pearls catch the light
            float hh = hash11(id + G_SEED);
            gEm += mix(vec3(1.0, 0.97, 0.90), uPal[0], E_SUN) * (E_GLINT * 0.8 + 0.4 * E_SUN) * glint(sin(tm * (3.0 + 5.0 * hh) + hh * 40.0), 6.0) * ss(rb * 1.25, 0.0, db);
          }
        }
      }

      // the sky on the cornea: an arc of light up and to the left, a small
      // second light opposite (both out on the iris: never over the pupil)
      if (yR > 0.08 && yR < IRIS) {
        float arc = ss(0.050, 0.026, abs(yR / IRIS - 0.76)) * ss(0.105, 0.060, abs(yA + 0.115));
        float dot2 = ss(0.036, 0.022, length(yV / IRIS - vec2(0.55, -0.57)));
        gEm += vec3(1.0, 0.98, 0.94) * (0.55 * arc + 0.60 * dot2) * (0.62 + 1.0 * E_GLINT) * (1.0 - 0.7 * E_SUN);
      }
    }
    if (ball && yR < yP) gB = yB + IRIS * 0.24 * sqrt(1.0 - yR * yR / (IRIS * IRIS));
    if (ball && yR - yP < gPx) yPupil(yP - yR, clamp(0.5 - (yR - yP) / gPx, 0.0, 1.0));

    // ── the lids: rolls of ribbed candy that follow the opening and lie over everything ──
    float cl = 0.0, round_ = 0.0;
    if (sdA > -0.60 && sdS < 0.05) {
      float sh = 0.66 + 0.34 * ss(0.0, 0.16, -sdA);                // their shadow on the ball
      gCol *= sh; gDim *= sh;
      cl = sdA < gPx ? cover(-ySmall(sdA, b) - ends, 0.08) : 1.0;  // (shut, they leave no hair of an opening)
      yBx.x *= 1.0 - cl;
    }
    if (cl > 0.0) {
      float kin = floor(G_SEED * 0.3999);                         // (0 ... 3: which pattern its rim has, and whose turn it is on the rolls, is this eye's own)
      bool rim = dr < 0.0, bed = row == 1.0, twist = row > 2.0 && odd > 0.5;
      float v = rim ? d / LW - 1.0 : 2.0 * fract(dr) - 1.0, w = rim ? LW : 0.5 * PITCH, up = rim ? LW : 0.036, pitch = rim ? 0.060 : twist ? 0.090 : 0.066;
      float i = s / pitch + (rim ? E_SPIN * 2.0 : (odd * 3.2 - 1.6) * E_SPIN + row * 0.37) + 642.0 + (twist ? 0.70 * v + 0.35 * v * v * v : 0.0);
      round_ = bed ? 0.0 : sqrt(max(1.0 - v * v, 0.0));
      vec3 lc = bed ? yDark(uPal[3], 0.05) : yOwn * (1.0 + 0.25 * odd);
      if (twist && mod(i, 3.0) < 1.0) lc = uPal[7];
      lay(lc * (1.0 - 0.30 * E_SUN), 0.52 + 0.48 * round_, cl);
      gB = mix(gB, 0.26 + yB + up * round_, cl);
      gH = mix(gH, gB, cl);
      gGl = mix(gGl, 0.72, cl);
      gEm *= 1.0 - cl;
      tagBare(cl);
      if (gWorn) { gEdge = mix(gEdge, bed ? 0.0 : ss(0.30, 0.95, abs(v)), cl); gTag.w = mix(gTag.w, bed ? 0.0 : 0.6, cl); }
      gA = 1.0;
      yBend = mix(yBend, bed ? 0.0 : (twist ? -1.0 : 1.0) * min(s * s / (A * A), 1.2), cl);        // (their paint turns toward the corners)
      if (!bed) {
        ribs(cl, fract(i), 0.26 * up);
        if (!twist) corded(cl, i, v, w, pitch / w, rim ? 4.0 + 7.0 * kin : mod(row + kin, 4.0) * 3.0 + 1.0);
      } else {                                                    // the pearls, creeping along the lid: and every third is an eye
        float pa = s / PITCH + E_SPIN * 0.9, i = floor(pa), third = mod(i, 3.0);
        yBl = vec2(pa - i - 0.5, dr - 1.5) * PITCH;
        yBc = third < 0.5 ? vec3(1.0, 0.97, 0.92) : third < 1.5 ? uPal[4] : uPal[7];
        yBx = vec4(0.44 * PITCH, (i + (dU > dL ? 0.0 : 137.0)) * 3.7, third < 0.5 ? -0.01 - 2.0 * mod(i, 2.0) : mod(i, 6.0) + 10.0, third < 0.5 ? 0.0 : (0.20 + 0.70 * X_BEAT) * walk(i / 3.0));
        gEm += yBc * 0.18 * yBeat * sign(third) * ss(0.44 * PITCH, 0.40 * PITCH, length(yBl));    // (they take the kick as light)
      }
    }
    // the pearl that lies here, on the limbus or a lid
    if (yBx.x > 0.3 * gPx) yBead(yBl, yBx.x, yBc, yBx.y, yBx.z, yBx.w);
    if (cl > 0.0) {
      // lashes: cones standing out from the rim, longest over the middle of the eye
      if (G_LASH > 0.01 && d < 0.50) {
        const float LP = 0.21;
        float li = floor(s / LP + 0.5);
        float lx = li * LP / A;
        float len = 0.42 * G_LASH * ss(0.0, 0.5, 1.0 - abs(lx) / 0.92) * ss(0.6, 1.5, 0.034 / gPx);
        len *= ss(0.98, 0.80, length(vec2(li * LP, bE * (1.0 - lx * lx) + 0.05 + len) / SOCKET));   // (they end where the lids do)
        if (len > 0.002) {
          float t;
          float ra = 0.040 * ss(0.0, 0.10, len);
          float sd = sdFang(vec2(s - li * LP, d), vec2(0.0, 0.05), vec2(0.06 * len * clamp(li, -4.0, 4.0), 0.05 + len), ra, 0.12 * ra, t);
          float wt = max(ra * mix(1.0, 0.12, t), 1e-5);
          float cv = putLift(ySmall(sd, ra), wt, 0.34 + yB, uPal[4], 0.70);
          if (cv > 0.0) {
            yBend = mix(yBend, 1.7 * t, cv);
            ribs(cv, fract(t * len / 0.036), 0.10 * ra);
            corded(cv, t * len / 0.036, (s - li * LP) / wt, wt, 0.036 / wt, 28.0);
            burn(cv, uPal[4], t, ra, 0.20 + 1.20 * X_HIGH);        // (their tips burn on the highs)
          }
        }
      }
      // light: the seam between lids nearly shut, brightest where the pupil
      // is behind it; and the sun in the iris pouring out over the rolls
      if (lid < 0.30) gEm += mix(uPal[6], uPal[7], 0.30) * (ss(0.30, 0.0, lid) * exp(-d / 0.040) * (0.34 + 0.50 * exp(-(s - pe.x) * (s - pe.x) / 0.09))) * cl;
      if (E_SUN > 0.0) gEm += mix(uPal[6], uPal[0], ss(0.0, 0.5, d)) * E_SUN * yHot * 0.26 * exp(-d * 2.4) * (0.30 + 0.70 * round_) * cl;
    }
    // the rope they are set in
    if (sdS > -0.30) {
      if (sdS < 0.0) throwShadow(-0.052 - sdS, 0.06, 0.5);
      yRope(sdS, 0.052, yOwn, th / TAU * 180.0 + E_SPIN * 1.7 + 640.0, max(way, 1.0) * TAU / 180.0, 6.0);
    }
  }
  if (gCraft == C_IRIS && yWho.z > 0.0) gWork.xy -= yWho.z * yFollow(yWho.x, yWho.y);
  // No colour sits still. Each thing's paint is turned a little along it (yBend), rings of another hue leave the pupil one
  // after another and run out over the whole figure, and the ring of a kick takes every colour it crosses round to the one
  // across from it, and back.
  float a = PI * ss(0.05, 0.80, gWave) + yBend + 0.60 * ss(0.0, 0.2, L_FLOW) * sin(TAU * (0.55 * far - 0.05 * tm)), cs = cos(a *= 1.0 - gMetal);
  gCol = max(gCol * cs - 0.577 * sin(a) * (gCol.brg - gCol.gbr) + dot(gCol, vec3(0.3333)) * (1.0 - cs), 0.0);
  gCol *= mix(0.74, 1.0, uVoid);                           // (under a bright sky its paint is deeper, or it would wash out)
  gA *= show; gEm *= show;
  return shade(bg);
}
`;

// How far the iris travels from the middle of the eye (world units). The same
// in every direction, so the pupil's place does not depend on which way the eye lies.
const LOOK = 0.18;

// Blinks: heavy lids on two clocks that never agree. 0 open … 1 shut.
// One blink: shut in 0.20 s, held a moment, open again by 0.72 s.
const blinkShape = (tau) => smooth(0, 0.20, tau) * (1 - smooth(0.27, 0.72, tau));
const since = (t, period, first) => (((t - first) % period) + period) % period;
const blinkAt = (t) => 1 - (1 - blinkShape(since(t, 7.3, 2.9))) * (1 - blinkShape(since(t, 11.9, 6.4)));

// Where fixation i rests on one axis, -1..1 (integer arithmetic: the same on every machine).
function fixation(i, axis) {
  let h = ((i | 0) * 2 + axis + 0x9e3779b9) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 2147483648 - 1;
}
// The eye's own restlessness on one axis: fixations of 2.9 s joined by quick, smooth saccades.
function saccade(t, axis) {
  const i = Math.floor(t / 2.9), f = t - i * 2.9;
  const a = fixation(i, axis);
  return a + (fixation(i + 1, axis) - a) * smooth(0, 0.34, f);
}

// Which palette slots a face paints with: iris, back petals, front petals, the lids' first roll and their rim, the rope round the socket.
const PAINTS = [
  [4, 1, 5, 1, 6, 2],       // a cool iris in a hot and fresh lotus
  [5, 2, 6, 1, 4, 0],       // a fresh iris, deep petals tipped bright
  [1, 4, 6, 2, 0, 1],       // a hot iris: the wrathful one
  [0, 2, 4, 1, 5, 3],       // a warm iris, a cat's
  [4, 6, 1, 3, 0, 1],       // cool, in a bright and hot lotus
];

// How a face's ball may be laid: in rings, or wound into a spiral of three arms or six, one way or the other
// (its rounds repeat by threes, so only so many arms close).
const COILS = [0, 0, 3, -3, 6, -6];

// The j-th face of the eye that woke as `seed`: face 0 is the one it wakes with.
function face(seed, j, g) {
  const r = rng(seed * 7919 + j * 15485863 + 13);
  for (let i = 0; i < 8; i++) r();
  const R = (lo, hi) => lo + (hi - lo) * r();
  g.fill(0);
  g[0] = Math.floor(R(0, 8));                      // palette shift: the beads round the pupil, the lids of the ball's eyes, the aureole
  g[1] = 4 * Math.floor(R(3, 5.99));               // petals in the back row: 12, 16 or 20
  g[2] = r() < 0.65 ? g[1] : 4 * Math.floor(R(3, 5.99));   // …and the front row: mostly a true lotus, row between row
  g[3] = R(0.44, 0.58);                            // petal length
  g[6] = 4 * Math.floor(R(14, 20.99));             // iris fibres: 56 … 80
  g[8] = 4 * Math.floor(R(4, 6.99));               // beads round the pupil: 16, 20 or 24
  g[10] = 4 * Math.floor(R(11, 16.99));            // pearls on the limbus: 44 … 64
  g[12] = r() < 0.62 ? R(0.80, 1) : R(0, 0.25);    // sclera: night glass, or pearl
  g[13] = R(1.42, 1.60);                           // half length of the lid opening
  g[14] = R(0.92, 1.08);                           // how far the lids stand open
  g[15] = r() < 0.6 ? R(0.5, 1) : 0;               // lashes
  g[18] = 4 * Math.floor(R(6, 8.99));              // rays in the aureole: 24, 28 or 32
  g[19] = 2 * Math.floor(R(4, 6.99));              // satellites: 8, 10 or 12
  g[20] = R(0, 10);                                // seed
  g[22] = R(0, 2.4);                               // sky: day → sunset → dusk
  const p = PAINTS[Math.floor(R(0, PAINTS.length - 0.001))];
  g[23] = p[0]; g[25] = p[1]; g[27] = p[2]; g[29] = p[3]; g[34] = p[4]; g[36] = p[5];
  g[31] = COILS[Math.floor(R(0, COILS.length - 0.001))];
  return g;
}

// Where the genome keeps them, first slot and second side by side.
const PAINTED = [23, 25, 27, 29, 34, 36];

// A count cannot drift. What it counts folds away (its size runs to zero), the
// count changes unseen, and it unfolds again: each in its own part of the morph.
function renew(g, a, b, f, count, size, at) {
  g[count] = f < at ? a[count] : b[count];
  g[size] = a[count] === b[count] ? 1 : smooth(0.015, 0.12, Math.abs(f - at));
}

/**
 * The face after morphing `mu` faces on from the one it woke with: sizes,
 * shapes and shades drift from face to face; a paint blends from one palette
 * slot to the next; a count changes only while what it counts is folded away.
 */
function morph(seed, kind, mu, g, mem) {
  let m = mem.eye;
  if (!m) m = mem.eye = { seed: NaN, k: -1, first: new Float32Array(NP), a: new Float32Array(NP), b: new Float32Array(NP) };
  const k = Math.floor(mu), f = mu - k;
  if (m.seed !== seed) { face(seed, 0, m.first); m.k = -1; }
  if (m.seed !== seed || m.k !== k) { face(seed, k, m.a); face(seed, k + 1, m.b); m.seed = seed; m.k = k; }
  const a = m.a, b = m.b, first = m.first;
  const s = f * f * (3 - 2 * f);
  for (let i = 0; i < NP; i++) g[i] = a[i] + (b[i] - a[i]) * s;
  g[0] = a[0] + ((((b[0] - a[0]) % 8) + 12) % 8 - 4) * s;         // the palette shift goes the short way round
  renew(g, a, b, f, 1, 4, 0.25);                                  // back petals
  renew(g, a, b, f, 2, 5, 0.75);                                  // front petals
  renew(g, a, b, f, 6, 7, 0.50);                                  // fibres
  renew(g, a, b, f, 8, 9, 0.38);                                  // beads
  renew(g, a, b, f, 10, 11, 0.62);                                // pearls
  g[16] = s;                                                      // paints: from a's slot to b's
  for (const i of PAINTED) { g[i] = a[i]; g[i + 1] = b[i]; }
  // the ball's rings are wound, or unwound, by a front that runs out over it
  g[31] = a[31]; g[32] = b[31];
  g[33] = a[31] === b[31] ? -1 : -0.6 + 2.4 * clamp((f - 0.20) / 0.60, 0, 1);
  // what stays as it woke: whatever is counted out in the open, and what the stars hang on
  g[18] = first[18]; g[19] = first[19]; g[20] = first[20]; g[22] = first[22];
  g[21] = kind;
  return g;
}
const scratch = {};

export default {
  id: 'eye',
  sky: 22,                  // which of its traits is the hour of its sky (what is lit takes a little of its colour)
  chunk: CHUNK,
  diveAt: 0.80,
  morphRate: 0.05,            // a new face about every twenty seconds
  kinds: 3,                   // 0 the lotus, an eye in every petal, and its aureole · 1 the iris alight, a sun · 2 satellites

  /** The face it wakes with. `kind` is which set-piece this world plays. */
  genome: (seed, g, kind) => morph(seed, kind, 0, g, scratch),
  morph,

  /**
   * This frame's envelopes. c: { t, u, kind, piece, bass, mids, highs, kick, gazeX, gazeY, wrath, build, drop }
   * — t the animation clock, u the phase of this world's life (0..1):
   * wake and bloom → the set-piece → the lids draw back (u .68–.79) → the dive.
   * c.piece is how much of the set-piece may show (1, but 0 when the world is hurried to its dive).
   */
  events(c, e) {
    const { t, u, kind, bass, kick } = c;
    const highs = c.highs || 0, build = c.build || 0, drop = c.drop || 0;
    const wrath = (c.wrath == null ? 1 : c.wrath) - 1;
    e.fill(0);
    const wide = smooth(0.68, 0.79, u);
    const calm = 1 - wide;
    const piece = (c.piece == null ? 1 : c.piece) * env(u, 0.14, 0.30, 0.50, 0.64);   // the set-piece has the middle of the life
    const lotus = kind === 0 ? piece : 0, sun = kind === 1 ? piece : 0, sat = kind === 2 ? piece : 0;
    // It wakes with its eye open, and no lid may cross the pupil once the dive
    // is near: the blinks begin after the one and are over well before the other.
    const shut = blinkAt(t) * smooth(0.02, 0.06, u) * (1 - smooth(0.58, 0.66, u));
    const lidDrift = 0.65 + 0.05 * Math.sin(t * 0.29) + 0.03 * Math.sin(t * 0.83 + 1.0);
    // (the lids are most of the picture: they take the bass, never the kick; heavy
    // as it wakes, they rise as the lotus unfurls)
    const lid = clamp((lidDrift + 0.04 * bass + 0.14 * wrath + 0.14 * lotus) * (0.70 + 0.30 * smooth(0, 0.20, u)), 0.35, 1) * calm + wide;
    e[0] = lid * (1 - shut);                                                                  // lids
    e[1] = clamp(0.14 + 0.07 * Math.sin(t * 0.31 + 2.0) + 0.40 * bass + 0.34 * kick + 0.16 * wrath
               - 0.30 * build + 0.50 * drop - 0.18 * sun, 0, 1) * calm + wide;                // pupil
    e[2] = clamp(0.50 + 0.50 * smooth(0.05, 0.36, u) + 0.05 * Math.sin(t * 0.9), 0, 1)
         + 0.45 * lotus + 0.12 * build + 0.50 * drop;                                         // bloom
    e[3] = clamp(0.20 + 0.10 * Math.sin(t * 1.7) + 0.9 * highs, 0, 1);                        // glints
    e[4] = clamp(0.55 * bass + 0.65 * kick + 0.35 * drop, 0, 1);                              // swell
    e[5] = (Math.max(lotus, 0.55 * sun, 0.30 * sat) + 0.30 * env(u, 0.62, 0.76, 0.90, 1.0) * (1 - 0.6 * piece) + 0.45 * drop)
         * (0.92 + 0.08 * kick);                                                              // aureole
    e[6] = kick;
    e[7] = sun;
    e[8] = sat;
    e[9] = build;
    e[10] = lotus;                                                                            // an eye in every petal
    e[11] = t * 0.050;                                                                        // the ball's rings travel outward
    e[12] = t * 0.11;                                                                         // ornament creep
    e[13] = 3.2 * sun * Math.sin(t * 1.3 + 0.7);                                              // the rings swing to and fro under the sun
    // the gaze: where the performer and the crowd draw it, and its own saccades;
    // it comes to rest on the middle for the dive
    e[14] = clamp(0.62 * c.gazeX + 0.55 * saccade(t, 0), -1, 1) * LOOK * calm;
    e[15] = clamp(0.62 * c.gazeY + 0.55 * saccade(t, 1), -1, 1) * LOOK * calm;
    e[16] = t * 0.22;                                                                         // flow down the tunnel
    e[17] = sat;                                                                              // the camera draws back for the wheel…
    e[18] = Math.max(lotus, 0.3 * sun);                                                       // …and gives the aureole room
    e[19] = Math.sin(t * 0.45);                                                               // the camera's breath
    e[20] = t * 0.20;                                                                         // the iris rolls out of the pupil
    return e;
  },

  /**
   * The camera that frames it: the whole almond, lying across a wide frame or
   * upright in a tall one; further back for the aureole, and for the wheel of
   * small eyes as far as shows the whole of their orbit.
   */
  frame(aspect, e, cam) {
    const up = smooth(1.0, 0.8, aspect);                   // must match `turn` in the chunk
    const rest = Math.min(0.78, aspect / 1.75) * (1 - up) + Math.min(0.52, aspect / 1.12) * up;
    const wheel = Math.min(1 / 1.95, aspect / 3.40) * (1 - up) + Math.min(aspect / 1.95, 1 / 3.40) * up;
    const s = rest * (1 - 0.33 * e[18]);
    cam[0] = 0;
    cam[1] = 0;
    cam[2] = (s + (wheel - s) * e[17]) * (1 + 0.012 * e[19]);
    return cam;
  },
};
