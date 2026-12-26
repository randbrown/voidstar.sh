// Guardian — what happens to the picture after the worlds are drawn.
//
//   scene (alpha = the figure's coverage)  →  compose  →  bloom  →  grade  →  canvas
//                                               ↑   │
//                                               └───┘  the last composed frame
//
// compose  turns the relief, so that what stands high passes in front of what
//          lies low; moves the picture (the rings a kick sends out, a lens that
//          breathes), folds it in a kaleidoscope's mirrors, and lays old light
//          in behind the figure: echoes of its silhouette fanning outward, and
//          trails. The figure itself is never folded or painted over, so the
//          face stays whole in the middle of whatever is made of it.
// bloom    only light above paper white, gathered over four widths.
// grade    edges made clean, colour fringing toward the corners, the bloom,
//          saturation, a shoulder, a vignette, gamma, dither. Alpha is always 1.
//
// Every pass is a fullscreen triangle with FULLSCREEN_VERT (vUv), and every
// pass but the last can be done without: a frame is drawn with whichever
// programs are built, and an effect at zero is not run at all.
//
// makePost() owns the whole chain: its programs, its targets, and the order
// of the passes. The quale hands it the scene target and a few numbers
// (`controls`) once a frame; what those numbers remember and how they ease is
// ./post-drive.js.

import { FULLSCREEN_VERT } from '../../webgl.js';
import { RINGS, foldApex } from './post-drive.js';

// ── trails ──
// (the setting is both how long old light lingers and how fast it drifts: low, a
// short clean afterimage of whatever moves; high, a long flow through the hues)
const TRAIL_SEC = 0.8;         // at trails 1: how long old light lingers (the time it takes to fall to 1/e)…
const TRAIL_FLOW = 0.5;        // …how fast it flows outward from the anchor (e-folds a second)…
const TRAIL_TURN = 0.25;       // …turning (rad a second)…
const TRAIL_HUE = 0.40;        // …and through the hues (turns a second)
const FEED_FIGURE = 0.8;       // how brightly a trail starts, against the figure that leaves it…
const FEED_GROUND = 0.08;      // …against the background (low, or every star draws a streak across the void)…
const FEED_MOST = 0.9;         // …and at most, however hot its source
const RIM = 80;                // beyond the last frame's edge old light falls to 1/e over 1/80 of the frame

// ── echoes ──
const ECHO_GROWTH = Math.pow(2, 0.2);   // each echo is this much larger than the one before…
const ECHO_GAIN = 0.8;                  // …this much dimmer…
const ECHO_HUE = 0.12;                  // …and this far round the hues (turns)

// ── bloom ──
const BLOOM_LEVELS = 4;        // 1/2 … 1/16 of the frame
const BLOOM = 1.8;             // how much of the gathered light is laid back over the picture at glow 1
const BLOOM_SPREAD = 0.8;      // each wider level's weight against the one before
const THRESHOLD = 1.0;         // light above this blooms (paper white is 1)…
const KNEE = 0.35;             // …coming in softly from this far below it
// (8-bit targets hold nothing above 1: there the brightest paint has to stand in for light)
const THRESHOLD_8 = 0.75, KNEE_8 = 0.25;

const VIGNETTE = 0.32;

const HEAD = /* glsl */`#version 300 es
precision highp float;
precision highp sampler2D;   // the targets are half-float: a low-precision sampler would crush them on phones
in vec2 vUv;
out vec4 outColor;
// What may be written to a float target: finite, not negative, bounded.
vec3 safe(vec3 c) { return mix(clamp(c, 0.0, 64.0), vec3(0.0), isnan(c)); }
`;

// The relief, half size and smooth, for turning it: heights from -SUNK to 1.1 world units, as 0 .. 1. The highest
// of the pixels round about counts, so the point of a spike stays as high as the spike, and a groove that would only
// fray the picture as it turns is gone; then it is softened once (by the bloom's own filter), so that an edge has a
// direction, and not that of its pixels.
// What lies behind the figure (below 0) is drawn up close to it: a step from the figure all the way down to the
// mandala would open gaps wider than there is anything to fill them with.
const SUNK = 0.35;             // how much of its depth is left it…
const DEEP = 0.75 * SUNK;      // …which puts the mandala this far down
const SPAN = 1.1 + SUNK;
const RELIEF_FRAG = HEAD + /* glsl */`
uniform sampler2D uForm;   // what the worlds wrote: 24 bits over -1 .. 3 (see MAIN in ./kit.js)
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy) * 2, most = textureSize(uForm, 0) - 1;
  float h = 0.0;
  for (int i = 0; i < 16; i++)
    h = max(h, dot(texelFetch(uForm, clamp(at + ivec2((i & 3) - 1, (i >> 2) - 1), ivec2(0), most), 0).rgb, vec3(3.98437524, 0.0155639658, 0.0000607967414)));
  h = h < 1.0 ? h * ${SUNK.toFixed(2)} : h - ${(1 - SUNK).toFixed(2)};
  outColor = vec4(h * ${(1 / SPAN).toFixed(6)}, 0.0, 0.0, 1.0);
}
`;
// …and how high it reaches round about: the frame in cells, each knowing the highest that stands in it or in the eight
// next to it. Made in two goes, the cells and then a cell with its neighbours.
const CELLS = 60;              // to the frame's height
const TALL_FRAG = HEAD + /* glsl */`
uniform sampler2D uForm;
uniform ivec3 uBox;        // how many texels it is from one cell to the next, how many to look at (each way), and from where on
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy) * uBox.x + uBox.z, most = textureSize(uForm, 0) - 1;
  float h = 0.0;
  for (int y = 0; y < uBox.y; y++)
    for (int x = 0; x < uBox.y; x++) h = max(h, texelFetch(uForm, clamp(at + ivec2(x, y), ivec2(0), most), 0).r);
  outColor = vec4(h, 0.0, 0.0, 1.0);
}
`;

// The scene, moved and folded, over what the last frame left behind.
//
// Positions are in screen units (y up, half the height is 1), like the
// director's. Old light is first put back where the picture has moved to (the
// camera's own motion, which differs inside the portal's window), then given
// its drift.
//
// The alpha written here is not coverage but who lit the pixel, for the next
// frame's taps: 1 a solid thing (the figure, an echo of it), 0.5 the scene's
// background, 0 old light passing through.
const COMPOSE_FRAG = HEAD + /* glsl */`
uniform sampler2D uScene;  // this frame: colour, and in alpha how much of the pixel is the figure
uniform sampler2D uPrev;   // the last composed frame
uniform sampler2D uForm;   // the relief, half size (see RELIEF_FRAG)
uniform sampler2D uTall;   // the highest of it round about (see TALL_FRAG)
uniform vec3 uCell;        // how many of its cells go to the frame's width and height; how far aside one look at it reaches (screen units)
uniform vec4 uTurn;        // how the relief is turned: what stands a unit high is seen this far aside (xy, screen units), and this much
                           // further out from the anchor than what lies behind it all (z, a fraction); w: 1 when it is turned at all
uniform float uAspect;
uniform vec2 uCtr;         // the figure's anchor
uniform vec3 uRing[${RINGS}];     // the rings a kick sends out: radius, push, 1 / width
uniform vec3 uLens;        // the lens: strength (+ swells, - pinches), 1 / radius^2; z: 1 when any ring is out
uniform vec3 uFold;        // the mirrors: where they meet (xy), half the wedge between two (0: no mirrors)
uniform vec3 uReOut;       // last frame's position of a point of the world we are in: A.xy + B * p
uniform vec3 uReIn;        // …and of a point inside the window
uniform vec3 uWin;         // the window: centre xy, radius
uniform vec4 uEcho;        // the echoes: strength (0: none), 1 / growth, cos and sin of the hue turn from one to the next
uniform vec4 uDrift;       // the trails' drift over this frame: a 2x2 about the anchor (rows)
uniform vec4 uDriftH;      // …and over half of it
uniform vec4 uTrail;       // what survives of them over this frame (0: no trails), cos and sin of their hue turn, what survives over half of it
uniform vec4 uFeed;        // how brightly a trail starts: off the figure, off the background, at most;
                           // w: taken off old light each step (8-bit targets only: there a fade alone never reaches black)

vec2 toUv(vec2 p) { return p / vec2(2.0 * uAspect, 2.0) + 0.5; }
// A turn about the grey axis: a colour keeps its lightness, near enough, and never gains any.
vec3 hueTurn(vec3 c, vec2 cs) {
  const vec3 k = vec3(0.57735027);
  return max(c * cs.x + cross(k, c) * cs.y + k * (dot(k, c) * (1.0 - cs.x)), 0.0);
}
// The last frame at the point x of this one.
// (read through safe(): a bad texel heals in one frame instead of spreading)
// Where the camera has pulled back, that lies beyond the last frame's edge: no old light comes from there. It ends
// softly, by the distance and not by the frame, or what stood at the rim would be drawn out into streaks.
vec4 last(vec2 x) {
  vec3 re = length(x - uWin.xy) < uWin.z ? uReIn : uReOut;
  vec2 uv = toUv(re.xy + re.z * x), beyond = abs(uv - 0.5) - 0.5;
  vec4 t = textureLod(uPrev, uv, 0.0);
  return vec4(max(safe(t.rgb) - uFeed.w, 0.0), t.a) * clamp(1.0 - ${RIM.toFixed(1)} * max(beyond.x, beyond.y), 0.0, 1.0);
}
// The old light that drifts to this pixel from x. It is dimmed once, where it
// leaves what made it, and from then on only fades: so a trail starts at the
// same fraction of its source at any frame rate, the figure can leave an aura
// while a star leaves next to nothing, and the hottest light starts no
// brighter a trail than paint does (it would sit clipped on screen for a
// second before it began to fade).
vec3 oldLight(vec2 x, float fade) {
  vec4 t = last(x);
  float figure = clamp(2.0 * t.a - 1.0, 0.0, 1.0);
  float lit = clamp(2.0 * t.a, 0.0, 1.0);             // by the scene itself, not by light passing through
  return t.rgb * (min(1.0, uFeed.z / max(max(t.r, max(t.g, t.b)), 1e-5)) * fade * mix(max(uFeed.y, 1.0 - lit), uFeed.x, figure));
}

// The scene between its pixels, as sharp as it is on them (Catmull-Rom, in five looks; a blaze gets no dark ring round it).
vec4 between(vec2 uv) {
  vec2 px = 1.0 / vec2(textureSize(uScene, 0)), at = uv / px, c = floor(at - 0.5) + 0.5, f = at - c;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w3 = f * f * (-0.5 + 0.5 * f), w = 1.0 - w0 - w3;
  vec2 mid = (c + f * (0.5 + f * (2.0 - 1.5 * f)) / w) * px, lo = (c - 1.0) * px, hi = (c + 2.0) * px;
  vec4 m = textureLod(uScene, mid, 0.0);
  vec4 l = textureLod(uScene, vec2(lo.x, mid.y), 0.0), r = textureLod(uScene, vec2(hi.x, mid.y), 0.0);
  vec4 d = textureLod(uScene, vec2(mid.x, lo.y), 0.0), u = textureLod(uScene, vec2(mid.x, hi.y), 0.0);
  float wm = w.x * w.y, wl = w0.x * w.y, wr = w3.x * w.y, wd = w.x * w0.y, wu = w.x * w3.y;
  return clamp((m * wm + l * wl + r * wr + d * wd + u * wu) / (wm + wl + wr + wd + wu), min(m, min(min(l, r), min(d, u))), max(m, max(max(l, r), max(d, u))));
}

// Beyond the frame's edge the picture goes on as its own mirror image: nothing is drawn out there.
vec2 within(vec2 uv) { return 1.0 - abs(1.0 - mod(uv, 2.0)); }
// How high the relief stands at x, in world units.
float high(vec2 x) {
  vec2 half_ = 2.0 * vec2(textureSize(uForm, 0));                      // (an odd size, halved, is rounded up)
  return textureLod(uForm, within(toUv(x)) * vec2(textureSize(uScene, 0)) / half_, 0.0).r * ${SPAN.toFixed(3)} - ${SUNK.toFixed(3)};
}
// …and the most it reaches within a cell of x.
float tall(vec2 x) { return texelFetch(uTall, min(ivec2(within(toUv(x)) * uCell.xy), textureSize(uTall, 0) - 1), 0).r * ${SPAN.toFixed(3)} - ${SUNK.toFixed(3)}; }
// What is seen at p of a relief that is turned: the first of it that the line of sight meets, coming down from
// above. So what stands high passes in front of what lies low, and shows its flank. It turns about the portal:
// there, and in the window, everything stays where it is.
// z: how much of its light is left there.
vec3 seen(vec2 p) {
  float still = smoothstep(0.02, 0.22, length(p - uWin.xy));
  vec2 out_ = (p - uCtr) * (uTurn.z * still), e = uTurn.xy * still + out_;
  float aside = length(e), far = aside * 0.5 * float(textureSize(uScene, 0).y);     // how many pixels aside a unit of height is seen
  if (far < 0.05) return vec3(p, 1.0);
  p -= ${DEEP.toFixed(3)} * out_;                                                   // (where the mandala lies: that stays in its place, or the frame's edge would show)
  const float TOP = 1.02, FLOOR = -${(0.98 * SUNK).toFixed(3)};
  // Through the air above it all, as far at a time as nothing round about reaches up.
  float b = TOP, hop = uCell.z / aside;
  for (int i = 0; i < 8; i++) {
    float to = max(max(b - hop, tall(p - b * e)), FLOOR);
    if (to > b - 0.01) break;
    b = to;
  }
  // Then in steps of three pixels, and of half that close over anything: a line of sight that grazes the crest of a
  // spike would slip through it between two of them, and the one next to it not. (Longer ones where it leans so far
  // that it would never reach the ground.)
  float stride = max(1.5 / max(far, 9.0), (b - FLOOR) / 64.0), a = b, ha = b, hb = high(p - b * e);
  for (int i = 0; i < 64 && hb < b && b > FLOOR; i++) { a = b; ha = hb; b = max(b - (b - hb > 0.25 ? 2.0 * stride : stride), FLOOR); hb = high(p - b * e); }
  if (hb >= b && a > b) {
    // Between these two: on a slope along the line from the one to the other, at a step closer by halves.
    bool steep = hb - ha > 0.7 * (a - b);
    for (int i = 0; i < (steep ? 6 : 1) && (a - b) * far > 0.6; i++) {
      float m = mix(b, a, steep ? 0.5 : (hb - b) / max((hb - b) + (a - ha), 1e-5)), hm = high(p - m * e);
      if (hm < m) { a = m; ha = hm; } else { b = m; hb = hm; }
    }
    b = mix(b, a, (hb - b) / max((hb - b) + (a - ha), 1e-5));
    if (!steep) return vec3(p - b * e, 1.0);
    // Which way is uphill there? Where the relief climbs faster than it goes aside, that is no slope but the side
    // of a form that stands clear of what lies behind it, and nothing was painted in between. What lies outside
    // that edge is mirrored into the gap, and it is in the form's shadow.
    vec2 x = p - b * e, u = vec2(2.0 / float(textureSize(uScene, 0).y), 0.0), w = 5.0 * u;
    vec2 up = vec2(high(x + w.xy) - high(x - w.xy), high(x + w.yx) - high(x - w.yx)) / (2.0 * w.x);
    if (dot(up, e) > 1.0) {
      float climb = length(up);
      vec2 away = -up / climb;
      float lo = min(high(x + 6.0 * u.x * away), b);
      vec2 under = p - lo * e;
      // (mirrored about the foot of that side, not about where it is met, or the form's own rim would show again beside it)
      return vec3(under + away * (2.0 * max(dot(x - under, away), 0.0) + (b - lo) / climb + u.x), 1.0 - 0.6 * smoothstep(0.0, 0.25, b - lo));
    }
  }
  return vec3(p - b * e, 1.0);
}
// The scene, as it is seen at p.
vec4 look(vec2 p) {
  vec3 x = uTurn.w > 0.5 ? seen(p) : vec3(p, 1.0);
  return between(within(toUv(x.xy))) * vec4(vec3(x.z), 1.0);
}

void main() {
  vec2 p = (vUv - 0.5) * vec2(2.0 * uAspect, 2.0);
  vec2 v = p - uCtr;

  // Rings and the lens move the picture: this pixel shows what is seen at p + off.
  // (Kept as an offset, so that with neither at work it is exactly zero.)
  vec2 off = vec2(0.0);
  if (uLens.z > 0.5) {
    // each ring is a band that pulls what lies just outside it inward as it passes
    float r = length(v);
    float push = 0.0;
    for (int i = 0; i < ${RINGS}; i++) {
      float x = (r - uRing[i].x) * uRing[i].z;
      float b = max(1.0 - x * x, 0.0);
      push += uRing[i].y * b * b;
    }
    off = -v * (push / (r + 0.12));                   // (nothing tears at the anchor)
  }
  if (uLens.x != 0.0) {
    // a swell or a pinch over the figure that leaves the frame's edges alone
    vec2 w = v + off;
    off -= w * (uLens.x * exp(-dot(w, w) * uLens.y));
  }
  // (with nothing at work the scene is fetched, not filtered: a pass with
  // nothing to move hands the picture on to the last bit)
  vec4 s = uLens.z > 0.5 || uLens.x != 0.0 || uTurn.w > 0.5 ? look(p + off)
                                           : texelFetch(uScene, ivec2(vUv * vec2(textureSize(uScene, 0))), 0);

  // The mirrors. The wedge left untouched points up from where they meet;
  // every other wedge shows that one, mirrored from its neighbour. (Here as below: where the figure covers all of the
  // pixel, nothing behind it is looked for.)
  if (uFold.z > 0.0 && s.a < 1.0) {
    vec2 w = p + off - uFold.xy;
    if (dot(w, w) > 1e-10) {
      float b = uFold.z;
      float a = atan(w.x, w.y);
      float da = abs(mod(a + 3.0 * b, 4.0 * b) - 2.0 * b) - b - a;
      // The point is turned by the difference, not rebuilt from its angle:
      // inside the untouched wedge that is a turn by nothing, and the picture
      // there is the scene to the last bit.
      if (abs(da) > 1e-5) {
        float cs = cos(da), sn = sin(da);
        vec3 m = look(uFold.xy + vec2(w.x * cs + w.y * sn, w.y * cs - w.x * sn)).rgb;
        // The mirrored world goes in behind the true figure: the face stays
        // whole and the mandala is made around it. What is mirrored counts as
        // background from here on (alpha 0), not as figures: it is not echoed,
        // and leaves next to no trail, or a frame full of copies would fog itself.
        s = mix(vec4(m, 0.0), s, s.a);
      }
    }
  }

  vec3 col = s.rgb;
  float cov = clamp(s.a, 0.0, 1.0);
  float own = 1.0;                                    // how much of this pixel's light is the scene's own
  if (uEcho.x > 0.0 && cov < 1.0) {
    // The last frame, one size larger, behind the figure: its silhouette again,
    // and (the last frame held its own echoes) again beyond that, without end.
    vec4 e = last(uCtr + v * uEcho.y);
    float solid = clamp(2.0 * e.a - 1.0, 0.0, 1.0) * uEcho.x * (1.0 - cov);
    col = mix(col, hueTurn(e.rgb, uEcho.zw) * ${ECHO_GAIN.toFixed(3)}, solid);
    cov += solid;
  }
  if (uTrail.x > 0.0 && cov < 1.0) {
    // Trails: max(now, then, faded) — what stands still keeps its own
    // brightness at any frame rate; only what moves, or flows, leaves light
    // behind. Two taps: where the light was a frame ago, and half a frame ago
    // (half the drift, half the fade). The second fills the gaps a flowing
    // trail shows between one frame's step and the next on a slow frame.
    vec3 t = max(oldLight(uCtr + vec2(dot(uDrift.xy, v), dot(uDrift.zw, v)), uTrail.x),
                 oldLight(uCtr + vec2(dot(uDriftH.xy, v), dot(uDriftH.zw, v)), uTrail.w));
    t = hueTurn(t, uTrail.yz) * (1.0 - cov);
    // Where the trail is the brighter, the pixel is light in transit: next
    // frame it passes on undimmed (the dimming must not repeat, or a trail's
    // length would hang on the frame rate).
    float mb = max(col.r, max(col.g, col.b)), mt = max(t.r, max(t.g, t.b));
    own = 1.0 - clamp(mt / max(mb, 1e-6), 0.0, 1.0);
    col = max(col, t);
  }
  outColor = vec4(safe(col), clamp(0.5 * max(own, smoothstep(0.0, 0.1, cov)) + 0.5 * cov, 0.0, 1.0));
}
`;

// Dual-filter bloom, after Marius Bjørge's "Bandwidth-efficient rendering":
// each level halves. The first also keeps only the light above paper white,
// tap by tap: a soft knee on the brightest channel, the colour kept — so a
// saturated blue blooms as readily as white, and anything more than the knee
// below the threshold adds exactly nothing: the void stays black.
const DOWN_FRAG = HEAD + /* glsl */`
uniform sampler2D uSrc;
uniform vec2 uTexel;       // one texel of the source
uniform vec2 uKnee;        // on the first level: the threshold, and the knee below it (y 0: every other level)
vec3 tap(vec2 uv) {
  vec3 c = textureLod(uSrc, uv, 0.0).rgb;
  if (uKnee.y > 0.0) {
    float l = max(c.r, max(c.g, c.b));
    float soft = clamp(l - uKnee.x + uKnee.y, 0.0, 2.0 * uKnee.y);
    c *= max(soft * soft / (4.0 * uKnee.y), l - uKnee.x) / max(l, 1e-5);
    c /= 1.0 + 0.15 * l;                              // a lone hot pixel may sparkle, not flash
  }
  return c;
}
void main() {
  vec3 s = tap(vUv) * 4.0 + tap(vUv + uTexel) + tap(vUv - uTexel)
         + tap(vUv + vec2(uTexel.x, -uTexel.y)) + tap(vUv - vec2(uTexel.x, -uTexel.y));
  outColor = vec4(safe(s * 0.125), 1.0);
}
`;
// …and each level is added back onto the one below it (the caller blends
// ONE, ONE), so every level lends its own width of glow.
const UP_FRAG = HEAD + /* glsl */`
uniform sampler2D uSrc;
uniform vec2 uTexel;       // half a texel of the (smaller) source
uniform float uGain;
void main() {
  vec2 t = uTexel;
  vec3 s = texture(uSrc, vUv + vec2(-2.0 * t.x, 0.0)).rgb + texture(uSrc, vUv + vec2(2.0 * t.x, 0.0)).rgb
         + texture(uSrc, vUv + vec2(0.0, -2.0 * t.y)).rgb + texture(uSrc, vUv + vec2(0.0, 2.0 * t.y)).rgb;
  s += 2.0 * (texture(uSrc, vUv + vec2(-t.x, t.y)).rgb + texture(uSrc, vUv + vec2(t.x, t.y)).rgb
            + texture(uSrc, vUv + vec2(-t.x, -t.y)).rgb + texture(uSrc, vUv + vec2(t.x, -t.y)).rgb);
  outColor = vec4(s * (uGain / 12.0), 1.0);
}
`;

// To the canvas: clean edges, colour fringing toward the corners, the bloom, the
// grade, a vignette, and a dither against banding. Alpha is always 1.
const FINAL_FRAG = HEAD + /* glsl */`
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform vec4 uPost;        // x bloom (0: none), y fringing (uv between red and blue at the corners; 0: none),
                           // z vignette, w lift (a kick's breath of light)
uniform float uAspect;
// The identity up to 0.8, then a roll-off to 1 that leaves the knee at slope 1.
vec3 shoulder(vec3 x) {
  return min(x, vec3(0.8)) + 0.2 * (1.0 - exp(-5.0 * max(x - 0.8, 0.0)));
}
// Light brought into 0..1, so that in an average one blazing texel does not drown the others.
vec3 soft(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b))); }
vec3 tap(vec2 uv) { return soft(textureLod(uScene, uv, 0.0).rgb); }
// The light takes one look at each pixel, which leaves steps along slanting rims
// and dots along fine ones. So the picture is averaged, a pixel or
// so each way, along whatever edge runs through it and never across: the rims
// come out clean and nothing goes soft. (As far in every direction: the usual
// filters reach further along the axes, and draw a cross on every small highlight.)
// Then its slopes are made steeper by 'crisp', though never past the light round
// about, and hardly at all where they are steep already: fine work stands out,
// nothing grows a halo, and the rims stay clean.
vec3 clean(vec3 here, vec2 px, float crisp) {
  const vec3 k = vec3(0.30, 0.59, 0.11);
  float a = dot(tap(vUv + px * vec2(-1.0, 1.0)), k), b = dot(tap(vUv + px), k);
  float d = dot(tap(vUv - px), k), e = dot(tap(vUv + px * vec2(1.0, -1.0)), k);
  vec2 along = vec2(a + b - d - e, a + d - b - e);    // the slope of the light, a quarter turn round
  float steep = length(along);
  vec3 m = soft(here);
  if (steep > 0.02) {                                 // (else there is no edge here)
    along *= 1.4 * px / steep;
    m = mix(m, 0.34 * m + 0.33 * (tap(vUv + along) + tap(vUv - along)), smoothstep(0.02, 0.10, steep));
  }
  crisp *= 1.0 - 0.85 * smoothstep(0.25, 0.9, steep);
  float l = dot(m, k), low = min(l, min(min(a, b), min(d, e))), high = max(l, max(max(a, b), max(d, e)));
  float to = clamp(l + crisp * (l - 0.25 * (a + b + d + e)), low - 0.15 * (l - low), high + 0.15 * (high - l));
  m = min(m * (to / max(l, 1e-4)), 0.985);
  return m / (1.0 - max(m.r, max(m.g, m.b)));
}
void main() {
  vec2 c = vUv - 0.5, size = vec2(textureSize(uScene, 0));
  vec3 here = texture(uScene, vUv).rgb;
  // (texels to a pixel: a picture drawn coarser than the canvas can take more, one drawn finer needs little)
  vec3 col = clean(here, 1.0 / size, clamp(1.15 - 0.6 * abs(dFdx(vUv.x)) * size.x, 0.2, 0.9));
  if (uPost.y > 0.0) {
    // nothing at the centre and next to nothing over the figure: it grows with
    // the cube of the distance, alike in every direction
    vec2 pc = c * vec2(2.0 * uAspect, 2.0);
    vec2 f = c * (uPost.y * dot(pc, pc) / (1.0 + uAspect * uAspect));
    vec3 mend = (col - here) / (1.0 + dot(f * size, f * size));     // (a pixel away the edges are others)
    col.r = textureLod(uScene, vUv + f, 0.0).r + mend.r;
    col.b = textureLod(uScene, vUv - f, 0.0).b + mend.b;
  }
  if (uPost.x > 0.0) col += textureLod(uBloom, vUv, 0.0).rgb * uPost.x;
  col *= 1.0 + uPost.w;
  float l = dot(col, vec3(0.30, 0.59, 0.11));
  col = max(mix(vec3(l), col, 1.12), 0.0);
  // The shoulder: what the worlds painted below 0.8 arrives as painted. Above
  // it light rolls off to 1: bright paint mostly as a whole colour (so it keeps
  // its hue and nothing washes to grey), real light more and more channel by
  // channel (so whatever blazes is white-hot at its core).
  float m = max(col.r, max(col.g, col.b));
  col = mix(shoulder(col), col * (shoulder(vec3(m)).x / max(m, 1e-5)), 0.6 * (1.0 - smoothstep(1.0, 2.5, m)));
  col *= 1.0 - uPost.z * dot(c, c);
  col = pow(safe(col), vec3(0.94));
  // dither, after the curve (interleaved gradient noise: no sin, the same on every GPU)
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  outColor = vec4(clamp(col + (n - 0.5) / 255.0, 0.0, 1.0), 1.0);
}
`;

const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const ONE = { one: true };     // a target of single numbers (heights)

/**
 * @param {WebGL2RenderingContext} gl
 * @param {ReturnType<import('./engine.js').makeBuilder>} builder
 * @param {ReturnType<import('./engine.js').makeTargets>} targets
 */
export function makePost(gl, builder, targets) {
  /**
   * What the quale sets each frame (plain numbers; nothing here is a param id).
   * Positions are in screen units: y up, half the height is 1.
   */
  const controls = {
    dt: 1 / 60,      // seconds since the last frame
    trails: 0,       // 0..1 how long old light lingers behind the figure
    glow: 1,         // 0..2.5 bloom
    kick: 0,         // 0..1 envelope of the last kick
    lift: 0,         // 0..1 how much a kick may lift the whole frame (kept small: this is the one global flash)
    echo: 0,         // 0..1 echoes of the figure's silhouette, fanning out behind it
    mirrors: 0,      // 0..1 how far the kaleidoscope is open round the figure (0: closed, nothing is folded)
    mirrorN: 3,      // how many mirrors (to be changed only while mirrors is 0, or the picture jumps)
    lens: 0,         // the lens over the figure: + swells its middle, - pinches it (a fraction)
    fringe: 0,       // colour fringing: how far apart red and blue are pulled at the frame's corners (uv)
    rings: new Float32Array(3 * RINGS),      // the rings a kick sends out: radius, push, 1 / width of each
    turn: new Float32Array(3),               // how the relief is turned: how far what stands a unit high is seen aside
                                             // (x, y: screen units), and further out from the anchor (a fraction)
    // the figure on screen: its centre (what the mirrors, the echoes and the rings are centred on) and its radius
    anchor: new Float32Array(2),
    reach: 1,
    // the director's reprojection (see director.js): [Ax, Ay, B] for the world, for the window, and the window itself
    reOut: new Float32Array([0, 0, 1]),
    reIn: new Float32Array([0, 0, 1]),
    win: new Float32Array(3),
  };
  let rw = 0, rh = 0;
  // The composed frame and the one before it; made the first time they are wanted.
  let histA = null, histB = null, haveHistory = false;
  // The relief as compose turns it, the same softened, its cells, and those with their neighbours (made the first time it does).
  let relief = null, soft = null, cells = null, tall = null;
  let bloomIn = 0;                 // 0..1: the bloom comes up over a moment once its passes are built, never in a step
  const bloom = [];
  const v4 = new Float32Array(4), v3 = new Float32Array(3);

  // Stands in for a picture that is not there: no light, and (as a history) lit by no one.
  const blank = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, blank);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.bindTexture(gl.TEXTURE_2D, null);

  const on = (key) => { const e = builder.get(key); return e && e.state === 'ready' ? e : null; };
  const levelW = (i) => Math.max(2, rw >> (i + 1));
  const levelH = (i) => Math.max(2, rh >> (i + 1));

  // A drift about the anchor over `dt`: where a point's light was that long ago (a 2x2, rows).
  function drift(dt, out) {
    const f = Math.exp(-TRAIL_FLOW * dt), a = -TRAIL_TURN * dt;
    out[0] = f * Math.cos(a); out[1] = -f * Math.sin(a);
    out[2] = f * Math.sin(a); out[3] = f * Math.cos(a);
    return out;
  }

  return {
    controls,

    /** Queue the shaders. 'first': the pass no frame can do without; 'rest': the others. */
    addPrograms(which) {
      if (which === 'first') builder.add('final', FULLSCREEN_VERT, FINAL_FRAG);
      else {
        builder.add('relief', FULLSCREEN_VERT, RELIEF_FRAG);
        builder.add('tall', FULLSCREEN_VERT, TALL_FRAG);
        builder.add('compose', FULLSCREEN_VERT, COMPOSE_FRAG);
        builder.add('down', FULLSCREEN_VERT, DOWN_FRAG);
        builder.add('up', FULLSCREEN_VERT, UP_FRAG);
      }
    },
    keys: ['final', 'relief', 'tall', 'compose', 'down', 'up'],

    /** Can a frame reach the canvas yet? */
    ready() { return !!on('final'); },

    /**
     * The internal resolution changed. The composed frames are resized as they
     * are next written (see render), so the last one is still there to read:
     * trails and echoes carry through a change of size.
     */
    resize(w, h) {
      if (w === rw && h === rh) return;
      rw = w; rh = h;
      for (let i = 0; i < bloom.length; i++) targets.size(bloom[i], levelW(i), levelH(i));
    },

    /**
     * scene → canvas (W x H device px); form: the relief of what is in it. Expects: blend,
     * depth, scissor off; the fullscreen-triangle VAO bound. Leaves the canvas framebuffer bound.
     */
    render(scene, form, W, H) {
      const fin = on('final');
      if (!fin) return false;
      const c = controls;
      const hdr = targets.isHdr();
      const aspect = rw / rh;
      let src = scene;
      gl.activeTexture(gl.TEXTURE0);

      // ── compose ──
      const comp = on('compose');
      const trails = sat(c.trails), echo = sat(c.echo), mirrors = sat(c.mirrors);
      let ringsOut = 0, cell = 1;
      for (let i = 0; i < RINGS; i++) if (c.rings[i * 3 + 1] > 0) ringsOut = 1;
      const down = on('down'), up = on('up'), flat = on('relief'), high = on('tall');
      let turned = comp && flat && up && high && (c.turn[0] !== 0 || c.turn[1] !== 0 || c.turn[2] !== 0) ? 1 : 0;
      if (turned) {
        relief = targets.size(relief || targets.make(ONE), (rw + 1) >> 1, (rh + 1) >> 1);
        soft = targets.size(soft || targets.make(ONE), relief.w, relief.h);
        cell = Math.max(4, Math.round(relief.h / CELLS));
        cells = targets.size(cells || targets.make(ONE), Math.ceil(relief.w / cell), Math.ceil(relief.h / cell));
        tall = targets.size(tall || targets.make(ONE), cells.w, cells.h);
        if (relief.ok && soft.ok && cells.ok && tall.ok) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, relief.fbo);
          gl.viewport(0, 0, relief.w, relief.h);
          gl.useProgram(flat.prog);
          gl.bindTexture(gl.TEXTURE_2D, form);
          gl.uniform1i(flat.U('uForm'), 0);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          gl.bindFramebuffer(gl.FRAMEBUFFER, soft.fbo);
          gl.useProgram(up.prog);
          gl.bindTexture(gl.TEXTURE_2D, relief.tex);
          gl.uniform1i(up.U('uSrc'), 0);
          gl.uniform1f(up.U('uGain'), 1);
          gl.uniform2f(up.U('uTexel'), 0.5 / relief.w, 0.5 / relief.h);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          gl.useProgram(high.prog);
          gl.uniform1i(high.U('uForm'), 0);
          gl.viewport(0, 0, tall.w, tall.h);
          gl.bindFramebuffer(gl.FRAMEBUFFER, cells.fbo);
          gl.bindTexture(gl.TEXTURE_2D, soft.tex);
          gl.uniform3i(high.U('uBox'), cell, cell, 0);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          gl.bindFramebuffer(gl.FRAMEBUFFER, tall.fbo);
          gl.bindTexture(gl.TEXTURE_2D, cells.tex);
          gl.uniform3i(high.U('uBox'), 1, 3, -1);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        } else turned = 0;
      }
      if (comp && (trails > 0.004 || echo > 0.004 || mirrors > 0 || c.lens !== 0 || ringsOut || turned)) {
        if (!histA) {
          histA = targets.make({ wrap: gl.MIRRORED_REPEAT });
          histB = targets.make({ wrap: gl.MIRRORED_REPEAT });
        }
        targets.size(histA, rw, rh);                  // (only the one about to be written: the other holds the last frame)
        if (histA.ok) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, histA.fbo);
          gl.viewport(0, 0, rw, rh);
          gl.useProgram(comp.prog);
          gl.bindTexture(gl.TEXTURE_2D, scene.tex);
          gl.uniform1i(comp.U('uScene'), 0);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, haveHistory && histB.ok ? histB.tex : blank);
          gl.uniform1i(comp.U('uPrev'), 1);
          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_2D, turned ? soft.tex : blank);
          gl.uniform1i(comp.U('uForm'), 2);
          gl.activeTexture(gl.TEXTURE3);
          gl.bindTexture(gl.TEXTURE_2D, turned ? tall.tex : blank);
          gl.uniform1i(comp.U('uTall'), 3);
          gl.activeTexture(gl.TEXTURE0);
          // (a look at the cells holds for one cell round about, less the texel or so that high() blends over)
          gl.uniform3f(comp.U('uCell'), 0.5 * rw / cell, 0.5 * rh / cell, (cell - 1.5) * 4 / rh);
          gl.uniform4f(comp.U('uTurn'), c.turn[0], c.turn[1], c.turn[2], turned);
          gl.uniform1f(comp.U('uAspect'), aspect);
          gl.uniform2fv(comp.U('uCtr'), c.anchor);
          gl.uniform3fv(comp.U('uRing[0]'), c.rings);
          const lr = 0.8 * Math.max(c.reach, 0.05);
          gl.uniform3f(comp.U('uLens'), c.lens, 1 / (lr * lr), ringsOut);
          if (mirrors > 0) gl.uniform3fv(comp.U('uFold'), foldApex(mirrors, c.mirrorN, c.anchor[0], c.anchor[1], aspect, v3));
          else gl.uniform3f(comp.U('uFold'), 0, 0, 0);
          gl.uniform3fv(comp.U('uReOut'), c.reOut);
          gl.uniform3fv(comp.U('uReIn'), c.reIn);
          gl.uniform3fv(comp.U('uWin'), c.win);
          gl.uniform4f(comp.U('uEcho'), echo > 0.004 ? echo : 0, 1 / ECHO_GROWTH, Math.cos(2 * Math.PI * ECHO_HUE), Math.sin(2 * Math.PI * ECHO_HUE));
          // what survives of the last frame after this step: a time constant, never a per-frame factor
          // (the drift keeps a clock of its own, which the setting slows)
          if (trails > 0.004) {
            const tau = trails * TRAIL_SEC, tick = trails * c.dt, turn = 2 * Math.PI * TRAIL_HUE * tick;
            gl.uniform4fv(comp.U('uDrift'), drift(tick, v4));
            gl.uniform4fv(comp.U('uDriftH'), drift(0.5 * tick, v4));
            gl.uniform4f(comp.U('uTrail'), Math.exp(-c.dt / tau), Math.cos(turn), Math.sin(turn), Math.exp(-0.5 * c.dt / tau));
          } else gl.uniform4f(comp.U('uTrail'), 0, 1, 0, 0);
          gl.uniform4f(comp.U('uFeed'), FEED_FIGURE, FEED_GROUND, FEED_MOST, hdr ? 0 : (1.5 / 255) * Math.min(1, c.dt * 60));
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          src = histA;
          const swap = histA; histA = histB; histB = swap;      // histB now holds this frame
          haveHistory = true;
        }
      } else haveHistory = false;

      // ── bloom ──
      let bloomTex = blank, bloomSum = 1;
      if (c.glow > 0.004 && down && up) {
        if (!bloom.length) for (let i = 0; i < BLOOM_LEVELS; i++) bloom.push(targets.size(targets.make(), levelW(i), levelH(i)));
        let ok = true;
        for (let i = 0; i < bloom.length; i++) ok = ok && bloom[i].ok;
        if (ok) {
          gl.useProgram(down.prog);
          gl.uniform1i(down.U('uSrc'), 0);
          let from = src;
          for (let i = 0; i < bloom.length; i++) {
            const to = bloom[i];
            gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo);
            gl.viewport(0, 0, to.w, to.h);
            gl.bindTexture(gl.TEXTURE_2D, from.tex);
            gl.uniform2f(down.U('uTexel'), 1 / from.w, 1 / from.h);
            if (i === 0) gl.uniform2f(down.U('uKnee'), hdr ? THRESHOLD : THRESHOLD_8, hdr ? KNEE : KNEE_8);
            else if (i === 1) gl.uniform2f(down.U('uKnee'), 0, 0);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            from = to;
          }
          gl.useProgram(up.prog);
          gl.uniform1i(up.U('uSrc'), 0);
          gl.uniform1f(up.U('uGain'), BLOOM_SPREAD);
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.ONE, gl.ONE);
          for (let i = bloom.length - 1, g = BLOOM_SPREAD; i > 0; i--, g *= BLOOM_SPREAD) {
            const to = bloom[i - 1];
            from = bloom[i];
            gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo);
            gl.viewport(0, 0, to.w, to.h);
            gl.bindTexture(gl.TEXTURE_2D, from.tex);
            gl.uniform2f(up.U('uTexel'), 0.5 / from.w, 0.5 / from.h);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            bloomSum += g;                            // (every level added itself on the way up: the sum of their weights)
          }
          gl.disable(gl.BLEND);
          bloomTex = bloom[0].tex;
          bloomIn += (1 - bloomIn) * (1 - Math.exp(-3 * (c.dt > 0 ? c.dt : 0)));
        }
      }

      // ── the grade, to the canvas ──
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, W, H);
      gl.useProgram(fin.prog);
      gl.bindTexture(gl.TEXTURE_2D, src.tex);
      gl.uniform1i(fin.U('uScene'), 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, bloomTex);
      gl.uniform1i(fin.U('uBloom'), 1);
      gl.activeTexture(gl.TEXTURE0);
      v4[0] = bloomTex === blank ? 0 : bloomIn * c.glow * BLOOM / bloomSum;
      v4[1] = c.fringe > 0 ? c.fringe : 0;
      v4[2] = VIGNETTE;
      v4[3] = c.lift * c.kick;
      gl.uniform4fv(fin.U('uPost'), v4);
      gl.uniform1f(fin.U('uAspect'), W / H);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return true;
    },

    dispose() {
      targets.free(histA);
      targets.free(histB);
      targets.free(relief);
      targets.free(soft);
      targets.free(cells);
      targets.free(tall);
      histA = histB = relief = soft = cells = tall = null;
      for (const t of bloom) targets.free(t);
      bloom.length = 0;
      gl.deleteTexture(blank);
    },
  };
}
