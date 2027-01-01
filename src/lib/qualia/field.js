// QualiaField factory — the single per-frame data object handed to every fx.
// Plugins must read state through this, never via globals; that's what makes
// the fx swappable and live-codeable.

// The fx "void" — the near-black floor a canvas2d fx clears to. The fx canvas
// screen-blends over Hydra (mix-blend-mode:screen), so this near-black fill
// reads as effectively transparent while giving trails something to fade into.
// Single source of truth: import this instead of hardcoding the hex, so the
// void can be retuned in one place. Kept equal to the voidstar theme's --void
// (enforced by scripts/check-qualia-void.mjs). It is deliberately theme-INVARIANT
// (the stage stays true-black on every theme); the Null quale is even emptier —
// it clearRects to fully transparent rather than filling this.
export const VOID = '#010104';

/** @returns {import('./types.js').AudioFrame} */
export function emptyAudioFrame() {
  return {
    bands: { bass: 0, mids: 0, highs: 0, total: 0 },
    beat:  { active: false, pulse: 0 },
    mids:  { active: false, pulse: 0 },
    highs: { active: false, pulse: 0 },
    rms:   0,
    // Monophonic pitch of the guitar/steel input (rig tuner), for the
    // audio.pitch / audio.pitchClass modulation channels. `pitch` is a
    // normalized log-frequency across the useful range (0..1); `pitchClass`
    // wraps the octave (0..1, i.e. hue-by-note); `pitchConf` is 0 when
    // unvoiced/silent (the last note is held so hue doesn't strobe). Written
    // by the pitch-channel glue in page-init only when the rig is capturing.
    pitch: 0,
    pitchClass: 0,
    pitchConf: 0,
    spectrum: null,
    waveform: null,
    // Per-player slices of the same analysis (duo sets): `a` = the rig side
    // (rig + looper + freeze), `b` = vox. The merged fields above stay the
    // sum of everything — every quale keeps reacting to the whole band;
    // these only feed the audio.a.* / audio.b.* channels and the overlay's
    // per-performer spectrum rings. See audio.js PLAYER_SOURCES.
    players: { a: emptyPlayerFrame(), b: emptyPlayerFrame() },
  };
}

export const PLAYER_BINS = 32;   // log-spaced spectrum bars per player (40 Hz – 12 kHz)

/** One player's slice: smoothed bands, rms, a beat pulse, a 32-bar log
 *  spectrum (0..1), and whether any of its sources is live this tick. */
export function emptyPlayerFrame() {
  return {
    bands: { bass: 0, mids: 0, highs: 0, total: 0 },
    beat:  { active: false, pulse: 0 },
    rms: 0,
    spectrum: new Float32Array(PLAYER_BINS),
    live: false,
  };
}

/** @returns {import('./types.js').PoseFrame} */
export function emptyPoseFrame() {
  // hands: latest raw HandLandmarker result ({t, landmarks, handedness}) or
  // null — only populated while the hand model is armed: gesture detection
  // (horns 🤘) is on, the active quale declares `wantsHands`, or the
  // fingers overlay is on. Hands are RAW camera-frame coords — unlike
  // people[] they skip the pose-scale transform, so consumers registering
  // hands against the body must apply `poseScale` + the offset themselves
  // (0.5 + (v - 0.5) * poseScale + poseOffsetX/Y, matching pose.js
  // scaleLandmarks; the offsets are already in landmark space).
  // face: largest BlazeFace detection ({x,y,w,h,score,kp}) or null — only
  // populated while the face anchor is armed (entangle phones; pose.js
  // setFaceAnchor). Raw camera-frame coords, like hands.
  // camRects: dual camera only — [cam1, cam2] normalized rects in the
  // composite frame (dual-cam.js), camLayout its layout name; null otherwise.
  // hat: the tracked hat (hat-runtime.js) or null while hat tracking is off —
  // { seen, x, y, size, angle, major, minor, t, tipAt, tips }, raw frame coords
  // like hands.
  return { people: [], timestamp: 0, hands: null, face: null, hat: null, poseScale: 1, poseOffsetX: 0, poseOffsetY: 0, camRects: null, camLayout: null };
}

// Aggregated audience input (Entanglement). The host reduces every connected
// participant into this one snapshot each react-tick; the crowd.* modulation
// channels read it. All zero = nobody entangled (identity for any modulator).
export function emptyCrowdSnapshot() {
  return { x: 0, y: 0, energy: 0, spread: 0, rise: 0, sway: 0, count: 0, confidence: 0 };
}

/** @returns {import('./types.js').QualiaField} */
export function makeField() {
  return {
    dt: 0,
    reactDt: 0,
    renderDt: 0,
    fps: 0,
    time: 0,
    audio: emptyAudioFrame(),
    pose:  emptyPoseFrame(),
    crowd: emptyCrowdSnapshot(),
    params: {},
  };
}

// Adaptive low-pass on a scalar in [0,1]. Same shape as cymatics' EMA but
// generic — used by audio.js for band smoothing and exposed for fx that
// want their own smoothed values.
export function ema(prev, target, alpha) {
  return prev + (target - prev) * alpha;
}

// Exponential decay over a real time delta. dt in seconds; halfLife in seconds.
// e.g. decay(pulse, dt, 0.18) — pulses lose half their amplitude every 180ms.
export function decay(value, dt, halfLife) {
  if (halfLife <= 0) return 0;
  return value * Math.pow(0.5, dt / halfLife);
}

// Per-fx reactivity scaler. Each fx exposes a `reactivity` slider (0..2,
// default 1.0) and calls this once at the top of update():
//   audio = scaleAudio(audio, params.reactivity);
// The rest of the fx code uses `audio.bands.bass`, `audio.beat.pulse`, etc.
// unchanged — magnitudes are pre-multiplied by `react`, transient `active`
// flags are gated to false at react=0 (so an `if (beat.active)` block does
// nothing when reactivity is fully dialed out). Spectrum/waveform buffers
// pass through untouched. react === 1 short-circuits to the original frame; the
// react !== 1 path writes into a reused module-level scratch (not a fresh
// object) so neither path allocates per frame. Safe because exactly one fx is
// active per frame and it reads the result synchronously within its update().
const _scaled = {
  bands: { bass: 0, mids: 0, highs: 0, total: 0 },
  beat:  { active: false, pulse: 0 },
  mids:  { active: false, pulse: 0 },
  highs: { active: false, pulse: 0 },
  rms: 0, spectrum: null, waveform: null,
};
export function scaleAudio(audio, react) {
  if (react === 1 || react == null) return audio;
  const a = audio;
  const r = react;
  const gate = r > 0;
  const s = _scaled;
  s.bands.bass  = a.bands.bass  * r;
  s.bands.mids  = a.bands.mids  * r;
  s.bands.highs = a.bands.highs * r;
  s.bands.total = a.bands.total * r;
  s.beat.active  = gate && a.beat.active;   s.beat.pulse  = a.beat.pulse  * r;
  s.mids.active  = gate && a.mids.active;    s.mids.pulse  = a.mids.pulse  * r;
  s.highs.active = gate && a.highs.active;   s.highs.pulse = a.highs.pulse * r;
  s.rms = a.rms * r;
  s.spectrum = a.spectrum;
  s.waveform = a.waveform;
  return s;
}
