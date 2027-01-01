// Pose smoothing curve — the pure half of pose.js's adaptive low-pass.
//
// Each detection, every joint eases toward its fresh position by
//   alpha = clamp(minA + error × slope, ≤ maxA)
// where `error` is how far the fresh joint is from the smoothed one (frame
// units). A joint at rest gets the floor (jitter dies), a joint that has
// really moved gets the cap (it catches up). The smoothing amount k picks the
// floor and the cap.
//
//   k      floor   cap    at 15 detections/s: a big move is 90 % done in…   rest jitter let through
//   0      1.00    1.00   one detection (raw landmarks)                      100 %
//   0.5    0.31    0.86   0.13 s — the old default; quick, visibly nervous   ~70 %
//   1      0.03    0.25   0.6 s  — the old maximum, now the default          ~30 %
//   1.5    0.017   0.14   ~1 s   — glides                                    ~22 %
//   2      0.01    0.08   ~1.9 s — drifts after the body                     ~16 %
// (Per detection, so at 30 detections/s the times halve.)
//
// 0…1 is the curve the slider always had, so saved settings, qualems and
// patterns mean what they meant. 1…2 was added in Jan 2027: the old top was
// only where the slider happened to stop — the filter has no natural maximum
// short of never moving — and it is where the performer parked it every time.
// Past 1 the floor and cap fall geometrically and the slope falls with the
// cap, so the "has it really moved" threshold stays at ~1 % of the frame.

export const SMOOTH_MAX = 2;
export const SMOOTH_DEFAULT = 1;

const SLOPE = 22;
const FLOOR_AT_1 = 0.03, FLOOR_AT_2 = 0.01;
const CAP_AT_1 = 0.25, CAP_AT_2 = 0.08;

export function clampSmoothing(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(SMOOTH_MAX, n)) : SMOOTH_DEFAULT;
}

/** Filter coefficients for smoothing amount k (0…SMOOTH_MAX). */
export function smoothingCurve(k) {
  k = clampSmoothing(k);
  if (k <= 1) {
    return {
      minA: Math.pow(1 - k, 1.8) * (1 - FLOOR_AT_1) + FLOOR_AT_1,
      maxA: Math.pow(1 - k, 0.3) * (1 - CAP_AT_1) + CAP_AT_1,
      slope: SLOPE,
    };
  }
  const u = k - 1;
  const maxA = CAP_AT_1 * Math.pow(CAP_AT_2 / CAP_AT_1, u);
  return {
    minA: FLOOR_AT_1 * Math.pow(FLOOR_AT_2 / FLOOR_AT_1, u),
    maxA,
    slope: SLOPE * (maxA / CAP_AT_1),
  };
}
