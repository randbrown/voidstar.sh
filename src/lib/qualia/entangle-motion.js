// Entanglement — phone motion input (tilt + shake), the no-camera option.
//
// For audience members in the dark, without a free hand, or on a phone too slow
// for the vision models: the gyro/accelerometer costs nothing, works in total
// darkness, and needs no framing. Tilt steers, shaking excites:
//   tilt left/right   → headX       (crowd.x, crowd.sway)
//   tilt toward/away  → headY       (crowd.y) — relative to how the phone was
//                                    held when motion started (calibrated rest)
//   shake             → wristSpread + rise (via wristMidY) and, through the
//                                    host's per-message deltas, crowd.energy
// It fills the same 8-float feature vector as the camera paths, so the host
// can't tell (and doesn't need to know) which input a phone chose.
//
// iOS Safari gates both sensors behind a permission prompt that MUST be
// requested inside the user's tap — call requestMotionPermission() first
// thing in the click handler, before any await.

const TILT_X_DEG = 40;      // gamma at which headX saturates
const TILT_Y_DEG = 35;      // beta swing (from rest) at which headY saturates
const SHAKE_FULL = 9;       // m/s² of high-passed acceleration that reads as a full shake
const SHAKE_ATTACK = 0.5;   // envelope rise per event (fast attack)
const SHAKE_DECAY_TAU = 0.35; // envelope fall time constant, s
const STALE_MS = 1000;      // no sensor event for this long → confidence 0

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** True when this browser exposes the motion sensors at all. */
export function motionSupported() {
  return typeof window !== 'undefined'
    && ('DeviceOrientationEvent' in window || 'DeviceMotionEvent' in window);
}

/**
 * Ask for sensor access (iOS 13+). Resolves true when granted or when the
 * platform doesn't gate it. MUST be the first call inside a user gesture.
 * @returns {Promise<boolean>}
 */
export function requestMotionPermission() {
  const asks = [];
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      asks.push(DeviceOrientationEvent.requestPermission());
    }
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      asks.push(DeviceMotionEvent.requestPermission());
    }
  } catch { return Promise.resolve(false); }
  if (!asks.length) return Promise.resolve(true);
  return Promise.all(asks).then(rs => rs.every(r => r === 'granted')).catch(() => false);
}

/**
 * Pure mapping from a sensor reading to the shared feature vector — split out
 * so it's node-testable without a phone.
 * @param {{tiltX:number, tiltY:number, shake:number, live:boolean}} s
 *   tiltX/tiltY in degrees (screen-relative, tiltY from rest), shake 0..1.
 */
export function motionFeatures(s) {
  if (!s?.live) {
    return { headX: 0, headY: 0, shoulderSpan: 0, shoulderRoll: 0, headPitch: 0, wristSpread: 0, wristMidY: 0, confidence: 0 };
  }
  const x = clamp(s.tiltX / TILT_X_DEG, -1, 1);
  const y = clamp(s.tiltY / TILT_Y_DEG, -1, 1);
  const shake = clamp(s.shake, 0, 1);
  return {
    headX: x,
    headY: y,
    shoulderSpan: 0,
    shoulderRoll: x,            // the phone's roll stands in for a body lean
    headPitch: -y,
    wristSpread: shake,         // 0 at rest, never negative: a still phone is neutral
    wristMidY: -shake,          // negative = hands up → crowd.rise
    confidence: 0.8,
  };
}

/**
 * Start listening. Call stop() to release the listeners.
 * @returns {{ read: () => {tiltX:number,tiltY:number,shake:number,live:boolean}, recalibrate: () => void, stop: () => void }}
 */
export function createMotionInput() {
  let beta = 0, gamma = 0, haveOrient = false;
  let rest = null;               // beta (screen-relative) when motion started
  let shake = 0, shakeT = 0, lastMotionT = 0, lastEventT = 0;
  let gx = 0, gy = 0, gz = 0;    // low-passed gravity, for devices without .acceleration

  // Screen-relative tilt: the sensors report in the device frame, so a phone
  // turned sideways swaps (and signs) the axes.
  const screenAngle = () => {
    const a = (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.angle === 'number')
      ? screen.orientation.angle : (typeof window.orientation === 'number' ? window.orientation : 0);
    return ((a % 360) + 360) % 360;
  };
  const screenTilt = () => {
    const a = screenAngle();
    if (a === 90)  return { x: beta,  y: -gamma };
    if (a === 270) return { x: -beta, y: gamma };
    if (a === 180) return { x: -gamma, y: -beta };
    return { x: gamma, y: beta };
  };

  function onOrient(e) {
    if (e.beta == null || e.gamma == null) return;
    beta = e.beta; gamma = e.gamma; haveOrient = true;
    lastEventT = performance.now();
    if (rest == null) rest = screenTilt().y;
  }
  function onMotion(e) {
    const now = performance.now();
    const dt = lastMotionT ? Math.min(0.2, (now - lastMotionT) / 1000) : 0.016;
    lastMotionT = now; lastEventT = now;
    let ax, ay, az;
    const a = e.acceleration;
    if (a && a.x != null) { ax = a.x; ay = a.y; az = a.z; }
    else {
      const g = e.accelerationIncludingGravity;
      if (!g || g.x == null) return;
      // High-pass: subtract a slow gravity estimate.
      const k = 1 - Math.exp(-dt / 0.4);
      gx += (g.x - gx) * k; gy += (g.y - gy) * k; gz += (g.z - gz) * k;
      ax = g.x - gx; ay = g.y - gy; az = g.z - gz;
    }
    const mag = Math.sqrt(ax * ax + ay * ay + az * az);
    const target = clamp(mag / SHAKE_FULL, 0, 1);
    if (target > shake) shake += (target - shake) * SHAKE_ATTACK;
    else shake *= Math.exp(-dt / SHAKE_DECAY_TAU);
    shakeT = now;
  }

  window.addEventListener('deviceorientation', onOrient);
  window.addEventListener('devicemotion', onMotion);

  return {
    read() {
      const now = performance.now();
      const live = now - lastEventT < STALE_MS;
      // Decay the envelope between events too, so a phone that stops
      // reporting settles instead of freezing mid-shake.
      if (shakeT && now - shakeT > 100) { shake *= Math.exp(-((now - shakeT) / 1000) / SHAKE_DECAY_TAU); shakeT = now; }
      const t = haveOrient ? screenTilt() : { x: 0, y: 0 };
      return { tiltX: t.x, tiltY: haveOrient && rest != null ? t.y - rest : 0, shake, live };
    },
    recalibrate() { rest = haveOrient ? screenTilt().y : null; },
    stop() {
      window.removeEventListener('deviceorientation', onOrient);
      window.removeEventListener('devicemotion', onMotion);
    },
  };
}
