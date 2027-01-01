// Dual camera — two camera feeds on one qualia screen (duo sets).
//
// How it plugs in without touching any camera consumer:
//   1. Open camera 1 and camera 2 with getUserMedia (two independent tracks).
//   2. Composite both into one canvas (side by side / stacked / picture-in-
//      picture / blend) and hand `canvas.captureStream()` to pose.startCamera
//      as an external stream. The shown #video, the camera quale, the detector
//      quale, the object detector, split-screen and recording all read that
//      element — they see ONE frame with both performers in it.
//   3. Pose runs per camera on the RAW feeds (full resolution, no inset
//      shrinking, no blend ghosting): the page's pose instance detects on
//      camera 1, a second createPose() instance (its own worker) detects on
//      camera 2. Each maps its landmarks into composite coords (the same
//      cover-fit the compositor draws), and camera 2's people are appended to
//      camera 1's and carry person.cam = 1. The pose.* / pose.rel.* channels
//      follow camera 1's first person and pose.b.* camera 2's, each picked by
//      camera (primaryPerson / secondPerson in pose-features.js) — not by
//      index, since camera 2's performer is people[0] whenever camera 1 sees
//      nobody.
//
// Finer control of the view (all saved, all on the code API — qualia.cam.dual*):
//   · framing — each camera can be zoomed and slid inside its own panel, for a
//     performer who isn't in the middle of their camera's picture;
//   · the seam — in side / stacked, camera 1's share of the frame (not always
//     half and half); in picture-in-picture, the inset's size;
//   · blend — which blend mode lays camera 2 over camera 1, and how strongly.
// The geometry for all of it is the pure half, dual-cam-layout.js.
//
// Feasibility: laptops / desktops open two webcams fine (MacBook built-in +
// USB or Continuity Camera; Chrome, Safari, Firefox). Most phones can't run
// two lenses at once from the browser — Android Chrome usually fails the
// second getUserMedia (NotReadableError) or silently steals the first
// camera's track; iOS Safari mutes the first track. Both are detected below
// and reported as a clear "this device can't" instead of a broken preview.

import { createPose } from './pose.js';
import { getMirror, getRotation } from './video.js';
import {
  DUAL_LAYOUTS, DUAL_LAYOUT_LABELS, PIP_CORNERS, BLEND_MODES, BLEND_MODE_LABELS, BLEND_OPS,
  visibleCrop,
  OUT_W, OUT_H, ZOOM_MAX, ZOOM_MIN_BLEND, SPLIT_MIN, SPLIT_MAX, PIP_SIZE_MIN, PIP_SIZE_MAX,
  cleanSplit, cleanPipSize, cleanMix, cleanBlendMode, cleanFrame,
  layoutRects, makeFit, fitFeed, fitZoom, mapPoint,
} from './dual-cam-layout.js';

export {
  DUAL_LAYOUTS, DUAL_LAYOUT_LABELS, PIP_CORNERS, BLEND_MODES, BLEND_MODE_LABELS,
  ZOOM_MAX, ZOOM_MIN_BLEND, SPLIT_MIN, SPLIT_MAX, PIP_SIZE_MIN, PIP_SIZE_MAX,
};
const ROTATIONS = [0, 90, 180, 270];

const PREFS_KEY = 'voidstar.qualia.dualCam';
const OUT_FPS = 30;
const SAVE_DEBOUNCE_MS = 400;      // sliders / patterned knobs: don't hit localStorage per event

export class DualCamUnsupportedError extends Error {
  constructor(message) { super(message); this.name = 'DualCamUnsupportedError'; }
}

function loadPrefs() {
  const d = {
    on: false, layout: 'side', swap: false, pose2: true, cam2: null, rot1: 0, rot2: 0, pipCorner: 'br',
    split: cleanSplit(), pipSize: cleanPipSize(), blendMode: 'screen', blendMix: 1,
    frame1: cleanFrame(), frame2: cleanFrame(),
  };
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY)) || {};
    return {
      on: !!p.on,
      layout: DUAL_LAYOUTS.includes(p.layout) ? p.layout : d.layout,
      swap: !!p.swap,
      pose2: p.pose2 !== false,
      cam2: typeof p.cam2 === 'string' ? p.cam2 : null,
      rot1: ROTATIONS.includes(p.rot1) ? p.rot1 : 0,
      rot2: ROTATIONS.includes(p.rot2) ? p.rot2 : 0,
      pipCorner: PIP_CORNERS.includes(p.pipCorner) ? p.pipCorner : 'br',
      split: cleanSplit(p.split),
      pipSize: cleanPipSize(p.pipSize),
      blendMode: cleanBlendMode(p.blendMode),
      blendMix: cleanMix(p.blendMix),
      frame1: cleanFrame(p.frame1),
      frame2: cleanFrame(p.frame2),
    };
  } catch { return d; }
}

function stopStream(s) {
  try { s?.getTracks().forEach(t => t.stop()); } catch {}
}

/** Hidden, decoding <video> for a raw feed. Kept in the DOM at 2px with a
 *  hair of opacity (not display:none / off-screen) — some mobile builds stop
 *  decoding a detached or invisible element. No `autoplay` attribute: Chrome
 *  pauses offscreen muted *autoplay* videos; play() is called explicitly. */
function makeFeedVideo() {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.setAttribute('playsinline', '');
  v.setAttribute('aria-hidden', 'true');
  v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1;';
  document.body.appendChild(v);
  return v;
}

function waitForFrames(v, ms = 4000) {
  if (v.readyState >= 2 && v.videoWidth) return Promise.resolve(true);
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => { if (done) return; done = true; clearInterval(poll); clearTimeout(timer); resolve(ok); };
    const poll = setInterval(() => { if (v.readyState >= 2 && v.videoWidth) finish(true); }, 60);
    const timer = setTimeout(() => finish(v.readyState >= 2 && !!v.videoWidth), ms);
  });
}

/**
 * @param {{ pose: ReturnType<typeof createPose>, videoEl: HTMLVideoElement,
 *           onChange?: (state) => void }} opts
 */
export function createDualCam({ pose, videoEl, onChange } = {}) {
  const prefs = loadPrefs();
  let active = false;
  let busy = false;
  let streamA = null, streamB = null;
  let vA = null, vB = null;
  let canvas = null, ctx = null, outStream = null;
  let raf = 0, lastDraw = 0;
  let poseB = null;
  let deviceA = null, deviceB = null;
  let lastError = '';
  let stopping = false;

  // Where each camera sits in the composite frame (normalized), published on
  // the pose frame so overlays can frame each performer's panel. null = off.
  function publishRects() {
    pose.frame.camRects = active ? rects() : null;
    pose.frame.camLayout = active ? prefs.layout : null;
  }

  const rectOpts = { split: 0.5, pipSize: 0.32, mirror: false, rotation: 0 };
  function rects() {
    rectOpts.split = prefs.split; rectOpts.pipSize = prefs.pipSize;
    rectOpts.mirror = getMirror(); rectOpts.rotation = getRotation();
    return layoutRects(prefs.layout, prefs.swap, prefs.pipCorner, rectOpts);
  }
  function rotOf(idx) { return idx === 0 ? prefs.rot1 : prefs.rot2; }
  function frameOf(idx) { return idx === 0 ? prefs.frame1 : prefs.frame2; }

  let saveTimer = 0;
  function savePrefs() {
    clearTimeout(saveTimer); saveTimer = 0;
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch {}
  }
  // For the continuous knobs (sliders, patterned lanes): one write after the
  // last change instead of one per event.
  function savePrefsSoon() {
    if (saveTimer) return;
    saveTimer = setTimeout(savePrefs, SAVE_DEBOUNCE_MS);
  }
  function emit() {
    try { onChange?.(getState()); } catch (err) { console.warn('[qualia] dual cam onChange:', err); }
  }
  function zoomMinOf(idx) {
    if (prefs.layout === 'blend') return ZOOM_MIN_BLEND;
    const v = idx === 0 ? vA : vB;
    return fitZoom(v?.videoWidth, v?.videoHeight, rects()[idx], rotOf(idx));
  }
  function getState() {
    return {
      active, busy, error: lastError,
      layout: prefs.layout, swap: prefs.swap, pose2: prefs.pose2,
      rot1: prefs.rot1, rot2: prefs.rot2, pipCorner: prefs.pipCorner,
      split: prefs.split, pipSize: prefs.pipSize,
      blendMode: prefs.blendMode, blendMix: prefs.blendMix,
      frame1: { ...prefs.frame1 }, frame2: { ...prefs.frame2 },
      // Lowest zoom each camera's frame slider can reach in this layout:
      // blend's fixed floor, or the zoom at which that feed just fits whole.
      zoomMin: [0, 1].map(zoomMinOf),
      wanted: prefs.on, cam2: deviceB || prefs.cam2,
      labelA: streamA?.getVideoTracks()[0]?.label || '',
      labelB: streamB?.getVideoTracks()[0]?.label || '',
    };
  }

  // ── Compositor ──────────────────────────────────────────────────────────
  // Each camera's fit (cover-fit + its rotation + its framing) is worked out
  // once per composited frame; the draw and the landmark map both read it.
  const fits = [makeFit(), makeFit()];
  let fitsReady = false;
  function refreshFits() {
    const [ra, rb] = rects();
    fitFeed(fits[0], vA?.videoWidth, vA?.videoHeight, ra, prefs.rot1, prefs.frame1, prefs.layout);
    fitFeed(fits[1], vB?.videoWidth, vB?.videoHeight, rb, prefs.rot2, prefs.frame2, prefs.layout);
    fitsReady = true;
    return [ra, rb];
  }
  function drawFeed(v, r, f, alpha = 1, op = 'source-over') {
    if (!v.videoWidth || !v.videoHeight || v.readyState < 2) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x * OUT_W, r.y * OUT_H, f.dw, f.dh);
    ctx.clip();
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = op;
    ctx.translate(f.cx, f.cy);
    if (f.th) ctx.rotate(f.th);
    ctx.drawImage(v, -f.vw * f.s / 2, -f.vh * f.s / 2, f.vw * f.s, f.vh * f.s);
    ctx.restore();
  }
  function drawComposite() {
    const [ra, rb] = refreshFits();
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, OUT_W, OUT_H);
    if (prefs.layout === 'blend') {
      // Camera 2 over camera 1 (swap: the other way round — it matters for the
      // modes that aren't symmetric). Default screen at full mix: two dark
      // stages read as one.
      const op = BLEND_OPS[prefs.blendMode] || 'screen';
      if (prefs.swap) { drawFeed(vB, rb, fits[1]); drawFeed(vA, ra, fits[0], prefs.blendMix, op); }
      else            { drawFeed(vA, ra, fits[0]); drawFeed(vB, rb, fits[1], prefs.blendMix, op); }
      return;
    }
    // PiP: big feed first, inset on top (rect order already handles swap).
    // A feed zoomed out to fit leaves bars in its panel: black them first, so
    // the inset's bars don't show the big feed through.
    ctx.fillStyle = '#000';
    const big = ra.w * ra.h >= rb.w * rb.h;
    const inset = big ? rb : ra;
    const blackInset = () => ctx.fillRect(inset.x * OUT_W, inset.y * OUT_H, inset.w * OUT_W, inset.h * OUT_H);
    if (big) { drawFeed(vA, ra, fits[0]); blackInset(); drawFeed(vB, rb, fits[1]); }
    else     { drawFeed(vB, rb, fits[1]); blackInset(); drawFeed(vA, ra, fits[0]); }
    if (prefs.layout === 'pip') {
      const r = big ? rb : ra;
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 2;
      ctx.strokeRect(r.x * OUT_W + 1, r.y * OUT_H + 1, r.w * OUT_W - 2, r.h * OUT_H - 2);
    } else {
      // Hairline seam so the two halves read as two panels, not a glitch.
      ctx.fillStyle = 'rgba(0,0,0,0.9)';
      if (prefs.layout === 'side') ctx.fillRect(Math.round(Math.max(ra.x, rb.x) * OUT_W) - 1, 0, 2, OUT_H);
      else ctx.fillRect(0, Math.round(Math.max(ra.y, rb.y) * OUT_H) - 1, OUT_W, 2);
    }
  }
  function loop(t) {
    if (!active) return;
    raf = requestAnimationFrame(loop);
    if (t - lastDraw < 1000 / OUT_FPS - 2) return;
    lastDraw = t;
    // The PiP corner is on-screen, so a mirror or rotate toggle moves the inset.
    const m = getMirror(), r = getRotation();
    if (m !== lastMirror || r !== lastRotation) { lastMirror = m; lastRotation = r; publishRects(); }
    drawComposite();
  }
  let lastMirror = null, lastRotation = null;

  // Raw-feed landmark → composite coords, for camera index 0 / 1. Uses the
  // same fit the compositor draws with, so skeletons sit on the bodies however
  // a panel is framed. Fits are refreshed once per composited frame, so the
  // per-landmark map is just arithmetic.
  // Raw-feed landmark → composite coords, plus whether that point is actually
  // on screen in this camera's panel. The model guesses joints it can't see
  // (a head-and-shoulders cam still returns hips and wrists, well below the
  // frame); single-cam those land off screen, but in a picture-in-picture
  // they'd spill over the other camera. Off-panel joints come back with
  // inside=false and pose.js zeroes their visibility.
  // The raw-picture box this camera's panel shows — body detection runs on
  // just that (see visibleCrop). null = whole picture.
  function cropFor(idx) {
    return () => {
      if (!active) return null;
      if (!fitsReady) refreshFits();
      return visibleCrop(fits[idx], rects()[idx]);
    };
  }
  function mapperFor(idx) {
    return (x, y) => {
      if (!fitsReady) refreshFits();
      const [mx, my] = mapPoint(fits[idx], x, y);
      const r = rects()[idx];
      const e = 0.005;
      const inside = x >= -e && x <= 1 + e && y >= -e && y <= 1 + e
        && mx >= r.x - e && mx <= r.x + r.w + e && my >= r.y - e && my <= r.y + r.h + e;
      return [mx, my, inside];
    };
  }

  // ── Open / close ────────────────────────────────────────────────────────
  async function openCam(deviceId) {
    const attempts = [
      // 1080p so a rotated / zoomed panel isn't upscaled from 720 (see OUT_W).
      { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } },
      { deviceId: { exact: deviceId } },
    ];
    let lastErr = null;
    for (const c of attempts) {
      try { return await navigator.mediaDevices.getUserMedia({ video: c }); }
      catch (err) {
        lastErr = err;
        if (err?.name !== 'OverconstrainedError') break;
      }
    }
    throw lastErr;
  }

  async function listCams() {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      return all.filter(d => d.kind === 'videoinput');
    } catch { return []; }
  }

  /** Quick capability probe for the UI: how many cameras, and whether the
   *  browser could even try. Doesn't open anything. */
  async function probe() {
    const ok = !!(navigator.mediaDevices?.getUserMedia && HTMLCanvasElement.prototype.captureStream);
    const cams = await listCams();
    return { supported: ok, cameras: cams.length, list: cams };
  }

  function teardown() {
    active = false;
    fitsReady = false;
    publishRects();
    cancelAnimationFrame(raf); raf = 0;
    if (poseB) {
      pose.setCompanion(null);
      poseB.stopCanvasDetection();
      poseB.setLandmarkMap(null);
      poseB.setDetectRotation(null);
      poseB.setDetectCrop(null);
    }
    stopStream(streamA); stopStream(streamB); stopStream(outStream);
    streamA = streamB = outStream = null;
    for (const v of [vA, vB]) {
      if (!v) continue;
      try { v.srcObject = null; v.remove(); } catch {}
    }
    vA = vB = null;
    canvas = ctx = null;
    deviceA = deviceB = null;
  }

  /**
   * Turn dual mode on. cam1 = the camera currently open (or `deviceA`),
   * cam2 = `deviceB` / the remembered one / the first other camera.
   * On failure: camera 1 is reopened single, and the error is thrown with a
   * human-readable message (DualCamUnsupportedError when it's the device).
   */
  async function enable({ deviceA: wantA, deviceB: wantB } = {}) {
    if (busy) return getState();
    let keepA = null;
    if (active) {
      if (!wantB || wantB === deviceB) return getState();
      keepA = deviceA;   // re-pick camera 2 only: camera 1 stays the same lens
      await disable({ reopen: false, keepWanted: true });
    }
    busy = true; lastError = ''; emit();
    const prevA = wantA || keepA || pose.getActiveDeviceId?.() || null;
    try {
      const cams = await listCams();
      if (cams.length < 2) {
        throw new DualCamUnsupportedError('dual camera needs two cameras — only one found');
      }
      if (!HTMLCanvasElement.prototype.captureStream) {
        throw new DualCamUnsupportedError('this browser cannot composite camera feeds (no canvas.captureStream)');
      }
      // Camera 1 = the open lens (or the first); camera 2 = choice, memory,
      // or the first other lens. Device ids are only meaningful once
      // permission was granted, which the single-camera path already did.
      const idA = (prevA && cams.some(c => c.deviceId === prevA)) ? prevA : cams[0].deviceId;
      const pickB = [wantB, prefs.cam2].find(id => id && id !== idA && cams.some(c => c.deviceId === id));
      const idB = pickB || cams.find(c => c.deviceId !== idA).deviceId;

      // Release the single-camera stream first: phones that can hold only one
      // lens need it free to even try, and pose.startCamera reopens below.
      pose.stopCamera();
      streamA = await openCam(idA);
      try {
        streamB = await openCam(idB);
      } catch (err) {
        throw new DualCamUnsupportedError(
          err?.name === 'NotReadableError' || err?.name === 'AbortError'
            ? 'this device can\'t run two cameras at once (common on phones) — staying on one camera'
            : `could not open the second camera: ${err?.message || err?.name || err}`);
      }
      vA = makeFeedVideo(); vB = makeFeedVideo();
      vA.srcObject = streamA; vB.srcObject = streamB;
      vA.play().catch(() => {}); vB.play().catch(() => {});
      const [okA, okB] = await Promise.all([waitForFrames(vA), waitForFrames(vB)]);
      // Phones that "allow" a second open often just steal the first lens:
      // its track ends or mutes, or never delivers a frame.
      const trackA = streamA.getVideoTracks()[0];
      const trackB = streamB.getVideoTracks()[0];
      const aDead = !okA || trackA?.readyState !== 'live' || trackA?.muted;
      const bDead = !okB || trackB?.readyState !== 'live' || trackB?.muted;
      if (aDead || bDead) {
        throw new DualCamUnsupportedError('this device can\'t run two cameras at once (common on phones) — staying on one camera');
      }

      canvas = document.createElement('canvas');
      canvas.width = OUT_W; canvas.height = OUT_H;
      ctx = canvas.getContext('2d', { alpha: false });
      drawComposite();
      outStream = canvas.captureStream(OUT_FPS);
      deviceA = trackA.getSettings?.().deviceId || idA;
      deviceB = trackB.getSettings?.().deviceId || idB;
      active = true;
      publishRects();
      lastDraw = 0;
      raf = requestAnimationFrame(loop);

      // Camera 2 lost mid-set (unplugged / reclaimed): fall back to camera 1.
      trackB.addEventListener('ended', () => {
        if (!active || stopping) return;
        console.warn('[qualia] dual cam: camera 2 lost — back to one camera');
        lastError = 'camera 2 disconnected — back to one camera';
        disable({ keepWanted: true }).catch(() => {});
      });

      await pose.startCamera({
        video: videoEl,
        stream: outStream,
        controlTrack: trackA,          // zoom / exposure / keep-alive follow camera 1
        detectOn: vA,
        mapLandmarks: mapperFor(0),
        // The detector gets camera 1's frame turned upright (its panel rotation).
        detectRotation: () => rotOf(0),
        detectCrop: cropFor(0),
        // Any other camera path (source off, flip, picker, recovery) stops the
        // composite through pose.stopCamera() — release both lenses with it.
        onStop: () => {
          if (stopping) return;
          teardown();
          prefs.on = false; savePrefs();
          emit();
        },
      });
      setPose2(prefs.pose2);

      prefs.on = true;
      prefs.cam2 = deviceB;
      savePrefs();
      return getState();
    } catch (err) {
      lastError = err?.message || String(err);
      console.warn('[qualia] dual cam failed:', err);
      stopping = true;
      try { if (pose.isExternalStream?.()) pose.stopCamera(); } finally { stopping = false; }
      teardown();
      // Back to the single camera the performer had.
      try { await pose.startCamera({ deviceId: prevA || undefined, video: videoEl }); }
      catch (e) { console.warn('[qualia] dual cam: could not reopen camera 1:', e); }
      prefs.on = false; savePrefs();
      throw err;
    } finally {
      busy = false;
      emit();
    }
  }

  /** Back to one camera (camera 1, reopened through the normal path). */
  async function disable({ reopen = true, keepWanted = false } = {}) {
    if (!active) { if (!keepWanted) { prefs.on = false; savePrefs(); } emit(); return getState(); }
    const idA = deviceA;
    stopping = true;
    try { pose.stopCamera(); } finally { stopping = false; }
    teardown();
    if (!keepWanted) { prefs.on = false; savePrefs(); }
    if (reopen) {
      try { await pose.startCamera({ deviceId: idA || undefined, video: videoEl }); }
      catch (err) { lastError = `could not reopen camera 1: ${err?.message || err}`; }
    }
    emit();
    return getState();
  }

  /** Pose on camera 2 on/off (camera 1's pose is the pose card's). */
  function setPose2(on) {
    prefs.pose2 = !!on;
    savePrefs();
    if (!active) { emit(); return prefs.pose2; }
    if (prefs.pose2) {
      if (!poseB) {
        poseB = createPose();
        poseB.setCamTag(1);
      }
      poseB.setLandmarkMap(mapperFor(1));
      poseB.setDetectRotation(() => rotOf(1));
      poseB.setDetectCrop(cropFor(1));
      pose.setCompanion(poseB);   // syncs every pose setting from camera 1
      poseB.startCanvasDetection(vB).catch((err) => {
        console.warn('[qualia] dual cam: camera 2 pose unavailable:', err);
      });
    } else if (poseB) {
      pose.setCompanion(null);
      poseB.stopCanvasDetection();
    }
    emit();
    return prefs.pose2;
  }

  function setLayout(layout) {
    if (!DUAL_LAYOUTS.includes(layout)) return prefs.layout;
    prefs.layout = layout;
    publishRects();
    savePrefs();
    emit();
    return prefs.layout;
  }
  /** Rotate one camera's feed inside its panel (idx 0 = cam 1, 1 = cam 2).
   *  The preview's own rotate still turns the whole composite. */
  function setRotation(idx, deg) {
    const d = ((Math.round(deg / 90) * 90) % 360 + 360) % 360;
    if (idx === 0) prefs.rot1 = d; else prefs.rot2 = d;
    fitsReady = false;
    savePrefs();
    emit();
    return d;
  }
  function cycleRotation(idx) { return setRotation(idx, rotOf(idx) + 90); }
  function setPipCorner(c) {
    if (!PIP_CORNERS.includes(c)) return prefs.pipCorner;
    prefs.pipCorner = c;
    publishRects();
    fitsReady = false;
    savePrefs();
    emit();
    return prefs.pipCorner;
  }
  function setSwap(on) {
    prefs.swap = !!on;
    publishRects();
    fitsReady = false;
    savePrefs();
    emit();
    return prefs.swap;
  }

  // ── Finer control: the seam, the inset, the blend, each camera's framing ──
  // These are continuous knobs (sliders, patterned lanes), so they save on a
  // short debounce. They take effect on the next composited frame.

  /** Side / stacked: camera 1's share of the frame (0.2–0.8; 0.5 = halves). */
  function setSplit(v) {
    prefs.split = cleanSplit(v);
    publishRects();
    fitsReady = false;
    savePrefsSoon();
    emit();
    return prefs.split;
  }
  /** Picture-in-picture: the inset's width as a fraction of the frame. */
  function setPipSize(v) {
    prefs.pipSize = cleanPipSize(v);
    publishRects();
    fitsReady = false;
    savePrefsSoon();
    emit();
    return prefs.pipSize;
  }
  /** Blend: how camera 2 is laid over camera 1 — one of BLEND_MODES. */
  function setBlendMode(mode) {
    if (!BLEND_MODES.includes(mode)) return prefs.blendMode;
    prefs.blendMode = mode;
    savePrefs();
    emit();
    return prefs.blendMode;
  }
  /** Blend: camera 2's strength, 0 (camera 1 only) … 1 (full). */
  function setBlendMix(v) {
    prefs.blendMix = cleanMix(v);
    savePrefsSoon();
    emit();
    return prefs.blendMix;
  }
  /**
   * Frame one camera inside its panel (idx 0 = cam 1, 1 = cam 2). `patch` is
   * any of { x, y, zoom } (see cleanFrame); null / false resets to centred.
   * Landmarks follow, since they map through the same fit.
   */
  function setFrame(idx, patch) {
    const key = idx === 0 ? 'frame1' : 'frame2';
    prefs[key] = (patch === null || patch === false) ? cleanFrame() : cleanFrame(patch, prefs[key]);
    fitsReady = false;
    savePrefsSoon();
    emit();
    return { ...prefs[key] };
  }

  return {
    enable, disable, probe, listCams,
    setLayout, setSwap, setPose2, setRotation, cycleRotation, setPipCorner,
    setSplit, setPipSize, setBlendMode, setBlendMix, setFrame,
    getFrame: (idx) => ({ ...frameOf(idx) }),
    getState,
    isActive: () => active,
    isWanted: () => prefs.on,
    getLayout: () => prefs.layout,
    /** deviceId of camera 1 / camera 2 while active. */
    getDeviceIds: () => ({ a: deviceA, b: deviceB }),
  };
}
