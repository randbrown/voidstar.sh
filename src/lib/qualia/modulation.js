// Modulation — audio + pose + time channels and the param resolver.
//
// Channels are named scalars derived from the current QualiaField. An fx
// declares modulators on its params; the engine computes channels once per
// frame and applies them so `field.params.x` reaches the fx already nudged.
// Direct reads of `field.audio.*` / `field.pose.*` still work — modulation
// complements them, doesn't replace them.
//
// Source path conventions:
//   audio.bass | audio.mids | audio.highs | audio.total | audio.rms
//   audio.beatPulse | audio.midsPulse | audio.highsPulse
//   pose.head.x | pose.head.y         (mirrored, [-1, +1] from frame center)
//   pose.shoulderSpan                 ([-1, +1] centered on typical webcam dist)
//   pose.shoulderRoll                 ([-1, +1] right shoulder lower → +)
//   pose.headPitch                    ([-1, +1] lean back → +)
//   pose.wristSpread                  ([-1, +1] wide → +)
//   pose.wristMidY                    ([-1, +1] hands high → -)
//   pose.confidence                   ([0, 1] mean visibility)
//   pose.rel.head.x | pose.rel.head.y ([-1, +1] head moved from its resting spot)
//   pose.rel.shoulderRoll             ([-1, +1] shoulders tilted from rest)
//   pose.rel.shoulderSpan             ([-1, +1] leaned toward (+) / away from camera)
//   pose.rel.wristSpread              ([-1, +1] hands moved apart (+) / together)
//   pose.rel.wristMidY                ([-1, +1] hands raised → -)
//   pose.motion                       ([0, 1] how fast head + hands are moving)
//       The pose.rel.* / pose.motion channels are RELATIVE: each is measured
//       against the performer's own slowly-following resting pose, in shoulder
//       widths, so a performer locked in place (seated at a steel, at a mic)
//       still drives them by moving — and they return to 0 when still. Prefer
//       them over the absolute channels for anything stage-facing. See
//       pose-relative.js.
//   hat.x | hat.y                     ([-1, +1] tracked hat position, mirrored like head)
//   hat.size | hat.seen               ([0, 1] how big the hat is · 1 while it's tracked)
//   hat.tilt                          ([-1, +1] brim angle)
//   hat.tip                           ([0, 1] pulse after a tip of the hat)
//   crowd.x | crowd.y                 ([-1, +1] mean audience head position)
//   crowd.energy                      ([0, 1] mean audience motion)
//   crowd.spread                      ([-1, +1] mean arm spread)
//   crowd.rise                        ([0, 1] hands raised across the crowd)
//   crowd.sway                        ([-1, +1] low-passed mean head x)
//   crowd.count                       ([0, 1] normalized active-participant count)
//   crowd.confidence                  ([0, 1] mean tracking confidence)
//   time.slow | time.med | time.fast  ([-1, +1] sin LFOs, ~31s/12s/5s)
//   time.veryFast                     ([-1, +1] sin LFO, ~2s)
//   time.slowCos | time.medCos        (cos counterparts — 90° phase, for
//                                       circular / quadrature motion)
//
// Modulator modes:
//   'add'     v += source * amount
//   'mul'     v *= (1 + source * amount)         (amount=0 ⇒ identity)
//   'replace' v  = source * amount               (param value ignored)
//
// The per-fx `reactivity` slider (when present) is a global multiplier on
// every audio modulator's amount; the parallel `poseReactivity` slider (when
// present) does the same for pose modulators. A quale that declares neither
// gets gain 1 on both. Pose smoothing/confidence is still handled at the
// source; poseReactivity only scales the modulator contribution.

import {
  poseHeadX, poseHeadY, poseShoulderSpan, poseShoulderRoll,
  poseHeadPitch, poseWristSpread, poseWristMidY, poseConfidence,
  primaryPerson, secondPerson,
} from './pose-features.js';
import { createPoseRelative } from './pose-relative.js';

// ── Audio channels ─────────────────────────────────────────────────────
const AUDIO_CHANNELS = {
  'audio.bass':       a => a.bands.bass,
  'audio.mids':       a => a.bands.mids,
  'audio.highs':      a => a.bands.highs,
  'audio.total':      a => a.bands.total,
  'audio.rms':        a => a.rms,
  'audio.beatPulse':  a => a.beat.pulse,
  'audio.midsPulse':  a => a.mids.pulse,
  'audio.highsPulse': a => a.highs.pulse,
  // Pitch of the guitar/steel input (rig tuner). pitchClass wraps the octave
  // (0..1) — map it to hue and the visuals track WHAT NOTE you're playing;
  // pitch is normalized log-frequency (low→high); pitchConf is 0 when
  // silent/unvoiced so a quale can hold or fade on note gaps. 0 when the rig
  // isn't capturing (identity for any modulator, like the crowd channels).
  'audio.pitch':      a => a.pitch,
  'audio.pitchClass': a => a.pitchClass,
  'audio.pitchConf':  a => a.pitchConf,
};

// ── Per-player audio channels (duo sets) ───────────────────────────────
// a = the rig side (rig + looper + freeze), b = vox (audio.js PLAYER_SOURCES).
// Opt-in: the merged audio.* channels above are unchanged, so every quale
// still reacts to the whole band. 0 when that player's source isn't live.
const PLAYER_CHANNELS = {};
for (const key of ['a', 'b']) {
  PLAYER_CHANNELS[`audio.${key}.bass`]      = a => a.players?.[key].bands.bass  ?? 0;
  PLAYER_CHANNELS[`audio.${key}.mids`]      = a => a.players?.[key].bands.mids  ?? 0;
  PLAYER_CHANNELS[`audio.${key}.highs`]     = a => a.players?.[key].bands.highs ?? 0;
  PLAYER_CHANNELS[`audio.${key}.total`]     = a => a.players?.[key].bands.total ?? 0;
  PLAYER_CHANNELS[`audio.${key}.rms`]       = a => a.players?.[key].rms ?? 0;
  PLAYER_CHANNELS[`audio.${key}.beatPulse`] = a => a.players?.[key].beat.pulse ?? 0;
}

// ── Pose channels (one performer: camera 1's first person) ─────────────
// The per-feature normalization lives in pose-features.js so the audience
// (Entanglement) client computes identical values on participant phones.
// "Camera 1's first person" is people[0] on a solo set; on a duo set it is
// picked by camera (primaryPerson), so these rest at 0 while that performer
// is out of frame instead of following camera 2's.
const POSE_CHANNELS = {
  'pose.head.x':        poseHeadX,
  'pose.head.y':        poseHeadY,
  'pose.shoulderSpan':  poseShoulderSpan,
  'pose.shoulderRoll':  poseShoulderRoll,
  'pose.headPitch':     poseHeadPitch,
  'pose.wristSpread':   poseWristSpread,
  'pose.wristMidY':     poseWristMidY,
  'pose.confidence':    poseConfidence,
};

// ── Relative pose channels (same performer, against their resting pose) ──
// Stateful (a slow baseline per feature), so these come from one tracker that
// computeChannels advances once per frame rather than from pure functions.
// The tracker must only ever be fed ONE performer: handed someone else, it
// reads the jump to their spot as a full-scale move against the old baseline.
const poseRel = createPoseRelative();
const POSE_REL_CHANNELS = {
  'pose.rel.head.x':       r => r.headX,
  'pose.rel.head.y':       r => r.headY,
  'pose.rel.shoulderRoll': r => r.shoulderRoll,
  'pose.rel.shoulderSpan': r => r.shoulderSpan,
  'pose.rel.wristSpread':  r => r.wristSpread,
  'pose.rel.wristMidY':    r => r.wristMidY,
  'pose.motion':           r => r.motion,
};

// ── Second-performer channels (dual camera; camera 2's first person) ────
// Same features as pose.*, read from the first person tagged person.cam === 1
// (see dual-cam.js). 0 (identity) whenever dual camera is off, so a quale can
// declare pose.b.* modulators and still behave on a solo set.
const POSE_B_CHANNELS = {
  'pose.b.head.x':       poseHeadX,
  'pose.b.head.y':       poseHeadY,
  'pose.b.shoulderSpan': poseShoulderSpan,
  'pose.b.shoulderRoll': poseShoulderRoll,
  'pose.b.headPitch':    poseHeadPitch,
  'pose.b.wristSpread':  poseWristSpread,
  'pose.b.wristMidY':    poseWristMidY,
  'pose.b.confidence':   poseConfidence,
};

// ── Hat channels (hat-runtime.js; tap the hat to set its colour) ────────
// The tracked hat follows a performer from any angle (overhead too) and in
// low light. 0 (identity) while hat tracking is off or the hat is lost, so a
// quale can declare hat.* modulators on any set. x is mirrored like
// pose.head.x; tilt is the brim's angle, + = tipped to the performer's right
// as seen on screen; tip is a 1→0 pulse over ~0.6 s after a tip of the hat.
const HAT_TIP_PULSE_S = 0.6;
const hatOn = (h) => !!(h && h.seen);
const HAT_CHANNELS = {
  'hat.x':    h => (hatOn(h) ? (1 - h.x) * 2 - 1 : 0),
  'hat.y':    h => (hatOn(h) ? h.y * 2 - 1 : 0),
  'hat.size': h => (hatOn(h) ? Math.min(1, h.size * 3) : 0),
  'hat.tilt': h => (hatOn(h) ? Math.max(-1, Math.min(1, -h.angle / (Math.PI / 4))) : 0),
  'hat.seen': h => (hatOn(h) ? 1 : 0),
  'hat.tip':  h => {
    if (!h || !Number.isFinite(h.tipAt)) return 0;
    const dt = (performance.now() - h.tipAt) / 1000;
    return dt >= 0 && dt < HAT_TIP_PULSE_S ? 1 - dt / HAT_TIP_PULSE_S : 0;
  },
};

// ── Crowd channels (Entanglement — aggregated audience input) ──────────
// Read from `field.crowd`, a snapshot the host fills once per react-tick by
// reducing every connected participant down to these few scalars (O(N), and
// N is a small intimate crowd). Zeroed when no one is entangled, so a quale
// that modulates against crowd.* simply sees 0 (identity) during a solo set.
const CROWD_CHANNELS = {
  'crowd.x':          c => c.x,
  'crowd.y':          c => c.y,
  'crowd.energy':     c => c.energy,
  'crowd.spread':     c => c.spread,
  'crowd.rise':       c => c.rise,
  'crowd.sway':       c => c.sway,
  'crowd.count':      c => c.count,
  'crowd.confidence': c => c.confidence,
};

// ── Time channels (LFOs) ───────────────────────────────────────────────
// Output is in [-1, +1]. Periods are deliberately incommensurate so that
// combining two channels rarely repeats a phase pattern — that keeps
// "auto-pilot" visuals from feeling looped. The cos variants are 90°
// shifted so an fx can use (slow, slowCos) as a quadrature pair for
// circular or Lissajous-style motion.
const TIME_CHANNELS = {
  'time.slow':     t => Math.sin(t * 0.20),  // ≈ 31s period
  'time.med':      t => Math.sin(t * 0.50),  // ≈ 12.5s
  'time.fast':     t => Math.sin(t * 1.25),  // ≈ 5s
  'time.veryFast': t => Math.sin(t * 3.10),  // ≈ 2s
  'time.slowCos':  t => Math.cos(t * 0.20),
  'time.medCos':   t => Math.cos(t * 0.50),
};

/** Names available as `modulators[].source`. Sorted for UI display. */
export const CHANNEL_IDS = [
  ...Object.keys(AUDIO_CHANNELS),
  ...Object.keys(PLAYER_CHANNELS),
  ...Object.keys(POSE_CHANNELS),
  ...Object.keys(POSE_REL_CHANNELS),
  ...Object.keys(POSE_B_CHANNELS),
  ...Object.keys(HAT_CHANNELS),
  ...Object.keys(CROWD_CHANNELS),
  ...Object.keys(TIME_CHANNELS),
];

/** Compute every channel value into `out` from the live field. Mutates `out`. */
export function computeChannels(field, out) {
  const a = field.audio;
  for (const id in AUDIO_CHANNELS) out[id] = AUDIO_CHANNELS[id](a);
  for (const id in PLAYER_CHANNELS) out[id] = PLAYER_CHANNELS[id](a);
  const people = field.pose?.people;
  const p0 = primaryPerson(people);
  for (const id in POSE_CHANNELS) out[id] = POSE_CHANNELS[id](p0);
  const rel = poseRel.update(p0, field.pose?.timestamp ?? null, field.dt);
  for (const id in POSE_REL_CHANNELS) out[id] = POSE_REL_CHANNELS[id](rel);
  // Camera 2's performer, if dual camera is on.
  const pB = secondPerson(people);
  for (const id in POSE_B_CHANNELS) out[id] = POSE_B_CHANNELS[id](pB);
  const hat = field.pose?.hat || null;
  for (const id in HAT_CHANNELS) out[id] = HAT_CHANNELS[id](hat);
  const c = field.crowd || EMPTY_CROWD;
  for (const id in CROWD_CHANNELS) out[id] = CROWD_CHANNELS[id](c);
  const t = field.time;
  for (const id in TIME_CHANNELS) out[id] = TIME_CHANNELS[id](t);
  return out;
}

// Zeroed fallback so computeChannels is safe before any crowd snapshot exists.
const EMPTY_CROWD = { x: 0, y: 0, energy: 0, spread: 0, rise: 0, sway: 0, count: 0, confidence: 0 };

export function makeChannelSnapshot() {
  const o = {};
  for (const id of CHANNEL_IDS) o[id] = 0;
  return o;
}

/** Storage key form for a modulator's weight. */
export function modWeightKey(paramId, modIdx) { return `${paramId}.${modIdx}`; }

/**
 * Apply modulators to a base param dict, writing into `into`.
 * @param {Object} into       Scratch dict to populate (mutated, returned).
 * @param {Object} base       User-set (UI-side) param values.
 * @param {Array}  schema     The fx's params spec list.
 * @param {Object} channels   Output of computeChannels().
 * @param {Object} [modWeights] Per-modulator user weights, keyed by
 *                              `${paramId}.${modIdx}`. Default 1 each.
 *                              Multiplies the spec's declared `amount`.
 */
export function resolveParams(into, base, schema, channels, modWeights) {
  for (const k in base) into[k] = base[k];
  // Reactivity masters: audio modulators scale by `reactivity`, pose
  // modulators by `poseReactivity` — each when the fx declares that param
  // (default 1 = unscaled). Lets a quale offer one global "how audio-reactive"
  // and one "how pose-reactive" knob; both at 0 ⇒ the base values pass through
  // untouched (e.g. the video quale's unmodified 'default' preset).
  const audioGain = (base.reactivity == null) ? 1 : base.reactivity;
  const poseGain  = (base.poseReactivity == null) ? 1 : base.poseReactivity;
  const w = modWeights || null;
  for (const spec of schema) {
    const mods = spec.modulators;
    if (!mods || mods.length === 0) continue;
    let v = into[spec.id];
    if (typeof v !== 'number') continue;
    for (let i = 0; i < mods.length; i++) {
      const mod = mods[i];
      const src = channels[mod.source];
      if (src == null) continue;
      const isAudio = mod.source.charCodeAt(0) === 97 /* 'a' */
                   && mod.source.startsWith('audio.');
      const isPose  = !isAudio
                   && mod.source.charCodeAt(0) === 112 /* 'p' */
                   && mod.source.startsWith('pose.');
      const gain = isAudio ? audioGain : (isPose ? poseGain : 1);
      const userWeight = w == null ? 1 : (w[modWeightKey(spec.id, i)] ?? 1);
      const amt = (mod.amount == null ? 1 : mod.amount) * userWeight * gain;
      if (amt === 0) continue;
      const delta = src * amt;
      if (mod.mode === 'add')          v += delta;
      else if (mod.mode === 'replace') v  = delta;
      else /* 'mul' default */         v *= (1 + delta);
    }
    if (spec.type === 'range') {
      if (v < spec.min) v = spec.min;
      else if (v > spec.max) v = spec.max;
    }
    into[spec.id] = v;
  }
  return into;
}
