// Guardian — small pure helpers shared by the director and the worlds.

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
/** smoothstep, for either order of the edges. */
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** An envelope over a phase: up between a..b, down between c..d. */
export const env = (u, a, b, c, d) => smooth(a, b, u) * (1 - smooth(c, d, u));
/** Frame-rate independent approach factor: 1 - e^(-dt * rate). */
export const ease = (dt, rate) => 1 - Math.exp(-dt * rate);
const INK = /\S/;       // a string with something written in it (Number() makes 0 of a blank one)

/**
 * The guard for a number that comes from outside (a slider, the clock, a
 * camera): v if it is a finite number, or a string that spells one, held to
 * lo..hi; for anything else (NaN, Infinity, a blank or wordy string, null, an
 * object) the value passed as `was`: the last good one, or a default.
 *
 *   glow = num(p.glow, 0, 2, glow);      // a bad value costs the frame it came in, and nothing after
 */
export function num(v, lo, hi, was) {
  if (typeof v === 'string') v = INK.test(v) ? Number(v) : NaN;
  if (typeof v !== 'number' || v - v !== 0) return was;
  return v < lo ? lo : v > hi ? hi : v;
}

/** A small seeded generator (xorshift32): rng(seed)() → [0, 1). */
export function rng(seed) {
  let s = (Math.imul((seed | 0) ^ 0x9e3779b9, 2654435761) >>> 0) || 0x1234567;
  return () => {
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}
