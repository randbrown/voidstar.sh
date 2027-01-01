// Body-pose sanity — the pure half of keeping the skeleton on the performer.
//
// pose.js runs BlazePose with very low confidence floors (0.05) so a dim
// stage still tracks. The price is what the model returns in a dark,
// close-up or hatted frame:
//
//   - collapsed ghosts: every joint piled into a few pixels (a hat brim,
//     a guitar headstock), which the VIDEO-mode tracker then locks onto and
//     never lets go of at a 0.05 tracking floor;
//   - impossible bodies: shoulders at the chin, hips above the head;
//   - near-duplicates of one person, two or three at once, whose count and
//     order change from frame to frame.
//
// The last one made the skeleton jump even on a clean frame: smoothing was
// matched by array index and restarted from the raw pose whenever the count
// changed, so it blended between different detections. These helpers drop the
// garbage, fold the duplicates, and line each fresh body up with the person
// it was last frame. Everything here works on landmark arrays (33 entries of
// {x, y, z, visibility}, normalized 0..1) and is orientation-free — a camera
// mounted sideways or upside down passes the same checks.

const NOSE = 0, SH_L = 11, SH_R = 12, HIP_L = 23, HIP_R = 24;

function mid(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

/** Shoulder width, normalized frame units (0 when the landmarks are missing). */
export function shoulderSpan(lms) {
  const sL = lms?.[SH_L], sR = lms?.[SH_R];
  return sL && sR ? dist(sL, sR) : 0;
}

/** Centre of the shoulder line — the anchor used to tell people apart. */
export function torsoAnchor(lms) {
  const sL = lms?.[SH_L], sR = lms?.[SH_R];
  return sL && sR ? mid(sL, sR) : (lms?.[NOSE] || null);
}

// Smallest shoulder span (fraction of the frame) a real body gets. Collapsed
// ghosts measure ~0.01; a performer across a room still clears 0.03.
export const MIN_SPAN = 0.03;
// Nose distance from the shoulder line, in shoulder spans. A body facing the
// camera sits ~0.5–0.8; under a hat brim the model puts the nose low, down to
// ~0.24. Below this the head is sitting on the shoulder line.
export const MIN_NECK = 0.18;
// Shoulder line to hip line, in shoulder spans. Even turned side-on (where the
// span shrinks) the torso is longer than half the span.
export const MIN_TORSO = 0.5;

/**
 * Could this be a human body? Rejects collapsed skeletons, the head sitting
 * on the shoulder line, hips on the same side of the shoulders as the head,
 * and a torso shorter than half the shoulder width.
 */
export function isPlausibleBody(lms) {
  if (!lms || lms.length < 25) return false;
  const n = lms[NOSE], sL = lms[SH_L], sR = lms[SH_R], hL = lms[HIP_L], hR = lms[HIP_R];
  if (!n || !sL || !sR || !hL || !hR) return false;
  const span = dist(sL, sR);
  if (!(span >= MIN_SPAN)) return false;
  const sm = mid(sL, sR), hm = mid(hL, hR);
  const up = { x: n.x - sm.x, y: n.y - sm.y };      // shoulders → head
  const down = { x: hm.x - sm.x, y: hm.y - sm.y };  // shoulders → hips
  if (Math.hypot(up.x, up.y) < span * MIN_NECK) return false;
  if (Math.hypot(down.x, down.y) < span * MIN_TORSO) return false;
  // Head and hips must sit on opposite sides of the shoulders.
  if (up.x * down.x + up.y * down.y > 0) return false;
  return true;
}

// How far the head may lean from "up" (the shoulders-to-nose direction against
// the screen's up), in degrees. A performer bent over a pedalboard stays well
// inside; a body the model laid on its side does not.
export const MAX_LEAN_DEG = 70;

/**
 * Is the head above the shoulders, as the audience sees it? (upX, upY) is
 * the screen's "up" in these landmarks' coordinates — (0, -1) for a camera
 * that isn't rotated. Bodies the model lays sideways in an upright frame
 * pass every shape check, so this one needs to know where up is.
 */
export function isUpright(lms, upX = 0, upY = -1, maxDeg = MAX_LEAN_DEG) {
  const n = lms?.[NOSE], sL = lms?.[SH_L], sR = lms?.[SH_R];
  if (!n || !sL || !sR) return false;
  const sm = mid(sL, sR);
  const vx = n.x - sm.x, vy = n.y - sm.y, m = Math.hypot(vx, vy);
  if (m < 1e-6) return false;
  return (vx * upX + vy * upY) / (m * Math.hypot(upX, upY)) >= Math.cos(maxDeg * Math.PI / 180);
}

function score(lms) {
  const v = (i) => lms[i]?.visibility ?? 0;
  return v(NOSE) + v(SH_L) + v(SH_R);
}

// Two reads of one head: noses closer than this many shoulder spans.
export const SAME_HEAD = 0.3;
// …but only between bodies of comparable size. A drummer whose head sits
// behind the singer's in 2D is a much smaller body, and stays a person.
export const SAME_HEAD_MIN_SCALE = 0.4;

/**
 * Are these two landmark sets the same person? Either their shoulder centres
 * sit within half a shoulder span, or — for bodies of comparable size — their
 * heads coincide.
 *
 * The head test exists for the close-up: with the performer filling the frame
 * the shoulders sit at (or past) the frame edge, and the model's copies of
 * them agree on the face but put the shoulders a hand's width apart. Shoulder
 * centres alone let those through as two people, drawn as two skeletons on
 * the same body.
 */
export function samePerson(a, b) {
  const pa = torsoAnchor(a), pb = torsoAnchor(b);
  if (!pa || !pb) return false;
  const sa = shoulderSpan(a), sb = shoulderSpan(b);
  const big = Math.max(sa, sb);
  if (dist(pa, pb) < big * 0.5) return true;
  const na = a[NOSE], nb = b[NOSE];
  if (!na || !nb || !(big > 0)) return false;
  return Math.min(sa, sb) >= big * SAME_HEAD_MIN_SCALE && dist(na, nb) < big * SAME_HEAD;
}

/**
 * Fold near-duplicate detections of one person into the best of them (see
 * samePerson); the one with the more confident head and shoulders stays.
 */
export function dedupeBodies(list) {
  if (!list || list.length < 2) return list || [];
  const order = list.map((lms, i) => ({ lms, i, s: score(lms) })).sort((a, b) => b.s - a.s);
  const kept = [];
  for (const c of order) {
    if (!kept.some((k) => samePerson(c.lms, k.lms))) kept.push(c);
  }
  // Keep the model's original order among the survivors.
  return kept.sort((x, y) => x.i - y.i).map((k) => k.lms);
}

/** Plausible, de-duplicated bodies (what pose.js smooths and publishes). */
export function cleanBodies(list) {
  if (!list || !list.length) return [];
  return dedupeBodies(list.filter(isPlausibleBody));
}

/**
 * Line fresh bodies up with the people tracked last frame.
 *
 * Returns `slots`: for each previous person i, the index into `fresh` that is
 * the same person, or -1 when nobody matched. `extra` lists the unmatched
 * fresh indices, largest (nearest the lens) first — new people join in that
 * order. Greedy nearest-first on shoulder centres; a match must be within
 * one shoulder span (or 0.08 of the frame for a small, far body). A fresh body
 * that missed that gate but is plainly the same person (samePerson — the head
 * hasn't moved, the shoulder estimate jumped) still takes the slot, rather
 * than joining as a second skeleton while the old one lingers.
 */
export function matchBodies(fresh, prev) {
  const slots = new Array(prev.length).fill(-1);
  const pairs = [];
  for (let i = 0; i < prev.length; i++) {
    const a = torsoAnchor(prev[i]);
    if (!a) continue;
    const gate = Math.max(shoulderSpan(prev[i]), 0.08);
    for (let j = 0; j < fresh.length; j++) {
      const b = torsoAnchor(fresh[j]);
      if (!b) continue;
      const d = dist(a, b);
      if (d <= gate) pairs.push({ i, j, d });
    }
  }
  pairs.sort((p, q) => p.d - q.d);
  const used = new Set();
  for (const p of pairs) {
    if (slots[p.i] !== -1 || used.has(p.j)) continue;
    slots[p.i] = p.j;
    used.add(p.j);
  }
  for (let i = 0; i < prev.length; i++) {
    if (slots[i] !== -1) continue;
    for (let j = 0; j < fresh.length; j++) {
      if (used.has(j) || !samePerson(prev[i], fresh[j])) continue;
      slots[i] = j;
      used.add(j);
      break;
    }
  }
  const extra = [];
  for (let j = 0; j < fresh.length; j++) if (!used.has(j)) extra.push(j);
  extra.sort((p, q) => shoulderSpan(fresh[q]) - shoulderSpan(fresh[p]));
  return { slots, extra };
}

// ── Hand anchor (dual cam, camera 2) ─────────────────────────────────────────
// An overhead camera over the steel sees hands far better than bodies: the
// hand model looks at close-up patches, the body model wants someone facing
// it, and from above it latches onto the pedal rods and the guitar's legs
// (Jan 2027 rig, camera 2 at 270°). So a camera-2 body is kept only while
// one of its wrists (or elbows, for a wrist guessed past the frame) sits near
// a tracked hand. Hands and bodies are both in composite-frame coords.
const WR_L = 15, WR_R = 16, EL_L = 13, EL_R = 14;
export const HAND_REACH_MIN = 0.08;   // reach floor (normalized frame units)
export const HAND_REACH_SPAN = 0.8;   // …or this × the body's shoulder span

/** True when a wrist/elbow of `lms` is within reach of any hand's wrist.
 *  `hands` is an array of 21-landmark hand arrays (index 0 = wrist). */
export function nearHands(lms, hands) {
  if (!lms || !hands?.length) return false;
  const reach = Math.max(HAND_REACH_MIN, HAND_REACH_SPAN * shoulderSpan(lms));
  for (const j of [WR_L, WR_R, EL_L, EL_R]) {
    const p = lms[j];
    if (!p) continue;
    const r = j === EL_L || j === EL_R ? reach * 1.5 : reach;   // elbow sits further from the hand
    for (const h of hands) {
      const w = h?.[0];
      if (w && dist(p, w) <= r) return true;
    }
  }
  return false;
}
