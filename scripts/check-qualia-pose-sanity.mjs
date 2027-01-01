// Smoke tests for the body-pose sanity helpers (src/lib/qualia/pose-sanity.js):
//   node scripts/check-qualia-pose-sanity.mjs
//
// The cases come from real BlazePose output on two performer frames (Dec
// 2026): a dim close-up under a wide-brim hat, and the same performer with no
// hat. The hat frame returned a collapsed ghost (every joint within ~0.01 of
// the brim) that the VIDEO tracker locked onto, plus "shoulders at the chin"
// bodies; both frames returned two or three near-duplicates of the performer
// whose count changed from frame to frame.

import { smoothingCurve, clampSmoothing, SMOOTH_MAX, SMOOTH_DEFAULT } from '../src/lib/qualia/pose-smooth.js';
import { isPlausibleBody, isUpright, dedupeBodies, cleanBodies, matchBodies, samePerson, nearHands } from '../src/lib/qualia/pose-sanity.js';

let failed = 0;
function check(name, cond, detail = '') {
  if (cond) console.log(`  ok   ${name}`);
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}
function section(title) { console.log(`\n${title}`); }

// 33 landmarks from the five that matter; the rest sit at the torso centre.
function body({ n, sL, sR, hL, hR, vis = 0.9 }) {
  const c = { x: (sL[0] + sR[0]) / 2, y: (sL[1] + sR[1]) / 2 };
  const lms = Array.from({ length: 33 }, () => ({ x: c.x, y: c.y, z: 0, visibility: vis }));
  const put = (i, [x, y]) => { lms[i] = { x, y, z: 0, visibility: vis }; };
  put(0, n); put(11, sL); put(12, sR); put(23, hL); put(24, hR);
  return lms;
}
const shift = (lms, dx, dy) => lms.map(l => ({ ...l, x: l.x + dx, y: l.y + dy }));

// No-hat frame, full model: a good body.
const good = body({ n: [0.51, 0.36], sL: [0.67, 0.53], sR: [0.43, 0.56], hL: [0.65, 1.05], hR: [0.47, 1.06] });
// Its near-duplicate (same frame, second result).
const goodDup = body({ n: [0.51, 0.35], sL: [0.64, 0.51], sR: [0.41, 0.53], hL: [0.62, 0.96], hR: [0.45, 0.97], vis: 0.8 });
// Hat frame, lite model, VIDEO mode: the collapsed ghost it locked onto.
const ghost = body({ n: [0.32, 0.31], sL: [0.32, 0.32], sR: [0.32, 0.33], hL: [0.37, 0.37], hR: [0.36, 0.37] });
// Head sitting on the shoulder line.
const chin = body({ n: [0.51, 0.43], sL: [0.58, 0.42], sR: [0.45, 0.46], hL: [0.57, 0.64], hR: [0.49, 0.65] });
// Hat frame, lifted: the real performer, nose put low by the brim's shadow.
const hatted = body({ n: [0.49, 0.46], sL: [0.66, 0.48], sR: [0.40, 0.54], hL: [0.62, 0.80], hR: [0.44, 0.81] });
// Hat frame, brightened: shoulders above the hips are below the head (hips up).
const flipped = body({ n: [0.48, 0.39], sL: [0.58, 0.36], sR: [0.40, 0.36], hL: [0.53, 0.27], hR: [0.45, 0.27] });
// A body seen on its side (camera turned 90°): head to the right of the shoulders.
const sideways = body({ n: [0.75, 0.5], sL: [0.6, 0.38], sR: [0.6, 0.62], hL: [0.2, 0.4], hR: [0.2, 0.6] });

section('plausibility');
check('real body passes', isPlausibleBody(good));
check('collapsed ghost is rejected', !isPlausibleBody(ghost));
check('head on the shoulder line is rejected', !isPlausibleBody(chin));
check('a hatted performer with a low nose passes', isPlausibleBody(hatted));
check('hips on the head side are rejected', !isPlausibleBody(flipped));
check('a rotated camera still passes', isPlausibleBody(sideways));
check('missing landmarks are rejected', !isPlausibleBody(good.slice(0, 20)));

section('upright');
// Hat frame with the auto boost: a body laid on its side, shoulders stacked
// vertically beside the head. Its shape is fine; its direction is not.
const laidDown = body({ n: [0.63, 0.40], sL: [0.65, -0.11], sR: [0.71, 0.19], hL: [1.0, 0.0], hR: [1.0, 0.2] });
check('upright body passes on an unrotated camera', isUpright(good));
check('a body the model laid sideways is rejected', !isUpright(laidDown));
check('a performer leaning over the gear still passes',
  isUpright(body({ n: [0.62, 0.42], sL: [0.67, 0.53], sR: [0.43, 0.56], hL: [0.65, 1.05], hR: [0.47, 1.06] })));
check('a camera turned 90° passes with its own "up"', isUpright(sideways, 1, 0) && !isUpright(sideways));

section('duplicates');
const d = dedupeBodies([goodDup, good]);
check('two copies of one performer fold into one', d.length === 1, `got ${d.length}`);
check('the more confident copy stays', d[0] === good);
const other = shift(good, -0.4, 0);
check('two people side by side both stay', dedupeBodies([good, other]).length === 2);
check('cleanBodies drops the ghost and folds the copies',
  cleanBodies([ghost, good, chin, goodDup]).length === 1);

// Close-up at a desk (Jan 2027): the performer fills the frame, shoulders at
// the bottom edge. Two reads agree on the face and disagree on the shoulders.
const closeUp  = body({ n: [0.515, 0.57], sL: [0.67, 0.69], sR: [0.43, 0.71], hL: [0.66, 1.30], hR: [0.45, 1.31] });
const closeDup = body({ n: [0.510, 0.575], sL: [0.72, 0.93], sR: [0.44, 0.96], hL: [0.70, 1.45], hR: [0.46, 1.46], vis: 0.6 });
check('the close-up copies are over half a span apart at the shoulders',
  Math.hypot(0.55 - 0.58, 0.70 - 0.945) > 0.28 * 0.5);
check('same head, different shoulders is one person', samePerson(closeUp, closeDup));
check('…and folds to the confident copy', dedupeBodies([closeDup, closeUp]).length === 1 && dedupeBodies([closeDup, closeUp])[0] === closeUp);
{
  // Someone standing behind: a small body whose head sits right beside the
  // performer's in 2D (within the head radius), shoulders well clear.
  const behind = body({ n: [0.47, 0.53], sL: [0.50, 0.57], sR: [0.44, 0.57], hL: [0.49, 0.69], hR: [0.45, 0.69] });
  check('a much smaller body behind the performer stays a person', !samePerson(closeUp, behind) && dedupeBodies([closeUp, behind]).length === 2);
  check('two people side by side are not the same person', !samePerson(good, other));
}

section('matching');
{
  // The shoulder estimate jumps by more than a span while the head stays put:
  // the fresh body must take the tracked slot, not join as a second skeleton.
  const jumped = body({ n: [0.515, 0.57], sL: [0.74, 1.00], sR: [0.42, 1.02], hL: [0.70, 1.5], hR: [0.46, 1.5] });
  const { slots, extra } = matchBodies([jumped], [closeUp]);
  check('a shoulder jump under a steady head keeps the slot', slots[0] === 0 && extra.length === 0, JSON.stringify({ slots, extra }));
}
{
  const prev = [good, other];
  // The model returns them in the other order this frame, slightly moved.
  const fresh = [shift(other, 0.01, 0), shift(good, -0.01, 0.01)];
  const { slots, extra } = matchBodies(fresh, prev);
  check('each person keeps their slot when the model swaps the order', slots[0] === 1 && slots[1] === 0, JSON.stringify(slots));
  check('nobody is left over', extra.length === 0);
}
{
  const { slots, extra } = matchBodies([other], [good]);
  check('a different person far away does not take slot 0', slots[0] === -1 && extra[0] === 0);
}
{
  const small = shift(body({ n: [0.5, 0.4], sL: [0.53, 0.45], sR: [0.47, 0.45], hL: [0.52, 0.55], hR: [0.48, 0.55] }), 0.3, 0.2);
  const { extra } = matchBodies([small, good], []);
  check('new people join nearest the lens first', extra[0] === 1 && extra[1] === 0, JSON.stringify(extra));
}

section('hand anchor — camera 2 keeps a body only near a tracked hand');
{
  const withWrists = (lms, wl, wr) => { const o = lms.map(l => ({ ...l })); o[15] = { x: wl[0], y: wl[1], z: 0, visibility: 0.9 }; o[16] = { x: wr[0], y: wr[1], z: 0, visibility: 0.9 }; return o; };
  const hand = (x, y) => Array.from({ length: 21 }, (_, i) => ({ x: x + (i ? 0.01 : 0), y: y - (i ? 0.02 : 0), z: 0 }));
  const player = withWrists(good, [0.70, 0.80], [0.40, 0.82]);
  check('a body whose wrist is on a tracked hand is kept', nearHands(player, [hand(0.71, 0.79)]));
  check('a body far from every hand is dropped', !nearHands(player, [hand(0.1, 0.1)]));
  check('no hands tracked → no anchor', !nearHands(player, []) && !nearHands(player, null));
  // The pedal-rod ghost: small, low in the frame, hands up on the keyboard.
  const rodGhost = withWrists(shift(body({ n: [0.42, 0.85], sL: [0.46, 0.82], sR: [0.38, 0.83], hL: [0.45, 0.95], hR: [0.39, 0.95] }), 0, 0), [0.47, 0.9], [0.37, 0.9]);
  check('the pedal-rod ghost is dropped while your hands are on the keyboard', !nearHands(rodGhost, [hand(0.66, 0.55), hand(0.62, 0.6)]));
}

section('smoothing curve');
{
  const near = (a, b, e = 1e-9) => Math.abs(a - b) < e;
  // 0…1 is the curve the slider always had (saved settings keep their feel).
  const legacy = (k) => ({ minA: Math.pow(1 - k, 1.8) * 0.97 + 0.03, maxA: Math.pow(1 - k, 0.3) * 0.75 + 0.25 });
  check('0…1 matches the original curve', [0, 0.25, 0.5, 0.7, 1].every((k) => {
    const a = smoothingCurve(k), b = legacy(k);
    return near(a.minA, b.minA) && near(a.maxA, b.maxA) && a.slope === 22;
  }));
  check('0 is raw (alpha 1)', smoothingCurve(0).minA === 1 && smoothingCurve(0).maxA === 1);
  const below = smoothingCurve(1), above = smoothingCurve(1 + 1e-9);   // the two branches meet at 1
  check('no step at the old maximum', near(below.minA, above.minA, 1e-4) && near(below.maxA, above.maxA, 1e-3) && near(below.slope, above.slope, 1e-3));
  let mono = true, prev = smoothingCurve(0);
  for (let k = 0.01; k <= SMOOTH_MAX + 1e-9; k += 0.01) {
    const c = smoothingCurve(k);
    if (c.minA > prev.minA + 1e-12 || c.maxA > prev.maxA + 1e-12 || c.minA > c.maxA) mono = false;
    prev = c;
  }
  check('more smoothing never means a faster filter', mono);
  const top = smoothingCurve(SMOOTH_MAX);
  check('the top still moves (cap 0.08, floor 0.01)', near(top.maxA, 0.08) && near(top.minA, 0.01));
  check('the "really moved" threshold stays near 1% of the frame past 1',
    [1, 1.5, 2].every((k) => { const c = smoothingCurve(k); const e = (c.maxA - c.minA) / c.slope; return e > 0.008 && e < 0.011; }));
  check('default is the old maximum', SMOOTH_DEFAULT === 1 && SMOOTH_MAX === 2);
  check('out-of-range and junk values clamp', clampSmoothing(5) === 2 && clampSmoothing(-1) === 0 && clampSmoothing('x') === SMOOTH_DEFAULT && smoothingCurve(9).maxA === top.maxA);
}

console.log(failed ? `\n${failed} check(s) failed` : '\nall pose-sanity checks passed');
process.exit(failed ? 1 : 0);
