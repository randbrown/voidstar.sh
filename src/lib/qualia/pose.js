// Pose pipeline: MediaPipe PoseLandmarker → normalized PoseFrame.
//
// The wrapper does three things on top of the raw MediaPipe output:
//   1. Adaptive low-pass smoothing (lifted from spectrum-pose:835–859) — heavy
//      smoothing at rest, light while moving. Per-instance state.
//   2. Reshapes the 33-element landmark array into a named-joint object so fx
//      code reads `person.head` / `person.wrists.l` instead of indexing magic
//      numbers. The raw array is preserved for any fx that needs it.
//   3. Owns the per-frame video element + detect loop so the page just toggles
//      `start({ source: 'camera', deviceId })` / `stop()`.

import { emptyPoseFrame } from './field.js';
import { loadVision } from './vision-loader.js';
import { getMirror, getRotation } from './video.js';

// Model versions pinned ('1', not 'latest') so an upstream reissue can't
// change pose behavior between soundcheck and the set. Mirrors pose-worker.js
// (keep the two maps in sync). lite = fastest; full is markedly more robust in
// low light / low contrast for ~2-3× the inference cost (still off the main
// thread); heavy is the most accurate and much slower — pair it with a lower
// detect fps.
const POSE_MODELS = {
  lite:  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
  full:  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
  heavy: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task',
};

// MediaPipe landmark indices we care about. The full list is in MP docs;
// these are the ones the named PoseFrame exposes.
const LM = {
  HEAD: 0,
  L_SHOULDER: 11, R_SHOULDER: 12,
  L_ELBOW:    13, R_ELBOW:    14,
  L_WRIST:    15, R_WRIST:    16,
  L_HIP:      23, R_HIP:      24,
  L_KNEE:     25, R_KNEE:     26,
  L_ANKLE:    27, R_ANKLE:    28,
};

const SMOOTH_SLOPE = 22;

function emptyLandmark() { return { x: 0.5, y: 0.5, z: 0, visibility: 0 }; }

function midpoint(a, b) {
  return {
    x: (a.x + b.x) * 0.5,
    y: (a.y + b.y) * 0.5,
    z: (a.z + b.z) * 0.5,
    visibility: Math.min(a.visibility, b.visibility),
  };
}

/** Reshape a single MediaPipe 33-element landmark array into a Person. */
function shapePerson(raw) {
  const lm = i => raw[i] || emptyLandmark();
  const sL = lm(LM.L_SHOULDER), sR = lm(LM.R_SHOULDER);
  const named = {
    head: lm(LM.HEAD),
    neck: midpoint(sL, sR),
    shoulders: { l: sL, r: sR },
    elbows:    { l: lm(LM.L_ELBOW),    r: lm(LM.R_ELBOW) },
    wrists:    { l: lm(LM.L_WRIST),    r: lm(LM.R_WRIST) },
    hips:      { l: lm(LM.L_HIP),      r: lm(LM.R_HIP) },
    knees:     { l: lm(LM.L_KNEE),     r: lm(LM.R_KNEE) },
    ankles:    { l: lm(LM.L_ANKLE),    r: lm(LM.R_ANKLE) },
    raw,
    confidence: 0,
  };
  // Mean visibility over named joints.
  const ks = [
    named.head, named.shoulders.l, named.shoulders.r,
    named.elbows.l, named.elbows.r, named.wrists.l, named.wrists.r,
    named.hips.l, named.hips.r,
  ];
  let sum = 0;
  for (const k of ks) sum += k.visibility || 0;
  named.confidence = sum / ks.length;
  return named;
}

export function createPose() {
  const frame = emptyPoseFrame();

  /** @type {HTMLVideoElement|null} */ let videoEl = null;
  let stream = null;
  let landmarker = null;
  let vision = null;
  let PoseLandmarkerCls = null;

  // Smoothed raw landmark arrays (one per detected person), in the same
  // shape MediaPipe returns. We mutate these in place so smoothing carries
  // across frames; `frame.people` is rebuilt from them every detect.
  let smoothed = [];

  let smoothing = 0.5;
  let numPoses  = 3;
  // Uniform scale applied to every landmark, about the FRAME centre (0.5, 0.5),
  // on the way out of the pipeline. A close camera renders the body bigger than
  // the frame — head, hands and feet land outside 0..1, so the skeleton/aura/
  // sparks draw off-screen — and moving the camera mid-set isn't an option.
  // Anchoring on the frame centre rather than the body's own centroid keeps the
  // gesture predictable: <1 always pulls the whole figure toward the middle of
  // the screen, >1 always pushes it out, and a half-cropped body (hips estimated
  // below the bottom edge) can't drag the head off the top.
  let poseScale = 1;
  // Position shift applied AFTER the scale, in SCREEN terms: x>0 moves the
  // drawn figure right, y>0 moves it UP, both as a fraction of the frame
  // (0.25 = a quarter of the screen). Landmarks are camera-frame coords and
  // the preview's mirror/rotation is applied at draw time (video.js
  // lmToCanvas), so the screen shift is converted to a landmark-space shift
  // on every rebuild — toggling mirror never reverses "left". Lets the
  // performer park their skeleton off-centre (e.g. beside a projected
  // visual) without moving the camera.
  let poseOffsetX = 0;
  let poseOffsetY = 0;
  // Model quality — baked into the landmarker at create time, like numPoses.
  let modelQuality = 'lite';
  // false = face-only: the worker skips the pose model entirely and the face
  // anchor's head-only stand-in is the person (entangle phones' face + hands
  // input). Worker-only — the main-thread fallback always runs the body.
  let bodyWanted = true;
  // Confidence thresholds — baked into the landmarker at create time.
  let detectConf = 0.05, presenceConf = 0.05, trackConf = 0.05;
  // Low-light boost — brightens the frames the DETECTOR sees (the on-screen
  // preview and camera quale read the raw <video> and stay untouched).
  // amount 0..1 maps to a fixed gain; auto measures mean frame luma and picks
  // the gain itself. Applied in the worker (see pose-worker.js) or, on the
  // main-thread fallback, via prepFrame() below.
  let lowLightAmount = 0;
  let lowLightAuto   = false;
  let lowLightGain   = 1;   // last gain actually applied (worker-reported)
  // Selfie letterbox — fraction of the frame added as a black border on EACH
  // side before inference, so a close-up face leaves the model room to place
  // shoulders/elbows (see pose-worker.js prepFrame). Landmarks come back in
  // original-frame coords. 0 = untouched (performer default).
  let inputPad = 0;
  // EMA of worker round-trip per detection (ms) — lets a caller notice that a
  // heavier model is too slow for this device and step down.
  let inferMs = 0;
  // How long a vanished pose lingers (ms)
  let lingerMs = 800;
  let lastDetectMs = 0;
  // Detection throttle. detectForVideo() is a sync call that blocks the
  // main thread waiting for inference; running it every rAF (60fps) is
  // overkill for whole-body landmarks. Default 67ms ≈ 15fps detection —
  // higher rates tend to read as jittery (raw landmark noise updates faster
  // than smoothing can settle it), so 15fps is the calmer default. Smoothing
  // adapts to the slower update rate; the UI slider can raise it if wanted.
  let detectIntervalMs = 67;
  let lastDetectTickMs = 0;

  let detectLoopStarted = false;
  let detectSource = null; // 'camera' | 'canvas' | null
  // Tracked so flipFacing() can re-issue getUserMedia with the opposite
  // direction; also exposed so the topbar / camera card can label which
  // way the lens is currently pointing.
  let facingMode = 'user';   // 'user' | 'environment'
  let activeDeviceId = null;
  let activeTrack = null;    // primary MediaStreamTrack (for zoom etc.)
  let detectCanvas = null; // for source === 'canvas' (viz mode)

  // ── Inference worker ─────────────────────────────────────────────────────
  // Runs detectForVideo() off the main thread (see pose-worker.js). The main
  // thread grabs a frame as an ImageBitmap, transfers it to the worker, and
  // receives the raw landmark arrays back — smoothing / linger / reshaping
  // stay here (cheap). Falls back to synchronous main-thread inference if the
  // worker can't be created or fails to load. Disable manually (e.g. while
  // debugging) with: localStorage['voidstar.pose.noWorker']='1'.
  let worker      = null;
  let useWorker   = false;   // a worker was successfully created
  let workerReady = false;   // worker's landmarker is built
  let workerBusy  = false;   // a frame is in flight (backpressure)
  let workerSentAt = 0;      // watchdog timestamp
  let _workerFailed = false; // don't recreate after a failure
  function workerDisabled() {
    try { return localStorage.getItem('voidstar.pose.noWorker') === '1'; } catch { return false; }
  }
  function ensureWorker() {
    if (_workerFailed || workerDisabled()) return false;
    if (worker) return useWorker;
    try {
      // CLASSIC worker (not type:'module'). MediaPipe's FilesetResolver loads
      // its WASM glue via importScripts(), which only exists in classic
      // workers — a module worker fails with "ModuleFactory not set". Dynamic
      // import() (used in pose-worker.js to pull the Tasks-Vision ESM) still
      // works inside a classic worker on Chrome.
      worker = new Worker(new URL('./pose-worker.js', import.meta.url));
      worker.addEventListener('message', onWorkerMessage);
      worker.addEventListener('error', (err) => {
        console.warn('[qualia] pose worker error — falling back to main thread:', err?.message || err);
        disableWorker();
      });
      useWorker = true;
      console.log('[qualia] pose: inference running in a worker (off main thread)');
    } catch (err) {
      console.warn('[qualia] pose worker unavailable — using main-thread inference:', err);
      worker = null; useWorker = false; _workerFailed = true;
    }
    return useWorker;
  }
  function workerConfig() {
    return { numPoses, detectConf, presenceConf, trackConf, model: modelQuality, body: bodyWanted };
  }
  function pushLowLight() {
    if (worker && useWorker) {
      worker.postMessage({ type: 'lowlight', amount: lowLightAmount, auto: lowLightAuto });
    }
  }
  function pushInputPad() {
    if (worker && useWorker) worker.postMessage({ type: 'input', pad: inputPad });
  }
  function hasLandmarker() { return useWorker ? workerReady : !!landmarker; }
  // ── Hands (opt-in, own worker) ───────────────────────────────────────────
  // Hand landmarks for horns 🤘, `wantsHands` quales (null_portal) and the
  // fingers overlay. They run in hand-worker.js — NOT the pose worker — every
  // detect tick, with pose-guided wrist crops for far/dark hands (see that
  // file). Each tick hands get their own bitmap of the RAW frame (the pose
  // low-light boost wrecks hand detection) plus the latest body wrists and
  // elbows. Never on the main thread: a synchronous hand inference there is
  // exactly the block the workers exist to avoid.
  let handsWanted = false;
  const handsCbs = [];
  let handWorker = null, handReady = false, handBusy = false, handSentAt = 0;
  let _handFailed = false;
  function ensureHandWorker() {
    if (handWorker || _handFailed) return !!handWorker;
    try {
      handWorker = new Worker(new URL('./hand-worker.js', import.meta.url));
      handReady = false; handBusy = false;
      handWorker.addEventListener('message', onHandMessage);
      handWorker.addEventListener('error', (err) => {
        console.warn('[qualia] hand worker error — gestures unavailable:', err?.message || err);
        _handFailed = true; dropHandWorker();
      });
      handWorker.postMessage({ type: 'init' });
    } catch (err) {
      console.warn('[qualia] hand worker unavailable — gestures unavailable:', err);
      _handFailed = true; handWorker = null;
    }
    return !!handWorker;
  }
  function dropHandWorker() {
    try { handWorker?.terminate(); } catch {}
    handWorker = null; handReady = false; handBusy = false;
  }
  function onHandMessage(e) {
    const msg = e.data;
    if (!msg) return;
    if (msg.type === 'ready') { handReady = true; return; }
    if (msg.type === 'error') {
      console.warn('[qualia] hand landmarker failed — pose continues without gestures:', msg.error);
      _handFailed = true; dropHandWorker();
      return;
    }
    if (msg.type !== 'result') return;
    handBusy = false;
    if (!handsWanted || !detectSource) return;   // stopped mid-flight — no ghost hands
    frame.hands = { t: msg.t, landmarks: msg.landmarks, handedness: msg.handedness };
    for (const cb of handsCbs) {
      try { cb(msg.landmarks, msg.t); } catch (err) { console.warn('[qualia] hands callback:', err); }
    }
  }
  // Latest body wrists/elbows for the worker's crops, L then R — from the
  // last RAW detection (camera coords, pre pose-scale, pre smoothing: the
  // smoothed pose lags a moving wrist, which misses a small far hand). One
  // tick stale is fine — the crop has margin.
  let lastRawBody = null;
  function armsForHands() {
    const lms = lastRawBody;
    if (!lms || lms.length < 17) return null;
    const arm = (w, el) => {
      const a = lms[w], b = lms[el];
      return (a && b) ? { wx: a.x, wy: a.y, ex: b.x, ey: b.y, vis: Math.min(a.visibility ?? 0, b.visibility ?? 0) } : null;
    };
    return [arm(15, 13), arm(16, 14)];
  }
  function detectHands() {
    if (!handsWanted || !ensureHandWorker() || !handReady) return;
    if (handBusy) {
      if (performance.now() - handSentAt > 2000) handBusy = false;   // watchdog
      else return;
    }
    const source = currentDetectSource();
    if (!source) return;
    const t = performance.now();
    handBusy = true; handSentAt = t;
    const arms = armsForHands();
    createImageBitmap(source).then((bitmap) => {
      if (!handWorker) { try { bitmap.close?.(); } catch {} handBusy = false; return; }
      handWorker.postMessage({ type: 'detect', bitmap, t, arms }, [bitmap]);
    }).catch(() => { handBusy = false; });
  }
  function setHandsEnabled(on) {
    handsWanted = !!on;
    if (handsWanted) _handFailed = false;   // fresh retry budget per enable
    else { dropHandWorker(); frame.hands = null; }
    return handsWanted;
  }
  // ── Face anchor (opt-in, worker-only) ────────────────────────────────────
  // Selfie mode for the entangle phones. BlazePose anchors on the hips, which
  // a front-camera selfie never shows — in a dim, face-filled frame it returns
  // a confident but nonsense body (skeletons on the chin, sideways T's). With
  // the anchor on, the worker also runs BlazeFace (built for exactly this
  // framing) and anchorToFace() keeps a body only when it agrees with the
  // face; otherwise the person degrades to head-only, driven by the face.
  // Worker-only like hands: the fallback path just runs unanchored.
  let faceWanted = false;
  let faceBroken = false;   // detector failed to build → run unanchored
  // strict (the phones): no face = no person, and a body that disagrees with
  // the face is replaced by the head-only stand-in. Lenient (the performer's
  // upper-body mode): the face only ever CONFIRMS — BlazeFace is a short-range
  // model and routinely misses a small, dim or turned-away face on a desk /
  // stage camera, so a missing face passes the bodies through untouched, and
  // only a confidently-seen face overrules a body that sits somewhere else.
  let faceStrict = true;
  const FACE_OVERRULE_SCORE = 0.6;
  function setFaceAnchor(on, { strict = true } = {}) {
    faceStrict = !!strict;
    faceWanted = !!on;
    if (faceWanted) faceBroken = false;
    if (worker && useWorker) worker.postMessage({ type: 'face', on: faceWanted });
    if (!faceWanted) frame.face = null;
    return faceWanted;
  }

  // Does this body agree with the face? Nose near the face, a shoulder line
  // roughly parallel to the eye line (same direction, so not mirrored or
  // sideways), shoulders on the chin side of the face, and a shoulder span in
  // a human ratio to the face width. Garbage skeletons fail at least one.
  function bodyFitsFace(lms, face) {
    const n = lms[0], sL = lms[11], sR = lms[12];
    if (!n || !sL || !sR) return false;
    const fw = Math.max(face.w, 1e-3);
    const cx = face.x + face.w / 2, cy = face.y + face.h / 2;
    if (Math.hypot(n.x - cx, n.y - cy) / fw > 0.8) return false;
    const rEye = face.kp?.[0], lEye = face.kp?.[1];
    // Eye vector (image-space, subject's right eye → left eye) and "down".
    let ex = 1, ey = 0;
    if (rEye && lEye) {
      const dx = lEye[0] - rEye[0], dy = lEye[1] - rEye[1], m = Math.hypot(dx, dy);
      if (m > 1e-4) { ex = dx / m; ey = dy / m; }
    }
    const sx = sL.x - sR.x, sy = sL.y - sR.y, span = Math.hypot(sx, sy);
    const ratio = span / fw;
    if (ratio < 1.2 || ratio > 5) return false;
    if ((sx * ex + sy * ey) / span < 0.7) return false;          // within ~45° of the eye line
    const mx = (sL.x + sR.x) / 2 - cx, my = (sL.y + sR.y) / 2 - cy;
    if (mx * -ey + my * ex < face.h * 0.5) return false;          // below the chin, along "down"
    return true;
  }
  // Head-only stand-in when no body fits: the face's nose tip drives the head
  // joint; every other joint keeps its last smoothed position at visibility 0
  // (so a body that comes back doesn't slide in from the frame centre).
  function headOnly(face) {
    const prev = smoothed[0];
    const out = new Array(33);
    for (let i = 0; i < 33; i++) {
      const p = prev?.[i];
      out[i] = { x: p ? p.x : 0.5, y: p ? p.y : 0.5, z: 0, visibility: 0 };
    }
    const nose = face.kp?.[2];
    out[0] = {
      x: nose ? nose[0] : face.x + face.w / 2,
      y: nose ? nose[1] : face.y + face.h / 2,
      z: 0, visibility: face.score,
    };
    return out;
  }
  function anchorToFace(list, face) {
    if (!face) return faceStrict ? [] : list;   // strict: no face in a selfie → nothing trustworthy; linger covers blinks
    for (const lms of list) if (bodyFitsFace(lms, face)) return [lms];
    if (!faceStrict && !(face.score >= FACE_OVERRULE_SCORE)) return list;
    return [headOnly(face)];
  }

  /** cb(handLandmarkArrays, timestampMs) per hand-detection result. */
  function onHands(cb) { if (typeof cb === 'function') handsCbs.push(cb); }

  function onWorkerMessage(e) {
    const msg = e.data;
    if (!msg) return;
    if (msg.type === 'ready') { workerReady = true; return; }
    if (msg.type === 'face-ready') return;
    if (msg.type === 'face-error') {
      faceBroken = true;
      console.warn('[qualia] face detector failed — pose continues unanchored:', msg.error);
      return;
    }
    if (msg.type === 'error') {
      console.warn('[qualia] pose worker reported error — falling back:', msg.error);
      disableWorker();
      return;
    }
    if (msg.type === 'result') {
      workerBusy = false;
      const rt = performance.now() - msg.t;
      if (rt > 0 && rt < 5000) inferMs = inferMs ? inferMs + (rt - inferMs) * 0.2 : rt;
      if (typeof msg.gain === 'number') lowLightGain = msg.gain;
      // Drop stale results whose source no longer matches (camera stopped or
      // switched to canvas mid-flight) so a ghost pose can't reappear.
      if (!detectSource || detectSource !== msg.source) return;
      const t = msg.t;
      // Gate the raw model bodies BEFORE the face anchor — its head-only
      // stand-in is not a body and must not be judged as one.
      let fresh = gateBodies(msg.landmarks ?? [], t);
      if (faceWanted && !faceBroken) {
        if ('face' in msg) {
          frame.face = msg.face;
          fresh = anchorToFace(fresh, msg.face);
        } else {
          // Detector still loading (or a transient miss): an unanchored body
          // is exactly the garbage we're guarding against — hold (linger).
          if (faceStrict) fresh = [];
        }
      }
      // Linger for BOTH sources: a single empty detection (a hand over the
      // lens, occlusion behind the steel) must not snap the skeleton/aura off
      // — hold the last pose until lingerMs elapses. The camera branch used to
      // smoothLandmarks([]) unconditionally, which reset smoothed and blanked
      // pose-driven fx on any dropped frame (against the "never snap" rule).
      applyPoseResult(fresh, t);
    }
  }
  function disableWorker() {
    _workerFailed = true;
    useWorker = false; workerReady = false; workerBusy = false;
    try { worker?.terminate(); } catch {}
    worker = null;
    // Ensure a main-thread landmarker exists for the fallback path.
    if (!landmarker) buildLandmarker().catch(err => console.warn('[qualia] fallback landmarker build failed:', err));
  }

  async function ensureVision() {
    if (vision) return vision;
    const { mod, fileset } = await loadVision();
    PoseLandmarkerCls = mod.PoseLandmarker;
    vision = fileset;
    return vision;
  }

  async function buildLandmarker() {
    // Worker path: (re)configure the off-thread landmarker, resolve on 'ready'.
    if (ensureWorker()) {
      workerReady = false;
      await new Promise((resolve) => {
        const onReady = (e) => {
          const ty = e.data?.type;
          if (ty === 'ready' || ty === 'error') {
            worker?.removeEventListener('message', onReady);
            resolve();
          }
        };
        worker.addEventListener('message', onReady);
        worker.postMessage({ type: 'init', opts: workerConfig() });
      });
      // A fresh worker starts with defaults — restore the low-light boost state.
      if (lowLightAmount > 0 || lowLightAuto) pushLowLight();
      if (inputPad > 0) pushInputPad();
      if (faceWanted) worker?.postMessage({ type: 'face', on: true });
      return;
    }
    // Main-thread fallback.
    if (!vision) await ensureVision();
    if (landmarker) { try { landmarker.close(); } catch {} landmarker = null; }
    landmarker = await PoseLandmarkerCls.createFromOptions(vision, {
      baseOptions: { modelAssetPath: POSE_MODELS[modelQuality], delegate: 'GPU' },
      runningMode: 'VIDEO',
      numPoses,
      minPoseDetectionConfidence: detectConf,
      minPosePresenceConfidence:  presenceConf,
      minTrackingConfidence:      trackConf,
    });
  }

  function smoothLandmarks(fresh) {
    if (fresh.length !== smoothed.length) {
      smoothed = fresh.map(lms => lms.map(lm => ({ ...lm })));
      return;
    }
    const k = smoothing;
    const minA = Math.pow(1 - k, 1.8) * 0.97 + 0.03;
    const maxA = Math.pow(1 - k, 0.3) * 0.75 + 0.25;
    for (let p = 0; p < fresh.length; p++) {
      const src = fresh[p], dst = smoothed[p];
      if (dst.length !== src.length) { smoothed[p] = src.map(lm => ({ ...lm })); continue; }
      for (let i = 0; i < src.length; i++) {
        const a = src[i], b = dst[i];
        const dx = a.x - b.x, dy = a.y - b.y;
        const speed = Math.sqrt(dx * dx + dy * dy);
        let alpha = minA + speed * SMOOTH_SLOPE;
        if (alpha > maxA) alpha = maxA;
        b.x += (a.x - b.x) * alpha;
        b.y += (a.y - b.y) * alpha;
        b.z = a.z;
        b.visibility = a.visibility;
      }
    }
  }

  // Reused scaled-landmark buffers. `smoothed` can't be scaled in place — it's
  // the running smoothing state, so the factor would compound every tick — but
  // rebuildPeople runs on every detection, so the copies are written into
  // persistent objects rather than reallocating 33 landmarks per person.
  const scaledBuf = [];
  // Screen-space offset → landmark-space offset (undo lmToCanvas's mirror,
  // then its rotation). Rotation ignores aspect — exact for 0/180, close
  // enough at 90/270 for a placement nudge. Published on the frame so RAW
  // hands consumers can apply the same shift (see field.js).
  function landmarkOffset() {
    let dx = poseOffsetX, dy = -poseOffsetY;      // screen y is down
    if (getMirror()) dx = -dx;
    let ox = dx, oy = dy;
    switch (getRotation()) {
      case  90: ox =  dy; oy = -dx; break;
      case 180: ox = -dx; oy = -dy; break;
      case 270: ox = -dy; oy =  dx; break;
    }
    frame.poseOffsetX = ox;
    frame.poseOffsetY = oy;
  }
  function scaleLandmarks(list) {
    if (poseOffsetX !== 0 || poseOffsetY !== 0) landmarkOffset();
    else frame.poseOffsetX = frame.poseOffsetY = 0;
    const ox = frame.poseOffsetX, oy = frame.poseOffsetY;
    if (poseScale === 1 && ox === 0 && oy === 0) return list;
    for (let p = 0; p < list.length; p++) {
      const src = list[p];
      const dst = scaledBuf[p] || (scaledBuf[p] = []);
      for (let i = 0; i < src.length; i++) {
        const s = src[i];
        const d = dst[i] || (dst[i] = { x: 0, y: 0, z: 0, visibility: 0 });
        d.x = 0.5 + (s.x - 0.5) * poseScale + ox;
        d.y = 0.5 + (s.y - 0.5) * poseScale + oy;
        d.z = s.z * poseScale;          // z is hip-relative depth — no anchor, just scale
        d.visibility = s.visibility;
      }
      if (dst.length !== src.length) dst.length = src.length;
    }
    if (scaledBuf.length !== list.length) scaledBuf.length = list.length;
    return scaledBuf;
  }

  function rebuildPeople(timestamp) {
    frame.people = scaleLandmarks(smoothed).map(shapePerson);
    frame.timestamp = timestamp;
  }

  // ── Plausibility gate ────────────────────────────────────────────────────
  // BlazePose always returns 33 confident-looking landmarks, even when the
  // detector locked onto noise (dim room, a guitar on the wall) — visibility
  // stays high on a skeleton that is plainly not a body. So the raw model
  // output is sanity-checked here, before smoothing, on both detect paths. A
  // rejected body is simply absent from that tick; linger holds the last good
  // pose, so a stray bad frame never snaps anything. Bounds are deliberately
  // loose — the gate removes the absurd, it does not judge posture:
  //   • head + shoulders must sit in (or just off) the frame,
  //   • the body can't be collapsed to a dot,
  //   • a limb the model claims to SEE can't be far longer than the torso,
  //   • a body far from every tracked one must repeat on the next tick
  //     before it is admitted (kills one-frame ghosts and teleports).
  let gateOn = true;
  let gateAspect = 16 / 9;       // source w/h — landmarks are per-axis normalized
  let gatePending = [];          // far-off candidate centres from the last tick
  let gatePendingNext = [];
  let gateLastT = 0;
  const GATE_OFF_FRAME = 0.5;    // head/shoulders may sit this far outside
  const GATE_MIN_BODY  = 0.015;  // shoulder span AND torso below this = a dot
  const GATE_LIMB_MAX  = 1.8;    // seen limb segment vs max(shoulders, torso)
  const GATE_LIMB_VIS  = 0.5;
  // Upper-body framing (opt-in): the torso must also be the right way up —
  // hips below shoulders, head above hips, along the camera's rotated "down".
  // The classic bad lock in a dim chest-up frame is an inverted or sideways
  // body; a seated / close performer is never legitimately either.
  let gateUpright = false;
  function noteGateAspect(source) {
    const w = source.videoWidth || source.width || 0;
    const h = source.videoHeight || source.height || 0;
    if (w > 0 && h > 0) gateAspect = w / h;
  }
  function gateDist(a, b) {
    const dx = (a.x - b.x) * gateAspect, dy = a.y - b.y;
    return Math.sqrt(dx * dx + dy * dy);
  }
  function bodyShapeOk(lms) {
    const n = lms[LM.HEAD], sL = lms[LM.L_SHOULDER], sR = lms[LM.R_SHOULDER];
    const hL = lms[LM.L_HIP], hR = lms[LM.R_HIP];
    if (!n || !sL || !sR || !hL || !hR) return false;
    const lo = -GATE_OFF_FRAME, hi = 1 + GATE_OFF_FRAME;
    let inside = 0;
    for (const p of [n, sL, sR]) {
      if (!(p.x > lo && p.x < hi && p.y > lo && p.y < hi)) return false;   // also catches NaN
      if (p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1) inside++;
    }
    if (inside === 0) return false;
    const span = gateDist(sL, sR);
    const tx = ((sL.x + sR.x) - (hL.x + hR.x)) * 0.5 * gateAspect;
    const ty = ((sL.y + sR.y) - (hL.y + hR.y)) * 0.5;
    const torso = Math.sqrt(tx * tx + ty * ty);
    if (span < GATE_MIN_BODY && torso < GATE_MIN_BODY) return false;
    if (gateUpright) {
      // Raw-frame "down" for the current camera rotation (mirror is x-only).
      let ux = 0, uy = 1;
      switch (getRotation()) {
        case  90: ux =  1; uy = 0; break;
        case 180: ux =  0; uy = -1; break;
        case 270: ux = -1; uy = 0; break;
      }
      const smx = (sL.x + sR.x) * 0.5, smy = (sL.y + sR.y) * 0.5;
      const hmx = (hL.x + hR.x) * 0.5, hmy = (hL.y + hR.y) * 0.5;
      const down = (ax, ay, bx, by) => (bx - ax) * gateAspect * ux + (by - ay) * uy;
      if (down(smx, smy, hmx, hmy) <= 0) return false;     // hips above shoulders
      if (down(n.x, n.y, hmx, hmy) <= 0) return false;     // head below hips
    }
    const limbMax = Math.max(span, torso) * GATE_LIMB_MAX;
    const seg = (a, b) => {
      const A = lms[a], B = lms[b];
      if (!A || !B) return true;
      if ((A.visibility ?? 0) < GATE_LIMB_VIS || (B.visibility ?? 0) < GATE_LIMB_VIS) return true;
      return gateDist(A, B) <= limbMax;
    };
    return seg(LM.L_SHOULDER, LM.L_ELBOW) && seg(LM.L_ELBOW, LM.L_WRIST)
        && seg(LM.R_SHOULDER, LM.R_ELBOW) && seg(LM.R_ELBOW, LM.R_WRIST);
  }
  function gateBodies(list, t) {
    if (!gateOn || !list.length) { gatePending.length = 0; gateLastT = t; return list; }
    // Jump allowance scales with the tick gap so a slow detect rate (the
    // stutter aesthetic, a heavy model) never reads real motion as a teleport.
    const dt = gateLastT ? Math.min(2, Math.max(0, (t - gateLastT) / 1000)) : 0;
    gateLastT = t;
    const jump = Math.max(0.35, 2.5 * dt);
    const near = Math.max(0.25, 1.5 * dt);
    gatePendingNext.length = 0;
    let out = null;                      // allocated only once something is dropped
    for (let i = 0; i < list.length; i++) {
      const lms = list[i];
      let ok = bodyShapeOk(lms);
      if (ok) {
        const cx = (lms[LM.L_SHOULDER].x + lms[LM.R_SHOULDER].x) * 0.5;
        const cy = (lms[LM.L_SHOULDER].y + lms[LM.R_SHOULDER].y) * 0.5;
        let known = false;
        for (let p = 0; p < smoothed.length && !known; p++) {
          const s = smoothed[p], a = s[LM.L_SHOULDER], b = s[LM.R_SHOULDER];
          if (!a || !b) continue;
          const dx = ((a.x + b.x) * 0.5 - cx) * gateAspect, dy = (a.y + b.y) * 0.5 - cy;
          if (dx * dx + dy * dy < jump * jump) known = true;
        }
        if (!known) {
          // New arrival or teleport: admit only if the previous tick saw a
          // candidate in the same place.
          let seen = false;
          for (let p = 0; p < gatePending.length && !seen; p += 2) {
            const dx = (gatePending[p] - cx) * gateAspect, dy = gatePending[p + 1] - cy;
            if (dx * dx + dy * dy < near * near) seen = true;
          }
          gatePendingNext.push(cx, cy);
          ok = seen;
        }
      }
      if (!ok && !out) out = list.slice(0, i);
      else if (ok && out) out.push(lms);
    }
    const swap = gatePending; gatePending = gatePendingNext; gatePendingNext = swap;
    return out || list;
  }
  /** Plausibility gate on/off (default on) — an escape hatch, not a UI knob. */
  function setPlausibilityGate(on) { gateOn = !!on; gatePending.length = 0; return gateOn; }
  /** Upper-body framing: the gate also requires an upright torso. */
  function setUprightOnly(on) { gateUpright = !!on; return gateUpright; }

  // Fold a detection result (from the worker or the main-thread landmarker)
  // into the smoothed pose, with a linger grace so a single dropped/empty
  // frame never snaps pose-driven fx off. Shared by both detect paths.
  function applyPoseResult(fresh, t) {
    lastRawBody = fresh[0] || null;
    if (fresh.length > 0) {
      smoothLandmarks(fresh);
      lastDetectMs = t;
      rebuildPeople(t);
    } else if (lingerMs > 0 && t - lastDetectMs > lingerMs) {
      smoothed = [];
      frame.people = [];
      frame.timestamp = t;
    }
    // Within the linger window on an empty frame: hold the last pose.
  }

  async function startCamera({ deviceId, video, facing, width = 1920, frameRate, zoomOut = false } = {}) {
    // Pose inference is best-effort: if the landmarker can't build (e.g. the
    // MediaPipe CDN is unreachable at an offline gig), the camera preview
    // must still open — the detect loop just idles until a landmarker
    // exists. This also keeps recoverCamera() able to reopen a reclaimed
    // camera while inference is down.
    if (!hasLandmarker()) {
      try { await buildLandmarker(); }
      catch (err) { console.warn('[qualia] pose landmarker unavailable — camera continues without pose:', err); }
    }

    videoEl = video;
    // facing wins over deviceId when both are provided (used by flipFacing
    // — we want the opposite-direction lens regardless of any persisted
    // deviceId). Most callers pass one or the other.
    const wantFacing = facing || facingMode;
    // Try the requested constraint first, then fall back to looser ones if the
    // browser reports NotReadableError (camera busy / driver hiccup) or
    // OverconstrainedError (front cam can't satisfy the ideal resolution).
    // frameRate (optional) caps the sensor rate — in the dark that lets auto
    // exposure run longer shutter times instead of cranking gain/noise.
    const rate = frameRate ? { frameRate: { ideal: frameRate } } : {};
    let attempts;
    if (facing) {
      attempts = [
        { width: { ideal: width }, facingMode: { ideal: facing }, ...rate },
        { facingMode: { ideal: facing } },
        true,
      ];
    } else if (deviceId) {
      // Ask for the width hint here too: with deviceId alone, Chrome/Safari
      // open the default 640×480 — a 4:3 mode that on 16:9 laptop sensors
      // (MacBook FaceTime cams) is a centre crop, narrowing what the preview,
      // camera quale and pose detection all see. The bare-deviceId retry
      // keeps a camera that balks at the higher mode on the same lens.
      attempts = [
        { deviceId: { exact: deviceId }, width: { ideal: width }, ...rate },
        { deviceId: { exact: deviceId } },
        { facingMode: wantFacing },
        true,
      ];
    } else {
      attempts = [{ width: { ideal: width }, facingMode: wantFacing, ...rate }, { facingMode: wantFacing }, true];
    }
    let lastErr = null;
    stream = null;
    for (const c of attempts) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: c });
        break;
      } catch (err) {
        lastErr = err;
        if (err?.name !== 'NotReadableError' && err?.name !== 'OverconstrainedError') break;
      }
    }
    if (!stream) {
      console.error('[qualia] getUserMedia failed for all attempts:', lastErr);
      throw lastErr;
    }
    videoEl.srcObject = stream;
    // Reveal the preview BEFORE awaiting metadata. Android Chrome won't
    // fire `loadedmetadata` (or start the underlying decode) while the
    // element is display:none. We add the class first so layout has a
    // visible box for the decoder to attach to.
    videoEl.classList.add('visible');
    // Kick off play() but don't await it — on some Android builds play()
    // only resolves after metadata, while metadata in turn waits for
    // play() to be called, deadlocking unless we let both run loose.
    videoEl.play().catch(() => {});
    // Best-effort wait for metadata. We DON'T throw on timeout anymore:
    // getUserMedia already confirmed the stream is alive, so a slow
    // metadata event just means frames haven't been decoded yet. The
    // detect loop gates on readyState, so it'll pick up automatically
    // once the element catches up. Throwing here used to surface an
    // error dialog on devices where the lens just needed a couple
    // extra seconds to warm up — much worse UX than just rendering an
    // empty preview that fills in a beat later.
    if (videoEl.readyState < 1) {
      await new Promise(resolve => {
        let done = false;
        const finish = () => { if (done) return; done = true; cleanup(); resolve(); };
        const onReady = () => finish();
        // Listen for several events — different browsers reach
        // HAVE_METADATA via different signals, especially on mobile
        // where loadeddata sometimes arrives before loadedmetadata.
        const events = ['loadedmetadata', 'loadeddata', 'canplay', 'playing'];
        events.forEach(e => videoEl.addEventListener(e, onReady, { once: true }));
        // Poll readyState as a fallback: some Android builds drop the
        // events when the element transitions display:none → block
        // while data is arriving, but readyState updates correctly.
        const poll = setInterval(() => { if (videoEl.readyState >= 1) finish(); }, 120);
        const timer = setTimeout(() => {
          if (videoEl.readyState < 1) {
            console.warn('[qualia] camera metadata still pending after 8s — preview will fill in once frames arrive');
          }
          finish();
        }, 8000);
        function cleanup() {
          events.forEach(e => videoEl.removeEventListener(e, onReady));
          clearInterval(poll);
          clearTimeout(timer);
        }
      });
    }
    // Bind the track BEFORE flipping detectSource / starting the detect
    // loop — startDetectLoop()'s first tick runs synchronously, and the
    // keep-alive watchdog would otherwise see detectSource === 'camera'
    // with no live track and re-enter startCamera (double getUserMedia).
    activeTrack = stream.getVideoTracks()[0] || null;
    watchTrack(activeTrack);
    recoverFails = 0;
    detectSource = 'camera';
    if (!detectLoopStarted) startDetectLoop();
    const settings = activeTrack?.getSettings?.() || {};
    activeDeviceId = settings.deviceId || null;
    if (settings.facingMode === 'user' || settings.facingMode === 'environment') {
      facingMode = settings.facingMode;
    } else if (facing) {
      facingMode = facing;
    }
    // Widest field of view the lens offers (e.g. a front camera that opens
    // cropped-in) — more shoulders/arms in a selfie. Best-effort.
    if (zoomOut) {
      const z = getZoomCaps();
      if (z && z.min < z.value) await setZoom(z.min);
    }
    return activeDeviceId;
  }

  /** Toggle between user/environment facing. Phones with front+back lenses
   *  switch via the facingMode constraint; desktops with multiple USB
   *  webcams (or any setup where facingMode doesn't differentiate) fall
   *  through to a deviceId cycle so the gesture still feels like "next
   *  camera". Order:
   *    1. try opposite facingMode (works on Android/iPad)
   *    2. if that returned the same deviceId, cycle to next videoinput
   *    3. if that fails too, surface the original error.
   */
  async function flipFacing() {
    const prevDeviceId = activeDeviceId;
    const next = facingMode === 'user' ? 'environment' : 'user';
    stopCamera();
    let resolved = null;
    try {
      resolved = await startCamera({ video: videoEl, facing: next });
    } catch {
      // Fall through to deviceId cycle below.
    }
    // facingMode flip succeeded AND actually switched cameras — done.
    if (resolved && resolved !== prevDeviceId) return resolved;
    // facingMode flip yielded the same lens (or failed): cycle deviceIds.
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const cams = all.filter(d => d.kind === 'videoinput');
      if (cams.length >= 2 && prevDeviceId) {
        const i = cams.findIndex(c => c.deviceId === prevDeviceId);
        const nextCam = cams[(i + 1) % cams.length];
        if (nextCam && nextCam.deviceId !== prevDeviceId) {
          stopCamera();
          return await startCamera({ video: videoEl, deviceId: nextCam.deviceId });
        }
      }
    } catch {}
    // Fallback to whatever we managed to open (may be the original camera).
    if (resolved) return resolved;
    // Last resort: re-open the previous camera so the user isn't left
    // staring at a black preview.
    if (prevDeviceId) {
      try { return await startCamera({ video: videoEl, deviceId: prevDeviceId }); } catch {}
    }
    return null;
  }

  /** Read zoom capability + current value off the active track. Returns
   *  null when no track is open or the track exposes no zoom capability
   *  (iOS Safari, USB webcams without zoom support, etc.). */
  function getZoomCaps() {
    if (!activeTrack) return null;
    const caps = activeTrack.getCapabilities?.();
    if (!caps || typeof caps.zoom !== 'object') return null;
    const settings = activeTrack.getSettings?.() || {};
    return {
      min:  caps.zoom.min  ?? 1,
      max:  caps.zoom.max  ?? 1,
      step: caps.zoom.step ?? 0.1,
      value: typeof settings.zoom === 'number' ? settings.zoom : (caps.zoom.min ?? 1),
    };
  }

  /** Apply a zoom value via track constraints. Caller is expected to clamp
   *  to caps; we re-clamp anyway in case caps changed mid-session. */
  async function setZoom(value) {
    if (!activeTrack) return false;
    const caps = activeTrack.getCapabilities?.();
    if (!caps || typeof caps.zoom !== 'object') return false;
    const v = Math.max(caps.zoom.min ?? 1, Math.min(caps.zoom.max ?? 1, value));
    try {
      await activeTrack.applyConstraints({ advanced: [{ zoom: v }] });
      return true;
    } catch {
      return false;
    }
  }

  // ── Hardware camera controls beyond zoom ─────────────────────────────────
  // getZoomCaps/setZoom generalized: read what the active track can actually
  // do (exposure, iso, torch, …) and apply values via constraints. Only
  // capabilities the track reports come back, so the UI renders rows
  // conditionally — iOS Safari reports none of these, Android Chrome and most
  // desktop UVC webcams report several. The dark-stage payoff is exposure:
  // fixing the image at the sensor beats any software boost.
  const CAM_CAP_NAMES = [
    'exposureMode', 'exposureCompensation', 'exposureTime', 'iso',
    'brightness', 'contrast', 'whiteBalanceMode', 'colorTemperature', 'torch',
  ];
  function getCamCaps() {
    if (!activeTrack) return null;
    const caps = activeTrack.getCapabilities?.();
    if (!caps) return null;
    const cur = activeTrack.getSettings?.() || {};
    const out = {};
    for (const name of CAM_CAP_NAMES) {
      const c = caps[name];
      if (c == null) continue;
      if (Array.isArray(c)) {
        // Enumerated modes ('continuous'/'manual'), or [false,true] — some
        // UAs report torch as a boolean array rather than a plain boolean.
        if (typeof c[0] === 'string' && c.length > 1) {
          out[name] = { options: c.slice(), value: cur[name] ?? c[0] };
        } else if (c.includes(true)) {
          out[name] = { toggle: true, value: !!cur[name] };
        }
      } else if (typeof c === 'object') {
        if (typeof c.min === 'number' && typeof c.max === 'number' && c.max > c.min) {
          out[name] = {
            min: c.min, max: c.max,
            step: (typeof c.step === 'number' && c.step > 0)
              ? c.step : (c.max - c.min) / 100,
            value: typeof cur[name] === 'number' ? cur[name] : c.min,
          };
        }
      } else if (c === true) {   // torch per spec: boolean capability
        out[name] = { toggle: true, value: !!cur[name] };
      }
    }
    return Object.keys(out).length ? out : null;
  }
  /** Apply one hardware control by capability name. Best-effort — false when
   *  no track is open or the browser rejects the constraint. */
  async function setCamConstraint(name, value) {
    if (!activeTrack || !CAM_CAP_NAMES.includes(name)) return false;
    try {
      await activeTrack.applyConstraints({ advanced: [{ [name]: value }] });
      return true;
    } catch {
      return false;
    }
  }

  function stopCamera() {
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    if (videoEl) {
      videoEl.srcObject = null;
      videoEl.classList.remove('visible');
    }
    activeTrack = null;
    activeDeviceId = null;
    if (detectSource === 'camera') {
      detectSource = null;
      smoothed = [];
      frame.people = [];
    }
  }

  // ── Camera keep-alive ─────────────────────────────────────────────────────
  // Mobile browsers (Android Chrome especially) pause the <video> element,
  // mute the MediaStreamTrack, or end it outright when the tab is
  // backgrounded, the screen locks, or another app claims the camera — and
  // nothing resumes it on return. A video element with no decoded frame
  // paints TRANSPARENT (not black), so the preview degrades to a ghost
  // border while the app still believes the camera is on. These hooks
  // re-kick play() / re-open the stream whenever that happens.
  let recovering = false;      // reentry guard across the async attempt
  let lastRecoverMs = -1e9;    // rate limit — at most one attempt per 2s
  let recoverFails = 0;        // consecutive failures before giving up

  function trackAlive() {
    return !!(activeTrack && activeTrack.readyState === 'live');
  }

  async function recoverCamera(reason) {
    // Only act while a camera session is (believed) active. detectSource is
    // null during stopCamera()/flipFacing() teardown and the initial
    // startCamera(), so recovery can never race a deliberate (re)start.
    if (detectSource !== 'camera' || !videoEl) return;
    // While hidden the browser is entitled to keep us paused; retry lands
    // via the visibilitychange/pageshow hooks + the detect-loop watchdog.
    if (document.visibilityState === 'hidden') return;
    const now = performance.now();
    if (recovering || now - lastRecoverMs < 2000) return;
    recovering = true;
    lastRecoverMs = now;
    try {
      if (trackAlive()) {
        // Stream is fine — the element just stopped painting/playing.
        // play() resolves as a no-op when already playing.
        await videoEl.play();
        recoverFails = 0;
        return;
      }
      // Track died (OS/another app reclaimed the lens). Re-open the same
      // device; startCamera's constraint ladder falls back gracefully if
      // that exact deviceId is gone.
      console.warn(`[qualia] camera track lost (${reason}) — reopening`);
      await startCamera({ deviceId: activeDeviceId || undefined, video: videoEl });
    } catch (err) {
      recoverFails++;
      console.warn(`[qualia] camera recovery failed (attempt ${recoverFails}):`, err);
      if (recoverFails >= 3 && detectSource === 'camera') {
        // Genuinely gone (e.g. camera held by another app). Tear down so
        // the preview doesn't sit as an invisible ghost frame, and tell the
        // UI so the controls stop claiming the camera is on.
        stopCamera();
        try { window.dispatchEvent(new CustomEvent('qualia:camera-lost', { detail: { reason } })); } catch {}
      }
    } finally {
      recovering = false;
    }
  }

  function watchTrack(track) {
    if (!track) return;
    // Note: our own track.stop() (stopCamera/flipFacing) does NOT fire
    // 'ended' — per spec it only fires when the source ends the track — so
    // this only catches the OS/browser reclaiming the camera under us.
    track.addEventListener('ended', () => recoverCamera('track ended'));
    // Backgrounding often just mutes the track (frames stop flowing). When
    // frames resume the element sometimes stays stalled on Android — a
    // play() kick unsticks the decoder. Harmless if already playing.
    track.addEventListener('unmute', () => { videoEl?.play().catch(() => {}); });
  }

  if (typeof document !== 'undefined') {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      recoverFails = 0;   // fresh retry budget per foreground return
      recoverCamera('page visible');
    };
    document.addEventListener('visibilitychange', onVisible);
    // bfcache restore skips visibilitychange on some browsers.
    window.addEventListener('pageshow', onVisible);
  }

  /** Start running PoseLandmarker against an arbitrary canvas (for "viz" mode). */
  async function startCanvasDetection(canvas) {
    if (!hasLandmarker()) await buildLandmarker();
    detectCanvas = canvas;
    detectSource = 'canvas';
    if (!detectLoopStarted) startDetectLoop();
  }

  function stopCanvasDetection() {
    if (detectSource === 'canvas') {
      detectSource = null;
      detectCanvas = null;
      smoothed = [];
      frame.people = [];
    }
  }

  // Pick the live detection source (or null if not ready). Shared by both
  // the worker and main-thread paths.
  function currentDetectSource() {
    if (detectSource === 'camera' && videoEl
        && videoEl.readyState >= 2 && !videoEl.paused && !videoEl.ended) {
      return videoEl;
    }
    if (detectSource === 'canvas' && detectCanvas) return detectCanvas;
    return null;
  }

  // Worker path: snapshot the frame as an ImageBitmap and transfer it. The
  // expensive inference happens in the worker; the result comes back via
  // onWorkerMessage. Backpressure: only one frame in flight at a time so we
  // never queue work the worker can't keep up with.
  function detectViaWorker() {
    if (workerBusy) {
      // Watchdog — if a result never came back (worker stalled), unstick.
      if (performance.now() - workerSentAt > 2000) workerBusy = false;
      else return;
    }
    const source = currentDetectSource();
    if (!source) return;
    const src = detectSource;
    const t = performance.now();
    noteGateAspect(source);
    workerBusy = true;
    workerSentAt = t;
    createImageBitmap(source).then((bitmap) => {
      if (!worker || !useWorker) { try { bitmap.close?.(); } catch {} workerBusy = false; return; }
      worker.postMessage({ type: 'detect', bitmap, t, source: src }, [bitmap]);
    }).catch(() => { workerBusy = false; });
  }

  // ── Low-light boost (main-thread fallback path) ──────────────────────────
  // KEEP IN SYNC with the identical math in pose-worker.js — the worker is a
  // deliberately import-free classic worker, so these ~40 lines are mirrored
  // there rather than shared (don't add a third copy). Normally the boost
  // runs in the worker; this copy only serves the fallback path.
  let boostCanvas = null, boostCtx = null;   // padded / lifted frame copy
  let lumaCanvas = null,  lumaCtx = null;    // 32×18 probe for auto gain
  let autoGain = 1, lumaTick = 0;
  const LL_TARGET_LUMA = 110;  // mean 8-bit luma auto aims for (~0.43)
  const LL_MAX_GAIN    = 3.5;
  const LL_LUMA_EVERY  = 15;   // probe cadence in detect ticks (~1 Hz @ 15fps)

  function lowLightActive() { return lowLightAuto || lowLightAmount > 0; }

  function currentBoostGain(source) {
    if (!lowLightAuto) return 1 + lowLightAmount * 1.5;
    if (--lumaTick <= 0) {
      lumaTick = LL_LUMA_EVERY;
      try {
        if (!lumaCanvas) {
          lumaCanvas = document.createElement('canvas');
          lumaCanvas.width = 32; lumaCanvas.height = 18;
          lumaCtx = lumaCanvas.getContext('2d', { willReadFrequently: true });
        }
        lumaCtx.drawImage(source, 0, 0, 32, 18);
        const d = lumaCtx.getImageData(0, 0, 32, 18).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
        const mean = sum / (d.length * 0.75);
        const want = Math.max(1, Math.min(LL_MAX_GAIN, LL_TARGET_LUMA / Math.max(mean, 8)));
        autoGain += (want - autoGain) * 0.25;   // settle over ~4s, no pumping
      } catch { /* zero-sized frame — keep the last gain */ }
    }
    return autoGain;
  }

  // Pad + lift into one copy — mirrors prepFrame in pose-worker.js (same
  // geometry, so the landmark map-back is identical on both paths).
  const PREP_MAX_SIDE = 960;
  function prepFrame(source, w, h) {
    const boosting = lowLightActive();
    const gain = boosting ? currentBoostGain(source) : 1;
    lowLightGain = Math.round(gain * 100) / 100;
    const lift = gain >= 1.05;                     // below that: not worth a copy
    if (!lift && inputPad <= 0) return { src: source, map: null };
    try {
      const pw = w * (1 + 2 * inputPad), ph = h * (1 + 2 * inputPad);
      const s = inputPad > 0 ? Math.min(1, PREP_MAX_SIDE / Math.max(pw, ph)) : 1;
      const cw = Math.max(1, Math.round(pw * s)), ch = Math.max(1, Math.round(ph * s));
      const dw = Math.max(1, Math.round(w * s)),  dh = Math.max(1, Math.round(h * s));
      const dx = Math.round((cw - dw) / 2),       dy = Math.round((ch - dh) / 2);
      if (!boostCanvas) {
        boostCanvas = document.createElement('canvas');
        boostCtx = boostCanvas.getContext('2d');
      }
      if (boostCanvas.width !== cw || boostCanvas.height !== ch) {
        boostCanvas.width = cw; boostCanvas.height = ch;
      }
      const ctx = boostCtx;
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      if (inputPad > 0) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, cw, ch); }
      if (!lift) {
        ctx.drawImage(source, dx, dy, dw, dh);
      } else if (typeof ctx.filter === 'string') {
        // Chrome/Firefox: GPU-accelerated canvas filter. Mild contrast rides
        // along so the lifted image doesn't wash flat.
        ctx.filter = `brightness(${gain}) contrast(${1 + (gain - 1) * 0.25})`;
        ctx.drawImage(source, dx, dy, dw, dh);
        ctx.filter = 'none';
      } else {
        // Safari never shipped ctx.filter: approximate with a screen-blend of
        // the frame over itself — screen(a,a) = 2a − a², a gamma-ish midtone
        // lift, with the blend alpha standing in for gain.
        ctx.drawImage(source, dx, dy, dw, dh);
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = Math.min(1, (gain - 1) / 1.5);
        ctx.drawImage(source, dx, dy, dw, dh);
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;
      }
      const map = inputPad > 0 ? { sx: cw / dw, ox: -dx / dw, sy: ch / dh, oy: -dy / dh } : null;
      return { src: boostCanvas, map };
    } catch {
      return { src: source, map: null };
    }
  }
  function unpadLandmarks(list, map) {
    if (!map) return list;
    return list.map(lms => lms.map(lm => ({
      ...lm,
      x: lm.x * map.sx + map.ox,
      y: lm.y * map.sy + map.oy,
      z: typeof lm.z === 'number' ? lm.z * map.sx : lm.z,
    })));
  }

  // Main-thread fallback: synchronous detectForVideo (blocks until the
  // forward pass finishes — the path we move OFF the main thread above).
  function detectMainThread() {
    const source = currentDetectSource();
    if (!source) return;
    const t = performance.now();
    try {
      let det = source, map = null;
      const w = source.videoWidth || source.width || 0;
      const h = source.videoHeight || source.height || 0;
      if (w && h) gateAspect = w / h;
      if (w && h && (lowLightActive() || inputPad > 0)) ({ src: det, map } = prepFrame(source, w, h));
      if (!lowLightActive()) lowLightGain = 1;
      const result = landmarker.detectForVideo(det, t);
      const fresh = gateBodies(unpadLandmarks(result.landmarks ?? [], map), t);
      applyPoseResult(fresh, t); // linger for both sources — see the worker path
    } catch { /* swallow timestamp regressions */ }
  }

  function startDetectLoop() {
    detectLoopStarted = true;
    (function detectLoop() {
      // Park the loop when detection stops (camera + canvas both off) instead
      // of spinning an rAF for the life of the page — it kept mobile devices
      // from idling after stopCamera. startCamera/startCanvas restart it via
      // the `if (!detectLoopStarted)` guard.
      if (!detectSource) { detectLoopStarted = false; return; }
      requestAnimationFrame(detectLoop);
      // Camera keep-alive watchdog — catches stalls that fire no event at
      // all (decoder surface dropped, silent pause). Cheap flag checks per
      // tick; recoverCamera rate-limits the actual work to one attempt/2s.
      if (detectSource === 'camera' && videoEl && (videoEl.paused || !trackAlive())) {
        recoverCamera(videoEl.paused ? 'preview paused' : 'track dead');
      }
      if (!hasLandmarker()) return;
      // Throttle gate — cheap to spin the rAF, expensive to call
      // detectForVideo. Skip ticks that come faster than the interval.
      const tickT = performance.now();
      if (tickT - lastDetectTickMs < detectIntervalMs) return;
      lastDetectTickMs = tickT;
      detectHands();
      if (useWorker) detectViaWorker();
      else           detectMainThread();
    })();
  }

  // Setters that require a model rebuild (confidence + numPoses are baked in).
  async function setNumPoses(n) {
    if (n === numPoses) return;
    numPoses = Math.max(1, Math.min(6, n | 0));
    if (hasLandmarker()) await buildLandmarker();
  }
  async function setThresholds({ detect, presence, track }) {
    let dirty = false;
    if (detect   != null && detect   !== detectConf)   { detectConf   = detect;   dirty = true; }
    if (presence != null && presence !== presenceConf) { presenceConf = presence; dirty = true; }
    if (track    != null && track    !== trackConf)    { trackConf    = track;    dirty = true; }
    if (dirty && hasLandmarker()) await buildLandmarker();
  }
  /** Swap the landmarker model: 'lite' | 'full' | 'heavy'. Rebuild like
   *  numPoses/thresholds; a rebuild mid-set costs one model fetch + init. */
  async function setModelQuality(q) {
    if (!POSE_MODELS[q] || q === modelQuality) return modelQuality;
    modelQuality = q;
    if (hasLandmarker()) await buildLandmarker();
    return modelQuality;
  }
  /** Body model on/off. Off only makes sense with the face anchor on (the
   *  face is then the whole person); rebuilds the worker landmarker in place. */
  async function setBodyEnabled(on) {
    const b = !!on;
    if (b === bodyWanted) return bodyWanted;
    bodyWanted = b;
    if (hasLandmarker()) await buildLandmarker();
    return bodyWanted;
  }
  /** Low-light boost config, partial patch: {amount 0..1, auto bool}. */
  function setLowLight(cfg = {}) {
    if (cfg.amount != null) {
      const a = Number(cfg.amount);
      lowLightAmount = Math.max(0, Math.min(1, Number.isFinite(a) ? a : 0));
    }
    if (cfg.auto != null) lowLightAuto = !!cfg.auto;
    if (!lowLightAuto && lowLightAmount === 0) lowLightGain = 1;
    pushLowLight();
    return getLowLight();
  }
  function getLowLight() { return { amount: lowLightAmount, auto: lowLightAuto }; }
  /** Gain the boost is actually applying right now (1 = passthrough). */
  function getLowLightGain() { return lowLightGain; }

  /** Selfie letterbox pad, fraction of the frame per side (0..0.5). */
  function setInputPad(v) {
    const p = Number(v);
    inputPad = Math.max(0, Math.min(0.5, Number.isFinite(p) ? p : 0));
    pushInputPad();
    return inputPad;
  }

  function setSmoothing(v) { smoothing = Math.max(0, Math.min(1, v)); }
  function setLingerMs(v)  { lingerMs = Math.max(0, v | 0); }
  /** Uniform pose scale about the frame centre. 1 = raw landmarks. Clamped
   *  wider than the panel slider so code/pattern control can push further. */
  function setScale(v) {
    const s = Number(v);
    poseScale = Math.max(0.1, Math.min(4, Number.isFinite(s) ? s : 1));
    // Published on the frame so consumers of the RAW hands result (which
    // deliberately skips scaleLandmarks) can register against the scaled
    // body landmarks — see the fingers overlay + null_portal.
    frame.poseScale = poseScale;
  }
  /** Screen-space position shift of the skeleton (after scale): x>0 right,
   *  y>0 up, as a fraction of the frame. 0 = centred. Clamped to ±1 (wider
   *  than the panel sliders) so code/patterns can sweep fully off-screen. */
  function clampOffset(v) {
    const n = Number(v);
    return Math.max(-1, Math.min(1, Number.isFinite(n) ? n : 0));
  }
  function setOffsetX(v) { poseOffsetX = clampOffset(v); }
  function setOffsetY(v) { poseOffsetY = clampOffset(v); }
  /** Cap the inference rate. fps in [1..60]. Lower = less CPU/GPU duty (and a
   *  deliberate slow-tracking aesthetic). Floor is 1fps; at very low rates a
   *  pose can vanish between detections if lingerMs is shorter than the gap. */
  function setDetectFps(fps) {
    const f = Math.max(1, Math.min(60, fps | 0));
    detectIntervalMs = Math.round(1000 / f);
  }
  function getDetectFps() { return Math.round(1000 / detectIntervalMs); }

  return {
    frame,
    startCamera,
    stopCamera,
    flipFacing,
    getFacingMode: () => facingMode,
    /** deviceId of the open camera track (null when the camera is off). */
    getActiveDeviceId: () => activeDeviceId,
    /** Label of the open camera track ('' when off / unlabeled). */
    getActiveLabel: () => activeTrack?.label || '',
    getZoomCaps,
    setZoom,
    getCamCaps,
    setCamConstraint,
    startCanvasDetection,
    stopCanvasDetection,
    setNumPoses,
    setThresholds,
    setModelQuality,
    setSmoothing,
    setLingerMs,
    setScale,
    setOffsetX,
    setOffsetY,
    setDetectFps,
    setLowLight,
    setInputPad,
    setPlausibilityGate,
    setUprightOnly,
    getActiveDeviceId: () => activeDeviceId,
    setFaceAnchor,
    isFaceAnchored: () => faceWanted,
    setBodyEnabled,
    isBodyEnabled: () => bodyWanted,
    getInputPad:   () => inputPad,
    getInferMs:    () => Math.round(inferMs),
    setHandsEnabled,
    isHandsEnabled: () => handsWanted,
    onHands,
    getNumPoses: () => numPoses,
    getThresholds: () => ({ detect: detectConf, presence: presenceConf, track: trackConf }),
    getModelQuality: () => modelQuality,
    getSmoothing:  () => smoothing,
    getLingerMs:   () => lingerMs,
    getScale:      () => poseScale,
    getOffsetX:    () => poseOffsetX,
    getOffsetY:    () => poseOffsetY,
    getDetectFps,
    getLowLight,
    getLowLightGain,
  };
}
