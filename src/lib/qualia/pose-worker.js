// Pose inference worker — runs MediaPipe PoseLandmarker.detectForVideo() off
// the main thread.
//
// Why this exists: detectForVideo() is SYNCHRONOUS and blocks the calling
// thread for the entire forward pass (~20-40ms on Windows). On the main
// thread that block starves Strudel's cyclist (dropped notes) and janks the
// UI / editor. Measured: with the camera on, main-thread perf tanks
// regardless of how many poses or which overlay layers are drawn — it's the
// inference call itself. Moving just that call here lands the block on this
// worker thread instead; the main thread only does a cheap createImageBitmap
// + transfer and keeps the smoothing / linger / joint-reshaping (all cheap).
//
// Protocol (main ⇄ worker):
//   → { type:'init'|'config', opts }      build/rebuild the landmarker (opts.body:false = none)
//   ← { type:'ready' }                     landmarker is live
//   → { type:'detect', bitmap, t, source[, rot][, crop] } run inference on a transferred bmp
//                                          (rot: turn the frame upright first)
//   ← { type:'result', landmarks, t, source[, gain][, room][, face] }
//   → { type:'lowlight', amount, auto }    configure the pre-inference boost
//   → { type:'input', pad, zoom }          letterbox pad (selfie) / centre-crop zoom (far stage)
//   → { type:'face', on }                  build/close the face anchor detector
//   ← { type:'face-ready'|'face-error' }   face detector state (pose unaffected)
//   ← result.face                          largest face | null (only while armed)
//   → { type:'reset' }                     restart tracking (main saw only garbage bodies)
//   → { type:'rescue', on }                strong detector-only lift while no body is found
//   → { type:'close' }                     dispose
//   ← { type:'error', error }              build/load failed (main falls back)
//
// Hands live in their own worker (hand-worker.js) so they can run every tick
// with pose-guided crops without halving the pose rate.

// Pinned — see the note in vision-loader.js. Keep VISION_VERSION in sync with
// that file, and the model version ('1') pinned instead of 'latest'.
const VISION_VERSION = '0.10.35';
const VISION_BUNDLE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VISION_VERSION}/vision_bundle.mjs`;
const VISION_WASM   = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VISION_VERSION}/wasm`;
// Model versions pinned ('1', not 'latest') — keep this map in sync with
// POSE_MODELS in pose.js. lite = fastest; full is markedly more robust in low
// light for ~2-3× the cost; heavy is the most accurate and much slower.
const POSE_MODELS   = {
  lite:  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
  full:  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
  heavy: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task',
};
// Face anchor (opt-in, the entangle phones turn it on): BlazeFace short-range
// is built for front-camera selfies and stays locked on in dim, face-filled
// frames where BlazePose confidently returns a garbage body. ~230 KB, a few ms
// per frame. Pinned like the others.
const FACE_MODEL    = 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';

let PoseLandmarkerCls = null;
let FaceDetectorCls = null;
let faceDetector = null;
let faceWanted = false;
let faceFailed = false;
let fileset = null;
let landmarker = null;
let resetting = false;
// body:false = face-only (entangle phones' face + hands input): the pose model
// is never fetched or run, only the face detector rides the detect tick.
let opts = { numPoses: 3, detectConf: 0.05, presenceConf: 0.05, trackConf: 0.05, model: 'lite', body: true };

// ── Low-light boost ──────────────────────────────────────────────────────────
// Brightens the frames the DETECTOR sees before inference — the on-screen
// preview reads the raw <video> and stays untouched. Manual: amount 0..1 maps
// to a fixed linear gain (cheap ctx.filter). Auto: a "night vision" tone map —
// a 64×36 probe (~1 Hz) measures the room and builds a per-channel LUT that
//   1. partially neutralises a coloured wash (grey-world white balance — a
//      purple/red-lit stage leaves the green channel nearly empty, and the
//      model was trained on daylight-ish colour),
//   2. stretches levels (black point → 0, ~99th-percentile → 255, white point
//      floored so a black room isn't stretched into noise), and
//   3. gamma-lifts the midtones until the median sits near 0.32 — lifts dim
//      bodies far more than a linear gain can without blowing out the lights.
// Every parameter is EMA-smoothed so lighting changes settle over a few
// seconds instead of pumping the skeleton. KEEP THE MATH IN SYNC with the
// fallback copy in pose.js (this file is a deliberately import-free classic
// worker, so the logic is mirrored rather than shared — don't add a third copy).
let lowLight = { amount: 0, auto: false };
let prepCanvas = null, prepCtx = null;     // padded / zoomed / lifted frame copy
let lumaCanvas = null,  lumaCtx = null;    // 64×36 probe for the auto tone map
let lumaTick = 0;
const LL_LUMA_EVERY  = 15;   // probe cadence in detect ticks (~1 Hz @ 15fps)
const LL_PROBE_W = 64, LL_PROBE_H = 36;
const LL_TARGET_MID  = 0.32; // where auto puts the median luma (0..1)
const LL_MIN_GAMMA   = 0.45; // strongest midtone lift (noise floor)
const LL_WB_STRENGTH = 0.35; // 0 = keep the wash, 1 = full grey-world
const TONE_MAX_SIDE  = 960;  // LUT pass runs on a copy capped to this long side
// Smoothed tone state (identity until the first probe lands).
let tone = { black: 0, white: 255, gamma: 1, gr: 1, gg: 1, gb: 1, mid: 128, gain: 1, fresh: true };
let toneLut = null;          // Uint8Array(768): R | G | B

function lowLightActive() { return lowLight.auto || lowLight.amount > 0; }

// Probe the (cropped) source and fold the measurement into `tone`.
function probeTone(bitmap, sx, sy, sw, sh) {
  if (!lumaCanvas) {
    lumaCanvas = new OffscreenCanvas(LL_PROBE_W, LL_PROBE_H);
    lumaCtx = lumaCanvas.getContext('2d', { willReadFrequently: true });
  }
  lumaCtx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, LL_PROBE_W, LL_PROBE_H);
  const d = lumaCtx.getImageData(0, 0, LL_PROBE_W, LL_PROBE_H).data;
  const hist = new Uint32Array(256);
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) {
    r += d[i]; g += d[i + 1]; b += d[i + 2];
    hist[(d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8]++;
  }
  const n = d.length / 4;
  const pct = (q) => { let acc = 0; const k = n * q; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= k) return v; } return 255; };
  const lo = pct(0.01), mid = pct(0.5), hi = pct(0.995);
  // Grey-world gains, softened and clamped (a near-empty channel must not be
  // multiplied into pure noise).
  const L = (r + g + b) / 3 + 1;
  const wb = (c) => Math.max(0.75, Math.min(1.6, Math.pow(L / (c + 1), LL_WB_STRENGTH)));
  const black = Math.min(24, lo * 0.6);
  // Floor the white point at 112 so a near-black room isn't stretched 5×
  // into flat noise; the gamma does the rest of the lift.
  const white = Math.max(black + 48, 112, Math.min(255, hi * 1.1));
  const m = Math.max(0.01, Math.min(0.99, (mid - black) / (white - black)));
  const gamma = Math.max(LL_MIN_GAMMA, Math.min(1, Math.log(LL_TARGET_MID) / Math.log(m)));
  const want = { black, white, gamma, gr: wb(r / n), gg: wb(g / n), gb: wb(b / n), mid };
  const k = tone.fresh ? 1 : 0.25;   // first probe snaps; then settle over ~4s
  for (const key in want) tone[key] += (want[key] - tone[key]) * k;
  tone.fresh = false;
  // Effective midtone gain — what the readout shows.
  const mOut = Math.pow(Math.max(0.01, (tone.mid - tone.black) / (tone.white - tone.black)), tone.gamma);
  tone.gain = Math.max(1, (mOut * 255) / Math.max(4, tone.mid));
  buildToneLut();
}

function buildToneLut() {
  if (!toneLut) toneLut = new Uint8Array(768);
  const { black, white, gamma } = tone;
  const span = Math.max(1, white - black);
  const gains = [tone.gr, tone.gg, tone.gb];
  for (let c = 0; c < 3; c++) {
    const gc = gains[c], off = c * 256;
    for (let v = 0; v < 256; v++) {
      const x = Math.max(0, Math.min(1, (v * gc - black) / span));
      toneLut[off + v] = Math.round(255 * Math.pow(x, gamma));
    }
  }
}

// ── Rescue lift ──────────────────────────────────────────────────────────────
// Main turns this on when no believable body has come back for a while (see
// screenBodies in pose.js). A fixed, strong lift — white point 200, gamma 0.6
// — that blows out the bright parts of the frame and opens up the shadows.
// Measured on a dim close-up under a wide-brim hat (Dec 2026): the raw frame
// and the ~1.2× auto boost both gave only ghosts; this lift (and anything
// from gamma 0.8 / white 200 up) gave the performer with lite and full. The
// hat's shadow over the face is what the detector trips on, so it overrides
// both the manual and the auto boost while it's on. Rescue frames also go to
// the IMAGE-mode landmarker (stillLandmarker, below) rather than the tracker.
let rescue = false;
const RESCUE_WHITE = 200, RESCUE_GAMMA = 0.6;
let rescueLut = null;
function getRescueLut() {
  if (!rescueLut) {
    rescueLut = new Uint8Array(768);
    for (let v = 0; v < 256; v++) {
      const o = Math.round(255 * Math.pow(Math.min(1, v / RESCUE_WHITE), RESCUE_GAMMA));
      rescueLut[v] = rescueLut[256 + v] = rescueLut[512 + v] = o;
    }
  }
  return rescueLut;
}

function applyToneLut(ctx, w, h, lutIn = toneLut) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data, lut = lutIn;
  for (let i = 0; i < d.length; i += 4) {
    d[i]     = lut[d[i]];
    d[i + 1] = lut[256 + d[i + 1]];
    d[i + 2] = lut[512 + d[i + 2]];
  }
  ctx.putImageData(img, 0, 0);
}

// ── Input framing (selfie pad / detect zoom) ─────────────────────────────────
// A close-up selfie puts the face in most of the frame and the shoulders /
// elbows on (or past) the edges. BlazePose's detector keys on the head and
// then wants room to place the torso — with none it hallucinates a sideways
// skeleton. Letterboxing the frame in a black border (`inputPad` = fraction of
// the frame added on EACH side) shrinks the person relative to the model's
// input and gives the out-of-frame joints somewhere to land. 0 (performer
// default) = untouched.
//
// `detectZoom` is the opposite case: a phone in the crowd sees the band as
// small figures in the middle of a mostly-dark frame, and the detector's
// 224² letterboxed input leaves each body only a few dozen pixels tall. A
// centre crop (1 = off, 2 = middle half of each axis) hands the model the
// stage at 2× the pixels. Detector-only — the preview stays wide.
//
// Landmarks are mapped back into original-frame coords (unpadLandmarks)
// before they leave the worker, so nothing downstream knows about either.
let inputPad = 0;
let detectZoom = 1;
const PREP_MAX_SIDE = 960;   // padded canvas long-side cap (model input is 256²)

// Returns {src, gain, map}. When it draws, src is a NEW ImageBitmap the caller
// must close (transferToImageBitmap, so the detector definitely accepts it);
// otherwise src is the original bitmap. map (null = identity) takes a
// prepped-normalized landmark back to original-frame normalized coords:
// x = x' * sx + ox, y = y' * sy + oy.
function prepFrame(bitmap) {
  const w = bitmap.width, h = bitmap.height;
  const z = detectZoom;
  const sw = w / z, sh = h / z;                    // source crop (centre)
  const sx0 = (w - sw) / 2, sy0 = (h - sh) / 2;
  const toneMap = lowLight.auto || rescue;
  let gain = 1;
  if (rescue) {
    // fixed LUT below; no gain to report (the readout keeps the last one)
  } else if (toneMap) {
    if (--lumaTick <= 0 || !toneLut) {
      lumaTick = LL_LUMA_EVERY;
      try { probeTone(bitmap, sx0, sy0, sw, sh); } catch { /* keep the last tone */ }
    }
    gain = toneLut ? tone.gain : 1;
  } else if (lowLight.amount > 0) {
    gain = 1 + lowLight.amount * 1.5;
  }
  const rounded = (!rescue && lowLightActive()) ? Math.round(gain * 100) / 100 : undefined;
  const lift = rescue || (toneMap ? !!toneLut : gain >= 1.05);  // below 1.05: not worth a copy
  if (!lift && inputPad <= 0 && z <= 1) return { src: bitmap, gain: rounded, map: null };
  try {
    const pw = sw * (1 + 2 * inputPad), ph = sh * (1 + 2 * inputPad);
    const cap = toneMap ? Math.min(PREP_MAX_SIDE, TONE_MAX_SIDE) : PREP_MAX_SIDE;
    const s = (inputPad > 0 || toneMap) ? Math.min(1, cap / Math.max(pw, ph)) : 1;
    const cw = Math.max(1, Math.round(pw * s)), ch = Math.max(1, Math.round(ph * s));
    const dw = Math.max(1, Math.round(sw * s)), dh = Math.max(1, Math.round(sh * s));
    const dx = Math.round((cw - dw) / 2),       dy = Math.round((ch - dh) / 2);
    if (!prepCanvas) {
      prepCanvas = new OffscreenCanvas(cw, ch);
      prepCtx = prepCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (prepCanvas.width !== cw || prepCanvas.height !== ch) {
      prepCanvas.width = cw; prepCanvas.height = ch;
    }
    const ctx = prepCtx;
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    if (inputPad > 0) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, cw, ch); }
    if (!lift) {
      ctx.drawImage(bitmap, sx0, sy0, sw, sh, dx, dy, dw, dh);
    } else if (toneMap) {
      ctx.drawImage(bitmap, sx0, sy0, sw, sh, dx, dy, dw, dh);
      applyToneLut(ctx, cw, ch, rescue ? getRescueLut() : toneLut);
    } else if (typeof ctx.filter === 'string') {
      // Chrome/Firefox: GPU-accelerated canvas filter. Mild contrast rides
      // along so the lifted image doesn't wash flat.
      ctx.filter = `brightness(${gain}) contrast(${1 + (gain - 1) * 0.25})`;
      ctx.drawImage(bitmap, sx0, sy0, sw, sh, dx, dy, dw, dh);
      ctx.filter = 'none';
    } else {
      // No ctx.filter (Safari): approximate with a screen-blend of the frame
      // over itself — screen(a,a) = 2a − a², a gamma-ish midtone lift, with
      // the blend alpha standing in for gain.
      ctx.drawImage(bitmap, sx0, sy0, sw, sh, dx, dy, dw, dh);
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = Math.min(1, (gain - 1) / 1.5);
      ctx.drawImage(bitmap, sx0, sy0, sw, sh, dx, dy, dw, dh);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    }
    // prepped-normalized → crop-normalized → original-normalized
    const map = (inputPad > 0 || z > 1)
      ? { sx: cw / dw / z, ox: -dx / dw / z + sx0 / w, sy: ch / dh / z, oy: -dy / dh / z + sy0 / h }
      : null;
    return { src: prepCanvas.transferToImageBitmap(), gain: rounded, map };
  } catch {
    return { src: bitmap, gain: rounded, map: null };
  }
}

// ── Upright turn ────────────────────────────────────────────────────────────
// A camera mounted sideways (dual cam's per-camera rotate, or the preview
// rotate) hands BlazePose a sideways performer, which its person detector
// finds far less reliably — the Dec 2026 dual-cam rig with camera 2 at 270°
// got a crooked skeleton or none. rot (degrees, the same canvas rotate the
// preview/composite applies) turns the raw frame upright before everything
// else; unrotateLandmarks takes the results back to raw-frame coords, so
// nothing downstream changes.
let rotCanvas = null, rotCtx = null;
// crop (dual cam): {x,y,w,h} raw-normalized box — only what the camera's panel
// shows goes to the detector (see dual-cam-layout visibleCrop).
function rotateFrame(bitmap, rot, crop = null) {
  const sx = crop ? Math.round(crop.x * bitmap.width) : 0;
  const sy = crop ? Math.round(crop.y * bitmap.height) : 0;
  const w = crop ? Math.max(1, Math.round(crop.w * bitmap.width)) : bitmap.width;
  const h = crop ? Math.max(1, Math.round(crop.h * bitmap.height)) : bitmap.height;
  const side = rot === 90 || rot === 270;
  const cw = side ? h : w, ch = side ? w : h;
  if (!rotCanvas) { rotCanvas = new OffscreenCanvas(cw, ch); rotCtx = rotCanvas.getContext('2d'); }
  if (rotCanvas.width !== cw || rotCanvas.height !== ch) { rotCanvas.width = cw; rotCanvas.height = ch; }
  rotCtx.setTransform(1, 0, 0, 1, 0, 0);
  rotCtx.translate(cw / 2, ch / 2);
  rotCtx.rotate(rot * Math.PI / 180);
  rotCtx.drawImage(bitmap, sx, sy, w, h, -w / 2, -h / 2, w, h);
  rotCtx.setTransform(1, 0, 0, 1, 0, 0);
  return rotCanvas.transferToImageBitmap();
}
// Upright-frame normalized (u, v) → raw-frame normalized (x, y). Inverse of
// canvas rotate(θ) about the centre (y down): 90 sends raw (x,y) to (1−y, x).
function unrotPoint(u, v, rot) {
  switch (rot) {
    case  90: return [v, 1 - u];
    case 180: return [1 - u, 1 - v];
    case 270: return [1 - v, u];
    default:  return [u, v];
  }
}
// Upright (and cropped) frame → raw frame: unrotate, then undo the crop.
function fromTurned(u, v, rot, crop) {
  const [x, y] = unrotPoint(u, v, rot);
  return crop ? [crop.x + x * crop.w, crop.y + y * crop.h] : [x, y];
}
function unrotateLandmarks(list, rot, crop = null) {
  if ((!rot && !crop) || !list) return list;
  return list.map(lms => lms.map(lm => {
    const [x, y] = fromTurned(lm.x, lm.y, rot, crop);
    return { ...lm, x, y };
  }));
}
function unrotateFace(f, rot, crop = null) {
  if ((!rot && !crop) || !f) return f;
  const [ax, ay] = fromTurned(f.x, f.y, rot, crop);
  const [bx, by] = fromTurned(f.x + f.w, f.y + f.h, rot, crop);
  return {
    ...f,
    x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay),
    kp: f.kp.map(([u, v]) => fromTurned(u, v, rot, crop)),
  };
}

// Map prepped-frame landmark lists back to original-frame coords. z is in
// roughly x-units, so it takes the x scale.
function unpadLandmarks(list, map) {
  if (!map || !list) return list;
  return list.map(lms => lms.map(lm => ({
    ...lm,
    x: lm.x * map.sx + map.ox,
    y: lm.y * map.sy + map.oy,
    z: typeof lm.z === 'number' ? lm.z * map.sx : lm.z,
  })));
}

async function ensureVision() {
  if (fileset) return;
  const mod = await import(/* @vite-ignore */ VISION_BUNDLE);
  PoseLandmarkerCls = mod.PoseLandmarker;
  FaceDetectorCls = mod.FaceDetector;
  fileset = await mod.FilesetResolver.forVisionTasks(VISION_WASM);
}

// Build/close the face detector to match `faceWanted`. Failures are
// contained: pose keeps running, main gets one 'face-error' to log.
async function syncFaceDetector() {
  if (!faceWanted || faceFailed) {
    if (faceDetector) { try { faceDetector.close(); } catch {} faceDetector = null; }
    return;
  }
  if (faceDetector) return;
  await ensureVision();
  const common = { runningMode: 'VIDEO', minDetectionConfidence: 0.35 };
  try {
    faceDetector = await FaceDetectorCls.createFromOptions(fileset, {
      ...common, baseOptions: { modelAssetPath: FACE_MODEL, delegate: 'CPU' },
    });
  } catch (e) {
    faceDetector = await FaceDetectorCls.createFromOptions(fileset, {
      ...common, baseOptions: { modelAssetPath: FACE_MODEL, delegate: 'GPU' },
    });
  }
}

// Largest detected face (the phone's owner is the one nearest the lens), in
// original-frame normalized coords: { x, y, w, h, score, kp: [[x,y]×6] }.
// kp order is BlazeFace's: right eye, left eye, nose tip, mouth, right ear,
// left ear (subject's right/left). null when there's no face.
function pickFace(detections, iw, ih, map) {
  let best = null, bestA = 0;
  for (const d of detections || []) {
    const bb = d.boundingBox;
    if (!bb) continue;
    const a = bb.width * bb.height;
    if (a > bestA) { bestA = a; best = d; }
  }
  if (!best) return null;
  const bb = best.boundingBox;
  const sx = map ? map.sx : 1, ox = map ? map.ox : 0, sy = map ? map.sy : 1, oy = map ? map.oy : 0;
  return {
    x: (bb.originX / iw) * sx + ox,
    y: (bb.originY / ih) * sy + oy,
    w: (bb.width / iw) * sx,
    h: (bb.height / ih) * sy,
    score: best.categories?.[0]?.score ?? 0,
    kp: (best.keypoints || []).map(k => [k.x * sx + ox, k.y * sy + oy]),
  };
}

// Model bytes, kept after the first fetch so a tracker restart ('reset')
// rebuilds from memory instead of going back to the network mid-set.
const modelBytes = new Map();
async function modelBuffer(url) {
  let b = modelBytes.get(url);
  if (!b) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`pose model fetch ${res.status}`);
    b = new Uint8Array(await res.arrayBuffer());
    modelBytes.set(url, b);
  }
  return b.slice();   // the landmarker may take ownership of what it's given
}

// One PoseLandmarker in the given running mode, from the current opts.
async function createPoseLandmarker(runningMode) {
  const common = {
    runningMode,
    numPoses: opts.numPoses,
    minPoseDetectionConfidence: opts.detectConf,
    minPosePresenceConfidence:  opts.presenceConf,
    minTrackingConfidence:      opts.trackConf,
  };
  // CPU delegate FIRST — deliberate. The whole app is GPU-bound (fx shader +
  // Hydra both render every frame); putting pose inference on the GPU too just
  // makes the GPU the bottleneck, and a saturated GPU stalls the main thread's
  // WebGL submission → the Strudel cyclist starves → dropouts. Running pose on
  // the worker's CPU keeps the GPU free for visuals and the forward pass on an
  // otherwise-idle core, off the main thread. GPU delegate is the fallback if
  // the WASM SIMD/CPU path is unavailable.
  const modelUrl = POSE_MODELS[opts.model] || POSE_MODELS.lite;
  let model;
  try { model = { modelAssetBuffer: await modelBuffer(modelUrl) }; }
  catch { model = { modelAssetPath: modelUrl }; }   // let MediaPipe try the URL itself
  try {
    return await PoseLandmarkerCls.createFromOptions(fileset, {
      ...common, baseOptions: { ...model, delegate: 'CPU' },
    });
  } catch (e) {
    if (model.modelAssetBuffer) model = { modelAssetBuffer: await modelBuffer(modelUrl) };
    return await PoseLandmarkerCls.createFromOptions(fileset, {
      ...common, baseOptions: { ...model, delegate: 'GPU' },
    });
  }
}

function closeStill() {
  if (stillLandmarker) { try { stillLandmarker.close(); } catch {} stillLandmarker = null; }
  stillBuilding = null;
}

// The new landmarker is built BEFORE the old one is closed, so tracking keeps
// running through an options change (a model load is hundreds of ms; closing
// first left the skeleton frozen for all of it). Builds can overlap — a slider
// drag sends several configs — so only the newest one is allowed to land.
let buildSeq = 0;
async function buildLandmarker() {
  const seq = ++buildSeq;
  await ensureVision();
  closeStill();                      // options may have changed — rebuilt on demand
  if (opts.body === false) {         // face-only: no pose model at all
    if (landmarker) { try { landmarker.close(); } catch {} landmarker = null; }
    return;
  }
  const next = await createPoseLandmarker('VIDEO');
  if (seq !== buildSeq) { try { next.close(); } catch {} return; }   // superseded
  const old = landmarker;
  landmarker = next;
  if (old) { try { old.close(); } catch {} }
}

// The rescue search's landmarker: IMAGE mode, so every frame runs the person
// detector and returns every candidate it finds. VIDEO mode keeps only the
// one body it started tracking — on the hat frame that was a ghost on the
// brim, every time — while IMAGE mode on the same lifted frame also returned
// the performer. Built the first time rescue turns on, kept until the
// options change.
let stillLandmarker = null;
let stillBuilding = null;
function ensureStill() {
  if (stillLandmarker || stillBuilding || opts.body === false) return;
  const want = stillBuilding = createPoseLandmarker('IMAGE').then((lm) => {
    if (stillBuilding === want) stillLandmarker = lm;
    else { try { lm.close(); } catch {} }   // options changed mid-build
  }).catch(() => {}).finally(() => { if (stillBuilding === want) stillBuilding = null; });
}

self.onmessage = async (e) => {
  const msg = e.data;
  if (!msg) return;
  try {
    if (msg.type === 'init' || msg.type === 'config') {
      if (msg.opts) opts = { ...opts, ...msg.opts };
      await buildLandmarker();
      self.postMessage({ type: 'ready' });
      return;
    }
    if (msg.type === 'rescue') {
      rescue = !!msg.on;
      return;
    }
    if (msg.type === 'reset') {
      // The tracker has been following a ghost: a fresh landmarker has no
      // previous ROI, so its first frame runs the person detector again.
      // Detect messages that arrive meanwhile just come back empty.
      if (landmarker && !resetting) {
        resetting = true;
        try { await buildLandmarker(); } finally { resetting = false; }
      }
      return;
    }
    if (msg.type === 'lowlight') {
      lowLight = { amount: +msg.amount || 0, auto: !!msg.auto };
      if (!lowLight.auto) { tone.fresh = true; toneLut = null; }  // fresh meter next time
      lumaTick = 0;                       // re-probe immediately
      return;
    }
    if (msg.type === 'face') {
      faceWanted = !!msg.on;
      if (faceWanted) faceFailed = false;
      try {
        await syncFaceDetector();
        self.postMessage({ type: 'face-ready', on: faceWanted && !!faceDetector });
      } catch (err) {
        faceFailed = true;
        try { faceDetector?.close(); } catch {}
        faceDetector = null;
        self.postMessage({ type: 'face-error', error: String(err?.message || err) });
      }
      return;
    }
    if (msg.type === 'input') {
      const p = +msg.pad;
      inputPad = Math.max(0, Math.min(0.5, Number.isFinite(p) ? p : 0));
      if (msg.zoom != null) {
        const z = +msg.zoom;
        detectZoom = Math.max(1, Math.min(3, Number.isFinite(z) ? z : 1));
        lumaTick = 0;                     // re-meter the new crop
      }
      return;
    }
    if (msg.type === 'detect') {
      const { t, source } = msg;
      const rot = [90, 180, 270].includes(msg.rot) ? msg.rot : 0;
      const c = msg.crop;
      const crop = c && c.w > 0 && c.h > 0 && c.w <= 1 && c.h <= 1 ? c : null;
      let bitmap = msg.bitmap;
      if (rot || crop) {
        try { const up = rotateFrame(bitmap, rot, crop); try { bitmap.close?.(); } catch {} bitmap = up; }
        catch { /* keep the raw frame; results map back as identity below */ }
      }
      const done = bitmap !== msg.bitmap;
      const turned = done ? rot : 0, cropped = done ? crop : null;
      // Pad + low-light boost first; pose and the face anchor both see the
      // prepped frame and get mapped back through the same `map`.
      const { src: det, gain, map } = prepFrame(bitmap);
      let landmarks = [];
      if (rescue) ensureStill();
      if (rescue && stillLandmarker) {
        try {
          const res = stillLandmarker.detect(det);
          landmarks = unrotateLandmarks(unpadLandmarks(res?.landmarks ?? [], map), turned, cropped);
        } catch { /* transient — drop this frame */ }
      } else if (landmarker) {
        try {
          const res = landmarker.detectForVideo(det, t);
          landmarks = unrotateLandmarks(unpadLandmarks(res?.landmarks ?? [], map), turned, cropped);
        } catch { /* timestamp regression / transient — drop this frame */ }
      }
      // Face anchor rides every pose tick (it's the cheap, reliable half).
      // Key present = the detector ran (null = no face); absent = not armed.
      let face;
      if (faceDetector) {
        try {
          const res = faceDetector.detectForVideo(det, t);
          face = unrotateFace(pickFace(res?.detections, det.width, det.height, map), turned, cropped);
        } catch { /* transient — omit this tick */ }
      }
      try { bitmap.close?.(); } catch {}
      if (det !== bitmap) { try { det.close?.(); } catch {} }
      const out = { type: 'result', landmarks, t, source };
      if (gain !== undefined) out.gain = gain;
      // Room brightness the auto tone map metered (median luma 0..1, raw frame)
      // so the UI can say why it's lifting as much as it is.
      if (lowLight.auto && !rescue && toneLut) out.room = Math.round(tone.mid) / 255;
      if (face !== undefined) out.face = face;
      self.postMessage(out);
      return;
    }
    if (msg.type === 'close') {
      try { landmarker?.close(); } catch {}
      landmarker = null;
      closeStill();
      try { faceDetector?.close(); } catch {}
      faceDetector = null;
      return;
    }
  } catch (err) {
    self.postMessage({ type: 'error', error: String(err?.message || err) });
  }
};
