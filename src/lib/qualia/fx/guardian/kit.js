// Guardian — the GLSL every world program shares.
//
// The technique ("pillow relief"): no raymarch, no mesh. Every element is a 2D
// signed-distance primitive inflated into a pillow of height. `gB` is the
// smooth carrier surface (the big forms), `gH` the final height (carrier +
// ornaments), and the normal is just the height field's screen derivative —
// so any fold, zoom or warp of the domain is lit correctly for free, and a
// whole world costs one fragment pass.
//
// A world program is  HEAD + (KIT) + a world chunk + (its mandala) + MAIN.  The chunk defines
//   vec3 world(vec2 q)      — the colour at world point q
// and reads its events from uE[], its traits from uG[]. The portal (the point
// the next world lives in) is always uE[14..15]. Two things in uG[] belong to
// the kit: uG[0] is the palette shift candy() adds, and a world that calls
// rnd() keeps its two face seeds and their mix in uG[21..23].
//
// What the figure is made of is a look (plain, candy, neon, pearl: see
// ./material.js): twelve strengths per world, uM[], all of them lit in the
// kit's shade(). How a world's elements come to wear one is set out under
// "wearing a look" below.

/** Event / genome slots per world. */
export const NP = 40;
/** Log-spaced spectrum bands handed to the shaders. */
export const NSPEC = 32;
/** A world is this many times the size of the one in its portal. */
export const ZOOM = 600;

// One vertex shader for both jobs: the whole frame (a single big triangle), or
// a disc — the window onto the next world, drawn nearer than the frame so the
// depth test spares the outer world from shading what the window covers.
export const WORLD_VERT = /* glsl */`#version 300 es
precision highp float;
uniform vec4 uGeom;        // xy centre, z radius (screen units; <= 0: the whole frame), w aspect
void main() {
  if (uGeom.z <= 0.0) {
    gl_Position = vec4(gl_VertexID == 2 ? 3.0 : -1.0, gl_VertexID == 1 ? 3.0 : -1.0, 0.5, 1.0);
  } else {
    int tri = gl_VertexID / 3;
    int k = gl_VertexID - tri * 3;
    float a = (float(tri) + (k == 2 ? 1.0 : 0.0)) * (6.28318531 / 48.0);
    // a 48-gon drawn just outside the circle it stands for
    vec2 d = k == 0 ? vec2(0.0) : vec2(cos(a), sin(a)) * (uGeom.z * 1.0022);
    gl_Position = vec4((uGeom.x + d.x) / uGeom.w, uGeom.y + d.y, 0.0, 1.0);
  }
}`;
/** Vertices to draw for the disc form of WORLD_VERT. */
export const DISC_VERTS = 48 * 3;

export const HEAD = /* glsl */`#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
out vec4 outColor;

#define NP ${NP}
#define NSPEC ${NSPEC}
#define PI  3.14159265
#define TAU 6.28318531

uniform vec2  uRes;        // target size, px
uniform float uTime;       // this world's clock (wound by the music; it starts when the world is dealt)
uniform vec3  uCam;        // camera: centre xy (screen units: y up, half-height 1), scale
uniform float uRole;       // 0 the world we are in · 1 the world in its portal
uniform vec4  uWin;        // the portal's window on screen: centre xy, radius, how resolved (0 only light … 1 the picture)
uniform float uRing;       // how present that window is (0 too small to see … 1)
uniform float uDisc;       // that window's radius in this world's own units
uniform float uE[NP];      // events: envelopes the director moves
uniform float uG[NP];      // genome: this world's traits
uniform vec3  uPal[8];     // palette
uniform float uFlow;       // palette phase: colours march along their index
uniform float uSpec[NSPEC];// spectrum, bass → air
uniform vec4  uAudio;      // bass, mids, highs, kick
uniform float uVoid;       // 0 a bright sky … 1 near-black, to screen-blend over another layer
uniform float uM[12];      // the look this world wears: a strength per material term (L_* below); all 0 is the plain picture
uniform float uMx[8];      // what the looks move by: slow drivers, the same for every world (X_* below)
uniform vec4  uKick;       // seconds since each of the last four kicks

#define E_THROAT vec2(uE[14], uE[15])

// The look's strengths, 0..1 each, eased per world by the director. With every
// one of them at 0 a program draws exactly the picture it drew without them.
#define L_FLOW   uM[0]     // colour runs along an element instead of sitting on it
#define L_CHASE  uM[1]     // the palette steps on with every kick (the director's to keep: it is wound into uFlow)
#define L_IRI    uM[2]     // a thin film: the paint's hue turns toward each pillow's edge
#define L_PEARL  uM[3]     // glossy paint turns to mother-of-pearl
#define L_WAVE   uM[4]     // a kick sends a ring across the figure
#define L_SPARK  uM[5]     // beads flare on the highs
#define L_DEPTH  uM[6]     // deeper, wider contact shadows; the big forms shade themselves
#define L_RIM    uM[7]     // two coloured lights circling behind the figure
#define L_SSS    uM[8]     // light through whatever is thin
#define L_EMIS   uM[9]     // lamps, burning tips, glowing hubs
#define L_NEON   uM[10]    // the body dark, every pillow outlined in its own paint
                           // (uM[11] is spare)
// …and their drivers. None of them ever steps; each wraps where it says.
#define X_RIM    uMx[0]    // where the rim lights stand, radians (wraps at TAU)
#define X_FILM   uMx[1]    // the film's drift, in turns of the hue wheel (wraps at 1)
#define X_LAMP   uMx[2]    // the lamps' walk along their rings, in lamps: a third of the way with every kick (wraps at 1)
#define X_BASS   uMx[3]    // bass, highs and the kick with more mass than uAudio gives them:
#define X_HIGH   uMx[4]    //   whatever glows by them breathes, and never blinks
#define X_BEAT   uMx[5]
                           // (uMx[6] and uMx[7] are spare)

const vec3 GLOW = vec3(1.0, 0.86, 0.62);     // the light at the far end of every portal

float gPx;                 // world units per pixel: every edge is antialiased against it
float gMatte;              // the figure's coverage at this pixel: what the frame's alpha carries (see MAIN)

// ── small maths ─────────────────────────────────────────────────────────────
// Hashes without sin() (after Dave Hoskins): only + * fract, which every GPU
// rounds the same way, so a bead is the same colour on every device.
float hash11(float n) {
  n = fract(n * 0.1031 + 0.0137);
  n *= n + 33.33;
  n *= n + n;
  return fract(n);
}
float hash21(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
// What may be written to a float target: finite, not negative, bounded. (One
// stray NaN would otherwise live in the trails for ever.)
vec3 safe(vec3 c) { return mix(clamp(c, 0.0, 64.0), vec3(0.0), isnan(c)); }
float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
             mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
}
// An element's own chance (this cone's reach, that tooth's length) in a world
// whose face keeps changing: the same element under two seeds, cross-faded, so
// one face turns into the next without a reshuffle. uG[21] and uG[22] are the
// seeds at either end of the morph, uG[23] how far between.
float rnd(float n) { return mix(hash11(n + uG[21]), hash11(n + uG[22]), uG[23]); }
float sq(float x) { return x * x; }
vec2 rot(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(c * v.x - s * v.y, s * v.x + c * v.y); }
vec3 hue(float h) { return 0.5 + 0.5 * cos(TAU * (h + vec3(0.0, 0.33, 0.67))); }
// smoothstep for either order of the edges (the built-in is only defined for a < b)
float ss(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
// min that rounds the crease where two shapes meet (k: how wide the blend is)
float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / max(k, 1e-6); return min(a, b) - h * h * k * 0.25; }
float spec(float x) {
  float f = clamp(x, 0.0, 0.999) * float(NSPEC - 1);
  int i = int(f);
  return mix(uSpec[i], uSpec[min(i + 1, NSPEC - 1)], fract(f));
}
// The sky's two colours at m: 0 day → 1 sunset → 2 dusk → 3 the void.
void skyCols(float m, out vec3 top, out vec3 low) {
  float a = clamp(m, 0.0, 1.0), b = clamp(m - 1.0, 0.0, 1.0), c = clamp(m - 2.0, 0.0, 1.0);
  top = mix(mix(mix(vec3(0.13, 0.35, 0.86), vec3(0.30, 0.27, 0.72), a), vec3(0.22, 0.09, 0.46), b), vec3(0.004, 0.004, 0.016), c);
  low = mix(mix(mix(vec3(0.60, 0.80, 0.98), vec3(1.00, 0.62, 0.40), a), vec3(0.96, 0.44, 0.66), b), vec3(0.030, 0.020, 0.080), c);
}
// Palette colour i. uG[0] shifts the whole palette per world; uFlow slides
// every colour toward the next one (it holds, then glides — never a hop).
vec3 candy(float i) {
  float x = floor(i) + uG[0] + uFlow;
  float k = floor(x);
  float f = ss(0.28, 0.72, x - k);
  return mix(uPal[int(mod(k, 8.0))], uPal[int(mod(k + 1.0, 8.0))], f);
}
`;

export const KIT = /* glsl */`
// ── the pillow kit ──────────────────────────────────────────────────────────
// A form stacks on the carrier and wipes the ornaments under it; an ornament
// sits on the carrier; a lift is a form at its own height.
vec3  gCol;                // paint
float gH, gB;              // height, carrier
float gGl;                 // gloss
float gA;                  // coverage (0 = background)
vec3  gEm;                 // light the surface gives off (may exceed 1)
vec3  gEo;                 // light from what is painted early, behind the figure: whatever is laid over it hides it
float gOut;                // distance to the nearest form, for whatever hugs the silhouette
// …and what a look needs to know of a pixel beyond its paint (see "wearing a look")
float gEdge;               // how near the outline of the topmost pillow this is: 1 on it … 0 well inside
vec4  gTag;                // x the bead's own number (0.5 on what is no bead) · y how far it may twinkle · z how thin it is · w how much of a film it wears
float gWave;               // the kick's ring here: 0 at rest … about 1 on its crest
float gTurn;               // …and how far it turns the palette here, in palette steps
float gKeep;               // how much of its own light this keeps in a look that darkens the body (0: none, as beads and tubes do)
float gWide;               // how much wider a look with depth lets every contact shadow fall (1: as painted)
bool  gWorn;               // is a look on that reads gEdge and gTag? (when none is, the paint calls leave them alone)

void kitReset() {
  gCol = vec3(0.0); gH = 0.0; gB = 0.0; gGl = 0.3; gA = 0.0; gEm = vec3(0.0); gEo = vec3(0.0); gOut = 1e3;
  gEdge = 0.0; gTag = vec4(0.5, 0.0, 0.0, 0.0); gWave = 0.0; gTurn = 0.0; gKeep = 0.0;
  gWide = 1.0 + 0.5 * L_DEPTH;
  gWorn = L_IRI + L_PEARL + L_SPARK + L_SSS + L_NEON > 0.0;
}

float cover(float sd, float w) {
  float cov = clamp(0.5 - sd / gPx, 0.0, 1.0);
  // contact shadow on whatever is underneath
  gCol *= 1.0 - (0.40 + 0.20 * L_DEPTH) * exp(-max(sd, 0.0) / w) * (1.0 - cov);
  gEo *= 1.0 - cov;
  return cov;
}
// What every paint call leaves for the look: the pillow's edge (a band half its
// radius wide, never under a pixel and a half) and a film as deep as its gloss.
// Whatever it covers loses its tags.
void wear(float cov, float sd, float r, float gloss) {
  if (!gWorn || cov <= 0.0) return;
  gEdge = mix(gEdge, 1.0 - ss(0.0, 0.5, -sd / max(r, 3.0 * gPx)), cov);
  gTag = mix(gTag, vec4(0.5, 0.0, 0.0, ss(0.40, 0.80, gloss)), cov);
  gKeep *= 1.0 - cov;
}
float putForm(float sd, float r, vec3 col, float gloss) {
  gOut = min(gOut, sd);
  float w = (r * 0.8 + gPx * 1.5) * gWide;
  if (sd > w * 3.5) return 0.0;
  float cov = cover(sd, w);
  if (cov <= 0.0) return 0.0;
  float t = clamp(-sd / r, 0.0, 1.0);
  float prof = sqrt(t * (2.0 - t));
  gCol = mix(gCol, col * (0.56 + 0.44 * prof), cov);
  gB += r * prof * cov;
  gH = mix(gH, gB, cov);
  gGl = mix(gGl, gloss, cov);
  gA = max(gA, cov);
  wear(cov, sd, r, gloss);
  return cov;
}
float putOrn(float sd, float r, vec3 col, float gloss) {
  float w = (r * 0.8 + gPx * 1.5) * gWide;
  if (sd > w * 3.5) return 0.0;
  float cov = cover(sd, w);
  if (cov <= 0.0) return 0.0;
  float t = clamp(-sd / r, 0.0, 1.0);
  float prof = sqrt(t * (2.0 - t));
  gCol = mix(gCol, col * (0.56 + 0.44 * prof), cov);
  gH = mix(gH, gB + r * prof, cov);
  gGl = mix(gGl, gloss, cov);
  gA = max(gA, cov);
  wear(cov, sd, r, gloss);
  return cov;
}
// A form at its own height, for whatever lies across other forms' edges (a
// tongue over teeth and chin): it leaves the carrier under it behind.
float putLift(float sd, float r, float base, vec3 col, float gloss) {
  gOut = min(gOut, sd);
  float w = (r * 0.8 + gPx * 1.5) * gWide;
  if (sd > w * 3.5) return 0.0;
  float cov = cover(sd, w);
  if (cov <= 0.0) return 0.0;
  float t = clamp(-sd / r, 0.0, 1.0);
  float prof = sqrt(t * (2.0 - t));
  gCol = mix(gCol, col * (0.56 + 0.44 * prof), cov);
  gB = mix(gB, base + r * prof, cov * ss(0.0, 0.22, t));
  gH = mix(gH, gB, cov);
  gGl = mix(gGl, gloss, cov);
  gA = max(gA, cov);
  wear(cov, sd, r, gloss);
  return cov;
}
// A form floating at its own height that leaves the carrier alone: what lives
// behind the figure (later forms stack as if it were not there), or anything
// that must not become ground for the forms painted after it.
float putFloat(float sd, float r, float base, vec3 col, float gloss) {
  float w = (r * 0.8 + gPx * 1.5) * gWide;
  if (sd > w * 3.5) return 0.0;
  float cov = cover(sd, w);
  if (cov <= 0.0) return 0.0;
  float t = clamp(-sd / r, 0.0, 1.0);
  float prof = sqrt(t * (2.0 - t));
  gCol = mix(gCol, col * (0.56 + 0.44 * prof), cov);
  gH = mix(gH, base + r * prof, cov);
  gGl = mix(gGl, gloss, cov);
  gA = max(gA, cov);
  wear(cov, sd, r, gloss);
  return cov;
}
// A full dome: k is 0 at the centre, 1 at the rim.
float putDome(float sd, float k, float base, float depth, vec3 col, float gloss) {
  gOut = min(gOut, sd);
  if (sd > 0.25 * gWide) return 0.0;
  float cov = cover(sd, 0.05 * gWide);
  if (cov <= 0.0) return 0.0;
  float prof = sqrt(max(1.0 - k * k, 0.0));
  gCol = mix(gCol, col * (0.50 + 0.50 * prof), cov);
  if (base < 0.0) gB += depth * prof * cov;
  else gB = mix(gB, base + depth * prof, cov * ss(1.0, 0.90, k));
  gH = mix(gH, gB, cov);
  gGl = mix(gGl, gloss, cov);
  gA = max(gA, cov);
  if (gWorn) {                                               // (a dome's edge is the last of its radius)
    gEdge = mix(gEdge, ss(0.84, 1.0, k), cov);
    gTag = mix(gTag, vec4(0.5, 0.0, 0.0, ss(0.40, 0.80, gloss)), cov);
    gKeep *= 1.0 - cov;
  }
  return cov;
}
// Ribs across a form just laid: fr is the phase across one rib (0..1).
void ribs(float cov, float fr, float depth) {
  float b = sqrt(max(sin(PI * fr), 0.0));
  gH -= cov * depth * (1.0 - b);
  gCol *= 1.0 - cov * 0.42 * (1.0 - b);
  if (gWorn) gEdge = max(gEdge, cov * 0.62 * (1.0 - b));     // (the grooves between ribs are edges too)
}

// ── primitives ──────────────────────────────────────────────────────────────
// Ellipse / superellipse, as a first-order distance (so bevels keep their
// width all the way round). k is 0 at the centre, 1 on the outline.
float sdEll(vec2 v, vec2 r, out float k) {
  k = length(v / r);
  float g = length(v / (r * r));
  return g > 1e-5 ? (k - 1.0) * k / g : -min(r.x, r.y);
}
float sdSuper(vec2 v, vec2 r, float n, out float k) {
  vec2 w = abs(v) / r;
  float s = max(pow(w.x, n) + pow(w.y, n), 1e-6);
  k = pow(s, 1.0 / n);
  vec2 gr = pow(w, vec2(n - 1.0)) / r;
  return (k - 1.0) / max(pow(s, 1.0 / n - 1.0) * length(gr), 1e-5);
}
// Tapered capsule: a fang, a cone, a spike. t runs 0 at the root → 1 at the tip.
float sdFang(vec2 p, vec2 a, vec2 b, float ra, float rb, out float t) {
  vec2 pa = p - a, ba = b - a;
  t = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-9), 0.0, 1.0);
  return length(pa - ba * t) - mix(ra, rb, t);
}
// Tapered arc: a horn, a tusk, a curl. Centre c; the root sits at angle a0
// (atan(y, x)) and the tip sw radians further round (either sign, |sw| < 5.6);
// the radius runs R0 → R1 (a curl when they differ), the half width w0 → w1.
// t runs 0 at the root → 1 at the tip.
float sdArc(vec2 p, vec2 c, float a0, float sw, float R0, float R1, float w0, float w1, out float t) {
  vec2 v = p - c;
  float h = 0.5 * sw;
  float at = atan(v.y, abs(v.x) + abs(v.y) > 0.0 ? v.x : 1.0);
  float a = mod(at - a0 - h + PI, TAU) - PI + h;                 // the turn nearest the middle of the sweep
  t = clamp(a / (abs(sw) > 1e-4 ? sw : 1e-4), 0.0, 1.0);
  float ac = a0 + sw * t;
  return length(v - mix(R0, R1, t) * vec2(cos(ac), sin(ac))) - mix(w0, w1, t);
}
// Quadratic bezier (after iq), also returning the curve parameter.
float sdBezier(vec2 pos, vec2 A, vec2 B, vec2 C, out float tOut) {
  vec2 a = B - A, b = A - 2.0 * B + C, c = a * 2.0, d = A - pos;
  float kk = 1.0 / max(dot(b, b), 1e-9);
  float kx = kk * dot(a, b);
  float ky = kk * (2.0 * dot(a, a) + dot(d, b)) / 3.0;
  float kz = kk * dot(d, a);
  float p = ky - kx * kx;
  float p3 = p * p * p;
  float q = kx * (2.0 * kx * kx - 3.0 * ky) + kz;
  float h = q * q + 4.0 * p3;
  float res;
  if (h >= 0.0) {
    h = sqrt(h);
    vec2 x = (vec2(h, -h) - q) / 2.0;
    vec2 uv = sign(x) * pow(abs(x), vec2(1.0 / 3.0));
    float t = clamp(uv.x + uv.y - kx, 0.0, 1.0);
    vec2 qq = d + (c + b * t) * t;
    res = dot(qq, qq); tOut = t;
  } else {
    float z = sqrt(-p);
    float v = acos(clamp(q / (p * z * 2.0), -1.0, 1.0)) / 3.0;
    float m = cos(v), n = sin(v) * 1.732050808;
    vec3 t = clamp(vec3(m + m, -n - m, n - m) * z - kx, 0.0, 1.0);
    vec2 qx = d + (c + b * t.x) * t.x; float dx = dot(qx, qx);
    vec2 qy = d + (c + b * t.y) * t.y; float dy = dot(qy, qy);
    if (dx < dy) { res = dx; tOut = t.x; } else { res = dy; tOut = t.y; }
  }
  return sqrt(res);
}
// n sectors round the origin; returns the point in its sector's frame
// (y outward). Angle 0 is straight up.
vec2 polarRep(vec2 v, float n, float ro, out float idx) {
  float sec = TAU / n;
  float a = atan(v.x, v.y) + ro;
  idx = floor(a / sec + 0.5);
  float al = a - idx * sec;
  return vec2(sin(al), cos(al)) * length(v);
}
// One ring of n beads at radius R.
float beadRing(vec2 v, float R, float n, float rb, float flow, out float idx) {
  float a = atan(v.x, v.y) / TAU * n + flow;
  idx = floor(a);
  vec2 l = vec2((a - idx - 0.5) * (TAU * R / n), length(v) - R);
  return length(l) - rb;
}
// Concentric rows of beads filling the plane round the origin.
float beadRows(vec2 v, float pitch, float flow, out vec2 id, out vec2 ctr) {
  float r = length(v);
  float row = floor(r / pitch);
  float R = (row + 0.5) * pitch;
  float nb = max(floor(PI * R / pitch), 1.0) * 2.0;
  float fl = flow * (mod(row, 2.0) < 0.5 ? 1.0 : -1.0);
  float a = atan(v.x, v.y) / TAU * nb + fl;
  float bi = floor(a);
  vec2 l = vec2((a - bi - 0.5) * (TAU * R / nb), r - R);
  id = vec2(bi, row);
  float ac = (bi + 0.5 - fl) / nb * TAU;
  ctr = R * vec2(sin(ac), cos(ac));
  return length(l);
}

// ── wearing a look ──────────────────────────────────────────────────────────
// A look is lit in shade(); with every strength at 0 nothing in this section
// changes a pixel. What shade() cannot see for itself, the paint calls and a
// world's tags tell it:
//
// · Every put* leaves the pillow's edge (neon draws its line there) and a film
//   as deep as its gloss (pearl and the thin-film colours wear it), and wipes
//   the tags of whatever it covers. So a world that tags nothing still wears
//   every look: edges, films, depth and the rim lights need no telling.
// · A tag says what else the thing just laid is. It takes the coverage the
//   put* returned and hands it on, so a tag wraps its paint call:
//       tagBead(putOrn(sd, rb, col, 0.9), id, rb);    a bead: it may twinkle
//       float c = tagThin(putLift(…), 0.8);           light comes through it
//       tagFilm(c, 0.2);                              its film, when that is not simply its gloss
//   What a world paints by hand over tagged forms (a hole, an eyeball: anything
//   written to gCol itself) is told with tagBare(coverage), or the tags under
//   it show through.
// · Colour runs along an element when its paint is asked for with a phase:
//   candy(i, ph) is candy(i), ph palette steps further on. Make ph grow along
//   the element and scale it by L_FLOW (candy(6.0, -L_FLOW * 2.6 * t) on a cone
//   whose t runs root to tip): the palette's own march then carries the bands
//   up it, and the plain picture keeps its colours. Neighbours take opposite
//   signs. A phase is a place, never a time: uFlow is the only clock.
// · ripple(d), once and before anything is painted, starts the kick's ring: d
//   is the distance from where the kicks land. Beads then swell by gWave, every
//   candy(i, ph) turns with it, and shade() lights its crest.
// · Light a look adds goes into gEm times L_EMIS, and times small(r) for the
//   size r of what glows, so nothing floods the frame when the camera dives
//   into it: lamp() for one bead (walk() says which of a string are lamps),
//   putBeads() for a ring whose lamps the kicks walk round it, burn() for what
//   burns toward its tip. All of it behind the strength, so that a look
//   without lamps does not pay for them.
// · Whatever is on a figure (phases, bead numbers, the ring's distance) is
//   worked out from the folded coordinate, so both sides of a mirror line
//   agree. Only the lights (key, rim, a twinkle's star) belong to the screen.

// Palette colour i, ph of a palette step further on (and turned by the kick's
// ring where one is passing).
vec3 candy(float i, float ph) {
  float x = floor(i) + uG[0] + uFlow + ph + gTurn;
  float k = floor(x);
  float f = ss(0.28, 0.72, x - k);
  return mix(uPal[int(mod(k, 8.0))], uPal[int(mod(k + 1.0, 8.0))], f);
}

// How big a world length is on screen, in 720ths of the picture's height: the
// same at every resolution (a world unit is 360 times the camera's scale).
// Edges are antialiased in pixels (r / gPx); whatever asks "has the camera
// come too close for this?" asks here.
float onScreen(float r) { return r / gPx * (720.0 / uRes.y); }
// Light belongs to small things: 1 while something of size r is small on
// screen, 0 once the camera has made it large.
float small(float r) { return ss(40.0, 14.0, onScreen(r)); }

// The kick's ring at distance d from where the kicks land. Every kick is a ring
// that leaves there, crosses the figure and dies; four can be in flight. A
// steep front and a long tail, nothing at the moment of the kick and nothing
// at the end of its life, so a kick never arrives as a step; and no ring at
// all once the camera is well into a dive, where the whole frame would lie at
// one distance and take it as a flash.
const float RING_SPEED = 2.8;                              // world units a second
const float RING_LIFE = 1.2;                               // seconds
void ripple(float d) {
  gWave = 0.0; gTurn = 0.0;
  if (L_WAVE <= 0.0) return;
  vec4 x = d - RING_SPEED * uKick;                         // > 0: the front has not come this far
  vec4 crest = (1.0 - smoothstep(0.0, 0.075, x)) * exp(min(x, 0.0) / 0.22);
  vec4 alive = smoothstep(0.0, 0.05, uKick) * (1.0 - smoothstep(0.5 * RING_LIFE, RING_LIFE, uKick));
  alive.w *= 1.0 - smoothstep(0.0, 0.09, uKick.x);         // the oldest bows out as a new one comes: the next will take its place
  gWave = min(dot(crest, alive), 1.5) * L_WAVE * ss(800.0, 450.0, onScreen(1.0));
  gTurn = 4.0 * ss(0.05, 0.75, gWave);                     // to the far side of the palette on the crest
}

// A wave (a sine, a cosine) sharpened to a glint: 0, and for a moment 1. (The base is
// held to 0 … 1: a GPU's sine may pass 1 by a hair, and a power of less than 0 is no number.)
float glint(float wave, float sharp) { return pow(clamp(0.5 + 0.5 * wave, 0.0, 1.0), sharp); }

// A bead. id: any number that stays with the bead as it creeps; rb: its radius
// (nothing twinkles on a bead too small to hold a glint, nor on a large one: a
// star is a point of light, and has no business being a shape).
float tagBead(float c, float id, float rb) {
  if (gWorn && c > 0.0) gTag.xy += c * vec2(hash11(id) - 0.5, ss(1.5, 4.0, rb / gPx) * ss(30.0, 11.0, onScreen(rb)));
  return c;
}
// Something thin, that light comes through: an ear, a lip, a tongue (0 … 1).
float tagThin(float c, float thin) { gTag.z += c * thin; return c; }
// How much of a film it wears (0 bare … 1 lacquer).
float tagFilm(float c, float film) { gTag.w = mix(gTag.w, film, c); return c; }
// Paint laid by hand wears nothing.
void tagBare(float c) { gTag = mix(gTag, vec4(0.5, 0.0, 0.0, 0.0), c); gEdge *= 1.0 - c; gKeep *= 1.0 - c; }
// …and what must stay recognisable in any light (a photograph) says how much of itself it keeps.
void tagKeep(float c, float keep) { gKeep = mix(gKeep, keep, c); }

// A lamp: something small, lit from inside in its own colour, brightest at its
// heart (k: 0 there … 1 at its rim, which stays a shaded bead). r: its size.
void lamp(float c, vec3 col, float k, float r, float lit) {
  if (c * L_EMIS > 0.0) gEm += col * c * (L_EMIS * lit * small(r)) * (0.25 + 0.90 * ss(1.0, 0.15, k));
}
// Which beads are lamps: every one whose place x (counted in lamps) is a whole
// number, the kicks walking them on from bead to bead. 1 on a lamp … 0 between.
float walk(float x) {
  float on = 0.0;
  if (L_EMIS > 0.0) on = ss(0.55, 0.95, cos(TAU * (x - X_LAMP)));
  return on;
}
// Something that burns toward its tip (t: 0 its root … 1 its tip; r: how wide it is).
void burn(float c, vec3 col, float t, float r, float lit) {
  if (c * L_EMIS > 0.0) gEm += col * c * (L_EMIS * ss(0.35, 1.0, t) * lit * small(r));
}
// A ring of n beads (see beadRing) laid as ornaments and wearing the look
// whole: bead idx is candy(idx * palMul + palOff), tagged, swollen while the
// kick's ring passes, and about every third one is a lamp. A whole number of
// lamps goes round the ring, whatever n is, and the kicks walk them round it.
// lit: how bright the lamps burn (0: none); its sign is the way they walk.
float putBeads(vec2 v, float R, float n, float rb, float flow, float palMul, float palOff, float lit) {
  float idx;
  rb *= 1.0 + 0.28 * gWave;
  float sb = beadRing(v, R, n, rb, flow, idx);
  vec3 col = candy(idx * palMul + palOff, 0.0);
  float c = tagBead(putOrn(sb, rb, col, 0.9), idx + palOff * 31.0, rb);
  if (c * L_EMIS > 0.0) lamp(c, col, 1.0 + sb / max(rb, 1e-6), rb, abs(lit) * walk(sign(lit) * idx * max(floor(n / 3.0 + 0.5), 1.0) / n));
  return c;
}

// A soft shadow that something about to be laid throws on what is already
// there, over and above its contact shadow: only a look with depth has one.
// sd: the distance from the thing; w: how far the shadow reaches; k: how dark.
void throwShadow(float sd, float w, float k) {
  if (L_DEPTH > 0.0) gCol *= 1.0 - L_DEPTH * k * exp(-max(sd, 0.0) / w) * ss(3.5 * w, 2.0 * w, sd);
}

// ── an eye ──────────────────────────────────────────────────────────────────
// e: the eye's own frame (x along the lids). a, b: almond half width / height
// (b near a is a round, staring eye). ik: the iris' radius as a fraction of a.
void drawEye(vec2 e, float a, float b, float ik, vec2 gaze, float irisHue, float glow, float lidPal) {
  float Rv = (a * a + b * b) / (2.0 * b);
  float k = Rv - b;
  float sdA = max(length(e - vec2(0.0, -k)) - Rv, length(e - vec2(0.0, k)) - Rv);
  if (sdA > a) return;
  // lids: a ribbed band hugging the almond
  float lw = 0.19 * a;
  vec3 lidCol = mix(candy(lidPal + 1.0, 0.0), candy(lidPal, 0.0), ss(-0.2 * b, 0.2 * b, e.y));
  float c = putForm(abs(sdA - lw) - lw, lw, lidCol, 0.65);
  if (c > 0.0) ribs(c, fract(e.x / (lw * 1.5)), lw * 0.30);
  if (sdA < gPx) {
    float cv = clamp(0.5 - sdA / gPx, 0.0, 1.0);
    float rr = length(e) / a;
    vec3 scl = mix(vec3(1.0, 0.97, 0.92), vec3(0.96, 0.60, 0.58), ss(0.30, 1.0, rr) * 0.75);
    scl *= 0.66 + 0.34 * ss(0.0, 0.30 * b, -sdA);          // the lids' shadow
    vec2 iv = e - gaze * a;
    float ir = length(iv);
    float Ri = min(a * ik, b * 1.08);
    float x = ir / Ri;
    float ia = atan(iv.y, iv.x);
    vec3 ic = mix(hue(irisHue + 0.10) * 1.15, hue(irisHue), ss(0.30, 0.90, x));
    ic *= 0.78 + 0.22 * cos(ia * 26.0 + sin(x * 9.0) * 2.0);
    ic = mix(ic, vec3(0.04, 0.03, 0.07), ss(0.80, 1.0, x));
    float pup = 0.40 - 0.10 * uAudio.x + 0.06 * glow;
    ic = mix(ic, vec3(0.015), ss(pup + 0.04, pup - 0.04, x));
    vec3 ec = mix(scl, ic, ss(Ri + gPx, Ri - gPx, ir));
    float glint = ss(0.20 * Ri, 0.11 * Ri, length(iv - vec2(-0.30, 0.36) * Ri))
             + 0.6 * ss(0.10 * Ri, 0.05 * Ri, length(iv - vec2(0.26, -0.30) * Ri));
    gCol = mix(gCol, ec, cv);
    gB += a * 0.20 * sqrt(max(1.0 - rr * rr, 0.0)) * cv;
    gH = mix(gH, gB + a * 0.05 * ss(1.0, 0.0, x), cv);
    gGl = mix(gGl, 1.0, cv);
    gA = max(gA, cv);
    if (gWorn) {                                             // (an eyeball: barely a film, and its edge is the lids')
      gTag = mix(gTag, vec4(0.5, 0.0, 0.0, 0.25), cv);
      gEdge = mix(gEdge, 1.0 - ss(0.0, 0.16 * b, -sdA), cv);
      gKeep *= 1.0 - cv;
    }
    // (the glint and the lit iris are the brightest things on a figure: a look that lights lamps turns them up too)
    gEm += (vec3(glint) * 3.2 + hue(irisHue + 0.05) * glow * ss(1.0, 0.35, x) * 2.4) * cv * (1.0 + 0.5 * L_EMIS * small(a));
  }
}
// …with the usual iris, half the eye wide.
void drawEye(vec2 e, float a, float b, vec2 gaze, float irisHue, float glow, float lidPal) {
  drawEye(e, a, b, 0.50, gaze, irisHue, glow, lidPal);
}

// ── a throat ────────────────────────────────────────────────────────────────
// The inside of a portal: a tunnel of beads in log-polar rings — the same
// rings at every scale, so a zoom along it never ends — and the light at its
// far end. tv: the point relative to the throat. cc: coverage of the opening.
// inset: distance inside the opening's edge (so the tunnel's beads stop at the lips).
// flow: the swallow. sym: 1 lets the rings spiral, 0 keeps them mirror-symmetric.
void throat(vec2 tv, float cc, float inset, float flow, float sym) {
  float tr = max(length(tv), 1e-6);
  float disc = uDisc;
  float lr = log(tr);
  float farK = 1.0 - clamp((lr - log(disc)) / (log(0.30) - log(disc)), 0.0, 1.0);   // 1 at the far end
  float ang = atan(tv.x, -tv.y) / TAU;
  vec3 swirl = hue(abs(ang) * 2.0 + lr * 0.40 - uTime * 0.05);
  vec3 wall = mix(vec3(0.26, 0.02, 0.07), swirl * 0.60, 0.25 + 0.45 * farK);
  wall *= 0.40 + 0.60 * ss(0.0, 0.06, inset);
  gCol = mix(gCol, wall, cc);
  gB -= 0.10 * ss(0.0, 0.05, inset) * cc;
  gH = mix(gH, gB, cc);
  gGl = mix(gGl, 0.5, cc);
  gA = max(gA, cc);
  tagBare(cc);
  if (tr > disc * 1.05) {
    const float NB = 22.0;
    float LS = TAU / NB;
    float fl = lr / LS - flow;
    float ring = floor(fl);
    float ta = ang * NB + fract(ring * 0.31) * sym + 0.5 * mod(ring, 2.0);   // each ring turned a little: a spiral
    vec2 l = vec2(fract(ta) - 0.5, fract(fl) - 0.5) * LS * tr;
    float rb = 0.40 * LS * tr;
    vec3 bc = candy(ring, 0.0) * mix(0.55, 1.05, farK);
    float cb = tagBead(putOrn(max(length(l) - rb, rb * 0.6 - inset), rb, bc, 0.9), ring * 7.3 + floor(ta), rb);
    if (cb * L_EMIS > 0.0) gEm += bc * cb * (L_EMIS * 0.55 * farK * ss(16.0, 5.0, onScreen(rb)));     // (the beads nearest the light take it up, while they are small)
    // …and seed pearls in the gaps
    float ring2 = floor(fl + 0.5);
    float tb = ang * NB + fract(ring2 * 0.31) * sym + 0.5 * mod(ring2, 2.0) + 0.5;
    l = vec2(fract(tb) - 0.5, fract(fl + 0.5) - 0.5) * LS * tr;
    rb = 0.17 * LS * tr;
    tagBead(putOrn(max(length(l) - rb, rb - inset), rb, candy(7.0, 0.0) * mix(0.6, 1.2, farK), 1.0), ring2 * 5.1 + floor(tb) + 300.0, rb);
  }
  // the light at the far end (the next world, once it is big enough to draw)
  float dg = ss(disc + gPx, disc - gPx, tr);
  gEm += GLOW * (3.5 * dg + 0.45 * exp(-tr / (disc * 2.2)) + 0.03 * farK) * cc;
}

// ── light ───────────────────────────────────────────────────────────────────
// Call once, at the top level of world() (it takes screen derivatives).
// The paint is lit as it always was; the look's terms are woven in, each behind
// its own strength (a branch not taken, a factor of exactly 1 or an added 0),
// so that the plain picture is the same picture to the last bit.
vec3 shade(vec3 bg, vec3 skyTop, vec3 skyLow) {
  gH += 0.022 * gWave;                                                     // the kick's ring is a real ripple in the relief
  vec2 g = vec2(dFdx(gH), dFdy(gH)) / gPx;
  vec2 gb = vec2(0.0);
  if (L_DEPTH > 0.0) gb = vec2(dFdx(gB), dFdy(gB)) / gPx;                  // the carrier's own slope: which way the big forms face
  vec3 em = gEm + gEo;
  gMatte = gA;
  if (gA <= 0.0) return bg + em;                                           // nothing stands here to be lit
  vec3 n = normalize(vec3(-g, 1.0));
  vec3 Lk = normalize(vec3(-0.48, 0.62, 0.62));
  float dif = dot(n, Lk) * 0.5 + 0.5;
  dif *= dif;
  vec3 Hh = normalize(Lk + vec3(0.0, 0.0, 1.0));
  float ndh = max(dot(n, Hh), 0.0);
  float sp = pow(ndh, mix(14.0, 110.0, gGl)) * (0.10 + 0.90 * gGl);
  float fz = clamp(1.0 - n.z, 0.0, 1.0);
  float fres = fz * fz * fz;
  vec3 ground = vec3(0.86, 0.60, 0.33) * mix(vec3(1.0), skyLow * 1.15, 0.35) * (1.0 - 0.7 * uVoid);
  vec3 amb = mix(ground, mix(skyLow, skyTop, 0.5) + 0.30, n.y * 0.5 + 0.5);
  amb = mix(amb, vec3(dot(amb, vec3(0.333))), 0.35) + 0.12;                // never so coloured it muddies the paint
  vec3 key = mix(vec3(1.0, 0.96, 0.88), skyLow, 0.15) * 1.15;

  vec3 base = gCol;                                                        // the paint, as the look has it
  float peak = max(max(base.r, base.g), max(base.b, 0.05));
  vec3 tube = base / peak;                                                 // …and at full strength, whatever shade it sits in
  vec3 hi = key;                                                           // the highlight's colour
  float shine = 1.5;                                                       // …and its strength
  vec3 sheen = vec3(0.0);
  float film = gTag.w, own = gTag.x;
  // pearl: the paint turns to nacre. It keeps a breath of its own colour and
  // all of its shading; over it lies the orient, an overtone that turns from
  // rose through gold to green across each pearl and drifts with the film.
  float pearl = L_PEARL * film, iri = L_IRI * film;
  if (pearl > 0.0) {
    vec3 nacre = mix(vec3(0.99, 0.96, 0.93), tube, 0.38) * (0.36 + 0.49 * peak);
    base = mix(base, nacre, pearl);
    sheen = hue(0.93 + 0.50 * fz + 0.30 * own + 0.16 * (n.x - n.y) + X_FILM) * pearl * ss(0.04, 0.60, fz) * (0.35 + 0.65 * dif) * 0.40;
  }
  // a thin film: the paint's own hue turns with the view, each bead starting from somewhere else
  if (iri > 0.0) {
    float ang = TAU * iri * (0.24 * ss(0.0, 0.8, fz) + 0.22 * (own - 0.5) + 0.05 * sin(TAU * (X_FILM + own)));
    float ca = cos(ang), sa = sin(ang) * 0.57735;
    vec3 gy = vec3(dot(base, vec3(0.33333)));
    base = max(gy + (base - gy) * ca + (base.zxy - base.yzx) * sa, 0.0);   // a turn about the grey axis
    vec3 fc = hue(own + X_FILM + 0.70 * fz);
    sheen += fc * iri * ss(0.10, 0.85, fz) * (0.30 + 0.70 * dif) * 0.34;
    hi = mix(key, 1.7 * fc.gbr, 0.60 * iri);
  }

  vec3 lit = base * (amb * 0.60 + key * dif * 0.95);
  // depth: the big forms shade themselves, as their beads already do
  if (L_DEPTH > 0.0) {
    vec3 nb = normalize(vec3(-gb, 1.0));
    float form = dot(nb, Lk) * 0.5 + 0.5;                                  // (0.81 on a flat carrier)
    lit *= mix(1.0, clamp(0.30 + 0.92 * form, 0.45, 1.30) * (1.0 - 0.25 * (1.0 - nb.z)), 0.75 * L_DEPTH);
  }
  lit += base * base * vec3(1.0, 0.30, 0.42) * (1.0 - dif) * 0.30;       // the shade keeps its colour
  // neon: the body goes dark and every pillow keeps a line of light in its own
  // paint, along its edge (and, fainter, wherever the relief turns away). Light
  // against the dark is all it is, so a bright sky takes it back.
  float neon = L_NEON * uVoid;
  if (neon > 0.0) {
    float edge = max(gEdge, 0.5 * ss(0.30, 0.85, fz));
    lit = mix(lit, lit * (0.16 + 0.84 * gKeep) + tube * edge * edge * (1.05 + 0.45 * X_BASS) * (1.0 - gKeep), neon);
    shine = 1.5 - 1.05 * neon * (1.0 - gKeep);                             // (it keeps only a ghost of the highlights)
  }
  lit += hi * sp * shine;
  lit += (skyLow + 0.2) * fres * 0.22 * (0.3 + gGl);
  // nacre again: a wide soft lobe under a wet one, and light held in the shade
  if (pearl + iri > 0.0)
    lit += sheen + (vec3(1.0, 0.97, 0.94) * (pow(ndh, 6.0) * 0.18 + pow(ndh, 48.0) * 0.40) + base * (1.0 - dif) * 0.16) * pearl;
  // rim lights: two colours of the palette, opposite each other, slowly circling behind the figure
  if (L_RIM > 0.0) {
    float f1 = dot(n.xy, vec2(cos(X_RIM), sin(X_RIM)));
    if (abs(f1) > 0.38) {
      vec3 rc = f1 > 0.0 ? mix(candy(4.0), vec3(1.0), 0.12) : mix(candy(1.0), vec3(1.0), 0.08) * 0.70;
      lit += rc * ss(0.38, 1.0, abs(f1)) * (0.30 + 0.70 * gGl) * (0.9 * L_RIM);
    }
  }
  // light through what is thin: warm, and most where it turns away
  float thin = L_SSS * min(gTag.z, 1.0);
  if (thin > 0.0) lit += base * vec3(1.0, 0.36, 0.22) * thin * (0.10 + 0.40 * fz) * (1.20 - dif) * (0.85 + 0.50 * X_BASS);
  // sparkle: every bead on a clock of its own, lit for part of each turn, its
  // highlight then a small four-pointed star. The highs decide how many take
  // part; who does is drawn again while the bead is dark.
  float tw = L_SPARK * gTag.y;
  if (tw > 0.0) {
    float cl = uTime * (0.45 + 1.10 * own) + own * 17.0;
    float cyc = floor(cl);
    float b = max(1.0 - abs(cl - cyc - 0.5) * 2.6, 0.0);
    float some = 0.20 + 0.75 * X_HIGH;
    tw *= b * b * (3.0 - 2.0 * b) * ss(1.0 - some, 1.10 - some, hash11(own * 131.0 + cyc * 7.7 + 3.0));
    vec2 hv = abs(n.xy - Hh.xy);
    float star = exp(-hv.x / 0.55 - hv.y / 0.14) + exp(-hv.y / 0.55 - hv.x / 0.14);
    lit += mix(vec3(1.0, 0.97, 0.90), tube, 0.25) * tw * (pow(ndh, 10.0) * 1.2 + star * 2.8);
  }
  // the kick's ring lights whatever it crosses, most just behind its front
  if (gWave > 0.0) {
    float w2 = gWave * gWave;
    lit *= 1.0 + 0.22 * gWave;
    lit += tube * (0.12 * gWave + 0.45 * w2 * w2 * gWave);
  }
  lit += em;
  return mix(bg, lit, gA) + em * (1.0 - gA);
}
`;

// ── the mandala ─────────────────────────────────────────────────────────────
/** Petals round each ring of a mandala… */
export const PETALS = 24;
/** …and how many rings on a ring is what it was again (its colour, and which way it is set). */
export const PETAL_RINGS = 16;
const PETAL_LINE = 0.028;      // half the width of a petal's edge, in petals
const PETAL_LIGHT = 0.75;      // how bright that edge is…
const PETAL_KICK = 1.0;        // …and how much brighter where a kick's ring is passing (above 1 it blooms)
const JEWEL = 0.085;           // the radius of the jewel where three petals meet, in petals

/**
 * The mandala behind a figure: a lotus, ring on ring of petals round its
 * anchor, each petal springing from the tips of two in the ring inside it. A
 * ring is as deep as its petals are wide, so it is alike at every scale, and a
 * dive falls through it as it falls through the world: it is drawn in the
 * world's own units and colours, and the next world's is there in the window,
 * small, round the figure we are falling toward.
 * @param desc the world's descriptor (its anchor and its reach are built into the program)
 */
export function mandala(desc) {
  if (desc.ground === false) return '';
  const f = (v) => v.toFixed(5), an = desc.anchor || [0, 0];
  return /* glsl */`
#define MANDALA
uniform vec3 uGround;      // how bright it is (0: none), how far its rings have travelled outward (rings), how far it has turned (petals)
uniform vec3 uWave[5];     // the rings of a kick, on screen: radius, how strong (0..1), 1 / width
uniform vec2 uWaveAt;      // …and the point they spread from
// q is a point of the world, p that point on screen
vec3 mandala(vec2 q, vec2 p) {
  const float K = ${f(PETALS / (2 * Math.PI))};
  vec2 v = q - vec2(${f(an[0])}, ${f(an[1])});
  float r = max(length(v), 1e-5);
  float ring = log(r) * K - uGround.y;
  float k = floor(ring);
  // (neighbouring rings sit half a petal apart; the whole turns as one, or no tip would stay on the two it springs from)
  float t = atan(v.x, v.y) * K + 0.5 * mod(k, 2.0) + uGround.z;
  float h = abs(2.0 * fract(t) - 1.0), y = ring - k;  // within the petal: 0..1 from its midrib to its side, from its root to its tip
  // its edge: straight up from the root, closing to a point at the tip
  float f = h + y * y - 1.0;
  float edge = abs(f) / sqrt(4.0 + 4.0 * y * y);      // how far off the edge is, in petals
  float soft = gPx * K / r;                           // a pixel, in petals
  // (an edge too fine for the pixels is drawn wider and fainter: the light in it stays the same, whatever
  // the resolution and however far off the ring)
  float wide = 1.5 * max(soft, 0.012);
  float line = (1.0 - smoothstep(${f(PETAL_LINE)}, ${f(PETAL_LINE)} + wide, edge)) * (${f(PETAL_LINE + 0.009)} / (${f(PETAL_LINE)} + 0.5 * wide)) + 0.35 * exp(-edge * 14.0);
  // the rings of a kick light it as they pass
  float light = 0.0, d = length(p - uWaveAt);
  for (int i = 0; i < 5; i++) {
    float x = (d - uWave[i].x) * uWave[i].z;
    float b = max(1.0 - x * x, 0.0);
    light += uWave[i].y * b * b;
  }
  light = ${f(PETAL_LIGHT)} + ${f(PETAL_KICK)} * light;
  // the petal's own colour inside its edge, lighter toward its tip; between two petals, the root of the one
  // behind them, which belongs to the next ring out
  vec3 paint = uPal[int(mod(k, 8.0))];
  vec3 tint = paint / max(max(paint.r, max(paint.g, paint.b)), 0.08);
  vec3 col = mix(uPal[int(mod(k + 1.0, 8.0))] * 0.07, paint * (0.07 + 0.20 * y * y), 1.0 - smoothstep(-soft, soft, f));
  col += tint * (line * light);
  // a jewel where three petals meet: at this one's tip, and at the tips of the two it springs from (those are the ring's inside it)
  float tip = min(length(vec2(0.5 * h, y - 1.0)), length(vec2(0.5 * (h - 1.0), y)));
  float below = y < 0.5 ? 1.0 : 0.0;
  col = mix(col, uPal[int(mod(k - below + 4.0, 8.0))] * 1.3 + 0.25, 1.0 - smoothstep(${f(JEWEL)} - soft, ${f(JEWEL)} + soft, tip));
  // rings too fine to draw fade into their own average: bands of their colour, all that is seen of the
  // next world's mandala while its window is still small
  col = mix(tint * (0.23 * light) + paint * 0.10, col, 1.0 - smoothstep(0.10, 0.30, soft));
  // the figure stands in a pool of dark, and the rings come up out of the depth behind it
  float far = r * ${f(1 / (desc.reach || 1))};                       // (in radii of the figure)
  return col * (smoothstep(0.75, 1.5, far) * mix(0.5, 1.0, smoothstep(0.6, 2.4, far)));
}
`;
}

export const MAIN = /* glsl */`
void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / (0.5 * uRes.y);
  gPx = 2.0 / (uRes.y * uCam.z);
  gMatte = -1.0;
  vec2 q = (p - uCam.xy) / uCam.z;
  vec3 col = world(q);
#ifdef MANDALA
  // (behind the figure: only where the figure is not)
  if (uGround.x > 0.0 && gMatte < 1.0) col += mandala(q, p) * (uGround.x * (1.0 - clamp(gMatte, 0.0, 1.0)));
#endif
  // The portal's window. Seen from outside it is a disc of light with a soft
  // halo; from inside, the picture resolves out of that same light and returns
  // to it at the rim — so the edge between two worlds (two programs) is never
  // a line, and a window too small to draw is simply the light. Both sides
  // compute the same rim from the same uniforms.
  float d = length(p - uWin.xy) / max(uWin.z, 1e-6);        // 1 on the rim
  float inner = step(0.5, uRole);
  // a point of light blazes; a small window's rim burns; a wide one only glows
  float disc = ss(5.0, 24.0, uWin.z * 0.5 * uRes.y);        // (the point has grown into a disc: pixels)
  vec3 rim = GLOW * mix(3.5, mix(1.25, 0.80, ss(0.10, 0.80, uWin.z)), disc);
  // …and the light it holds is a sun's, not a lamp's: a white heart, gold toward the rim
  vec3 sun = mix(rim, GLOW * (0.55 + 3.2 * exp(-6.0 * d * d)), disc);
  col = mix(col, mix(sun, col, uWin.w), inner);
  float ring = mix(exp(-max(d - 1.0, 0.0) * 20.0), ss(0.93, 1.0, d), inner);
  col = mix(col, rim, ring * uRing);
  // Alpha is the figure's coverage: what the post chain keeps whole, and lays
  // its trails and echoes behind. A world without the kit has no forms to ask:
  // whatever it lights is its figure. A small window belongs to the figure it
  // opens in; as it grows into a world of its own, what it shows decides, and
  // its rim stays the edge of the figure around it.
  float cov = gMatte < 0.0 ? clamp(max(col.r, max(col.g, col.b)) * 4.0 - 0.3, 0.0, 1.0) : gMatte;
  float grown = ss(0.25, 0.90, uWin.z * uRes.y / length(uRes));
  cov = mix(cov, mix(1.0, cov, grown * (1.0 - ring)), inner);
  outColor = vec4(safe(col), cov);
}
`;
