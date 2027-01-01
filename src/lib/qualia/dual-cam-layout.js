// Dual camera — the geometry: where each camera's panel sits in the composite
// frame, how its feed is fitted (and framed: pan / zoom) inside that panel, and
// where a raw-feed landmark therefore lands. Pure and DOM-free so
// scripts/check-qualia-dual-cam.mjs can exercise it headlessly; dual-cam.js is
// the half that owns the cameras, the canvas and the prefs.
//
// One fit drives BOTH the drawn picture and the pose landmarks (fitFeed →
// drawFeed / mapPoint), which is what keeps skeletons on the bodies however a
// panel is framed.

export const DUAL_LAYOUTS = ['side', 'stack', 'pip', 'blend'];
export const DUAL_LAYOUT_LABELS = { side: 'side by side', stack: 'stacked', pip: 'picture-in-picture', blend: 'blend' };
export const PIP_CORNERS = ['br', 'bl', 'tr', 'tl'];

// How camera 2 is laid over camera 1 in the blend layout → canvas composite op.
// `mix` is a plain crossfade (camera 2 drawn over camera 1 at the mix opacity).
export const BLEND_OPS = {
  screen: 'screen', lighten: 'lighten', add: 'lighter',
  difference: 'difference', multiply: 'multiply', overlay: 'overlay', mix: 'source-over',
};
export const BLEND_MODES = Object.keys(BLEND_OPS);
export const BLEND_MODE_LABELS = {
  screen: 'screen', lighten: 'lighten', add: 'add', difference: 'difference',
  multiply: 'multiply', overlay: 'overlay', mix: 'crossfade',
};

// Composite size. 1080p: at 720p a camera rotated 90/270 filling the main
// panel was a 720 px-wide feed stretched to 1280, then stretched again to a
// retina screen — visibly soft (Jan 2027, Anker C200 at 270° behind a PiP).
// Still a cheap GPU blit; pose reads the raw feeds, not this canvas.
export const OUT_W = 1920, OUT_H = 1080;
export const PIP_MARGIN = 0.03;

export const SPLIT_DEFAULT = 0.5, SPLIT_MIN = 0.2, SPLIT_MAX = 0.8;
export const PIP_SIZE_DEFAULT = 0.32, PIP_SIZE_MIN = 0.15, PIP_SIZE_MAX = 0.6;
export const ZOOM_MAX = 4;
export const ZOOM_MIN_BLEND = 0.5;        // blend may shrink a feed this far
// Side / stack / pip may shrink a feed only as far as it takes to fit it whole
// in its panel (black bars, nothing cut off) — e.g. a camera turned 90° in a
// landscape panel. Never below this, whatever the shapes.
export const ZOOM_MIN_FIT = 0.25;

const num = (v, d) => { const n = typeof v === 'string' && v.trim() === '' ? NaN : +v; return Number.isFinite(n) ? n : d; };
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Camera 1's share of the frame in side / stacked (camera 2 gets the rest). */
export function cleanSplit(v) { return clamp(num(v, SPLIT_DEFAULT), SPLIT_MIN, SPLIT_MAX); }
/** PiP inset width as a fraction of the frame. */
export function cleanPipSize(v) { return clamp(num(v, PIP_SIZE_DEFAULT), PIP_SIZE_MIN, PIP_SIZE_MAX); }
/** Camera 2's opacity in blend. */
export function cleanMix(v) { return clamp(num(v, 1), 0, 1); }
export function cleanBlendMode(v) { return BLEND_MODES.includes(v) ? v : 'screen'; }

/**
 * One camera's framing inside its panel.
 *   x, y  [-1, +1] slide the picture right / down, as a fraction of the travel
 *         available (see fitFeed) — 0 is centred, ±1 is an edge of the feed
 *         against the edge of the panel.
 *   zoom  1 = just fills the panel; up to ZOOM_MAX. Below 1 the feed shrinks:
 *         side / stack / pip down to where it just fits whole (fitZoom),
 *         blend down to ZOOM_MIN_BLEND. The stored value is kept as given
 *         (down to ZOOM_MIN_FIT); each layout clamps it.
 * Merges `patch` over `base`; junk falls back to the base value.
 */
export function cleanFrame(patch, base) {
  const b = base || { x: 0, y: 0, zoom: 1 };
  const p = patch && typeof patch === 'object' ? patch : {};
  return {
    x: clamp(num(p.x, b.x), -1, 1),
    y: clamp(num(p.y, b.y), -1, 1),
    zoom: clamp(num(p.zoom, b.zoom), ZOOM_MIN_FIT, ZOOM_MAX),
  };
}

/**
 * The composite corner that the preview shows at screen corner `corner`
 * ('tl' | 'tr' | 'bl' | 'br'). The preview applies rotate(rot) clockwise and
 * then the mirror, so undo them in reverse: mirror first, then rotate back.
 */
export function compositeCorner(corner, mirror, rot) {
  let x = corner[1] === 'l' ? -1 : 1, y = corner[0] === 't' ? -1 : 1;
  if (mirror) x = -x;
  switch (((Math.round(rot / 90) * 90) % 360 + 360) % 360) {
    case  90: [x, y] = [y, -x]; break;   // undo a quarter turn clockwise
    case 180: [x, y] = [-x, -y]; break;
    case 270: [x, y] = [-y, x]; break;
  }
  return { right: x > 0, bottom: y > 0 };
}

/**
 * Rects (normalized 0..1 of the composite) for [camera 1, camera 2].
 * @param {string} layout
 * @param {boolean} swap      side/stack: the cameras trade places (each keeps
 *                            its share); pip: camera 1 becomes the inset.
 * @param {string} pipCorner  the corner AS SEEN ON SCREEN. The preview shows
 *                            the composite through the global rotate + mirror
 *                            (CSS `scaleX(-1) rotate(N)`), so the inset goes
 *                            to whichever composite corner lands there.
 * @param {{ split?: number, pipSize?: number, mirror?: boolean, rotation?: number }} [o]
 */
export function layoutRects(layout, swap, pipCorner = 'br', o) {
  const split = cleanSplit(o?.split);
  let a, b;
  switch (layout) {
    case 'stack':
      a = { x: 0, y: 0, w: 1, h: split }; b = { x: 0, y: split, w: 1, h: 1 - split };
      if (swap) { a.y = 1 - split; b.y = 0; }
      break;
    case 'pip': {
      const w = cleanPipSize(o?.pipSize), h = w;   // same aspect as the frame (16:9 inset)
      const my = PIP_MARGIN * (OUT_W / OUT_H);     // same margin in px on both axes
      const { right, bottom } = compositeCorner(pipCorner, !!o?.mirror, o?.rotation || 0);
      a = { x: 0, y: 0, w: 1, h: 1 };
      b = { x: right ? 1 - w - PIP_MARGIN : PIP_MARGIN, y: bottom ? 1 - h - my : my, w, h };
      if (swap) { const t = a; a = b; b = t; }
      break;
    }
    case 'blend': a = { x: 0, y: 0, w: 1, h: 1 }; b = { x: 0, y: 0, w: 1, h: 1 }; break;
    case 'side':
    default:
      a = { x: 0, y: 0, w: split, h: 1 }; b = { x: split, y: 0, w: 1 - split, h: 1 };
      if (swap) { a.x = 1 - split; b.x = 0; }
      break;
  }
  return [a, b];
}

/** A reusable fit record for fitFeed (one per camera — no per-frame garbage). */
export function makeFit() {
  return { s: 1, cx: 0, cy: 0, dw: 0, dh: 0, vw: 16, vh: 9, th: 0, tx: 0, ty: 0 };
}

/**
 * Fit a vw×vh feed, rotated by `rot` (clockwise degrees; 90/270 swap its
 * effective width/height), into rect `r` of the composite, framed by `frame`.
 *
 * Unframed it is a centred cover-fit. `zoom` scales that up; x / y then slide
 * the picture by a fraction of the travel:
 *   · side / stack / pip — the travel is exactly how far the feed overhangs
 *     the panel, so at zoom ≥ 1 the panel is always filled (no black bars).
 *     Zoomed out (down to fitZoom) the feed sits inside its panel with bars
 *     and slides within them;
 *   · blend — half the frame more, so two performers can be set side by side
 *     or overlapped; whatever a feed doesn't cover stays black, which adds
 *     nothing under the light blend modes.
 * Pan is in the composite's own axes (before the whole-frame mirror / rotate),
 * so a framing keeps showing the same part of the camera when the mirror is
 * toggled. Writes into `out` (see makeFit) and returns it.
 */
/**
 * The zoom at which a vw×vh feed (rotated by `rot`) just fits whole inside
 * rect `r` — the contain-fit as a fraction of the cover-fit (1 when the
 * shapes match). Side / stack / pip can zoom out this far, never further.
 */
export function fitZoom(vw, vh, r, rot) {
  vw = vw || 16; vh = vh || 9;
  const side = rot === 90 || rot === 270;
  const ew = side ? vh : vw, eh = side ? vw : vh;
  const dw = r.w * OUT_W, dh = r.h * OUT_H;
  const cover = Math.max(dw / ew, dh / eh), contain = Math.min(dw / ew, dh / eh);
  return Math.max(ZOOM_MIN_FIT, contain / cover);
}

export function fitFeed(out, vw, vh, r, rot, frame, layout) {
  vw = vw || 16; vh = vh || 9;
  const side = rot === 90 || rot === 270;
  const ew = side ? vh : vw, eh = side ? vw : vh;
  const dw = r.w * OUT_W, dh = r.h * OUT_H;
  const blend = layout === 'blend';
  const z = clamp(frame ? frame.zoom : 1, blend ? ZOOM_MIN_BLEND : fitZoom(vw, vh, r, rot), ZOOM_MAX);
  const s = Math.max(dw / ew, dh / eh) * z;
  // Travel: how far the feed overhangs the panel — or, zoomed out to fit,
  // how much room it has inside it (so a fitted feed can still be slid
  // within its black bars).
  const tx = blend ? Math.max(0, (ew * s - dw) / 2) + dw / 2 : Math.abs(ew * s - dw) / 2;
  const ty = blend ? Math.max(0, (eh * s - dh) / 2) + dh / 2 : Math.abs(eh * s - dh) / 2;
  out.s = s;
  out.dw = dw; out.dh = dh;
  out.vw = vw; out.vh = vh;
  out.th = (rot * Math.PI) / 180;
  out.tx = tx; out.ty = ty;
  out.cx = (r.x + r.w / 2) * OUT_W + (frame ? frame.x : 0) * tx;
  out.cy = (r.y + r.h / 2) * OUT_H + (frame ? frame.y : 0) * ty;
  return out;
}

/**
 * Raw-feed point (normalized 0..1 of the camera's own picture) → composite
 * coords (normalized), through the same fit the compositor draws with.
 * @returns {[number, number]}
 */
export function mapPoint(f, x, y) {
  // Raw-frame offset from centre, rotated like the drawn feed (canvas
  // rotate(θ): (dx,dy) → (dx·cos − dy·sin, dx·sin + dy·cos)).
  const dx = (x - 0.5) * f.vw * f.s, dy = (y - 0.5) * f.vh * f.s;
  const c = Math.cos(f.th), sn = Math.sin(f.th);
  return [(f.cx + dx * c - dy * sn) / OUT_W, (f.cy + dx * sn + dy * c) / OUT_H];
}

/** Inverse of mapPoint: composite coords (normalized) → raw-feed normalized. */
export function unmapPoint(f, X, Y) {
  const px = X * OUT_W - f.cx, py = Y * OUT_H - f.cy;
  const c = Math.cos(f.th), sn = Math.sin(f.th);
  const dx = px * c + py * sn, dy = -px * sn + py * c;
  return [dx / (f.vw * f.s) + 0.5, dy / (f.vh * f.s) + 0.5];
}

/**
 * The part of a camera's raw picture its panel actually shows, as a raw-feed
 * box {x, y, w, h} (normalized, clamped to the picture, grown by `margin` of
 * each side so a joint on the panel edge isn't cut off). null when the panel
 * shows (nearly) the whole picture — nothing to crop. Body detection runs on
 * this crop: less off-screen clutter for the model to latch onto, and the
 * performer fills more of its input.
 */
export const DETECT_CROP_MARGIN = 0.04;
export function visibleCrop(f, r, margin = DETECT_CROP_MARGIN) {
  if (!f || !r || !f.s || !f.vw || !f.vh) return null;
  const pts = [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]]
    .map(([X, Y]) => unmapPoint(f, X, Y));
  let x0 = Math.min(...pts.map(p => p[0])), x1 = Math.max(...pts.map(p => p[0]));
  let y0 = Math.min(...pts.map(p => p[1])), y1 = Math.max(...pts.map(p => p[1]));
  const mx = (x1 - x0) * margin, my = (y1 - y0) * margin;
  x0 = Math.max(0, x0 - mx); x1 = Math.min(1, x1 + mx);
  y0 = Math.max(0, y0 - my); y1 = Math.min(1, y1 + my);
  if (x1 - x0 < 0.02 || y1 - y0 < 0.02) return null;
  if (x0 <= 0.01 && y0 <= 0.01 && x1 >= 0.99 && y1 >= 0.99) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
