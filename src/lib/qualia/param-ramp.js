// @ts-check
// One click-free way to move an AudioParam to a new value.
//
// The pattern it replaces —
//
//     param.cancelScheduledValues(t);
//     param.linearRampToValueAtTime(target, t + 0.04);
//
// — only ramps the FIRST time it runs on a param. A linear ramp interpolates
// from the previous event on the param's timeline, and after the first call
// that previous event is the end of the last ramp, seconds or minutes in the
// past. The param is therefore already (almost) at `target` the instant the
// call lands: a step, which on a gain is a click. Anchoring the timeline at
// "now, at the value it has now" makes every call a real ramp.

/**
 * Ramp `param` linearly from its current value to `target` over `seconds`,
 * starting at `now` (the owning context's currentTime). Falls back to a plain
 * set if the param refuses automation.
 * @param {AudioParam} param
 * @param {number} target
 * @param {number} now
 * @param {number} [seconds]
 */
export function rampParam(param, target, now, seconds = 0.04) {
  try {
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(target, now + seconds);
  } catch {
    try { param.value = target; } catch {}
  }
}
