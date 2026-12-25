// Guardian — the GLSL every world program shares.
//
// The technique ("pillow relief"): no raymarch, no mesh. Every element is a 2D
// signed-distance primitive inflated into a pillow of height. `gB` is the
// smooth carrier surface (the big forms), `gH` the final height (carrier +
// ornaments). A world only paints: one fragment pass leaves its paint, its
// relief and what they are made of behind, and ./light.js lights that, for
// both worlds of a dive at once. Light reads nothing but the relief as it lies
// on screen, so any fold, zoom or warp of the domain is lit correctly for free.
//
// A world program is  HEAD + (KIT) + a world chunk + (its mandala) + MAIN.  The chunk defines
//   vec3 world(vec2 q)      — the colour at world point q
// and reads its events from uE[], its traits from uG[]. The portal (the point
// the next world lives in) is always uE[14..15]. Two things in uG[] belong to
// the kit: uG[0] is the palette shift candy() adds, and a world that calls
// rnd() keeps its two face seeds and their mix in uG[21..23].
//
// What the figure is made of is a look (plain, candy, neon, pearl: see
// ./material.js): twelve strengths per world, uM[]. How a world's elements
// come to wear one is set out under "wearing a look" below.

/** Event / genome slots per world. */
export const NP = 40;
/** Log-spaced spectrum bands handed to the shaders. (A palette's eight colours go into as many texels: a multiple of 8.) */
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
uniform vec3  uPal[8];     // palette (for one of its colours by name; a colour worked out per pixel comes from ink())
uniform float uFlow;       // palette phase: colours march along their index
uniform sampler2D uStrip;  // NSPEC x 3: what is looked up per pixel (see makeStrip in ./engine.js). Rows 0 and 1: the palettes of
                           // the world we are in and of the one in its portal, round and round; row 2: the spectrum, bass → air
uniform vec4  uAudio;      // bass, mids, highs, kick
uniform float uVoid;       // 0 a bright sky … 1 near-black, to screen-blend over another layer
uniform float uM[12];      // the look this world wears: a strength per material term (L_* below); all 0 is the plain picture
uniform float uMx[8];      // what the looks move by: slow drivers, the same for every world (X_* below)
uniform vec4  uKick;       // seconds since each of the last four kicks

#define E_THROAT vec2(uE[14], uE[15])

// The look's strengths, 0..1 each, eased per world by the director. All of them
// at 0 is the plain look: paint, relief and light, and nothing besides.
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
// How strong the spectrum is at x, 0 bass … 1 air.
float spec(float x) { return textureLod(uStrip, vec2((clamp(x, 0.0, 1.0) * float(NSPEC - 1) + 0.5) / float(NSPEC), 2.5 / 3.0), 0.0).r; }
// The sky's two colours at m: 0 day → 1 sunset → 2 dusk → 3 the void.
void skyCols(float m, out vec3 top, out vec3 low) {
  float a = clamp(m, 0.0, 1.0), b = clamp(m - 1.0, 0.0, 1.0), c = clamp(m - 2.0, 0.0, 1.0);
  top = mix(mix(mix(vec3(0.13, 0.35, 0.86), vec3(0.30, 0.27, 0.72), a), vec3(0.22, 0.09, 0.46), b), vec3(0.004, 0.004, 0.016), c);
  low = mix(mix(mix(vec3(0.60, 0.80, 0.98), vec3(1.00, 0.62, 0.40), a), vec3(0.96, 0.44, 0.66), b), vec3(0.030, 0.020, 0.080), c);
}
// The palette's own colour at i, a whole number (between two of them: their mix).
vec3 pot(float i) { return textureLod(uStrip, vec2((i + 0.5) / float(NSPEC), (uRole + 0.5) / 3.0), 0.0).rgb; }
// The colour at x, anywhere along the palette, round and round: it holds, then glides into the next — never a hop.
vec3 ink(float x) { float k = floor(x); return pot(k + ss(0.28, 0.72, x - k)); }
// Palette colour i. uG[0] shifts the whole palette per world; uFlow slides
// every colour toward the next one.
vec3 candy(float i) { return ink(floor(i) + uG[0] + uFlow); }
`;

export const KIT = /* glsl */`
#define PILLOW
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
float gWide;               // how much wider a look with depth lets every contact shadow fall (1: as painted)
float gMetal;              // how far it is metal (0 paint … 1 gold, or whatever its paint is, mirroring all round)
bool  gWorn;               // is a look on that reads gEdge and gTag? (when none is, the paint calls leave them alone)
// …and what the fine work needs (see "the fine work")
float gCraft;              // what is worked into the thing uppermost here: 0 nothing (else one of the C_*)
vec4  gWork;               // the place on it (xy, as its craft counts), how long one unit of that is in the world, and its own number
float gCell;               // how long a cord's cell is, in half widths (an iris: how far it glows; a skin: how much of it keeps its own paint)
vec3  gRib;                // the ribs across it: where across one this is (0 … 1), how deep the groove between two is, and how long one is in the world (0: not said)
float gDim;                // how dark its paint lies: the pillow's own shading, and every shadow that has fallen on it since
float gVeil = 0.0;         // how far what a world paints behind its figure hides the mandala there (0: it lies on it as light … 1: whole)

const float BACK = -0.75;  // how high whatever lies behind it all stands: the empty ground, and the mandala on it

void kitReset() {
  gCol = vec3(0.0); gH = BACK; gB = 0.0; gGl = 0.3; gA = 0.0; gEm = vec3(0.0); gEo = vec3(0.0); gOut = 1e3;
  gEdge = 0.0; gTag = vec4(0.5, 0.0, 0.0, 0.0); gWave = 0.0; gTurn = 0.0; gMetal = 0.0;
  gCraft = 0.0; gWork = vec4(0.0, 0.0, 1.0, 0.0); gCell = 1.0; gRib = vec3(0.0); gDim = 1.0;
  gWide = 1.0 + 0.5 * L_DEPTH;
  gWorn = L_IRI + L_PEARL + L_SPARK + L_SSS + L_NEON > 0.0;
}

float cover(float sd, float w) {
  float cov = clamp(0.5 - sd / gPx, 0.0, 1.0);
  // contact shadow on whatever is underneath
  float k = 1.0 - (0.26 + 0.12 * L_DEPTH) * exp(-max(sd, 0.0) / w) * (1.0 - cov);
  gCol *= k; gDim *= k;
  return cov;
}
void lay(vec3 col, float dim, float cov) {
  gCol = mix(gCol, col * dim, cov);
  gDim = mix(gDim, dim, cov);
  gEm *= 1.0 - cov; gEo *= 1.0 - cov;                                      // (no light shines through it)
  if (cov >= 0.5) { gCraft = 0.0; gRib = vec3(0.0); }
}
// What every paint call leaves for the look: the pillow's edge (a band half its
// radius wide, never under a pixel and a half) and a film as deep as its gloss.
// Whatever it covers loses its tags.
void wear(float cov, float sd, float r, float gloss) {
  gMetal *= 1.0 - cov;
  if (!gWorn || cov <= 0.0) return;
  gEdge = mix(gEdge, 1.0 - ss(0.0, 0.5, -sd / max(r, 3.0 * gPx)), cov);
  gTag = mix(gTag, vec4(0.5, 0.0, 0.0, ss(0.40, 0.80, gloss)), cov);
}
// How high a pillow stands at sd (1 on top; r: how wide its round edge is). At its outline it is upright, but no
// more so than a pixel can tell.
float pillow(float sd, float r) {
  r = max(r, 1e-5);
  float t = max(-sd, 0.0) / r, e = 0.5 * gPx / r;
  t = min(sqrt(t * t + e * e), 1.0);
  return sqrt(t * (2.0 - t));
}
float putForm(float sd, float r, vec3 col, float gloss) {
  gOut = min(gOut, sd);
  float w = (r * 0.8 + gPx * 1.5) * gWide;
  if (sd > w * 3.5) return 0.0;
  float cov = cover(sd, w);
  if (cov <= 0.0) return 0.0;
  float prof = pillow(sd, r);
  lay(col, 0.56 + 0.44 * prof, cov);
  float on = step(0.5, cov);
  gB += r * prof * on;
  gH = mix(gH, gB, on);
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
  float prof = pillow(sd, r);
  lay(col, 0.56 + 0.44 * prof, cov);
  gH = mix(gH, gB + r * prof, step(0.5, cov));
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
  float prof = pillow(sd, r);
  lay(col, 0.56 + 0.44 * prof, cov);
  float on = step(0.5, cov);
  gB = mix(gB, base + r * prof, on);
  gH = mix(gH, gB, on);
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
  float prof = pillow(sd, r);
  lay(col, 0.56 + 0.44 * prof, cov);
  gH = mix(gH, base + r * prof, step(0.5, cov));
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
  lay(col, 0.50 + 0.50 * prof, cov);
  float on = step(0.5, cov);
  if (base < 0.0) gB += depth * prof * on;
  else gB = mix(gB, base + depth * prof, on);
  gH = mix(gH, gB, on);
  gGl = mix(gGl, gloss, cov);
  gA = max(gA, cov);
  gMetal *= 1.0 - cov;
  if (gWorn) {                                               // (a dome's edge is the last of its radius)
    gEdge = mix(gEdge, ss(0.84, 1.0, k), cov);
    gTag = mix(gTag, vec4(0.5, 0.0, 0.0, ss(0.40, 0.80, gloss)), cov);
  }
  return cov;
}
// Ribs across a form just laid: fr is the phase across one rib (0..1). They are carved at the end, into whatever
// is uppermost (see "the fine work").
void ribs(float cov, float fr, float depth) { if (cov >= 0.5) gRib = vec3(fr, depth, 0.0); }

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
// Where the bead last asked for is, from its own centre (what inlaid() wants to know).
vec2 gBead;
// One ring of n beads at radius R.
float beadRing(vec2 v, float R, float n, float rb, float flow, out float idx) {
  float a = atan(v.x, v.y) / TAU * n + flow;
  idx = floor(a);
  gBead = vec2((a - idx - 0.5) * (TAU * R / n), length(v) - R);
  idx = mod(idx + 0.5, n) - 0.5;                                           // (a bead keeps its number all the way round)
  return length(gBead) - rb;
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
  gBead = vec2((a - bi - 0.5) * (TAU * R / nb), r - R);
  id = vec2(bi, row);
  float ac = (bi + 0.5 - fl) / nb * TAU;
  ctr = R * vec2(sin(ac), cos(ac));
  return length(gBead);
}

// ── the fine work ───────────────────────────────────────────────────────────
// Every form carries finer ornament: a bead its inlay, a rope the marks on its
// ribs, a skin its lines of yarn, an eye its iris. These are the same few
// crafts on everything, so they are done once, at the end, for whatever lies
// uppermost at a pixel (finish(), which shade() calls). All a world does is to
// say where on itself the thing it has just laid is:
//
//     inlaid(c, l, r, own)            a bead, a knob, a disc: l the place from its centre, r its radius
//     corded(c, i, v, w, len, own)    anything long: i counts its ribs (fract(i) the way across one), v the
//                                     place across it (-1 … 1), w its half width, len a rib's length in half widths
//     skinned(c, d, pitch, own)       a surface: d the distance from what it runs round, pitch a line's width
//     skinned(c, d, pitch, own, plain)     …of whose lines a share (plain, 0 … 1) keeps the surface's own paint, in lighter and darker shades
//
// c is what the put* returned, and they return it too; own is any number that
// stays with the thing (as a bead's id does): it decides which patterns the
// thing wears. What is laid over it afterwards wipes it, as it wipes tags.
//
// Nothing here is ever drawn too fine to be seen, and nothing ever grows bare:
// a pattern comes in as its thing becomes large enough to hold it, and lines
// and ribs that the camera has made wide part into two, for as long as it
// comes nearer.
#define C_INLAY 1.0
#define C_CORD  2.0
#define C_YARN  3.0
#define C_IRIS  4.0
const vec3 GOLD = vec3(1.0, 0.72, 0.27);

float inlaid(float c, vec2 l, float r, float own) {
  if (c >= 0.5) { gCraft = C_INLAY; gWork = vec4(l / max(r, 1e-6), r, own); }
  return c;
}
float corded(float c, float i, float v, float w, float len, float own) {
  if (c >= 0.5 && w > 0.0) { gCraft = C_CORD; gWork = vec4(i, v, w, own); gCell = len; gRib.z = w * len; }
  return c;
}
float skinned(float c, float d, float pitch, float own, float plain) {
  if (c >= 0.5) { gCraft = C_YARN; gWork = vec4(d / pitch, 0.0, pitch, own); gCell = plain; }
  return c;
}
float skinned(float c, float d, float pitch, float own) { return skinned(c, d, pitch, own, 0.0); }

// ── wearing a look ──────────────────────────────────────────────────────────
// Most of a look is light (./light.js); with every strength at 0 nothing in
// this section changes a pixel. What the light cannot see for itself, the paint
// calls and a world's tags tell it:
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
//   candy(i, ph) turns with it, and its crest is lit.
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
vec3 candy(float i, float ph) { return ink(floor(i) + uG[0] + uFlow + ph + gTurn); }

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
void tagBare(float c) {
  gTag = mix(gTag, vec4(0.5, 0.0, 0.0, 0.0), c); gEdge *= 1.0 - c; gMetal *= 1.0 - c;
  if (c >= 0.5) { gCraft = 0.0; gRib = vec3(0.0); }
}
// Metal: what it mirrors takes the colour of its paint (0 paint … 1 gold, copper, chrome: whatever it is painted).
float tagMetal(float c, float metal) { gMetal = mix(gMetal, metal, c); return c; }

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
  float c = inlaid(tagBead(putOrn(sb, rb, col, 0.9), idx + palOff * 31.0, rb), gBead, rb, mod(idx, 2.0) + palOff * 3.0 + 11.0);
  if (c * L_EMIS > 0.0) lamp(c, col, 1.0 + sb / max(rb, 1e-6), rb, abs(lit) * walk(sign(lit) * idx * max(floor(n / 3.0 + 0.5), 1.0) / n));
  return c;
}

// A soft shadow that something about to be laid throws on what is already
// there, over and above its contact shadow: only a look with depth has one.
// sd: the distance from the thing; w: how far the shadow reaches; k: how dark.
void throwShadow(float sd, float w, float k) {
  if (L_DEPTH > 0.0) {
    float d = 1.0 - L_DEPTH * k * exp(-max(sd, 0.0) / w) * ss(3.5 * w, 2.0 * w, sd);
    gCol *= d; gDim *= d;
  }
}

// ── the crafts themselves ───────────────────────────────────────────────────
// A paint that stands out from the one it is set into: palette colour i, lighter on what is dark, deeper on what is light.
vec3 accent(float i) {
  vec3 c = candy(i, 0.0);
  float a = dot(c, vec3(0.30, 0.55, 0.15)), b = dot(gCol, vec3(0.30, 0.55, 0.15)) / max(gDim, 0.2);
  float near = ss(0.24, 0.06, abs(a - b));
  return b > 0.42 ? c * (1.0 - 0.72 * near) : mix(c, vec3(1.0, 0.97, 0.90), 0.72 * near);
}
// What is set in: paint (and how much of it is there), and how far it stands up out of the thing, in world units.
void setIn(vec3 col, float m, float up) { gCol = mix(gCol, col * gDim, m); gH += up; }
// A line of gold.
void gild(float m, float up) {
  gCol = mix(gCol, GOLD * mix(1.0, gDim, 0.5), m);
  gMetal = max(gMetal, m); gGl = mix(gGl, 0.92, m);
  gTag.w *= 1.0 - m;
  gH += up * m;
  if (gWorn) gEdge = max(gEdge, 0.75 * m);
}
float within(float d, float px) { return clamp(0.5 - d / px, 0.0, 1.0); }                    // 1 where d < 0, px: a pixel
float stroke(float d, float w, float px) { return within(abs(d) - max(w, 0.45 * px), px) * min(1.0, w / (0.45 * px)); }

// The round of a thread or a rib: v, -1 … 1 across it, wide its half width in the world. The groove between two
// is as sharp as the pixels can show it and no sharper, or a slanting one would be a row of dots.
float roundOf(float v, float wide) {
  float k = max(1.0 - abs(v), 0.0), e = 0.55 * gPx / wide;
  k = min(sqrt(k * k + e * e), 1.0);
  return sqrt(k * (2.0 - k));
}
// The ribs of whatever is uppermost: too fine to be seen, they are its even shade.
void carve() {
  float len = gRib.z > 0.0 ? gRib.z : 12.0 * gPx, seen = ss(1.2, 3.0, len / gPx);
  float hollow = mix(0.21, 1.0 - roundOf(gRib.x * 2.0 - 1.0, 0.5 * len), seen);
  gH -= gRib.y * hollow;
  float k = 1.0 - 0.42 * hollow;
  gCol *= k; gDim *= k;
  if (gWorn) gEdge = max(gEdge, 0.62 * hollow);                            // (the grooves between ribs are edges too)
}

// A bead's inlay. l: the place on it, in radii.
void inlay(vec2 l, float r, float own) {
  float px = gPx / r, show = ss(0.30, 0.13, px), k = length(l);
  if (show <= 0.0 || k >= 1.0) return;
  float h = hash11(own * 1.37 + 5.0) * 7.0, kind = floor(h);
  h -= kind;
  if (kind > 5.5) return;                                                  // (one in seven stays plain)
  float pal = floor(h * 8.0), n = 5.0 + mod(pal, 4.0);
  vec3 c1 = accent(pal + 3.0), c2 = accent(pal + 6.0);
  float a = (atan(l.x, l.y + 1e-7) + uTime * (h - 0.5) * 0.7) / TAU * n + 64.0;
  float s = abs(fract(a) - 0.5) * 2.0;                                     // 0 on a petal's midrib … 1 between two
  float up = r * show;
  if (kind < 0.5) {
    // a flower, gold round its petals
    float f = k - (0.46 + 0.32 * (1.0 - s * s));
    setIn(mix(c1, c1 * 0.55 + 0.45, ss(0.62, 0.30, k)), within(f, px) * show, 0.10 * up * ss(0.0, -0.25, f) * (1.0 - 0.5 * s));
    gild(stroke(f, 0.045, px) * show, 0.05 * up);
    float d = k - 0.22;
    setIn(c2, within(d, px) * show, 0.16 * up * sqrt(max(1.0 - k * k / 0.0484, 0.0)));
  } else if (kind < 1.5) {
    // an eye against the evil eye: ring in ring
    setIn(c1, within(abs(k - 0.50) - 0.20, px) * show, 0.0);
    setIn(vec3(1.0, 0.97, 0.90), within(k - 0.38, px) * show, 0.05 * up * ss(0.40, 0.30, k));
    setIn(vec3(0.03, 0.02, 0.06), within(k - 0.19, px) * show, 0.05 * up * ss(0.20, 0.10, k));
    gild(stroke(k - 0.72, 0.040, px) * show, 0.05 * up);
  } else if (kind < 2.5) {
    // a pinwheel
    float w = abs(fract(a + 1.1 * k) - 0.5) * 2.0, e = (0.5 - w) * k * 3.14159 / n;
    setIn(c1, within(e, px) * show, 0.07 * up * ss(0.0, 0.10, -e));
    float d = k - 0.20;
    setIn(c2, within(d, px) * show, 0.14 * up * sqrt(max(1.0 - k * k / 0.04, 0.0)));
    gild(stroke(k - 0.86, 0.035, px) * show, 0.03 * up);
  } else if (kind < 3.5) {
    // a ring of seeds round a larger one
    float d = length(vec2((fract(a) - 0.5) * TAU * 0.62 / n, k - 0.62)) / 0.17;
    setIn(c1, within((d - 1.0) * 0.17, px) * show, 0.13 * up * sqrt(max(1.0 - d * d, 0.0)));
    gild(stroke(k - 0.37, 0.035, px) * show, 0.03 * up);
    d = k / 0.27;
    setIn(c2, within((d - 1.0) * 0.27, px) * show, 0.17 * up * sqrt(max(1.0 - d * d, 0.0)));
  } else if (kind < 4.5) {
    // a cut stone in a setting of gold
    float f = k * cos((fract(a) - 0.5) * TAU / n), t = 0.44;               // (the table's edge)
    float g = min(1.0, (0.92 - f) / (0.92 - t));
    gH = mix(gH, gH - r * sqrt(max(1.0 - k * k, 0.0)) * 0.80 + r * 0.62 * g, show * within(k - 0.80, px));
    float lit = mix(1.25, 0.55 + 0.95 * hash11(mod(floor(a) + 0.5, n) + own), ss(t - px, t + px, f)), in_ = within(k - 0.80, px) * show;
    vec3 stone = gCol / max(gDim, 0.2);
    stone = mix(stone / max(max(stone.r, stone.g), max(stone.b, 0.08)), stone, 0.35);
    setIn(stone * lit, in_, 0.0);
    gEm += stone * (0.16 * lit * lit * in_ * (0.35 + 0.65 * gDim));        // (light that went in comes out again)
    gGl = mix(gGl, 1.0, show);
    gild(within(0.80 - k, px) * show, 0.06 * up);
  } else {
    // a star
    float f = k - mix(0.80, 0.34, pow(s, 0.65));
    setIn(c1, within(f, px) * show, 0.12 * up * ss(0.0, -0.4, f));
    gild(stroke(f, 0.035, px) * show, 0.04 * up);
  }
}

// The marks on a cord's ribs: two kinds of rib by turns. at: ribs along it, and the place across.
void cells(vec2 at, float w, float len, float own) {
  float px = gPx / w;                                                      // a pixel, in half widths
  // (a rib the camera has made wide parts into two, and those into two again)
  float wide = log2(max(len / px / 46.0, 1.0));
  at.x *= exp2(floor(wide)); len *= exp2(-floor(wide));
  float show = ss(3.2, 7.0, min(0.5 * len, 1.0) / px) * mix(1.0, ss(1.0, 0.75, fract(wide)) + ss(0.0, 0.25, fract(wide)) - 1.0, step(1e-4, wide));
  if (show <= 0.0) return;
  float i = floor(at.x);
  vec2 l = vec2((at.x - i - 0.5) * len, at.y);
  float in_ = ss(1.0, 0.86, abs(l.y)) * show;
  // (which two is the cord's own affair: six kinds, taken by turns)
  float h = hash11(own * 2.31 + 9.0) * 15.0, pick = floor(h), odd = mod(i, 2.0);
  h -= pick;
  float kind = mod(floor(pick / 3.0) + odd * (1.0 + mod(pick, 3.0) * 2.0), 6.0);
  float pal = floor(h * 8.0), up = w * show, hl = 0.5 * len;
  vec3 c1 = accent(pal + 2.0 + 3.0 * odd);
  if (kind < 0.5) {
    // a band between two wires
    float d = abs(l.x) - 0.36 * hl;
    setIn(c1, within(d, px) * in_, 0.0);
    gild(stroke(d, 0.07 * hl, px) * in_, 0.05 * up);
  } else if (kind < 1.5) {
    // a row of studs
    float st = 0.92 * hl + 0.10, y = l.y / st, j = floor(y + 0.5), rs = min(0.42 * hl, 0.40 * st);
    float d = length(vec2(l.x, (y - j) * st)) / rs, on = within((d - 1.0) * rs, px) * in_ * ss(0.95, 0.80, abs(j * st));
    setIn(c1, on, 0.9 * rs * up * sqrt(max(1.0 - d * d, 0.0)) * step(0.5, on));
    if (pick < 5.0) gild(on, 0.0);
  } else if (kind < 2.5) {
    // a lozenge in a wire setting
    float d = (abs(l.x) / (0.62 * hl) + abs(l.y) / 0.62 - 1.0) * (0.62 * hl * 0.62 / length(vec2(0.62 * hl, 0.62)));
    setIn(c1, within(d, px) * in_, 0.10 * up * ss(0.0, -0.3 * hl, d));
    gild(stroke(d, 0.06 * hl, px) * in_, 0.04 * up);
  } else if (kind < 3.5) {
    // a zigzag thread, a seed in every bend
    float n = max(floor(1.1 / hl + 0.5), 1.0), y = (l.y * 0.5 + 0.5) * n, z = abs(fract(y) - 0.5) * 2.0;
    float d = (l.x - (z - 0.5) * 1.10 * hl) / sqrt(1.0 + sq(1.10 * hl * n));
    setIn(c1, within(d, px) * in_ * 0.9, 0.0);
    gild(stroke(d, 0.09 * hl, px) * in_, 0.05 * up);
  } else if (kind < 4.5) {
    // an eye
    float ex = l.y / 0.66, op = 0.60 * hl * (1.0 - ex * ex), d = (abs(l.x) - op) * 0.8;
    setIn(vec3(1.0, 0.96, 0.88), within(d, px) * in_, 0.10 * up * ss(0.0, -0.5 * hl, d));
    gild(stroke(d, 0.07 * hl, px) * in_ * step(abs(ex), 1.1), 0.04 * up);
    float r = length(l) / (0.52 * hl);
    setIn(c1, within((r - 1.0) * 0.52 * hl, px) * in_, 0.0);
    setIn(vec3(0.02, 0.01, 0.04), within((r - 0.45) * 0.52 * hl, px) * in_, 0.0);
  } else {
    // fine wires, one beside the other
    float x = l.x / (0.40 * hl), j = clamp(floor(x + 0.5), -1.0, 1.0);
    gild(stroke((x - j) * 0.40 * hl, 0.075 * hl, px) * in_, 0.05 * up);
  }
}

// A skin of yarn: line beside line, each a colour of its own. y: lines from what it runs round.
void yarn(float y, float pitch, float own) {
  float o = log2(max(pitch / gPx / 5.5, 1e-3)), k = max(floor(o), 0.0), f = ss(0.10, 0.90, o - k);      // how often it has parted, and how far the next parting is
  float show = ss(-1.6, -0.6, o);
  if (show <= 0.0) return;
  y *= exp2(k);
  float i = floor(y), t = y - i, cut = 1.0 - 0.5 * f;                      // (the new line opens beside the old one)
  float half_ = 0.5 * (t < cut ? cut : 1.0 - cut), v = (t < cut ? t : t - cut) / half_ - 1.0;
  float id = t < cut ? 2.0 * i : 2.0 * i + 1.0;
  for (int n = 0; n < 6; n++) if (mod(id, 2.0) < 0.5) id *= 0.5;           // (a line keeps its colour however often its neighbours part)
  float wide = pitch * exp2(-k) * half_, round_ = roundOf(v, wide);
  float a = min(1.0, half_ * pitch * exp2(-k) / (0.8 * gPx));
  float h = hash11(id * 2.9 + own * 1.7 + 3.0);
  vec3 line = h < gCell ? gCol / max(gDim, 0.2) * (0.55 + 1.15 * h / max(gCell, 1e-3)) : candy(id * 3.0 + own, 0.0);
  setIn(line * (0.42 + 0.58 * round_), 0.92 * show * a, wide * 0.85 * round_ * show * a);
  if (hash11(id * 1.7 + own) > 0.84) gild(0.85 * show * a, 0.0);           // (one in six is a wire of gold)
  if (gWorn) gEdge = max(gEdge, 0.55 * (1.0 - round_) * show * a);
}

// ── an eye ──────────────────────────────────────────────────────────────────
// The iris. l: the place on it, in its radii; h: its hue; lit: how far it glows.
void iris(vec2 l, float R, float h, float lit) {
  float px = gPx / R, x = length(l), ia = atan(l.x, l.y + 1e-7), fine = ss(0.10, 0.03, px);
  float cv = within(x - 1.0, 1.5 * px);
  if (cv <= 0.0) return;
  float pup = 0.38 - 0.10 * uAudio.x + 0.05 * lit;
  float y = clamp((x - pup) / (1.0 - pup), 0.0, 1.0);                      // 0 at the pupil's edge … 1 at the iris' own
  // two layers of fibres, a wreath where they meet, and a dark rim
  float wreath = 0.36 + 0.07 * cos(ia * 14.0) + 0.03 * cos(ia * 5.0 + 1.0);
  float f1 = 0.5 + 0.5 * cos(ia * 30.0 + sin(y * 7.0) * 2.0), f2 = 0.5 + 0.5 * cos(ia * 70.0 + sin(y * 15.0 + 1.3) * 1.6);
  vec3 in_ = hue(h + 0.12) * 1.10, out_ = hue(h);
  vec3 c = mix(in_, out_, ss(wreath - 0.10, wreath + 0.16, y));
  c *= mix(1.0, mix(0.62 + 0.50 * f1, 0.72 + 0.42 * f2, 0.5 * fine), 0.35 + 0.65 * fine);
  c += (hue(h + 0.45) * 0.45 + 0.20) * fine * stroke(y - wreath, 0.030, px / (1.0 - pup)) * (0.6 + 0.6 * f1);
  // rings of light that never stop leaving the pupil
  float ring = glint(cos(TAU * (y * 2.5 - uTime * 0.22)), 5.0);
  c += hue(h + 0.20 + 0.3 * y) * ring * (0.16 + 0.22 * lit) * (1.0 - y);
  c = mix(c, vec3(0.03, 0.02, 0.06), ss(0.70, 1.0, y));
  // a wheel of seeds, where the eye is large enough to hold it
  float sa = ia / TAU * 24.0, sd = length(vec2((fract(sa) - 0.5) * TAU * 0.86 / 24.0, x - 0.86)) / 0.052;
  float seeds = within((sd - 1.0) * 0.052, px) * ss(0.045, 0.02, px);
  c = mix(c, mix(GOLD, hue(h + 0.5), mod(floor(sa), 2.0)) * (0.55 + 0.45 * sqrt(max(1.0 - sd * sd, 0.0))), seeds);
  // the pupil: not black, a night with a spiral turning in it
  float hole = ss(pup + 0.03, pup - 0.02, x);
  float deep = x / pup, arm = glint(cos(ia * 3.0 + log(max(deep, 0.02)) * 5.0 - uTime * 0.9), 4.0);
  vec3 night = vec3(0.012, 0.008, 0.020) + hue(h + 0.55 + 0.25 * deep) * arm * ss(1.0, 0.55, deep) * ss(0.02, 0.30, deep) * 0.34 * fine;
  c = mix(c, night, hole);
  // wet light on the cornea
  float gl = ss(0.20, 0.13, length(l - vec2(-0.32, 0.38))) + 0.55 * ss(0.10, 0.06, length(l - vec2(0.30, -0.32)));
  gCol = mix(gCol, c * mix(1.0, gDim, 0.75), cv);
  gEm += (vec3(gl) * 2.6 + c * c * lit * (0.55 + 0.55 * ss(1.0, 0.45, x))) * cv * (1.0 + 0.5 * L_EMIS * small(2.0 * R));
}

// The ball of an eye, inside whatever opens on it. e: the place on it; sdA: the distance to the opening's edge (< 0
// inside); a: the ball's radius; b: half the height of the opening; Ri: the iris' radius.
void eyeball(vec2 e, float sdA, float a, float b, float Ri, vec2 gaze, float irisHue, float glow) {
  float cv = clamp(0.5 - sdA / gPx, 0.0, 1.0);
  if (cv <= 0.0) return;
  float rr = length(e) / a;
  vec2 iv = e - gaze * a;
  float ir = length(iv);
  // the white: rosier into the corners, a net of fine veins toward them
  vec3 scl = mix(vec3(1.0, 0.97, 0.92), vec3(0.96, 0.60, 0.58), ss(0.30, 1.0, rr) * 0.75);
  if (a / gPx > 22.0) {
    float va = atan(iv.y, iv.x), vr = ir / a;
    float vein = glint(cos(va * 17.0 + sin(vr * 21.0) * 0.9 + sin(va * 5.0 + vr * 9.0) * 1.7), 26.0) * ss(0.50, 0.95, vr) * ss(22.0, 60.0, a / gPx);
    scl = mix(scl, vec3(0.90, 0.16, 0.24), 0.62 * vein);
  }
  float dim = 0.62 + 0.38 * ss(0.0, 0.30 * b, -sdA);                       // the lids' shadow
  dim *= 1.0 - 0.38 * ss(1.35 * Ri, 0.95 * Ri, ir);                       // (and the iris lies in a shade of its own)
  lay(scl, dim, cv);
  float on = step(0.5, cv);
  gB += a * 0.20 * sqrt(max(1.0 - rr * rr, 0.0)) * on;
  gH = mix(gH, gB + a * 0.05 * ss(1.0, 0.0, ir / Ri), on);
  gMetal *= 1.0 - cv;
  gGl = mix(gGl, 1.0, cv);
  gA = max(gA, cv);
  if (gWorn) {                                                             // (an eyeball: barely a film, and its edge is the lids')
    gTag = mix(gTag, vec4(0.5, 0.0, 0.0, 0.25), cv);
    gEdge = mix(gEdge, 1.0 - ss(0.0, 0.16 * b, -sdA), cv);
  }
  if (cv >= 0.5 && ir < Ri + gPx) { gCraft = C_IRIS; gWork = vec4(iv / Ri, Ri, irisHue); gCell = glow; }
}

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
  if (c > 0.0) {
    float s = e.x / (lw * 1.5) + 64.0;
    ribs(c, fract(s), lw * 0.30);
    corded(c, s, sdA / lw - 1.0, lw, 1.5, lidPal + 3.0);
  }
  if (sdA < gPx) eyeball(e, sdA, a, b, min(a * ik, b * 1.08), gaze, irisHue, glow);
}
// …with the usual iris, half the eye wide.
void drawEye(vec2 e, float a, float b, vec2 gaze, float irisHue, float glow, float lidPal) {
  drawEye(e, a, b, 0.50, gaze, irisHue, glow, lidPal);
}

// ── a skull ─────────────────────────────────────────────────────────────────
// A skull of sugar: petals round its sockets, a flower on its brow, and somebody at home. u: the place in its own
// frame, in radii (y up); s: its radius; base: the height it stands at; own: its number (its colours, and which
// flower it wears); h: the hue of its eyes; lit: how far they glow; look: where they look (-1 … 1).
const float SKULL_BROW[4] = float[4](102.5, 117.0, 112.0, 110.5);          // (a flower of seven petals, a star, a flower of six, another of seven)
float sdSkull(vec2 u) {                                                    // (cranium and jaw, run together; in radii)
  vec2 jb = abs(u - vec2(0.0, -0.72)) - vec2(0.36, 0.20);
  return smin(length(u - vec2(0.0, 0.12)) - 1.0, length(max(jb, 0.0)) + min(max(jb.x, jb.y), 0.0) - 0.24, 0.25);
}
float skull(vec2 u, float s, float base, float own, float h, float lit, vec2 look) {
  float sd = sdSkull(u);
  float cv = putLift(sd * s, 0.62 * s, base, mix(vec3(1.0, 0.95, 0.84), candy(own, 0.0), 0.12) * (0.84 + 0.16 * ss(-1.0, 0.0, u.y)), 0.9);
  if (cv <= 0.0) return cv;
  float px = gPx / s, show = ss(0.13, 0.06, px) * cv;
  vec2 v = vec2(abs(u.x), u.y), e = v - vec2(0.41, 0.0);
  float er = length(e);
  // a line of gold inside its outline, a flower on its brow, a berry on each cheek
  gild(stroke(sd + 0.10, 0.022, px) * show * ss(-0.50, -0.30, u.y), 0.03 * s);
  vec2 b = u - vec2(0.0, 0.64);
  if (dot(b, b) < 0.1156) inlaid(cv, b * s, 0.34 * s, SKULL_BROW[int(mod(own, 4.0))]);
  float d = length(v - vec2(0.67, -0.40));
  setIn(accent(own + 5.0), within(d - 0.105, px) * show, 0.10 * s * show * sqrt(max(1.0 - d * d / 0.011, 0.0)));
  gild(stroke(d - 0.125, 0.018, px) * show, 0.0);
  // ten petals round each socket
  float ea = atan(e.x, e.y + 1e-7) / TAU * 10.0 + 10.0;
  d = length(vec2((fract(ea) - 0.5) * 0.226, (er - 0.36) * 0.80)) - 0.095;
  setIn(accent(own + 2.0 + 3.0 * mod(floor(ea), 2.0)), within(d, px) * show, 0.10 * s * show * ss(0.0, -0.08, d));
  // two rows of teeth
  float ty = abs(u.y + 0.80);
  if (ty < 0.26 && v.x < 0.58) {
    vec2 t = abs(vec2((fract(v.x / 0.19 + 0.5) - 0.5) * 0.19, ty - 0.112)) - vec2(0.050, 0.062);
    d = length(max(t, 0.0)) + min(max(t.x, t.y), 0.0) - 0.034;
    float row = within(max(ty - 0.23, v.x - 0.54), px) * show, on = within(d, px) * row;
    float k = 1.0 - 0.72 * (row - on);
    gCol *= k; gDim *= k;
    setIn(vec3(1.0, 0.97, 0.90), on, 0.10 * s * on * ss(0.0, -0.06, d));
  }
  // the sockets and the nose, and an eye in the dark of each socket
  float hole = max(within(er - 0.28, px), within(length(vec2(v.x * 1.5, u.y + 0.42)) - 0.16, px)) * cv;
  lay(vec3(0.10, 0.01, 0.05), mix(gDim, 1.0, 0.5), hole);
  gH -= 0.30 * s * step(0.5, hole);
  tagBare(hole);
  if (hole >= 0.5 && er < 0.28) {
    gCraft = C_IRIS; gWork = vec4((vec2(u.x < 0.0 ? -e.x : e.x, e.y) - 0.05 * look) / 0.22, 0.22 * s, h); gCell = lit;
  }
  return cv;
}

// The fine work, on whatever is uppermost here.
void finish() {
  if (gRib.y > 0.0) carve();
  if (gCraft < 0.5) return;
  if (gCraft == C_INLAY) inlay(gWork.xy, gWork.z, gWork.w);
  else if (gCraft == C_CORD) cells(gWork.xy, gWork.z, gCell, gWork.w);
  else if (gCraft == C_YARN) yarn(gWork.x, gWork.z, gWork.w);
  else iris(gWork.xy, gWork.z, gWork.w, gCell);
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
  float ang = atan(tv.x, 1e-7 - tv.y) / TAU;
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
    float cb = inlaid(tagBead(putOrn(max(length(l) - rb, rb * 0.6 - inset), rb, bc, 0.9), ring * 7.3 + mod(floor(ta) + 0.5, NB), rb), l, rb, mod(ring, 5.0) + 40.0);
    if (cb * L_EMIS > 0.0) gEm += bc * cb * (L_EMIS * 0.55 * farK * ss(16.0, 5.0, onScreen(rb)));     // (the beads nearest the light take it up, while they are small)
    // …and seed pearls in the gaps
    float ring2 = floor(fl + 0.5);
    float tb = ang * NB + fract(ring2 * 0.31) * sym + 0.5 * mod(ring2, 2.0) + 0.5;
    l = vec2(fract(tb) - 0.5, fract(fl + 0.5) - 0.5) * LS * tr;
    rb = 0.17 * LS * tr;
    tagBead(putOrn(max(length(l) - rb, rb - inset), rb, candy(7.0, 0.0) * mix(0.6, 1.2, farK), 1.0), ring2 * 5.1 + mod(floor(tb) + 0.5, NB) + 300.0, rb);
  }
  // the light at the far end (the next world, once it is big enough to draw)
  float dg = ss(disc + gPx, disc - gPx, tr);
  gEm += GLOW * (3.5 * dg + 0.45 * exp(-tr / (disc * 2.2)) + 0.03 * farK) * cc;
}

// ── handing over to the light ───────────────────────────────────────────────
// Call once, at the end of world(): what stands here is handed to the light
// (./light.js), and what needs none, the background and whatever glows, is
// what world() returns.
vec3 shade(vec3 bg) {
  finish();
  gH += 0.022 * gWave;                                                     // the kick's ring is a real ripple in the relief
  gMatte = gA;
  vec3 em = gEm + gEo;
  // …and it lights whatever it crosses, most just behind its front
  if (gWave > 0.0) {
    float w2 = gWave * gWave;
    em += gCol / max(max(gCol.r, gCol.g), max(gCol.b, 0.05)) * ((0.12 * gWave + 0.45 * w2 * w2 * gWave) * gA);
    gCol *= 1.0 + 0.22 * gWave;
  }
  return bg * (1.0 - gA) + em;
}
`;

// ── the mandala ─────────────────────────────────────────────────────────────
/** Cells round each ring of a mandala: as many beads and scales go round it, and half as many great petals… */
export const PETALS = 24;
/** …and how many rings on a ring is what it was again (what it is made of, its colours, and which way it turns). */
export const PETAL_RINGS = 16;

/**
 * The mandala behind a figure: a lotus in relief, made and lit as the figure
 * is, and seen in half dark, the ceiling of the temple it stands in. Its
 * rings lie round the world's anchor, each as deep as its cells are wide, so
 * it is alike at every scale, and a dive falls through it as it falls through
 * the world: it is drawn in the world's own units and colours, and the next
 * world's is there in the window, small, round the figure we are falling
 * toward.
 *
 * Four rings make a wheel: a coil; great petals over smaller ones, two rings
 * deep and hollow as a hand held out, with a gem in each or an eye; a string
 * of beads, large and small by turns; two rows of scales. Four wheels are the
 * whole. Every gem burns with a band of the music, and lights the petal it
 * lies in.
 *
 * A pixel asks what lies uppermost in its own ring, and lays that one thing.
 * So its paint call and its crafts are written out here, as small as they can
 * be: a second copy of the kit's would make every world's program far longer
 * to build.
 * @param desc the world's descriptor (its anchor and its reach are built into the program)
 */
export function mandala(desc) {
  if (desc.ground === false) return '';
  const f = (v) => v.toFixed(5), an = desc.anchor || [0, 0];
  return /* glsl */`
#define MANDALA
#define C_GOLD 5.0
#define C_GEM  6.0
uniform vec3 uGround;      // how bright it is (0: none), how far its rings have travelled outward (rings), how far it has turned (cells)
uniform vec3 uWave[5];     // the rings of a kick, on screen: radius, how strong (0..1), 1 / width
uniform vec2 uWaveAt;      // …and the point they spread from

// How deep inside a petal: x from its midrib, y along it from where it is widest. Its sides are arcs of radius R that
// meet in its tip, their centres c beyond the midrib.
float lotusPetal(float x, float y, float c, float R) { return R - length(vec2(x + c, y)); }

// q is a point of the world, p that point on screen. Leaves what lies there in the kit's globals, and returns how
// brightly it is lit.
float mandala(vec2 q, vec2 p) {
  const float K = ${f(PETALS / (2 * Math.PI))};
  vec2 v = q - vec2(${f(an[0])}, ${f(an[1])});
  float r = max(length(v), 1e-5), s = r / K, px = gPx / s;   // s: a cell, in the world; px: a pixel, in cells (as every length from here on)
  float shut = gDim;                                         // (the figure's own contact shadows have fallen on it)
  // the rings of a kick, as they pass
  float wave = 0.0, dd = length(p - uWaveAt);
  for (int i = 0; i < 5; i++) {
    float x = (dd - uWave[i].x) * uWave[i].z;
    float b = max(1.0 - x * x, 0.0);
    wave += uWave[i].y * b * b;
  }
  wave = min(wave, 1.0);
  kitReset();

  float ring = log(r) * K - uGround.y, at = atan(v.x, r > 1e-5 ? v.y : 1.0) * K;
  float wheel = floor(ring * 0.25), y = ring - 4.0 * wheel;
  wheel = mod(wheel, 4.0);
  float way = 2.0 * mod(wheel, 2.0) - 1.0, turn = way * uGround.z;               // (a wheel turns against its neighbours)

  // ── what lies uppermost ──
  vec3 form;                         // how far inside its outline we are, how far in its edge is round, how high it stands
  vec3 dye;                          // its paint: which colour, 0 clear … 1 deep, how light
  float craft = 0.0;                 // what is worked into it
  vec4 on = vec4(0.0, 0.0, 1.0, 0.0); // the place on it, its size, its own number
  vec3 rib = vec3(0.0, 0.0, 1.0);    // the ribs across it, as in gRib
  float wire = 1.0;                  // how far off a wire of gold is
  vec3 bead = vec3(1.0, 0.0, 0.03);  // …and a pearl of it: the place from its centre, its radius
  float shade_ = 1.0;                // how far off it is whatever lies over it
  float lit = 0.0, aura = 0.0;       // how brightly a gem burns, and how much of its light falls here
  if (y < 0.5) {
    // the coil (its strands bend over it, as on any rope)
    float u = 4.0 * y - 1.0, i = (at - turn) * 3.0 + u * (0.6 + 0.4 * u * u), odd = mod(floor(i), 2.0);
    form = vec3(0.25 * (1.0 - abs(u)), 0.25, 0.34);
    dye = vec3(wheel + 1.0 + 2.0 * odd, 1.0 - 0.25 * odd, 1.0 + 0.4 * odd);
    craft = C_CORD; on = vec4(i, u, 0.25, 0.0); rib = vec3(i, 0.10, 0.333);
  } else if (y < 3.0) {
    // the petals: d0 inside a great one, d1 inside the one set into it, d2 inside the one behind
    float t = (at + turn) * 0.5, id = floor(t + 0.5), side = (t - id) * 2.0, x = abs(side), odd = mod(id, 2.0);
    float d0 = lotusPetal(x, y - 1.25, 0.525, 1.495), d1 = lotusPetal(x, y - 1.12, 0.56, 1.12), d2 = lotusPetal(1.0 - x, y - 1.05, 0.525, 1.495);
    float lift = 0.42 * ss(0.4, 2.7, y), e = length(vec2(x, y - 1.20)), own;
    if (d0 > 0.0) {
      shade_ = y - 0.5;
      lift -= 0.32 * ss(0.10, 0.80, lotusPetal(sqrt(x * x + 0.008), y - 1.25, 0.525, 1.495));   // (it is hollow, and round at the midrib: no crease)
      float along = atan(y - 1.25, x + 0.525) * (1.385 / 0.15) + 16.0 - 0.4 * way * uTime;       // (its cords creep round it)
      if (d0 < 0.22) {
        form = vec3(min(d0, 0.22 - d0), 0.11, 0.24 + lift); dye = vec3(wheel + 2.0, 0.0, 1.2);
        craft = C_CORD; on = vec4(along, d0 / 0.11 - 1.0, 0.11, 0.0); rib = vec3(along, 0.035, 0.15);
      } else if (d1 <= 0.0) {
        own = floor(d0 / 0.07);
        form = vec3(d0 - 0.22, 0.11, 0.24 + lift); dye = vec3(wheel + own, mod(own, 3.0) < 0.5 ? 0.2 : 1.0, 1.0);
        craft = C_YARN; on = vec4(d0 / 0.07, 1.7 * along, 0.07, own);
      } else {
        dye = vec3(wheel + odd, 1.0, 1.0); lit = spec(mod(id, 12.0) / float(NSPEC - 1));
        if (e >= 0.40) {
          // its hollow: ribs either side of a row of pearls, and the gem lights them, one in three the brightest: that
          // light runs outward along them
          form = vec3(d1, 0.08, 0.32 + lift);
          rib = vec3((y - 0.75 * x) / 0.16, 0.045, 0.16); wire = d1 - 0.05;
          aura = sq(ss(1.10, 0.30, e)) * (0.55 + 0.75 * glint(cos(TAU * (abs(rib.x - 7.5) / 3.0 - 0.25 * uTime)), 2.0));
          bead = vec3(x, (fract((e - 0.395) / 0.175) - 0.5) * 0.175, 0.030 + 0.045 * ss(1.0, 0.4, e));
        } else {
          // the gem in its heart: in every other wheel it is an eye's lid, and those close by turns, one after the other
          // round the wheel
          float open = way > 0.0 ? 0.40 * ss(0.012, 0.030, abs(fract(id / 12.0 + uTime * 0.07) - 0.5)) : 0.0;
          form = vec3(0.40 - e, 0.08, 0.40 + lift); dye.y = 0.0;
          craft = C_GEM; on = vec4(side, y - 1.20, 0.40, id);
          if (x < open) { form.x = min(form.x, open - x); craft = C_IRIS; }
        }
      }
    } else if (y < 2.5) {
      shade_ = min(y - 0.5, -d0);
      own = floor(d2 / 0.09);
      form = vec3(abs(d2 - 0.12), 0.08, 0.5 * lift); dye = vec3(wheel + 3.0 * own, mod(own, 3.0) < 0.5 ? 0.3 : 1.0, 0.8);
      craft = C_YARN; on = vec4(d2 / 0.09, 9.0 * y, 0.09, own);
      if (d2 < 0.12) { form.x = min(form.x, d2); craft = C_GOLD; rib = vec3(12.0 * y, 0.012, 0.0833); }
      if (d2 < 0.0) { form = vec3(0.1, 0.1, 0.0); dye = vec3(wheel + 1.0, 1.0, 0.10); craft = 0.0; }
    } else {
      // the string of beads: a large one and a small by turns, and pearls of gold round the small
      shade_ = -d0;
      float t2 = (at - turn) * 2.0, i = mod(floor(t2), 2.0), rb = 0.235 - 0.075 * i;
      vec2 l = vec2((fract(t2) - 0.5) * 0.5, y - 2.75);
      float large = rb - length(l), little = 0.055 - length(vec2(abs(l.x) - 0.165, abs(l.y) - 0.185)) - 1.0 + i;
      form = vec3(0.1, 0.1, 0.0); dye = vec3(wheel + 1.0, 1.0, 0.10); wire = abs(l.y) - 0.24;
      if (little > 0.0) { form = vec3(little, 0.055, 0.08); craft = C_GOLD; }
      if (large > 0.0) {
        form = vec3(large, rb, 0.05); dye = vec3(wheel + floor(t2), 0.0, 1.1);
        craft = C_INLAY; on = vec4(l, rb, 3.0 * i + wheel); wire = 1.0;
      }
    }
  } else {
    // the scales: a row, and where none of it is, the row behind
    float up = y - 3.16, row = floor(up * 2.0), t = at + turn + 0.5 * row;
    vec2 l = vec2(fract(t) - 0.5, up - 0.5 * row);
    if (dot(l, l) > 0.25) { row += 1.0; l = vec2(fract(t + 0.5) - 0.5, up - 0.5 * row); }
    shade_ = min(min(y - 3.0, 1.5 * (4.0 - y)), length(vec2(0.5 - abs(l.x), l.y + 0.5)) - 0.5);   // (the band, the coil, the row before)
    float e = length(l), fan = length(l + vec2(0.0, 0.52)) / 11.0;
    if (e < 0.16) {
      form = vec3(0.16 - e, 0.16, 0.10); dye = vec3(wheel + row + 3.0, 0.0, 1.1); craft = C_INLAY; on = vec4(l, 0.16, 5.0 + row);
    } else {
      form = vec3(min(0.5 - e, abs(0.42 - e)), 0.08, 0.02 + 0.36 * e); dye = vec3(wheel + row + 1.0, 1.0, 1.0);
      rib = vec3(atan(l.x, l.y + 0.52) * 11.0 + 32.0, 0.03, fan); wire = e - 0.25;
      bead = vec3((fract(rib.x) - 0.5) * fan, e - 0.345, 0.028);
      if (e > 0.42) { craft = C_GOLD; rib *= vec3(3.0, 0.4, 0.333); wire = bead.x = 1.0; }
    }
  }

  // ── it is laid ──
  // Its paint is one of the palette's four deep colours, each gliding into the next; a gem's is the bright one of the same
  // number, which stands out against the deep one whatever the palette, and it counts twice, as colour does in glass that
  // the light goes through both ways. (They are weighed, not looked up: to read an array at a place of its own for every
  // pixel is slow to build.) In half dark a mixed colour is mud, so the more it is mixed the more of its grey is taken out.
  vec4 near = 1.0 - smoothstep(0.28, 0.72, abs(mod(dye.x + 0.5 * uFlow + 1.25 * L_WAVE * wave + L_FLOW * y - vec4(0.0, 1.0, 2.0, 3.0) + 2.0, 4.0) - 2.0));
  vec3 deep = uPal[1] * near.x + uPal[2] * near.y + uPal[3] * near.z + uPal[4] * near.w;
  vec3 bright = uPal[7] * near.x + uPal[5] * near.y + uPal[6] * near.z + uPal[0] * near.w, col = craft == C_GEM ? bright * bright : deep;
  float light = dot(col, vec3(0.30, 0.55, 0.15)), gold = craft == C_GOLD ? 1.0 : 0.0;
  float top = max(max(col.r, max(col.g, col.b)), 1e-3), low = (1.25 - 0.75 * dot(near, near)) * min(col.r, min(col.g, col.b));
  col = (col - low) / (top - low);
  col *= mix(vec3(top), 0.40 + 0.60 * col, dye.y) * dye.z;
  col = mix(col, GOLD, gold) * mix(0.35, 1.0, ss(0.0, 0.30, shade_));
  // …and it is put down as putLift() would, on ground that is clean.
  float k = min(form.x / form.y, 1.0), prof = sqrt(k * (2.0 - k));
  gDim = 0.56 + 0.44 * prof;
  gCol = col * (gDim * min(0.5 + form.x / px, 1.0));
  gH = BACK + (form.z + form.y * prof + 0.12 * wave) * s;
  gGl = min(0.92 - 0.12 * dye.y, 0.2 + dye.z); gMetal = gold;                                    // (the ground between things is dull)
  gEdge = 1.0 - ss(0.0, 0.5, form.x / max(form.y, 3.0 * px));
  gTag = vec4(0.5, 0.0, 0.0, 0.35 - 0.15 * dye.y);                                               // (a full film would leave no colour in the dark)
  gRib = vec3(fract(rib.x), rib.y * s * ss(2.0, 5.0, rib.z / px), rib.z * s);

  // ── and worked ──
  float in_ = 0.0, up = 0.0;                                                                     // what is set in, and how far it stands up
  float ball = length(bead.xy) / bead.z, held = ss(1.0, 2.5, bead.z / px), fine = 0.014;         // (a pearl too small to see is not there; how fine a wire is)
  float au = max(stroke(wire, fine, px), within((ball - 1.0) * bead.z, px) * held);              // what of it is gold
  if (craft == C_CORD) {
    // lozenges and bands between two wires, by turns
    float hl = 0.5 * rib.z, x = abs(gRib.x - 0.5) * rib.z, odd = mod(floor(on.x), 2.0);
    float d = mix((x / (0.62 * hl) + abs(on.y) / 0.62 - 1.0) * 0.36 * hl, x - 0.36 * hl, odd), seen = ss(1.0, 0.86, abs(on.y)) * ss(0.12, 0.05, px / on.z);
    in_ = within(d, px) * seen; up = 0.10 * on.z * ss(0.0, -0.2 * hl, d);
    fine = 0.06 * hl; au = stroke(d, fine, px) * seen;
  } else if (craft == C_YARN) {
    // twisted cords, one of them a wire of gold
    float x = 2.0 * (on.x - on.w) - 1.0, seen = ss(0.5, 0.2, px / on.z);
    float round_ = mix(0.7, roundOf(x, 0.5 * on.z * s), seen), ply = glint(cos(TAU * (on.y + 0.4 * x)), 2.0) * ss(0.12, 0.06, px / on.z);
    float dark = (0.42 + 0.58 * round_) * (1.0 - 0.22 * ply);
    gCol *= dark; gDim *= dark; gH += on.z * (0.4 * round_ - 0.10 * ply) * s;
    au = on.w == 4.0 ? 0.85 * seen : 0.0;
  } else if (craft != 0.0 && craft != C_GOLD) {
    vec2 l = on.xy / on.z;
    float x = length(l), a = atan(l.x, l.y + 1e-7), e = px / on.z;
    if (craft == C_INLAY) {
      // a flower, gold round its petals and at its heart
      float d = (x - 0.58 - 0.20 * cos(a * (5.0 + mod(on.w, 4.0)) + uTime * 0.4 * (mod(on.w, 2.0) - 0.5))) * on.z, seen = ss(0.09, 0.05, e);
      in_ = within(d, px) * seen; up = 0.12 * on.z * ss(0.0, -0.2 * on.z, d);
      fine = 0.04 * on.z; au = max(stroke(d, fine, px), within((x - 0.22) * on.z, px)) * seen;
    } else {
      // a setting of gold pearls on a dark ground…
      a = a / TAU * 8.0 + 8.0;
      float d = length(vec2((fract(2.0 * a) - 0.5) * 0.342, x - 0.86)) / 0.13, pearl = sqrt(max(1.0 - d * d, 0.0));
      float set = within(0.74 - x, e), even = ss(0.05, 0.12, e);                 // (too fine to be seen one by one, they are a band of gold)
      au = set * mix(within((d - 1.0) * 0.13, e), 0.7, even); fine = 0.0;
      gDim *= mix(1.0, mix(0.18 + 0.82 * pearl, 0.6, even), set); gCol *= mix(1.0, 0.15, set); gH += (0.13 * pearl - 0.08 * set) * on.z * s;
      gTag.xy = vec2(fract(floor(2.0 * a) * 0.3125 + on.w / 2.4 + 0.01), set * ss(2.0, 4.0, 0.13 / e));   // (they twinkle, each in its turn)
      if (craft == C_GEM) {
        // …and the gem in it: eight facets round its table, and a star that shows in it from below, each ray with a light
        // side and a dark one. A facet turned from the light is not greyer but deeper in its colour. (Too small for
        // facets, it is one drop of that colour.)
        x /= 0.74; e /= 0.74;
        float mid = fract(a) - 0.5, f = x * cos(mid * TAU / 8.0), star = mix(0.20, 0.62, sq(2.0 * mid)), crown = ss(-e, e, f - 0.56);
        float ray = 1.30 + 0.40 * clamp(mid * x / e, -1.0, 1.0);
        float cut = mix(mix(0.62, ray, ss(e, -e, x - star)), 0.92 + 0.34 * sin(2.4 * floor(a) + 0.6 * uTime + wheel), crown);
        cut = mix(0.95, cut, ss(0.20, 0.08, e));
        gH += 0.55 * on.z * s * min(1.0, (1.10 - f) / 0.54) * (1.0 - set);
        gCol *= mix(cut * mix(vec3(1.0), col, clamp(1.8 * (1.0 - cut), 0.0, 1.0)), vec3(1.0), set);
        gEdge = max(gEdge, 0.8 * (1.0 - set) * max(stroke(f - 0.56, 0.03, e), stroke(x - star, 0.02, e) * (1.0 - crown)));
        gEm = gCol * ((1.0 - set) * (0.20 + 1.1 * lit) * cut);
      } else {
        // …or an eye, as round as one
        float globe = sqrt(max(1.0 - sq(x / 0.74), 0.0));
        gDim *= mix(0.35 + 0.65 * globe, 1.0, set); gH += 0.55 * on.z * s * globe;
      }
    }
  }
  if (held > 0.0 && ball < 1.0) {
    float dome = sqrt(1.0 - ball * ball);
    gDim = mix(gDim, 0.4 + 0.6 * dome, held); gH += (0.3 + 0.7 * dome) * bead.z * held * s;
  } else if (gRib.y > 0.0) carve();
  // (what is set in is enamel: in a dark thing the bright colour of its number, in a light one the deep colour across the
  // palette from its own; and it glimmers, for in half dark a warm colour without a light of its own is brown)
  vec3 enamel = mix(1.25 * bright * bright, uPal[3] * near.x + uPal[4] * near.y + uPal[1] * near.z + uPal[2] * near.w, ss(0.44, 0.54, light));
  setIn(enamel, in_, up * s * in_);
  gEm += enamel * (0.6 * in_ * gDim);
  gild(au, 0.03 * s * ss(1.2, 4.0, fine / px));
  gEm += (gCol + 0.18 * bright * gDim) * (aura * (0.15 + 0.9 * lit) * (1.0 - au));
  if (craft == C_IRIS) {
    // (upright, wherever on the ring it is, and looking about)
    vec2 o = v / r, l = mat2(o.y, o.x, -o.x, o.y) * on.xy - 0.045 * vec2(sin(uTime * 0.53 + wheel), cos(uTime * 0.41 + 2.0 * wheel));
    iris(l / 0.22, 0.22 * s, 0.13 * wheel + 0.4, 0.4 + 0.5 * wave);
  }

  // Rings too fine to draw fade into bands of their colours, and lie flat: all that is seen of the next world's
  // mandala while its window is still small.
  float drawn = ss(0.26, 0.10, px);
  gCol = mix(mix(uPal[2], uPal[5], mod(floor(y), 2.0)) * 0.45, gCol, drawn);
  gH = mix(BACK, gH, drawn); gEdge *= drawn; gMetal *= drawn; gEm *= drawn;
  gEm += gCol * (0.9 * wave * wave);
  // It lies in half dark, darkest in the pool the figure stands in; one side of it is the lighter, and which that is goes
  // slowly round. Gold catches what light there is. The rings of a kick are light running over it.
  float off = r * ${f(1 / (desc.reach || 1))};                     // (in radii of the figure)
  float sweep = 1.0 + 0.30 * dot(v / r, vec2(cos(X_RIM), sin(X_RIM)));
  return min((0.34 * sweep + 0.56 * wave) * (1.0 + 0.5 * gMetal) * mix(0.24, 1.0, ss(0.65, 1.90, off)) * shut * (1.0 + 0.20 * L_NEON), 1.0);
}
`;
}

// ── how a world gives ───────────────────────────────────────────────────────
/** The two flows a world is pushed along: waves to a unit across and up (radians), and how hard each pushes. */
export const FLOWS = [[4.3, 3.7, 1.0], [7.9, 8.6, 0.55]];
/** Round the portal nothing moves: within the first of these distances from it all is at rest, from the second on it gives freely. */
export const FLOW_REST = [0.05, 0.60];

const num = (v) => v.toFixed(3);
export const MAIN = /* glsl */`
// What a world hands to the light (./light.js reads it back).
layout(location = 0) out vec4 outColor;    // what needs no light: the background, and whatever glows; alpha: the figure's coverage
layout(location = 1) out vec4 outPaint;    // the paint (its square root, halved), and how much of the pixel it is
layout(location = 2) out vec4 outForm;     // the height, 24 bits over -1 … 3 world units; gloss (32 steps) and metal (8)
layout(location = 3) out vec4 outWear;     // the pillow's edge; film; the bead's own number; how far it twinkles and how thin it is (16 steps each)

uniform vec2 uMelt;        // how far the world gives (world units; 0: not at all), and where its waves stand (radians, wraps at TAU)
// The world gives, like something seen through slow water: it is pushed along the lines of two flows, so that forms
// swim and swell and keep their size. The two sides of a face give alike; and round the portal all is at rest, so
// that a dive falls straight.
vec2 melt(vec2 q) {
  float free = uMelt.x > 0.0 ? ss(${num(FLOW_REST[0])}, ${num(FLOW_REST[1])}, length(q - E_THROAT)) : 0.0;
  if (free <= 0.0) return q;
  vec2 a = q * vec2(${num(FLOWS[0][0])}, ${num(FLOWS[0][1])}) + vec2(0.0, uMelt.y), b = q * vec2(${num(FLOWS[1][0])}, ${num(FLOWS[1][1])}) + vec2(0.0, 1.3 - 2.0 * uMelt.y);
  return q - uMelt.x * free * (${num(FLOWS[0][2])} * vec2(sin(a.x) * sin(a.y), cos(a.x) * cos(a.y)) + ${num(FLOWS[1][2])} * vec2(sin(b.x) * sin(b.y), cos(b.x) * cos(b.y)));
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / (0.5 * uRes.y);
  gPx = 2.0 / (uRes.y * uCam.z);
  gMatte = -1.0;
  vec2 q = melt((p - uCam.xy) / uCam.z);
  vec3 col = world(q);
  float seen = max(gMatte, 0.0);                            // how much of the light's picture this pixel shows: all of the figure
#ifdef MANDALA
  // The mandala, under the figure: what the figure left here is put by, the mandala is laid in its place, and the
  // figure goes back over it as far as it covers the pixel. Whatever light is behind the figure falls on it, and is
  // seen by that.
  float ground = uGround.x * (1.0 - gVeil);
  if (ground > 0.0 && seen < 1.0) {
    vec3 col1 = gCol; vec4 tag1 = gTag;
    float h1 = gH, gl1 = gGl, edge1 = gEdge, metal1 = gMetal, c = seen;
    float lit1 = mandala(q, p) * ground;
    col = mix(col * (1.0 - 0.85 * ground) + (gEm + gCol * col * 2.2) * lit1, col, c);
    gCol = mix(gCol, col1, c); gTag = mix(gTag, tag1, c); gGl = mix(gGl, gl1, c); gEdge = mix(gEdge, edge1, c); gMetal = mix(gMetal, metal1, c);
    gH = c >= 0.5 ? h1 : mix(BACK, gH, ss(0.0, 0.5, ground));      // (as it comes, it rises out of the ground)
    seen = mix(lit1, 1.0, c);
  }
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
  float lit = seen * mix(1.0, uWin.w, inner);
  float ring = mix(exp(-max(d - 1.0, 0.0) * 20.0), ss(0.93, 1.0, d), inner);
  col = mix(col, rim, ring * uRing);
  lit *= 1.0 - ring * uRing;
  // Alpha is the figure's coverage: what the post chain keeps whole, and lays
  // its trails and echoes behind. A world without the kit has no forms to ask:
  // whatever it lights is its figure. A small window belongs to the figure it
  // opens in; as it grows into a world of its own, what it shows decides, and
  // its rim stays the edge of the figure around it.
  float cov = gMatte < 0.0 ? clamp(max(col.r, max(col.g, col.b)) * 4.0 - 0.3, 0.0, 1.0) : gMatte;
  float grown = ss(0.25, 0.90, uWin.z * uRes.y / length(uRes));
  cov = mix(cov, mix(1.0, cov, grown * (1.0 - ring)), inner);
  outColor = vec4(safe(col), cov);
  outPaint = outWear = vec4(0.0);
  outForm = vec4(16.0 / 255.0, 0.0, 0.0, 0.0);              // (at BACK)
#ifdef PILLOW
  if (lit > 0.0) outPaint = vec4(sqrt(clamp(gCol * 0.5, 0.0, 1.0)), lit);
  float h = floor(clamp((gH + 1.0) * 0.25, 0.0, 1.0) * 16777215.0);
  float h1 = floor(h / 65536.0), h2 = floor((h - h1 * 65536.0) / 256.0);
  outForm = vec4(h1, h2, h - h1 * 65536.0 - h2 * 256.0, floor(clamp(gGl, 0.0, 1.0) * 31.0 + 0.5) * 8.0 + floor(clamp(gMetal, 0.0, 1.0) * 7.0 + 0.5)) / 255.0;
  outWear = vec4(gEdge, gTag.w, gTag.x, (floor(clamp(gTag.y, 0.0, 1.0) * 15.0 + 0.5) * 16.0 + floor(clamp(gTag.z, 0.0, 1.0) * 15.0 + 0.5)) / 255.0);
#endif
}
`;
