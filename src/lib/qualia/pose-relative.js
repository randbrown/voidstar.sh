// Relative pose — how the performer is MOVING, not where they are.
//
// A seated pedal-steel player, a singer on a mic stand, a drummer: all locked
// in place on stage. The absolute pose.* channels (pose-features.js) then sit
// at a constant offset — "head left of centre", forever — and stop being a
// useful control. This tracker turns the same body features into movement
// relative to the performer's own resting pose:
//
//   · every feature is measured against a slow-following BASELINE (its own
//     recent average, ~6 s), so wherever and however the performer sits reads
//     as neutral (0) and only a change from that registers;
//   · a held change is forgotten at the same rate — lean right and stay there
//     and the channel rises, then eases back to 0 as "right" becomes the new
//     neutral. Movement drives it; stillness always returns to rest;
//   · offsets are measured in SHOULDER WIDTHS, so the response is the same
//     whether the camera is one metre away or five;
//   · `motion` is a plain energy envelope — how fast the head and hands are
//     travelling — for the cases where direction doesn't matter.
//
// Sign conventions match the absolute channels they shadow, so swapping
// `pose.head.x` for `pose.rel.head.x` keeps the same sense of direction:
//   headX         mirrored — moving screen-right → +
//   headY         moving down → +
//   shoulderRoll  right shoulder dropping → +
//   shoulderSpan  growing (leaning toward the camera) → +
//   wristSpread   hands moving apart → +
//   wristMidY     hands rising → −
//   motion        [0, 1] movement energy, fast attack / slow release
//
// Never snaps: the first sight of a performer (and any re-entry after a long
// gap) seeds the baseline at their current pose, so the channels start at 0;
// a tracking dropout eases every output back to 0; and the outputs are slewed
// so the ~15 fps pose detections don't stair-step a 60 fps render.
//
// Pure and allocation-free per update — the modulation engine runs one
// instance per performer every frame (see modulation.js), and
// scripts/check-qualia-pose-relative.mjs exercises it headlessly.

const SHOULDER_VIS = 0.40;
const HEAD_VIS     = 0.30;
const WRIST_VIS    = 0.30;
const MIN_CONF     = 0.25;

const DEFAULTS = {
  baselineTau: 6.0,    // s — how slowly "neutral" follows the performer
  slewTau:     0.12,   // s — output smoothing (hides the detection cadence)
  releaseTau:  0.60,   // s — ease-to-zero on dropout, and the motion release
  reseedAfter: 3.0,    // s absent before the next sighting re-seeds the baseline
  // Full-scale (±1) excursions, in shoulder widths unless noted.
  headRange:   0.75,
  rollRange:   0.35,   // radians (~20°)
  spanRange:   0.26,   // natural log of the size ratio (~±30 %)
  spreadRange: 1.20,
  liftRange:   1.00,
  motionTau:   0.10,   // s — velocity smoothing (cancels detector jitter)
  motionDead:  0.15,   // shoulder widths / s swallowed as stillness
  motionFull:  1.60,   // shoulder widths / s that reads as motion = 1
};

const clamp1 = (v) => (v < -1 ? -1 : v > 1 ? 1 : v);

/**
 * @param {Partial<typeof DEFAULTS>} [opts]
 * @returns {{
 *   update: (person: object|null, timestampMs: number|null, dt: number) => object,
 *   reset: () => void,
 *   values: { headX:number, headY:number, shoulderRoll:number, shoulderSpan:number,
 *             wristSpread:number, wristMidY:number, motion:number, presence:number },
 * }}
 */
export function createPoseRelative(opts) {
  const o = { ...DEFAULTS, ...(opts || {}) };

  // Outputs (slewed). `presence` is 0..1 — how much a performer is in frame.
  const values = {
    headX: 0, headY: 0, shoulderRoll: 0, shoulderSpan: 0,
    wristSpread: 0, wristMidY: 0, motion: 0, presence: 0,
  };
  // Unslewed targets the outputs chase.
  const target = { headX: 0, headY: 0, shoulderRoll: 0, shoulderSpan: 0, wristSpread: 0, wristMidY: 0 };
  // Baselines (the performer's own resting pose) + whether each is seeded.
  const base = { hx: 0, hy: 0, roll: 0, lnSpan: 0, spread: 0, midY: 0 };
  let seeded = false, wristSeeded = false, headSeeded = false, shoulderSeeded = false;
  let absentFor = Infinity;      // s since the performer was last tracked
  // Previous detection (for speed) — only compared across real detections.
  const prev = { ts: 0, has: false, hx: 0, hy: 0, lx: 0, ly: 0, rx: 0, ry: 0, wrists: false };
  // Smoothed velocity VECTORS (frame units / s) for the head and each wrist.
  const vel = { hx: 0, hy: 0, lx: 0, ly: 0, rx: 0, ry: 0 };
  let motionTarget = 0;
  let sinceDetect = 0;           // s since the last fresh detection

  function reset() {
    for (const k in values) values[k] = 0;
    for (const k in target) target[k] = 0;
    seeded = wristSeeded = headSeeded = shoulderSeeded = false;
    absentFor = Infinity;
    prev.has = false; prev.ts = 0;
    for (const k in vel) vel[k] = 0;
    motionTarget = 0; sinceDetect = 0;
  }

  function update(person, timestampMs, dt) {
    if (!(dt > 0)) dt = 1 / 60;
    if (dt > 0.25) dt = 0.25;
    const tracked = !!person && (person.confidence == null || person.confidence >= MIN_CONF);

    if (!tracked) {
      absentFor += dt;
      // Forget the resting pose once they've really gone, so whoever walks
      // back in (possibly somewhere else) starts from a clean neutral.
      if (absentFor > o.reseedAfter) seeded = wristSeeded = headSeeded = shoulderSeeded = false;
      prev.has = false;
      for (const k in vel) vel[k] = 0;
      motionTarget = 0;
      for (const k in target) target[k] = 0;
    } else {
      absentFor = 0;
      const h = person.head, sL = person.shoulders?.l, sR = person.shoulders?.r;
      const wL = person.wrists?.l, wR = person.wrists?.r;
      const headOk = !!h && (h.visibility ?? 1) >= HEAD_VIS;
      const shOk = !!sL && !!sR && (sL.visibility ?? 1) >= SHOULDER_VIS && (sR.visibility ?? 1) >= SHOULDER_VIS;
      const wrOk = !!wL && !!wR && (wL.visibility ?? 1) >= WRIST_VIS && (wR.visibility ?? 1) >= WRIST_VIS;

      // A detection is "fresh" when its timestamp moved (pose runs slower than
      // render). Callers without a timestamp get every call treated as fresh.
      const fresh = timestampMs == null || timestampMs !== prev.ts;
      const kBase = 1 - Math.exp(-dt / o.baselineTau);

      // Shoulder width is the ruler for everything else. Until shoulders have
      // been seen, fall back to a typical webcam span so head motion still reads.
      let span = 0.25;
      if (shOk) {
        const dx = sR.x - sL.x, dy = sR.y - sL.y;
        const s = Math.hypot(dx, dy);
        if (s > 0.02) {
          const lnS = Math.log(s);
          const roll = Math.atan2(dy, Math.abs(dx) + 1e-6);
          if (!shoulderSeeded) { base.lnSpan = lnS; base.roll = roll; shoulderSeeded = true; }
          target.shoulderSpan = clamp1((lnS - base.lnSpan) / o.spanRange);
          target.shoulderRoll = clamp1((roll - base.roll) / o.rollRange);
          base.lnSpan += (lnS - base.lnSpan) * kBase;
          base.roll   += (roll - base.roll) * kBase;
        }
      } else {
        target.shoulderSpan = 0; target.shoulderRoll = 0;
      }
      if (shoulderSeeded) span = Math.exp(base.lnSpan);

      if (headOk) {
        const hx = 1 - h.x, hy = h.y;          // mirrored, like pose.head.x
        if (!headSeeded) { base.hx = hx; base.hy = hy; headSeeded = true; }
        target.headX = clamp1((hx - base.hx) / (span * o.headRange));
        target.headY = clamp1((hy - base.hy) / (span * o.headRange));
        base.hx += (hx - base.hx) * kBase;
        base.hy += (hy - base.hy) * kBase;
      } else {
        target.headX = 0; target.headY = 0;
      }

      if (wrOk) {
        const spread = Math.hypot(wR.x - wL.x, wR.y - wL.y) / span;
        const midY = (wL.y + wR.y) * 0.5;
        if (!wristSeeded) { base.spread = spread; base.midY = midY; wristSeeded = true; }
        target.wristSpread = clamp1((spread - base.spread) / o.spreadRange);
        target.wristMidY   = clamp1((midY - base.midY) / (span * o.liftRange));
        base.spread += (spread - base.spread) * kBase;
        base.midY   += (midY - base.midY) * kBase;
      } else {
        target.wristSpread = 0; target.wristMidY = 0;
      }
      seeded = headSeeded || shoulderSeeded;

      // Movement energy: how fast the head and hands are travelling, in
      // shoulder widths per second. Measured across real detections only (with
      // the detection-to-detection dt), so a landmark held between detections
      // never reads as a stop. Each joint's velocity is smoothed as a VECTOR
      // before its length is taken: detector jitter on a still body points a
      // different way every detection and cancels, a real movement doesn't.
      sinceDetect += dt;
      if (fresh) {
        const pdt = timestampMs == null
          ? dt
          : (prev.ts ? Math.min(0.5, Math.max(0.02, (timestampMs - prev.ts) / 1000)) : 0);
        if (prev.has && pdt > 0 && headOk) {
          const kv = 1 - Math.exp(-pdt / o.motionTau);
          vel.hx += ((h.x - prev.hx) / pdt - vel.hx) * kv;
          vel.hy += ((h.y - prev.hy) / pdt - vel.hy) * kv;
          let speed = Math.hypot(vel.hx, vel.hy);
          if (wrOk && prev.wrists) {
            vel.lx += ((wL.x - prev.lx) / pdt - vel.lx) * kv;
            vel.ly += ((wL.y - prev.ly) / pdt - vel.ly) * kv;
            vel.rx += ((wR.x - prev.rx) / pdt - vel.rx) * kv;
            vel.ry += ((wR.y - prev.ry) / pdt - vel.ry) * kv;
            // whichever is busier, the head or the hands
            const hands = 0.5 * (Math.hypot(vel.lx, vel.ly) + Math.hypot(vel.rx, vel.ry));
            if (hands > speed) speed = hands;
          } else {
            vel.lx = vel.ly = vel.rx = vel.ry = 0;
          }
          const m = (speed / span - o.motionDead) / (o.motionFull - o.motionDead);
          motionTarget = m < 0 ? 0 : m > 1 ? 1 : m;
        } else {
          for (const k in vel) vel[k] = 0;
          motionTarget = 0;
        }
        if (headOk) { prev.hx = h.x; prev.hy = h.y; }
        prev.wrists = wrOk;
        if (wrOk) { prev.lx = wL.x; prev.ly = wL.y; prev.rx = wR.x; prev.ry = wR.y; }
        prev.has = headOk;
        prev.ts = timestampMs == null ? prev.ts + 1 : timestampMs;
        sinceDetect = 0;
      } else if (sinceDetect > 0.6) {
        for (const k in vel) vel[k] = 0;
        motionTarget = 0;          // detections stalled — don't hold a stale speed
      }
    }

    // Presence fades in/out (~0.4 s) so consumers can cross-fade to an idle
    // behaviour instead of switching.
    const pk = 1 - Math.exp(-dt / 0.4);
    values.presence += ((tracked && seeded ? 1 : 0) - values.presence) * pk;

    // Slew the outputs: quick when tracked, the slower release on dropout.
    const k = 1 - Math.exp(-dt / (tracked ? o.slewTau : o.releaseTau));
    values.headX        += (target.headX        - values.headX)        * k;
    values.headY        += (target.headY        - values.headY)        * k;
    values.shoulderRoll += (target.shoulderRoll - values.shoulderRoll) * k;
    values.shoulderSpan += (target.shoulderSpan - values.shoulderSpan) * k;
    values.wristSpread  += (target.wristSpread  - values.wristSpread)  * k;
    values.wristMidY    += (target.wristMidY    - values.wristMidY)    * k;
    // Motion: fast attack, slow release.
    if (motionTarget > values.motion) values.motion += (motionTarget - values.motion) * (1 - Math.exp(-dt / 0.08));
    else values.motion += (motionTarget - values.motion) * (1 - Math.exp(-dt / o.releaseTau));
    return values;
  }

  return { update, reset, values };
}
