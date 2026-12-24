// Guardian — the Evil Eye: one colossal eye is the whole world. Lids of ribbed
// candy over a ball of night glass (or pearl); on it the iris as a mandala — a
// lotus of ribbed petals whose reach is the spectrum, bead rings turning
// against each other, crooked fibres — round a pupil that is the portal.
// It looks about, blinks, and its rings counter-turn: it is not mirror-symmetric
// and must never be drawn through a fold.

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
#define E_SPIN    uE[12]     // creep of every ring (accumulates)
#define E_WHIRL   uE[13]     // the bead rings' swing to and fro
#define E_FLOW    uE[16]     // flow down the pupil's tunnel (accumulates)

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

const float IRIS  = 0.48;                  // iris radius
const vec2  ORBIT = vec2(2.00, 1.36);      // the lids have dissolved into the backdrop by here
const vec3  VOIDC = vec3(0.004, 0.004, 0.016);

// Palette slot i, ph of a slot further on, and turned by the kick's ring where
// one is passing: what candy(i, ph) is to the other worlds. (This one paints
// from fixed slots, so its colours keep their places whatever the time.)
vec3 yPal(float i, float ph) {
  float x = i + ph + gTurn, k = floor(x);
  return mix(uPal[int(mod(k, 8.0))], uPal[int(mod(k + 1.0, 8.0))], ss(0.28, 0.72, x - k));
}
// A paint on its way from one palette slot to another: the face keeps
// changing, and a colour is never switched.
vec3 yPaint(vec2 s, float ph) { return mix(yPal(floor(s.x + 0.5), ph), yPal(floor(s.y + 0.5), ph), G_MIX); }
vec3 yPaint(vec2 s) { return yPaint(s, 0.0); }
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

// A ring of n beads at radius R from polar coordinates already in hand (an in
// turns): the distance to the nearest bead's centre, and which bead it is.
float yRing(float an, float r, float R, float n, float flow, out float idx) {
  n = max(n, 1.0);
  float a = an * n + flow;
  float i = floor(a);
  idx = mod(i, n);
  return length(vec2((a - i - 0.5) * (TAU * R / n), r - R));
}

// Ribs across a form just laid, as the kit's, but the crease between two ribs
// is rounded to the size of a pixel (a crease finer than that only glitters)
// and ribs too fine to draw flatten out. ph: one rib per unit; px: a pixel, in ribs.
void yRibs(float cov, float ph, float depth, float px) {
  float s = sin(PI * fract(ph));
  float k = clamp(2.5 * px, 0.07, 1.0);
  float b = sqrt(sqrt((s * s + k * k) / (1.0 + k * k)));
  cov *= ss(0.75, 0.30, px);
  gH -= cov * depth * (1.0 - b);
  gCol *= 1.0 - cov * 0.42 * (1.0 - b);
  if (gWorn) gEdge = max(gEdge, cov * 0.62 * (1.0 - b));     // (the grooves between ribs are edges too)
}
// Which of a ring's n beads are lamps: about every third, and the kicks walk
// them round it (dir: which way). A whole number goes round, whatever n is.
float yLamps(float id, float n, float dir) { return walk(dir * id * max(floor(n / 3.0 + 0.5), 1.0) / max(n, 1.0)); }

// What lies beyond the lids: the void or a sky, a few stars, the aureole's light.
vec3 yBackdrop(vec2 q, vec2 e, float ko, out vec3 skyTop, out vec3 skyLow) {
  float m = G_SKY;
  vec3 top = mix(mix(vec3(0.13, 0.35, 0.86), vec3(0.30, 0.27, 0.72), clamp(m, 0.0, 1.0)), vec3(0.22, 0.09, 0.46), clamp(m - 1.0, 0.0, 1.0));
  vec3 low = mix(mix(vec3(0.60, 0.80, 0.98), vec3(1.00, 0.62, 0.40), clamp(m, 0.0, 1.0)), vec3(0.96, 0.44, 0.66), clamp(m - 1.0, 0.0, 1.0));
  skyTop = mix(top, VOIDC, uVoid);
  skyLow = mix(low, vec3(0.030, 0.020, 0.080), uVoid);
  if (ko < 0.74) return VOIDC;                              // behind the eye: never seen
  vec3 col = mix(mix(low, top, ss(-2.6, 2.6, q.y)), VOIDC, uVoid);
  // stars, when the sky is dark enough to carry them
  float dark = ss(0.55, 0.15, dot(skyTop, vec3(0.33)));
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

// The pupil: dark at its rim, as a pupil must be, and down it a tunnel of
// beads in log-polar rings (the same rings at every scale, so the fall into it
// never ends) with the light of the next world at its far end.
// inset: distance inside the pupil's edge. cc: coverage of the opening.
void yPupil(float r, float an, float inset, float cc) {
  float disc = clamp(uDisc, 1e-6, 0.1);
  float lr = log(r);
  float farK = 1.0 - clamp((lr - log(disc)) / (log(0.30) - log(disc)), 0.0, 1.0);    // 1 at the far end
  float deep = ss(0.12, 0.75, farK);                         // alight with depth
  float woken = max(deep, 0.80 * ss(120.0, 380.0, onScreen(0.30)));      // ...and its beads wake as we fall in: a pupil is dark from outside only
  vec3 swirl = mix(uPal[2], uPal[1], 0.5 + 0.5 * sin(TAU * (an * 2.0 + lr * 0.40) - uTime * 0.3));
  vec3 wall = mix(vec3(0.016, 0.010, 0.040), swirl * 0.55, 0.04 + 0.58 * deep);
  wall *= 0.35 + 0.65 * ss(0.0, 0.06, inset);
  gCol = mix(gCol, wall, cc);
  gH = mix(gH, gB, cc);
  gGl = mix(gGl, 0.12, cc);                                  // matt: a glossy wall draws a hair of light round the rim
  tagBare(cc);
  gEm *= 1.0 - cc;
  if (r > disc * 1.05) {
    const float NB = 16.0, LS = TAU / NB;
    float Rp = r + inset;
    float fl = lr / LS - E_FLOW;
    float ring = floor(fl);
    float ta = an * NB + fract(ring * 0.31) + 0.5 * mod(ring, 2.0);       // each ring turned a little: a spiral
    vec2 l = vec2(fract(ta) - 0.5, fract(fl) - 0.5) * LS * r;
    // a bead is whole once well inside the rim (they come out from under it) and well clear
    // of the window; too small to draw it is dim, then gone: the last of the tunnel is dark round its star
    float rc = r * exp((0.5 - fract(fl)) * LS);                           // where this bead's centre is
    float rb = 0.40 * LS * r * ss(0.3, 1.6, (Rp - rc) / (0.40 * LS * rc)) * ss(1.05, 1.6, rc / disc);
    float big = woken * ss(1.2, 4.0, rb / gPx);
    vec3 bc = candy(ring, 0.0) * mix(0.07, 1.05, big);
    float cb = tagBead(big * putOrn(ySmall(length(l) - rb, rb), max(rb, 1e-5), bc, 0.30 + 0.60 * big), ring * 7.3 + floor(ta), rb);
    if (cb * L_EMIS > 0.0) gEm += bc * cb * (L_EMIS * 0.55 * farK * ss(16.0, 5.0, onScreen(rb)));     // (the beads nearest the light take it up, while they are small)
    // ...and seed pearls in the gaps
    ring = floor(fl + 0.5);
    ta = an * NB + fract(ring * 0.31) + 0.5 * mod(ring, 2.0) + 0.5;
    l = vec2(fract(ta) - 0.5, fract(fl + 0.5) - 0.5) * LS * r;
    rc = r * exp((0.5 - fract(fl + 0.5)) * LS);
    rb = 0.17 * LS * r * ss(0.3, 1.6, (Rp - rc) / (0.17 * LS * rc)) * ss(1.05, 1.6, rc / disc);
    big = woken * ss(1.2, 4.0, rb / gPx);
    tagBead(big * putOrn(ySmall(length(l) - rb, rb), max(rb, 1e-5), yPal(7.0, 0.0) * mix(0.08, 0.90, big), 0.30 + 0.60 * big), ring * 5.1 + floor(ta) + 300.0, rb);
  }
  // the light at the far end (the next world, once it is big enough to draw)
  float dg = ss(disc + gPx, disc - gPx, r);
  gEm += GLOW * (1.6 * dg + 0.45 * exp(-max(r / disc - 1.0, 0.0) * 1.4) + 0.03 * farK) * cc;
}

vec3 world(vec2 q) {
  float tm = uTime, mids = uAudio.y;
  // the kick as light: let go once the iris fills the picture (the dive), where it would flash the whole frame
  float beat = uAudio.w * ss(0.7, 2.2, gPx * uRes.y);
  // The eye lies along the longer side of the picture: across a wide frame,
  // upright in a tall one (frame(), below, makes the same choice).
  float turn = 0.5 * PI * ss(1.0, 0.8, uRes.x / max(uRes.y, 1.0));
  vec2 e = rot(q, -turn);                               // the eye's own frame: x along the lids
  vec2 pe = rot(E_THROAT, -turn);                       // the pupil's place in it
  float ko = length(e / ORBIT);                         // 0 at the centre ... 1 where the eye ends

  vec3 skyTop, skyLow;
  vec3 bg = yBackdrop(q, e, ko, skyTop, skyLow);
  kitReset();
  ripple(length(e - pe));                               // a kick lands in the pupil, and its ring runs out over iris, petals and lids
  float lid = E_LID;
  vec3 irisCol = yPaint(G_IRIS);
  float hot = E_SUN * (0.62 + 0.38 * uVoid);                // the sun's own light (less of it against a bright sky)

  // ── the aureole: rays standing out from behind the lids, their reach the spectrum ──
  float rays = ss(0.35, 1.0, E_RAD) * (1.0 - E_SAT) * (1.0 - E_SUN);   // (never where the small eyes go, nor round the sun: it has its flames)
  if (rays > 0.004 && ko > 0.70) {
    float idx, n = max(G_RAYN, 4.0), sec = TAU / n;
    vec2 sl = polarRep(e, n, tm * 0.012, idx);
    float ang = idx * sec - tm * 0.012;                               // this ray's own bearing
    float r0 = 0.80 / length(vec2(sin(ang), cos(ang)) / ORBIT);       // its root, under the lids' last rolls
    float tall = mod(idx, 2.0) < 0.5 ? 1.0 : 0.58;                    // long and short by turns
    float L = rays * tall * (0.55 + 0.70 * spec(0.92 * abs(cos(2.0 * ang))) + 0.08 * E_KICK);
    float wid = 0.40 * sec * r0 * (0.55 + 0.45 * tall);
    if (L > 0.01) {
      float t;
      float sd = sdFang(sl, vec2(0.0, r0), vec2(0.0, r0 + L), wid, 0.004, t);
      float flow = -L_FLOW * 2.4 * t;                                 // (flow: bands of colour climb the rays)
      vec3 c = mix(yPal(6.0, flow), yPal(0.0, flow), ss(0.0, 0.70, t));
      c = mix(c, yPal(7.0, flow), ss(0.70, 1.0, t) * 0.55);
      float cv = putForm(sd, mix(wid, 0.004, t), c, 0.55);
      if (cv > 0.0) {
        yRibs(cv, t * L / 0.060, wid * 0.10 * (1.0 - t), gPx / 0.060);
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
      // it opens as it comes, and blinks in its own time
      lid = 0.78 * ss(0.25, 1.0, g) * (1.0 - pow(max(sin(tm * 0.61 + idx * 1.7), 0.0), 40.0));
    }
  }

  if (ko < 1.0) {
    float A = max(G_LONG, 0.5);
    float b = 0.69 * A * G_OPEN * lid;                  // half the opening across the eye
    // as they close the lids meet on the pupil: no lid ever crosses the portal
    float seam = pe.y / max(1.0 - pe.x * pe.x / (A * A), 0.5) * ss(0.5, 0.0, lid);
    float dU = yArc(e, A, b + seam), dL = yArc(vec2(e.x, -e.y), A, b - seam);
    float sdA = max(dU, dL), ends = max(abs(e.x) - A, 0.0);   // the lid opening, negative inside; and how far past its corners, where there is only lid
    float dome = 0.40 * (1.0 - ko * ko);                // the ball's own curve, which the lids ride too

    if (sdA + ends < 2.0 * gPx) {
      // ── the ball ──
      vec2 v = rot(e - pe, turn);                       // the iris' frame keeps the picture's own up
      v = dot(v, v) > 0.0 ? v : vec2(0.0, 1e-6);
      float r = max(length(v), 1e-6);
      float an = atan(v.x, v.y) / TAU;                  // turns; 0 is straight up
      float Rp = IRIS * (0.25 + 0.30 * E_PUPIL);        // the pupil
      float x = r / IRIS;
      float cornea = dome + IRIS * 0.24 * sqrt(max(1.0 - x * x, 0.0));
      gA = 1.0; gEm = vec3(0.0);                        // (opaque: no ray behind it shows through)
      tagBare(1.0); tagFilm(1.0, 0.25);

      if (r < Rp - 2.0 * gPx) {
        // deep in the pupil nothing shows but the tunnel (for most of a dive
        // this is the whole frame, so nothing else is worked out here)
        gB = cornea; gH = cornea;
      } else {
        float Wd = IRIS - Rp;                           // the iris' width: what lies on it is laid out in this
        float sw = 0.86 + 0.40 * E_SWELL;               // beads swell with the bass

        vec3 pearl = mix(uPal[7], mix(uPal[7], uPal[1], 0.5), ss(0.30, 1.0, ko) * 0.75);
        vec3 night = mix(yDark(uPal[3], 0.20), yDark(uPal[2], 0.07), ss(0.15, 0.85, ko));
        gCol = mix(pearl, night, G_SCLERA) * (1.0 - 0.75 * E_SUN);    // (alight, the iris has the ball in its shade)
        gB = dome; gH = dome; gGl = 0.92;
        gEm += irisCol * 0.07 * exp(-max(r - IRIS, 0.0) * 5.0);        // the flower's own light on the glass

        // ── petals: two rows round the iris; their reach is the spectrum ──
        float reach = G_PETL * (0.42 + 0.58 * E_BLOOM);
        if (r > IRIS * 0.90 && r < IRIS + 2.0 * reach + 0.32) {
          for (int k = 0; k < 2; k++) {
            float fk = float(k);
            float sec = 1.0 / max(k == 0 ? G_PETN.x : G_PETN.y, 4.0);
            float ro = E_SPIN * (k == 0 ? 0.030 : -0.045) + fk * 0.5 * sec;
            float a1 = (an + ro) / sec;
            float idx = floor(a1 + 0.5);
            float al = (a1 - idx) * sec * TAU;
            vec2 sl = vec2(sin(al), cos(al)) * r;                       // this petal's frame, y outward
            float bear = (idx * sec - ro) * TAU;                        // its bearing
            // bass on the diagonals, air on the axes: four arms that pump with the kick
            float sp = spec(0.92 * abs(cos(2.0 * bear)));
            float L = reach * (k == 0 ? G_PETG.x : 0.60 * G_PETG.y) * (0.60 + 1.05 * sp + 0.20 * E_KICK)
                    * (1.0 + 0.05 * E_WIND * sin(tm * 29.0 + idx * 2.4) + 0.10 * E_SUN * sin(tm * 7.0 + idx * 1.9));
            float r0 = IRIS * 0.95;
            if (L > 0.004 && r < r0 + L + 0.32) {                       // within its reach, or its shadow's
              float hl = 0.5 * L;
              float hw = min(0.80 * (r0 + hl) * tan(PI * sec), hl * 0.60);
              float t = clamp((sl.y - r0) / L, 0.0, 1.0);
              vec2 pc = sl - vec2(1.1 * hw * E_WIND * t * t, r0 + hl); // wound up, the petals lean like a pinwheel
              float Rq = (hl * hl + hw * hw) / (2.0 * hw);              // a lens: two arcs, tip to tip...
              float og = 1.0 - 0.46 * t * t;                            // ...drawn in toward the tip: a lotus point
              float sd = (length(vec2(abs(pc.x) / og + Rq - hw, pc.y)) - Rq) * og;
              // the back row lies on the ball, the front row over it at a height of its own
              // (flow: colour runs out along the petals, the two rows out of step; light comes through them)
              float flow = -L_FLOW * (1.6 * t + 1.5 * fk);
              vec3 pcol = mix(yPaint(k == 0 ? G_BACK : G_FRONT, flow), yPal(k == 0 ? 7.0 : 6.0, flow), ss(0.32, 1.0, t));
              pcol = mix(pcol, mix(yPal(6.0, 0.0), yPal(1.0, 0.0), t), 0.85 * E_SUN);   // alight, they are flames
              float cv = tagThin(putLift(ySmall(sd, hw), hw * 0.70, dome + 0.055 * fk, pcol, 0.26), 0.8);
              tagFilm(cv, 0.6);
              if (cv > 0.0) {
                // veins: soft chevrons off a crease down the middle, neither finer
                // than a pixel, and gone before they reach the petal's edge
                float fine = ss(1.5, 4.0, 0.050 / gPx) * ss(0.0, 0.45, -sd / hw);
                float ax = sqrt(pc.x * pc.x + 4.0 * gPx * gPx);
                float vv = 0.5 + 0.5 * cos(TAU * (sl.y - 1.3 * ax) / 0.050);
                float w2 = hw * hw * 0.03;
                float mid = exp(-pc.x * pc.x / (w2 + 3.0 * gPx * gPx)) * sqrt(w2 / (w2 + 3.0 * gPx * gPx));
                gH -= cv * hw * (0.09 * vv * fine + 0.22 * mid);
                gCol *= 1.0 - cv * 0.28 * vv * fine;
                gEm += pcol * cv * hot * (0.06 + 0.22 * t);
                burn(cv, pcol, t, hw, 0.08 + 0.80 * sp);
              }
            }
          }
        }

        // ── the iris ──
        if (r < IRIS + 0.24) {
          float f = (r - Rp) / Wd;                                  // 0 at the pupil's lip ... 1 at the limbus
          float ci = cover(r - IRIS, 0.04);
          if (ci > 0.0) {
            vec3 ic = mix(irisCol, uPal[3] * 0.85, ss(0.42, 1.0, f));
            ic = mix(uPal[0], ic, ss(0.06, 0.40, f));
            gCol = mix(gCol, ic, ci);
            gB = mix(gB, cornea, ci);
            gH = mix(gH, gB, ci);
            gGl = mix(gGl, 0.55, ci);
            tagBare(ci); tagFilm(ci, 0.35);
            // fibres: fine crooked ribs, twice as many beyond the mid rope; tension winds them into a spiral
            float nf = G_FIB * (f < 0.5 ? 0.5 : 1.0);
            float crook = 0.24 * sin(f * 9.0 + an * TAU * 7.0 + G_SEED) + 0.10 * mids * sin(f * 15.0 - tm * 1.3 + an * TAU * 3.0);
            yRibs(ci * G_FIBG, an * nf + crook + 2.6 * E_WIND * (1.0 - f) * (1.0 - f), Wd * 0.045, nf * gPx / (TAU * r));
            // the iris takes the kick as light; alight, it is a sun, its fibres rays
            float ray = 0.5 + 0.5 * cos(TAU * (an * nf + crook));
            vec3 sun = mix(uPal[6], uPal[0], f);
            gCol = mix(gCol, sun * 0.55, 0.90 * E_SUN * ci);
            gEm += (irisCol * ss(1.0, 0.45, f) * (0.03 + 0.36 * beat) * (1.0 - E_SUN)
                  + sun * hot * (0.34 + 0.14 * beat) * mix(1.0, 0.45 + 0.75 * ray, G_FIBG)) * ci;
          }
          // a rope round the middle
          float wm = 0.040 * Wd;
          float cm = putOrn(abs(r - (Rp + 0.50 * Wd)) - wm, wm, yPal(0.0, 0.0), 0.85);
          if (cm > 0.0) yRibs(cm, an * 72.0 - E_SPIN * 2.0, wm * 0.40, 72.0 * gPx / (TAU * r));
          // beads near the pupil, turning one way...
          float id;
          float rb = 0.085 * Wd * sw * G_BEADG * (1.0 + 0.28 * gWave);
          float db = yRing(an, r, Rp + 0.27 * Wd, G_BEADN, E_SPIN * 2.2 + E_WHIRL, id);
          float lit = 0.30 + 0.90 * X_BEAT;                         // (about every third bead of the rings is a lamp, burning on the beat)
          vec3 bc = candy(id * 3.0, 0.0);
          float cb = tagBead(putOrn(ySmall(db - rb, rb), max(rb, 1e-4), bc, 0.92), id * 3.1 + 7.0, rb);
          lamp(cb, bc, db / max(rb, 1e-4), rb, lit * yLamps(id, G_BEADN, 1.0));
          // ...the limbus: a dark band with its own height over the petals' roots,
          // and pearls set in it turning the other
          float RL = IRIS + 0.030;
          putLift(abs(r - RL) - 0.050, 0.050, dome + 0.075, yDark(uPal[3], 0.14), 0.75);
          rb = 0.022 * sw * G_PEARLG * (1.0 + 0.28 * gWave);
          db = yRing(an, r, RL, G_PEARLN, -E_SPIN * 2.8 - 1.5 * E_WHIRL, id);
          bc = yPal(mod(id, 4.0) < 0.5 ? 0.0 : 7.0, 0.0);
          cb = tagBead(putOrn(ySmall(db - rb, rb), max(rb, 1e-4), bc, 0.95), id * 5.7 + 90.0, rb);
          lamp(cb, bc, db / max(rb, 1e-4), rb, lit * yLamps(id, G_PEARLN, -1.0));
          if (db < rb * 2.4) {                                      // highs: a few of the pearls catch the light
            float hh = hash11(id + G_SEED);
            gEm += vec3(1.0, 0.97, 0.90) * (E_GLINT * 0.8 + E_SUN) * glint(sin(tm * (3.0 + 5.0 * hh) + hh * 40.0), 6.0) * ss(rb * 2.4, 0.0, db);
          }
          // the pupil's lip
          float lw = 0.060 * Wd;
          float cp = putForm(abs(r - Rp - lw) - lw, lw, mix(yPal(0.0, 0.0), yPal(7.0, 0.0), 0.25), 0.80);
          if (cp > 0.0) yRibs(cp, an * 48.0 + E_SPIN * 1.5, lw * 0.30, 48.0 * gPx / (TAU * r));
        }

        // ── the sun: the fibres let go of the limbus and stream out as flames ──
        if (E_SUN > 0.003 && r > IRIS * 0.96) {
          float tongue = 0.22 + 0.50 * (0.5 + 0.5 * sin(TAU * an * 7.0 + tm * 0.9 + 1.7 * sin(TAU * an * 3.0 - tm * 0.6)));
          float fl = (r - IRIS) / (tongue * E_SUN);                 // 0 at the limbus ... 1 at this tongue's tip
          float hair = 0.5 + 0.5 * cos(TAU * (an * G_FIB * 0.5 + 0.5 * sin(r * 14.0 - tm * 5.0 + an * TAU * 5.0)));
          hair = mix(0.5, hair * hair, G_FIBG);
          gEm += mix(uPal[6], uPal[1], ss(0.0, 0.9, fl)) * ss(1.0, 0.0, fl) * ss(IRIS * 0.96, IRIS * 1.04, r) * (0.25 + 0.75 * hair) * hot * 0.62;
        }
      }

      // ── the pupil ──
      if (r - Rp < gPx) yPupil(r, an, Rp - r, clamp(0.5 - (r - Rp) / gPx, 0.0, 1.0));

      // the sky on the cornea: an arc of light up and to the left, a small
      // second light opposite (both out on the iris: never over the pupil)
      if (r > 0.08 && r < IRIS) {
        float arc = ss(0.050, 0.026, abs(x - 0.76)) * ss(0.105, 0.060, abs(an + 0.115));
        float dot2 = ss(0.036, 0.022, length(v - vec2(0.55, -0.57) * IRIS) / IRIS);
        gEm += vec3(1.0, 0.98, 0.94) * (0.62 * arc + 0.45 * dot2) * (0.62 + 1.0 * E_GLINT) * (1.0 - 0.7 * E_SUN);
      }
    }

    // ── the lids: rolls of ribbed candy that follow the opening and lie over everything ──
    if (sdA > -0.60) {
      gCol *= (0.60 + 0.40 * ss(0.0, 0.30, -dU)) * (0.60 + 0.40 * ss(0.0, 0.30, -dL));   // their shadows on the ball
      float cl = 1.0;
      if (sdA < gPx) cl = cover(-ySmall(sdA, b) - ends, 0.08);     // (shut, they leave no hair of an opening)
      if (cl > 0.0) {
        const float LW = 0.055, PITCH = 0.115;
        float d = max(sdA, 0.0);
        // this lid's own frame: it lies above an arc of its own
        vec2 m = dU > dL ? e : vec2(e.x, -e.y);
        float bE = dU > dL ? b + seam : b - seam;
        bE = bE < 0.0 ? min(bE, -1e-3) : max(bE, 1e-3);
        float Rv = (A * A + bE * bE) / (2.0 * bE);
        float den = m.y + Rv - bE;
        float s = Rv * atan(m.x / (abs(den) > 1e-4 ? den : 1e-4));  // arc length along the lid from its middle
        float dr = (d - 2.0 * LW) / PITCH;                        // in rolls, out from the rim
        float row = floor(dr);
        float past = max(dr - 1.0, 0.0);
        float dim = 1.0 / (1.0 + 0.10 * past * past);              // the rolls sink into the dark, away from the opening
        vec3 lc;
        float lh, sph, pitch = 0.062, seg = 1.0;
        float le = 0.0, lf = 0.55, flow = -L_FLOW * (1.3 * abs(s) + 0.9 * row);   // (its edge and film; flow: colour runs along the rolls to the corners, roll after roll out of step)
        if (dr < 0.0) {                                           // the rim: a tube of the palette's metal
          float x1 = d / LW - 1.0;
          lh = sqrt(max(1.0 - x1 * x1, 0.0));
          lc = yPal(0.0, flow) * (0.56 + 0.44 * lh);
          le = ss(0.45, 1.0, abs(x1)); lf = 1.0;
          lh *= LW;
          sph = s / 0.046 + E_SPIN * 2.0;
          pitch = 0.046;
        } else if (row == 1.0) {                                  // a bed for the pearls
          lc = yDark(uPal[3], 0.07); lh = 0.0; sph = 0.0; seg = 0.0; lf = 0.0;
        } else {                                                  // one roll of its own colour, then deep and body, roll after roll
          float fr = fract(dr);
          float b2 = sqrt(max(4.0 * fr * (1.0 - fr), 0.0));
          lh = 0.034 * b2;
          lc = (row < 0.5 ? yPaint(G_ROLL, flow) : mod(row, 2.0) < 0.5 ? yPal(2.0, flow) : yPal(3.0, flow) * 1.25) * (0.50 + 0.50 * b2);
          le = ss(0.80, 0.25, b2) * dim;
          sph = s / 0.062 + E_SPIN * (mod(row, 2.0) < 0.5 ? -1.6 : 1.6) + row * 0.37;
        }
        lc *= (1.0 - 0.30 * E_SUN) * mix(1.0, dim, uVoid);         // (against a sky they keep their colour to the last)
        // the lids thin out toward the eye's end, over whatever stands behind them
        float al = ss(1.0, 0.76, ko);
        float tot = al + gA * (1.0 - al);
        float wl = cl * al / max(tot, 1e-4);
        gCol = mix(gCol, lc, wl);
        gB = mix(gB, 0.62 + dome + lh, wl);
        gH = mix(gH, gB, wl);
        gGl = mix(gGl, 0.60, wl);
        gEm *= 1.0 - wl;
        if (gWorn) { gEdge = mix(gEdge, le, wl); gTag = mix(gTag, vec4(0.5, 0.0, 0.0, lf), wl); }
        gA = mix(gA, tot, cl);
        float ga = gA;                                            // (what is set on the lids thins out with them)
        yRibs(wl * seg, sph, 0.012, gPx / pitch);
        if (seg < 0.5) {                                          // the pearls, creeping along the lid
          float pa = s / PITCH + E_SPIN * 0.9;
          vec2 l = vec2(fract(pa) - 0.5, dr - 1.5) * PITCH;
          float pi = floor(pa), pr = 0.42 * PITCH * (1.0 + 0.16 * gWave), pd = length(l);
          vec3 tint = yPal(mod(pi, 3.0) < 0.5 ? 4.0 : 7.0, 0.0);
          float cb = tagBead(putOrn(ySmall(pd - pr, pr), pr, tint, 0.95), pi * 3.7 + (dU > dL ? 0.0 : 500.0), pr);
          gEm += tint * 0.22 * beat * al * cb;                    // (they take the kick as light)
          lamp(cb * al, tint, pd / pr, pr, (0.25 + 0.90 * X_BEAT) * walk(pi / 3.0));
        }
        // lashes: cones standing out from the rim, longest over the middle of the eye
        if (G_LASH > 0.01 && d < 0.50) {
          const float LP = 0.21;
          float li = floor(s / LP + 0.5);
          float lx = li * LP / A;
          float len = 0.42 * G_LASH * ss(0.0, 0.5, 1.0 - abs(lx) / 0.92) * ss(0.6, 1.5, 0.034 / gPx);
          len *= ss(0.98, 0.80, length(vec2(li * LP, bE * (1.0 - lx * lx) + 0.05 + len) / ORBIT));   // (they end where the lids do)
          if (len > 0.002) {
            float t;
            float ra = 0.034 * ss(0.0, 0.10, len);
            float sd = sdFang(vec2(s - li * LP, d), vec2(0.0, 0.05), vec2(0.06 * len * clamp(li, -4.0, 4.0), 0.05 + len), ra, 0.12 * ra, t);
            float fl = -L_FLOW * 1.8 * t;
            vec3 c = mix(yPal(0.0, fl), yPal(6.0, fl), t);
            float cv = putLift(ySmall(sd, ra), max(ra * mix(1.0, 0.12, t), 1e-5), 0.70 + dome, c, 0.70);
            burn(cv * al, c, t, ra, 0.20 + 1.20 * X_HIGH);         // (their tips burn on the highs)
          }
        }
        // light: the seam between lids nearly shut, brightest where the pupil
        // is behind it; and the sun in the iris pouring out over the rolls
        gA = ga;
        float slit = ss(0.30, 0.0, lid) * exp(-d / 0.040) * (0.34 + 0.50 * exp(-(s - pe.x) * (s - pe.x) / 0.09));
        gEm += (mix(irisCol, uPal[7], 0.30) * slit + mix(uPal[6], uPal[0], ss(0.0, 0.5, d)) * hot * 0.26 * exp(-d * 2.4) * (0.30 + 0.70 * lh / 0.034)) * wl * al;
      }
    }
  }
  gCol *= mix(0.74, 1.0, uVoid);                           // (under a bright sky its paint is deeper, or it would wash out)
  gA *= show; gEm *= show;
  return shade(bg, skyTop, skyLow);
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

// Which palette slots a face paints with: iris, back petals, front petals, the lids' first roll.
const PAINTS = [
  4, 1, 5, 1,       // a cool iris in a hot and fresh lotus
  5, 2, 6, 1,       // a fresh iris, deep petals tipped bright
  1, 4, 6, 2,       // a hot iris: the wrathful one
  0, 2, 4, 1,       // a warm iris, a cat's
  4, 6, 1, 2,       // cool, in a bright and hot lotus
];

// The j-th face of the eye that woke as `seed`: face 0 is the one it wakes with.
function face(seed, j, g) {
  const r = rng(seed * 7919 + j * 15485863 + 13);
  for (let i = 0; i < 8; i++) r();
  const R = (lo, hi) => lo + (hi - lo) * r();
  g.fill(0);
  g[0] = Math.floor(R(0, 8));                      // palette shift: the bead ring, the tunnel, the aureole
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
  const p = 4 * Math.floor(R(0, PAINTS.length / 4 - 0.001));
  g[23] = PAINTS[p]; g[25] = PAINTS[p + 1]; g[27] = PAINTS[p + 2]; g[29] = PAINTS[p + 3];
  return g;
}

// A count cannot drift. What it counts folds away (its size runs to zero), the
// count changes unseen, and it unfolds again: each in its own part of the morph.
function renew(g, a, b, f, count, size, at) {
  g[count] = f < at ? a[count] : b[count];
  g[size] = a[count] === b[count] ? 1 : smooth(0.02, 0.20, Math.abs(f - at));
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
  for (let i = 23; i < 31; i += 2) { g[i] = a[i]; g[i + 1] = b[i]; }
  // what stays as it woke: whatever is counted out in the open, and what the stars hang on
  g[18] = first[18]; g[19] = first[19]; g[20] = first[20]; g[22] = first[22];
  g[21] = kind;
  return g;
}
const scratch = {};

export default {
  id: 'eye',
  chunk: CHUNK,
  diveAt: 0.80,
  morphRate: 0.05,            // a new face about every twenty seconds
  kinds: 3,                   // 0 the lotus and its aureole · 1 the iris alight, a sun · 2 satellites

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
