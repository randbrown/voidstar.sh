// Mahākāla — Great Time, Beyond Time. The wrathful protector who hangs by the
// back door at Randyland2, brought on stage.
//
// The face IS the home mask: a photograph of Randy's blue Mahākāla, cut out
// and baked with a relief (height) map so it turns in real parallax instead of
// sliding around as a flat sticker. Everything else is drawn in light around
// it: the fire aureole, the crown's flames, the mala, the sparks.
//
// What is iconography here, and what it is wired to:
//
//   THREE EYES — past, present, future. The eye on the left glows with the
//     PAST (a ~5 s memory of loudness), the third eye with the PRESENT (the
//     hit itself), the eye on the right with the FUTURE: a tempo follower
//     ramps it up toward the kick it expects next, so it brightens BEFORE the
//     beat lands and the third eye answers when it does.
//   CROWN OF FIVE SKULLS — five poisons transmuted into five wisdoms. Each
//     skull drinks one band of the spectrum (sub → air, left → right) and
//     charges like a neuron; when it is full it fires: a burst in its wisdom
//     colour (blue · yellow · white · red · green) and a flame that stands on
//     the skull for as long as that band keeps feeding it.
//   FIRE AUREOLE — the flames that burn off neurosis are the spectrum itself,
//     wrapped around the mask: bass at the chin, air at the crown. They hug
//     the mask's true silhouette (a baked distance field).
//   KĀLA, TIME — `kala` is the clock the fire runs on, and loudness winds it:
//     silence slows the flames toward stillness, a loud passage makes time
//     rush.
//   MALA — 108 beads ring the figure and the kick counts them. Each bead
//     keeps the colour of the band that dominated its beat and how hard it
//     landed, so the ring is a readable record of the last 108 beats; with no
//     drums, loudness itself tells the beads. A full round flashes the ring.
//   MOUTH — the hole between the teeth is a real hole: an inner fire burns
//     behind it, the jaw drops with the bass, and a strong kick roars a ring.
//
// Render (`render`) — how the mask is drawn. The relief march leaves every
// pixel knowing its point on the surface, its height and its normal, which is
// all a 3D viewport knows too, so the same mask can be shown as a model:
//   photo    as it hangs by the door
//   clay     the untextured sculpt (a matcap in the colour's own material)
//   wire     a triangle mesh; its lines bend over the relief, its vertices
//            spark with the highs
//   facet    low-poly: one colour and one normal per triangle
//   points   the mesh's vertices as a point cloud, nearer points larger
//   topo     contour lines of the height field, crawling on the kāla clock
//   normal   the tangent-space normal pass
//   holo     a projection: fresnel edges, scan rows, channels split by the
//            highs — and the fire shows through it
// `digitize` is how far a digital render takes over from the photograph (a
// kick slams it the rest of the way), `mesh` the pitch of the lattice they
// are all drawn on. Digitized, the surroundings follow: the fire becomes a
// mesh of flat or wire triangles, embers become pixels and plus signs, the
// mala a dial of 108 ticks, each eye gets a tracking ring. A change of style
// is a scan line climbing the screen. And the music plays the model:
//   kick          a band of light pings down the relief, nose first
//   bass          swells how far the mesh's lines are lifted over the relief
//   roar          tears a few rows sideways and drops the mesh one level of
//                 detail for a few frames
// Colours (`palette`) recolour only the blue paint of the mask, so the flame
// brows, teeth and skulls stay as carved: blue (as it hangs, the default),
// black (Nagpo Chenpo, the Great Black One — in wire, a nagthang: gold line
// on black), white (the White Protector, Chintamani), gold (the bringer of
// plenty, Daikokuten's echo), red — and void, which is no legend's but
// voidstar's own: void blue, cyan fire, neural magenta.
// Rites (`rite`) are the four enlightened activities, as four ways of moving:
//   pacify     slow, even fire; motes drifting up
//   enrich     jewels in the five colours rain down
//   magnetize  the fire swirls and everything spirals inward
//   subjugate  the fire roars outward, the mask shakes on the kick
// `auto` picks the rite that belongs to the colour.
//
// Pose — the performer is usually locked in place (seated at a steel), so
// nothing here reads WHERE they are, only how they move against their own
// resting pose (the pose.rel.* / pose.motion channels, pose-relative.js):
//   head sway / nod      → the mask turns and nods with you; the eyes lead
//   shoulder tilt        → the mask rolls
//   lean toward camera   → the mask looms            (modulator on `scale`)
//   hands lift / spread  → embers rise / the flames and the mala open out
//   movement energy      → stokes the fire and winds time
//                                          (modulators on `wrath`, `kala`)
// All of it eases to an idle drift when nobody is in frame.
//
// Idle (audio off): the fire smoulders on its own slow clock, the eyes take
// turns, the skulls fire now and then, a bead is told every second or so.
//
// The mask art lives in src/assets/qualia/mahakala/ (scripts/mahakala-bake.py
// makes it from a photo). Until it has loaded — or if it can't — the quale
// still runs: flames around a plain oval, three eyes in the dark.

import { compileProgram, makeFullscreenTri, FULLSCREEN_VERT, makeUniformGetter } from '../webgl.js';
import { scaleAudio } from '../field.js';
import { primaryPerson } from '../pose-features.js';
import colorUrl  from '../../../assets/qualia/mahakala/home-color.webp?url';
import reliefUrl from '../../../assets/qualia/mahakala/home-relief.png?url';
import ART from '../../../assets/qualia/mahakala/home.json';

// ── Shader ───────────────────────────────────────────────────────────────────
// One fullscreen pass. Layers, back to front: mala · fire aureole · skull
// flames · the mask (relief-mapped, in the chosen render style) · sparks,
// roar rings, third-eye flare, the scan line.
//
// Spaces:  p  screen, y up, half-height = 1
//          m  figure plane: centred on the mask, mask half-height = 1
//             (so the mask spans x ∈ ±uA, y ∈ ±1)

const FRAG = /* glsl */`#version 300 es
precision highp float;
precision highp int;
in  vec2 vUv;
out vec4 outColor;

#define PI  3.14159265
#define TAU 6.28318531
#define STEPS 14

uniform sampler2D uColor;     // RGBA cutout of the mask
uniform sampler2D uRelief;    // R height · G signed distance · B soft alpha
uniform sampler2D uSpec;      // 64x1 log spectrum
uniform sampler2D uMala;      // 108x1 bead colour (rgb) + strength (a)

uniform vec2  uRes;
uniform float uTime;
uniform float uKala;          // the fire's own (audio-wound) clock
uniform float uMaskOn;        // 0 → 1 once the art is uploaded
uniform float uLod;
uniform vec2  uCenter;
uniform float uScale;
uniform vec2  uRot;           // cos, sin of the roll
uniform vec2  uTilt;          // tan(yaw), tan(pitch)
uniform vec2  uFore;          // foreshortening, cos(yaw), cos(pitch)
uniform float uDepth;         // relief depth, figure units
uniform float uPivot;         // height that stays put while the mask turns
uniform float uA;             // mask texture aspect (w / h)
uniform float uPx;            // figure units per pixel

uniform float uJaw;
uniform vec4  uJawP;          // line y, fang dip, mouth x, _
uniform vec4  uJawF;          // fangFrom, fangTo, fadeFrom, fadeTo (|x| from mouth)
uniform vec4  uGaze;          // xy both eyes, zw third eye (figure units)
uniform vec3  uEyePos[3];     // xy + iris radius: left, third, right
uniform vec3  uEyeGlow;
uniform vec3  uEyeCol;
uniform vec3  uSkullPos[5];   // xy + radius
uniform vec4  uSkullTop[5];   // flame foot xy + axis xy
uniform vec3  uSkull[5];      // charge, burst, standing flame
uniform vec3  uWisdom[5];
uniform vec4  uMouth;         // centre xy, radii xy
uniform float uMouthFire;
uniform vec3  uRing[3];       // age, strength, _

uniform vec4  uSkinA;         // hue, hue-replace, sat x, value x
uniform vec4  uSkinB;
uniform vec4  uSkinX;         // liftA, liftB, accentShiftA, accentShiftB
uniform float uSkinT;

uniform vec3  uFlame0;        // deep
uniform vec3  uFlame1;        // body
uniform vec3  uFlame2;        // hot core
uniform vec4  uFlameP;        // length, gain, turbulence, swirl
uniform vec4  uLight;         // key light xy, key amount, rim amount
uniform vec2  uExpo;          // mask exposure, under-light

uniform vec3  uLineCol;

// render style: 0 photo · 1 clay · 2 wire · 3 facet · 4 points · 5 topo ·
// 6 normal · 7 holo
uniform vec4  uDig;           // style above the scan line, below it, line height (0..1), digitize
uniform vec4  uMesh;          // lattice cells / unit, height lift, contour phase, sparkle
uniform vec4  uPing;          // depth-ping level, its strength, glitch tear, scan-line glow
uniform vec4  uInk;           // the colour's line ink, how far it replaces the paint's own hue
uniform vec3  uClay;          // the colour's untextured material

uniform vec4  uMalaP;         // radius (screen), gain, head index, head pulse
uniform float uMalaFlash;
uniform vec4  uSpark;         // travel y, travel r, gain cartesian, gain polar
uniform vec4  uSparkP;        // density, jewel, swirl, highs
uniform vec4  uFlare;         // third-eye flare: xy (figure), strength, _

float gDig;                   // how digital this pixel is (set first thing in main)

// ── noise ──
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
             mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
}
float hash31(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.11, 0.23, 0.37));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise3(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash31(i),                      hash31(i + vec3(1.0, 0.0, 0.0)), f.x),
                 mix(hash31(i + vec3(0.0, 1.0, 0.0)), hash31(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
             mix(mix(hash31(i + vec3(0.0, 0.0, 1.0)), hash31(i + vec3(1.0, 0.0, 1.0)), f.x),
                 mix(hash31(i + vec3(0.0, 1.0, 1.0)), hash31(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z);
}

// ── colour ──
vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-10)), d / (q.x + 1e-10), q.x);
}
vec3 hsv2rgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}
// Repaint the mask: only its blue paint takes the new skin colour; the warm
// accents (flame brows, beard, lips) can be nudged so they keep their contrast.
vec3 repaint(vec3 c, vec3 hsv, float blue, float warm, vec4 skin, float lift, float accent) {
  vec3 k = hsv;
  k.x = mix(hsv.x, skin.x, skin.y);
  k.y = clamp(hsv.y * skin.z, 0.0, 1.0);
  k.z = clamp(hsv.z * skin.w + lift * (0.35 + 0.65 * hsv.z), 0.0, 1.0);
  vec3 o = mix(c, hsv2rgb(k), blue);
  if (abs(accent) > 0.001) o = mix(o, hsv2rgb(vec3(fract(hsv.x + accent + 1.0), hsv.y, hsv.z)), warm);
  return o;
}

// ── mask geometry ──
vec2 m2uv(vec2 q) { return vec2(q.x / (2.0 * uA) + 0.5, 0.5 - q.y * 0.5); }

// Where to read the art for figure point q.
// The jaw: everything below the tooth line reads from higher up, clamped at
// the line — so the cavity stays a cavity and the lip corners stretch.
vec2 jawQ(vec2 q) {
  float dx = abs(q.x - uJawP.z);
  float y0 = uJawP.x - uJawP.y * smoothstep(uJawF.x, uJawF.y, dx);
  float j  = uJaw * (1.0 - smoothstep(uJawF.z, uJawF.w, dx));
  if (q.y < y0) q.y = min(y0, q.y + j);
  return q;
}
// …plus the gaze: the irises slide inside their sockets.
vec2 warpQ(vec2 q) {
  for (int i = 0; i < 3; i++) {
    vec3 e = uEyePos[i];
    vec2 g = (i == 1) ? uGaze.zw : uGaze.xy;
    float d = length(q - e.xy);
    q -= g * (1.0 - smoothstep(e.z * 0.95, e.z * 2.2, d));
  }
  return jawQ(q);
}
// The relief only needs the jaw (an iris is flat) — this runs per march step.
float heightAt(vec2 q) { return textureLod(uRelief, m2uv(jawQ(q)), 0.0).r; }

// Signed distance to the mask silhouette (+ outside), figure units. Past the
// edge of the baked field it continues as distance to the texture's box.
float maskSd(vec2 m) {
  vec2 uv = m2uv(m);
  vec2 cuv = clamp(uv, 0.0, 1.0);
  float sd = (textureLod(uRelief, cuv, 0.0).g - 0.5) * 0.5;
  vec2 o = (uv - cuv) * vec2(2.0 * uA, 2.0);
  float tex = sd + length(o);
  float oval = (length(m / vec2(0.66, 0.94)) - 1.0) * 0.66;
  return mix(oval, tex, step(0.5, uMaskOn));
}

// ── the lattice ──
// One equilateral-triangle mesh is the grammar of every digital style: its
// edges are the wireframe, its vertices the point cloud, its faces the
// low-poly facets (and, at a coarser pitch, the fire's).
// n = cells per figure unit. Returns the centroid of the triangle x falls in;
// e = distance to the nearest edge of each of the three edge families,
// v.xy = offset from the nearest vertex (both in figure units), v.z = that
// vertex's own random number.
vec2 triCell(vec2 x, float n, out vec3 e, out vec3 v) {
  vec2 k = vec2(x.x - x.y * 0.57735, x.y * 1.15470) * n;
  vec2 c = floor(k), f = k - c;
  float u = f.x + f.y;
  e = vec3(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y), min(abs(u - 1.0), min(u, 2.0 - u))) * (0.866025 / n);
  vec2 r = floor(f + 0.5);
  vec2 dv = f - r;
  v = vec3(vec2(dv.x + dv.y * 0.5, dv.y * 0.866025) / n, hash21(c + r));
  vec2 cc = c + (u > 1.0 ? vec2(2.0 / 3.0) : vec2(1.0 / 3.0));
  return vec2(cc.x + cc.y * 0.5, cc.y * 0.866025) / n;
}

// ── fire aureole ──
// sd is the signed distance to the mask's silhouette. Outside it the fire is
// tongues, carved by noise and bent upward as they leave; how far they reach
// at each point round the ring is the spectrum (bass at the chin, air at the
// crown). Inside it (seen through the mouth, and through the hologram) it is
// a darker bed.
vec3 aureole(vec2 m, float sd, float ring, out float field) {
  field = -1.0;
  float L = uFlameP.x;
  float dOut = max(sd, 0.0);
  // soft halo, always — the figure never sits in pure black
  vec3 col = uFlame0 * exp(-dOut * (3.6 / max(L, 0.05))) * 0.20 * uFlameP.y;
  if (dOut > L * 2.6) return col;

  vec2 c = m + vec2(0.0, 0.10);
  float r = length(c);
  vec2 w = c - vec2(0.0, 0.50 * r * r / (1.0 + r));      // read from lower down the further out
  float sw = uFlameP.w * r * 1.5;                       // swirl
  float cs = cos(sw), sn = sin(sw);
  w = vec2(cs * w.x - sn * w.y, sn * w.x + cs * w.y);
  vec2 u = normalize(w + vec2(1e-4, 0.0));
  float t = uKala;
  float n = 0.55 * noise3(vec3(u * 3.1, r * 1.5 - t * 0.9))
          + 0.30 * noise3(vec3(u * 7.3 + 7.0, r * 3.4 - t * 1.8))
          + 0.15 * noise3(vec3(u * 15.0 + 3.0, r * 7.0 - t * 3.1));
  n = 0.5 + (n - 0.5) * (0.55 + 0.95 * uFlameP.z);       // turbulence = how ragged

  float ang = atan(c.x, -c.y);                           // 0 at the chin, ±π at the crown
  float up = 0.5 - 0.5 * cos(ang);
  float spec = texture(uSpec, vec2(abs(ang) / PI * 0.94 + 0.03, 0.5)).r;
  float len = L * (0.55 + 0.75 * up) * (0.40 + 1.30 * spec) * (1.0 + ring * 0.8);
  float hn = dOut / max(len, 1e-3);
  float body = n * 1.5 - hn * 1.2 - 0.14;
  field = body;
  float I = smoothstep(0.0, 0.40, body);
  // the root: a hot skin of fire that hugs the outline whatever the tongues do
  float root = exp(-hn * 4.5) * (0.55 + 0.45 * n);
  I = max(I, root * 0.85);
  float heat = clamp(body, 0.0, 1.0) * 0.8 + root * 0.55 + ring * 0.2;
  if (sd < 0.0) {
    float edge = smoothstep(-0.85, 0.0, sd);
    float bed = smoothstep(0.30, 0.80, n + 0.16 * edge);
    float k = edge * edge * edge;
    I = mix(0.20 + bed * (0.36 + 0.26 * edge), I, k);
    heat = mix(bed * 0.46, heat, k);
  }
  vec3 f = mix(uFlame0, uFlame1, smoothstep(0.02, 0.50, heat));
  f = mix(f, uFlame2, smoothstep(0.62, 1.15, heat));
  col += f * I * uFlameP.y * (0.50 + 0.50 * min(heat, 1.0));
  return col;
}

// ── the fire, digitized ──
// The same flames, drawn the way the mask is: sampled once per triangle of a
// coarser lattice (flat faces for the solid styles, glowing edges for the
// wire ones, one point per face for the point cloud), or — for topo — as the
// contour lines of the flame field itself, flowing outward.
vec3 meshFire(vec2 m, float sd, float ring, int style) {
  float fld;
  if (style == 5) {
    vec3 f = aureole(m, sd, ring, fld);
    float w = abs(fract(fld * 3.2 + uKala * 0.55) - 0.5);
    float line = smoothstep(0.16, 0.03, w) * smoothstep(-0.30, 0.05, fld);
    return f * (0.07 + 1.6 * line);
  }
  vec3 ed, vx;
  float n = uMesh.x * (style == 4 ? 0.80 : 0.46);
  vec2 c = triCell(m, n, ed, vx);
  vec3 f = aureole(c, maskSd(c), ring, fld);
  // every face catches the light its own way, and the dim ones go out — so
  // the flame tips break up into loose triangles instead of ending in a slab
  float l = dot(f, vec3(0.30, 0.59, 0.11));
  float jit = hash21(c * n * 3.7);
  f *= (0.45 + 1.0 * jit) * smoothstep(0.05 + 0.10 * jit, 0.32, l);
  if (style == 4) {
    float r = (0.06 + 0.20 * sqrt(clamp(l * 1.6, 0.0, 1.0))) / n;
    return f * 1.6 * (1.0 - smoothstep(r - uPx, r + uPx, length(m - c)));
  }
  float line = 1.0 - smoothstep(0.4, 1.4, min(ed.x, min(ed.y, ed.z)) / uPx);
  if (style == 1 || style == 3 || style == 6) return f * 0.85 * (1.0 - 0.45 * line);
  return f * (0.08 + 1.5 * line);
}

// ── mala ──
vec3 mala(vec2 p) {
  float R = uMalaP.x;
  float r = length(p);
  float dr = r - R;
  if (abs(dr) > 0.07 || uMalaP.y < 0.002) return vec3(0.0);
  float fi = fract(atan(p.x, p.y) / TAU) * 108.0;     // 0 at the top, clockwise
  float idx = floor(fi + 0.5);
  float along = (fi - idx) * (TAU * R / 108.0);
  idx = mod(idx, 108.0);
  vec4 b = texture(uMala, vec2((idx + 0.5) / 108.0, 0.5));
  float guru = step(idx, 0.5);                          // the bead the count starts from
  float rad = 0.0095 * (0.8 + 0.7 * b.a + 0.9 * guru);
  float bd = length(vec2(along, dr));
  // digital: the beads become the ticks of a dial
  float bt = mix(bd, max(abs(along) * 2.4, abs(dr) * 0.5), gDig);
  float core = smoothstep(rad, rad * 0.5, bt);
  float halo = exp(-bd * bd / (rad * rad * 5.0)) * (1.0 - 0.6 * gDig);
  float head = step(abs(idx - uMalaP.z), 0.5) * uMalaP.w;
  vec3 c = b.rgb * (core * (0.10 + 1.25 * b.a) + halo * b.a * 0.55);
  c += uLineCol * core * (0.085 + 0.20 * guru);          // untold beads: faint
  c += vec3(1.0, 0.96, 0.88) * (core + halo) * head * 0.9;
  c += uLineCol * 0.028 * smoothstep(0.003, 0.0, abs(dr));
  c += (b.rgb * 0.6 + uLineCol * 0.4) * (core + halo * 0.6) * uMalaFlash;
  return c * uMalaP.y;
}

// ── sparks ──
vec3 sparkTint(float r) {
  // embers by default; with uSparkP.y they become jewels in the five colours
  vec3 ember = mix(uFlame1, uFlame2, r);
  int k = int(floor(r * 4.999));
  vec3 jewel = uWisdom[k];
  return mix(ember, jewel, uSparkP.y);
}
// An ember is a soft dot; digitized, it is a pixel or a plus sign.
float sparkShape(vec2 d, float s, float r) {
  float v = exp(-dot(d, d) / (s * s));
  if (gDig > 0.001) {
    vec2 a = abs(d);
    float px = r > 0.5
      ? step(max(a.x, a.y), s * 0.75)
      : step(min(a.x, a.y), s * 0.24) * step(max(a.x, a.y), s * 1.5);
    v = mix(v, px, gDig);
  }
  return v;
}
vec3 sparksCart(vec2 p, float sc, float seed) {
  vec2 g = p * sc;
  g.y -= uSpark.x * sc * (0.7 + 0.5 * fract(seed * 0.37));
  g.x += sin(g.y * 0.33 + seed) * 0.7;
  vec2 c = floor(g), f = fract(g) - 0.5;
  vec2 r = hash22(c + seed);
  if (r.x > uSparkP.x) return vec3(0.0);
  vec2 o = (hash22(c * 1.7 + seed + 3.1) - 0.5) * 0.6;
  float tw = 0.5 + 0.5 * sin(uTime * (2.0 + r.y * 7.0) + r.x * 40.0);
  float s = 0.045 + 0.075 * r.y;
  float v = sparkShape(f - o, s, r.y);
  return sparkTint(r.y) * v * (0.35 + 0.65 * tw) * (0.6 + 0.9 * uSparkP.w);
}
vec3 sparksPolar(vec2 m, float seed) {
  float r = length(m) + 1e-4;
  float a = atan(m.y, m.x);
  vec2 g = vec2(a / TAU * 30.0, log(r) * 4.6 - uSpark.y);
  g.x += g.y * uSparkP.z;                                // swirl → spiral arms
  vec2 c = floor(g), f = fract(g) - 0.5;
  c.x = mod(c.x, 30.0);
  vec2 rr = hash22(c + seed);
  if (rr.x > uSparkP.x * 1.15) return vec3(0.0);
  vec2 o = (hash22(c * 1.7 + seed + 5.3) - 0.5) * 0.6;
  float tw = 0.5 + 0.5 * sin(uTime * (2.0 + rr.y * 7.0) + rr.x * 40.0);
  float s = 0.05 + 0.07 * rr.y;
  float v = sparkShape(f - o, s, rr.y);
  return sparkTint(rr.y) * v * (0.35 + 0.65 * tw) * (0.6 + 0.9 * uSparkP.w) * smoothstep(0.25, 0.7, r);
}

// ── the mask ──
// The mask's paint at a texel, in the current colour (A → B cross-fade).
vec3 paint(vec3 c) {
  vec3 hsv = rgb2hsv(c);
  float blue = smoothstep(0.47, 0.53, hsv.x) * (1.0 - smoothstep(0.72, 0.78, hsv.x)) * smoothstep(0.12, 0.30, hsv.y);
  float warm = (1.0 - smoothstep(0.17, 0.22, hsv.x)) * smoothstep(0.30, 0.50, hsv.y) * smoothstep(0.20, 0.40, hsv.z);
  vec3 o = repaint(c, hsv, blue, warm, uSkinA, uSkinX.x, uSkinX.z);
  if (uSkinT > 0.001) o = mix(o, repaint(c, hsv, blue, warm, uSkinB, uSkinX.y, uSkinX.w), uSkinT);
  return o;
}

// Relief-mapped: march the view ray down through the baked height field so
// the nose, brows and skulls slide over the face as the mask turns. That
// leaves every pixel knowing its point on the surface, its height and its
// normal — which is all a 3D viewport knows too, so the digital styles are
// just other ways of drawing the same model.
void shadeMask(vec2 m, float ring, int style, float dg, out float alpha, out vec3 col, out float cavity) {
  vec2 shift = uTilt * uDepth;
  vec2 q = m;
  float travel = length(shift);
  if (travel > 1e-4) {
    // more steps the further the mask is turned; a still mask costs almost nothing
    int steps = int(clamp(ceil(travel * 64.0), 4.0, float(STEPS)));
    float ds = 1.0 / float(steps);
    float s = 1.0, ps = 1.0;
    q = m - (1.0 - uPivot) * shift;
    float ph = heightAt(q);
    if (ph < 1.0) {
      for (int i = 0; i < steps; i++) {
        s -= ds;
        q = m - (s - uPivot) * shift;
        float hh = heightAt(q);
        if (hh >= s) {
          float a = ps - ph, b = hh - s;
          float sh = mix(ps, s, a / max(a + b, 1e-5));
          q = m - (sh - uPivot) * shift;
          break;
        }
        ps = s; ph = hh;
      }
    }
  }
  vec2 wq = warpQ(q);
  vec2 uv = m2uv(wq);
  vec4 tex = textureLod(uColor, uv, uLod);
  alpha = tex.a;
  // the mouth: how much this point is "inside the cavity" (for the inner fire)
  cavity = 1.0 - smoothstep(0.75, 1.2, length((wq - uMouth.xy) / uMouth.zw));
  col = vec3(0.0);
  if (alpha < 0.004) return;

  float e = 0.016;
  float hc = heightAt(q);
  float hx = heightAt(q + vec2(e, 0.0)) - hc;
  float hy = heightAt(q + vec2(0.0, e)) - hc;
  vec3 n = normalize(vec3(-hx * 0.68, -hy * 0.68, 2.0 * e));

  vec3 base = paint(tex.rgb);

  // The photo carries its own soft daylight; add a moving key so the relief
  // reads, a fire rim on the faces that turn away, and a glint on the lacquer.
  vec3 Lk = normalize(vec3(uLight.xy, 0.62));
  float dif = max(dot(n, Lk), 0.0);
  float rim = pow(clamp(1.0 - n.z, 0.0, 1.0), 1.5);
  float spec = pow(max(dot(reflect(-Lk, n), vec3(0.0, 0.0, 1.0)), 0.0), 26.0);
  vec3 lit = base * uExpo.x * (1.0 - uLight.z * 0.55 + uLight.z * 1.15 * dif);
  lit += uFlame1 * rim * uLight.w * (0.35 + 0.65 * base);
  lit += vec3(1.0, 0.95, 0.88) * spec * 0.30 * uLight.z;
  // the mouth fire lights the face from below
  float under = max(dot(n, normalize(vec3(0.0, -0.75, 0.45))), 0.0);
  float md = length((wq - uMouth.xy) / (uMouth.zw * 2.6));
  lit += uFlame1 * base * under * uExpo.y * 0.45;
  lit += mix(uFlame1, uFlame2, 0.4) * (0.15 + 0.85 * base) * exp(-md * md) * uMouthFire * 0.26;

  // ── digitized ──
  bool digital = style > 0 && dg > 0.001;
  if (digital) {
    const vec3 LUM = vec3(0.30, 0.59, 0.11);
    // the paint at full value, pulled toward the colour's own ink
    vec3 ink = base / max(max(base.r, max(base.g, base.b)), 0.10);
    ink = mix(clamp(mix(vec3(dot(ink, LUM)), ink, 1.6), 0.0, 1.0), uInk.rgb, uInk.a);
    float N = uMesh.x;
    // the surface lifted by its own height, so lines bend over the relief
    // even when the mask faces you square on
    vec2 ql = q + vec2(0.0, hc * uMesh.y);
    float cov = 1.0;
    float hp = hc;                       // the height the ping reads
    // lines and points carry form only through their brightness, so light
    // them off a steeper normal than the photo needs
    float form = pow(max(dot(normalize(vec3(n.xy * 2.4, n.z)), Lk), 0.0), 1.4);
    vec3 d;
    vec3 ed, vx;
    if (style == 1) {
      // clay — the untextured sculpt: a matcap, crevices darkened by how far
      // each point sits below its (blurred) surroundings
      float hb = textureLod(uRelief, m2uv(jawQ(q)), 4.5).r;
      float cav = clamp(0.5 + (hc - hb) * 3.5, 0.0, 1.0);
      float wrap = max(dot(n, Lk) * 0.62 + 0.38, 0.0);
      d = uClay * (0.10 + 1.05 * wrap * wrap) * (0.30 + 1.0 * cav);
      d += vec3(1.0, 0.97, 0.92) * spec * 0.50;
      d += uFlame1 * rim * uLight.w * 0.55;
    } else if (style == 2) {
      // wire — the mesh's edges, brighter where they face the light and
      // where they are near; its vertices spark with the highs
      triCell(ql, N, ed, vx);
      float line = 1.0 - smoothstep(0.30, 1.25, min(ed.x, min(ed.y, ed.z)) / uPx);
      float node = 1.0 - smoothstep(1.0, 2.2, length(vx.xy) / uPx);
      float tw = 0.5 + 0.5 * sin(uTime * (3.0 + 7.0 * vx.z) + vx.z * 50.0);
      d = ink * (line * (0.14 + 1.15 * form + 0.30 * hc * hc) + node * (0.15 + 1.1 * uMesh.w * tw));
      d += lit * 0.15;
    } else if (style == 3) {
      // facet — low-poly: each triangle is the flat plane through its three
      // corners' heights, in the one colour found at its centre
      float nf = N * 1.05;
      vec2 k = vec2(q.x - q.y * 0.57735, q.y * 1.15470) * nf;
      vec2 c = floor(k), f = k - c;
      float u = f.x + f.y;
      bool top = u > 1.0;
      vec2 A = vec2(c.x + c.y * 0.5, c.y * 0.866025) / nf;
      vec2 B = A + vec2(1.0, 0.0) / nf, C = A + vec2(0.5, 0.866025) / nf;
      if (top) A += vec2(1.5, 0.866025) / nf;
      float hA = heightAt(A), hB = heightAt(B), hC = heightAt(C);
      vec2 g;
      g.x = (top ? hA - hC : hB - hA) * nf;
      g.y = ((top ? hA - hB : hC - hA) * nf - 0.5 * g.x) / 0.866025;
      vec3 fn = normalize(vec3(-g * 0.62, 1.0));
      hp = (hA + hB + hC) / 3.0;
      float lodF = uLod + max(log2(1.0 / (nf * uPx)) - 2.0, 0.0);
      vec3 pc = paint(textureLod(uColor, m2uv(warpQ((A + B + C) / 3.0)), lodF).rgb);
      pc = clamp(mix(vec3(dot(pc, LUM)), pc, 1.35), 0.0, 1.0);
      float df = max(dot(fn, Lk), 0.0);
      float sf = pow(max(dot(reflect(-Lk, fn), vec3(0.0, 0.0, 1.0)), 0.0), 14.0);
      d = pc * uExpo.x * (0.22 + 0.95 * df) + vec3(1.0, 0.96, 0.90) * sf * 0.16;
      d += uFlame1 * pow(clamp(1.0 - fn.z, 0.0, 1.0), 1.5) * uLight.w * 0.4;
      float de = min(min(f.x, 1.0 - f.x), min(min(f.y, 1.0 - f.y), abs(u - 1.0))) * 0.866025 / nf;
      d *= 1.0 - 0.45 * (1.0 - smoothstep(0.3, 1.4, de / uPx));
    } else if (style == 4) {
      // points — the mesh's vertices as a scan: nearer points are larger,
      // and the highs make them twinkle
      float np = N * 1.3;
      triCell(ql, np, ed, vx);
      float tw = 0.5 + 0.5 * sin(uTime * (2.0 + 6.0 * vx.z) + vx.z * 50.0);
      float r = (0.15 + 0.20 * hc + 0.13 * tw * uMesh.w) / np;
      float pt = 1.0 - smoothstep(r - uPx, r + uPx, length(vx.xy));
      d = ink * pt * (0.22 + 1.05 * form + 0.30 * hc) + lit * 0.05;
    } else if (style == 5) {
      // topo — contour lines of the height field, every fourth one heavier,
      // crawling down the relief on the kāla clock
      const float L = 13.0;
      float t = hc * L + uMesh.z;
      float idx = floor(t + 0.5);
      float major = step(mod(idx, 4.0), 0.5);
      float dpx = abs(t - idx) / (max(length(vec2(hx, hy)) / e, 0.30) * L * uPx);
      float line = 1.0 - smoothstep(0.5 + 0.7 * major, 1.5 + 0.9 * major, dpx);
      float band = clamp((floor(t) + 0.5 - uMesh.z) / L, 0.0, 1.0);
      d = ink * (0.05 + 0.26 * band * band) + ink * line * (0.50 + 0.55 * hc + 0.35 * major);
    } else if (style == 6) {
      // normal — the tangent-space normal pass
      d = (normalize(vec3(n.xy * 2.4, n.z)) * 0.5 + 0.5) * (0.80 + 0.25 * dif);
    } else {
      // holo — a projection: fresnel edges, rolling scan rows, the channels
      // pulled apart by the highs, and you can see the fire through it
      float off = 0.004 + 0.012 * uMesh.w;
      float lr = dot(textureLod(uColor, uv + vec2(off, 0.0), uLod + 1.0).rgb, LUM);
      float lb = dot(textureLod(uColor, uv - vec2(off, 0.0), uLod + 1.0).rgb, LUM);
      float lg = dot(tex.rgb, LUM);
      float fres = pow(clamp(1.0 - n.z, 0.0, 1.0), 1.2);
      float rows = 0.5 + 0.5 * sin(gl_FragCoord.y * 1.5708 + uTime * 5.0);
      float bar = smoothstep(0.90, 1.0, sin(gl_FragCoord.y / uRes.y * 9.0 - uTime * 1.7));
      float fl = 0.90 + 0.10 * hash21(vec2(floor(uTime * 24.0), 3.0));
      d = uInk.rgb * (0.10 + 1.4 * fres) + mix(vec3(lg), vec3(lr, lg, lb), 0.8) * mix(vec3(1.0), uInk.rgb, 0.55) * 1.1;
      d *= (0.55 + 0.45 * rows) * fl;
      d += uInk.rgb * bar * 0.22;
      cov = clamp(0.25 + 0.7 * lg + 0.8 * fres, 0.0, 1.0);
    }
    // a kick pings the model: a band of light runs down the relief, from the
    // tip of the nose out to the rim
    float pg = (hp - uPing.x) / 0.045;
    d += ink * exp(-pg * pg) * uPing.y * (style == 6 ? 0.35 : 1.0);
    d *= 1.0 + ring * 0.9;
    lit = mix(lit, d, dg);
    alpha *= mix(1.0, cov, dg);
  }

  // three eyes: the painted iris itself brightens, with a halo over the white
  for (int i = 0; i < 3; i++) {
    vec3 ey = uEyePos[i];
    float g = uEyeGlow[i];
    float d = length(wq - ey.xy);
    float iris = 1.0 - smoothstep(ey.z * 0.85, ey.z * 1.05, d);
    float pupil = smoothstep(ey.z * 0.26, ey.z * 0.44, d);
    lit += base * iris * g * 1.7;
    lit += uEyeCol * exp(-d * d / (ey.z * ey.z * 2.6)) * g * 0.36 * pupil;
    if (digital) {
      // …and the model tracks them: a broken ring turning round each eye
      vec2 r = q - ey.xy;
      float rr = ey.z * (i == 1 ? 1.55 : 1.9);
      float a = atan(r.y, r.x) / TAU + uTime * (i == 1 ? -0.07 : 0.05);
      float arc = step(0.14, abs(fract(a * 4.0) - 0.5));
      float rl = 1.0 - smoothstep(0.6, 1.6, abs(length(r) - rr) / uPx);
      lit += uEyeCol * rl * arc * (0.22 + 0.9 * g) * dg;
    }
  }
  // five skulls: tinted by their charge, flashed by their burst
  for (int i = 0; i < 5; i++) {
    vec3 sk = uSkullPos[i];
    vec3 st = uSkull[i];
    float d = length(wq - sk.xy);
    float g = exp(-d * d / (sk.z * sk.z * 1.1));
    lit += uWisdom[i] * g * (st.x * 0.30 + st.y * 1.1 + st.z * 0.22) * (0.35 + 0.65 * base);
  }
  col = lit;
}

void main() {
  float asp = uRes.x / uRes.y;
  vec2 p = (vUv - 0.5) * vec2(asp, 1.0) * 2.0;
  vec2 v = (p - uCenter) / uScale;
  vec2 m = vec2(uRot.x * v.x + uRot.y * v.y, -uRot.y * v.x + uRot.x * v.y);
  vec2 mf = m / uFore;

  // The render style. A change of style is a scan line climbing the screen:
  // below it the new style, above it the old one.
  int style = int((vUv.y < uDig.z ? uDig.y : uDig.x) + 0.5);
  float dg = style > 0 ? uDig.w : 0.0;
  gDig = dg;

  // roar rings leaving the mouth
  float ring = 0.0;
  {
    float rd = length(m - uMouth.xy);
    for (int i = 0; i < 3; i++) {
      vec3 rg = uRing[i];
      if (rg.y < 0.002) continue;
      float rr = 0.12 + rg.x * 1.9;
      float wd = 0.035 + rg.x * 0.10;
      float x = (rd - rr) / wd;
      ring += rg.y * exp(-x * x);
    }
  }

  // a roar tears the digitized mask: a few rows slip sideways for a frame
  float tear = dg * uPing.z;
  if (tear > 0.004) {
    float row = floor(p.y * 19.0), tk = floor(uTime * 30.0);
    if (hash21(vec2(row, tk)) > 0.66) mf.x += (hash21(vec2(tk, row + 7.0)) - 0.5) * 0.30 * tear;
  }

  // Only pixels the turned mask can actually reach pay for the relief march:
  // its silhouette can move by the parallax travel, the foreshortening, the
  // jaw's drop and a tear, no further.
  float sdM = maskSd(m);
  float reach = length(uTilt) * uDepth + (1.0 - min(uFore.x, uFore.y)) * 1.3 + uJaw + 0.03 + 0.16 * tear;
  float mAlpha = 0.0, cavity = 0.0;
  vec3 mCol = vec3(0.0);
  if (uMaskOn > 0.001 && sdM < reach) {
    shadeMask(mf, ring, style, dg, mAlpha, mCol, cavity);
    mAlpha *= uMaskOn;
  }

  vec3 col = vec3(0.004, 0.004, 0.016);
  if (mAlpha < 0.996) {
    vec3 back = vec3(0.004, 0.004, 0.016);
    back += mala(p);

    // the fire: flames, or (digitized) a mesh of them
    float fm = smoothstep(0.35, 0.65, dg);
    float fld;
    if (fm < 0.999) back += aureole(m, sdM, ring, fld) * (1.0 - fm);
    if (fm > 0.001) back += meshFire(m, sdM, ring, style) * fm;

    // wisdom flames standing on the crown
    for (int i = 0; i < 5; i++) {
      vec3 st = uSkull[i];
      vec4 tp = uSkullTop[i];
      vec2 r = m - tp.xy;
      float y = dot(r, tp.zw);
      float hgt = 0.07 + 0.46 * st.z + 0.22 * st.y;
      if (y > -0.05 && y < hgt) {
        float x = dot(r, vec2(tp.w, -tp.z));
        float k = y / hgt;
        float wob = (noise2(vec2(y * 10.0 - uKala * 3.4, float(i) * 7.3)) - 0.5) * 0.13 * k;
        float wd = 0.070 * pow(max(1.0 - k, 0.0), 0.75) + 0.006;
        float f = smoothstep(wd, wd * 0.15, abs(x - wob)) * smoothstep(-0.04, 0.02, y) * (1.0 - k);
        back += mix(uWisdom[i], vec3(1.0), f * f * 0.30) * f * (0.14 + 0.72 * st.z + 0.55 * st.y);
      }
      if (st.y > 0.01) {
        float rb = (1.0 - st.y) * 0.52 + 0.05;
        float x = (length(m - uSkullPos[i].xy) - rb) / 0.022;
        back += uWisdom[i] * exp(-x * x) * st.y * 0.60;
      }
    }

    // the fire behind the teeth
    if (cavity > 0.001 && uMaskOn > 0.5) {
      float fn = noise2(vec2(m.x * 9.0, m.y * 7.0 - uKala * 3.2));
      back += mix(uFlame0, mix(uFlame1, uFlame2, fn * 0.6), smoothstep(0.15, 0.7, fn + uMouthFire * 0.35))
            * cavity * (0.30 + 0.62 * uMouthFire) * (0.45 + 0.75 * fn);
    }
    col = back;
  }
  col = mix(col, mCol, mAlpha);

  // before the art lands (or without it): three eyes in the dark
  if (uMaskOn < 0.999) {
    for (int i = 0; i < 3; i++) {
      vec3 ey = uEyePos[i];
      float d = length(m - ey.xy);
      float g = exp(-d * d / (ey.z * ey.z * 1.4));
      float pupil = smoothstep(ey.z * 0.30, ey.z * 0.45, d);
      col += uEyeCol * g * pupil * (0.35 + uEyeGlow[i]) * (1.0 - uMaskOn);
    }
  }

  // ── in front ──
  vec3 front = vec3(0.0);
  if (uSpark.z > 0.002) {
    float reach = exp(-max(length(m * vec2(0.8, 0.7)) - 1.6, 0.0) * 0.8);
    front += (sparksCart(p, 7.0, 11.0) + sparksCart(p, 12.0, 47.0) * 0.7) * uSpark.z * reach;
  }
  if (uSpark.w > 0.002) front += sparksPolar(m, 23.0) * uSpark.w;
  front *= 1.0 - mAlpha * 0.65;
  // the roar itself, a thin bright ring
  front += mix(uFlame1, uFlame2, 0.5) * ring * 0.20 * (1.0 - mAlpha * 0.8);
  // third-eye flare
  if (uFlare.z > 0.003) {
    vec2 dv = (m - uFlare.xy);
    float star = exp(-abs(dv.x) * 46.0) * exp(-abs(dv.y) * 5.5)
               + exp(-abs(dv.y) * 46.0) * exp(-abs(dv.x) * 9.0) * 0.7
               + exp(-length(dv) * 17.0) * 0.9;
    front += mix(uEyeCol, vec3(1.0), 0.55) * star * uFlare.z;
  }
  // the scan line itself, and the glow it leaves on what it has just redrawn
  if (uPing.w > 0.003) {
    float dy = (vUv.y - uDig.z) * uRes.y;
    front += uInk.rgb * (exp(-abs(dy) * 0.55) + 0.16 * exp(dy * 0.012) * step(dy, 0.0)) * uPing.w;
  }
  col += front;

  // soft shoulder above 0.8 (keeps the photo's own tones untouched below it)
  vec3 hi = max(col - 0.8, 0.0);
  col = min(col, 0.8) + (1.0 - exp(-hi * 2.2)) * 0.2;
  float vg = smoothstep(1.9, 0.6, length(p * vec2(0.85 / max(asp, 0.6), 1.0)));
  col *= mix(0.82, 1.0, vg);
  col += (hash21(vUv * uRes + uTime) - 0.5) * 0.006;
  outColor = vec4(max(col, 0.0), 1.0);
}
`;

// ── Art anchors → figure units ───────────────────────────────────────────────
const TEX_A = ART.aspect;
const toFig = (uv) => [(uv[0] - 0.5) * 2 * TEX_A, (0.5 - uv[1]) * 2];
const EYES = [ART.eyes.left, ART.eyes.third, ART.eyes.right].map((e) => {
  const [x, y] = toFig(e.at);
  return { x, y, r: e.r * 2 * TEX_A, h: e.h };
});
const SKULLS = ART.skulls.map((s) => {
  const [x, y] = toFig(s.at);
  const [tx, ty] = toFig(s.top);
  const a = (s.lean * Math.PI) / 180;
  return { x, y, tx, ty, r: s.r * 2 * TEX_A, ax: Math.sin(a), ay: Math.cos(a), h: s.h };
});
const MOUTH = (() => {
  const [x, y] = toFig(ART.mouth.at);
  return { x, y, rx: ART.mouth.r[0] * 2 * TEX_A, ry: ART.mouth.r[1] * 2 };
})();
const JAW = {
  line: (0.5 - ART.jaw.line) * 2,
  fang: ART.jaw.fang * 2,
  fangFrom: ART.jaw.fangFrom * 2 * TEX_A, fangTo: ART.jaw.fangTo * 2 * TEX_A,
  fadeFrom: ART.jaw.fadeFrom * 2 * TEX_A, fadeTo: ART.jaw.fadeTo * 2 * TEX_A,
};
const PIVOT = ART.pivot;

// The five wisdoms, in crown order (left → right = low → high band):
// mirror-like (blue) · equality (yellow) · dharmadhatu (white) ·
// discriminating (red) · all-accomplishing (green).
const WISDOM = [
  [0.22, 0.48, 1.00],
  [1.00, 0.80, 0.16],
  [0.96, 0.96, 1.00],
  [1.00, 0.20, 0.24],
  [0.18, 0.95, 0.48],
];

// ── Colours ──────────────────────────────────────────────────────────────────
// skin: [hue, hue-replace 0|1, saturation x, value x], lift, accent hue shift.
// ink: the line colour of the digital styles, and how far it replaces the
// paint's own hue there (black is a nagthang: all gold line). clay: the
// untextured material of the `clay` style.
const PALETTES = {
  blue: {
    skin: [0.60, 0, 1.00, 1.00], lift: 0, accent: 0,
    flame: [[0.50, 0.035, 0.02], [1.00, 0.40, 0.06], [1.00, 0.88, 0.50]],
    eye: [1.00, 0.80, 0.30], line: [1.00, 0.74, 0.30], rite: 'subjugate',
    ink: [0.20, 0.62, 1.00, 0.34], clay: [0.13, 0.36, 0.86],
  },
  black: {
    skin: [0.62, 0, 0.32, 0.30], lift: 0, accent: 0,
    flame: [[0.42, 0.015, 0.03], [0.96, 0.20, 0.05], [1.00, 0.72, 0.36]],
    eye: [1.00, 0.34, 0.12], line: [0.98, 0.60, 0.24], rite: 'subjugate',
    ink: [1.00, 0.68, 0.24, 0.86], clay: [0.10, 0.11, 0.16],
  },
  white: {
    skin: [0.62, 0, 0.07, 1.10], lift: 0.40, accent: 0,
    flame: [[0.08, 0.14, 0.40], [0.50, 0.74, 1.00], [1.00, 0.97, 0.90]],
    eye: [0.72, 0.92, 1.00], line: [1.00, 0.90, 0.64], rite: 'pacify',
    ink: [0.78, 0.90, 1.00, 0.50], clay: [0.84, 0.87, 0.94],
  },
  gold: {
    skin: [0.118, 1, 0.92, 1.42], lift: 0.07, accent: -0.045,
    flame: [[0.40, 0.11, 0.02], [1.00, 0.62, 0.10], [1.00, 0.94, 0.64]],
    eye: [1.00, 0.92, 0.55], line: [1.00, 0.86, 0.46], rite: 'enrich',
    ink: [1.00, 0.80, 0.28, 0.50], clay: [0.90, 0.62, 0.14],
  },
  red: {
    skin: [0.995, 1, 1.00, 0.96], lift: 0, accent: 0.035,
    flame: [[0.40, 0.0, 0.10], [1.00, 0.10, 0.24], [1.00, 0.64, 0.58]],
    eye: [1.00, 0.52, 0.42], line: [1.00, 0.70, 0.42], rite: 'magnetize',
    ink: [1.00, 0.24, 0.30, 0.42], clay: [0.82, 0.09, 0.11],
  },
  // Not from the legends: voidstar's own colours (void blue, cyan, neural
  // magenta) — the mask as the house wears it.
  void: {
    skin: [0.715, 1, 0.92, 0.82], lift: 0, accent: -0.21,
    flame: [[0.04, 0.05, 0.34], [0.00, 0.78, 1.00], [0.78, 1.00, 1.00]],
    eye: [0.40, 0.94, 1.00], line: [0.40, 0.94, 1.00], rite: 'magnetize',
    ink: [0.00, 0.83, 1.00, 0.72], clay: [0.30, 0.20, 0.78],
  },
};
const PALETTE_IDS = Object.keys(PALETTES);

// ── Rites — the four activities as four ways of moving ───────────────────────
// len/speed/turb/swirl shape the fire; vy / vr are spark drift (up + / out +);
// cart / polar are the spark layers' gains; jewel turns embers into jewels;
// jaw and shake scale the roar.
const RITES = {
  pacify:    { len: 0.72, speed: 0.42, turb: 0.45, swirl: 0.00, vy: 0.10,  vr: 0.0,  cart: 0.85, polar: 0.0,  jewel: 0.0, spin: 0.0,  jaw: 0.25, shake: 0.0,  gain: 0.85 },
  enrich:    { len: 0.95, speed: 0.70, turb: 0.75, swirl: 0.05, vy: -0.38, vr: 0.0,  cart: 1.10, polar: 0.0,  jewel: 1.0, spin: 0.0,  jaw: 0.50, shake: 0.15, gain: 1.00 },
  magnetize: { len: 0.90, speed: 0.85, turb: 0.90, swirl: 0.55, vy: 0.0,   vr: -0.55, cart: 0.0,  polar: 1.10, jewel: 0.0, spin: 0.35, jaw: 0.60, shake: 0.25, gain: 1.00 },
  subjugate: { len: 1.15, speed: 1.20, turb: 1.15, swirl: 0.10, vy: 0.42,  vr: 0.75, cart: 0.70, polar: 0.60, jewel: 0.0, spin: 0.08, jaw: 1.00, shake: 1.00, gain: 1.10 },
};
const RITE_IDS = ['auto', ...Object.keys(RITES)];
const RITE_KEYS = Object.keys(RITES.pacify);

// ── Render styles ────────────────────────────────────────────────────────────
// How the mask is drawn; the index is what the shader switches on. `photo` is
// the mask as it hangs, the rest are the viewport modes of a 3D package, drawn
// from the same height field the relief turns on.
const STYLES = ['photo', 'clay', 'wire', 'facet', 'points', 'topo', 'normal', 'holo'];
const STYLE_ID = Object.fromEntries(STYLES.map((s, i) => [s, i]));

// Framing: the mask's half-height as a fraction of the screen's, and the
// half-width that must fit (a portrait screen shrinks the mask to keep it).
const ZOOM = 0.74;
const HALF_W = 1.05;
const MESH_N = 24;            // lattice cells per figure unit at mesh = 1

const SPEC_W = 64;
const BEADS = 108;

// ── Art loading (decoded once, shared across fx switches) ────────────────────
let artPromise = null;
async function loadBitmap(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    try {
      // Straight (un-premultiplied) bytes, untouched: the relief map is data
      // and the cutout's colour is deliberately bled under its transparent texels.
      return await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    } catch {
      // Older engines without ImageBitmap options: an <img> uploads straight too.
      const objUrl = URL.createObjectURL(blob);
      try {
        const img = new Image();
        img.src = objUrl;
        await img.decode();
        return img;
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    }
  } catch {
    return null;
  }
}
function loadArt() {
  if (!artPromise) {
    artPromise = Promise.all([loadBitmap(colorUrl), loadBitmap(reliefUrl)]).then(([color, relief]) => {
      if (color && relief) return { color, relief };
      artPromise = null;            // let the next activation try again
      return null;
    });
  }
  return artPromise;
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** @type {import('../types.js').QFXModule} */
export default {
  id: 'mahakala',
  name: 'Mahakala',
  contextType: 'webgl2',
  maxDpr: 1.0,

  params: [
    { id: 'render',  label: 'render', type: 'select', options: STYLES,      default: 'photo' },
    { id: 'palette', label: 'colour', type: 'select', options: PALETTE_IDS, default: 'blue' },
    { id: 'rite',    label: 'rite',   type: 'select', options: RITE_IDS,    default: 'auto' },
    // how far a digital render takes over from the photograph (nothing to do
    // while `render` is photo): a kick slams it the rest of the way
    { id: 'digitize', label: 'digitize', type: 'range', min: 0, max: 1, step: 0.01, default: 0.85,
      modulators: [{ source: 'audio.beatPulse', mode: 'add', amount: 0.15 }] },
    { id: 'mesh',    label: 'mesh density', type: 'range', min: 0.4, max: 2.5, step: 0.02, default: 1.0 },
    { id: 'wrath',   label: 'wrath',  type: 'range', min: 0, max: 2, step: 0.02, default: 1.0,
      modulators: [
        { source: 'audio.rms',       mode: 'mul', amount: 0.60 },
        { source: 'audio.beatPulse', mode: 'add', amount: 0.20 },
        { source: 'pose.motion',     mode: 'add', amount: 0.60 },
        { source: 'crowd.energy',    mode: 'add', amount: 0.40 },
      ] },
    { id: 'kala',    label: 'kala (time)', type: 'range', min: 0, max: 3, step: 0.02, default: 1.0,
      modulators: [
        { source: 'audio.total', mode: 'mul', amount: 1.20 },
        { source: 'pose.motion', mode: 'mul', amount: 0.80 },
      ] },
    { id: 'scale',   label: 'scale',  type: 'range', min: 0.4, max: 1.5, step: 0.01, default: 1.0,
      modulators: [
        { source: 'audio.bass',            mode: 'mul', amount: 0.05 },
        { source: 'pose.rel.shoulderSpan', mode: 'mul', amount: 0.12 },
        { source: 'crowd.rise',            mode: 'mul', amount: 0.10 },
      ] },
    { id: 'relief',  label: 'relief', type: 'range', min: 0, max: 2, step: 0.02, default: 1.0 },
    { id: 'gaze',    label: 'three eyes', type: 'range', min: 0, max: 2, step: 0.02, default: 1.0,
      modulators: [{ source: 'audio.highs', mode: 'add', amount: 0.35 }] },
    { id: 'mala',    label: 'mala (108)', type: 'range', min: 0, max: 1.5, step: 0.02, default: 0.8 },
    { id: 'sparks',  label: 'sparks', type: 'range', min: 0, max: 2, step: 0.02, default: 1.0,
      modulators: [
        { source: 'audio.highsPulse', mode: 'add', amount: 0.60 },
        { source: 'crowd.energy',     mode: 'add', amount: 0.40 },
      ] },
    { id: 'reactivity',     label: 'reactivity', type: 'range', min: 0, max: 2, step: 0.05, default: 1.0 },
    { id: 'poseReactivity', label: 'pose react', type: 'range', min: 0, max: 2, step: 0.05, default: 1.0 },
  ],

  // The mask as it hangs, then the same mask through each viewport — every
  // step in the colour that suits it. `rite` is left alone so a rite the
  // performer pinned survives the walk.
  autoPhase: {
    steps: [
      { render: 'photo',  palette: 'blue' },
      { render: 'wire',   palette: 'blue' },
      { render: 'facet',  palette: 'red' },
      { render: 'points', palette: 'white' },
      { render: 'wire',   palette: 'black' },
      { render: 'clay',   palette: 'gold' },
      { render: 'topo',   palette: 'void' },
      { render: 'photo',  palette: 'black' },
      { render: 'holo',   palette: 'void' },
      { render: 'normal', palette: 'blue' },
    ],
  },

  presets: {
    default:    { render: 'photo', palette: 'blue', rite: 'auto', digitize: 0.85, mesh: 1.0, wrath: 1.0, kala: 1.0, scale: 1.0, relief: 1.0, gaze: 1.0, mala: 0.8, sparks: 1.0, reactivity: 1.0, poseReactivity: 1.0 },
    still:      { render: 'photo', palette: 'blue', rite: 'pacify', wrath: 0.6, kala: 0.5, sparks: 0.6 },
    // the colours the legends give him
    nagpo:      { render: 'photo', palette: 'black', rite: 'subjugate', wrath: 1.3 },
    chintamani: { render: 'photo', palette: 'white', rite: 'enrich', wrath: 0.8, sparks: 1.3 },
    wang:       { render: 'photo', palette: 'red', rite: 'magnetize' },
    daikokuten: { render: 'photo', palette: 'gold', rite: 'enrich', wrath: 0.7, sparks: 1.4 },
    // the digital ones
    wireframe:  { render: 'wire', palette: 'blue', rite: 'auto', digitize: 0.85, mesh: 1.0 },
    nagthang:   { render: 'wire', palette: 'black', rite: 'subjugate', digitize: 1.0, mesh: 1.2 },
    lowpoly:    { render: 'facet', palette: 'blue', rite: 'auto', digitize: 1.0, mesh: 0.8 },
    pointcloud: { render: 'points', palette: 'white', rite: 'pacify', digitize: 1.0, mesh: 1.0 },
    sculpt:     { render: 'clay', palette: 'gold', rite: 'enrich', digitize: 1.0 },
    voidstar:   { render: 'holo', palette: 'void', rite: 'magnetize', digitize: 1.0, mesh: 1.0 },
  },

  create(canvas, { gl }) {
    const prog = compileProgram(gl, FULLSCREEN_VERT, FRAG);
    const vao  = makeFullscreenTri(gl);
    const U    = makeUniformGetter(gl, prog);
    let W = canvas.width, H = canvas.height;
    let disposed = false;

    // ── textures ──────────────────────────────────────────────────────────
    function makeTex(filterMin, filterMag) {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filterMin);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filterMag);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    }
    const ZERO4 = new Uint8Array(4);
    const colorTex = makeTex(gl.LINEAR, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, ZERO4);
    const reliefTex = makeTex(gl.LINEAR, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, ZERO4);
    const specTex = makeTex(gl.LINEAR, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, SPEC_W, 1, 0, gl.RED, gl.UNSIGNED_BYTE, null);
    const malaTex = makeTex(gl.NEAREST, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, BEADS, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindTexture(gl.TEXTURE_2D, null);

    // The art arrives asynchronously so switching to the quale never waits on
    // a decode; render() uploads it the frame after it lands and fades it in.
    let art = null, artUploaded = false, texH = 1406;
    let maskOn = 0;
    loadArt().then((a) => { if (!disposed) art = a; });

    function uploadArt() {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.bindTexture(gl.TEXTURE_2D, colorTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, art.color);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.bindTexture(gl.TEXTURE_2D, reliefTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, art.relief);
      // mips for the clay style's cavity shading; every other read asks for level 0
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.bindTexture(gl.TEXTURE_2D, null);
      texH = art.color.height;
      artUploaded = true;
    }

    // ── audio state ───────────────────────────────────────────────────────
    const specEma   = new Float32Array(SPEC_W);
    const specBytes = new Uint8Array(SPEC_W);
    const bands5    = new Float32Array(5);
    function resampleSpectrum(spectrum, dt, react) {
      const n = spectrum.length;
      const lo = 2, hi = Math.max(lo + SPEC_W, Math.floor(n * 0.7));
      const ratio = Math.log(hi / lo);
      const kUp = Math.min(1, dt * 26), kDn = Math.min(1, dt * 5);
      for (let i = 0; i < SPEC_W; i++) {
        const b0 = Math.floor(lo * Math.exp(ratio * i / SPEC_W));
        const b1 = Math.max(b0 + 1, Math.ceil(lo * Math.exp(ratio * (i + 1) / SPEC_W)));
        let mx = 0;
        for (let b = b0; b < b1 && b < n; b++) { const v = spectrum[b]; if (v > mx) mx = v; }
        const v = Math.min(1, (mx / 255) * react);
        const cur = specEma[i];
        specEma[i] = cur + (v - cur) * (v > cur ? kUp : kDn);
      }
    }
    const BAND_EDGES = [0, 9, 20, 33, 47, 64];

    // skulls: charge, burst, standing flame — integrate-and-fire per band
    const skull = new Float32Array(15);
    // mala
    const beadRGB  = new Float32Array(BEADS * 3);
    const beadS0   = new Float32Array(BEADS);       // strength when told
    const beadT    = new Float32Array(BEADS).fill(-1e6);
    const beadTex  = new Uint8Array(BEADS * 4);
    let malaHead = 0, malaPulse = 0, malaFlash = 0, malaClock = 0.6;
    // tempo follower (the "future" eye)
    let lastBeatT = -10, beatPeriod = 0, beatConf = 0, prevBeat = false;
    // eyes
    let pastS = 0, presentS = 0;
    const eyeGlow = new Float32Array(3);
    // roar rings
    const ring = new Float32Array(9);
    let lastRingT = -10;
    // jaw / mouth
    let jawS = 0, fireS = 0.3;
    // clocks
    let kalaT = 0, travelY = 0, travelR = 0, energyS = 0.2;
    // mask motion
    let yawS = 0, pitchS = 0, rollS = 0, zoomS = 0, presence = 0;
    let gazeX = 0, gazeY = 0, sacX = 0, sacY = 0, sacT = 1.5;
    let shakeX = 0, shakeY = 0, nodS = 0;
    let flareS = 0;
    // colour / rite cross-fades
    const rite = { ...RITES.subjugate };
    let palA = 'blue', palB = 'blue', palT = 0;
    const flame = new Float32Array(9), eyeCol = new Float32Array(3), lineCol = new Float32Array(3);
    const inkCol = new Float32Array(4), clayCol = new Float32Array(3);
    {
      const P = PALETTES.blue;
      for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) flame[i * 3 + k] = P.flame[i][k];
      eyeCol.set(P.eye); lineCol.set(P.line); inkCol.set(P.ink); clayCol.set(P.clay);
    }
    // render style: a change is a scan line climbing the screen (old above
    // it, new below); -1 = take the first frame's style without a scan
    let styA = -1, styB = -1, scanT = 1;
    // digital extras: the depth ping, the roar's tear, a level-of-detail pop
    let pingLevel = 0, pingS = 0, pingIdle = 2.5, tearS = 0, lodT = 0;

    // uniform scratch
    const uEyePos   = new Float32Array(9);
    const uSkullPos = new Float32Array(15);
    const uSkullTop = new Float32Array(20);
    const uWisdom   = new Float32Array(15);
    for (let i = 0; i < 5; i++) uWisdom.set(WISDOM[i], i * 3);
    for (let i = 0; i < 3; i++) { uEyePos[i * 3] = EYES[i].x; uEyePos[i * 3 + 1] = EYES[i].y; uEyePos[i * 3 + 2] = EYES[i].r; }
    for (let i = 0; i < 5; i++) { uSkullPos[i * 3] = SKULLS[i].x; uSkullPos[i * 3 + 1] = SKULLS[i].y; uSkullPos[i * 3 + 2] = SKULLS[i].r; }

    const scr = {
      time: 0, cx: 0, cy: 0, scale: 0.74, rot: 0, tiltX: 0, tiltY: 0, depth: 0.5,
      jaw: 0, gx: 0, gy: 0, fire: 0.3, flameLen: 0.3, flameGain: 1, lightX: 0.4, lightY: 0.5,
      key: 0.4, rim: 0.4, expo: 0.95, under: 0.2, malaR: 0.9, malaGain: 0.8,
      sparkCart: 0, sparkPolar: 0, density: 0.3, highs: 0, flare: 0, flareX: 0, flareY: 0,
      skinT: 0, digit: 0, scan: 0, scanGlow: 0, meshN: MESH_N, lift: 0.1, tear: 0,
    };

    function tellBead(strength, r, g, b, t) {
      malaHead = (malaHead + 1) % BEADS;
      beadS0[malaHead] = strength;
      beadT[malaHead] = t;
      beadRGB[malaHead * 3] = r; beadRGB[malaHead * 3 + 1] = g; beadRGB[malaHead * 3 + 2] = b;
      malaPulse = 1;
      if (malaHead === 0) malaFlash = 1;        // a full round of 108
    }

    function spawnRing(strength, t) {
      let slot = 0, oldest = -1;
      for (let i = 0; i < 3; i++) {
        if (ring[i * 3 + 1] <= 0.002) { slot = i; oldest = 1e9; break; }
        if (ring[i * 3] > oldest) { oldest = ring[i * 3]; slot = i; }
      }
      ring[slot * 3] = 0; ring[slot * 3 + 1] = strength; ring[slot * 3 + 2] = strength;
      lastRingT = t;
      // digitized, a roar also tears the mask and drops its mesh a level of detail
      tearS = Math.min(1, strength);
      lodT = 0.11;
    }

    function update(field) {
      const p = field.params;
      const dt = clamp(field.dt, 1 / 240, 0.1);
      const t = field.time;
      const react = p.reactivity == null ? 1 : p.reactivity;
      const audio = scaleAudio(field.audio, react);
      const audioOn = !!field.audio.spectrum;
      const ch = field.channels || null;
      const pg = p.poseReactivity == null ? 1 : p.poseReactivity;
      scr.time = t;

      // ── render style / colour / rite targets ────────────────────────────
      const styWant = STYLE_ID[p.render] ?? 0;
      if (styB < 0) { styA = styB = styWant; scanT = 1; }
      if (styWant !== styB) {
        if (scanT > 0.5) styA = styB;           // changed mid-scan: start from the nearer style
        styB = styWant;
        scanT = 0;
      }
      if (styA !== styB) {
        scanT = Math.min(1, scanT + dt / 1.1);
        if (scanT >= 1) styA = styB;
      }
      const scanning = styA !== styB;
      scr.scan = scanning ? scanT * 1.04 - 0.02 : 0;
      scr.scanGlow = scanning ? Math.sin(Math.PI * scanT) ** 0.5 : 0;
      scr.digit = clamp(p.digitize == null ? 0.85 : p.digitize, 0, 1);

      // colour: cross-fade A → B, then B becomes A
      const palWant = PALETTES[p.palette] ? p.palette : 'blue';
      if (palWant !== palB) {
        if (palT > 0.5) palA = palB;            // changed mid-fade: start from the nearer colour
        palB = palWant;
        palT = 0;
      }
      if (palA !== palB) {
        palT = Math.min(1, palT + dt / 1.4);
        if (palT >= 1) { palA = palB; palT = 0; }
      }
      scr.skinT = palT * palT * (3 - 2 * palT);
      {
        const A = PALETTES[palA], B = PALETTES[palB], k = scr.skinT;
        for (let i = 0; i < 3; i++) {
          for (let c = 0; c < 3; c++) flame[i * 3 + c] = A.flame[i][c] + (B.flame[i][c] - A.flame[i][c]) * k;
          eyeCol[i]  = A.eye[i]  + (B.eye[i]  - A.eye[i])  * k;
          lineCol[i] = A.line[i] + (B.line[i] - A.line[i]) * k;
          clayCol[i] = A.clay[i] + (B.clay[i] - A.clay[i]) * k;
        }
        for (let i = 0; i < 4; i++) inkCol[i] = A.ink[i] + (B.ink[i] - A.ink[i]) * k;
      }

      const riteId = p.rite && p.rite !== 'auto' && RITES[p.rite]
        ? p.rite
        : PALETTES[palWant].rite;
      const R = RITES[riteId];
      const kRite = 1 - Math.exp(-dt * 1.6);
      for (let i = 0; i < RITE_KEYS.length; i++) {
        const key = RITE_KEYS[i];
        rite[key] += (R[key] - rite[key]) * kRite;
      }

      // ── audio features ──────────────────────────────────────────────────
      let bass = audio.bands.bass, mids = audio.bands.mids, highs = audio.bands.highs;
      let total = audio.bands.total, rms = audio.rms;
      let beatPulse = audio.beat.pulse, highsPulse = audio.highs.pulse;
      if (audioOn) {
        resampleSpectrum(field.audio.spectrum, dt, react);
        for (let b = 0; b < 5; b++) {
          let s = 0;
          for (let i = BAND_EDGES[b]; i < BAND_EDGES[b + 1]; i++) s += specEma[i];
          bands5[b] = s / (BAND_EDGES[b + 1] - BAND_EDGES[b]);
        }
      } else {
        // Idle: a slow synthetic spectrum so the aureole and the crown keep
        // breathing on their own.
        for (let i = 0; i < SPEC_W; i++) {
          const x = i / SPEC_W;
          specEma[i] = 0.30 + 0.16 * Math.sin(t * 0.31 + x * 5.0) + 0.10 * Math.sin(t * 0.83 - x * 11.0);
        }
        for (let b = 0; b < 5; b++) bands5[b] = 0.24 + 0.14 * Math.sin(t * (0.17 + 0.045 * b) + b * 1.9);
        const breath = 0.5 + 0.5 * Math.sin(t * 0.42);
        bass = 0.16 + 0.10 * breath; mids = 0.14; highs = 0.10; total = 0.14 + 0.05 * breath; rms = 0.14 + 0.05 * breath;
        beatPulse = 0; highsPulse = 0;
      }
      for (let i = 0; i < SPEC_W; i++) specBytes[i] = (clamp(specEma[i], 0, 1) * 255) | 0;

      const wrath = p.wrath == null ? 1 : p.wrath;
      energyS += ((total * 0.7 + rms * 0.5) - energyS) * (1 - Math.exp(-dt * 2.2));

      // kāla: the fire's clock. Loudness winds it; silence lets it almost stop.
      const kala = p.kala == null ? 1 : p.kala;
      kalaT += dt * kala * rite.speed * (0.28 + 1.5 * energyS);
      travelY += dt * rite.vy * (0.5 + 1.3 * energyS + 0.5 * beatPulse) * Math.max(0.25, kala);
      travelR += dt * rite.vr * (0.5 + 1.3 * energyS + 1.2 * beatPulse) * Math.max(0.25, kala);

      // beat edge → tempo follower, mala, roar
      const beatEdge = audioOn && audio.beat.active && !prevBeat && t - lastBeatT > 0.16;
      prevBeat = audioOn && audio.beat.active;
      // dominant band → the colour a bead (or a jewel) remembers
      let dom = 0;
      for (let b = 1; b < 5; b++) if (bands5[b] > bands5[dom]) dom = b;
      const wc = WISDOM[dom];
      const br = wc[0] * 0.7 + flame[3] * 0.3, bg = wc[1] * 0.7 + flame[4] * 0.3, bb = wc[2] * 0.7 + flame[5] * 0.3;
      if (beatEdge) {
        const iv = t - lastBeatT;
        if (iv > 0.24 && iv < 2.0) {
          beatPeriod = beatPeriod > 0 ? beatPeriod + (iv - beatPeriod) * 0.3 : iv;
          beatConf = Math.min(1, beatConf + 0.25);
        }
        lastBeatT = t;
        tellBead(clamp(0.35 + bass * 0.7 + beatPulse * 0.25, 0, 1), br, bg, bb, t);
        malaClock = 1.6;
        if (beatPulse * (0.5 + bass) * rite.jaw * wrath > 0.42 && t - lastRingT > 0.36) {
          spawnRing(clamp(0.35 + bass * 0.7, 0, 1) * Math.min(1.2, wrath), t);
        }
      } else {
        // No kick to count by: time itself tells the beads, faster when loud.
        malaClock -= dt * (audioOn ? 0.55 + 1.6 * energyS : 0.8);
        if (malaClock <= 0) {
          malaClock = 1.0;
          tellBead(audioOn ? clamp(0.16 + rms * 0.9, 0, 0.8) : 0.24, br, bg, bb, t);
        }
      }
      malaPulse *= Math.exp(-dt * 5);
      malaFlash *= Math.exp(-dt * 1.1);
      for (let i = 0; i < BEADS; i++) {
        const age = t - beadT[i];
        const s = beadS0[i] * (0.24 + 0.76 * Math.exp(-age / 38));
        beadTex[i * 4]     = (clamp(beadRGB[i * 3], 0, 1) * 255) | 0;
        beadTex[i * 4 + 1] = (clamp(beadRGB[i * 3 + 1], 0, 1) * 255) | 0;
        beadTex[i * 4 + 2] = (clamp(beadRGB[i * 3 + 2], 0, 1) * 255) | 0;
        beadTex[i * 4 + 3] = (clamp(s, 0, 1) * 255) | 0;
      }

      // three eyes — past, present, future
      pastS += (rms - pastS) * (1 - Math.exp(-dt / 5));
      const presentT = Math.max(beatPulse, Math.min(1, rms * 1.3));
      presentS += (presentT - presentS) * (1 - Math.exp(-dt * (presentT > presentS ? 30 : 5)));
      let future = 0;
      if (beatPeriod > 0) {
        const ph = (t - lastBeatT) / beatPeriod;
        if (ph > 2.5) beatConf *= Math.exp(-dt * 1.5);
        future = beatConf * smooth(0.45, 1.0, ph) * (1 - smooth(1.05, 1.7, ph));
      }
      const gazeAmt = p.gaze == null ? 1 : p.gaze;
      const eL = audioOn ? 0.10 + 1.7 * pastS : 0.22 + 0.20 * Math.sin(t * 0.50);
      const e3 = audioOn ? 0.08 + 1.0 * presentS : 0.22 + 0.20 * Math.sin(t * 0.50 - 1.3);
      const eR = audioOn ? 0.08 + 1.0 * future + 0.25 * presentS : 0.22 + 0.20 * Math.sin(t * 0.50 - 2.6);
      const kEye = 1 - Math.exp(-dt * 14);
      eyeGlow[0] += (clamp(eL, 0, 1.4) * gazeAmt - eyeGlow[0]) * kEye;
      eyeGlow[1] += (clamp(e3, 0, 1.4) * gazeAmt - eyeGlow[1]) * kEye;
      eyeGlow[2] += (clamp(eR, 0, 1.4) * gazeAmt - eyeGlow[2]) * kEye;
      flareS += ((beatEdge ? clamp(beatPulse * (0.4 + bass), 0, 1) : 0) + malaFlash * 0.5 - flareS) * (1 - Math.exp(-dt * (beatEdge ? 60 : 6)));
      if (!audioOn) flareS *= 0.9;

      // five skulls — each drinks a band, charges, fires, and keeps a flame
      for (let i = 0; i < 5; i++) {
        const o = i * 3;
        const feed = Math.max(0, bands5[i] - 0.17);
        skull[o] += (feed * 1.15 - 0.03) * dt * (0.6 + 0.6 * wrath);
        if (skull[o] < 0) skull[o] = 0;
        if (skull[o] >= 1) { skull[o] = 0.08; skull[o + 1] = 1; skull[o + 2] = 1; }
        skull[o + 1] *= Math.exp(-dt * 2.4);
        // the standing flame lasts while its band keeps feeding it
        skull[o + 2] += (Math.min(1, feed * 2.2) * 0.55 - skull[o + 2]) * (1 - Math.exp(-dt * (feed > 0.1 ? 0.5 : 0.28)));
        if (skull[o + 2] < 0) skull[o + 2] = 0;
      }

      // roar rings
      for (let i = 0; i < 3; i++) {
        const o = i * 3;
        if (ring[o + 1] <= 0.002) { ring[o + 1] = 0; continue; }
        ring[o] += dt * 0.85;
        ring[o + 1] = ring[o + 2] * Math.max(0, 1 - ring[o] / 1.25);
      }

      // jaw + the fire behind the teeth
      const jawT = clamp((bass * 0.55 + beatPulse * 0.75) * rite.jaw * (0.5 + 0.5 * wrath), 0, 1.1);
      jawS += (jawT - jawS) * (1 - Math.exp(-dt * (jawT > jawS ? 26 : 6)));
      const fireT = Math.min(1.25, 0.20 + bass * 0.7 + beatPulse * 0.6 + energyS * 0.35);
      fireS += (fireT * (0.4 + 0.6 * Math.min(1.5, wrath)) - fireS) * (1 - Math.exp(-dt * 10));
      scr.jaw = (0.008 + 0.006 * Math.sin(t * 0.6) + jawS * 0.075);
      scr.fire = fireS;

      // ── pose: only how the performer MOVES (relative channels) ──────────
      // Presence is about the same performer the pose.rel.* channels measure
      // (camera 1's on a duo set), so the mask idles when THEY step out even
      // if the second player is still in frame.
      const p0 = primaryPerson(field.pose?.people);
      presence += ((p0 && p0.confidence > 0.25 ? 1 : 0) - presence) * (1 - Math.exp(-dt * 2.5));
      const relX   = (ch ? ch['pose.rel.head.x'] || 0 : 0) * pg;
      const relY   = (ch ? ch['pose.rel.head.y'] || 0 : 0) * pg;
      const relRol = (ch ? ch['pose.rel.shoulderRoll'] || 0 : 0) * pg;
      const relSpr = (ch ? ch['pose.rel.wristSpread'] || 0 : 0) * pg;
      const relLift = -(ch ? ch['pose.rel.wristMidY'] || 0 : 0) * pg;       // hands up → +
      const crowdSway = ch ? ch['crowd.sway'] || 0 : 0;

      // The mask turns with the performer; with nobody there it drifts alone.
      const idleW = 1 - 0.7 * presence;
      const yawT = idleW * (0.11 * Math.sin(t * 0.23) + 0.05 * Math.sin(t * 0.61 + 1.0))
                 + relX * 0.34 + crowdSway * 0.10;
      const pitchT = idleW * (0.05 * Math.sin(t * 0.31 + 2.0))
                   - relY * 0.26 + bass * 0.03;
      const rollT = idleW * (0.022 * Math.sin(t * 0.17 + 0.5)) - relRol * 0.22;
      const kTurn = 1 - Math.exp(-dt * 5);
      yawS += (yawT - yawS) * kTurn;
      pitchS += (pitchT - pitchS) * kTurn;
      rollS += (rollT - rollS) * kTurn;
      // a kick nods the mask and (for the wrathful rites) shakes it
      nodS += (beatPulse * rite.shake * Math.min(1.5, wrath) - nodS) * (1 - Math.exp(-dt * 18));
      const sh = nodS * 0.012;
      shakeX = sh * Math.sin(t * 61.0); shakeY = sh * Math.cos(t * 47.0);

      // eyes lead the head; alone, they dart now and then
      sacT -= dt;
      if (sacT <= 0) {
        sacT = 1.6 + Math.random() * 3.2;
        sacX = (Math.random() - 0.5) * 1.1; sacY = (Math.random() - 0.5) * 0.6;
      }
      const gTx = clamp(relX * 1.5 + sacX * (1 - 0.6 * presence), -1, 1);
      const gTy = clamp(-relY * 1.5 + sacY * (1 - 0.6 * presence), -1, 1);
      const kGaze = 1 - Math.exp(-dt * 11);
      gazeX += (gTx - gazeX) * kGaze; gazeY += (gTy - gazeY) * kGaze;
      scr.gx = gazeX * EYES[0].r * 0.50; scr.gy = gazeY * EYES[0].r * 0.38;

      const relief = p.relief == null ? 1 : p.relief;
      scr.tiltX = clamp(yawS, -0.42, 0.42);
      scr.tiltY = clamp(pitchS - nodS * 0.07, -0.34, 0.34);
      scr.depth = 0.52 * relief;
      scr.rot = clamp(rollS, -0.4, 0.4);

      // placement: fit the mask to the screen, portrait included
      const asp = W / Math.max(1, H);
      const userScale = p.scale == null ? 1 : p.scale;
      const want = ZOOM * userScale * (1 + beatPulse * 0.012 * rite.shake);
      // a narrow (portrait) screen shrinks the mask until its width fits
      scr.scale = Math.min(want, (asp / HALF_W) * 0.96 * userScale);
      scr.cx = shakeX;
      scr.cy = shakeY;
      // open hands open the ring a little
      scr.malaR = Math.min(0.90, asp * 0.93) * (1 + 0.05 * clamp(relSpr, -1, 1));
      scr.malaGain = p.mala == null ? 0.8 : p.mala;

      // fire
      // (hands spreading apart fan the flames out; hands lifting send the embers up)
      scr.flameLen = (0.20 + 0.30 * energyS + 0.16 * bass + 0.07 * beatPulse) * rite.len * (0.35 + 0.65 * wrath)
                   * (1 + 0.30 * clamp(relSpr, -1, 1));
      travelY += dt * 0.45 * clamp(relLift, -1, 1);
      scr.flameGain = (0.52 + 0.50 * energyS + 0.20 * beatPulse) * rite.gain * (0.30 + 0.70 * Math.min(1.6, wrath));
      // light: a slow orbit, pulled toward the mouth fire on a hit
      scr.lightX = 0.55 * Math.sin(kalaT * 0.35) + yawS * 0.6;
      scr.lightY = 0.35 + 0.30 * Math.sin(kalaT * 0.23 + 1.0);
      scr.key = 0.42;
      scr.rim = Math.min(0.9, 0.22 + 0.55 * energyS + 0.3 * beatPulse);
      scr.expo = 0.86 + 0.22 * Math.min(1, energyS * 1.4) + 0.08 * beatPulse;
      scr.under = fireS * 0.6;

      // sparks
      const sparks = p.sparks == null ? 1 : p.sparks;
      scr.density = clamp(0.10 + 0.22 * sparks + 0.10 * energyS + 0.10 * Math.min(1, Math.abs(relLift)), 0, 0.62);
      scr.sparkCart = rite.cart * sparks * (0.45 + 0.9 * energyS);
      scr.sparkPolar = rite.polar * sparks * (0.35 + 0.9 * energyS + 0.5 * beatPulse);
      scr.highs = clamp(highs * 0.8 + highsPulse * 0.7, 0, 1);

      // third-eye flare rides the parallax of the brow
      const sx = scr.tiltX * scr.depth, sy = scr.tiltY * scr.depth;
      scr.flare = flareS * gazeAmt;
      scr.flareX = EYES[1].x + (EYES[1].h - PIVOT) * sx;
      scr.flareY = EYES[1].y + (EYES[1].h - PIVOT) * sy;
      for (let i = 0; i < 5; i++) {
        const s = SKULLS[i];
        uSkullTop[i * 4]     = s.tx + (s.h - PIVOT) * sx;
        uSkullTop[i * 4 + 1] = s.ty + (s.h - PIVOT) * sy;
        uSkullTop[i * 4 + 2] = s.ax;
        uSkullTop[i * 4 + 3] = s.ay;
      }

      // ── digital extras ──────────────────────────────────────────────────
      // The ping: every kick sends a band of light down the relief, nose
      // first. With no audio one goes out every few seconds on its own.
      if (beatEdge) {
        pingLevel = 1.05; pingS = clamp(0.45 + beatPulse * 0.6, 0, 1);
      } else if (!audioOn) {
        pingIdle -= dt;
        if (pingIdle <= 0) { pingIdle = 4.5; pingLevel = 1.05; pingS = 0.5; }
      }
      pingLevel -= dt * (audioOn ? 2.4 : 0.9);
      pingS *= Math.exp(-dt * (audioOn ? 3.2 : 1.1));
      tearS *= Math.exp(-dt * 9);
      lodT = Math.max(0, lodT - dt);
      scr.tear = tearS * Math.min(1, wrath);
      // The mesh: `mesh` sets its pitch (never finer than the screen can
      // draw), a roar drops it a level of detail for a few frames, and the
      // bass swells how far its lines are lifted over the relief.
      const pxFig = 2 / (scr.scale * Math.max(1, H));
      scr.meshN = Math.min(MESH_N * (p.mesh == null ? 1 : p.mesh), 0.079 / pxFig) * (lodT > 0 ? 0.5 : 1);
      scr.lift = 0.17 * relief * (1 + 0.7 * bass + 0.4 * beatPulse);

      // fade the art in once it has landed
      maskOn += ((artUploaded ? 1 : 0) - maskOn) * (1 - Math.exp(-dt * 3.5));
      if (artUploaded && maskOn > 0.999) maskOn = 1;
    }

    function render() {
      if (!W || !H) return;
      if (art && !artUploaded) uploadArt();

      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.bindTexture(gl.TEXTURE_2D, specTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SPEC_W, 1, gl.RED, gl.UNSIGNED_BYTE, specBytes);
      gl.bindTexture(gl.TEXTURE_2D, malaTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, BEADS, 1, gl.RGBA, gl.UNSIGNED_BYTE, beadTex);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, W, H);
      gl.disable(gl.BLEND);
      gl.clearColor(0.004, 0.004, 0.016, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(prog);
      gl.bindVertexArray(vao);

      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, colorTex);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, reliefTex);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, specTex);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, malaTex);
      gl.uniform1i(U('uColor'), 0);
      gl.uniform1i(U('uRelief'), 1);
      gl.uniform1i(U('uSpec'), 2);
      gl.uniform1i(U('uMala'), 3);

      const px = 2 / (scr.scale * H);
      gl.uniform2f(U('uRes'), W, H);
      gl.uniform1f(U('uTime'), scr.time);
      gl.uniform1f(U('uKala'), kalaT);
      gl.uniform1f(U('uMaskOn'), maskOn);
      gl.uniform1f(U('uLod'), Math.max(0, Math.log2(Math.max(1, px * 0.5 * texH))));
      gl.uniform2f(U('uCenter'), scr.cx, scr.cy);
      gl.uniform1f(U('uScale'), scr.scale);
      gl.uniform2f(U('uRot'), Math.cos(scr.rot), Math.sin(scr.rot));
      gl.uniform2f(U('uTilt'), scr.tiltX, scr.tiltY);
      gl.uniform2f(U('uFore'), 1 / Math.sqrt(1 + scr.tiltX * scr.tiltX), 1 / Math.sqrt(1 + scr.tiltY * scr.tiltY));
      gl.uniform1f(U('uDepth'), scr.depth);
      gl.uniform1f(U('uPivot'), PIVOT);
      gl.uniform1f(U('uA'), TEX_A);
      gl.uniform1f(U('uPx'), px);

      gl.uniform1f(U('uJaw'), scr.jaw);
      gl.uniform4f(U('uJawP'), JAW.line, JAW.fang, MOUTH.x, 0);
      gl.uniform4f(U('uJawF'), JAW.fangFrom, JAW.fangTo, JAW.fadeFrom, JAW.fadeTo);
      gl.uniform4f(U('uGaze'), scr.gx, scr.gy, scr.gx * 0.35, scr.gy * 0.35);
      gl.uniform3fv(U('uEyePos[0]'), uEyePos);
      gl.uniform3fv(U('uEyeGlow'), eyeGlow);
      gl.uniform3fv(U('uEyeCol'), eyeCol);
      gl.uniform3fv(U('uSkullPos[0]'), uSkullPos);
      gl.uniform4fv(U('uSkullTop[0]'), uSkullTop);
      gl.uniform3fv(U('uSkull[0]'), skull);
      gl.uniform3fv(U('uWisdom[0]'), uWisdom);
      gl.uniform4f(U('uMouth'), MOUTH.x, MOUTH.y, MOUTH.rx, MOUTH.ry);
      gl.uniform1f(U('uMouthFire'), scr.fire);
      gl.uniform3fv(U('uRing[0]'), ring);

      const A = PALETTES[palA], B = PALETTES[palB];
      gl.uniform4f(U('uSkinA'), A.skin[0], A.skin[1], A.skin[2], A.skin[3]);
      gl.uniform4f(U('uSkinB'), B.skin[0], B.skin[1], B.skin[2], B.skin[3]);
      gl.uniform4f(U('uSkinX'), A.lift, B.lift, A.accent, B.accent);
      gl.uniform1f(U('uSkinT'), scr.skinT);

      gl.uniform3f(U('uFlame0'), flame[0], flame[1], flame[2]);
      gl.uniform3f(U('uFlame1'), flame[3], flame[4], flame[5]);
      gl.uniform3f(U('uFlame2'), flame[6], flame[7], flame[8]);
      gl.uniform4f(U('uFlameP'), scr.flameLen, scr.flameGain, rite.turb, rite.swirl);
      gl.uniform4f(U('uLight'), scr.lightX, scr.lightY, scr.key, scr.rim);
      gl.uniform2f(U('uExpo'), scr.expo, scr.under);

      gl.uniform3fv(U('uLineCol'), lineCol);

      gl.uniform4f(U('uDig'), Math.max(0, styA), Math.max(0, styB), scr.scan, scr.digit);
      gl.uniform4f(U('uMesh'), scr.meshN, scr.lift, kalaT * 0.5, scr.highs);
      gl.uniform4f(U('uPing'), pingLevel, pingS, scr.tear, scr.scanGlow);
      gl.uniform4fv(U('uInk'), inkCol);
      gl.uniform3fv(U('uClay'), clayCol);

      gl.uniform4f(U('uMalaP'), scr.malaR, scr.malaGain, malaHead, malaPulse);
      gl.uniform1f(U('uMalaFlash'), malaFlash);
      gl.uniform4f(U('uSpark'), travelY, travelR, scr.sparkCart, scr.sparkPolar);
      gl.uniform4f(U('uSparkP'), scr.density, rite.jewel, rite.spin, scr.highs);
      gl.uniform4f(U('uFlare'), scr.flareX, scr.flareY, scr.flare, 0);

      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
      gl.activeTexture(gl.TEXTURE0);
    }

    return {
      resize(w, h /*, dpr */) { W = w; H = h; },
      update,
      render,
      dispose() {
        disposed = true;
        gl.deleteTexture(colorTex);
        gl.deleteTexture(reliefTex);
        gl.deleteTexture(specTex);
        gl.deleteTexture(malaTex);
        gl.deleteProgram(prog);
        gl.deleteVertexArray(vao);
      },
    };
  },
};
