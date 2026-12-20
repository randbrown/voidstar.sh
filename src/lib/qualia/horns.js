// Metal horns 🤘 — hand-gesture classification + debounce, the pure half of
// the horns feature (node-testable; see scripts/check-qualia-horns.mjs).
//
// Input is MediaPipe HandLandmarker output: 21 normalized landmarks per hand
// (wrist 0, then thumb 1-4, index 5-8, middle 9-12, ring 13-16, pinky 17-20,
// each finger MCP→PIP→DIP→TIP). Classification is geometric — index + pinky
// extended, middle + ring curled — so it needs no extra model beyond the
// landmarker. The thumb is deliberately ignored: 🤘 and 🤟 both count.
// How generous the gate is comes from a sensitivity knob (hornsThresholds):
// loose catches a sloppy horn at stage distance, strict keeps clutter in an
// empty room from reading as a hand throwing horns.
//
// All distances are 2D (z from a single camera is too noisy to gate on) and
// normalized by the wrist→middle-MCP span, so the check is scale-, mirror-
// and rotation-invariant — a raised fist reads the same at 2 m and at 6 m,
// on either hand, camera mirrored or not.
//
// The detector half is a small state machine: a horn must be HELD for
// holdMs before it fires (single-frame flickers never trigger), then the
// gesture must drop out for rearmMs before it can fire again (a held horn
// is one event, not one per detection), with a refractory floor between
// fires as a belt-and-braces rate limit. Timestamps come from the caller so
// the whole thing stays deterministic under test.

const WRIST = 0;
const INDEX_PIP = 6,  INDEX_TIP = 8;
const MIDDLE_MCP = 9, MIDDLE_PIP = 10, MIDDLE_TIP = 12;
const RING_PIP = 14,  RING_TIP = 16;
const PINKY_PIP = 18, PINKY_TIP = 20;

function dist(a, b) {
  const dx = a.x - b.x, dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}

// Classifier thresholds. LOOSE is the original stage-generous gate (and the
// default for a bare isHornsHand call); hornsThresholds(sensitivity) slides
// between STRICT (0) and LOOSE (1). Phantom horns in an empty room come from
// the low-confidence palm detector finding "hands" in clutter, so turning
// sensitivity down raises both the finger-shape bars AND the minimum hand
// confidence (MediaPipe's handedness score) a detection needs.
//   index / pinky  minimum reach past the PIP (extended)
//   curl           maximum reach for middle + ring (curled)
//   minScore       minimum handedness score (0 = ungated)
const LOOSE  = { index: 0.28, pinky: 0.18, curl: 0.08, minScore: 0 };
const STRICT = { index: 0.48, pinky: 0.34, curl: -0.04, minScore: 0.9 };
export const DEFAULT_HORNS_SENSITIVITY = 0.5;

/** sensitivity 0 (strict) … 1 (loose) → classifier thresholds. */
export function hornsThresholds(sensitivity = DEFAULT_HORNS_SENSITIVITY) {
  let s = Number(sensitivity);
  if (!Number.isFinite(s)) s = DEFAULT_HORNS_SENSITIVITY;
  s = Math.min(1, Math.max(0, s));
  const mix = (k) => STRICT[k] + (LOOSE[k] - STRICT[k]) * s;
  return { index: mix('index'), pinky: mix('pinky'), curl: mix('curl'), minScore: mix('minScore') };
}

/**
 * One hand's 21 landmarks → is it throwing horns?
 * Extension is measured as how far the fingertip reaches beyond its PIP
 * joint (relative to the wrist, normalized by hand size): an extended
 * finger's tip is well past the PIP; a curled finger folds its tip back
 * level with — or inside — the PIP. Pinkies are shorter, so their bar is
 * lower; the curl bar leaves slack for loosely-tucked middle/ring.
 * `th` comes from hornsThresholds(); omitted = the original loose gate.
 */
export function isHornsHand(lm, th = LOOSE) {
  if (!Array.isArray(lm) || lm.length < 21) return false;
  const size = dist(lm[WRIST], lm[MIDDLE_MCP]);
  if (!(size > 1e-4)) return false;
  const reach = (tip, pip) => (dist(lm[tip], lm[WRIST]) - dist(lm[pip], lm[WRIST])) / size;
  return reach(INDEX_TIP, INDEX_PIP) > th.index
      && reach(PINKY_TIP, PINKY_PIP) > th.pinky
      && reach(MIDDLE_TIP, MIDDLE_PIP) < th.curl
      && reach(RING_TIP, RING_PIP) < th.curl;
}

/** A hand's detection confidence: its top handedness score (null = unknown). */
function handScore(handedness, i) {
  const c = handedness?.[i];
  const sc = Array.isArray(c) ? c[0]?.score : c?.score;
  return Number.isFinite(sc) ? sc : null;
}

/**
 * Where the 🤘 is and which way it points, for the logo pop-out: the origin
 * is the midpoint of the two raised fingertips (index + pinky), the heading
 * runs wrist → origin — out along the forearm, away from the body. Raw
 * landmark space (normalized camera coords); the caller maps both points to
 * the screen (mirror / rotation / pose scale) and takes the heading there.
 * → { x, y, wx, wy } (origin + wrist), or null for a malformed hand.
 */
export function hornsAnchor(lm) {
  if (!Array.isArray(lm) || lm.length < 21) return null;
  const a = lm[INDEX_TIP], b = lm[PINKY_TIP], w = lm[WRIST];
  if (![a, b, w].every((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y))) return null;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, wx: w.x, wy: w.y };
}

/** The first hand in a detection result that's throwing horns, or null. */
export function findHornsHand(hands, th = LOOSE, handedness = null) {
  if (!Array.isArray(hands)) return null;
  for (let i = 0; i < hands.length; i++) {
    const sc = handScore(handedness, i);
    if (sc !== null && sc < th.minScore) continue;
    if (isHornsHand(hands[i], th)) return hands[i];
  }
  return null;
}

/**
 * Debounced horns detector. Feed it every hand-detection result (an array
 * of per-hand landmark arrays — empty is fine) with its timestamp and,
 * optionally, the matching handedness array (for the confidence gate); it
 * returns { fired, active, count }. `fired` is true exactly once per
 * distinct raised-horns event.
 *
 * @param {{holdMs?:number, rearmMs?:number, refractoryMs?:number,
 *          missGraceMs?:number, sensitivity?:number}} [opts]
 *   sensitivity  0 (strict) … 1 (loose) classifier gate; omitted = loose
 *   holdMs       gesture must persist this long before firing (default 250)
 *   rearmMs      gesture must be gone this long before it can fire again
 *                (default 600)
 *   refractoryMs hard floor between fires (default 2000)
 *   missGraceMs  a single missed detection inside this window doesn't reset
 *                the hold — hand tracking flickers (default 300)
 */
export function createHornsDetector(opts = {}) {
  let holdMs       = 250;
  let rearmMs      = 600;
  let refractoryMs = 2000;
  let missGraceMs  = 300;
  let th           = LOOSE;
  function configure(o = {}) {
    const num = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.max(0, Number(v)) : d);
    holdMs       = num(o.holdMs, holdMs);
    rearmMs      = num(o.rearmMs, rearmMs);
    refractoryMs = num(o.refractoryMs, refractoryMs);
    missGraceMs  = num(o.missGraceMs, missGraceMs);
    if ('sensitivity' in o) th = hornsThresholds(o.sensitivity);
  }
  configure(opts);

  let since = null;       // first sighting of the current hold (null = none)
  let lastSeen = -1e9;    // last sighting (for miss grace + re-arm)
  let firedAt = -1e9;
  let armed = true;
  let count = 0;

  return {
    update(hands, t, handedness = null) {
      const seen = findHornsHand(hands, th, handedness) !== null;
      if (seen) {
        if (since === null) since = t;
        lastSeen = t;
      } else {
        if (since !== null && t - lastSeen > missGraceMs) since = null;
        if (t - lastSeen >= rearmMs) armed = true;
      }
      let fired = false;
      if (armed && since !== null && lastSeen - since >= holdMs && t - firedAt >= refractoryMs) {
        fired = true;
        armed = false;
        firedAt = t;
        count++;
      }
      return { fired, active: since !== null, count };
    },
    /** Live-retune (holdMs / rearmMs / refractoryMs / missGraceMs / sensitivity). */
    configure,
    /** The current classifier thresholds (for findHornsHand on fire). */
    thresholds: () => th,
    /** Drop any hold in progress (e.g. on pause) — the next sighting starts
     *  a fresh hold. Fire count and refractory clock are kept. */
    reset() { since = null; lastSeen = -1e9; armed = true; },
    /** Currently inside a held horns gesture? */
    active: () => since !== null,
    /** Total fires since creation. */
    count: () => count,
  };
}
