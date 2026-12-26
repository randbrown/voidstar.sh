// Guardian — the light. The worlds paint; this lights what they painted.
//
// A world's program leaves four pictures behind (see MAIN in ./kit.js): what
// gives off light of its own, the paint, the relief, and what the look has to
// know of each pixel. Two passes over them light both worlds of a dive alike:
//
//   shade  (half size)   how far each place is shut in, and how much of the way
//                        to the key light is blocked: what takes many looks at
//                        the relief, and is soft
//   light  (full size)   slopes, creases, paint, highlights, and what glossy
//                        things mirror: what is sharp
//
// They are passes of their own because of what the relief can tell once all of
// it is there. A pixel sees its neighbours: so a slope is taken between them and
// not over blocks of four, a form throws a shadow on whatever lies lower beside
// it, a hollow is darker than a crest, and a glossy bead mirrors the paint next
// to it.
//
// Heights are handed over in 24 bits (./kit.js packs them), so that they are as
// exact in the depth of a dive as from afar, on every GPU. In here a height is
// always relative to the pixel at hand, and in pixels.

import { FULLSCREEN_VERT } from '../../webgl.js';
import { HEAD, WORLD_VERT, DISC_VERTS } from './kit.js';
import { NM } from './material.js';

const RELIEF = /* glsl */`
uniform sampler2D uForm;   // the height, 24 bits; gloss and metal
uniform vec2 uLean;        // how far the lights have moved over, as the relief turns under them
#define KEY (vec3(-0.48, 0.62, 0.62) + vec3(uLean, 0.0))      // where the key light stands (up, to the left, before the figure)

float raw0, toPx;          // this pixel's height as it is stored; one step of that, in pixels
float mine;                // which world this pixel belongs to: 1 the one in the window, 0 the one around it
vec3  winPx;               // the window's circle, in pixels (radius 0: there is no other world in the frame)

float heightOf(vec4 t) { return dot(floor(t.rgb * 255.0 + 0.5), vec3(65536.0, 256.0, 1.0)); }
float inWindow(ivec2 p) { vec2 d = vec2(p) + 0.5 - winPx.xy; return dot(d, d) < winPx.z * winPx.z ? 1.0 : 0.0; }
// Sets out from pixel p, whose form is t: px, how many pixels a unit of its world is.
void stand(vec4 t, float world, float px) {
  raw0 = heightOf(t);
  mine = world;
  toPx = px * (4.0 / 16777215.0);
  winPx = vec3(uWin.xy * 0.5 * uRes.y + 0.5 * uRes, uRing > 0.0 ? uWin.z * 0.5 * uRes.y : 0.0);
}
// How much higher than where we stand the relief is at p, in pixels. (The other world's is no neighbour of this one's.)
float rel(ivec2 p) {
  if (winPx.z > 0.0 && inWindow(p) != mine) return 0.0;
  return (heightOf(texelFetch(uForm, clamp(p, ivec2(0), ivec2(uRes) - 1), 0)) - raw0) * toPx;
}
// The relief to the left, right, below and above of where we stand, at P. If that is the bottom of a crease no
// wider than a pixel, it is raised to the lower of the crease's two sides first: how deep the one look a pixel
// takes happens to fall is chance, and along a slanting crease it would be a row of dots.
vec4 level(ivec2 P) {
  vec4 nb = vec4(rel(P + ivec2(-1, 0)), rel(P + ivec2(1, 0)), rel(P + ivec2(0, -1)), rel(P + ivec2(0, 1)));
  float pit = max(max(min(nb.x, nb.y), min(nb.z, nb.w)), 0.0);
  raw0 += pit / toPx;
  return nb - pit;
}
`;

// Which pixel of its block of four a half-size one stands for.
const STOOD = 'ivec2(1, 0)';

const SHADE_FRAG = HEAD + RELIEF + /* glsl */`
out vec4 outColor;         // r how much of the way to the key light is blocked, g how shut in, ba which way the big form leans
uniform sampler2D uPaint;
uniform vec2 uPx;          // pixels to a unit of the world around the window, and of the one in it
void main() {
  ivec2 C = ivec2(gl_FragCoord.xy), P = min(C * 2 + ${STOOD}, ivec2(uRes) - 1);
  outColor = vec4(0.0, 0.0, 0.5, 0.5);
  if (texelFetch(uPaint, P, 0).a <= 0.0) return;
  stand(texelFetch(uForm, P, 0), 0.0, uPx.x);
  if (winPx.z > 0.0 && inWindow(P) > 0.5) stand(texelFetch(uForm, P, 0), 1.0, uPx.y);
  level(P);
  float u = uRes.y / 720.0;                                                // a 720th of the picture's height, in pixels
  // Four neighbours set out a quarter of a step apart; the light takes them together, and has four times the steps.
  float j = (float(((C.x & 1) << 1) ^ ((C.y & 1) * 3)) + 0.5) * 0.25;

  // Six looks round, near and far by turns.
  float hollow = 0.0;
  vec2 lean = vec2(0.0);
  for (int i = 0; i < 6; i++) {
    float an = (float(i) + j) * (TAU / 6.0), far = (i & 1) == 0 ? 7.0 : 18.0;
    vec2 to = vec2(cos(an), sin(an));
    float up = clamp(rel(P + ivec2(floor(to * far * u + 0.5))) / (far * u), -1.2, 1.4);
    hollow += max(up, 0.0);
    lean += to * up;
  }

  // Toward the key light, step by step: how much of the way stands above the ray.
  vec2 dir = normalize(KEY.xy);
  float rise = KEY.z / length(KEY.xy), occ = 0.0;
  for (int i = 0; i < 12; i++) {
    float x = (float(i) + j) / 12.0, s = (1.4 + 58.0 * x * x * x) * u;
    occ += ss(0.0, 1.2 * u + 0.25 * s, rel(P + ivec2(floor(dir * s + 0.5))) - s * rise);
  }
  outColor = vec4(ss(0.0, 1.0, occ / 4.6), hollow / 6.0, clamp(lean / 3.0, -1.2, 1.2) * 0.4166 + 0.5);
}
`;

const LIGHT_FRAG = HEAD + RELIEF + /* glsl */`
out vec4 outColor;
uniform sampler2D uGlow;   // what gives off light, and the background; alpha: the figure's coverage
uniform sampler2D uPaint;  // the paint (its square root, halved), and how much of the pixel it is
uniform sampler2D uWear;   // the pillow's edge; film; the bead's own number; how far it twinkles, how thin it is
uniform sampler2D uShade;  // the pass before this one
uniform float uSky;        // the hour of the sky this world stands under (see skyCols)

vec3 paintAt(ivec2 p) {
  vec4 t = texelFetch(uPaint, clamp(p, ivec2(0), ivec2(uRes) - 1), 0);
  return t.rgb * t.rgb * 2.0 * t.a;
}
// A light with an outline: a softbox at the direction c, as wide and high as b, seen in the mirror direction r
// (soft: how far its outline is blurred by the surface).
float softbox(vec3 r, vec3 c, vec2 b, float soft) {
  vec3 ex = normalize(cross(vec3(0.0, 1.0, 0.0), c)), ey = cross(c, ex);
  vec2 d = abs(vec2(dot(r, ex), dot(r, ey))) - b;
  float s = max(d.x, d.y) + 0.35 * min(b.x, b.y) * smoothstep(-b.x, 0.0, d.x) * smoothstep(-b.y, 0.0, d.y);
  return (1.0 - smoothstep(-soft, soft, s)) * step(0.0, dot(r, c)) * min(1.0, 2.0 * b.x / (b.x + soft)) * min(1.0, 2.0 * b.y / (b.y + soft));
}

vec3 light(ivec2 P, vec4 paint) {
  vec4 form = texelFetch(uForm, P, 0), wear = texelFetch(uWear, P, 0);
  stand(form, step(0.5, uRole), 0.5 * uRes.y * uCam.z);
  float u = uRes.y / 720.0;                                                // a 720th of the picture's height, in pixels
  float gm = floor(form.a * 255.0 + 0.5);
  float gloss = floor(gm / 8.0) / 31.0, metal = mod(gm, 8.0) / 7.0;
  float edgeTag = wear.r, film = wear.g, own = wear.b;
  float tt = floor(wear.a * 255.0 + 0.5), twinkle = floor(tt / 16.0) / 15.0, thin = mod(tt, 16.0) / 15.0;

  vec3 skyTop, skyLow;
  skyCols(mix(uSky, 3.0, uVoid), skyTop, skyLow);

  // ── the slope ──
  // Taken to either side. Where the two agree it is their mean; where one of
  // them falls off a form's edge it is the other's, so a surface keeps its own
  // slope up to the very last pixel of it.
  vec4 nb = level(P);
  vec2 d1 = -nb.xz, d2 = nb.yw;
  vec2 w1 = 1.0 / (0.10 + d1 * d1), w2 = 1.0 / (0.10 + d2 * d2);
  vec2 g = (d1 * w1 + d2 * w2) / (w1 + w2);
  vec3 n = normalize(vec3(-g, 1.0));
  vec2 bend = min(abs(d2 - d1), 2.0);                                      // how fast the slope turns here: a highlight on a small bead is a blurred one
  float turnIn = 0.5 * (bend.x + bend.y);

  // ── what stands round it ──
  // Close by, a crease or a crest…
  int a = max(int(2.5 * u + 0.5), 1);
  vec4 dg = clamp(vec4(rel(P + ivec2(-a, a)), rel(P + ivec2(a, a)), rel(P + ivec2(-a, -a)), rel(P + ivec2(a, -a))) / (float(a) * 1.414), -1.0, 1.0);
  float crease = dot(dg, vec4(0.25));
  // …the bottom of a groove, where both sides of it rise (told over several pixels, or a slanting groove would be a row of dots)
  float groove = 1.0 / (1.0 + 1.5 * (max(min(dg.x, dg.w), 0.0) + max(min(dg.y, dg.z), 0.0)));
  // …and what the pass before found further out: the four places of it nearest by, those on our own level first
  vec4 shade = vec4(0.0);
  float all = 0.0;
  ivec2 C = (P - ${STOOD}) >> 1, most = textureSize(uShade, 0) - 1;
  for (int i = 0; i < 4; i++) {
    ivec2 c = clamp(C + ivec2(i & 1, i >> 1), ivec2(0), most);
    float w = 1.0 / (0.25 * u + abs(rel(c * 2 + ${STOOD})));
    shade += texelFetch(uShade, c, 0) * w;
    all += w;
  }
  shade /= all;
  vec2 lean = (shade.ba - 0.5) * 2.4;
  float open = exp(-(1.1 + 0.9 * L_DEPTH) * (max(crease, 0.0) * 0.55 + shade.g * 0.95)) * groove;
  float crest = 1.0 + 0.22 * clamp(-crease, 0.0, 1.0);
  vec3 Lk = normalize(KEY);
  vec2 dir = normalize(Lk.xy);
  float sun = (1.0 - (0.66 + 0.18 * L_DEPTH) * shade.r) * groove;

  // ── the paint, as the look has it ──
  float dif = dot(n, Lk) * 0.5 + 0.5;
  dif *= dif;
  vec3 Hh = normalize(Lk + vec3(0.0, 0.0, 1.0));
  float ndh = max(dot(n, Hh), 0.0);
  float fz = clamp(1.0 - n.z, 0.0, 1.0);
  float fres = fz * fz * fz;
  vec3 ground = vec3(0.86, 0.60, 0.33) * mix(vec3(1.0), skyLow * 1.15, 0.35) * (1.0 - 0.7 * uVoid);
  vec3 amb = mix(ground, mix(skyLow, skyTop, 0.5) + 0.30, n.y * 0.5 + 0.5);
  amb = mix(amb, vec3(dot(amb, vec3(0.333))), 0.35) + 0.12;                // never so coloured it muddies the paint
  vec3 key = mix(vec3(1.0, 0.96, 0.88), skyLow, 0.15) * 1.15;

  vec3 base = paint.rgb * paint.rgb * 2.0;
  float peak = max(max(base.r, base.g), max(base.b, 0.05));
  vec3 tube = base / peak;                                                 // at full strength, whatever shade it sits in
  vec3 hi = key;                                                           // the highlight's colour
  float shine = 1.0;                                                       // …and its strength
  vec3 sheen = vec3(0.0);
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

  // ── lit ──
  vec3 lit = base * (amb * 0.66 * open + key * dif * sun * 1.02) * crest * (1.0 - 0.72 * metal);
  // depth: the big forms shade themselves, as their beads already do
  if (L_DEPTH > 0.0) {
    vec3 nf = normalize(vec3(-lean, 1.0));
    float big = dot(nf, Lk) * 0.5 + 0.5;                                   // (0.81 on a flat one)
    lit *= mix(1.0, clamp(0.30 + 0.92 * big, 0.45, 1.30), 0.60 * L_DEPTH);
  }
  // the shade keeps its colour: light goes into the paint and comes out again on the far side
  float far = max(-dot(normalize(n.xy + 1e-5), dir), 0.0);
  lit += base * (base + 0.10) * vec3(1.0, 0.55, 0.62) * open * ((1.0 - dif) * 0.24 + gloss * gloss * far * far * ss(0.10, 0.62, fz) * ss(1.0, 0.72, fz) * 1.15) * (1.0 - metal);

  // ── neon ──
  // The body goes dark and every pillow keeps a line of light in its own
  // paint, the purest shade of it, along its edge (and, fainter, wherever the
  // relief turns away): hot in the middle, so that it glows, with a softer
  // light falling from it onto the body. Light against the dark is all it is,
  // so a bright sky takes it back.
  float neon = L_NEON * uVoid;
  if (neon > 0.0) {
    float edge = max(edgeTag, 0.5 * ss(0.30, 0.85, fz));
    lit = mix(lit, lit * 0.16 + tube * tube * edge * (1.85 * edge * edge + 0.42) * (1.0 + 0.35 * X_BASS), neon);
    shine = 1.0 - 0.70 * neon;                                             // (it keeps only a ghost of the highlights)
  }

  // ── what it mirrors ──
  vec3 r = vec3(2.0 * n.z * n.xy, 2.0 * n.z * n.z - 1.0);
  float blur = mix(0.42, 0.06, gloss) + 0.35 * turnIn;                     // (a small bead turns too fast to hold a sharp picture)
  float snug = mix(0.42, 1.0, ss(0.0, 0.10, turnIn));                       // (…and on a broad surface the light is a small bright window)
  float win = softbox(r, normalize(vec3(-0.52, 0.66, 0.55) + vec3(uLean, 0.0)), vec2(0.20, 0.27) * snug, blur * snug);
  float strip = softbox(r, normalize(vec3(0.86, -0.12, 0.42) + vec3(uLean, 0.0)), vec2(0.06, 0.50), blur);
  float wide = pow(ndh, mix(10.0, 26.0, gloss));
  float coat = mix(0.05, 1.0, gloss * gloss);
  vec3 tint = mix(vec3(1.0), tube * 1.25, metal);
  vec3 high = hi * (win * 1.55 * coat + wide * 0.26 * (0.25 + 0.75 * gloss)) * mix(0.35, 1.0, sun);
  high += (skyLow * 0.6 + 0.20 * mix(candy(4.0), vec3(1.0), 0.45)) * strip * coat * 0.70 * open;
  // the paint beside it, seen in its flank: only gloss has a mirror
  float flank = ss(0.24, 0.80, fz) * (0.15 + 0.85 * gloss) * (1.0 - neon);
  if (flank > 0.01) {
    float reach = mix(15.0, 2.5, ss(0.24, 0.90, fz)) * u;                 // (the steeper the flank, the nearer what it shows)
    vec3 near = paintAt(P + ivec2(floor(n.xy / max(length(n.xy), 1e-4) * reach + 0.5)));
    high += near * flank * mix(0.42, 1.3, metal) * open;
  }
  // (metal mirrors all round: a horizon, bright above it)
  if (metal > 0.0) high += mix(vec3(0.14, 0.11, 0.13), vec3(1.0, 0.95, 0.88), ss(-0.55, 0.45, r.y - 0.25 * r.x)) * metal * 1.05 * mix(0.45, 1.0, open);
  lit += high * tint * shine;
  lit += (skyLow + 0.2) * fres * 0.30 * (0.3 + gloss) * open;
  // nacre again: a wide soft lobe under a wet one, and light held in the shade
  if (pearl + iri > 0.0)
    lit += sheen * open + (vec3(1.0, 0.97, 0.94) * (pow(ndh, 6.0) * 0.18 + pow(ndh, 48.0) * 0.30) * sun + base * (1.0 - dif) * 0.16) * pearl;
  // rim lights: two colours of the palette, opposite each other, slowly circling behind the figure
  if (L_RIM > 0.0) {
    float f1 = dot(n.xy, vec2(cos(X_RIM), sin(X_RIM)));
    if (abs(f1) > 0.38) {
      vec3 rc = f1 > 0.0 ? mix(candy(4.0), vec3(1.0), 0.12) : mix(candy(1.0), vec3(1.0), 0.08) * 0.70;
      lit += rc * ss(0.38, 1.0, abs(f1)) * (0.30 + 0.70 * gloss) * (0.9 * L_RIM) * mix(0.35, 1.0, open) * (1.0 - 0.6 * neon);
    }
  }
  // light through what is thin: warm, and most where it turns away
  thin *= L_SSS;
  if (thin > 0.0) lit += base * vec3(1.0, 0.36, 0.22) * thin * (0.10 + 0.40 * fz) * (1.20 - dif) * (0.85 + 0.50 * X_BASS);
  // sparkle: every bead on a clock of its own, lit for part of each turn, its
  // highlight then a small four-pointed star. The highs decide how many take
  // part; who does is drawn again while the bead is dark.
  float tw = L_SPARK * twinkle;
  if (tw > 0.0) {
    float cl = uTime * (0.45 + 1.10 * own) + own * 17.0;
    float cyc = floor(cl);
    float bl = max(1.0 - abs(cl - cyc - 0.5) * 2.6, 0.0);
    float some = 0.20 + 0.75 * X_HIGH;
    tw *= bl * bl * (3.0 - 2.0 * bl) * ss(1.0 - some, 1.10 - some, hash11(own * 131.0 + cyc * 7.7 + 3.0));
    vec2 hv = abs(n.xy - Hh.xy);
    float star = exp(-hv.x / 0.55 - hv.y / 0.14) + exp(-hv.y / 0.55 - hv.x / 0.14);
    lit += mix(vec3(1.0, 0.97, 0.90), tube, 0.25) * tw * (pow(ndh, 10.0) * 1.2 + star * 2.8);
  }
  return lit;
}

void main() {
  ivec2 P = ivec2(gl_FragCoord.xy);
  vec4 glow = texelFetch(uGlow, P, 0), paint = texelFetch(uPaint, P, 0);
  if (paint.a > 0.0) glow.rgb += light(P, paint) * paint.a;
  outColor = vec4(safe(glow.rgb), glow.a);
}
`;

/**
 * The two passes, with the half-size target between them.
 * @param {WebGL2RenderingContext} gl
 * @param {ReturnType<import('./engine.js').makeBuilder>} builder
 * @param {ReturnType<import('./engine.js').makeTargets>} targets
 */
export function makeLight(gl, builder, targets) {
  const half = targets.make({ data: true });
  let pre = null, main = null, rw = 0, rh = 0;
  const READS = ['uGlow', 'uPaint', 'uForm', 'uWear', 'uShade'];
  const settled = (e) => e.state === 'ready' || e.state === 'failed';
  return {
    keys: ['shade', 'light'],
    /** The highest texture unit it binds. (Behind what it reads: the strip of colours.) */
    lastUnit: READS.length,
    addPrograms() {
      pre = builder.add('shade', FULLSCREEN_VERT, SHADE_FRAG);
      main = builder.add('light', WORLD_VERT, LIGHT_FRAG);
    },
    /** Is there all of it that there will be? (A pass whose program did not build is done without.) */
    ready() { return settled(pre) && settled(main) && half.ok; },
    resize(w, h) {
      rw = w; rh = h;
      targets.size(half, (w + 1) >> 1, (h + 1) >> 1);
    },
    /**
     * Light what was painted (`painted`, with its three pictures of data) into `scene`. Expects blend and
     * scissor off, the fullscreen-triangle VAO bound, depth test and depth writes on: each world is lit in the
     * shape it was drawn in. frame: { win, dark, mx, lean, strip, sky(world), flow(world), clock(world) }; outer and inner:
     * the two worlds as the director has them (null: there is none), camOut and camIn their cameras.
     */
    render(painted, scene, frame, outer, camOut, inner, camIn) {
      gl.disable(gl.DEPTH_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, half.fbo);
      gl.viewport(0, 0, half.w, half.h);
      if (pre.prog) {
        gl.useProgram(pre.prog);
        gl.uniform2f(pre.U('uRes'), rw, rh);
        gl.uniform4fv(pre.U('uWin'), frame.win);
        gl.uniform1f(pre.U('uRing'), inner ? 1 : 0);
        gl.uniform2f(pre.U('uPx'), 0.5 * rh * camOut[2], 0.5 * rh * camIn[2]);
        gl.uniform2fv(pre.U('uLean'), frame.lean);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, painted.more[1]);
        gl.uniform1i(pre.U('uForm'), 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, painted.more[0]);
        gl.uniform1i(pre.U('uPaint'), 1);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      } else {
        // (without it no place is shut in, and nothing throws a shadow)
        gl.clearColor(0, 0, 0.5, 0.5);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.clearColor(0, 0, 0, 0);
      }

      gl.enable(gl.DEPTH_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, scene.fbo);
      gl.viewport(0, 0, rw, rh);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (!main.prog) {
        // (without it the paint is shown as it is)
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, painted.fbo);
        gl.readBuffer(gl.COLOR_ATTACHMENT1);
        gl.blitFramebuffer(0, 0, rw, rh, 0, 0, rw, rh, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, scene.fbo);
        gl.activeTexture(gl.TEXTURE0);
        return;
      }
      gl.useProgram(main.prog);
      const U = main.U;
      for (let i = 0; i < READS.length; i++) {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, i === 0 ? painted.tex : i < 4 ? painted.more[i - 1] : half.tex);
        gl.uniform1i(U(READS[i]), i);
      }
      gl.activeTexture(gl.TEXTURE0 + READS.length);
      gl.bindTexture(gl.TEXTURE_2D, frame.strip);
      gl.uniform1i(U('uStrip'), READS.length);
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform2f(U('uRes'), rw, rh);
      gl.uniform4fv(U('uWin'), frame.win);
      gl.uniform1f(U('uRing'), inner ? 1 : 0);
      gl.uniform1f(U('uVoid'), frame.dark);
      gl.uniform1fv(U('uMx[0]'), frame.mx);
      gl.uniform2fv(U('uLean'), frame.lean);
      for (let role = 1; role >= 0; role--) {
        const world = role ? inner : outer;
        if (!world) continue;
        gl.uniform3fv(U('uCam'), role ? camIn : camOut);
        gl.uniform1f(U('uTime'), frame.clock(world));
        gl.uniform1f(U('uRole'), role);
        gl.uniform1f(U('uSky'), frame.sky(world));
        gl.uniform1fv(U('uG[0]'), world.G);
        gl.uniform3fv(U('uPal[0]'), world.pal);
        gl.uniform1f(U('uFlow'), frame.flow(world));
        gl.uniform1fv(U('uM[0]'), world.look, 0, NM);
        gl.uniform4f(U('uGeom'), frame.win[0], frame.win[1], role ? frame.win[2] : 0, rw / rh);
        gl.drawArrays(gl.TRIANGLES, 0, role ? DISC_VERTS : 3);
      }
    },
    dispose() { targets.free(half); },
  };
}
