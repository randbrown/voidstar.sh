// Looper auto level — pure math + constants, shared by looper-audio.js and
// scripts/check-qualia-looper-level.mjs.
//
// Each take plays on its own track and they all sum on the loop bus, so a
// stack gets louder with every layer: ~√N in RMS for unrelated parts, up to
// N× for parts played in time with each other. Auto level trims the bus by
// 1/N^LOOP_TRIM_EXP over the N audible voices. 0.35 is deliberately gentler
// than the freeze stack's 1/√N (0.5): net loudness still creeps up a little
// per layer (≈ +0.9 dB at 2, +1.8 dB at 4 for incoherent layers), so adding a
// part feels like adding, without the stack running away.
//
// Behind the trim the loop bus has its own lookahead limiter, LOOP_LIMITER_*
// below, a few dB under the rig ceiling (limiter.js LIMITER_CEILING_DB) so a
// coherent pile-up is caught on the loop bus instead of driving the shared rig
// limiter and ducking the live instrument with it.

export const LOOP_TRIM_EXP = 0.35;
export const LOOP_TRIM_MIN = 0.25;          // floor (−12 dB) however deep the stack

export const LOOP_LIMITER_CEILING_DB   = -4;
export const LOOP_LIMITER_LOOKAHEAD_MS = 1.5;   // same as the rig limiter: the bus delay is pre-compensated in the loop start
export const LOOP_LIMITER_RELEASE_MS   = 150;

/** Loop-bus gain factor for `n` audible voices (1 for 0 or 1). */
export function loopAutoTrim(n) {
  const k = Math.floor(Number(n) || 0);
  if (k <= 1) return 1;
  return Math.max(LOOP_TRIM_MIN, 1 / Math.pow(k, LOOP_TRIM_EXP));
}
