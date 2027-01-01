// Camera rotation + mirror — applied to BOTH the video preview element (CSS
// transform) and to landmark coordinates (via lmToCanvas) so the rendered
// skeleton tracks the visual orientation of the preview.
//
// Important: lmToCanvas applies rotation FIRST, then mirror — matching CSS
// transform order ("scaleX(-1) rotate(N)" applies right-to-left, i.e.
// rotate then scale). A simpler "flip then rotate" path would also work
// for mirror=on (the X-flip masks a sign error in rotation), but it breaks
// for mirror=off because the masking flip isn't there.

let cameraRotation = 0;   // 0 | 90 | 180 | 270
let mirrorMode    = true; // selfie-style by default

// ── Per-camera persistence ───────────────────────────────────────────────
// Rotation + mirror are physical properties of a camera (a USB cam clamped
// sideways stays sideways; a FaceTime cam wants selfie mirror), so they're
// remembered per deviceId rather than as one global pair. The page tells us
// which camera is live via setActiveCamera(); the setters below then persist
// under that id, and re-activating a known camera restores its transform.
const TRANSFORMS_KEY = 'voidstar.qualia.camTransforms';
let activeCamId = null;

function loadTransforms() {
  try { return JSON.parse(localStorage.getItem(TRANSFORMS_KEY)) || {}; }
  catch { return {}; }
}
function persistTransform() {
  if (!activeCamId) return;
  try {
    const map = loadTransforms();
    map[activeCamId] = { rotation: cameraRotation, mirror: mirrorMode };
    localStorage.setItem(TRANSFORMS_KEY, JSON.stringify(map));
  } catch {}
}

/**
 * Mark `deviceId` as the live camera. If it has a stored transform, apply it
 * and return true; otherwise seed its entry from the current transform (so
 * the very first switch away and back still round-trips) and return false —
 * the caller can then apply its own default (e.g. mirror-by-facing).
 */
export function setActiveCamera(deviceId) {
  activeCamId = deviceId || null;
  if (!activeCamId) return false;
  const entry = loadTransforms()[activeCamId];
  if (entry && typeof entry === 'object') {
    cameraRotation = [0, 90, 180, 270].includes(entry.rotation) ? entry.rotation : 0;
    mirrorMode = !!entry.mirror;
    applyTransform();
    return true;
  }
  persistTransform();
  return false;
}

let _videoEl = null;

export function bindVideoElement(videoEl) {
  _videoEl = videoEl;
  applyTransform();
}

/** Returns the bound HTMLVideoElement (or null if bindVideoElement was
 *  never called). Used by the camera passthrough quale to draw the live
 *  feed onto its own canvas, instead of relying only on the CSS overlay
 *  preview that other quales sit beneath. */
export function getVideoEl() { return _videoEl; }

export function getRotation() { return cameraRotation; }
export function setRotation(deg) {
  const d = ((deg % 360) + 360) % 360;
  cameraRotation = [0, 90, 180, 270].includes(d) ? d : 0;
  applyTransform();
  persistTransform();
}
export function cycleRotation() {
  setRotation(cameraRotation + 90);
  return cameraRotation;
}

export function getMirror() { return mirrorMode; }
export function setMirror(v) { mirrorMode = !!v; applyTransform(); persistTransform(); }
export function toggleMirror() { setMirror(!mirrorMode); return mirrorMode; }

function applyTransform() {
  if (!_videoEl) return;
  // CSS applies right-to-left: rotate first, then scale. lmToCanvas mirrors
  // that order so landmarks end up where the rotated/mirrored preview shows.
  _videoEl.style.transform = `${mirrorMode ? 'scaleX(-1) ' : ''}rotate(${cameraRotation}deg)`;
}

/**
 * Apply the same transform as the CSS preview (`scaleX(-1) rotate(N)`) to a
 * 2D canvas context, centered on (W/2, H/2). Caller must `ctx.save()` /
 * `ctx.restore()` around their draw. Canvas multiplies right-side, so to
 * build the matrix T·S·R (apply R first, then S, then T to a point) we call
 * scale BEFORE rotate; the opposite order builds T·R·S which is rotated 180°
 * from the preview when both transforms are active.
 */
export function applyPreviewTransform(ctx, W, H) {
  ctx.translate(W / 2, H / 2);
  if (mirrorMode) ctx.scale(-1, 1);
  if (cameraRotation !== 0) ctx.rotate((cameraRotation * Math.PI) / 180);
}

/**
 * Map a [0,1]² landmark to canvas pixel coords with rotation + mirror
 * applied — in that order. Matches CSS `scaleX(-1) rotate(N)`.
 *
 * Standard CSS rotation matrix (Y-axis points down, +angle is clockwise on
 * screen):  R(dx, dy) = (dx·cosθ − dy·sinθ,  dx·sinθ + dy·cosθ)
 *   90 CW:   (-dy,  dx)
 *   180:     (-dx, -dy)
 *   270 CW:  ( dy, -dx)
 */
/** Inverse of lmToCanvas: a stage point (px) → raw frame coords (0..1). */
export function canvasToLm(x, y, W, H) {
  if (mirrorMode) x = W - x;
  if (cameraRotation !== 0) {
    const cx = W / 2, cy = H / 2;
    const dx = x - cx, dy = y - cy;
    switch (cameraRotation) {
      case  90: x = cx + dy; y = cy - dx; break;
      case 180: x = cx - dx; y = cy - dy; break;
      case 270: x = cx - dy; y = cy + dx; break;
    }
  }
  return [x / W, y / H];
}
export function lmToCanvas(lmx, lmy, W, H) {
  let x = lmx * W, y = lmy * H;
  if (cameraRotation !== 0) {
    const cx = W / 2, cy = H / 2;
    const dx = x - cx, dy = y - cy;
    switch (cameraRotation) {
      case  90: x = cx - dy; y = cy + dx; break;
      case 180: x = cx - dx; y = cy - dy; break;
      case 270: x = cx + dy; y = cy - dx; break;
    }
  }
  if (mirrorMode) x = W - x;
  return [x, y];
}
