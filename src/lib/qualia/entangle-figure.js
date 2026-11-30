// Entanglement — the participant "figure": what each phone looks like on the
// host's crowd overlay (and in the phone's own preview — one renderer, so the
// participant sees exactly what the stage draws).
//
// Wire format: the 9-joint skeleton (pose-features.js packSkeleton, 18 numbers)
// optionally followed by
//   6 face keypoints  (BlazeFace: right eye, left eye, nose, mouth, right ear,
//                      left ear)                                    → 12 numbers
//   21 + 21 hand landmarks (MediaPipe HandLandmarker, subject L then R) → 84
// i.e. 114 numbers for a face + hands phone, ~700 bytes at 15 Hz — same message
// count as before. Every point is normalized [0,1]; (-1,-1) = "don't draw".
// A plain 18-number skeleton (full body, older phones) is still valid: the
// extension is simply absent. orientSkeleton() re-orients any length.

import { packSkeleton, unpackSkeleton, SKELETON_BONES, reachBones } from './pose-features.js';

export const FACE_KP_N = 6;
export const HAND_N = 21;
const SKEL_N = 9;
const EXT_LEN = (SKEL_N + FACE_KP_N + 2 * HAND_N) * 2;   // 114

// MediaPipe hand topology: thumb, index, middle, ring, pinky + the palm.
export const HAND_BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];
const TIPS = [4, 8, 12, 16, 20];

const EDGE = 0.03;
function pt(p) {
  if (!p) return [-1, -1];
  const x = Array.isArray(p) ? p[0] : p.x, y = Array.isArray(p) ? p[1] : p.y;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return [-1, -1];
  if (x < -EDGE || x > 1 + EDGE || y < -EDGE || y > 1 + EDGE) return [-1, -1];
  return [+(x < 0 ? 0 : x > 1 ? 1 : x).toFixed(3), +(y < 0 ? 0 : y > 1 ? 1 : y).toFixed(3)];
}

/**
 * @param {object} person  Person-shaped joints for packSkeleton (head/wrists/…)
 * @param {{ face?: {kp?: number[][]}|null, hands?: Array<Array<{x:number,y:number}>|null> }} [ext]
 *   face: pose.frame.face; hands: [subject-left lms, subject-right lms].
 *   Omit ext (or pass neither) for a plain 18-number skeleton.
 */
export function packFigure(person, ext) {
  const out = packSkeleton(person);
  if (!ext || (!ext.face && !ext.hands?.some(Boolean))) return out;
  for (let i = 0; i < FACE_KP_N; i++) out.push(...pt(ext.face?.kp?.[i]));
  for (let s = 0; s < 2; s++) {
    const h = ext.hands?.[s];
    for (let i = 0; i < HAND_N; i++) out.push(...pt(h && h.length >= HAND_N ? h[i] : null));
  }
  return out;
}

const readPts = (arr, from, n) => {
  const o = new Array(n);
  let any = false;
  for (let i = 0; i < n; i++) {
    const x = arr[from + i * 2], y = arr[from + i * 2 + 1];
    if (typeof x !== 'number' || typeof y !== 'number' || !(x >= 0 && x <= 1 && y >= 0 && y <= 1)) o[i] = null;
    else { o[i] = { x, y }; any = true; }
  }
  return any ? o : null;
};

/** Host ingress: never trusts the length or the values. */
export function unpackFigure(arr) {
  const joints = unpackSkeleton(arr);
  if (!Array.isArray(arr) || arr.length < EXT_LEN) return { joints, face: null, hands: [null, null] };
  let o = SKEL_N * 2;
  const face = readPts(arr, o, FACE_KP_N); o += FACE_KP_N * 2;
  const hL = readPts(arr, o, HAND_N);      o += HAND_N * 2;
  const hR = readPts(arr, o, HAND_N);
  return { joints, face, hands: [hL, hR] };
}

/** Bounding box over everything drawable, or null when nothing is. */
export function figureBounds(fig) {
  let minX = 1, minY = 1, maxX = 0, maxY = 0, any = false;
  const add = (p) => { if (!p) return; any = true; if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x; if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y; };
  for (const j of fig.joints) add(j);
  const head = faceHead(fig.face);
  if (head) { add({ x: head.cx - head.r, y: head.cy - head.r }); add({ x: head.cx + head.r, y: head.cy + head.r }); }
  for (const h of fig.hands || []) if (h) for (const p of h) add(p);
  return any ? { minX, minY, maxX, maxY } : null;
}

// Head circle from the face keypoints: centred between the ears (or eyes),
// sized from the ear span (or ~2.4 eye spans), in normalized units.
function faceHead(face) {
  if (!face) return null;
  const [rEye, lEye, nose, , rEar, lEar] = face;
  let cx, cy, r;
  if (rEar && lEar) {
    cx = (rEar.x + lEar.x) / 2; cy = (rEar.y + lEar.y) / 2;
    r = Math.hypot(lEar.x - rEar.x, lEar.y - rEar.y) * 0.62;
  } else if (rEye && lEye) {
    cx = (rEye.x + lEye.x) / 2; cy = (rEye.y + lEye.y) / 2;
    r = Math.hypot(lEye.x - rEye.x, lEye.y - rEye.y) * 1.3;
  } else return null;
  if (nose) { cx = cx * 0.6 + nose.x * 0.4; cy = cy * 0.6 + nose.y * 0.4; }
  return r > 1e-3 ? { cx, cy, r } : null;
}

/**
 * Draw one figure. P maps a normalized point to canvas px (whatever fit /
 * orientation the caller uses); `size` is the figure's on-canvas scale (px)
 * for line widths; `energy` 0..1 brightens the glow so movement reads.
 */
export function drawFigure(ctx, fig, P, size, { color, glow = color, energy = 0 } = {}) {
  const e = energy > 0 ? Math.min(1, energy) : 0;
  const { joints, face, hands } = fig;
  const line = (a, b) => { if (!a || !b) return; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); };
  const dot = (p, r) => { if (!p) return; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill(); };
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = color; ctx.fillStyle = color;
  ctx.shadowColor = glow; ctx.shadowBlur = Math.max(3, size * (0.03 + 0.09 * e));
  const lw = Math.max(2, size * (0.012 + 0.008 * e));
  ctx.lineWidth = lw;
  const r = Math.max(1.5, size * 0.011);

  // Body bones (full-body phones).
  const pj = joints.map(j => (j ? P(j) : null));
  const head = pj[0], shL = pj[1], shR = pj[2];
  if (head && shL && shR) line(head, { x: (shL.x + shR.x) / 2, y: (shL.y + shR.y) / 2 });
  for (const [a, b] of SKELETON_BONES) line(pj[a], pj[b]);

  // Face: a head ring with eyes + mouth, replacing the plain head dot.
  const fh = faceHead(face);
  let ring = null;
  if (fh) {
    const c = P({ x: fh.cx, y: fh.cy }), edge = P({ x: fh.cx + fh.r, y: fh.cy });
    const rr = Math.max(r * 2, Math.hypot(edge.x - c.x, edge.y - c.y));
    ring = { c, rr };
    ctx.beginPath(); ctx.arc(c.x, c.y, rr, 0, Math.PI * 2); ctx.stroke();
    const eyeR = Math.max(1.5, rr * 0.11);
    dot(face[0] && P(face[0]), eyeR); dot(face[1] && P(face[1]), eyeR);
    if (face[3]) {
      // Mouth: a short stroke along the eye line, so a tilted head tilts it.
      const m = P(face[3]);
      let ux = 1, uy = 0;
      if (face[0] && face[1]) { const a = P(face[0]), b = P(face[1]); const d = Math.hypot(b.x - a.x, b.y - a.y) || 1; ux = (b.x - a.x) / d; uy = (b.y - a.y) / d; }
      const half = rr * (0.22 + 0.12 * e);
      ctx.lineWidth = lw * 0.8;
      line({ x: m.x - ux * half, y: m.y - uy * half }, { x: m.x + ux * half, y: m.y + uy * half });
      ctx.lineWidth = lw;
    }
  }

  // Reach strands head → palm (face + hands / motion phones, no shoulders).
  const reach = reachBones(joints);
  if (reach.length) {
    ctx.save();
    ctx.globalAlpha *= 0.45; ctx.setLineDash([size * 0.02, size * 0.025]);
    for (const [a, b] of reach) {
      // With a face ring, the strand leaves from the ring's edge, not the nose.
      let from = pj[a];
      if (ring) {
        const dx = pj[b].x - ring.c.x, dy = pj[b].y - ring.c.y, d = Math.hypot(dx, dy);
        if (d <= ring.rr) continue;
        from = { x: ring.c.x + (dx / d) * ring.rr, y: ring.c.y + (dy / d) * ring.rr };
      }
      line(from, pj[b]);
    }
    ctx.restore();
  }

  // Hands: finger skeletons when the phone sent them, else a palm blob.
  for (let s = 0; s < 2; s++) {
    const h = hands?.[s];
    if (h) {
      const ph = h.map(p => (p ? P(p) : null));
      ctx.lineWidth = lw * 0.6;
      for (const [a, b] of HAND_BONES) line(ph[a], ph[b]);
      ctx.lineWidth = lw;
      for (const t of TIPS) dot(ph[t], r * (1 + 0.6 * e));
    }
  }
  for (const j of pj) dot(j, r);
  if (head && !fh) dot(head, r * 2.2);
  for (const [, b] of reach) if (!hands?.[b === 5 ? 0 : 1]) dot(pj[b], r * 1.8);
  ctx.restore();
}
