// Pose features — derive named scalar channels from a single Person.
//
// Extracted from modulation.js so two callers can share the EXACT same math:
//   1. The host engine (modulation.js POSE_CHANNELS) — turns the local camera
//      pose into `pose.*` modulation channels.
//   2. The Entanglement participant client — runs the same pose pipeline on a
//      phone and ships these 8 derived floats (not 33 raw landmarks) to the
//      host, where they're aggregated into the `crowd.*` channels.
//
// Keeping the normalization here guarantees a participant's "wrist spread"
// means the same thing as the performer's, so crowd aggregation is coherent.
//
// All outputs are documented ranges; see modulation.js channel docs.

const HEAD_VIS = 0.30;
const SHOULDER_VIS = 0.40;
const WRIST_VIS = 0.30;

// ── Which performer (dual camera) ───────────────────────────────────────────
// pose.frame.people is camera 1's people followed by camera 2's (tagged
// person.cam = 1, see dual-cam.js). That order is positional, so people[0] is
// only camera 1's performer while camera 1 sees someone: when they step out of
// frame, camera 2's performer slides into slot 0. Anything that means "the
// main performer" — the pose.* / pose.rel.* channels, a quale's presence
// check — picks by camera with these instead, so a duo set's second player
// never takes over the first's channels. On a solo set nobody is tagged and
// primaryPerson(people) is exactly people[0]. Plain loops — no allocation.

/** Camera 1's first person (the main performer), or null. */
export function primaryPerson(people) {
  if (!people) return null;
  for (let i = 0; i < people.length; i++) { const p = people[i]; if (p && !p.cam) return p; }
  return null;
}
/** Camera 2's first person (dual camera's second performer), or null. */
export function secondPerson(people) {
  if (!people) return null;
  for (let i = 0; i < people.length; i++) { const p = people[i]; if (p && p.cam === 1) return p; }
  return null;
}

export function poseHeadX(p) {
  // Camera frames are mirrored — flip so right-on-screen reads as positive x.
  if (!p?.head || p.head.visibility < HEAD_VIS) return 0;
  return (1.0 - p.head.x) * 2.0 - 1.0;
}
export function poseHeadY(p) {
  if (!p?.head || p.head.visibility < HEAD_VIS) return 0;
  return p.head.y * 2.0 - 1.0;
}
export function poseShoulderSpan(p) {
  const sL = p?.shoulders?.l, sR = p?.shoulders?.r;
  if (!sL || !sR || sL.visibility < SHOULDER_VIS || sR.visibility < SHOULDER_VIS) return 0;
  const dx = sR.x - sL.x, dy = sR.y - sL.y;
  const span = Math.sqrt(dx * dx + dy * dy);
  // Same normalization gargantua uses: typical span ≈ 0.25, ±0.20 swing.
  const v = (span - 0.25) / 0.20;
  return v < -1 ? -1 : v > 1 ? 1 : v;
}
export function poseShoulderRoll(p) {
  const sL = p?.shoulders?.l, sR = p?.shoulders?.r;
  if (!sL || !sR || sL.visibility < SHOULDER_VIS || sR.visibility < SHOULDER_VIS) return 0;
  const v = (sR.y - sL.y) * 5.0;
  return v < -1 ? -1 : v > 1 ? 1 : v;
}
export function poseHeadPitch(p) {
  const sL = p?.shoulders?.l, sR = p?.shoulders?.r, h = p?.head;
  if (!sL || !sR || !h
      || sL.visibility < SHOULDER_VIS || sR.visibility < SHOULDER_VIS
      || h.visibility < HEAD_VIS) return 0;
  const dx = sR.x - sL.x, dy = sR.y - sL.y;
  const span = Math.sqrt(dx * dx + dy * dy);
  if (span < 0.05) return 0;
  const midY = (sL.y + sR.y) * 0.5;
  const ratio = (midY - h.y) / span;
  const v = (ratio - 0.75) / 0.40;
  return v < -1 ? -1 : v > 1 ? 1 : v;
}
export function poseWristSpread(p) {
  const wL = p?.wrists?.l, wR = p?.wrists?.r;
  if (!wL || !wR || wL.visibility < WRIST_VIS || wR.visibility < WRIST_VIS) return 0;
  const dx = wR.x - wL.x, dy = wR.y - wL.y;
  const spread = Math.sqrt(dx * dx + dy * dy);
  // Loose normalization — 0.40 is a typical "arms moderately apart" value.
  const v = (spread - 0.40) / 0.30;
  return v < -1 ? -1 : v > 1 ? 1 : v;
}
export function poseWristMidY(p) {
  const wL = p?.wrists?.l, wR = p?.wrists?.r;
  if (!wL || !wR || wL.visibility < WRIST_VIS || wR.visibility < WRIST_VIS) return 0;
  const midY = (wL.y + wR.y) * 0.5;
  // Above shoulders → negative; below hips → positive. Centered on 0.55.
  const v = (midY - 0.55) * 2.5;
  return v < -1 ? -1 : v > 1 ? 1 : v;
}
export function poseConfidence(p) {
  return p?.confidence ?? 0;
}
/**
 * Mean visibility over the upper body only (head, shoulders, elbows, wrists).
 * The participant's confidence: a selfie never shows hips, so the whole-body
 * mean in shapePerson would read every phone as a weak track.
 */
export function upperBodyConfidence(p) {
  if (!p) return 0;
  const ks = [p.head, p.shoulders?.l, p.shoulders?.r, p.elbows?.l, p.elbows?.r, p.wrists?.l, p.wrists?.r];
  let sum = 0;
  for (const k of ks) sum += k?.visibility || 0;
  return sum / ks.length;
}

/**
 * The compact feature vector a participant ships over the wire. Order is
 * fixed so it can travel as a plain array [hx, hy, ss, sr, hp, ws, wy, conf].
 * @param {object|null} person  A reshaped Person (pose.js shapePerson output).
 */
export function poseFeatures(person) {
  return {
    headX:        poseHeadX(person),
    headY:        poseHeadY(person),
    shoulderSpan: poseShoulderSpan(person),
    shoulderRoll: poseShoulderRoll(person),
    headPitch:    poseHeadPitch(person),
    wristSpread:  poseWristSpread(person),
    wristMidY:    poseWristMidY(person),
    confidence:   poseConfidence(person),
  };
}

// ── Face + hands (entangle phones' default input) ───────────────────────────
// A front-camera selfie reliably shows a face and, when raised, a hand — almost
// never a body. These fill the SAME 8 floats from that framing, so the host's
// crowd reduction is untouched:
//   headX/headY   ← the face (nose), exactly as the body path
//   wristSpread   ← two hands: their distance; one hand (the other holds the
//                   phone): twice its distance from the face, i.e. a mirrored
//                   pair — so "reach out" reads like "arms wide". No hand → 0.
//   wristMidY     ← mean hand height → crowd.rise when hands go up. No hand → 0.
//   shoulderSpan  ← face size (lean in = bigger)
//   shoulderRoll  ← head tilt (eye line)
//   headPitch     ← rough nod from the nose between eye line and mouth
//   confidence    ← 0.8 × head visibility, floored at 0.5 while a hand is held
// All inputs are in the raw camera frame (normalized 0..1).

/** Palm centre of one 21-point MediaPipe hand (wrist + index/middle/pinky MCPs). */
export function palmCenter(lms) {
  if (!lms || lms.length < 18) return null;
  const ids = [0, 5, 9, 17];
  let x = 0, y = 0;
  for (const i of ids) { x += lms[i].x; y += lms[i].y; }
  return { x: x / 4, y: y / 4 };
}

const clamp1 = (v) => (v < -1 ? -1 : v > 1 ? 1 : v);

/**
 * @param {{ person?: object|null, face?: object|null, hands?: Array<{x:number,y:number}> }} s
 *   person: head-only Person from pose.js (face-anchored, smoothed + lingered);
 *   face: pose.frame.face ({x,y,w,h,score,kp}); hands: 0–2 palm centres.
 */
export function faceHandFeatures({ person = null, face = null, hands = [] } = {}) {
  const f = {
    headX: poseHeadX(person), headY: poseHeadY(person),
    shoulderSpan: 0, shoulderRoll: 0, headPitch: 0,
    wristSpread: 0, wristMidY: 0, confidence: 0,
  };
  if (face && face.w > 0) {
    f.shoulderSpan = clamp1((face.w - 0.30) / 0.20);
    const rEye = face.kp?.[0], lEye = face.kp?.[1], nose = face.kp?.[2], mouth = face.kp?.[3];
    if (rEye && lEye) {
      const dx = lEye[0] - rEye[0], dy = lEye[1] - rEye[1];
      const d = Math.hypot(dx, dy);
      if (d > 1e-3) f.shoulderRoll = clamp1(((rEye[1] - lEye[1]) / d) * 2);
      if (nose && mouth) {
        const eyeY = (rEye[1] + lEye[1]) / 2, span = mouth[1] - eyeY;
        if (span > 1e-3) f.headPitch = clamp1(((nose[1] - eyeY) / span - 0.55) / 0.25);
      }
    }
  }
  const hs = (hands || []).filter(Boolean);
  if (hs.length) {
    let spread = 0;
    if (hs.length >= 2) spread = Math.hypot(hs[1].x - hs[0].x, hs[1].y - hs[0].y);
    else {
      const cx = face ? face.x + face.w / 2 : (person?.head?.x ?? 0.5);
      const cy = face ? face.y + face.h / 2 : (person?.head?.y ?? 0.5);
      spread = 2 * Math.hypot(hs[0].x - cx, hs[0].y - cy);
    }
    f.wristSpread = clamp1((spread - 0.40) / 0.30);
    let my = 0; for (const h of hs) my += h.y;
    f.wristMidY = clamp1((my / hs.length - 0.55) * 2.5);
  }
  const headVis = person?.head?.visibility || 0;
  f.confidence = Math.max(0.8 * headVis, hs.length ? 0.5 : 0);
  return f;
}

/** Pack/unpack the feature vector as a fixed-order array for the wire. */
export const FEATURE_ORDER = [
  'headX', 'headY', 'shoulderSpan', 'shoulderRoll',
  'headPitch', 'wristSpread', 'wristMidY', 'confidence',
];
// Optional 9th float: the phone's own energy estimate (0..1, speed of the
// tracked points / shake), so a face + hands or tilt phone can drive
// crowd.energy with its real movement instead of the host guessing from
// per-message deltas. Absent → unpackFeatures gives energy:null and the host
// falls back to the delta estimate (older phones keep working).
export function packFeatures(f) {
  const out = FEATURE_ORDER.map(k => +(f[k] || 0).toFixed(3));
  if (typeof f.energy === 'number' && Number.isFinite(f.energy)) out.push(+Math.max(0, Math.min(1, f.energy)).toFixed(3));
  return out;
}
export function unpackFeatures(arr) {
  const o = {};
  for (let i = 0; i < FEATURE_ORDER.length; i++) {
    const v = arr?.[i];
    o[FEATURE_ORDER[i]] = typeof v === 'number' && Number.isFinite(v) ? v : 0;
  }
  const e = arr?.[FEATURE_ORDER.length];
  o.energy = typeof e === 'number' && Number.isFinite(e) ? Math.max(0, Math.min(1, e)) : null;
  return o;
}

/**
 * Phone-side energy: how fast the tracked points move. Feed it the same slots
 * every call ({x,y} or null — head, palms, wrists…); it returns a 0..1
 * envelope (fast attack, slower release) in normalized-frame units/s.
 * @param {{fullSpeed?:number, deadzone?:number, releaseTau?:number}} [o]
 */
export function createEnergyMeter({ fullSpeed = 1.2, deadzone = 0.08, releaseTau = 0.5 } = {}) {
  let prev = null, prevT = 0, env = 0;
  return {
    update(pts, now) {
      const dt = prevT ? (now - prevT) / 1000 : 0;
      let speed = 0;
      if (prev && dt > 0.001 && dt < 0.5) {
        for (let i = 0; i < pts.length; i++) {
          const a = prev[i], b = pts[i];
          if (a && b) speed += Math.hypot(b.x - a.x, b.y - a.y) / dt;
        }
      }
      prev = pts.map(p => (p ? { x: p.x, y: p.y } : null)); prevT = now;
      const target = Math.max(0, Math.min(1, (speed - deadzone) / fullSpeed));
      if (target > env) env += (target - env) * 0.6;
      else env *= Math.exp(-(dt > 0 ? dt : 0) / releaseTau);
      return env;
    },
    value: () => env,
    reset() { prev = null; prevT = 0; env = 0; },
  };
}

// ── Skeleton (overlay-only) ──────────────────────────────────────────────────
// A compact upper-body skeleton for the host's crowd-overlay render. Unlike the
// 8 aggregate features above, this is the raw joint geometry — sent ONLY while a
// host has the skeleton overlay on (manifest gates it), so the default path
// stays tiny. 9 joints × (x, y) in normalized [0,1] camera space; a joint below
// the visibility floor, outside the camera frame (a selfie's guessed-at hips /
// off-edge elbows), or absent is encoded as (-1, -1) = "don't draw".
export const SKELETON_JOINTS = ['head', 'shL', 'shR', 'elL', 'elR', 'wrL', 'wrR', 'hipL', 'hipR'];
// Bone connections (index pairs into SKELETON_JOINTS) the renderer draws.
export const SKELETON_BONES = [
  [1, 2],          // shoulders
  [1, 3], [3, 5],  // left arm  (shoulder→elbow→wrist)
  [2, 4], [4, 6],  // right arm
  [1, 7], [2, 8],  // torso sides (shoulder→hip)
  [7, 8],          // hips
];
/**
 * Extra "reach" strands for a face + hands skeleton (head + palms, no
 * shoulders): head → each present wrist, so a hand reads as connected to its
 * person instead of a stray dot. Empty when shoulders exist (normal bones).
 * @param {Array<{x:number,y:number}|null>} joints  unpackSkeleton output
 * @returns {number[][]} index pairs into SKELETON_JOINTS
 */
export function reachBones(joints) {
  if (!joints?.[0] || joints[1] || joints[2]) return [];
  const out = [];
  if (joints[5]) out.push([0, 5]);
  if (joints[6]) out.push([0, 6]);
  return out;
}
const SKEL_VIS = 0.30;
const SKEL_EDGE = 0.03;   // tolerance past the frame edge before a joint is dropped
function jointXY(j) {
  if (!j || (j.visibility != null && j.visibility < SKEL_VIS)) return [-1, -1];
  if (j.x < -SKEL_EDGE || j.x > 1 + SKEL_EDGE || j.y < -SKEL_EDGE || j.y > 1 + SKEL_EDGE) return [-1, -1];
  // Clamp the in-tolerance sliver: negatives are the "don't draw" sentinel.
  const x = j.x < 0 ? 0 : j.x > 1 ? 1 : j.x, y = j.y < 0 ? 0 : j.y > 1 ? 1 : j.y;
  return [+x.toFixed(3), +y.toFixed(3)];
}
/** Pack a Person → flat [hx,hy, shLx,shLy, …] of 18 numbers. */
export function packSkeleton(p) {
  const head = jointXY(p?.head);
  const shL = jointXY(p?.shoulders?.l), shR = jointXY(p?.shoulders?.r);
  const elL = jointXY(p?.elbows?.l),    elR = jointXY(p?.elbows?.r);
  const wrL = jointXY(p?.wrists?.l),    wrR = jointXY(p?.wrists?.r);
  const hipL = jointXY(p?.hips?.l),     hipR = jointXY(p?.hips?.r);
  return [...head, ...shL, ...shR, ...elL, ...elR, ...wrL, ...wrR, ...hipL, ...hipR];
}
/**
 * Re-orient a packed skeleton in normalized [0,1] space. Applied on the
 * participant's PHONE before shipping, so the performer's machine can draw each
 * body exactly as the participant chose — no host-side mirror-guessing (which
 * was what left bodies flipped/mirrored on the big screen). flipH/flipV mirror;
 * `rot` is a clockwise quarter-turn in {0,90,180,270} for a sideways phone.
 * Sentinel (-1,-1) joints pass through untouched ("don't draw").
 * @param {number[]} arr  packed skeleton (flat x,y pairs)
 * @param {{flipH?:boolean,flipV?:boolean,rot?:number}} [ori]
 */
export function orientSkeleton(arr, ori) {
  if (!arr || !ori) return arr;
  const flipH = !!ori.flipH, flipV = !!ori.flipV;
  const rot = (((ori.rot || 0) % 360) + 360) % 360;
  if (!flipH && !flipV && !rot) return arr;
  const out = new Array(arr.length);
  for (let i = 0; i < arr.length; i += 2) {
    const x = arr[i], y = arr[i + 1];
    if (x == null || y == null || x < 0 || y < 0) { out[i] = -1; out[i + 1] = -1; continue; }
    const [nx, ny] = orientPoint(x, y, rot, flipH, flipV);
    out[i] = +nx.toFixed(3); out[i + 1] = +ny.toFixed(3);
  }
  return out;
}

// Re-orient one normalized point. Rotate (clockwise quarter-turn) THEN flip —
// the single source of truth shared by orientSkeleton (wire) and orientMatrix
// (local camera preview), so what a phone shows == what the performer draws.
function orientPoint(x, y, rot, flipH, flipV) {
  let nx, ny;
  if (rot === 90)       { nx = 1 - y; ny = x; }
  else if (rot === 180) { nx = 1 - x; ny = 1 - y; }
  else if (rot === 270) { nx = y;     ny = 1 - x; }
  else                  { nx = x;     ny = y; }
  if (flipH) nx = 1 - nx;
  if (flipV) ny = 1 - ny;
  return [nx, ny];
}

/**
 * The same orientation as an affine matrix on normalized coords
 * (oriented = M·raw), for transforming the local camera + overlay in one pass.
 * Returns canvas-style coeffs { a,b,c,d,e,f } where x' = a·x + c·y + e, etc.
 * @param {{flipH?:boolean,flipV?:boolean,rot?:number}} [ori]
 */
export function orientMatrix(ori) {
  const flipH = !!ori?.flipH, flipV = !!ori?.flipV;
  const rot = (((ori?.rot || 0) % 360) + 360) % 360;
  const [e, f]     = orientPoint(0, 0, rot, flipH, flipV);
  const [x10, y10] = orientPoint(1, 0, rot, flipH, flipV);
  const [x01, y01] = orientPoint(0, 1, rot, flipH, flipV);
  return { a: x10 - e, b: y10 - f, c: x01 - e, d: y01 - f, e, f };
}

/** Unpack → array of {x,y}|null in SKELETON_JOINTS order (null = don't draw). */
export function unpackSkeleton(arr) {
  const out = [];
  for (let i = 0; i < SKELETON_JOINTS.length; i++) {
    const x = arr?.[i * 2], y = arr?.[i * 2 + 1];
    out.push((x == null || x < 0 || y < 0) ? null : { x, y });
  }
  return out;
}
