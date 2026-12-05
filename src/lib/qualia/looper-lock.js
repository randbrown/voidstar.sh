// Pure phrase-lock math for the looper's Strudel sync (no audio, no DOM — so
// scripts/check-qualia-looper-lock.mjs can exercise it under plain node).
//
// The model: every synced take remembers the Strudel cycle its head was
// captured on (`anchor`, an absolute cycle number). A loop spanning Lc cycles
// is "in lock" when, at Strudel cycle `pos`, it is playing loop phase
//   ((pos − anchor) mod Lc) / Lc.
// Strudel's cycle counter restarts at 0 on every ▶, but the PATTERN repeats on
// that same counter, so anchoring to the absolute cycle (mod the loop length)
// keeps a take on the same bar of the phrase across any stop/start on either
// side. Inputs are relative (pos/cps read "now"), so the math is portable
// between the looper's and Strudel's AudioContexts.

const EPS = 1e-6;

export function mod(a, m) {
  const r = a % m;
  return r < 0 ? r + m : r;
}

// Loop period in cycles. Snaps to an integer when it's within a hair of one
// (a "once" take at the cps it was recorded at is exactly N cycles, give or
// take float error), so the phase math doesn't creep.
export function loopCycles(loopDurSec, cps) {
  const lc = loopDurSec * cps;
  const r = Math.round(lc);
  return (r > 0 && Math.abs(lc - r) < 1e-3) ? r : lc;
}

// When to start a voice and at what phase. `pos`/`cps` are Strudel's audible
// cycle clock read now; `margin` is the scheduling lookahead (seconds).
//   immediate → start `margin` from now, dropped in mid-loop at the locked phase
//   otherwise → start on the next grid boundary (≡ 0 mod grid), at the phase the
//               loop should be at on that boundary (not always the head — that
//               was what landed takes a bar off the phrase after a restart)
// Returns { aheadSec, phase } with phase in [0, 1).
export function planLock({ pos, cps, anchor = 0, loopDurSec, grid = 1, immediate = false, margin = 0 }) {
  const N = grid > 0 ? grid : 1;
  let cycleAt;
  if (immediate) cycleAt = pos + margin * cps;
  else cycleAt = Math.ceil((pos + margin * cps) / N - EPS) * N;
  const aheadSec = (cycleAt - pos) / cps;
  const Lc = loopCycles(loopDurSec, cps);
  let phase = Lc > EPS ? mod(cycleAt - (anchor || 0), Lc) / Lc : 0;
  if (phase >= 1 - 1e-9) phase = 0;
  return { aheadSec, phase };
}

// Signed lock error in seconds (+ = the voice is AHEAD of where Strudel says it
// should be), wrapped to ±half a loop. `sinceStartSec` is how long ago the
// voice's phase-0 instant was (now − playStartAbs, in the looper's clock).
export function lockErrorSec({ pos, cps, anchor = 0, loopDurSec, sinceStartSec }) {
  if (!(loopDurSec > 0) || !(cps > 0)) return 0;
  const Lc = loopCycles(loopDurSec, cps);
  const expected = mod(pos - (anchor || 0), Lc) / Lc;
  const actual = mod(sinceStartSec, loopDurSec) / loopDurSec;
  let e = actual - expected;
  e -= Math.round(e);
  return e * loopDurSec;
}

// Record IN point: the next grid downbeat at or after `pos` — pushed on to a
// later one while it is closer than `minLead` cycles. A hands-free capture
// (Strudel's `track(name, cycles)`) needs that count-in: an evaluate landing
// 0.1 cycles before the bar line would otherwise start a take nobody can
// reach the instrument for.
export function recordInCycle(pos, grid = 1, minLead = 0) {
  const N = grid > 0 ? grid : 1;
  let c = Math.ceil(pos / N - EPS) * N + 0;   // + 0: no -0 on a cold start
  if (minLead > 0) while (c - pos < minLead - EPS) c += N;
  return c;
}

// The next time a take's loop wraps: the first cycle ≡ anchor (mod lenCycles)
// that is at least `minLead` cycles after `pos`. The rig voice and Strudel's
// own playback of the same take (the `tape()` sample, which starts a pass on
// exactly these cycles) hand over to each other here; `minLead` keeps the
// hand-over out of the window Strudel's scheduler has already queried.
export function nextLoopBoundary(pos, anchor = 0, lenCycles = 1, minLead = 0) {
  const N = lenCycles > 0 ? lenCycles : 1;
  const a = Number.isFinite(anchor) ? anchor : 0;
  return a + Math.ceil((pos + Math.max(0, minLead) - a) / N - EPS) * N + 0;
}

// Retro grab OUT point: the NEAREST grid boundary (like stop-record), which can
// be a little in the future when grab is pressed just before the downbeat —
// the caller waits for it instead of dropping back a whole grid unit (which
// threw away the phrase that was just played).
export function retroOutCycle(pos, grid = 1) {
  const N = grid > 0 ? grid : 1;
  return Math.round(pos / N) * N;
}

// Auto-length grab: walking back from OUT one block (= retro cyc) at a time,
// how many consecutive blocks hold real playing? Stops at the first block
// that doesn't, so a grab takes "everything you just played" in whole blocks
// rather than a fixed count. The block is cut into 50 ms windows; a window is
// "sounding" when its RMS (all channels) clears `thresh` (≈ −40 dBFS, so amp
// hiss stays under it), and a block counts only when at least `minFrac` of
// its windows sound. That fraction is what drops a pickup / lead-in note
// that just pokes into the end of the oldest block (it stays in the take's
// pre-roll, not the loop). Returns 0..maxBlocks.
export const AUDIBLE_RMS = 0.01;
export const AUDIBLE_MIN_FRAC = 0.25;
export function countAudibleBlocks(chans, outFrame, blockFrames, maxBlocks, sampleRate,
                                   thresh = AUDIBLE_RMS, minFrac = AUDIBLE_MIN_FRAC) {
  const win = Math.max(1, Math.round(0.05 * sampleRate));
  const t2 = thresh * thresh;
  let n = 0;
  for (let k = 1; k <= maxBlocks; k++) {
    const end = Math.round(outFrame - (k - 1) * blockFrames);
    const start = Math.max(0, Math.round(outFrame - k * blockFrames));
    const total = Math.floor((end - start) / win);
    if (total < 1) break;
    const need = Math.max(1, Math.ceil(total * minFrac));
    let sounding = 0;
    for (let w = start, i = 0; i < total && sounding < need; w += win, i++) {
      let sum = 0;
      for (const d of chans) for (let j = w; j < w + win; j++) sum += d[j] * d[j];
      if (sum / (win * chans.length) > t2) sounding++;
    }
    if (sounding < need) break;
    n = k;
  }
  return n;
}
