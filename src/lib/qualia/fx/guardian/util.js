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

// n things in an order drawn from a seed (one buffer, written afresh by every call).
const order = new Int8Array(16);
function shuffled(seed, n) {
  const r = rng(seed);
  for (let i = 0; i < n; i++) order[i] = i;
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = order[i]; order[i] = order[j]; order[j] = t; }
}
/**
 * Whose turn it is, of n things (3 to 16) that take turns for ever: every one
 * once per round, each round in an order of its own drawn from the seed, and
 * never the same one twice running. nth: how many turns came before.
 */
export function turn(seed, nth, n) {
  const round = Math.floor(nth / n), pos = nth - round * n;
  let last = -1;
  if (round > 0) { shuffled(seed + (round - 1) * 7 + 1, n); last = order[n - 1]; }
  shuffled(seed + round * 7 + 1, n);
  // (with three or more, swapping a round's first two never moves its last)
  if (order[0] === last) { const t = order[0]; order[0] = order[1]; order[1] = t; }
  return order[pos];
}
