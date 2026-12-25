// Guardian — the sigil: the eye as a neon emblem on the void. It is on screen
// for the first moments, while the big world shaders build, and the first
// world arrives through its pupil. Tiny on purpose (it has to build at once)
// and it does without the pillow kit. Every shape is a distance drawn as a
// line of light, and the whole is symmetric about its centre: the dive goes
// straight down the middle.

import { smooth } from './util.js';

const CHUNK = /* glsl */`
// A line of light along the distance d: a crisp core of half-width w in a soft halo.
float line(float d, float w) { d = abs(d); return clamp((w - d) / gPx + 0.5, 0.0, 1.0) + 0.30 * exp(-d / (w * 5.0)); }

vec3 world(vec2 q) {
  // How much of it the picture shows (in its own units, top to bottom), and
  // the half-width of a line: a fine one from afar, never thinner than a pixel
  // and a half, and close to (the dive) it thickens far less than it nears,
  // so the frame is never a slab of light.
  float view = gPx * uRes.y;
  float w = max(0.0075 * pow(min(view / 2.2, 1.0), 0.7), 0.75 * gPx);
  float br = 0.5 + 0.5 * sin(uTime * 0.8);                  // about 8 s a breath
  // The music moves it while it is seen whole. Once it fills the picture a
  // pulse of the bass would be a lurch of the whole frame, and a kick a flash:
  // there the one is let go and the other turned down.
  float whole = ss(0.7, 2.2, view);
  float bass = uAudio.x * whole, beat = uAudio.w * (0.4 + 0.6 * whole);
  float wake = uE[0];
  q = dot(q, q) > 0.0 ? q : vec2(0.0, 1e-6);
  float r = length(q), an = atan(q.x, q.y) / TAU;           // turns; 0 is straight up
  vec3 lead = mix(uPal[0], uPal[6], 0.5);                   // the palette's warm lead, lit
  vec3 col = vec3(0.004, 0.004, 0.016);

  // the lids: two arcs through the corners (+-1, 0), opening with the breath and the bass
  float b = max((0.44 + 0.05 * br + 0.06 * bass) * wake * uE[2], 0.02);
  float Rv = (1.0 + b * b) / (2.0 * b);
  float dA = length(vec2(q.x, abs(q.y) + Rv - b)) - Rv;     // negative inside
  float held = ss(0.0, -0.03, dA);                          // what the lids hold shows only between them
  col += lead * (line(dA, w * 1.25) + 0.5 * line(dA + 0.055, w * 0.6)) * (0.80 + 0.10 * br);
  col += uPal[4] * 0.05 * exp(-abs(dA) * 9.0);              // a breath of light along them

  // lashes: fourteen lenses round the eye in one polar repeat, none at its corners
  float pi = floor(an * 14.0 + 0.5);
  float al = (an * 14.0 - pi) * TAU / 14.0;
  vec2 sl = r * vec2(sin(al), cos(al));
  float hl = (0.25 + 0.03 * br + 0.10 * bass) * wake, hw = max(0.092 * wake, 1e-4);
  float Rq = (hl * hl + hw * hw) / (2.0 * hw);
  float sd = length(vec2(abs(sl.x) + Rq - hw, sl.y - 0.60 - hl)) - Rq;
  float lash = (line(sd, w) + 0.35 * line(sl.x, w * 0.5) * clamp(0.5 - sd / gPx, 0.0, 1.0))
             * ss(0.0, 0.05, dA) * step(0.4, abs(cos(TAU * pi / 14.0)));
  lash *= 0.72 + 0.20 * cos(TAU * (pi / 7.0 - uTime * 0.09));    // a slow light goes round them
  col += mix(uPal[1], uPal[5], ss(0.60, 0.60 + 2.0 * hl, sl.y)) * lash;

  // Round it all a lotus drawn in light, ring beyond ring to the edge of the picture, each as deep as its petals are
  // wide and set between those of its neighbours. It opens from the eye outward as the sigil wakes, and a kick runs
  // out through it.
  float lg = log(max(r, 0.05) / 1.16) / 0.46;
  if (lg > -0.40) {
    float px = gPx / (0.46 * r), g = max(0.55 * w / (0.46 * r), 0.70 * px);       // a pixel, and a line, in rings
    for (int i = 0; i < 2; i++) {
      float ri = floor(lg + 0.5) - float(i), y = lg - ri - 0.5;                    // the two rings whose petals reach this far
      if (ri < 0.0) continue;
      float way = 2.0 * mod(ri, 2.0) - 1.0, seen = ss(0.0, 1.2, uE[3] * 7.0 - ri) * exp(-0.34 * ri);
      float x = abs(fract(an * 14.0 + 0.5 * mod(ri, 2.0) + 0.5) - 0.5);            // from the nearest petal's middle, in cells
      float d1 = length(vec2(x + 0.55, y)) - 1.00, d2 = length(vec2(x + 0.62, y - 0.06)) - 0.86;   // a petal in a petal: each two arcs that meet in a point
      float lamp = 0.50 + 0.50 * cos(TAU * (2.0 * way * an + 0.35 * lg - 0.13 * uTime));   // a slow light goes round it, ring against ring
      float t = line(d1, g) + 0.55 * line(d2, 0.7 * g) + 0.40 * line(x, 0.6 * g) * ss(0.0, -0.05, d2);
      col += mix(uPal[1 + int(mod(ri, 3.0))], uPal[4 + int(mod(ri, 4.0))], ss(-0.6, 0.6, y)) * t * seen
           * (0.16 + 0.50 * lamp + 0.60 * beat * exp(-0.6 * ri));
    }
    // and a string of dots between one ring and the next, for the highs
    float kb = floor(lg + 0.5);
    vec2 bd = vec2((fract((an + (2.0 * mod(kb, 2.0) - 1.0) * uTime * 0.004) * 42.0) - 0.5) / 3.0, lg - kb);
    if (kb > 0.0) col += lead * clamp((0.026 - length(bd)) / px + 0.5, 0.0, 1.0) * ss(0.0, 1.2, uE[3] * 7.0 - kb) * exp(-0.30 * kb) * (0.40 + 0.9 * uAudio.z);
  }

  // the iris: a ring, fibres, a ring of sparks for the highs, the two slowly
  // counter-turning; the pupil dilates with the bass
  float R = 0.345 + 0.020 * bass, Rp = 0.125 + 0.025 * br + 0.075 * bass;
  float spoke = abs(fract((an - uTime * 0.010) * 28.0 + 0.5) - 0.5) * TAU / 28.0 * r;
  float iris = line(r - R, w * 1.3) + line(r - Rp, w)
             + 0.55 * line(spoke, w * 0.45) * ss(Rp + 0.03, Rp + 0.07, r) * ss(R - 0.03, R - 0.09, r);
  vec2 sp = vec2((fract((an + uTime * 0.018) * 14.0) - 0.5) * TAU * (R - 0.055) / 14.0, r - (R - 0.055));
  float sparks = clamp((0.016 - length(sp)) / gPx + 0.5, 0.0, 1.0) * (0.45 + 1.6 * uAudio.z);
  col += (uPal[4] * iris + lead * sparks) * (0.85 + 0.35 * beat) * held;

  // Down the pupil: thin rings of light and a lattice of sparks, both laid out
  // in the logarithm of the distance, so they are the same at every scale and
  // the fall through them reads as a fall all the way down. They stream
  // outward, dark between them, the void behind.
  float fl = log(r) / 0.42 - uTime * 0.20;
  float k = floor(fl + 0.5);                                // the nearest row of sparks
  float am = abs(fract(an * 2.0 + 0.5) - 0.5) * 2.0;        // the bearing, folded into one quarter
  vec2 l = vec2((fract(am * 3.0 + k * 0.37) - 0.5) * 0.52, (fl - k) * 0.42) * r;   // three sparks to a quarter; each row turned a little
  float spark = clamp((0.050 * r - length(l)) / gPx + 0.5, 0.0, 1.0) * ss(0.3, 1.2, 0.050 * r / gPx);
  float ring = clamp((0.012 * r - abs(fract(fl) - 0.5) * 0.42 * r) / gPx + 0.5, 0.0, 1.0) * ss(0.4, 1.6, 0.012 * r / gPx);
  vec3 warm = mix(uPal[1], lead, 0.5);
  col += (mix(uPal[4], warm, mod(k, 2.0)) * spark + mix(warm, uPal[4], mod(floor(fl), 2.0)) * ring * 0.55)
       * ss(Rp, Rp * 0.80, r) * (0.90 + 0.40 * beat) * held;

  // the light at the far end. From afar a soft star; close to, the glare gives
  // way to the window itself, with light only round its rim: it never floods the frame
  float glare = exp(-max(r - uDisc, 0.0) / (0.1 * uDisc + 1.5 * gPx));
  col += GLOW * (exp(-r * r / 0.0035) * (0.55 + 0.35 * br) * uE[1] + 0.60 * glare) * held;
  return col;
}
`;

// A slow blink now and then, for as long as it has to wait. 0 open … 1 shut.
const blinkAt = (t) => { const tau = (((t - 4.3) % 6.1) + 6.1) % 6.1; return smooth(0, 0.22, tau) * (1 - smooth(0.30, 0.80, tau)); };

export default {
  id: 'sigil',
  chunk: CHUNK,
  bare: true,                 // no pillow kit
  ground: false,              // it stands on the bare void: the first mandala is the first world's
  diveAt: 0.5,
  lifeSec: 1.1,
  diveSec: 2.6,
  genome(seed, g) { g.fill(0); return g; },
  events(c, e) {
    e.fill(0);
    e[0] = Math.min(1, c.u * 4 + 0.15);                    // it unfolds as it wakes
    const w = Math.min(1, Math.max(0, (c.u - 0.5) / 0.5));
    e[1] = Math.exp(-w * 26);                              // the star's glare: gone early in the dive
    e[2] = 1 - blinkAt(c.t) * (1 - smooth(0.5, 0.53, c.u));   // the lids; no blink outlasts the start of the dive
    e[3] = smooth(0.4, 3.4, c.t);                          // how far the lotus round it has opened
    return e;                                              // the portal is the pupil, at the origin
  },
  frame(aspect, e, cam) { cam[0] = 0; cam[1] = 0; cam[2] = Math.min(0.74, aspect * 0.80); return cam; },
};
