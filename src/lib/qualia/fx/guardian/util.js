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

/**
 * Keeps the picture moving on a weak GPU by trading resolution for frame
 * rate. Pure: feed it the browser's own frame intervals (which slow down when
 * the GPU cannot keep up, and do not when the app merely caps how often it
 * draws) and it answers with a resolution scale.
 *
 *   frame(ms)   one browser frame took this long
 *   step(sec)   seconds since the last step(); returns the scale to render at
 *
 * It steps down quickly and back up warily, remembering a level that proved
 * too much (and waiting longer each time before trying it again), so it
 * settles instead of hunting. And if the lowest level is no faster than the
 * highest, resolution was never the problem (a 30 Hz display, a busy main
 * thread): it returns to full detail and leaves it alone.
 */
export function makeGovernor(levels = [1, 0.85, 0.72, 0.6, 0.5]) {
  const last = levels.length - 1;
  const hist = new Uint16Array(66);                  // frame intervals, 1 ms bins
  const retry = new Float64Array(levels.length);     // when each level may be tried again
  const wait = new Float64Array(levels.length);
  let ema, level, clock, slowFor, fastFor, quiet, emaAtFull, futileUntil, futileWait, longRun;
  function reset() {
    ema = 0; level = 0; clock = 0; slowFor = 0; fastFor = 0; quiet = 0; emaAtFull = 0; futileUntil = 0; futileWait = 300; longRun = 0;
    hist.fill(0); retry.fill(0); wait.fill(40);
  }
  reset();

  // The display's own frame time: the shortest interval seen often enough to be real.
  function refreshMs() {
    for (let b = 4; b < 64; b++) if (hist[b] + hist[b + 1] >= 8) return b + 0.5;
    return 16.7;
  }
  function moveTo(l) { level = l; slowFor = 0; fastFor = 0; quiet = 2.5; ema = 0; }

  return {
    get level() { return level; },
    get scale() { return levels[level]; },
    reset,
    /** The level just chosen could not be applied yet: judge nothing until it has been. */
    settle() { quiet = 2.5; slowFor = 0; fastFor = 0; },
    frame(ms) {
      if (!(ms > 0)) return;
      // one long frame is a stall (a tab switch, a collection) and says nothing; a run of them is the frame rate
      if (ms > 250) { if (++longRun < 3) return; ms = 250; } else longRun = 0;
      const b = Math.min(65, ms | 0);
      if (++hist[b] > 60000) for (let i = 0; i < hist.length; i++) hist[i] >>= 1;
      ema = ema ? ema + (ms - ema) * 0.08 : ms;
    },
    step(sec) {
      clock += sec;
      if (!ema) return levels[level];
      if (quiet > 0) { quiet -= sec; return levels[level]; }        // let a change settle before judging it
      if (clock < futileUntil) return levels[level];
      const slow = ema > 26;                                        // under ~38 frames a second
      const fast = ema < Math.max(19, refreshMs() * 1.15);
      if (slow) { slowFor += sec; fastFor = 0; } else if (fast) { fastFor += sec; slowFor = 0; } else { slowFor = 0; fastFor = 0; }
      if (slowFor > 1.5) {
        if (level === 0) emaAtFull = ema;
        if (level < last) {
          // this level is too much here: remember that, for longer each time
          retry[level] = clock + wait[level];
          wait[level] = Math.min(600, wait[level] * 2);
          moveTo(level + 1);
        } else if (emaAtFull && ema > emaAtFull * 0.85) {
          // a quarter of the pixels and no faster: it was never the resolution
          futileUntil = clock + futileWait;
          futileWait = Math.min(3600, futileWait * 4);
          retry.fill(0);
          moveTo(0);
        }
        slowFor = 0;
      } else if (fastFor > 8 && level > 0 && clock >= retry[level - 1]) {
        moveTo(level - 1);
      }
      return levels[level];
    },
  };
}
