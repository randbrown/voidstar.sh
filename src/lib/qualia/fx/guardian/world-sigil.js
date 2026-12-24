// Guardian — the sigil: a small luminous eye on the void. It is on screen for
// the first moments, while the big world shaders build, and the first world
// arrives through its pupil. Tiny on purpose (it has to build instantly) and
// it does without the pillow kit.

const CHUNK = /* glsl */`
vec3 world(vec2 q) {
  float r = length(q);
  float a = atan(q.x, q.y);
  float breathe = 0.5 + 0.5 * sin(uTime * 0.9);
  float open = uE[0];
  float R = (0.40 + 0.02 * breathe + 0.04 * uAudio.x) * open;
  vec3 c = vec3(0.004, 0.004, 0.016);
  // the iris: a ring, its fibres, and a wreath of twelve petals
  c += uPal[4] * ss(0.030, 0.0, abs(r - R)) * 1.5;
  c += uPal[3] * ss(R, R * 0.30, r) * ss(0.10, 0.18, r) * (0.5 + 0.5 * cos(a * 36.0 + uTime * 0.2)) * 0.45;
  float pr = (0.60 + 0.11 * abs(cos(a * 6.0 + uTime * 0.07))) * open;
  c += uPal[1] * ss(0.022, 0.0, abs(r - pr)) * 0.9;
  c += uPal[6] * ss(0.012, 0.0, abs(r - pr * 1.22)) * 0.5 * (0.5 + 0.5 * cos(a * 12.0 - uTime * 0.3));
  // the pupil: from afar a soft star; close to, the glare gives way to the
  // window itself (light the size of the disc, so it never floods the frame)
  c += GLOW * exp(-r * r / 0.0035) * (0.7 + 0.5 * breathe) * open * uE[1];
  float rd = r / max(uDisc, 1e-6);
  c += GLOW * (0.55 * exp(-rd / 2.2) + 0.10 * exp(-rd / 9.0));
  return c;
}
`;

export default {
  id: 'sigil',
  chunk: CHUNK,
  bare: true,                 // no pillow kit
  diveAt: 0.5,
  lifeSec: 1.1,
  diveSec: 2.6,
  genome(seed, g) { g.fill(0); return g; },
  events(c, e) {
    e.fill(0);
    e[0] = Math.min(1, c.u * 4 + 0.15);     // opens as it wakes
    const w = Math.min(1, Math.max(0, (c.u - 0.5) / 0.5));
    e[1] = Math.exp(-w * 26);                // the star's glare: gone early in the dive
    return e;                                // the portal is the pupil, at the origin
  },
  frame(aspect, e, cam) { cam[0] = 0; cam[1] = 0; cam[2] = Math.min(0.78, aspect / 0.72); return cam; },
};
