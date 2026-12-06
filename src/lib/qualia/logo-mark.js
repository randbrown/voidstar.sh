// Logo mark — a persistent, top-level `void*` watermark layer: a miniature,
// optimized live rendition of the voidstar-logo quale (breathing void
// aperture, swirling energy sheath, three Bohr orbits with plasma-trailed
// electrons, snare rays, beat shockwave, sparks, the spinning `*`) rendered
// into its own SMALL WebGL2 canvas that floats above the whole scene stack —
// fx, glitch post, pose overlays — the way a broadcast bug/watermark sits
// above all processing. Optional polar frequency-spectrum ring around the
// mark, coloured bass→highs (violet→cyan).
//
// NOT an fx module: it's a page-level layer like the cam walk, independent
// of whichever quale is active, driven from core.onFrame. Disabled by
// default; the GL context, textures and shader are only built on first
// enable, so a session that never turns it on pays nothing.
//
// Performance: shader cost is per-pixel and the canvas is tiny — a 220px
// corner mark at 1.5× DPR is ~110k pixels vs ~3.1M for the fullscreen quale
// (~1/30th of the work), and this variant additionally drops the cosmic
// starfield/dust background and the pose parallax path. Backing buffer is
// hard-capped at 1024px/side so a huge centered mark can't blow the budget.
// The hot path allocates nothing.
//
// Compositing: renders on black and sits under CSS `mix-blend-mode: screen`
// (the same trick the fx canvas uses over Hydra), so dark pixels vanish and
// the mark reads as pure emitted light over any scene. The recorder mirrors
// this with a 'screen' composite draw so recordings match the live view.
//
// Placement: any corner, exact drag position (pointer drag → 'custom'), or
// 'center' — a large centered mode that can ride the cam walk with the rest
// of the scene. Because the walk's translate % is relative to each element's
// own size, the (smaller) mark pans less than the full-viewport layers — a
// deliberate foreground-parallax read rather than a bug.
//
// DVD drift: an optional motion mode where the mark wanders the stage at a
// slow constant velocity and bounces off the edges — the classic DVD
// screensaver walk. Dragging while drifting re-seeds the wander point; the
// anchor position is untouched, so toggling drift off returns the mark home.
//
// Detector mode: a REAL object detector (MediaPipe EfficientDet in a worker
// — ../object-detector.js) scans a small composite of the live scene layers
// (Hydra + fx + glitch post, screen-blended like the DOM stack) — i.e. the
// mark scans whatever the visuals behind it are showing, not the camera. A
// full-stage transparent Canvas2D HUD just under the mark draws the scan
// circle around the mark, light beams to each detected object, lock-on
// corner brackets, and labels. Region-gated: only objects inside the scan
// circle (which travels with the drift) are targeted. Best-effort like
// pose: no model / offline CDN degrades to the idle radar ring.
//
// Branding: the void* glyph on the curved face can be replaced by a custom
// logo (URL or uploaded image, re-inked white so any art gets the same
// extruded-light treatment), and an optional caption tucked just under the
// outer orbit ring carries a billing/title line ("with alison swafford", up
// to 3 lines via "\n" or "|") baked with its glow and breathing with
// rms/snare. The page can also suppress the mark while the fullscreen
// voidstar_logo quale is active — no double branding.

import {
  compileProgram, makeFullscreenTri, FULLSCREEN_VERT,
  makeUniformGetter, uploadAudioUniforms, bakeTextTex,
} from './webgl.js';
import { scaleAudio } from './field.js';
import { acquireDetector, releaseDetector, getDetections } from './object-detector.js';

/** Baseline tunables — the logo card's defaults. */
export const LOGO_MARK_DEFAULTS = {
  position: 'br',      // 'tl' | 'tr' | 'bl' | 'br' | 'center' | 'custom'
  x: 0.5,              // custom-drag centre, fraction of the stage rect
  y: 0.5,
  size: 220,           // CSS px (square) in corner/custom mode
  centerSize: 520,     // CSS px in 'center' mode (large walkable emblem)
  opacity: 0.85,       // brightness under the screen blend = perceived opacity
  glow: 0.5,           // [0,1] aura + halo gain (the "subtle pulse glow")
  reactivity: 1.0,     // [0,2] scales every audio response
  spectrum: 0,         // [0,1] polar frequency-ring amount (0 = off, skips work)
  flow: 1.0,           // [0,3] motion-speed multiplier (swirl / orbits / spin)
  palette: 'platinum', // silver | voidblue | platinum | inferno
  walk: true,          // 'center' mode rides the cam walk (corners stay pinned)
  hideOnLogoQuale: true, // auto-hide while the voidstar_logo quale is active
  image: '',           // custom logo (URL or data: URL) replacing the void* glyph
  caption: '',         // billing/title line under the mark ('' = none)
  drift: true,         // DVD-screensaver wander (bounces off stage edges)
  driftSpeed: 0.02,    // wander speed, stage-widths per second (~50s to cross)
  detector: false,     // scanner HUD — object detection on the scene behind
  scanRadius: 0.7,     // scan-circle diameter as a fraction of the stage short side
};

const PALETTES   = ['silver', 'voidblue', 'platinum', 'inferno'];
const POSITIONS  = ['tl', 'tr', 'bl', 'br', 'center', 'custom'];
const MARGIN     = 14;    // CSS px corner inset
const DPR_CAP    = 1.5;   // matches the core's global cap
const BACKING_CAP = 1024; // max backing-buffer px per side
const NUM_RINGS  = 3;
const NUM_RAYS   = 6;
const SPEC_BINS  = 96;    // spectrum-ring texture width
const DRAG_SLOP  = 5;     // px before a pointerdown becomes a drag
// Caption band geometry — the caption renders INSIDE the square canvas as a
// bottom strip tucked right under the outer orbit ring (drawn after the edge
// feather so it stays bright over the darkened rim). Per-line height + the
// bottom inset, in canvas-vUv units; up to 3 lines stack upward from there.
const CAPTION_LINE_H = 0.115;
const CAPTION_Y0     = 0.025;
const CAPTION_MAX_LINES = 3;

// The mark variant of the voidstar-logo shader. Differences from the quale:
// no cosmic background (black base for the screen blend), no pose parallax,
// fixed always-on logo glyph, an added rms/beat aura (uGlow), an optional
// spectrum ring fed by a 1D texture, an outer radial feather so the canvas
// edge never shows, and a final uOpacity gain.
const FRAG = /* glsl */`#version 300 es
precision highp float;
in  vec2 vUv;
out vec4 outColor;

uniform vec2  uResolution;
uniform float uTime;
uniform float uVoidRadius;
uniform float uEnergyThickness;
uniform float uSwirlIntensity;
uniform float uFlowSpeed;
uniform float uOrbitAmount;
uniform int   uPalette;
uniform float uGlowAmt;
uniform float uOpacity;
uniform float uSpectrumAmt;
uniform vec2  uCaption;       // caption band: x = bottom inset, y = height (0 = none)
uniform vec2  uLogoHalf;      // sphere-glyph half-extents (JS-side; custom images reshape it)

uniform sampler2D uLogoTex;
uniform sampler2D uStarTex;
uniform sampler2D uSpecTex;
uniform sampler2D uCaptionTex;
uniform float     uStarRotC;
uniform float     uStarRotS;
uniform float     uStarCenterX;
uniform vec2      uStarHalfP;

uniform vec3  uRingU[3];
uniform vec3  uRingV[3];
uniform float uRingRMult[3];
uniform float uRingT[3];
uniform float uRayAngles[6];

uniform vec4  uBands;
uniform vec2  uBeat;
uniform vec2  uMids;
uniform vec2  uHighs;
uniform float uRms;

const float PI = 3.14159265359;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(a, b, u.x) + (c - a) * u.y * (1.0 - u.x) + (d - b) * u.x * u.y;
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * vnoise(p);
    p  *= 2.0;
    a  *= 0.5;
  }
  return v;
}

struct Pal {
  vec3 voidEdge, sheath, orbit, electron, logo, halo, plasma;
};
Pal getPalette(int idx) {
  Pal p;
  if (idx == 0) {            // silver
    p.voidEdge = vec3(0.96, 0.98, 1.00);
    p.sheath   = vec3(0.78, 0.84, 0.92);
    p.orbit    = vec3(0.85, 0.90, 1.00);
    p.electron = vec3(1.00, 0.98, 0.92);
    p.logo     = vec3(0.92, 0.94, 0.98);
    p.halo     = vec3(0.55, 0.62, 0.78);
    p.plasma   = vec3(0.78, 0.88, 1.00);
  } else if (idx == 1) {     // voidblue
    p.voidEdge = vec3(0.55, 0.94, 1.00);
    p.sheath   = vec3(0.20, 0.55, 0.95);
    p.orbit    = vec3(0.55, 0.85, 1.00);
    p.electron = vec3(0.85, 0.98, 1.00);
    p.logo     = vec3(0.85, 0.92, 1.00);
    p.halo     = vec3(0.10, 0.30, 0.65);
    p.plasma   = vec3(0.30, 0.75, 1.00);
  } else if (idx == 2) {     // platinum
    p.voidEdge = vec3(0.97, 0.95, 1.00);
    p.sheath   = vec3(0.80, 0.82, 0.88);
    p.orbit    = vec3(0.86, 0.88, 0.96);
    p.electron = vec3(0.98, 0.96, 1.00);
    p.logo     = vec3(0.93, 0.94, 0.98);
    p.halo     = vec3(0.50, 0.55, 0.74);
    p.plasma   = vec3(0.80, 0.82, 0.95);
  } else {                   // inferno
    p.voidEdge = vec3(1.00, 0.55, 0.20);
    p.sheath   = vec3(0.95, 0.40, 0.10);
    p.orbit    = vec3(1.00, 0.78, 0.40);
    p.electron = vec3(1.00, 0.92, 0.55);
    p.logo     = vec3(1.00, 0.78, 0.45);
    p.halo     = vec3(0.55, 0.10, 0.04);
    p.plasma   = vec3(1.00, 0.50, 0.15);
  }
  return p;
}

float ringDist(vec2 q, vec2 ux, vec2 vx, float R) {
  float det = ux.x * vx.y - ux.y * vx.x;
  if (abs(det) < 0.04) return 1e6;
  vec2 mInv = vec2(vx.y * q.x - vx.x * q.y, -ux.y * q.x + ux.x * q.y) / det;
  return abs(length(mInv) - R) * sqrt(abs(det));
}

float voidSample(vec2 uv) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 0.0;
  return texture(uLogoTex, uv).r;
}
float starSampleAtP(vec2 pp) {
  vec2 rel = pp - vec2(uStarCenterX, 0.0);
  float maxR = max(uStarHalfP.x, uStarHalfP.y) * 1.45;
  if (dot(rel, rel) > maxR * maxR) return 0.0;
  vec2 rot = vec2(uStarRotC * rel.x - uStarRotS * rel.y,
                  uStarRotS * rel.x + uStarRotC * rel.y);
  vec2 uv  = rot / uStarHalfP * 0.5 + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 0.0;
  return texture(uStarTex, uv).r;
}
float comboSample(vec2 uv, vec2 pp) {
  return max(voidSample(uv), starSampleAtP(pp));
}

// bass→highs ramp for the spectrum ring: deep violet through voidstar cyan,
// whitening at the tip with amplitude. Deliberately palette-independent —
// the ring reads as an instrument readout wrapped around the mark.
vec3 spectrumColor(float f, float amp) {
  vec3 c = mix(vec3(0.45, 0.18, 0.95), vec3(0.20, 0.85, 1.00), f);
  return mix(c, vec3(1.0), amp * amp * 0.45);
}

void main() {
  Pal pal = getPalette(uPalette);

  vec2 p = (vUv - 0.5) * 2.0;
  p.x *= uResolution.x / max(uResolution.y, 1.0);

  vec3 col = vec3(0.0);

  float r     = length(p);
  float angle = atan(p.y, p.x);

  // ── Void aperture — subtle response to strong bass only.
  float strongBass = clamp((uBands.x - 0.55) * 2.5, 0.0, 1.0);
  float vR = uVoidRadius * (1.0 + strongBass * 0.05);
  vR = clamp(vR, 0.05, 0.65);

  // ── Ambient aura — THE watermark pulse-glow. A wide soft halo around the
  // whole mark, breathing with rms and flicking with the kick, scaled by
  // uGlowAmt. Kept faint so it reads as emitted light, not a spotlight.
  float aura = exp(-pow((r - vR * 1.1) / max(vR * 2.2, 0.05), 2.0))
             * (0.05 + uRms * 0.22 + uBeat.y * 0.08) * uGlowAmt;
  col += mix(pal.halo, pal.voidEdge, 0.4) * aura;

  // ── Energy sheath — mids + highs drive thickness and brightness.
  float sheathInner = vR;
  float sheathOuter = vR + uEnergyThickness * (1.0 + uBands.y * 0.18 + uBands.z * 0.12);
  float sheathBand  = smoothstep(sheathInner - 0.025, sheathInner + 0.060, r) *
                      (1.0 - smoothstep(sheathOuter * 0.82, sheathOuter + 0.14, r));
  vec2 dir = (r > 1e-4) ? p / r : vec2(1.0, 0.0);
  float spinT = uTime * uFlowSpeed * 0.32;
  float cT = cos(spinT), sT = sin(spinT);
  vec2 dirRot = vec2(dir.x * cT - dir.y * sT, dir.x * sT + dir.y * cT);
  vec2 swirlSeed = vec2(
    dirRot.x * 2.2,
    dirRot.y * 2.2 + (r - vR) * 11.0 - uTime * uFlowSpeed * 0.55
  );
  float swirl    = fbm(swirlSeed);
  float fineSw   = fbm(swirlSeed * 3.0 + 11.0);
  float energy   = sheathBand * (0.35 + 0.85 * swirl + 0.40 * fineSw) * uSwirlIntensity;
  float doppler  = 0.55 + 0.5 * sin(angle * 2.0 + uTime * uFlowSpeed * 0.55);
  energy *= 0.55 + 0.65 * doppler;
  energy *= (1.0 + uBands.y * 0.50 + uBands.z * 0.30);
  float sheathMix = smoothstep(sheathOuter, sheathInner, r);
  vec3  energyCol = mix(pal.sheath, pal.voidEdge, sheathMix);
  col += energyCol * energy * 1.35;

  // Inner-rim lit lip — mids + highs only (no kick).
  float rimG = exp(-pow((r - vR) / max(vR * 0.20, 0.01), 2.0))
             * (0.55 + uBands.y * 0.35 + uBands.z * 0.25);
  col += pal.voidEdge * rimG * 0.32;

  // ── Plasma plumes — slow bass envelope.
  float plasma = 0.0;
  for (int i = 0; i < 5; i++) {
    float fi      = float(i);
    float baseAng = fi * 1.0472 + uTime * 0.07 + hash(vec2(fi, 3.1)) * 6.28;
    float dAng    = mod(angle - baseAng + PI, 2.0 * PI) - PI;
    float angWidth = 35.0 + 12.0 * sin(uTime * 0.4 + fi);
    float angleMask = exp(-dAng * dAng * angWidth);
    float radial   = max(0.0, r - vR);
    float falloff  = exp(-radial * 2.6) * smoothstep(vR, vR + 0.04, r);
    float pulse    = 0.4 + 0.6 * sin(uTime * 1.4 + fi * 1.7);
    float power    = uBands.x * 0.45 * pulse + uBeat.y * 0.35;
    plasma += angleMask * falloff * power;
  }
  col += pal.plasma * plasma * 1.25;

  // ── Snare rays — reshuffled JS-side on every snare onset.
  float streaks = 0.0;
  for (int i = 0; i < 6; i++) {
    float baseAng = uRayAngles[i];
    float dAng    = mod(angle - baseAng + PI, 2.0 * PI) - PI;
    float angleMask = exp(-dAng * dAng * 800.0);
    float radial   = r - vR;
    float radialMask = smoothstep(vR - 0.010, vR + 0.050, r) * exp(-max(0.0, radial) * 1.4);
    float intensity = uMids.y * 1.65 + uHighs.y * 0.40;
    streaks += angleMask * radialMask * intensity;
  }
  col += pal.voidEdge * streaks * 1.85;

  // ── Beat shockwave — expands outward from the void edge as it decays.
  float swDecay = 1.0 - uBeat.y;
  float swR     = vR * (1.10 + 4.9 * pow(swDecay, 0.55));
  float swW     = vR * 0.28;
  float shock   = exp(-pow((r - swR) / swW, 2.0)) * uBeat.y;
  col += pal.voidEdge * shock * 1.05;

  // ── Bohr rings + electrons + plasma trails.
  vec3  colFront  = vec3(0.0);
  float orbitGain = uOrbitAmount;
  for (int i = 0; i < 3; i++) {
    vec3  u  = uRingU[i];
    vec3  v  = uRingV[i];
    float Rm = uRingRMult[i] * uVoidRadius;
    float tE = uRingT[i];

    vec2  q        = p / max(Rm, 1e-3);
    float tNearest = atan(dot(q, v.xy), dot(q, u.xy));
    float ctP = cos(tNearest), stP = sin(tNearest);
    float zPix = (u.z * ctP + v.z * stP) * Rm;
    float frontW = smoothstep(-0.04 * Rm, 0.04 * Rm, zPix);

    float d = ringDist(p, u.xy, v.xy, Rm);
    float thick = uVoidRadius * 0.014 + 0.001;
    float outlineSoft = exp(-pow(d / (thick * 2.4), 2.0)) * 0.18;
    float outlineHard = exp(-pow(d / thick, 2.0)) * 0.32;
    vec3  outlineCol  = pal.orbit * (outlineSoft + outlineHard);

    float ct = cos(tE), st = sin(tE);
    vec3  e3  = (u * ct + v * st) * Rm;
    vec3  ev3 = (-u * st + v * ct);
    vec2  eP   = e3.xy;
    float eZ   = e3.z;
    vec2  eVel = ev3.xy;
    float velLen = max(length(eVel), 1e-3);
    vec2  velN = eVel / velLen;
    vec2  velPerp = vec2(-velN.y, velN.x);

    float depthN   = 0.5 + 0.5 * (eZ / max(Rm, 1e-3));
    float depthBri = mix(0.45, 1.7, smoothstep(0.0, 1.0, depthN));

    float dE     = length(p - eP);
    float coreR  = uVoidRadius * (0.045 + uHighs.y * 0.030);
    float core   = exp(-pow(dE / coreR, 2.0));
    float haloR  = uVoidRadius * 0.18;
    float haloEl = exp(-pow(dE / haloR, 2.0)) * 0.45;
    float scintil = uHighs.y * exp(-pow(dE / (coreR * 1.4), 2.0));

    vec2  toE   = p - eP;
    float along = -dot(toE, velN);
    float perp  = dot(toE, velPerp);
    float trailLen   = uVoidRadius * (0.55 + uBands.x * 0.40 + uBeat.y * 0.25);
    float trailWidth = uVoidRadius * (0.020 + uBands.y * 0.020);
    float trailLong  = smoothstep(trailLen, 0.0, along) * step(0.0, along);
    float trailSide  = exp(-pow(perp / trailWidth, 2.0));
    float trail      = trailLong * trailSide * 0.85;

    vec3 electronCol = pal.electron * (core * 2.4 + haloEl + scintil * 1.3) * depthBri;
    vec3 trailCol    = pal.plasma   * trail * (0.7 + 0.6 * depthBri);

    vec3 outlineAndTrail = (outlineCol + trailCol) * orbitGain;
    col      += outlineAndTrail * (1.0 - frontW);
    colFront += outlineAndTrail * frontW;

    float frontE = smoothstep(-0.04 * Rm, 0.04 * Rm, eZ);
    vec3  electronContrib = electronCol * orbitGain;
    col      += electronContrib * (1.0 - frontE);
    colFront += electronContrib * frontE;
  }

  // ── Sparks — highs-driven scintilla near the mark.
  float sparks = 0.0;
  for (float i = 0.0; i < 2.0; i++) {
    float scale = 28.0 + i * 18.0;
    vec2  g     = p * scale;
    vec2  cell  = floor(g);
    vec2  local = fract(g) - 0.5;
    float h     = hash(cell + i * 23.0 + floor(uTime * 4.0) * 0.31);
    float live  = step(0.987, h);
    float zone  = smoothstep(vR * 4.5, vR * 1.05, r);
    float lr    = length(local);
    float core  = exp(-lr * lr * 220.0);
    sparks += core * live * zone;
  }
  col += pal.electron * sparks * (uHighs.y * 1.6 + uMids.y * 0.40 + uBands.z * 0.40 + 0.20);

  // ── Spectrum ring — polar frequency readout just outside the sheath.
  // Mirrored left/right (bass at the bottom, highs at the top), dashed into
  // fine ticks, amplitude pushes each tick outward and brightens it. The
  // uniform gate means the texture fetch + ring math cost nothing when off.
  if (uSpectrumAmt > 0.001) {
    float a01 = fract((angle + PI * 0.5) / (2.0 * PI)); // 0 at the bottom
    float f   = 1.0 - abs(a01 * 2.0 - 1.0);             // mirrored: 0=bass 1=highs
    float amp = texture(uSpecTex, vec2(f, 0.5)).r;
    float sr    = vR + uEnergyThickness + 0.10;
    float outer = sr + 0.015 + amp * 0.17;
    float band  = smoothstep(sr - 0.010, sr + 0.008, r)
                * (1.0 - smoothstep(outer - 0.020, outer + 0.020, r));
    float tick  = smoothstep(0.20, 0.50, abs(fract(a01 * 72.0) - 0.5));
    col += spectrumColor(f, amp) * band * tick * amp
         * uSpectrumAmt * (0.85 + uBands.w * 0.6);
  }

  // ── Cut to black inside the aperture.
  float voidMask = 1.0 - smoothstep(vR * 0.65, vR * 1.04, r);
  col *= mix(1.0, 0.0, voidMask);

  // ── In-scene void* logo on the curved front face — gated to the sphere
  // so the expensive combo sampling is skipped for most pixels.
  float sphereR  = max(uVoidRadius * 2.10, 0.30);
  float onSphere = step(dot(p, p), sphereR * sphereR);
  if (onSphere > 0.5) {
    float zSph    = sqrt(max(sphereR * sphereR - dot(p, p), 1e-4));
    vec2  ang     = vec2(atan(p.x, zSph), atan(p.y, zSph));
    vec2  logoHalfP   = uLogoHalf;
    vec2  logoHalfAng = vec2(asin(clamp(logoHalfP.x / sphereR, 0.0, 0.99)),
                             asin(clamp(logoHalfP.y / sphereR, 0.0, 0.99)));
    vec2  logoUV      = ang / logoHalfAng * 0.5 + 0.5;

    float maskC = comboSample(logoUV, p);

    vec2  outwardP   = (r > 1e-3) ? p / r : vec2(0.0, 1.0);
    vec2  uvPerP     = vec2(1.0 / max(zSph, 1e-3) / max(logoHalfAng.x, 1e-3),
                            1.0 / max(zSph, 1e-3) / max(logoHalfAng.y, 1e-3)) * 0.5;

    float eps   = 0.0024;
    vec2  epsP  = vec2(eps / max(uvPerP.x, 1e-3), eps / max(uvPerP.y, 1e-3));
    epsP = min(epsP, vec2(0.012));
    float mL = comboSample(logoUV + vec2(-eps, 0.0), p + vec2(-epsP.x, 0.0));
    float mR = comboSample(logoUV + vec2( eps, 0.0), p + vec2( epsP.x, 0.0));
    float mU = comboSample(logoUV + vec2(0.0, -eps), p + vec2(0.0, -epsP.y));
    float mD = comboSample(logoUV + vec2(0.0,  eps), p + vec2(0.0,  epsP.y));
    vec2  grad    = vec2(mR - mL, mD - mU);
    float gradLen = length(grad);
    vec2  norm    = gradLen > 1e-4 ? grad / gradLen : vec2(0.0);

    vec2  toCenter = -outwardP;
    float diffuse = clamp(dot(norm, toCenter), 0.0, 1.0);
    float ambient = 0.50 + uBands.y * 0.18 + uMids.y * 0.22;
    float voidGlow = clamp(1.0 - r / max(vR * 3.5, 1e-3), 0.0, 1.0);
    vec3  bodyCol = mix(pal.logo, pal.voidEdge, voidGlow * 0.55);
    vec3  bodyLit = bodyCol * (ambient + 0.40 * diffuse + voidGlow * 0.30);

    float edge = clamp(gradLen * 8.0, 0.0, 1.0);

    // Cross-pattern halo — 8 samples, gain rides the glow knob.
    float halo = 0.0;
    for (int i = 1; i <= 2; i++) {
      float t = float(i) * 3.2;
      vec2 oh  = vec2( eps, 0.0) * t * 3.0;
      vec2 ov  = vec2(0.0,  eps) * t * 3.0;
      vec2 ohP = vec2( epsP.x, 0.0) * t * 3.0;
      vec2 ovP = vec2(0.0,  epsP.y) * t * 3.0;
      halo += comboSample(logoUV + oh, p + ohP) + comboSample(logoUV - oh, p - ohP)
            + comboSample(logoUV + ov, p + ovP) + comboSample(logoUV - ov, p - ovP);
    }
    halo = clamp(halo / 8.0 - maskC, 0.0, 1.0);
    col += pal.halo * halo * (0.30 + uGlowAmt * 0.55 + uRms * 0.7 + uMids.y * 0.30);

    col = mix(col, bodyLit, maskC);
    col += pal.voidEdge * edge * (0.40 + uBands.y * 0.20 + uMids.y * 0.30);
  }

  col += colFront;

  // ── Outer feather + tone. The radial fade guarantees the square canvas
  // never shows a hard edge, whatever the sheath/rays/shockwave are doing.
  col *= 1.0 - smoothstep(0.86, 0.99, r);

  // ── Caption — the billing/title line(s), baked (glow included) into
  // uCaptionTex. Added AFTER the feather so the text stays bright over the
  // darkened rim, snug under the outer orbit ring; per-frame it just
  // breathes with rms and flicks with the snare, like the mark's halo.
  if (uCaption.y > 0.001 && vUv.y > uCaption.x && vUv.y < uCaption.x + uCaption.y) {
    vec2  cUv = vec2(vUv.x, (vUv.y - uCaption.x) / uCaption.y);
    float ink = texture(uCaptionTex, cUv).r;
    col += mix(pal.logo, pal.voidEdge, 0.35) * ink
         * (0.70 + uRms * 0.35 + uMids.y * 0.25);
  }

  col = pow(col, vec3(0.92));
  col *= (0.70 + uGlowAmt * 0.60) * uOpacity;

  outColor = vec4(col, 1.0);
}
`;

function rotateXYZ(out, vx, vy, vz, ax, ay, az) {
  const cx = Math.cos(ax), sx = Math.sin(ax);
  const cy = Math.cos(ay), sy = Math.sin(ay);
  const cz = Math.cos(az), sz = Math.sin(az);
  let x = vx;
  let y = vy * cx - vz * sx;
  let z = vy * sx + vz * cx;
  let x2 = x * cy + z * sy;
  let y2 = y;
  let z2 = -x * sy + z * cy;
  out[0] = x2 * cz - y2 * sz;
  out[1] = x2 * sz + y2 * cz;
  out[2] = z2;
}

const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));

/**
 * @param {Object} opts
 * @param {() => {left:number, top:number, width:number, height:number}} opts.getStageRect
 *   The stage box the mark anchors within (full viewport, or the fx half in
 *   split mode) — same rect the overlay uses. Polled cheaply each frame so
 *   split/fullscreen changes re-anchor without extra plumbing.
 * @param {() => void} [opts.onConfigChange]
 *   Fired after a drag commits a new custom position (page persists settings).
 * @param {() => (HTMLCanvasElement|null)[]} [opts.getSceneLayers]
 *   The live scene canvases (bottom-up, e.g. [hydra, fx, glitchPost]) the
 *   detector scans. First layer draws opaque, the rest screen-blend — the
 *   same compositing the DOM stack uses. Detector mode idles without it.
 * @param {HTMLElement} [opts.parent]
 */
export function createLogoMark({ getStageRect, onConfigChange, getSceneLayers, parent = document.body } = {}) {
  const cfg = { ...LOGO_MARK_DEFAULTS };
  let enabled = false;

  // GL state — built lazily on first enable so an off mark costs nothing.
  let canvas = null, gl = null, prog = null, vao = null, U = null;
  let logoTex = null, starTex = null, specTex = null, captionTex = null;
  let built = false, buildFailed = false;
  // Suppression — the page hides the mark while the fullscreen voidstar_logo
  // quale is active (double branding); independent of the enabled state.
  let suppressed = false;
  // Custom logo image (cfg.image): loaded + re-inked white on demand.
  let customTex = null, customAspect = 0;
  let imageDirty = false, captionDirty = false;

  // Fixed look constants (the quale exposes these as params; the mark keeps
  // its schema small and bakes the canonical "default preset" look).
  const VOID_RADIUS = 0.24;
  const ENERGY_THICKNESS = 0.30;
  const SWIRL = 0.16;
  const FLOW_BASE = 0.23;
  const ORBIT = 1.01;

  // Animation state — mirrors the quale's update() with pose stripped.
  const ringBases = [
    { u0: [1, 0, 0], v0: [0, 1, 0], radiusMult: 1.85, electronSpeed: 1.00 },
    { u0: [0, 1, 0], v0: [0, 0, 1], radiusMult: 2.40, electronSpeed: 1.40 },
    { u0: [0, 0, 1], v0: [1, 0, 0], radiusMult: 3.10, electronSpeed: 0.65 },
  ];
  const ringPrecess = [
    [0.060, 0.045, 0.028],
    [0.038, 0.072, 0.051],
    [0.073, 0.029, 0.044],
  ];
  const ringPhaseOff  = [0.0, 1.7, 4.1];
  const ringElectronT = [0.0, 1.5, 3.2];
  const ringRMultDyn  = ringBases.map(b => b.radiusMult);
  const ringU     = new Float32Array(NUM_RINGS * 3);
  const ringV     = new Float32Array(NUM_RINGS * 3);
  const ringRMult = new Float32Array(NUM_RINGS);
  const ringT     = new Float32Array(NUM_RINGS);
  const tmpVec    = new Float32Array(3);
  const rayAngles = new Float32Array(NUM_RAYS);
  const rayDrift  = [0.05, 0.04, 0.07, 0.03, 0.06, 0.045];
  for (let i = 0; i < NUM_RAYS; i++) rayAngles[i] = (Math.random() * 2 - 1) * Math.PI;
  let prevMidsActive = false;
  let starRot = 0;

  // Spectrum-ring state: log-ish sampled bins, instant rise / smooth fall so
  // the ring is lively without jitter. specMap is rebuilt when the FFT size
  // changes (in practice: once).
  const specSmooth = new Float32Array(SPEC_BINS);
  const specBytes  = new Uint8Array(SPEC_BINS);
  let specMap = null, specMapLen = 0;

  // Layout cache — relayout only when something actually changed.
  let lastStage = { left: -1, top: -1, width: -1, height: -1 };
  let lastPosKey = '';
  let cssRect = { x: 0, y: 0, w: 0, h: 0 };   // CSS px, stage-relative
  let dragging = false;

  // ── Pop-out burst — a transient flight that overrides placement: the mark
  // springs up small at an origin (the horns 🤘 hand) and glides outward
  // along a heading (away from the arm), growing to full size, then fades.
  // Stage-relative CSS px; null while idle. See popAt().
  let burst = null;   // { x, y, dx, dy, travel, t0, ms, k, fade }

  // ── DVD-drift state — mark centre in stage-fraction coords + unit heading.
  let driftX = 0.5, driftY = 0.5, driftVX = 0.62, driftVY = 0.78;
  let driftInit = false;
  function driftJitter() {
    // Tiny random heading tweak per bounce so the walk never settles into a
    // repeating loop; kept comfortably diagonal (near-parallel to an edge
    // reads as stuck, not wandering).
    const j = (Math.random() * 2 - 1) * 0.07;
    const c = Math.cos(j), s = Math.sin(j);
    const vx = driftVX * c - driftVY * s;
    driftVY = driftVX * s + driftVY * c;
    driftVX = vx;
    if (Math.abs(driftVX) < 0.30) driftVX = (driftVX < 0 ? -1 : 1) * 0.30;
    if (Math.abs(driftVY) < 0.30) driftVY = (driftVY < 0 ? -1 : 1) * 0.30;
    const n = Math.hypot(driftVX, driftVY);
    driftVX /= n; driftVY /= n;
  }

  // ── Detector / scanner-HUD state ──────────────────────────────────────────
  // The HUD is a full-stage transparent Canvas2D layer just UNDER the mark
  // (z:6 vs the mark's 7) — the mark canvas stays tiny; beams and brackets
  // need the whole stage. Built lazily on first detector enable.
  const MAX_DET = 8;
  let hudCanvas = null, hudCtx = null, hudBuilt = false;
  let detectorHeld = false;
  let sweepAng = 0;
  let sceneComposite = null, sceneCtx = null;   // small offscreen the detector eats
  const detSlots = [];
  for (let i = 0; i < MAX_DET; i++) {
    detSlots.push({
      active: false, label: '', score: 0, text: '',
      cx: 0, cy: 0, hx: 20, hy: 20,           // stage CSS px
      lock: 0, alpha: 0, seed: Math.random(), lastSeen: -1e9, claimed: -1,
    });
  }
  // Speculative blips — the scanner reads as a robot probing its
  // surroundings even when the detector finds nothing in the imagery:
  // with no real target locked in the zone, short-lived low-confidence
  // pseudo-readings blip in and out of the scan circle. Deliberately
  // ambient — tiny drifting boxes, sci-fi labels, sub-0.5 scores — and
  // they only ever claim slots real detections left free.
  const BLIP_LABELS = ['anomaly', 'signal', 'echo', 'artifact', 'flux', 'trace', 'entity', 'residue'];
  const blips = [];   // {x, y, hw, hh, vx, vy, label, score, age, ttl}

  // HUD stroke colors per palette — tuned to read as the mark's own light.
  const HUD_COLORS = {
    silver:   { main: [235, 240, 250], dim: [150, 165, 195] },
    voidblue: { main: [140, 220, 255], dim: [60, 130, 200] },
    platinum: { main: [232, 230, 246], dim: [140, 150, 190] },
    inferno:  { main: [255, 175, 90],  dim: [190, 90, 40] },
  };

  function driftActive() { return cfg.drift && cfg.driftSpeed > 0; }

  function detectorWanted() { return enabled && !suppressed && built && cfg.detector; }

  function buildHud() {
    if (hudBuilt) return;
    hudCanvas = document.createElement('canvas');
    hudCanvas.id = 'qualia-logo-scan';
    // Above the pose overlays (z:3) and the Strudel scope (z:5), below the
    // mark itself (z:7). Transparent + pointer-transparent — pure telemetry.
    hudCanvas.style.cssText = 'position:fixed;z-index:6;pointer-events:none;display:none;';
    parent.appendChild(hudCanvas);
    hudCtx = hudCanvas.getContext('2d');
    hudBuilt = true;
  }

  // Frame source for the object detector: the live scene layers composited
  // into a small offscreen (the detector's input is ~320px anyway). First
  // layer opaque over black, later layers screen-blended — matching the DOM
  // stack — so the detector sees what the audience sees behind the mark.
  function detectorSource() {
    const layers = getSceneLayers?.();
    if (!layers || !layers.length) return null;
    const stage = lastStage.width > 0 ? lastStage : (getStageRect?.() || { width: 16, height: 9 });
    const w = 448;
    const h = Math.max(64, Math.round(w * stage.height / Math.max(1, stage.width)));
    if (!sceneComposite) {
      sceneComposite = document.createElement('canvas');
      // Also read back for blip feature-seeking, not just drawn from.
      sceneCtx = sceneComposite.getContext('2d', { willReadFrequently: true });
    }
    if (sceneComposite.width !== w || sceneComposite.height !== h) {
      sceneComposite.width = w; sceneComposite.height = h;
    }
    sceneCtx.globalCompositeOperation = 'source-over';
    sceneCtx.fillStyle = '#000';
    sceneCtx.fillRect(0, 0, w, h);
    let drew = false;
    for (let i = 0; i < layers.length; i++) {
      const c = layers[i];
      if (!c || !(c.width > 0)) continue;
      try {
        sceneCtx.globalCompositeOperation = drew ? 'screen' : 'source-over';
        sceneCtx.drawImage(c, 0, 0, w, h);
        drew = true;
      } catch { /* tainted/zero-sized layer — skip */ }
    }
    sceneCtx.globalCompositeOperation = 'source-over';
    return drew ? sceneComposite : null;
  }

  /** Spawn a speculative blip, preferentially locked onto the brightest
   *  visual feature currently inside the scan circle — so the scanner
   *  genuinely "finds" structure in whatever the quale is showing. Falls
   *  back to a random point in the circle when the scene reads black. */
  function spawnBlip(cx, cy, scanR, stage) {
    let bx = 0, by = 0, found = false;
    const comp = detectorSource();
    if (comp) {
      const sx = comp.width / Math.max(1, stage.width);
      const sy = comp.height / Math.max(1, stage.height);
      const x0 = Math.max(0, Math.floor((cx - scanR) * sx));
      const y0 = Math.max(0, Math.floor((cy - scanR) * sy));
      const x1 = Math.min(comp.width,  Math.ceil((cx + scanR) * sx));
      const y1 = Math.min(comp.height, Math.ceil((cy + scanR) * sy));
      const w = x1 - x0, h = y1 - y0;
      if (w > 4 && h > 4) {
        try {
          const img = sceneCtx.getImageData(x0, y0, w, h).data;
          // Coarse grid, brightest cell wins; jittered per cell so repeat
          // spawns don't all pin to the same hotspot. A floor keeps pure
          // black from "detecting" anything — that path goes random.
          const GRID = 12;
          let bestV = 90;
          for (let gy = 0; gy < GRID; gy++) {
            for (let gx = 0; gx < GRID; gx++) {
              const pxc = Math.min(w - 1, Math.floor((gx + 0.5) / GRID * w));
              const pyc = Math.min(h - 1, Math.floor((gy + 0.5) / GRID * h));
              const wx = (x0 + pxc) / sx, wy = (y0 + pyc) / sy;
              const dxc = wx - cx, dyc = wy - cy;
              if (dxc * dxc + dyc * dyc > scanR * scanR * 0.9) continue;
              const o = (pyc * w + pxc) * 4;
              const v = Math.max(img[o], img[o + 1], img[o + 2]) * (0.8 + Math.random() * 0.4);
              if (v > bestV) { bestV = v; bx = wx; by = wy; found = true; }
            }
          }
        } catch { /* unreadable composite — fall through to random */ }
      }
    }
    if (!found) {
      const ang = Math.random() * Math.PI * 2;
      const rr = scanR * (0.30 + 0.65 * Math.sqrt(Math.random()));
      bx = cx + Math.cos(ang) * rr;
      by = cy + Math.sin(ang) * rr;
    }
    const sz = 14 + Math.random() * 30;
    blips.push({
      x: bx, y: by,
      hw: sz * (0.8 + Math.random() * 0.7),
      hh: sz * (0.8 + Math.random() * 0.7),
      vx: (Math.random() - 0.5) * 14,
      vy: (Math.random() - 0.5) * 14,
      label: BLIP_LABELS[(Math.random() * BLIP_LABELS.length) | 0],
      score: 0.16 + Math.random() * 0.28,
      age: 0,
      ttl: 2.5 + Math.random() * 3.5,
    });
  }

  /** Acquire/release the shared detection pipeline to match the config. */
  function syncDetector() {
    const want = detectorWanted();
    if (want && !detectorHeld) {
      buildHud();
      detectorHeld = true;
      acquireDetector(detectorSource);
    } else if (!want && detectorHeld) {
      detectorHeld = false;
      releaseDetector(detectorSource);
      for (const s of detSlots) { s.active = false; s.alpha = 0; s.lock = 0; }
      blips.length = 0;
    }
    if (hudCanvas) hudCanvas.style.display = want ? 'block' : 'none';
  }

  const hudRgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

  /** Fold fresh detections into the slot tracker + paint the scanner HUD.
   *  Coordinates are stage-relative CSS px throughout (the HUD canvas sits
   *  exactly over the stage rect). Detections arrive normalized on the
   *  scene composite, which spans the stage — a straight scale maps them. */
  function renderHud(audio, dt, time) {
    const stage = lastStage.width > 0 ? lastStage
      : (getStageRect?.() || { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight });
    hudCanvas.style.left   = `${stage.left}px`;
    hudCanvas.style.top    = `${stage.top}px`;
    hudCanvas.style.width  = `${stage.width}px`;
    hudCanvas.style.height = `${stage.height}px`;
    const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
    const bw = Math.max(1, Math.round(stage.width * dpr));
    const bh = Math.max(1, Math.round(stage.height * dpr));
    if (hudCanvas.width !== bw || hudCanvas.height !== bh) {
      hudCanvas.width = bw; hudCanvas.height = bh;
    }

    const cx = cssRect.x + cssRect.w / 2;
    const cy = cssRect.y + cssRect.h / 2;
    const minSide = Math.min(stage.width, stage.height);
    // The slider maps directly to stage size — no mark-size floor, so a
    // small radius stays genuinely small even under a large mark.
    const scanR = Math.max(30, cfg.scanRadius * minSide * 0.5);

    // ── Fold targets into slots (EMA + linger, never snap) ──
    // Shared by real detections and speculative blips; matches by label +
    // proximity, claims a free slot otherwise, and `claimed === time`
    // blocks two targets folding into one slot within a single pass.
    const k = 1 - Math.exp(-dt * 9);
    const foldTarget = (px, py, hx, hy, label, score) => {
      let best = -1, bestD = (minSide * 0.25) * (minSide * 0.25);
      for (let i = 0; i < MAX_DET; i++) {
        const s = detSlots[i];
        if (!s.active || s.label !== label || s.claimed === time) continue;
        const mx = s.cx - px, my = s.cy - py;
        const md = mx * mx + my * my;
        if (md < bestD) { bestD = md; best = i; }
      }
      if (best < 0) {
        for (let i = 0; i < MAX_DET; i++) {
          if (!detSlots[i].active) { best = i; break; }
        }
        if (best < 0) return false;
        const s = detSlots[best];
        s.active = true;
        s.cx = px; s.cy = py; s.hx = hx; s.hy = hy;
        s.lock = 0; s.alpha = 0; s.score = -1; s.text = '';
        s.seed = Math.random();
      }
      const s = detSlots[best];
      s.cx += (px - s.cx) * k; s.cy += (py - s.cy) * k;
      s.hx += (hx - s.hx) * k; s.hy += (hy - s.hy) * k;
      if (s.label !== label || Math.abs(score - s.score) > 0.05) {
        s.score = score;
        s.text = `${label} :: ${score.toFixed(2)}`;
      }
      s.label = label;
      s.lastSeen = time;
      s.claimed = time;
      return true;
    };

    // Real detections first — they own the slots.
    let realCount = 0;
    const dets = getDetections();
    const r2 = scanR * scanR;
    for (let d = 0; d < dets.length; d++) {
      const det = dets[d];
      const px = det.cx * stage.width;
      const py = det.cy * stage.height;
      const bw2 = det.hw * stage.width;
      const bh2 = det.hh * stage.height;
      // Region gate — the box must sit MOSTLY inside the scan circle:
      // ≥ ~45% of its area, estimated on a 5×5 point grid. Plain overlap
      // let a huge box grazing the rim get targeted; centre-inside missed
      // big objects sitting under the mark. Coverage handles both, and
      // means a whole-frame box only qualifies when the circle itself is
      // comparably huge — which is then the honest answer.
      let inside = 0;
      for (let gy = 0; gy < 5; gy++) {
        const syp = py + ((gy + 0.5) / 5 - 0.5) * 2 * bh2;
        for (let gx = 0; gx < 5; gx++) {
          const sxp = px + ((gx + 0.5) / 5 - 0.5) * 2 * bw2;
          const ddx = sxp - cx, ddy = syp - cy;
          if (ddx * ddx + ddy * ddy <= r2) inside++;
        }
      }
      if (inside < 11) continue;   // < ~44% of the box in the zone
      const hx = Math.max(12, Math.min(stage.width  * 0.45, bw2));
      const hy = Math.max(12, Math.min(stage.height * 0.45, bh2));
      if (foldTarget(px, py, hx, hy, det.label, det.score)) realCount++;
    }

    // Speculative blips fill the silence so the scanner always has
    // *something* on its plate, whatever the quale shows. Age, wander,
    // wobble the reading, cull what expires or escapes the (moving) circle.
    for (let i = blips.length - 1; i >= 0; i--) {
      const b = blips[i];
      b.age += dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.score = Math.max(0.12, Math.min(0.48, b.score + (Math.random() - 0.5) * dt * 0.25));
      const gx = b.x - cx, gy = b.y - cy;
      if (b.age > b.ttl || gx * gx + gy * gy > scanR * scanR) { blips.splice(i, 1); continue; }
      foldTarget(b.x, b.y, b.hw, b.hh, b.label, b.score);
    }
    const wantBlips = Math.max(0, 2 - realCount);
    if (blips.length < wantBlips && Math.random() < dt * 1.2) {
      spawnBlip(cx, cy, scanR, stage);
    }
    for (let i = 0; i < MAX_DET; i++) {
      const s = detSlots[i];
      if (!s.active) continue;
      if (time - s.lastSeen < 0.6) {
        s.alpha = Math.min(1, s.alpha + dt / 0.30);
        s.lock  = Math.min(1, s.lock  + dt / 0.70);
      } else {
        s.alpha -= dt / 0.55;
        if (s.alpha <= 0) { s.alpha = 0; s.lock = 0; s.active = false; }
      }
    }

    // ── Paint ──
    const ctx = hudCtx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, stage.width, stage.height);
    const pal = HUD_COLORS[cfg.palette] || HUD_COLORS.platinum;
    const op  = Math.min(1, cfg.opacity + 0.15);
    const TAU = Math.PI * 2;

    sweepAng += dt * 0.45;
    if (sweepAng > TAU * 64) sweepAng -= TAU * 64;

    // Scan circle — thin line + soft halo, brightening a touch with highs.
    const ringA = op * (0.8 + audio.bands.highs * 0.4);
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = hudRgba(pal.dim, 0.40 * ringA);
    ctx.beginPath(); ctx.arc(cx, cy, scanR, 0, TAU); ctx.stroke();
    ctx.lineWidth = 5;
    ctx.strokeStyle = hudRgba(pal.dim, 0.08 * ringA);
    ctx.beginPath(); ctx.arc(cx, cy, scanR, 0, TAU); ctx.stroke();
    // 15° ticks.
    ctx.lineWidth = 1;
    ctx.strokeStyle = hudRgba(pal.main, 0.35 * ringA);
    ctx.beginPath();
    for (let i = 0; i < 24; i++) {
      const a = i * (TAU / 24);
      const ca = Math.cos(a), sa = Math.sin(a);
      ctx.moveTo(cx + ca * (scanR - 4), cy + sa * (scanR - 4));
      ctx.lineTo(cx + ca * (scanR + 4), cy + sa * (scanR + 4));
    }
    ctx.stroke();
    // Sweep — a comet running the perimeter, with a trailing wake.
    for (let i = 0; i < 3; i++) {
      ctx.lineWidth = 2.2 - i * 0.6;
      ctx.strokeStyle = hudRgba(pal.main, (0.30 - i * 0.09) * ringA);
      ctx.beginPath();
      ctx.arc(cx, cy, scanR - 1, sweepAng - 0.20 * (i + 1), sweepAng - 0.20 * i);
      ctx.stroke();
    }

    // Targets.
    const beamA = op * (0.8 + audio.bands.mids * 0.5);
    const markR = cssRect.w * 0.5 * 0.92;
    for (let i = 0; i < MAX_DET; i++) {
      const s = detSlots[i];
      if (s.alpha < 0.01) continue;
      const a = s.alpha;
      // Beam — from just outside the mark to the target's NEAR surface
      // (centre of the box clamped to the mark): a big object overlapping a
      // small scan circle would otherwise pull the beam toward a far-away
      // centroid. A slow flowing dash over a faint solid line reads as
      // scanning light. Skipped when the mark sits inside the box.
      const tx = Math.max(s.cx - s.hx, Math.min(cx, s.cx + s.hx));
      const ty = Math.max(s.cy - s.hy, Math.min(cy, s.cy + s.hy));
      const dx = tx - cx, dy = ty - cy;
      const len = Math.max(Math.hypot(dx, dy), 1e-3);
      const ux = dx / len, uy = dy / len;
      const r0 = Math.min(markR, len);
      const r1 = Math.max(r0, len - 4);
      if (r1 > r0 + 4) {
        ctx.lineWidth = 1;
        ctx.strokeStyle = hudRgba(pal.dim, 0.18 * a * beamA);
        ctx.beginPath();
        ctx.moveTo(cx + ux * r0, cy + uy * r0);
        ctx.lineTo(cx + ux * r1, cy + uy * r1);
        ctx.stroke();
        ctx.lineWidth = 1 + s.lock * 0.8;
        ctx.strokeStyle = hudRgba(pal.main, (0.30 + 0.35 * s.lock) * a * beamA);
        ctx.setLineDash([7, 9]);
        ctx.lineDashOffset = -(time * 60 + s.seed * 16);
        ctx.beginPath();
        ctx.moveTo(cx + ux * r0, cy + uy * r0);
        ctx.lineTo(cx + ux * r1, cy + uy * r1);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Corner brackets — wide while acquiring, tightening with the lock.
      const ex = s.hx * (1 + (1 - s.lock) * 0.30);
      const ey = s.hy * (1 + (1 - s.lock) * 0.30);
      const clx = ex * 0.45, cly = ey * 0.45;
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = hudRgba(pal.main, (0.40 + 0.45 * s.lock) * a * op);
      ctx.beginPath();
      ctx.moveTo(s.cx - ex, s.cy - ey + cly); ctx.lineTo(s.cx - ex, s.cy - ey); ctx.lineTo(s.cx - ex + clx, s.cy - ey);
      ctx.moveTo(s.cx + ex - clx, s.cy - ey); ctx.lineTo(s.cx + ex, s.cy - ey); ctx.lineTo(s.cx + ex, s.cy - ey + cly);
      ctx.moveTo(s.cx + ex, s.cy + ey - cly); ctx.lineTo(s.cx + ex, s.cy + ey); ctx.lineTo(s.cx + ex - clx, s.cy + ey);
      ctx.moveTo(s.cx - ex + clx, s.cy + ey); ctx.lineTo(s.cx - ex, s.cy + ey); ctx.lineTo(s.cx - ex, s.cy + ey - cly);
      ctx.stroke();

      // Lock diamond at the target centre — breathes gently.
      const dr = (4 + 1.6 * Math.sin(time * 2.2 + s.seed * 6.28)) * (0.5 + s.lock * 0.5);
      ctx.strokeStyle = hudRgba(pal.main, (0.35 + 0.45 * s.lock) * a * op);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(s.cx, s.cy - dr); ctx.lineTo(s.cx + dr, s.cy);
      ctx.lineTo(s.cx, s.cy + dr); ctx.lineTo(s.cx - dr, s.cy);
      ctx.closePath();
      ctx.stroke();

      // Label — lowercase telemetry above the top-left corner.
      if (s.text) {
        ctx.font = '600 12px ui-monospace, "JetBrains Mono", Menlo, Consolas, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = hudRgba(pal.main, (0.55 + 0.35 * s.lock) * a * op);
        ctx.fillText(s.text, s.cx - ex, s.cy - ey - 5);
      }
    }
  }

  function build() {
    if (built || buildFailed) return built;
    canvas = document.createElement('canvas');
    canvas.id = 'qualia-logo-mark';
    // Above the scene stack + glitch post + pose overlays (z:3) and the
    // Strudel scope (z:5); below the camera preview (z:10) and all UI.
    // Screen blend = dark pixels vanish, the mark reads as emitted light.
    canvas.style.cssText =
      'position:fixed;z-index:7;mix-blend-mode:screen;pointer-events:auto;' +
      'cursor:grab;touch-action:none;display:none;';
    canvas.title = 'void* mark — drag to place';
    parent.appendChild(canvas);
    try {
      // preserveDrawingBuffer so the recorder composite can drawImage from
      // this canvas outside our render call.
      gl = canvas.getContext('webgl2', {
        alpha: false, antialias: false, preserveDrawingBuffer: true,
        powerPreference: 'low-power',
      });
      if (!gl) throw new Error('webgl2 unavailable');
      prog = compileProgram(gl, FULLSCREEN_VERT, FRAG);
      vao  = makeFullscreenTri(gl);
      U    = makeUniformGetter(gl, prog);
      logoTex = bakeTextTex(gl, 'void ', 1024, 256, 168);
      starTex = bakeTextTex(gl, '*',     256, 256, 240, true);
      specTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, specTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, SPEC_BINS, 1, 0, gl.RED, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindTexture(gl.TEXTURE_2D, null);
      // 1×1 black placeholder so uCaptionTex always has a complete texture
      // bound even before (or without) a caption bake.
      captionTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, captionTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([0]));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindTexture(gl.TEXTURE_2D, null);
    } catch (e) {
      console.warn('[qualia] logo mark unavailable:', e);
      buildFailed = true;
      canvas.remove();
      canvas = null; gl = null;
      return false;
    }
    wireDrag();
    built = true;
    // Restored configs may already carry an image / caption — bake on the
    // first frame after build.
    imageDirty = !!cfg.image;
    captionDirty = !!cfg.caption.trim();
    return true;
  }

  /** Caption split into display lines. Both a typed "\n" escape and a "|"
   *  break lines (the card field is a single-line input). Max 3 lines. */
  function captionLines() {
    return cfg.caption.replace(/\\n/g, '\n').split(/[\n|]/)
      .map(s => s.trim()).filter(Boolean).slice(0, CAPTION_MAX_LINES);
  }

  /** vUv height of the caption band for the current text (0 = none). */
  let captionBandH = 0;

  // ── Caption bake — text + its glow rendered once into a texture; the
  // shader only modulates brightness per frame. Font auto-shrinks so the
  // longest line fits; lines stack top-to-bottom.
  function bakeCaption() {
    const lines = captionLines();
    captionBandH = CAPTION_LINE_H * lines.length;
    if (!lines.length) {
      gl.bindTexture(gl.TEXTURE_2D, captionTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([0]));
      gl.bindTexture(gl.TEXTURE_2D, null);
      return;
    }
    const W = 2048, LINE_PX = 192, H = LINE_PX * lines.length;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    const font = (px) => `600 ${px}px "JetBrains Mono", "Cascadia Code", "Fira Code", "Source Code Pro", "Ubuntu Mono", "Menlo", "Consolas", monospace`;
    let fs = 150;
    ctx.font = font(fs);
    const wMax = Math.max(...lines.map(t => ctx.measureText(t).width));
    if (wMax > W * 0.92) { fs = Math.max(28, Math.floor(fs * (W * 0.92) / wMax)); ctx.font = font(fs); }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff';
    // Bake the glow into the texture: two soft shadow passes, then crisp ink.
    for (let i = 0; i < lines.length; i++) {
      const y = (i + 0.5) * LINE_PX;
      ctx.shadowColor = '#fff';
      ctx.shadowBlur = 26;
      ctx.fillText(lines[i], W / 2, y);
      ctx.shadowBlur = 12;
      ctx.fillText(lines[i], W / 2, y);
      ctx.shadowBlur = 0;
      ctx.fillText(lines[i], W / 2, y);
    }
    gl.bindTexture(gl.TEXTURE_2D, captionTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  // ── Custom logo image — replaces the void* glyph on the curved face.
  // The art is re-inked WHITE (alpha × luminance, auto-inverting dark-ink-
  // on-light images detected from the border) so any logo gets the same
  // extruded-light treatment as the void* type. CORS-tainted URLs fail
  // safely back to void* with a console warning.
  function loadCustomImage(url) {
    if (!url) {
      if (customTex) { gl.deleteTexture(customTex); customTex = null; }
      customAspect = 0;
      return;
    }
    const img = new Image();
    if (!/^data:/.test(url)) img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (url !== cfg.image || !built) return;   // stale load
      bakeCustomTex(img);
    };
    img.onerror = () => {
      if (url === cfg.image) console.warn('[qualia] logo mark: image failed to load:', url.slice(0, 120));
    };
    img.src = url;
  }
  function bakeCustomTex(img) {
    const maxW = 1024, maxH = 512;
    let w = img.naturalWidth || 1, h = img.naturalHeight || 1;
    const sc = Math.min(maxW / w, maxH / h, 1);
    w = Math.max(1, Math.round(w * sc));
    h = Math.max(1, Math.round(h * sc));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    let d;
    try { d = ctx.getImageData(0, 0, w, h); }
    catch (e) { console.warn('[qualia] logo mark: image is CORS-tainted, keeping void*:', e?.message || e); return; }
    const px = d.data;
    // Border sample decides ink polarity: an opaque, light border means a
    // dark-ink-on-light logo → invert so the art (not the paper) is the ink.
    let borderLum = 0, borderA = 0, n = 0;
    const step = Math.max(1, w >> 5);
    for (let x = 0; x < w; x += step) {
      for (const y of [0, h - 1]) {
        const i = (y * w + x) * 4;
        borderLum += Math.max(px[i], px[i + 1], px[i + 2]);
        borderA   += px[i + 3];
        n++;
      }
    }
    const invert = (borderA / n > 250) && (borderLum / n > 128);
    for (let i = 0; i < px.length; i += 4) {
      const lum = Math.max(px[i], px[i + 1], px[i + 2]) / 255;
      const a   = px[i + 3] / 255;
      const ink = Math.max(0, Math.min(1, a * (invert ? 1 - lum : lum)));
      const v = (ink * 255) | 0;
      px[i] = px[i + 1] = px[i + 2] = v;
      px[i + 3] = 255;
    }
    ctx.putImageData(d, 0, 0);
    if (!customTex) {
      customTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, customTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, customTex);
    }
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.bindTexture(gl.TEXTURE_2D, null);
    customAspect = h / w;
  }

  function markSize() {
    const stage = getStageRect?.() || { width: window.innerWidth, height: window.innerHeight };
    const s = cfg.position === 'center' ? cfg.centerSize : cfg.size;
    // Never larger than the stage's short side (minus margins).
    return Math.max(64, Math.min(s, Math.min(stage.width, stage.height) - MARGIN * 2));
  }

  /** Re-anchor the canvas within the stage rect; resize backing if needed. */
  function layout(force = false) {
    if (!canvas) return;
    const stage = getStageRect?.() || { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    if (burst) { layoutBurst(stage); return; }
    const drifting = driftActive() && driftInit;
    const posKey = drifting
      ? `drift|${driftX.toFixed(4)}|${driftY.toFixed(4)}|${cfg.size}|${cfg.centerSize}`
      : `${cfg.position}|${cfg.x.toFixed(4)}|${cfg.y.toFixed(4)}|${cfg.size}|${cfg.centerSize}`;
    if (!force &&
        stage.left === lastStage.left && stage.top === lastStage.top &&
        stage.width === lastStage.width && stage.height === lastStage.height &&
        posKey === lastPosKey) return;
    lastStage = { left: stage.left, top: stage.top, width: stage.width, height: stage.height };
    lastPosKey = posKey;

    const s = markSize();
    let x, y;   // stage-relative CSS px of the top-left corner
    if (drifting) {
      x = driftX * stage.width - s / 2;
      y = driftY * stage.height - s / 2;
    } else switch (cfg.position) {
      case 'tl':     x = MARGIN; y = MARGIN; break;
      case 'tr':     x = stage.width - s - MARGIN; y = MARGIN; break;
      case 'bl':     x = MARGIN; y = stage.height - s - MARGIN; break;
      case 'center': x = (stage.width - s) / 2; y = (stage.height - s) / 2; break;
      case 'custom':
        x = cfg.x * stage.width - s / 2;
        y = cfg.y * stage.height - s / 2;
        break;
      case 'br':
      default:       x = stage.width - s - MARGIN; y = stage.height - s - MARGIN; break;
    }
    x = Math.max(0, Math.min(stage.width  - s, x));
    y = Math.max(0, Math.min(stage.height - s, y));
    cssRect = { x, y, w: s, h: s };
    canvas.style.left   = `${stage.left + x}px`;
    canvas.style.top    = `${stage.top + y}px`;
    canvas.style.width  = `${s}px`;
    canvas.style.height = `${s}px`;

    const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
    const bpx = Math.min(Math.round(s * dpr), BACKING_CAP);
    if (canvas.width !== bpx || canvas.height !== bpx) {
      canvas.width = bpx; canvas.height = bpx;
    }
  }

  // Burst placement: the backing buffer stays at the full mark size (no GL
  // realloc per frame); only the CSS box shrinks, so the pop-in scale is a
  // free compositor resample. lastPosKey is cleared so the normal layout
  // re-anchors the moment the burst ends.
  function layoutBurst(stage) {
    const s = markSize();
    const b = burst;
    const t = Math.max(0, Math.min(1, (performance.now() - b.t0) / b.ms));
    const easeOut = 1 - Math.pow(1 - t, 3);
    // Pop: 0.25 → ~1.06 → 1 over the first 30 %, a small overshoot so it
    // reads as springing out of the hand rather than fading in.
    const u = Math.min(1, t / 0.3);
    const pop = 0.25 + 0.75 * (1 + 2.2 * Math.pow(u - 1, 3) + 1.2 * Math.pow(u - 1, 2));
    b.k = Math.max(0.2, pop);
    // Fade: in over the first 8 %, out over the last 30 % (into uOpacity).
    b.fade = Math.min(1, t / 0.08) * Math.min(1, (1 - t) / 0.3);
    const cw = s * b.k;
    const cx = b.x + b.dx * b.travel * easeOut;
    const cy = b.y + b.dy * b.travel * easeOut;
    // Kept on stage (the whole box, so the glow never clips at an edge).
    const x = Math.max(0, Math.min(stage.width  - cw, cx - cw / 2));
    const y = Math.max(0, Math.min(stage.height - cw, cy - cw / 2));
    cssRect = { x, y, w: cw, h: cw };
    canvas.style.left   = `${stage.left + x}px`;
    canvas.style.top    = `${stage.top + y}px`;
    canvas.style.width  = `${cw}px`;
    canvas.style.height = `${cw}px`;
    lastPosKey = '';
    const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
    const bpx = Math.min(Math.round(s * dpr), BACKING_CAP);
    if (canvas.width !== bpx || canvas.height !== bpx) { canvas.width = bpx; canvas.height = bpx; }
  }

  /**
   * Pop the mark out at a point and send it gliding along a heading — the
   * horns 🤘 reaction (page-init.js) launches it from the throwing hand,
   * heading away from the forearm. Overrides placement + drift; after `ms`
   * it holds its last, faded-out frame until the page hides the mark
   * (setEnabled(false)) or cancelPop() sends it home.
   * @param {{x:number, y:number, dx?:number, dy?:number, ms?:number, travel?:number}} o
   *   x, y   origin, stage-relative CSS px
   *   dx, dy heading (normalised here; 0,0 → straight up)
   *   ms     flight length (default 3000)
   *   travel distance covered, CSS px (default 0.9 × the mark size)
   */
  function popAt(o) {
    if (!o || !Number.isFinite(o.x) || !Number.isFinite(o.y)) return;
    let dx = Number(o.dx) || 0, dy = Number(o.dy) || 0;
    const n = Math.hypot(dx, dy);
    if (n < 1e-6) { dx = 0; dy = -1; } else { dx /= n; dy /= n; }
    const ms = Math.max(200, Number(o.ms) || 3000);
    const travel = Number.isFinite(o.travel) ? Math.max(0, o.travel) : markSize() * 0.9;
    burst = { x: o.x, y: o.y, dx, dy, travel, t0: performance.now(), ms, k: 0.25, fade: 0 };
    if (enabled) layout(true);
  }

  // ── Drag-to-place ─────────────────────────────────────────────────────────
  // Any placement can be dragged; past the slop threshold the mark follows
  // the pointer and the position becomes 'custom' (persisted on release).
  function wireDrag() {
    let startX = 0, startY = 0, startCX = 0, startCY = 0, moved = false;
    canvas.addEventListener('pointerdown', (ev) => {
      if (!enabled) return;
      dragging = true; moved = false;
      startX = ev.clientX; startY = ev.clientY;
      startCX = cssRect.x + cssRect.w / 2;
      startCY = cssRect.y + cssRect.h / 2;
      canvas.setPointerCapture(ev.pointerId);
      canvas.style.cursor = 'grabbing';
      ev.preventDefault();
    });
    canvas.addEventListener('pointermove', (ev) => {
      if (!dragging) return;
      const dx = ev.clientX - startX, dy = ev.clientY - startY;
      if (!moved && dx * dx + dy * dy < DRAG_SLOP * DRAG_SLOP) return;
      moved = true;
      const stage = getStageRect?.() || { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
      if (driftActive()) {
        // While drifting a drag just re-seeds the wander point — the anchor
        // position is untouched, so toggling drift off returns the mark home.
        driftX = clamp01((startCX + dx) / Math.max(1, stage.width));
        driftY = clamp01((startCY + dy) / Math.max(1, stage.height));
      } else {
        cfg.position = 'custom';
        cfg.x = clamp01((startCX + dx) / Math.max(1, stage.width));
        cfg.y = clamp01((startCY + dy) / Math.max(1, stage.height));
      }
      layout();
    });
    const end = (ev) => {
      if (!dragging) return;
      dragging = false;
      canvas.style.cursor = 'grab';
      try { canvas.releasePointerCapture(ev.pointerId); } catch {}
      if (moved) onConfigChange?.();
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  }

  // ── Spectrum sampling ─────────────────────────────────────────────────────
  function rebuildSpecMap(fftLen) {
    specMap = new Uint16Array(SPEC_BINS + 1);
    // Slightly-log curve over the lower ~55% of the FFT — where the music
    // lives — so the ring spreads bass/mids/highs evenly around the arc.
    const top = Math.max(SPEC_BINS + 1, Math.floor(fftLen * 0.55));
    for (let i = 0; i <= SPEC_BINS; i++) {
      specMap[i] = Math.min(fftLen - 1, Math.round(Math.pow(i / SPEC_BINS, 1.55) * top));
    }
    specMapLen = fftLen;
  }
  function updateSpectrum(spectrum, dt) {
    const fall = Math.exp(-dt / 0.12);   // ~120ms release
    if (spectrum && spectrum.length) {
      if (specMapLen !== spectrum.length) rebuildSpecMap(spectrum.length);
      for (let i = 0; i < SPEC_BINS; i++) {
        let m = 0;
        for (let j = specMap[i]; j <= specMap[i + 1]; j++) {
          const v = spectrum[j];
          if (v > m) m = v;
        }
        const v = m / 255;
        specSmooth[i] = v > specSmooth[i] ? v : specSmooth[i] * fall;
        specBytes[i] = (specSmooth[i] * 255) | 0;
      }
    } else {
      // Audio off — decay to silence so a stale ring never lingers.
      for (let i = 0; i < SPEC_BINS; i++) {
        specSmooth[i] *= fall;
        specBytes[i] = (specSmooth[i] * 255) | 0;
      }
    }
    gl.bindTexture(gl.TEXTURE_2D, specTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SPEC_BINS, 1, gl.RED, gl.UNSIGNED_BYTE, specBytes);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  /** Advance + render one frame. Driven from core.onFrame; no-op when off. */
  function frame(field) {
    if (!enabled || suppressed || !built) return;
    // Deferred bakes — config may change while disabled or before build.
    if (imageDirty)   { imageDirty = false;   loadCustomImage(cfg.image); }
    if (captionDirty) { captionDirty = false; bakeCaption(); }

    const dt   = Math.min(field?.dt ?? 0.016, 0.05);
    const time = field?.time ?? 0;
    const audio = scaleAudio(field.audio, cfg.reactivity);
    const flowSpeed = FLOW_BASE * Math.max(0, cfg.flow);

    // ── DVD drift — advance the wander before layout so this frame paints
    // at the new spot. Speed is stage-widths/sec on BOTH axes (constant
    // pixel velocity, like the original screensaver), bouncing with the
    // mark's own half-size as the margin. Paused mid-drag.
    // A finished flight holds its last (fully faded) frame rather than
    // snapping home: the page hides the mark on the same beat, and a frame
    // of the full-bright mark at its corner in between would read as a glitch.
    // setEnabled(false) / cancelPop() end it.
    if (driftActive() && !dragging && !burst) {
      const stage = getStageRect?.() || { width: window.innerWidth, height: window.innerHeight };
      if (!driftInit) {
        driftInit = true;
        // Seed from wherever the mark currently sits + a diagonal heading.
        driftX = clamp01((cssRect.x + cssRect.w / 2) / Math.max(1, stage.width));
        driftY = clamp01((cssRect.y + cssRect.h / 2) / Math.max(1, stage.height));
        const a = 0.4 + Math.random() * 0.75;
        driftVX = Math.cos(a) * (Math.random() < 0.5 ? -1 : 1);
        driftVY = Math.sin(a) * (Math.random() < 0.5 ? -1 : 1);
      }
      const sw = Math.max(1, stage.width), sh = Math.max(1, stage.height);
      const s = markSize();
      const minX = Math.min(0.5, (s / 2 + 2) / sw), maxX = Math.max(0.5, 1 - minX);
      const minY = Math.min(0.5, (s / 2 + 2) / sh), maxY = Math.max(0.5, 1 - minY);
      const pxStep = cfg.driftSpeed * sw * dt;
      driftX += driftVX * pxStep / sw;
      driftY += driftVY * pxStep / sh;
      if (driftX > maxX) { driftX = maxX; driftVX = -Math.abs(driftVX); driftJitter(); }
      if (driftX < minX) { driftX = minX; driftVX =  Math.abs(driftVX); driftJitter(); }
      if (driftY > maxY) { driftY = maxY; driftVY = -Math.abs(driftVY); driftJitter(); }
      if (driftY < minY) { driftY = minY; driftVY =  Math.abs(driftVY); driftJitter(); }
    }

    layout();   // cheap compare; catches split/fullscreen/resize + drift moves
    syncDetector();
    if (detectorHeld) renderHud(audio, dt, time);
    if (canvas.width <= 0) return;

    // Ring rotations + electron advance — beat boosts electron speed.
    const beatBoost = 1.0 + audio.beat.pulse * 4.0 + audio.bands.bass * 0.6;
    const audioPull = (audio.bands.bass - 0.40) * 0.05 + audio.beat.pulse * 0.025;
    for (let i = 0; i < NUM_RINGS; i++) {
      const base = ringBases[i];
      const pre  = ringPrecess[i];
      const off  = ringPhaseOff[i];
      const ax = pre[0] * time + off;
      const ay = pre[1] * time + off * 0.7;
      const az = pre[2] * time + off * 0.3;
      rotateXYZ(tmpVec, base.u0[0], base.u0[1], base.u0[2], ax, ay, az);
      ringU[i * 3]     = tmpVec[0];
      ringU[i * 3 + 1] = tmpVec[1];
      ringU[i * 3 + 2] = tmpVec[2];
      rotateXYZ(tmpVec, base.v0[0], base.v0[1], base.v0[2], ax, ay, az);
      ringV[i * 3]     = tmpVec[0];
      ringV[i * 3 + 1] = tmpVec[1];
      ringV[i * 3 + 2] = tmpVec[2];

      const slow = 0.025 * Math.sin(time * 0.10 + i * 1.7);
      const targetMult = base.radiusMult * (1.0 + audioPull + slow);
      const k = Math.min(1, dt * 1.6);
      ringRMultDyn[i] += (targetMult - ringRMultDyn[i]) * k;
      ringRMult[i] = ringRMultDyn[i];

      ringElectronT[i] += dt * base.electronSpeed * beatBoost * (0.6 + cfg.flow * 0.4);
      ringT[i] = ringElectronT[i];
    }

    // Slow * rotation, snare-reshuffled rays — same behavior as the quale.
    starRot += dt * (0.18 + audio.rms * 0.5) * Math.max(0.25, cfg.flow);
    if (starRot > Math.PI * 200) starRot -= Math.PI * 200;
    if (audio.mids.active && !prevMidsActive) {
      for (let i = 0; i < NUM_RAYS; i++) rayAngles[i] = (Math.random() * 2 - 1) * Math.PI;
    }
    prevMidsActive = audio.mids.active;
    for (let i = 0; i < NUM_RAYS; i++) rayAngles[i] += dt * rayDrift[i];

    if (cfg.spectrum > 0.001) updateSpectrum(audio.spectrum, dt);

    // Glyph geometry (static — tracks the param radius, not the breath).
    // A custom image reshapes the sphere band to its own aspect and drops
    // the spinning * (that's part of the void* type, not the user's brand).
    const sphereR = Math.max(VOID_RADIUS * 2.10, 0.30);
    const logoHalfPX = Math.min(0.55, sphereR * 0.94);
    let   logoHalfPY = Math.min(0.16, sphereR * 0.30);
    if (customTex) {
      logoHalfPY = Math.max(0.06, Math.min(0.30, logoHalfPX * customAspect));
    }
    const logoHalfAngX = Math.asin(logoHalfPX / sphereR);
    const starAngX = 0.40 * logoHalfAngX;
    const starCenterX = sphereR * Math.sin(starAngX);
    const starHalf = customTex ? 0 : 0.55 * Math.min(0.16, sphereR * 0.30);

    // ── Draw ──
    const W = canvas.width, H = canvas.height;
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(prog);
    gl.bindVertexArray(vao);

    gl.uniform2f(U('uResolution'),      W, H);
    gl.uniform1f(U('uTime'),            time);
    gl.uniform1f(U('uVoidRadius'),      VOID_RADIUS);
    gl.uniform1f(U('uEnergyThickness'), ENERGY_THICKNESS);
    gl.uniform1f(U('uSwirlIntensity'),  SWIRL);
    gl.uniform1f(U('uFlowSpeed'),       flowSpeed);
    gl.uniform1f(U('uOrbitAmount'),     ORBIT);
    gl.uniform1i(U('uPalette'),         Math.max(0, PALETTES.indexOf(cfg.palette)));
    gl.uniform1f(U('uGlowAmt'),         cfg.glow);
    gl.uniform1f(U('uOpacity'),         cfg.opacity * (burst ? burst.fade : 1));
    gl.uniform1f(U('uSpectrumAmt'),     cfg.spectrum);
    gl.uniform2f(U('uCaption'),         CAPTION_Y0, captionBandH);
    gl.uniform2f(U('uLogoHalf'),        logoHalfPX, logoHalfPY);

    gl.uniform3fv(U('uRingU[0]'),     ringU);
    gl.uniform3fv(U('uRingV[0]'),     ringV);
    gl.uniform1fv(U('uRingRMult[0]'), ringRMult);
    gl.uniform1fv(U('uRingT[0]'),     ringT);
    gl.uniform1fv(U('uRayAngles[0]'), rayAngles);

    gl.uniform1f(U('uStarRotC'),    Math.cos(starRot));
    gl.uniform1f(U('uStarRotS'),    Math.sin(starRot));
    gl.uniform1f(U('uStarCenterX'), starCenterX);
    gl.uniform2f(U('uStarHalfP'),   starHalf, starHalf);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, customTex || logoTex);
    gl.uniform1i(U('uLogoTex'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, starTex);
    gl.uniform1i(U('uStarTex'), 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, specTex);
    gl.uniform1i(U('uSpecTex'), 2);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, captionTex);
    gl.uniform1i(U('uCaptionTex'), 3);

    uploadAudioUniforms(gl, U, audio);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  function syncDisplay() {
    if (canvas) canvas.style.display = (enabled && !suppressed) ? 'block' : 'none';
  }

  function setEnabled(on) {
    on = !!on;
    if (!on) burst = null;        // a pop-out never outlives the mark
    if (on === enabled) return;
    if (on && !build()) return;   // GL unavailable → stay off
    enabled = on;
    syncDisplay();
    if (enabled) layout(true);
    syncDetector();
  }

  /** Page-driven hide (e.g. while the fullscreen voidstar_logo quale is
   *  active) — orthogonal to the user's on/off, costs nothing while set. */
  function setSuppressed(v) {
    v = !!v;
    if (v === suppressed) return;
    suppressed = v;
    syncDisplay();
    syncDetector();
  }

  function setConfig(patch) {
    if (!patch || typeof patch !== 'object') return;
    if ('position'   in patch && POSITIONS.includes(patch.position)) cfg.position = patch.position;
    if ('x'          in patch) cfg.x = clamp01(patch.x);
    if ('y'          in patch) cfg.y = clamp01(patch.y);
    if ('size'       in patch) cfg.size       = Math.max(80,  Math.min(800,  Number(patch.size)       || LOGO_MARK_DEFAULTS.size));
    if ('centerSize' in patch) cfg.centerSize = Math.max(160, Math.min(1200, Number(patch.centerSize) || LOGO_MARK_DEFAULTS.centerSize));
    if ('opacity'    in patch) cfg.opacity    = Math.max(0.05, clamp01(patch.opacity));
    if ('glow'       in patch) cfg.glow       = clamp01(patch.glow);
    if ('reactivity' in patch) cfg.reactivity = Math.max(0, Math.min(2, Number(patch.reactivity) ?? 1));
    if ('spectrum'   in patch) cfg.spectrum   = clamp01(patch.spectrum);
    if ('flow'       in patch) cfg.flow       = Math.max(0, Math.min(3, Number(patch.flow) ?? 1));
    if ('palette'    in patch && PALETTES.includes(patch.palette)) cfg.palette = patch.palette;
    if ('walk'       in patch) cfg.walk = patch.walk !== false;
    if ('hideOnLogoQuale' in patch) cfg.hideOnLogoQuale = patch.hideOnLogoQuale !== false;
    if ('image' in patch && typeof patch.image === 'string' && patch.image !== cfg.image) {
      cfg.image = patch.image;
      imageDirty = true;
    }
    if ('caption' in patch && typeof patch.caption === 'string' && patch.caption !== cfg.caption) {
      cfg.caption = patch.caption;
      captionDirty = true;
    }
    if ('drift' in patch) {
      cfg.drift = !!patch.drift;
      // Off → re-seed from the anchor next time drift comes back on.
      if (!cfg.drift) driftInit = false;
    }
    if ('driftSpeed' in patch) {
      const v = Number(patch.driftSpeed);
      cfg.driftSpeed = Number.isFinite(v) ? Math.max(0, Math.min(0.08, v)) : LOGO_MARK_DEFAULTS.driftSpeed;
    }
    if ('detector' in patch) cfg.detector = !!patch.detector;
    if ('scanRadius' in patch) {
      const v = Number(patch.scanRadius);
      cfg.scanRadius = Number.isFinite(v) ? Math.max(0.1, Math.min(1.2, v)) : LOGO_MARK_DEFAULTS.scanRadius;
    }
    syncDetector();
    if (enabled) layout();
  }

  return {
    frame,
    setEnabled,
    isEnabled: () => enabled,
    setSuppressed,
    setConfig,
    getConfig: () => ({ ...cfg }),
    popAt,
    /** Cancel a pop-out flight (the mark snaps back to its anchor). */
    cancelPop: () => { if (burst) { burst = null; if (enabled) layout(true); } },
    /** Mid pop-out flight? */
    isPopping: () => !!burst,
    /** The mark canvas (null until first enable) — for cam-walk layering. */
    getCanvas: () => canvas,
    /** The scanner-HUD canvas while detector mode is live (else null) — for
     *  the recorder composite. Screen-pinned; normal alpha compositing. */
    getHudCanvas: () => (detectorHeld && hudCanvas && enabled && !suppressed ? hudCanvas : null),
    /** True when the mark should ride the cam walk (large centered mode).
     *  A drifting mark never walks — the two motions fight each other. */
    walksWithCam: () => enabled && !suppressed && !burst && cfg.position === 'center' && cfg.walk !== false && !driftActive(),
    /** Stage-relative CSS-px rect, for the recorder composite. */
    getStageRelRect: () => (enabled && built && !suppressed ? { ...cssRect } : null),
  };
}
