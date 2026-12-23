// Mahākāla — Great Time, Beyond Time. The wrathful protector who hangs by the
// back door at Randyland2, brought on stage.
//
// The face IS the home mask: a photograph of Randy's blue Mahākāla, cut out
// and baked with a relief (height) map so it turns in real parallax instead of
// sliding around as a flat sticker. Everything else is drawn in light around
// it, the way a nagthang (black-ground thangka) draws a deity in gold line on
// black: the fire aureole, the mala, and — for the armed forms — a squat body
// with its garland and tiger skin, the arms and what they hold.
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
//     wrapped around the figure: bass at the feet, air at the crown. They hug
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
// Forms (`form`), each the way its lineage paints it:
//   mask         the home guardian — face and aureole only
//   bernagchen   two-armed Black-Cloaked One: kartika raised, kapala at the heart
//   chaturbhuja  four-armed: kartika + kapala, flaming sword, trident
//   shadbhuja    six-armed: + damaru, skull mala, lasso
//   chintamani   the White Protector, six-armed, a wish-fulfilling jewel at the heart
//   daikokuten   the Japanese echo — a mallet and a sack of plenty
// Colours (`palette`) recolour only the blue paint of the mask, so the flame
// brows, teeth and skulls stay as carved: blue (as it hangs, the default),
// black (Nagpo Chenpo), white, gold, red.
// Rites (`rite`) are the four enlightened activities, as four ways of moving:
//   pacify     slow, even fire; motes drifting up
//   enrich     jewels in the five colours rain down
//   magnetize  the fire swirls and everything spirals inward
//   subjugate  the fire roars outward, the mask shakes on the kick
// `auto` picks the rite that belongs to the form/colour. What the hands hold
// plays too: blades and the mallet strike on the kick, the damaru rattles on
// the highs, the skull cup and the jewel brighten with the music.
//
// Pose — the performer is usually locked in place (seated at a steel), so
// nothing here reads WHERE they are, only how they move against their own
// resting pose (the pose.rel.* / pose.motion channels, pose-relative.js):
//   head sway / nod      → the mask turns and nods with you; the eyes lead
//   shoulder tilt        → the mask rolls
//   lean toward camera   → the figure looms          (modulator on `scale`)
//   hands lift / spread  → the arms raise / the forearms swing open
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
import colorUrl  from '../../../assets/qualia/mahakala/home-color.webp?url';
import reliefUrl from '../../../assets/qualia/mahakala/home-relief.png?url';
import ART from '../../../assets/qualia/mahakala/home.json';

// ── Shader ───────────────────────────────────────────────────────────────────
// One fullscreen pass. Layers, back to front: mala · fire aureole · skull
// flames · cloak · arms + implements · the mask (relief-mapped) · sparks,
// roar rings, third-eye flare.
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
uniform vec4  uBody;          // mandorla rx, ry, centre y, 1 when there is a body
uniform vec4  uLight;         // key light xy, key amount, rim amount
uniform vec2  uExpo;          // mask exposure, under-light

uniform vec4  uArmA[6];       // shoulder xy, elbow xy
uniform vec4  uArmB[6];       // wrist xy, implement id, weight
uniform vec4  uArmC[6];       // implement angle, flash, mirror, _
uniform vec3  uLineCol;
uniform vec3  uSkinTint;
uniform vec4  uFig;           // body, cloak, garland, flesh core brightness

uniform vec4  uMalaP;         // radius (screen), gain, head index, head pulse
uniform float uMalaFlash;
uniform vec4  uSpark;         // travel y, travel r, gain cartesian, gain polar
uniform vec4  uSparkP;        // density, jewel, swirl, highs
uniform vec4  uFlare;         // third-eye flare: xy (figure), strength, _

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
float heightAt(vec2 q) { return texture(uRelief, m2uv(jawQ(q))).r; }

// Signed distance to the mask silhouette (+ outside), figure units. Past the
// edge of the baked field it continues as distance to the texture's box.
float maskSd(vec2 m) {
  vec2 uv = m2uv(m);
  vec2 cuv = clamp(uv, 0.0, 1.0);
  float sd = (texture(uRelief, cuv).g - 0.5) * 0.5;
  vec2 o = (uv - cuv) * vec2(2.0 * uA, 2.0);
  float tex = sd + length(o);
  float oval = (length(m / vec2(0.66, 0.94)) - 1.0) * 0.66;
  return mix(oval, tex, step(0.5, uMaskOn));
}

float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}
float sdSeg(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}
float sdTaper(vec2 p, vec2 a, vec2 b, float ra, float rb, out float h) {
  vec2 pa = p - a, ba = b - a;
  h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
  return length(pa - ba * h) - mix(ra, rb, h);
}
float sdBox(vec2 p, vec2 b, float r) {
  vec2 d = abs(p) - b + r;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
}
float sdRhomb(vec2 p, vec2 b) {
  return (abs(p.x) / b.x + abs(p.y) / b.y - 1.0) * min(b.x, b.y) * 0.72;
}
float sdEll(vec2 p, vec2 r) { return (length(p / r) - 1.0) * min(r.x, r.y); }

vec4 over(vec4 dst, vec4 src) { return src + dst * (1.0 - src.a); }

// ── implements ──
// Local frame: the fist is at the origin, +y is the implement's own "up".
// Returns a signed distance; e marks the part that glows.
float implSd(int id, vec2 q, float fl, out float e) {
  e = 0.0;
  if (id == 1) {            // kartika — crescent flaying knife on a vajra stem
    float stem = sdSeg(q, vec2(0.0, 0.03), vec2(0.0, 0.20)) - 0.024;
    float c1 = length(q - vec2(0.0, 0.07)) - 0.27;
    float c2 = length(q - vec2(0.03, -0.10)) - 0.33;
    float blade = max(c1, -c2);
    float pommel = sdRhomb(q - vec2(0.0, -0.13), vec2(0.040, 0.070));
    e = smoothstep(0.04, 0.0, -c1) * step(0.0, c2);
    return min(min(stem, blade), pommel);
  }
  if (id == 2) {            // kapala — skull cup, and what burns in it
    vec2 c = q - vec2(0.0, 0.14);
    float bowl = max(sdEll(c, vec2(0.16, 0.13)), c.y - 0.012);
    float lick = noise2(vec2(q.x * 16.0, uKala * 3.0)) * 0.07 + 0.05 + 0.10 * fl;
    e = smoothstep(lick, 0.0, c.y) * step(0.0, c.y) * smoothstep(0.15, 0.03, abs(c.x));
    return bowl;
  }
  if (id == 3) {            // damaru — hourglass drum with two strikers
    vec2 c = q - vec2(0.0, 0.17);
    float drum = max(abs(c.x) - 0.125, abs(c.y) - (0.03 + 0.62 * abs(c.x)));
    float stem = sdSeg(q, vec2(0.0, 0.03), vec2(0.0, 0.15)) - 0.012;
    float sw = 0.085 * sin(uTime * 23.0) * fl;
    float beads = min(length(c - vec2(0.18, sw)), length(c - vec2(-0.18, -sw))) - 0.022;
    e = smoothstep(0.03, 0.0, abs(abs(c.x) - 0.125)) * step(drum, 0.0);
    return min(min(drum, stem), beads);
  }
  if (id == 4) {            // trishula — trident
    float shaft = sdSeg(q, vec2(0.0, -0.50), vec2(0.0, 0.62)) - 0.014;
    float mid = sdRhomb(q - vec2(0.0, 0.80), vec2(0.04, 0.17));
    vec2 s = vec2(abs(q.x), q.y);
    float arm = min(sdSeg(s, vec2(0.0, 0.60), vec2(0.118, 0.70)), sdSeg(s, vec2(0.118, 0.70), vec2(0.10, 0.84))) - 0.015;
    float tip = sdRhomb(s - vec2(0.10, 0.89), vec2(0.025, 0.07));
    float knob = length(q - vec2(0.0, 0.585)) - 0.036;
    e = smoothstep(0.62, 0.9, q.y);
    return min(min(min(shaft, mid), min(arm, tip)), knob);
  }
  if (id == 5) {            // akshamala — rosary of skull beads
    vec2 c = q - vec2(0.0, -0.21);
    float a = atan(c.y, c.x);
    float k = floor(a / TAU * 14.0 + 0.5) / 14.0 * TAU;
    e = 0.35;
    return length(c - 0.17 * vec2(cos(k), sin(k))) - 0.025;
  }
  if (id == 6) {            // pasha — lasso
    float loop = abs(length(q - vec2(0.05, 0.21)) - 0.15) - 0.012;
    vec2 t = q; t.x += 0.03 * sin(t.y * 20.0);
    float tail = sdSeg(t, vec2(0.0, 0.0), vec2(-0.06, -0.30)) - 0.011;
    float ring = abs(length(q - vec2(-0.06, -0.345)) - 0.032) - 0.011;
    e = 0.25;
    return min(min(loop, tail), ring);
  }
  if (id == 7) {            // khadga — flaming sword
    float w = 0.044 * (1.0 - smoothstep(0.58, 0.93, q.y));
    float blade = max(abs(q.x) - w, max(0.08 - q.y, q.y - 0.93));
    float guard = sdBox(q - vec2(0.0, 0.07), vec2(0.115, 0.02), 0.012);
    float grip = sdSeg(q, vec2(0.0, -0.08), vec2(0.0, 0.05)) - 0.02;
    float pom = length(q - vec2(0.0, -0.105)) - 0.03;
    e = step(blade, 0.02) * (0.5 + 0.5 * noise2(vec2(q.x * 30.0, q.y * 9.0 - uKala * 4.0)));
    return min(min(blade, guard), min(grip, pom));
  }
  if (id == 8) {            // chintamani — the wish-fulfilling jewel
    float gem = smin(length(q - vec2(0.0, 0.14)) - 0.088, sdRhomb(q - vec2(0.0, 0.215), vec2(0.055, 0.13)), 0.04);
    e = 1.0;
    return gem;
  }
  if (id == 9) {            // uchide no kozuchi — the mallet of plenty
    float handle = sdSeg(q, vec2(0.0, -0.13), vec2(0.0, 0.30)) - 0.021;
    float head = sdBox(q - vec2(0.0, 0.37), vec2(0.175, 0.098), 0.03);
    e = smoothstep(0.012, 0.0, abs(length((q - vec2(0.0, 0.37)) * vec2(0.62, 1.0)) - 0.05)) * 0.8;
    return min(handle, head);
  }
  if (id == 10) {           // the sack of treasure, slung behind the shoulder
    float neck = sdSeg(q, vec2(0.0, 0.0), vec2(0.16, -0.14)) - 0.055;
    float bag = sdEll(q - vec2(0.36, -0.36), vec2(0.36, 0.33));
    // a few soft folds gathered toward the neck
    vec2 g = q - vec2(0.06, -0.04);
    e = 0.85 + 0.30 * pow(0.5 + 0.5 * cos(atan(g.y, g.x) * 9.0), 3.0) * smoothstep(0.75, 0.15, length(g));
    return smin(neck, bag, 0.09);
  }
  return 1e3;
}
vec3 implTone(int id) {
  if (id == 1 || id == 4 || id == 7) return vec3(0.62, 0.74, 0.95);   // steel
  if (id == 2 || id == 3 || id == 5) return vec3(0.92, 0.87, 0.74);   // bone
  if (id == 8) return vec3(0.55, 0.95, 1.0);                          // jewel
  if (id == 9) return vec3(0.95, 0.70, 0.25);                         // gold wood
  if (id == 10) return vec3(0.85, 0.82, 0.74);                        // cloth
  return vec3(1.0, 0.78, 0.36);                                       // rope
}

// Torso, cloak, garland, arms and implements, composited front-over-back
// (premultiplied). Drawn nagthang-style: dark flesh, lit at its edges by the
// fire behind it, outlined in gold.
vec4 limbs(vec2 m, out vec3 glow) {
  vec4 acc = vec4(0.0);
  glow = vec3(0.0);
  float aa = uPx * 1.5;
  float lw = 0.008;
  float tw = uFig.x;
  float cloak = uFig.y;

  if (tw > 0.004 && m.y < -0.55) {
    // the squat, pot-bellied body of a wrathful protector — no neck at all
    float chest = sdSeg(m, vec2(-0.38, -1.14), vec2(0.38, -1.14)) - 0.25;
    float belly = sdEll(m - vec2(0.0, -1.80), vec2(0.70, 0.84));
    float d = smin(chest, belly, 0.22);
    // below the belt a tiger-skin skirt carries the figure off the frame
    float ys = m.y + 2.36;
    float skirt = max(abs(m.x) - (0.69 + max(-ys, 0.0) * 0.42), ys);
    float inSkirt = step(skirt, d) * step(ys, 0.0);
    d = min(d, skirt);
    // Bernagchen's cloak: a bell that swallows the body
    float y = m.y + 0.96;
    float hw = 0.60 + max(-y, 0.0) * 0.62;
    float bell = max(abs(m.x) - hw, y - 0.08 * (1.0 - smoothstep(0.0, 0.8, abs(m.x))));
    d = mix(d, smin(d, bell, 0.20), cloak);
    float fill = smoothstep(aa, -aa, d);
    float line = smoothstep(lw + aa, lw, abs(d));
    float rim = smoothstep(-0.18, 0.0, d);
    // dark flesh, its edges lit by the fire behind it
    vec3 flesh = uSkinTint * mix(uFig.w, 0.72, rim) + uFlame1 * rim * rim * rim * uLight.w * 0.32;
    // the cloak: black brocade — gold folds falling from the shoulders, a lapel
    float fx = m.x / max(hw, 0.3);
    float fold = pow(0.5 + 0.5 * cos(fx * 15.0 + sin(m.y * 2.4) * 0.9), 10.0) * smoothstep(-0.05, -0.7, y);
    float lapel = smoothstep(0.016, 0.006, abs(abs(m.x) - (0.04 + max(-y, 0.0) * 0.30))) * step(y, 0.0) * smoothstep(-1.5, -1.1, y);
    vec3 cloth = vec3(0.012, 0.012, 0.022) + uLineCol * (0.30 * fold + 0.75 * lapel + 0.06 * rim)
               + uFlame1 * rim * rim * rim * uLight.w * 0.22;
    float stripe = smoothstep(0.20, 0.55, sin(m.x * 10.0 + sin(m.y * 6.0) * 1.6 + m.y * 3.0));
    vec3 tiger = mix(vec3(0.82, 0.44, 0.07), vec3(0.05, 0.03, 0.02), stripe) * (0.34 + 0.46 * rim);
    flesh = mix(flesh, tiger, inSkirt);
    flesh = mix(flesh, uLineCol * 0.85, smoothstep(0.050, 0.034, abs(ys + 0.045)) * step(abs(m.x), 0.74));
    vec3 c = mix(flesh, cloth, cloak);
    c = mix(c, uLineCol, line * 0.9);
    float a = max(fill, line) * smoothstep(0.0, 0.6, tw);
    acc = over(acc, vec4(c * a, a));

    // a garland of bone beads across the chest (the cloak covers it)
    float gv = uFig.z * (1.0 - cloak);
    if (gv > 0.01) {
      vec2 g = (m - vec2(0.0, -1.26)) / vec2(0.50, 0.92);
      if (g.y < 0.12) {
        float ga = clamp(atan(g.y, g.x), -PI, 0.0);
        float k = floor(ga / (PI / 15.0) + 0.5) * (PI / 15.0);
        vec2 bc = vec2(0.50 * cos(k), -1.26 + 0.92 * sin(k));
        float bd = length(m - bc) - 0.040;
        float ba = smoothstep(aa, -aa, bd) * gv;
        vec3 bcol = vec3(0.92, 0.87, 0.74) * (0.35 + 0.65 * smoothstep(-0.05, 0.0, bd));
        acc = over(acc, vec4(bcol * ba, ba));
      }
    }
  }

  for (int i = 0; i < 6; i++) {
    vec4 B = uArmB[i];
    float w = B.w;
    if (w < 0.004) continue;
    vec4 A = uArmA[i];
    vec4 C = uArmC[i];
    vec2 S = A.xy, E = A.zw, Wr = B.xy;

    vec2 fdir = normalize(Wr - E + vec2(1e-5, 0.0));
    vec2 Hc = Wr + fdir * 0.055;

    // implement first — it sits behind the fist that holds it
    int id = int(B.z + 0.5);
    if (id > 0) {
      float isz = 1.12 * max(w, 0.08);
      float ca = cos(C.x), sa = sin(C.x);
      vec2 q = m - Hc;
      q = vec2(ca * q.x + sa * q.y, -sa * q.x + ca * q.y) / isz;
      q.x *= C.z;
      if (dot(q, q) < 1.5) {              // nothing an arm holds reaches further
        float e;
        float di = implSd(id, q, C.y, e) * isz;
        vec3 tone = implTone(id);
        float fill = smoothstep(aa, -aa, di);
        float line = smoothstep(lw + aa, lw, abs(di));
        vec3 c = tone * (0.16 + 0.50 * smoothstep(-0.07, 0.0, di));
        c += tone * e * (0.45 + 1.1 * C.y);
        c = mix(c, mix(uLineCol, tone, 0.35), line * 0.9);
        float a = max(fill, line) * smoothstep(0.0, 0.35, w);
        acc = over(acc, vec4(c * a, a));
        glow += tone * exp(-max(di, 0.0) * 22.0) * (0.06 + 0.42 * C.y * (0.4 + e)) * w;
      }
    }
    if (length(m - E) > 1.25) continue;   // the arm itself: both bones hang off the elbow

    // short, thick limbs; the cloak turns them into bell sleeves
    float rs = 0.150 * w, re = mix(0.122, 0.180, cloak) * w, rw = mix(0.094, 0.215, cloak) * w;
    float h1, h2;
    float d1 = sdTaper(m, S, E, rs, re, h1);
    float d2 = sdTaper(m, E, Wr, re, rw, h2);
    float d = smin(d1, d2, 0.04);
    float fist = length(m - Hc) - 0.104 * w;
    float dAll = smin(d, fist, 0.025);
    float band = d2 < d1
      ? 1.0 - smoothstep(0.035, 0.05, abs(h2 - 0.80))
      : 1.0 - smoothstep(0.035, 0.05, abs(h1 - 0.55));
    // under a cloak the armlets become one gold cuff at the sleeve's mouth
    float cuff = (d2 < d1 ? 1.0 : 0.0) * (1.0 - smoothstep(0.03, 0.05, abs(h2 - 0.90)));
    band = mix(band, cuff, cloak);
    float fill = smoothstep(aa, -aa, dAll);
    float line = smoothstep(lw + aa, lw, abs(dAll));
    float rim = smoothstep(-0.11, 0.0, dAll);
    vec3 lightE = uFlame1 * rim * rim * rim * uLight.w;
    vec3 flesh = uSkinTint * mix(uFig.w, 0.72, rim) + lightE * 0.32;
    vec3 cloth = vec3(0.012, 0.012, 0.022) + uLineCol * 0.06 * rim + lightE * 0.22;
    // the hand stays flesh even under a sleeve
    vec3 c = mix(flesh, cloth, cloak * step(d, fist));
    c = mix(c, uLineCol * 0.85, band * 0.85);
    c = mix(c, uLineCol, line * 0.9);
    float a = max(fill, line);
    acc = over(acc, vec4(c * a, a));
  }
  return acc;
}

// ── fire aureole ──
// sd is the signed distance to what the fire burns around: the mask's own
// silhouette, or the mandorla behind an armed form. Outside it the fire is
// tongues, carved by noise and bent upward as they leave; how far they reach
// at each point round the ring is the spectrum (bass at the feet, air at the
// crown). Inside it (only ever seen behind an armed figure, and through the
// mouth) it is a darker bed for the limbs to stand against.
vec3 aureole(vec2 m, float sd, float ring) {
  float L = uFlameP.x;
  float dOut = max(sd, 0.0);
  // soft halo, always — the figure never sits in pure black
  vec3 col = uFlame0 * exp(-dOut * (3.6 / max(L, 0.05))) * 0.20 * uFlameP.y;
  if (dOut > L * 2.6) return col;

  vec2 c = m - vec2(0.0, uBody.z - 0.10 * (1.0 - uBody.w));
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

  float ang = atan(c.x, -c.y);                           // 0 at the feet, ±π at the crown
  float up = 0.5 - 0.5 * cos(ang);
  float spec = texture(uSpec, vec2(abs(ang) / PI * 0.94 + 0.03, 0.5)).r;
  float len = L * (0.55 + 0.75 * up) * (0.40 + 1.30 * spec) * (1.0 + ring * 0.8);
  float hn = dOut / max(len, 1e-3);
  float body = n * 1.5 - hn * 1.2 - 0.14;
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
  float core = smoothstep(rad, rad * 0.5, bd);
  float halo = exp(-bd * bd / (rad * rad * 5.0));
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
  float v = exp(-dot(f - o, f - o) / (s * s));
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
  float v = exp(-dot(f - o, f - o) / (s * s));
  return sparkTint(rr.y) * v * (0.35 + 0.65 * tw) * (0.6 + 0.9 * uSparkP.w) * smoothstep(0.25, 0.7, r);
}

// ── the mask ──
// Relief-mapped: march the view ray down through the baked height field so
// the nose, brows and skulls slide over the face as the mask turns.
void shadeMask(vec2 m, out float alpha, out vec3 col, out float cavity) {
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

  vec3 hsv = rgb2hsv(tex.rgb);
  float blue = smoothstep(0.47, 0.53, hsv.x) * (1.0 - smoothstep(0.72, 0.78, hsv.x)) * smoothstep(0.12, 0.30, hsv.y);
  float warm = (1.0 - smoothstep(0.17, 0.22, hsv.x)) * smoothstep(0.30, 0.50, hsv.y) * smoothstep(0.20, 0.40, hsv.z);
  vec3 cA = repaint(tex.rgb, hsv, blue, warm, uSkinA, uSkinX.x, uSkinX.z);
  vec3 base = cA;
  if (uSkinT > 0.001) base = mix(cA, repaint(tex.rgb, hsv, blue, warm, uSkinB, uSkinX.y, uSkinX.w), uSkinT);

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

  // three eyes: the painted iris itself brightens, with a halo over the white
  for (int i = 0; i < 3; i++) {
    vec3 ey = uEyePos[i];
    float g = uEyeGlow[i];
    float d = length(wq - ey.xy);
    float iris = 1.0 - smoothstep(ey.z * 0.85, ey.z * 1.05, d);
    float pupil = smoothstep(ey.z * 0.26, ey.z * 0.44, d);
    lit += base * iris * g * 1.7;
    lit += uEyeCol * exp(-d * d / (ey.z * ey.z * 2.6)) * g * 0.36 * pupil;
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

  // Only pixels the turned mask can actually reach pay for the relief march:
  // its silhouette can move by the parallax travel, the foreshortening and
  // the jaw's drop, no further.
  float sdM = maskSd(m);
  float reach = length(uTilt) * uDepth + (1.0 - min(uFore.x, uFore.y)) * 1.3 + uJaw + 0.03;
  float mAlpha = 0.0, cavity = 0.0;
  vec3 mCol = vec3(0.0);
  if (uMaskOn > 0.001 && sdM < reach) {
    shadeMask(mf, mAlpha, mCol, cavity);
    mAlpha *= uMaskOn;
  }

  vec3 col = vec3(0.004, 0.004, 0.016);
  if (mAlpha < 0.996) {
    vec3 back = vec3(0.004, 0.004, 0.016);
    back += mala(p);

    vec2 bc = m - vec2(0.0, uBody.z);
    float sdB = sdEll(bc, uBody.xy);
    float sd = smin(sdM, sdB, 0.14);
    back += aureole(m, sd, ring);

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

    if (uFig.x > 0.004) {
      vec3 lg;
      vec4 lb = limbs(m, lg);
      back = back * (1.0 - lb.a) + lb.rgb + lg;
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
const PALETTES = {
  blue: {
    skin: [0.60, 0, 1.00, 1.00], lift: 0, accent: 0, core: 0.26,
    flame: [[0.50, 0.035, 0.02], [1.00, 0.40, 0.06], [1.00, 0.88, 0.50]],
    eye: [1.00, 0.80, 0.30], line: [1.00, 0.74, 0.30], tint: [0.10, 0.38, 0.80], rite: 'subjugate',
  },
  black: {
    skin: [0.62, 0, 0.32, 0.30], lift: 0, accent: 0, core: 0.24,
    flame: [[0.42, 0.015, 0.03], [0.96, 0.20, 0.05], [1.00, 0.72, 0.36]],
    eye: [1.00, 0.34, 0.12], line: [0.98, 0.60, 0.24], tint: [0.085, 0.10, 0.17], rite: 'subjugate',
  },
  white: {
    skin: [0.62, 0, 0.07, 1.10], lift: 0.40, accent: 0, core: 0.58,
    flame: [[0.08, 0.14, 0.40], [0.50, 0.74, 1.00], [1.00, 0.97, 0.90]],
    eye: [0.72, 0.92, 1.00], line: [1.00, 0.90, 0.64], tint: [0.86, 0.90, 0.98], rite: 'pacify',
  },
  gold: {
    skin: [0.118, 1, 0.92, 1.42], lift: 0.07, accent: -0.045, core: 0.40,
    flame: [[0.40, 0.11, 0.02], [1.00, 0.62, 0.10], [1.00, 0.94, 0.64]],
    eye: [1.00, 0.92, 0.55], line: [1.00, 0.86, 0.46], tint: [0.86, 0.60, 0.13], rite: 'enrich',
  },
  red: {
    skin: [0.995, 1, 1.00, 0.96], lift: 0, accent: 0.035, core: 0.30,
    flame: [[0.40, 0.0, 0.10], [1.00, 0.10, 0.24], [1.00, 0.64, 0.58]],
    eye: [1.00, 0.52, 0.42], line: [1.00, 0.70, 0.42], tint: [0.80, 0.08, 0.10], rite: 'magnetize',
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

// ── Forms ────────────────────────────────────────────────────────────────────
const IMPL = { none: 0, kartika: 1, kapala: 2, damaru: 3, trident: 4, mala: 5, lasso: 6, sword: 7, jewel: 8, mallet: 9, sack: 10 };
// Rest poses for an arm on the SCREEN-LEFT (the deity's right); mirrored for
// the other side. Figure units: the mask is centred on the origin with
// half-height 1, so its chin is near y = -0.95 and the body hangs below it.
const SHOULDER = [-0.50, -1.16];
const ARM_POSES = {
  heartHi: { e: [-0.86, -1.72], w: [-0.30, -1.50] },   // the hand that holds the knife over the cup
  heartLo: { e: [-0.86, -1.80], w: [-0.26, -1.72] },   // the hand that holds the cup
  upper:   { e: [-1.10, -1.00], w: [-1.34, -0.32] },
  mid:     { e: [-1.26, -1.50], w: [-1.78, -1.24] },
  raise:   { e: [-1.08, -1.52], w: [-1.32, -0.94] },
  sack:    { e: [-1.02, -1.66], w: [-0.84, -1.10] },
};
// Slots are in draw order: 0-1 behind (the outstretched pair), 2-3 the raised
// pair, 4-5 in front (the hands at the heart). side: -1 = screen-left.
const arm = (slot, side, pose, impl, ang = 0) => ({ slot, side, pose, impl: IMPL[impl], ang });
// zoom: mask half-height as a fraction of the screen's; cy: where the mask sits;
// body: the fire mandorla [rx, ry, centre y]; halfW: the width that must fit
// (portrait screens shrink the figure to keep it).
const FORMS = {
  mask:        { zoom: 0.74, cy: 0.00, body: [0.42, 0.56, 0.0], fig: 0, cloak: 0, halfW: 1.05, arms: [] },
  bernagchen:  { zoom: 0.58, cy: 0.26, body: [1.80, 1.80, -0.62], fig: 1, cloak: 1, halfW: 1.45,
    arms: [arm(2, -1, 'raise', 'kartika', 0.35), arm(5, 1, 'heartLo', 'kapala', 0)] },
  chaturbhuja: { zoom: 0.56, cy: 0.26, body: [1.95, 1.84, -0.62], fig: 1, cloak: 0, halfW: 1.50,
    arms: [arm(2, -1, 'upper', 'sword', 0.20), arm(3, 1, 'upper', 'trident', 0.14),
           arm(4, -1, 'heartHi', 'kartika', -0.62), arm(5, 1, 'heartLo', 'kapala', 0)] },
  shadbhuja:   { zoom: 0.54, cy: 0.26, body: [2.25, 1.90, -0.64], fig: 1, cloak: 0, halfW: 1.55,
    arms: [arm(0, -1, 'mid', 'damaru', 0.50), arm(1, 1, 'mid', 'lasso', 0.35),
           arm(2, -1, 'upper', 'mala', 0), arm(3, 1, 'upper', 'trident', 0.14),
           arm(4, -1, 'heartHi', 'kartika', -0.62), arm(5, 1, 'heartLo', 'kapala', 0)] },
  chintamani:  { zoom: 0.54, cy: 0.26, body: [2.25, 1.90, -0.64], fig: 1, cloak: 0, halfW: 1.55, rite: 'enrich',
    arms: [arm(0, -1, 'mid', 'damaru', 0.50), arm(1, 1, 'mid', 'lasso', 0.35),
           arm(2, -1, 'upper', 'kartika', 0.30), arm(3, 1, 'upper', 'trident', 0.14),
           arm(4, -1, 'heartHi', 'jewel', 0), arm(5, 1, 'heartLo', 'kapala', 0)] },
  daikokuten:  { zoom: 0.58, cy: 0.26, body: [1.80, 1.80, -0.62], fig: 1, cloak: 0, halfW: 1.45, rite: 'enrich',
    arms: [arm(2, -1, 'raise', 'mallet', 0.50), arm(5, 1, 'sack', 'sack', 0)] },
};
const FORM_IDS = Object.keys(FORMS);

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
    { id: 'form',    label: 'form',   type: 'select', options: FORM_IDS,    default: 'mask' },
    { id: 'palette', label: 'colour', type: 'select', options: PALETTE_IDS, default: 'blue' },
    { id: 'rite',    label: 'rite',   type: 'select', options: RITE_IDS,    default: 'auto' },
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

  // The forms in the order the lineages tell them, each in its own colour.
  // `rite` is left alone so a rite the performer pinned survives the walk.
  autoPhase: {
    steps: [
      { form: 'mask',        palette: 'blue' },
      { form: 'bernagchen',  palette: 'black' },
      { form: 'chaturbhuja', palette: 'blue' },
      { form: 'shadbhuja',   palette: 'black' },
      { form: 'chintamani',  palette: 'white' },
      { form: 'chaturbhuja', palette: 'red' },
      { form: 'daikokuten',  palette: 'gold' },
    ],
  },

  presets: {
    default:    { form: 'mask', palette: 'blue', rite: 'auto', wrath: 1.0, kala: 1.0, scale: 1.0, relief: 1.0, gaze: 1.0, mala: 0.8, sparks: 1.0, reactivity: 1.0, poseReactivity: 1.0 },
    still:      { form: 'mask', palette: 'blue', rite: 'pacify', wrath: 0.6, kala: 0.5, sparks: 0.6 },
    nagpo:      { form: 'shadbhuja', palette: 'black', rite: 'subjugate', wrath: 1.3 },
    bernagchen: { form: 'bernagchen', palette: 'black', rite: 'auto' },
    chintamani: { form: 'chintamani', palette: 'white', rite: 'enrich', wrath: 0.8, sparks: 1.3 },
    wang:       { form: 'chaturbhuja', palette: 'red', rite: 'magnetize' },
    daikokuten: { form: 'daikokuten', palette: 'gold', rite: 'enrich', wrath: 0.7, sparks: 1.4 },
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
    // form / colour / rite cross-fades
    const rite = { ...RITES.subjugate };
    let formCur = null;
    const body = new Float32Array([0.42, 0.56, 0, 0]);   // rx, ry, cy, glow
    let cloakS = 0, figS = 0, zoomForm = 0.74, cyForm = 0, halfWForm = 1.05;
    let palA = 'blue', palB = 'blue', palT = 0;
    const flame = new Float32Array(9), eyeCol = new Float32Array(3), lineCol = new Float32Array(3), tintCol = new Float32Array(3);
    let coreS = PALETTES.blue.core;
    {
      const P = PALETTES.blue;
      for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) flame[i * 3 + k] = P.flame[i][k];
      eyeCol.set(P.eye); lineCol.set(P.line); tintCol.set(P.tint);
    }

    // arms: slot state eased toward the active form's spec
    const arms = [];
    for (let i = 0; i < 6; i++) {
      arms.push({ w: 0, impl: 0, side: i % 2 ? 1 : -1, pose: ARM_POSES.heartLo, ang: 0, angS: 0,
                  ex: 0, ey: 0, wx: 0, wy: 0, primed: false, flash: 0, chop: 0, phase: i * 1.7 + 0.4 });
    }
    const armA = new Float32Array(24), armB = new Float32Array(24), armC = new Float32Array(24);
    const formSpec = new Array(6).fill(null);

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
      skinT: 0,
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

      // ── form / colour / rite targets ────────────────────────────────────
      const form = FORMS[p.form] || FORMS.mask;
      if (form !== formCur) {
        formCur = form;
        formSpec.fill(null);
        for (const a of form.arms) formSpec[a.slot] = a;
      }
      const kForm = 1 - Math.exp(-dt * 2.6);
      body[0] += (form.body[0] - body[0]) * kForm;
      body[1] += (form.body[1] - body[1]) * kForm;
      body[2] += (form.body[2] - body[2]) * kForm;
      body[3] += (form.fig - body[3]) * kForm;
      figS += (form.fig - figS) * kForm;
      if (figS < 0.003 && !form.fig) figS = 0;
      cloakS += (form.cloak - cloakS) * kForm;
      zoomForm += (form.zoom - zoomForm) * kForm;
      cyForm += (form.cy - cyForm) * kForm;
      halfWForm += (form.halfW - halfWForm) * kForm;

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
          tintCol[i] = A.tint[i] + (B.tint[i] - A.tint[i]) * k;
        }
        coreS = A.core + (B.core - A.core) * k;
      }

      const riteId = p.rite && p.rite !== 'auto' && RITES[p.rite]
        ? p.rite
        : (form.rite || PALETTES[palWant].rite);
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
      const p0 = field.pose?.people?.[0] ?? null;
      presence += ((p0 && p0.confidence > 0.25 ? 1 : 0) - presence) * (1 - Math.exp(-dt * 2.5));
      const relX   = (ch ? ch['pose.rel.head.x'] || 0 : 0) * pg;
      const relY   = (ch ? ch['pose.rel.head.y'] || 0 : 0) * pg;
      const relRol = (ch ? ch['pose.rel.shoulderRoll'] || 0 : 0) * pg;
      const relSpr = (ch ? ch['pose.rel.wristSpread'] || 0 : 0) * pg;
      const relLift = -(ch ? ch['pose.rel.wristMidY'] || 0 : 0) * pg;       // hands up → +
      const motion = clamp((ch ? ch['pose.motion'] || 0 : 0) * pg, 0, 1.5);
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

      // placement: fit the form to the screen, portrait included
      const asp = W / Math.max(1, H);
      const userScale = p.scale == null ? 1 : p.scale;
      const want = zoomForm * userScale * (1 + beatPulse * 0.012 * rite.shake);
      // a narrow (portrait) screen shrinks the figure until its width fits
      scr.scale = Math.min(want, (asp / halfWForm) * 0.96 * userScale);
      scr.cx = shakeX;
      scr.cy = cyForm * Math.min(1, scr.scale / Math.max(0.05, zoomForm)) + shakeY;
      scr.malaR = Math.min(0.90, asp * 0.93);
      scr.malaGain = p.mala == null ? 0.8 : p.mala;

      // fire
      scr.flameLen = (0.20 + 0.30 * energyS + 0.16 * bass + 0.07 * beatPulse) * rite.len * (0.35 + 0.65 * wrath) * (1 + body[3] * 0.25);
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
      scr.density = clamp(0.10 + 0.22 * sparks + 0.10 * energyS, 0, 0.62);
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

      // ── arms ────────────────────────────────────────────────────────────
      const kArm = 1 - Math.exp(-dt * 7);
      const kW = 1 - Math.exp(-dt * 3.2);
      for (let i = 0; i < 6; i++) {
        const a = arms[i];
        const spec = formSpec[i];
        let wT = spec ? 1 : 0;
        if (spec && (a.impl !== spec.impl || a.side !== spec.side || a.pose !== ARM_POSES[spec.pose])) {
          if (a.w > 0.04) wT = 0;                   // fold away before changing hands
          else { a.impl = spec.impl; a.side = spec.side; a.pose = ARM_POSES[spec.pose]; a.primed = false; }
        }
        if (spec && wT) a.ang = spec.ang;
        a.w += (wT - a.w) * kW;
        if (a.w < 0.003 && wT === 0) { a.w = 0; }
        const o = i * 4;
        const side = a.side;
        const sxh = SHOULDER[0] * -side, syh = SHOULDER[1];       // side -1 → x negative
        // Swing, as two angles (+ lifts the arm / curls the forearm toward the
        // body): an idle sway that movement stirs up, the performer's hands
        // lifting (raise) and opening (the forearms swing out), a lean into the
        // bass — then, on top, whatever this hand's implement does on the kick.
        const heart = a.pose === ARM_POSES.heartHi || a.pose === ARM_POSES.heartLo;
        a.chop += ((beatPulse * rite.jaw) - a.chop) * (1 - Math.exp(-dt * 20));
        let raise = 0.045 * Math.sin(t * 0.7 + a.phase) * (1 + 2.2 * motion)
                  + (heart ? 0.10 : 0.28) * relLift + (heart ? 0 : 0.10) * bass;
        raise = clamp(raise, -0.30, 0.42);
        let fore = 0.05 * Math.sin(t * 0.9 + a.phase * 1.3) - (heart ? 0.10 : 0.22) * relSpr;
        let flash = 0;
        let angOff = 0;
        if (a.impl === IMPL.kartika || a.impl === IMPL.mallet || a.impl === IMPL.sword) {
          // the strike lands ON the kick: a raised arm drops, the knife at the
          // heart comes down toward the cup
          if (heart) fore += a.chop * 0.30; else raise -= a.chop * 0.50;
          flash = a.chop;
        } else if (a.impl === IMPL.kapala) {
          flash = clamp(mids * 1.2 + beatPulse * 0.3, 0, 1);
        } else if (a.impl === IMPL.damaru) {
          flash = clamp(highsPulse * 1.2 + highs * 0.4, 0, 1);
          angOff = 0.5 * Math.sin(t * 21) * flash;
        } else if (a.impl === IMPL.trident) {
          flash = clamp(beatPulse * 0.8 + bass * 0.4, 0, 1);
        } else if (a.impl === IMPL.jewel) {
          flash = clamp(0.35 + total * 1.1 + malaFlash, 0, 1.4);
        } else if (a.impl === IMPL.mala) {
          angOff = 0.22 * Math.sin(t * 1.3 + a.phase) * (1 + motion);
          flash = malaPulse * 0.6;
        } else if (a.impl === IMPL.lasso) {
          angOff = 0.18 * Math.sin(t * 1.1 + a.phase);
          flash = clamp(mids * 0.6, 0, 1);
        }
        const grow = a.w * a.w * (3 - 2 * a.w);
        const P = a.pose;
        // pose vectors for the screen-left arm, mirrored by side
        const vex = (P.e[0] - SHOULDER[0]) * -side, vey = P.e[1] - SHOULDER[1];
        const vwx = (P.w[0] - P.e[0]) * -side,      vwy = P.w[1] - P.e[1];
        const a1 = raise * side, a2 = (raise * 0.25 + fore) * side;
        const c1 = Math.cos(a1), s1 = Math.sin(a1);
        const c2 = Math.cos(a1 + a2), s2 = Math.sin(a1 + a2);
        const exT = sxh + (c1 * vex - s1 * vey) * grow, eyT = syh + (s1 * vex + c1 * vey) * grow;
        const wxT = exT + (c2 * vwx - s2 * vwy) * grow, wyT = eyT + (s2 * vwx + c2 * vwy) * grow;
        if (!a.primed) { a.ex = exT; a.ey = eyT; a.wx = wxT; a.wy = wyT; a.primed = true; }
        a.ex += (exT - a.ex) * kArm; a.ey += (eyT - a.ey) * kArm;
        a.wx += (wxT - a.wx) * kArm; a.wy += (wyT - a.wy) * kArm;
        a.flash += (flash - a.flash) * (1 - Math.exp(-dt * 16));
        // implement angle: authored for the screen-left hand, mirrored with it;
        // the arm's swing carries into it so a strike tips the blade too
        const angT = (a.ang + angOff) * -side + (heart ? a2 * 0.6 : a1 + a2 * 0.5);
        a.angS += (angT - a.angS) * kArm;
        armA[o] = sxh; armA[o + 1] = syh; armA[o + 2] = a.ex; armA[o + 3] = a.ey;
        armB[o] = a.wx; armB[o + 1] = a.wy; armB[o + 2] = a.impl; armB[o + 3] = a.w;
        armC[o] = a.angS; armC[o + 1] = a.flash; armC[o + 2] = -side; armC[o + 3] = 0;
      }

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
      gl.uniform4f(U('uBody'), body[0], body[1], body[2], body[3]);
      gl.uniform4f(U('uLight'), scr.lightX, scr.lightY, scr.key, scr.rim);
      gl.uniform2f(U('uExpo'), scr.expo, scr.under);

      gl.uniform4fv(U('uArmA[0]'), armA);
      gl.uniform4fv(U('uArmB[0]'), armB);
      gl.uniform4fv(U('uArmC[0]'), armC);
      gl.uniform3fv(U('uLineCol'), lineCol);
      gl.uniform3fv(U('uSkinTint'), tintCol);
      gl.uniform4f(U('uFig'), figS, cloakS, 1, coreS);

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
