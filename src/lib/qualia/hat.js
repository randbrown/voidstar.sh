// Hat tracking — the pure half (node-testable; see scripts/check-qualia-hat.mjs).
//
// Why: a performer's hat (Jan 2027: a wide pale cowboy brim, worn at home and
// live) is the easiest thing in the frame to follow. It's big, one colour and
// a distinct shape, it reads from any angle (overhead too, where the brim
// hides the face the pose model keys on) and it stays bright when the room
// goes dark. So instead of fighting it, follow it: tap the hat once to set
// its colour, then every tick a small copy of the shown frame (HAT_W × HAT_H)
// is matched against that colour, split into connected blobs, and the blob
// nearest last tick's hat is the hat. Its moments give position, size and the
// brim's tilt (principal axis), smoothed so nothing snaps.
//
// Colour match: chroma (r, g as fractions of r+g+b) within `tol` of the
// picked colour, brightness within a factor of it. Chroma ignores how bright
// the light is, the brightness band keeps a white beard / a lit wall out of
// a cream hat. Near-black pixels carry no usable chroma and never match.
//
// The tip-of-the-hat detector is a hold/rearm state machine in the horns
// style: a fingertip inside the (slightly grown) brim ellipse for holdMs
// fires once; the hand must leave for rearmMs before it can fire again.

export const HAT_W = 128, HAT_H = 72;      // analysis grid (16:9, square pixels)
export const HAT_TOL_DEFAULT = 0.5;        // 0 strict … 1 loose
const MIN_SUM = 60;                        // r+g+b below this: too dark for chroma
const MIN_AREA = 12;                       // blob pixels (of HAT_W × HAT_H) to count
const LOST_MS = 700;                       // no match this long → hat.seen = false

/** tol 0..1 → chroma radius + brightness band. */
export function hatThresholds(tol = HAT_TOL_DEFAULT) {
  let t = Number(tol);
  if (!Number.isFinite(t)) t = HAT_TOL_DEFAULT;
  t = Math.min(1, Math.max(0, t));
  return { chroma: 0.012 + 0.05 * t, lumLo: 0.75 - 0.35 * t, lumHi: 1.3 + 0.9 * t };
}

/**
 * The hat's colour from a tap: mean chroma + brightness of the usable pixels
 * within `radius` grid pixels of (x, y) (normalized 0..1 of the frame).
 * null when there's nothing bright enough there to read.
 */
export function sampleHatColor(rgba, w, h, x, y, radius = 3) {
  const cx = Math.round(x * (w - 1)), cy = Math.round(y * (h - 1));
  let n = 0, cr = 0, cg = 0, lum = 0;
  for (let yy = Math.max(0, cy - radius); yy <= Math.min(h - 1, cy + radius); yy++) {
    for (let xx = Math.max(0, cx - radius); xx <= Math.min(w - 1, cx + radius); xx++) {
      if ((xx - cx) ** 2 + (yy - cy) ** 2 > radius * radius) continue;
      const i = (yy * w + xx) * 4;
      const s = rgba[i] + rgba[i + 1] + rgba[i + 2];
      if (s < MIN_SUM) continue;
      cr += rgba[i] / s; cg += rgba[i + 1] / s; lum += s / 3;
      n++;
    }
  }
  if (n < 3) return null;
  return { cr: cr / n, cg: cg / n, lum: lum / n };
}

/** 1 where a pixel matches `ref` under thresholds `th`. Writes into `out`. */
export function hatMask(rgba, w, h, ref, th, out = new Uint8Array(w * h)) {
  const c2 = th.chroma * th.chroma;
  const lo = ref.lum * th.lumLo, hi = ref.lum * th.lumHi;
  for (let p = 0, i = 0; p < w * h; p++, i += 4) {
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
    const s = r + g + b;
    if (s < MIN_SUM) { out[p] = 0; continue; }
    const l = s / 3;
    if (l < lo || l > hi) { out[p] = 0; continue; }
    const dr = r / s - ref.cr, dg = g / s - ref.cg;
    out[p] = dr * dr + dg * dg <= c2 ? 1 : 0;
  }
  return out;
}

/**
 * Connected blobs (4-neighbour) of a mask, each summarised by its moments in
 * grid pixels: { n, x, y, angle, major, minor, x0, y0, x1, y1 } — x/y the
 * centroid, angle the principal axis (radians, 0 = horizontal, +y down),
 * major/minor the ellipse semi-axes (2σ). Blobs under MIN_AREA are dropped.
 */
export function hatBlobs(mask, w, h, minArea = MIN_AREA) {
  const label = new Int32Array(w * h);
  const queue = new Int32Array(w * h);
  const blobs = [];
  let next = 1;
  for (let start = 0; start < w * h; start++) {
    if (!mask[start] || label[start]) continue;
    let head = 0, tail = 0;
    queue[tail++] = start; label[start] = next;
    let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
    let x0 = w, y0 = h, x1 = 0, y1 = 0;
    while (head < tail) {
      const p = queue[head++];
      const x = p % w, y = (p / w) | 0;
      n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0     && mask[p - 1] && !label[p - 1]) { label[p - 1] = next; queue[tail++] = p - 1; }
      if (x < w - 1 && mask[p + 1] && !label[p + 1]) { label[p + 1] = next; queue[tail++] = p + 1; }
      if (y > 0     && mask[p - w] && !label[p - w]) { label[p - w] = next; queue[tail++] = p - w; }
      if (y < h - 1 && mask[p + w] && !label[p + w]) { label[p + w] = next; queue[tail++] = p + w; }
    }
    next++;
    if (n < minArea) continue;
    const mx = sx / n, my = sy / n;
    const cxx = sxx / n - mx * mx, cyy = syy / n - my * my, cxy = sxy / n - mx * my;
    const angle = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
    const tr = cxx + cyy, det = cxx * cyy - cxy * cxy;
    const disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
    const l1 = tr / 2 + disc, l2 = Math.max(0, tr / 2 - disc);
    blobs.push({ n, x: mx, y: my, angle, major: 2 * Math.sqrt(l1), minor: 2 * Math.sqrt(l2), x0, y0, x1, y1 });
  }
  return blobs;
}

/**
 * Which blob is the hat: nearest to last tick's hat (in grid px), scored
 * against how far it is for its size — a big blob a little further off beats
 * a speck next door. No last hat → the biggest blob near the pick point, or
 * the biggest overall.
 */
export function pickHatBlob(blobs, last = null, w = HAT_W) {
  if (!blobs.length) return null;
  let best = null, bestScore = -Infinity;
  for (const b of blobs) {
    let score = Math.log(b.n);
    if (last) {
      const d = Math.hypot(b.x - last.x, b.y - last.y);
      const gate = Math.max(w * 0.12, (last.major || 0) * 2.5);
      if (d > gate) continue;
      score -= (d / gate) * 3;
      if (last.n) score -= Math.abs(Math.log(b.n / last.n)) * 0.5;   // size continuity
    }
    if (score > bestScore) { bestScore = score; best = b; }
  }
  return best;
}

/**
 * Stateful tracker over the pure pieces. update(rgba, w, h, t) → state:
 *   { seen, x, y, size, angle, major, minor, t } — x/y/size/major/minor
 *   normalized (x by width, y by height, size = sqrt(area fraction)),
 *   angle radians in FRAME coords (the runtime flips it for a mirrored
 *   preview), all smoothed. setColor(ref) / setTolerance(tol) / reset().
 */
export function createHatTracker({ tol = HAT_TOL_DEFAULT, smooth = 0.45 } = {}) {
  let ref = null;
  let th = hatThresholds(tol);
  let mask = null;
  let lastBlob = null;          // grid-px blob last picked (for continuity)
  let seed = null;              // grid-px pick point until the first lock
  let lastSeenT = -Infinity;
  const state = { seen: false, x: 0.5, y: 0.5, size: 0, angle: 0, major: 0, minor: 0, t: 0 };
  let fresh = true;

  function setColor(c, at = null) {
    ref = c && Number.isFinite(c.cr) && Number.isFinite(c.cg) && Number.isFinite(c.lum) ? { ...c } : null;
    lastBlob = null; fresh = true;
    seed = at ? { x: at.x * (HAT_W - 1), y: at.y * (HAT_H - 1), major: 0, n: 0 } : null;
  }
  function update(rgba, w, h, t) {
    state.t = t;
    if (!ref) { state.seen = false; return state; }
    if (!mask || mask.length !== w * h) mask = new Uint8Array(w * h);
    hatMask(rgba, w, h, ref, th, mask);
    const blobs = hatBlobs(mask, w, h);
    let b = pickHatBlob(blobs, lastBlob || seed, w);
    if (!b && lastBlob && t - lastSeenT > LOST_MS) b = pickHatBlob(blobs, seed, w);   // re-acquire
    if (b) {
      lastBlob = b; seed = null; lastSeenT = t;
      const nx = b.x / (w - 1), ny = b.y / (h - 1);
      const size = Math.sqrt(b.n / (w * h));
      const major = b.major / w, minor = b.minor / w;   // both in width units (square px)
      // Axis angle is ±π/2-ambiguous near vertical; keep it continuous.
      let a = b.angle;
      if (!fresh) { while (a - state.angle > Math.PI / 2) a -= Math.PI; while (a - state.angle < -Math.PI / 2) a += Math.PI; }
      const k = fresh ? 1 : smooth;
      state.x += (nx - state.x) * k; state.y += (ny - state.y) * k;
      state.size += (size - state.size) * k;
      state.angle += (a - state.angle) * k;
      state.major += (major - state.major) * k; state.minor += (minor - state.minor) * k;
      state.seen = true; fresh = false;
    } else if (t - lastSeenT > LOST_MS) {
      state.seen = false; lastBlob = null; fresh = true;
    }
    return state;
  }
  return {
    update, setColor,
    getColor: () => (ref ? { ...ref } : null),
    setTolerance(v) { th = hatThresholds(v); },
    reset() { lastBlob = null; seed = null; fresh = true; state.seen = false; lastSeenT = -Infinity; },
    state,
  };
}

// ── Tip of the hat ─────────────────────────────────────────────────────────
const TIPS = [4, 8, 12];   // thumb, index, middle fingertips

/** Is any fingertip of any hand inside the hat's brim ellipse (grown by reach)? */
export function handOnHat(hands, hat, reach = 1.35, aspect = 16 / 9) {
  if (!hat?.seen || !hands?.length || !(hat.major > 0)) return false;
  const c = Math.cos(hat.angle), s = Math.sin(hat.angle);
  const a = hat.major * reach;
  const b = Math.max(hat.minor, hat.major * 0.35) * reach;   // a side-on brim is thin; give it height
  for (const lm of hands) {
    if (!lm || lm.length < 21) continue;
    for (const i of TIPS) {
      // Into width units (square px): y is a fraction of the height.
      const dx = lm[i].x - hat.x, dy = (lm[i].y - hat.y) / aspect;
      const u = dx * c + dy * s, v = -dx * s + dy * c;
      if ((u / a) ** 2 + (v / b) ** 2 <= 1) return true;
    }
  }
  return false;
}

/** Hold/rearm detector. update(hands, hat, t) → { fired, touching }. */
export function createHatTipDetector({ holdMs = 250, rearmMs = 700, reach = 1.35 } = {}) {
  let since = null, armed = true, offSince = null, count = 0, lastFire = -Infinity;
  let cfg = { holdMs, rearmMs, reach };
  return {
    update(hands, hat, t) {
      const on = handOnHat(hands, hat, cfg.reach);
      let fired = false;
      if (on) {
        offSince = null;
        if (since == null) since = t;
        if (armed && t - since >= cfg.holdMs && t - lastFire > 300) { fired = true; armed = false; count++; lastFire = t; }
      } else {
        since = null;
        if (offSince == null) offSince = t;
        if (!armed && t - offSince >= cfg.rearmMs) armed = true;
      }
      return { fired, touching: on };
    },
    configure(c = {}) { cfg = { ...cfg, ...Object.fromEntries(Object.entries(c).filter(([, v]) => Number.isFinite(+v)).map(([k, v]) => [k, +v])) }; },
    count: () => count,
    reset() { since = null; armed = true; offSince = null; },
  };
}
