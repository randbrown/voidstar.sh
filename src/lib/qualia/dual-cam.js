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
// Feasibility: laptops / desktops open two webcams fine (MacBook built-in +
// USB or Continuity Camera; Chrome, Safari, Firefox). Most phones can't run
// two lenses at once from the browser — Android Chrome usually fails the
// second getUserMedia (NotReadableError) or silently steals the first
// camera's track; iOS Safari mutes the first track. Both are detected below
// and reported as a clear "this device can't" instead of a broken preview.

import { createPose } from './pose.js';
import { getMirror } from './video.js';

export const DUAL_LAYOUTS = ['side', 'stack', 'pip', 'blend'];
export const DUAL_LAYOUT_LABELS = { side: 'side by side', stack: 'stacked', pip: 'picture-in-picture', blend: 'blend' };
export const PIP_CORNERS = ['br', 'bl', 'tr', 'tl'];
const ROTATIONS = [0, 90, 180, 270];

const PREFS_KEY = 'voidstar.qualia.dualCam';
const OUT_W = 1280, OUT_H = 720;   // composite size — 720p keeps the GPU blit + capture cheap
const OUT_FPS = 30;
const PIP_FRAC = 0.32;             // inset width as a fraction of the frame
const PIP_MARGIN = 0.03;

export class DualCamUnsupportedError extends Error {
  constructor(message) { super(message); this.name = 'DualCamUnsupportedError'; }
}

function loadPrefs() {
  const d = { on: false, layout: 'side', swap: false, pose2: true, cam2: null, rot1: 0, rot2: 0, pipCorner: 'br' };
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

/** Rect (normalized 0..1 of the composite) each camera occupies. */
/** pipCorner names the corner AS SEEN ON SCREEN — with the (global) mirror
 *  on, the composite is flipped, so the inset goes to the opposite x side. */
function layoutRects(layout, swap, pipCorner = 'br') {
  let a, b;
  switch (layout) {
    case 'stack': a = { x: 0, y: 0, w: 1, h: 0.5 }; b = { x: 0, y: 0.5, w: 1, h: 0.5 }; break;
    case 'pip': {
      const w = PIP_FRAC, h = PIP_FRAC;   // same aspect as the frame (16:9 inset)
      const my = PIP_MARGIN * (OUT_W / OUT_H);   // same margin in px on both axes
      let right = pipCorner[1] !== 'l';
      if (getMirror()) right = !right;
      const bottom = pipCorner[0] !== 't';
      a = { x: 0, y: 0, w: 1, h: 1 };
      b = { x: right ? 1 - w - PIP_MARGIN : PIP_MARGIN, y: bottom ? 1 - h - my : my, w, h };
      break;
    }
    case 'blend': a = { x: 0, y: 0, w: 1, h: 1 }; b = { x: 0, y: 0, w: 1, h: 1 }; break;
    case 'side':
    default: a = { x: 0, y: 0, w: 0.5, h: 1 }; b = { x: 0.5, y: 0, w: 0.5, h: 1 }; break;
  }
  if (!swap) return [a, b];
  // Swap: in pip the 2nd camera becomes the big one; elsewhere they trade places.
  return [b, a];
}

/** Cover-fit of a vw×vh source into a normalized rect of the composite. */
function coverFit(vw, vh, r) {
  const dw = r.w * OUT_W, dh = r.h * OUT_H;
  const s = Math.max(dw / vw, dh / vh);
  return { s, cx: (r.x + r.w / 2) * OUT_W, cy: (r.y + r.h / 2) * OUT_H, dw, dh };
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

  function rects() { return layoutRects(prefs.layout, prefs.swap, prefs.pipCorner); }
  function rotOf(idx) { return idx === 0 ? prefs.rot1 : prefs.rot2; }

  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch {}
  }
  function emit() {
    try { onChange?.(getState()); } catch (err) { console.warn('[qualia] dual cam onChange:', err); }
  }
  function getState() {
    return {
      active, busy, error: lastError,
      layout: prefs.layout, swap: prefs.swap, pose2: prefs.pose2,
      rot1: prefs.rot1, rot2: prefs.rot2, pipCorner: prefs.pipCorner,
      wanted: prefs.on, cam2: deviceB || prefs.cam2,
      labelA: streamA?.getVideoTracks()[0]?.label || '',
      labelB: streamB?.getVideoTracks()[0]?.label || '',
    };
  }

  // ── Compositor ──────────────────────────────────────────────────────────
  // Cover-fit of a feed rotated by `rot` (clockwise, like the preview's
  // rotation) into rect r. 90/270 swap the feed's effective width/height.
  function feedFit(v, r, rot) {
    const vw = v?.videoWidth || 16, vh = v?.videoHeight || 9;
    const side = rot === 90 || rot === 270;
    const f = coverFit(side ? vh : vw, side ? vw : vh, r);
    return { ...f, vw, vh, th: (rot * Math.PI) / 180 };
  }
  function drawFeed(v, r, rot, alpha = 1, op = 'source-over') {
    if (!v.videoWidth || !v.videoHeight || v.readyState < 2) return;
    const f = feedFit(v, r, rot);
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x * OUT_W, r.y * OUT_H, f.dw, f.dh);
    ctx.clip();
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = op;
    ctx.translate(f.cx, f.cy);
    if (rot) ctx.rotate(f.th);
    ctx.drawImage(v, -f.vw * f.s / 2, -f.vh * f.s / 2, f.vw * f.s, f.vh * f.s);
    ctx.restore();
  }
  function drawComposite() {
    const [ra, rb] = rects();
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, OUT_W, OUT_H);
    if (prefs.layout === 'blend') {
      drawFeed(vA, ra, prefs.rot1);
      drawFeed(vB, rb, prefs.rot2, 1, 'screen');   // additive-ish: two dark stages read as one
      return;
    }
    // PiP: big feed first, inset on top (rect order already handles swap).
    const big = ra.w * ra.h >= rb.w * rb.h;
    const [first, firstR, firstRot, second, secondR, secondRot] = big
      ? [vA, ra, prefs.rot1, vB, rb, prefs.rot2] : [vB, rb, prefs.rot2, vA, ra, prefs.rot1];
    drawFeed(first, firstR, firstRot);
    drawFeed(second, secondR, secondRot);
    if (prefs.layout === 'pip') {
      const r = big ? rb : ra;
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 2;
      ctx.strokeRect(r.x * OUT_W + 1, r.y * OUT_H + 1, r.w * OUT_W - 2, r.h * OUT_H - 2);
    } else {
      // Hairline seam so the two halves read as two panels, not a glitch.
      ctx.fillStyle = 'rgba(0,0,0,0.9)';
      if (prefs.layout === 'side') ctx.fillRect(OUT_W / 2 - 1, 0, 2, OUT_H);
      else ctx.fillRect(0, OUT_H / 2 - 1, OUT_W, 2);
    }
  }
  function loop(t) {
    if (!active) return;
    raf = requestAnimationFrame(loop);
    if (t - lastDraw < 1000 / OUT_FPS - 2) return;
    lastDraw = t;
    // The PiP corner is on-screen, so a mirror toggle moves the inset.
    const m = getMirror();
    if (m !== lastMirror) { lastMirror = m; publishRects(); }
    refreshFits();
    drawComposite();
  }
  let lastMirror = null;

  // Raw-feed landmark → composite coords, for camera index 0 / 1. Uses the
  // same cover-fit the compositor draws, so skeletons sit on the bodies.
  // Fits are refreshed once per composited frame (loop) so the per-landmark
  // map below is just arithmetic.
  const fits = [null, null];
  function refreshFits() {
    const [ra, rb] = rects();
    fits[0] = feedFit(vA, ra, prefs.rot1);
    fits[1] = feedFit(vB, rb, prefs.rot2);
  }
  function mapperFor(idx) {
    return (x, y) => {
      if (!fits[idx]) refreshFits();
      const f = fits[idx];
      // Raw-frame offset from centre, rotated like the drawn feed (canvas
      // rotate(θ): (dx,dy) → (dx·cos − dy·sin, dx·sin + dy·cos)).
      const dx = (x - 0.5) * f.vw * f.s, dy = (y - 0.5) * f.vh * f.s;
      const c = Math.cos(f.th), sn = Math.sin(f.th);
      return [(f.cx + dx * c - dy * sn) / OUT_W, (f.cy + dx * sn + dy * c) / OUT_H];
    };
  }

  // ── Open / close ────────────────────────────────────────────────────────
  async function openCam(deviceId) {
    const attempts = [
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
    fits[0] = fits[1] = null;
    publishRects();
    cancelAnimationFrame(raf); raf = 0;
    if (poseB) {
      pose.setCompanion(null);
      poseB.stopCanvasDetection();
      poseB.setLandmarkMap(null);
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
    refreshFits();
    savePrefs();
    emit();
    return d;
  }
  function cycleRotation(idx) { return setRotation(idx, rotOf(idx) + 90); }
  function setPipCorner(c) {
    if (!PIP_CORNERS.includes(c)) return prefs.pipCorner;
    prefs.pipCorner = c;
    publishRects();
    refreshFits();
    savePrefs();
    emit();
    return prefs.pipCorner;
  }
  function setSwap(on) {
    prefs.swap = !!on;
    publishRects();
    savePrefs();
    emit();
    return prefs.swap;
  }

  return {
    enable, disable, probe, listCams,
    setLayout, setSwap, setPose2, setRotation, cycleRotation, setPipCorner,
    getState,
    isActive: () => active,
    isWanted: () => prefs.on,
    getLayout: () => prefs.layout,
    /** deviceId of camera 1 / camera 2 while active. */
    getDeviceIds: () => ({ a: deviceA, b: deviceB }),
  };
}
