// Rig channel strip — a native Web Audio signal chain for the rig's live
// instrument signal. Runs in the looper's OWN AudioContext (native nodes only —
// Tone's wrapped context can't host the recorder worklet, and these nodes don't
// need it). Fixed-order series chain, laid out like a physical pedalboard:
//
//   in → trim → GEQ(7-band) → octave → comp → earth → earth gate → metal → metal gate
//      → vol (virtual volume pedal) → boosts (sat → mid → bloom → ep)
//      → spring (conv., pre-amp) → amp → EQ(lo/mid/hi) → cab → HPF → gate
//      → solo lift → delay (p-pong) → reverb (conv.) → PEQ(8-band) → pan → out
//
// Gain staging, front to back: `trim` sets the level everything else assumes
// (the drives' makeup and the gate thresholds are calibrated to a reference
// level, so a quiet source — a volume pedal parked at half — is made up HERE,
// once). Earth and Metal are level-matched to bypass at the reference level
// for every drive setting; the comp's makeup is an explicit knob; the boosts
// are the stages that deliberately add level, ordered so the clean boost (ep)
// is the last thing in front of the amp.
//
// Two reverbs, two jobs. `spring` sits in FRONT of the amp, where a Twin's own
// tank lives (its return mixes back in ahead of the power section), so the
// spring wash goes through the capture's compression and the cab IR like the
// real thing — a synthesized dispersive two-spring tank (spring-reverb.js),
// mono like the pan, with a dwell drive. `reverb` stays post-cab as the
// studio/ambient room: long, clean, stereo, never smeared by the amp.
//
// Three independent noise gates share one sidechain (see the gate section):
// per-pedal gates immediately after Earth and after Metal, plus the strip gate
// post-cab. Each drive is its own noise source with its own floor — Metal's
// two cascaded clippers hiss far louder than Earth's single JFET stage — so
// they need separate thresholds and release times, not one compromise setting.
//
// The three EQs are deliberately SPREAD along the chain, one job each:
// - geq (GE-7-style graphic) sits at the FRONT, shaping the instrument before
//   the comp and drives — pre-drive EQ changes what the distortion chews on.
// - eq (broad 3-knob tone) sits BETWEEN amp and cab, like an FX-loop tone
//   stack: the neural amp captures bake in the amp's own tone stack, so this
//   shapes the amp'd tone before the speaker rolls it off.
// - peq (ReaEQ-style surgical parametric) sits at the OUTPUT, after the time
//   fx — the place to notch ringing / feedback / room resonances on the full
//   wet signal actually leaving the rig.
// Nonlinear stages (drives, amp) and the cab sit between them, so their
// positions are genuinely audible — this is not the old adjacent-series
// arrangement where relative EQ order was inaudible.
//
// The HPF sits POST-cab: its job is de-woofing the cab'd tone (low buildup /
// proximity mud), not protecting the drives — and it keeps that mud out of the
// delay/reverb wash. Delay feeds reverb IN SERIES (not parallel sends), so the
// echoes get reverberated too: repeats and dry share the same room, and the
// two mixes ride together naturally. Comp sits up front as an instrument
// compressor (clarity / attack / bringing up low notes into the drives);
// output limiting deliberately stays at the mixer (see limiter.js) — a second
// in-strip limiter would double-process and add lookahead latency here.
// All EQ stages live permanently in the path, bypassing to bit-transparent
// neutral (gain 0 peaking) — zero added latency and no graph rewiring on
// toggle.
//
// Every stage BYPASSES to a clean pass-through (neutral params / zero wet), so
// toggling a stage never re-wires the graph or interrupts audio — with one
// deliberate exception: the comp HARD-bypasses (rewired around, under a short
// gain dip), because a "transparent" DynamicsCompressor still delays the signal
// by its ~6 ms lookahead. Same reasoning drops the drives' 4x oversampling when
// they're off (the resamplers add ~4 ms group delay per shaper). A rig with
// everything off now adds no latency beyond the browser's capture/render/output
// floor. The strip is rebuilt whenever the rig capture (re)opens; looper.js
// owns the persisted config and re-applies it via setConfig().

import { loadNamWasm } from './nam-wasm.js';
import { buildSpringIR, SPRING_DECAY_MIN, SPRING_DECAY_MAX } from './spring-reverb.js';
import { calTrimFor, CAL_DEFAULT_INTERFACE_DBU } from './neural-amp-model.js';

// ── Graphic EQ (geq) — Boss GE-7 voicing ─────────────────────────────────
// Seven octave-spaced peaking bands (100 Hz…6.4 kHz, ±15 dB) + an overall
// level (±15 dB), matching the pedal's sliders. Fixed Q ≈ octave bandwidth so
// adjacent sliders sum smoothly like the hardware.
export const GEQ_FREQS = [100, 200, 400, 800, 1600, 3200, 6400];
const GEQ_Q = 1.7;

// ── Parametric EQ (peq) — ReaEQ-style surgical bands ─────────────────────
// Eight fully parametric bands, each with its own enable, filter type, freq,
// gain, and Q. Bands 1–4 default ON at gain 0 (a flat, ready-to-grab curve à la
// ReaEQ's four starter bands); 5–8 sit dormant at surgical-notch Q for cuts.
export const PEQ_BAND_COUNT = 8;
// UI type id → BiquadFilterNode type. (Shelves ignore Q per the Web Audio
// spec; lopass/hipass interpret Q in dB of corner resonance.)
export const PEQ_TYPES = {
  peak:    'peaking',
  loshelf: 'lowshelf',
  hishelf: 'highshelf',
  lopass:  'lowpass',
  hipass:  'highpass',
  notch:   'notch',
};
export function defaultPeqBands() {
  return [
    { on: true,  type: 'loshelf', freq: 120,   gain: 0, q: 0.71 },
    { on: true,  type: 'peak',    freq: 500,   gain: 0, q: 1.4  },
    { on: true,  type: 'peak',    freq: 2000,  gain: 0, q: 1.4  },
    { on: true,  type: 'hishelf', freq: 8000,  gain: 0, q: 0.71 },
    { on: false, type: 'peak',    freq: 160,   gain: 0, q: 4    },
    { on: false, type: 'peak',    freq: 1000,  gain: 0, q: 4    },
    { on: false, type: 'peak',    freq: 4000,  gain: 0, q: 4    },
    { on: false, type: 'peak',    freq: 12000, gain: 0, q: 4    },
  ];
}
/** Normalize a persisted/foreign bands array to PEQ_BAND_COUNT fresh, clamped
 *  band objects (never aliases the input or the defaults — safe to mutate). */
export function sanitizePeqBands(bands) {
  const defs = defaultPeqBands();
  const src = Array.isArray(bands) ? bands : [];
  return defs.map((d, i) => {
    const b = (src[i] && typeof src[i] === 'object') ? src[i] : {};
    return {
      on:   b.on != null ? !!b.on : d.on,
      type: PEQ_TYPES[b.type] ? b.type : d.type,
      freq: clamp(b.freq != null ? b.freq : d.freq, 20, 20000),
      gain: clamp(b.gain != null ? b.gain : d.gain, -24, 24),
      q:    clamp(b.q != null ? b.q : d.q, 0.1, 36),
    };
  });
}

export const STRIP_DEFAULTS = {   // listed in chain order
  // Input trim (dB) — the strip's front door. Everything downstream is
  // calibrated to a reference playing level, so a source that arrives low
  // (volume pedal in front of the interface, quiet pickups) is brought up
  // here rather than by overdriving each stage's own knob. The gate sidechain
  // listens AFTER it, so thresholds track the trimmed level too.
  trim:   { gain: 0 },
  geq:    { on: false, b100: 0, b200: 0, b400: 0, b800: 0, b1600: 0, b3200: 0, b6400: 0, level: 0 },
  // Polyphonic octave (worklets/octave.js, OC-5 Poly / POG-style filter
  // bank): after the GEQ, before the comp + drives, so the sub voice goes
  // through the drives and the amp like the dry note. Knobs 0…1: `direct` is
  // the dry level, `sub1`/`sub2`/`up` the −1/−2/+1 octave voices (≈0.67 =
  // unity), `range` the highest note that still gets octaved (80 Hz…2.4 kHz,
  // 1 = everything), `tone` a low-pass on the sub voices (250 Hz…6 kHz).
  octave: { on: false, direct: 1, sub1: 0.7, sub2: 0, up: 0, range: 1, tone: 0.5 },
  // `makeup` (dB) is the comp's ONLY makeup: the browser compressor's hidden
  // auto-makeup (which moved with threshold/ratio — +6 dB at these defaults,
  // +12 dB at −30 / 4:1) is cancelled, so how hard the comp pushes the drives
  // and the amp is a knob you can see. 6 ≈ what the defaults used to add.
  comp:   { on: false, threshold: -18, ratio: 3, attack: 0.003, release: 0.25, makeup: 6 },
  // `level` 0.5 = unity with bypass at the reference level, at ANY drive
  // setting (the makeup follows the drive knob); 1 = +6 dB.
  earth:  { on: false, drive: 0.35, tone: 0.6, level: 0.5 },
  // Earth's own gate — low-gain JFET stage, so a low threshold and a slow
  // release: it only has to catch a modest hiss floor, and Earth is the drive
  // you play touch-dynamically (bloom + sustain must survive the gate).
  earthGate: { on: false, thresh: 0.10, release: 0.50 },
  metal:  { on: false, drive: 0.35, low: 0, mid: 0, midFreq: 600, high: 0, level: 0.5 },
  // Metal's own gate — two cascaded clippers behind up to +24 dB of pre-gain,
  // so the noise floor is far higher: a higher threshold and a fast release,
  // which is also what the genre wants (tight, chugging cutoff).
  metalGate: { on: false, thresh: 0.28, release: 0.18 },
  // Virtual volume pedal — AFTER the drives, before the boosts/spring/amp:
  // where a steel player's volume pedal sits on an analog board (guitar →
  // drives → volume → fx → amp), so a swell rides the level of the already
  // driven tone instead of changing how hard the drives are hit. Driven from
  // an expression pedal over MIDI (CC11); 1 = unity, squared taper.
  vol:    { level: 1 },
  // Boost pedals — four pre-amp boosts after the drives (and their gates),
  // before the spring + amp, so they hit the NAM capture harder and the amp's
  // own breakup does the work. Each is its OWN pedal (own toggle, runs
  // whenever it's on), stacked in chain order sat → mid → bloom → ep, so any
  // combination works with or without solo. Sat leads because it's a
  // leveller (its knee flattens whatever arrives): ahead of the others it
  // thickens the note, behind them it would take back the push they add —
  // and the clean boost (ep) lands last, right in front of the amp. (The `boost` prefix on their ids
  // is historical — they used to be solo voices — and kept so saved state,
  // MIDI and the tether map unchanged.)
  // `boost.on` is the SOLO switch (one key / pad): it lifts the dry signal
  // by `lift` dB just ahead of the time fx and adds `delay` to the delay SEND
  // (an effective offset — the delay's own `mix` is never rewritten, so a
  // solo can't leak into saved tones). Both act on what goes INTO the delay
  // and reverb, so tails already ringing keep their level when solo toggles,
  // and the last solo note's echoes ring out after it's switched off. It
  // engages no boost pedal.
  boost:      { on: false, lift: 1.5, delay: 0.1 },
  // Tube Screamer-style mid push: a 720 Hz-high-passed clipped leg summed with
  // the clean signal (the TS808 topology), then a tone low-pass.
  boostMid:   { on: false, drive: 0.4, tone: 0.5, level: 0.5 },
  // Baby Bloomer-voiced silicon boost (voiced by ear, not measured): tightened
  // lows, a little low-mid body, a soft asymmetric transistor knee up top.
  boostBloom: { on: false, gain: 0.4, body: 0.4 },
  // EP Booster-style JFET clean boost: 0…+20 dB with bass / bright shelves (the
  // real pedal's internal switches as knobs), clean until pushed hard.
  boostEp:    { on: false, gain: 0.4, bass: 0.3, bright: 0.3 },
  // Reaper-style soft-knee saturation (the classic (1+k)x/(1+k|x|) shaper),
  // with a parallel blend and an output level.
  boostSat:   { on: false, amount: 0.4, mix: 1, level: 0.5 },
  // Pre-amp spring tank. `dwell` drives the spring's input (a Fender reverb
  // driver is a tube run hot, so hard picking splashes), `decay` is the tank's
  // low-mid RT60, `tone` the return's low-pass, `mix` the reverb knob.
  spring: { on: false, dwell: 0.5, decay: 2.5, tone: 0.6, mix: 0.3 },
  // `cal` matches the capture's input level to the interface (NAM
  // `input_level_dbu` vs the rig's interface setting), so a capture is hit as
  // hard as its creator hit the real amp. ON by default: it's what makes a
  // clean capture actually play clean. Captures that declare no input level
  // are left alone either way.
  // `norm` level-matches captures using the loudness the capture declares (see
  // neural-amp-model.js). Off by default: it's a real gain change, and the
  // performer owns level. `level` alone can't do this job — it caps at 2x
  // (+6 dB) and captures differ by more than that.
  amp:    { on: false, gain: 1, mix: 1, level: 1, norm: false, cal: true },
  eq:     { on: false, low: 0, mid: 0, high: 0 },
  cab:    { on: false, mix: 1, level: 1 },
  hpf:    { on: false, freq: 80 },
  gate:   { on: false, thresh: 0.15, release: 0.35 },
  delay:  { on: false, time: 0.3, feedback: 0.35, mix: 0.25 },
  reverb: { on: false, decay: 2.0, mix: 0.25 },
  peq:    { on: false, bands: defaultPeqBands() },
  pan:    { pan: 0 },
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number(v) || 0));

// ── Earth/Metal level matching ────────────────────────────────────────────
// A drive's output level depends on how far into the knee the signal sits, so
// a fixed output trim is only right at one drive setting (the old constants
// were measured at noon: Earth then ran −15 dB at drive 0 and +18 dB at full).
// Instead the makeup FOLLOWS the drive knob: the stage's static transfer is
// evaluated on a reference sine (−12 dBFS peak) and the output is scaled so
// that reference comes out at bypass level. `level` then rides on top
// (0.5 = unity, 1 = +6 dB). Quieter notes still come up and louder ones
// still squash — that's the drive compressing, as it should.
const REF_PEAK = Math.pow(10, -12 / 20);
function refGain(fn) {
  const N = 256; let m = 0, e = 0;
  const y = new Float64Array(N);
  for (let i = 0; i < N; i++) { y[i] = fn(REF_PEAK * Math.sin((2 * Math.PI * i) / N)); m += y[i]; }
  m /= N;
  for (let i = 0; i < N; i++) e += (y[i] - m) * (y[i] - m);
  return Math.sqrt(e / N) / (REF_PEAK / Math.SQRT2) || 1;
}
// Both drives use ONE fixed curve each, spanning ±DRIVE_SPAN of post-gain
// signal (a WaveShaper clamps its input to ±1, so the pre-gain is divided by
// the span); tanh is flat by the span's edge, so the clamp is inaudible. All
// of the drive lives in the pre-gain — no curve rebuild per knob tick.
const DRIVE_SPAN = 6;
// Earth: asymmetric JFET-style soft clip. The bias is fixed in the tanh's OWN
// domain, so the asymmetry stays mild and constant (rails ≈ 1 : 1.8, even
// harmonics) at every drive setting. (It used to be fixed in the input
// domain, which grew to ≈ 1 : 22 at full drive — near half-wave rectification
// plus a DC step on every pick attack.)
const EARTH_BIAS = 0.3;
const EARTH_OFF = Math.tanh(EARTH_BIAS);
const earthFn = (u) => Math.tanh(u + EARTH_BIAS) - EARTH_OFF;
const earthGainFor = (drive) => (1 + drive * 8) * (1 + drive * 12);   // ×1 … ×117 (+41 dB)
// Metal: two cascaded symmetric clippers. Total small-signal gain runs
// +12 dB (drive 0: edge-of-breakup crunch that cleans up with touch) to
// +55 dB (full: the saturation wall). (It used to run +42 … +100 dB, so the
// knob only changed how loud the noise floor was — the note was a square at
// every setting.)
const metalGainsFor = (drive) => [Math.pow(10, (8 + 25 * drive) / 20), Math.pow(10, (4 + 18 * drive) / 20)];
const DRIVE_TANH_CURVE = (fn) => {
  const n = 4096, c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = fn(((i / (n - 1)) * 2 - 1) * DRIVE_SPAN);
  return c;
};
const EARTH_CURVE = DRIVE_TANH_CURVE(earthFn);
const METAL_CURVE = DRIVE_TANH_CURVE(Math.tanh);

// ── Comp auto-makeup ──────────────────────────────────────────────────────
// Chromium's DynamicsCompressor applies makeup gain on its own:
// (1 / curve(0 dBFS)) ^ 0.6, where `curve` is its static compression curve
// (linear below threshold, an exponential soft knee, then the ratio line).
// It isn't exposed or defeatable, so this reproduces that curve to cancel it
// — leaving `comp.makeup` as the only makeup in the stage.
function compAutoMakeup(thresholdDb, kneeDb, ratio) {
  const lin = (db) => Math.pow(10, db / 20), toDb = (v) => 20 * Math.log10(Math.max(v, 1e-9));
  const linThr = lin(thresholdDb), kneeEndDb = thresholdDb + kneeDb, kneeEnd = lin(kneeEndDb);
  const knee = (x, k) => (x < linThr ? x : linThr + (1 - Math.exp(-k * (x - linThr))) / k);
  const slopeAt = (x, k) => {
    if (x < linThr) return 1;
    const x2 = x * 1.001;
    return (toDb(knee(x2, k)) - toDb(knee(x, k))) / (toDb(x2) - toDb(x));
  };
  const want = 1 / Math.max(1, ratio);
  let lo = 0.1, hi = 10000, k = 5;
  for (let i = 0; i < 15; i++) {
    if (slopeAt(kneeEnd, k) < want) hi = k; else lo = k;
    k = Math.sqrt(lo * hi);
  }
  const yKneeEndDb = toDb(knee(kneeEnd, k));
  const full = 1 < kneeEnd ? knee(1, k) : lin(yKneeEndDb + want * (0 - kneeEndDb));
  return Math.pow(1 / full, 0.6);
}
// Mid push output trim — the clipped leg is far hotter than the clean one at
// any drive, so `level` at noon is pulled back to ~unity (see the measurement
// note in docs/audio-engine.md; tune by ear like the drives).
const BOOST_MID_TRIM = 0.5;

// ── Latency bookkeeping ───────────────────────────────────────────────────
// Two node types in this chain add REAL signal delay (group delay / lookahead),
// and both used to sit in the path even when bypassed. They're now taken out of
// the path when off (oversample dropped / comp hard-bypassed), so a clean rig
// only pays the browser's capture+render+output floor. These constants estimate
// what each stage adds when ON, for the UI latency readout + enable-time notes.
//
// - Oversampled WaveShaper: the 4x anti-alias resamplers are FIR filters with
//   ~192 frames of combined group delay in Chromium (two cascaded 2x stages,
//   ~half a 128-tap kernel per direction per stage). ~4 ms at 48 kHz.
// - DynamicsCompressor: Chromium runs a fixed ~6 ms lookahead pre-delay, even
//   when "transparent" (ratio 1 / threshold 0) — hence the hard bypass below.
const OS4X_LATENCY_FRAMES = 192;
const OS2X_LATENCY_FRAMES = 96;    // one 2x stage — half the 4x pair
const COMP_LOOKAHEAD_SEC  = 0.006;

/** Estimated added latency (seconds) for one strip stage when enabled. */
export function stageLatencySeconds(stage, sampleRate = 48000) {
  switch (stage) {
    case 'earth': return OS4X_LATENCY_FRAMES / sampleRate;        // 1 shaper
    case 'metal': return (2 * OS4X_LATENCY_FRAMES) / sampleRate;  // 2 cascaded shapers
    case 'comp':  return COMP_LOOKAHEAD_SEC;
    // Boost pedals: one 2x-oversampled shaper each (only while on).
    case 'boostMid': case 'boostBloom': case 'boostEp': case 'boostSat':
      return OS2X_LATENCY_FRAMES / sampleRate;
    default:      return 0;
  }
}

// Identity shaper curve (pass-through) — used when drive is off.
const IDENTITY_CURVE = (() => {
  const n = 2048, c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = (i / (n - 1)) * 2 - 1;
  return c;
})();

// ── Noise gate curves ─────────────────────────────────────────────────────
// The gate is the vocoder's carrier-gate topology ported to the rig: a
// sidechain envelope (rectify + LPF on the CLEAN strip input) runs through a
// WaveShaper whose transfer curve maps level → 0..1, and that signal drives
// the gate VCA's gain AudioParam directly. Detection must be pre-drive: after
// two cascaded clippers, hiss and signal sit at nearly the same level, so a
// post-distortion detector can't tell them apart — which is exactly why all
// three gates key off the same clean input rather than their own local signal.
const GATE_RECT_CURVE = (() => {   // |x| — full-wave rectifier for the envelope
  const n = 1025, c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = Math.abs((i / (n - 1)) * 2 - 1);
  return c;
})();
const GATE_OPEN_CURVE = new Float32Array([1, 1]);   // bypass: VCA pinned at unity
// Envelope level → gain, soft-knee smoothstep (an expander, not a chattery
// hard gate). `t` is the knob (0..1); thresh is squared for fine resolution
// down where noise floors live. 4097 points ≈ .0005 input steps — enough to
// keep the knee smooth even at low thresholds.
function makeGateCurve(t, len = 4097) {
  const c = new Float32Array(len);
  if (t <= 0) { c.fill(1); return c; }
  const thresh = t * t * 0.3;
  const knee = Math.max(0.004, thresh * 0.75);
  const lo = thresh - knee, hi = thresh + knee;
  for (let i = 0; i < len; i++) {
    const x = (i / (len - 1)) * 2 - 1;   // input domain −1..1; envelope is ≥0
    if      (x <= lo) c[i] = 0;
    else if (x >= hi) c[i] = 1;
    else { const u = (x - lo) / (hi - lo); c[i] = u * u * (3 - 2 * u); } // smoothstep
  }
  return c;
}

// One noise-gate instance: an envelope chain (LPF → threshold curve →
// smoother) driving a VCA's gain param. `keyRect` is the SHARED rectified
// sidechain — the detector has to be pre-drive (see above), so every gate
// listens to the same clean input and differs only in its own threshold and
// release. The post-shaper smoother turns curve swaps (toggle / threshold
// drags) into ~10 ms fades instead of steps. All native biquads/gains — zero
// added latency on the signal path.
function makeGate(ctx, keyRect) {
  const vca = ctx.createGain(); vca.gain.value = 0;   // control signal supplies the gain
  const lpf = ctx.createBiquadFilter();
  lpf.type = 'lowpass'; lpf.frequency.value = 17; lpf.Q.value = 0.707;
  const shaper = ctx.createWaveShaper(); shaper.curve = GATE_OPEN_CURVE;
  const smooth = ctx.createBiquadFilter();
  smooth.type = 'lowpass'; smooth.frequency.value = 30; smooth.Q.value = 0.707;
  keyRect.connect(lpf);
  lpf.connect(shaper);
  shaper.connect(smooth);
  smooth.connect(vca.gain);
  // Curve cache — knob drags re-run apply per tick; only rebuild the 4097-float
  // curve when the threshold actually changed. −1 means the open (bypass)
  // curve is loaded.
  let curveThresh = -1;
  /** `d` is the stage state; `active` lets a per-pedal gate follow its pedal. */
  function apply(d, active = d.on) {
    // Release knob → envelope LPF corner, 30 Hz (snappy) down to 6 Hz (slow
    // swells). One symmetric filter smooths attack and release alike — the
    // slow end trades a softened pick attack for chatter-free decays.
    lpf.frequency.setTargetAtTime(
      30 * Math.pow(0.2, clamp(d.release, 0, 1)), ctx.currentTime, 0.02);
    if (!active) {
      if (curveThresh !== -1) { shaper.curve = GATE_OPEN_CURVE; curveThresh = -1; }
      return;
    }
    const t = clamp(d.thresh, 0, 1);
    if (t !== curveThresh) { shaper.curve = makeGateCurve(t); curveThresh = t; }
  }
  return { vca, apply, nodes: [vca, lpf, shaper, smooth] };
}

// Soft-clip (tanh) curve, normalised so the peak stays ~unity. `amount` 0..1.
function makeDriveCurve(amount) {
  const n = 2048, c = new Float32Array(n);
  const drive = 1 + clamp(amount, 0, 1) * 24;
  const norm = Math.tanh(drive) || 1;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(x * drive) / norm;
  }
  return c;
}

// ── Solo boost curves ─────────────────────────────────────────────────────
// A WaveShaper clamps its input to [-1, 1], and a clean boost has to pass up to
// +20 dB without hard-clipping at 0 dBFS. So the boost shapers run in a scaled
// domain: the curve spans ±BOOST_HEADROOM of real signal (pre-gain ÷H, curve
// f(xH)/H, post-gain ×H), which keeps the transfer exactly f(x) up to +12 dB
// over full scale. Each f has unity small-signal slope, so a quiet note passes
// at the voice's gain and only the peaks round off.
const BOOST_HEADROOM = 4;
function makeScaledCurve(fn, n = 4096) {
  const c = new Float32Array(n), H = BOOST_HEADROOM;
  for (let i = 0; i < n; i++) c[i] = fn(((i / (n - 1)) * 2 - 1) * H) / H;
  return c;
}
// Biased tanh with unity slope at 0 and no DC at rest: the bias makes the two
// half-waves round off at different levels (even harmonics — the JFET /
// single-transistor character). `k` sets how early the knee comes.
function asymTanh(k, b) {
  const off = Math.tanh(k * b);
  const slope = k * (1 - off * off);
  return (x) => (Math.tanh(k * (x + b)) - off) / slope;
}
// EP: a JFET with lots of headroom — linear until well past full scale.
const BOOST_EP_CURVE    = makeScaledCurve(asymTanh(0.55, 0.15));
// Bloom: a silicon transistor stage that rounds off sooner and more lopsided.
const BOOST_BLOOM_CURVE = makeScaledCurve(asymTanh(0.9, 0.25));
// Mid push: symmetric diode clipping (TS clipping diodes in the feedback loop).
const BOOST_MID_CURVE   = makeScaledCurve((x) => Math.tanh(x));
// Identity in the scaled domain — exact pass-through up to ±H. The PARALLEL
// voices (mid's clean leg, sat's dry leg) run their clean side through one of
// these at the same oversampling as the clipped side, so both legs carry the
// browser's resampler delay and sum in phase. Without it the ~2 ms of 2x
// group delay on the clipped leg comb-filters against the clean one (measured:
// a 220 Hz note dropped ~6 dB). Matching by construction, not by a delay
// constant, keeps it right in every browser's resampler.
const BOOST_LINEAR_CURVE = makeScaledCurve((x) => x, 2);
// Reaper-style saturation: y = (1+k)x / (1+k|x|), k = 2a/(1-a). Normalised to
// unity small-signal slope (÷(1+k)) so `amount` changes the knee, not the
// level; the output makeup in applyBoost puts a little of the level back.
function makeSatCurve(amount) {
  const a = clamp(amount, 0, 1) * 0.95;
  const k = (2 * a) / (1 - a);
  return makeScaledCurve((x) => x / (1 + k * Math.abs(x)), 2048);
}

function deepMerge(base, over) {
  const out = {};
  for (const k of Object.keys(base)) {
    out[k] = (over && typeof over[k] === 'object' && over[k])
      ? { ...base[k], ...over[k] }
      : { ...base[k] };
  }
  return out;
}

export function createRigStrip(ctx, cfg, opts = {}) {
  const state = deepMerge(STRIP_DEFAULTS, cfg);
  // deepMerge is shallow per-stage — re-materialize the peq band array so the
  // strip never aliases (or mutates) STRIP_DEFAULTS or the caller's config.
  state.peq.bands = sanitizePeqBands(state.peq.bands);

  const input  = ctx.createGain();
  const output = ctx.createGain();
  // Input trim — first node after the input; the gate sidechain taps it.
  const inTrim = ctx.createGain();

  // HPF — post-cab: attenuates cab woof / low buildup before the time fx.
  const hpf = ctx.createBiquadFilter();
  hpf.type = 'highpass'; hpf.Q.value = 0.707;

  // Noise gates — one shared sidechain detector feeding three independent
  // gates. The detector keys off the CLEAN strip input: key HPF (drops
  // rumble/hum that would false-open it) → full-wave rectifier. Each gate then
  // owns its envelope LPF + threshold curve, so their settings are genuinely
  // separate (see the makeGate note and the per-stage defaults).
  const gateKeyHpf = ctx.createBiquadFilter();
  gateKeyHpf.type = 'highpass'; gateKeyHpf.frequency.value = 90; gateKeyHpf.Q.value = 0.707;
  const gateRect = ctx.createWaveShaper(); gateRect.curve = GATE_RECT_CURVE;

  // Strip gate — a VCA between the HPF and the time fx, so it silences every
  // upstream hiss source (comp, earth, metal, amp-capture idle noise) but a
  // closing gate never chops delay/reverb tails.
  const stripGate = makeGate(ctx, gateRect);
  // Per-pedal gates — a VCA immediately after each drive's output, killing
  // that pedal's hiss at the source. Earth's also stops Metal re-amplifying
  // Earth's noise floor by up to +24 dB. Nothing downstream of them holds a
  // tail (the time fx are post-cab), so a closing pedal gate can't chop one.
  const earthGate = makeGate(ctx, gateRect);
  const metalGate = makeGate(ctx, gateRect);

  // Earth Drive — single waveshaper (asymmetric JFET curve) + tone LPF + level.
  // Oversampling is set per-state in applyEarth/applyMetal: '4x' only while the
  // drive is ON. The 4x resamplers add ~4 ms of real group delay per shaper, so
  // a bypassed drive must not keep them in the path (bypass keeps the identity
  // curve, which needs no anti-aliasing anyway).
  const earthPre   = ctx.createGain();
  const earthShaper = ctx.createWaveShaper();
  // DC block straight after the shaper (a real pedal is AC-coupled between
  // stages): the asymmetric clip's signal-dependent offset otherwise rides
  // into Metal, the boosts and the amp as a subsonic lurch on every attack.
  // 25 Hz while Earth is on, parked at 2 Hz (inaudible) when it's off.
  const earthDc = ctx.createBiquadFilter(); earthDc.type = 'highpass'; earthDc.Q.value = 0.707; earthDc.frequency.value = 2;
  const earthTone  = ctx.createBiquadFilter(); earthTone.type = 'lowpass'; earthTone.Q.value = 0.707;
  const earthPost  = ctx.createGain();

  // Metal Zone — cascaded waveshapers (hard symmetric clip) + 3-band parametric
  // EQ (the MT-2's active EQ with sweepable mid) + level.
  // Pre-clip low cut: full-range bass into a hard clipper is what makes
  // low strings flub and intermodulate. 110 Hz, gentle (Q 0.5), only while
  // Metal is on (parked at 2 Hz otherwise); the post-clip `low` shelf puts
  // weight back AFTER the distortion, where it stays tight.
  const metalHp = ctx.createBiquadFilter(); metalHp.type = 'highpass'; metalHp.Q.value = 0.5; metalHp.frequency.value = 2;
  const metalPre    = ctx.createGain();
  const metalShaper1 = ctx.createWaveShaper();
  const metalStage  = ctx.createGain();
  const metalShaper2 = ctx.createWaveShaper();
  const mLow  = ctx.createBiquadFilter(); mLow.type = 'lowshelf';  mLow.frequency.value = 100;
  const mMid  = ctx.createBiquadFilter(); mMid.type = 'peaking';   mMid.frequency.value = 600; mMid.Q.value = 0.7;
  const mHigh = ctx.createBiquadFilter(); mHigh.type = 'highshelf'; mHigh.frequency.value = 3500;
  const metalPost   = ctx.createGain();

  // Solo boost — four stacked voices (mid → bloom → ep → sat) between the
  // drive block and the spring/amp. Every voice bypasses to neutral (unity
  // gains, flat filters, curve = null, oversample 'none'), so toggling a voice
  // or the solo switch never re-wires the graph and a bypassed voice adds no
  // latency. See STRIP_DEFAULTS for the voicing of each.
  // Mid push: in → [clean leg] + [HPF 720 → pre → diode clip → drive leg] → tone LPF → post
  const midIn    = ctx.createGain();
  const midClean = ctx.createGain();
  // Latency-matching clean leg (see BOOST_LINEAR_CURVE): fixed ÷H into the
  // scaled-domain shaper, ×H back out in midClean — unity whether the shaper
  // holds the linear curve (live) or none (bypass).
  const midCleanPre = ctx.createGain(); midCleanPre.gain.value = 1 / BOOST_HEADROOM;
  const midCleanShaper = ctx.createWaveShaper();
  // FIRST-order 720 Hz high-pass (the TS's 4.7k/0.047µF leg), as an IIR —
  // a 2nd-order biquad's ~180° phase below the corner made the clipped leg
  // cancel the clean one on low notes; a 1st-order leg sits at ≤90° and sums.
  const midHp = (() => {
    const K = Math.tan(Math.PI * 720 / ctx.sampleRate), n = 1 / (1 + K);
    return ctx.createIIRFilter([n, -n], [1, (K - 1) / (K + 1)]);
  })();
  const midPre   = ctx.createGain();
  const midShaper = ctx.createWaveShaper();
  const midDrv   = ctx.createGain();
  const midSum   = ctx.createGain();
  const midTone  = ctx.createBiquadFilter(); midTone.type = 'lowpass'; midTone.Q.value = 0.6;
  const midPost  = ctx.createGain();
  // Bloom: HPF (low tighten) → body peak → pre → transistor knee → post → top LPF
  const bloomHp   = ctx.createBiquadFilter(); bloomHp.type = 'highpass'; bloomHp.Q.value = 0.6;
  const bloomBody = ctx.createBiquadFilter(); bloomBody.type = 'peaking'; bloomBody.frequency.value = 650; bloomBody.Q.value = 0.8;
  const bloomPre  = ctx.createGain();
  const bloomShaper = ctx.createWaveShaper();
  const bloomPost = ctx.createGain();
  const bloomLp   = ctx.createBiquadFilter(); bloomLp.type = 'lowpass'; bloomLp.Q.value = 0.5;
  // EP: bass shelf → bright shelf → pre → JFET knee → post
  const epLow   = ctx.createBiquadFilter(); epLow.type = 'lowshelf';  epLow.frequency.value = 120;
  const epHigh  = ctx.createBiquadFilter(); epHigh.type = 'highshelf'; epHigh.frequency.value = 3000;
  const epPre   = ctx.createGain();
  const epShaper = ctx.createWaveShaper();
  const epPost  = ctx.createGain();
  // Unity except for the few ms around a pedal on/off swap (see stompSwap).
  const stompDuck = ctx.createGain();
  // Sat: in → [dry] + [pre → soft knee → wet] → level
  const satIn   = ctx.createGain();
  const satDry  = ctx.createGain();
  const satDryPre = ctx.createGain(); satDryPre.gain.value = 1 / BOOST_HEADROOM;   // as midCleanPre
  const satDryShaper = ctx.createWaveShaper();
  const satPre  = ctx.createGain();
  const satShaper = ctx.createWaveShaper();
  const satWet  = ctx.createGain();
  const satSum  = ctx.createGain();
  const satPost = ctx.createGain();
  let satCurveAmount = -1;   // rebuild the sat curve only when `amount` moves

  // Compressor — up front (post-geq, pre-drives) as an instrument compressor:
  // evens picking dynamics, brings up low notes / attack into the drives.
  // Unlike the other stages this one HARD-bypasses (rewired out of
  // the path, not set transparent): Chromium's DynamicsCompressor imposes its
  // ~6 ms lookahead pre-delay even at ratio 1 / threshold 0, so "transparent"
  // still costs monitoring latency. `compIn` is the routing point — it feeds
  // either comp or earthPre directly — and its gain doubles as the click-masking
  // dip around the rewire (see routeComp).
  const compIn = ctx.createGain();
  const comp = ctx.createDynamicsCompressor();
  const compMakeup = ctx.createGain();   // explicit makeup ÷ the node's hidden auto-makeup
  // Virtual volume pedal (post-drives, pre-boosts) and the solo lift (dry
  // level just ahead of the time fx).
  const volGain  = ctx.createGain();
  const soloLift = ctx.createGain();

  // EQ: low shelf · mid peak · high shelf — BETWEEN amp and cab, an FX-loop
  // tone stack on the amp'd signal. The "hi" shelf corners at 3.2 kHz, the
  // presence/treble band where guitar + pedal-steel brightness lives.
  const eqLow  = ctx.createBiquadFilter(); eqLow.type  = 'lowshelf';  eqLow.frequency.value  = 180;
  const eqMid  = ctx.createBiquadFilter(); eqMid.type  = 'peaking';   eqMid.frequency.value  = 1000; eqMid.Q.value = 0.9;
  const eqHigh = ctx.createBiquadFilter(); eqHigh.type = 'highshelf'; eqHigh.frequency.value = 3200;

  // Graphic EQ (geq): 7 fixed peaking bands + level — the FRONT of the chain,
  // shaping the raw instrument before comp and drives. Parametric EQ (peq):
  // 8 configurable bands — the OUTPUT end, after the time fx. Both live
  // permanently in the series chain — biquads are native and effectively
  // free — and bypass to bit-transparent neutral (peaking @ gain 0), so
  // toggling never re-wires the graph. IIR biquads are causal: neither stage
  // adds ANY latency, on or off.
  const geqFilters = GEQ_FREQS.map((f) => {
    const n = ctx.createBiquadFilter();
    n.type = 'peaking'; n.frequency.value = f; n.Q.value = GEQ_Q; n.gain.value = 0;
    return n;
  });
  const geqLevel = ctx.createGain();

  // Octave pedal — one AudioWorkletNode carrying dry + octave voices (it mixes
  // internally, and passes bit-exact when bypassed, so a toggle never rewires
  // the graph). Same render quantum as the rest of the chain: the dry path adds
  // no latency; only the octave voices trail, by the filter bank's rise time.
  // If the worklet isn't available the GEQ feeds the comp fork directly.
  let octave = null;
  try {
    octave = new AudioWorkletNode(ctx, 'octave', {
      numberOfInputs: 1, numberOfOutputs: 1,
      channelCountMode: 'explicit', channelCount: 1, outputChannelCount: [1],
      processorOptions: { ...state.octave },   // live from the first quantum
    });
  } catch { octave = null; }
  const peqFilters = [];
  for (let i = 0; i < PEQ_BAND_COUNT; i++) {
    const n = ctx.createBiquadFilter();
    n.type = 'peaking'; n.gain.value = 0;
    peqFilters.push(n);
  }
  // Spectrum taps for the peq editor: pre = the signal entering the peq (the
  // full post-reverb wet mix), post = the signal leaving it (what actually
  // reaches pan → out). Analysers are pure sinks — the FFT only runs when the
  // editor actually reads them, so they're free while the panel is closed.
  const peqPreTap  = ctx.createAnalyser();
  const peqPostTap = ctx.createAnalyser();
  for (const a of [peqPreTap, peqPostTap]) {
    a.fftSize = 8192;                 // ~5.9 Hz/bin at 48 kHz — enough for the low octaves
    a.smoothingTimeConstant = 0.8;    // ReaEQ-ish easing on the display
  }

  // Spring tank — a dry + wet insert in front of the amp. Wet path: dwell gain
  // → soft clip (the driver tube) → mono convolver (synthesized two-spring IR)
  // → tone LPF → return level. The dry leg stays unity, so bypass is exactly
  // the input, and the convolver's direct head means the DRY path gains no
  // latency (the wet path's own oversampling only pre-delays the wash).
  const springIn    = ctx.createGain();
  const springDry   = ctx.createGain();
  const springDwell = ctx.createGain();
  const springDrive = ctx.createWaveShaper();
  const springConv  = ctx.createConvolver();
  springConv.channelCount = 1; springConv.channelCountMode = 'explicit';   // the pan is mono
  const springTone  = ctx.createBiquadFilter(); springTone.type = 'lowpass'; springTone.Q.value = 0.6;
  const springWet   = ctx.createGain();
  const springSum   = ctx.createGain();

  // Neural amp — LSTM capture inference in an AudioWorklet, as a dry/wet insert
  // after the drives (transparent until a model is loaded; never blocks the
  // graph if the worklet isn't available). amp → eq → cab is the natural order.
  const ampIn  = ctx.createGain();
  const ampDrive = ctx.createGain();   // input drive INTO the model — how hard you
                                       // hit the (nonlinear) capture, like a real
                                       // amp's gain knob; output `level` is makeup.
  const ampDry = ctx.createGain();
  const ampWet = ctx.createGain();
  const ampSum = ctx.createGain();
  let neural = null, ampLoaded = false;
  // Model-input tap: what actually reaches the capture, after `gain` × cal.
  // Captures are trained on signals up to 0 dBFS, so past that the model is
  // extrapolating — the UI shows this peak so stacked boosts can't push it
  // there invisibly. A pure sink; costs nothing until read.
  const ampInTap = ctx.createAnalyser(); ampInTap.fftSize = 2048;
  const ampInBuf = new Float32Array(ampInTap.fftSize);
  let ampNormTrim = 1;                 // linear gain from the loaded capture's
                                       // declared loudness; 1 when it declares none
  let ampInputDbu = null;              // the capture's declared input level (dBu
                                       // at 0 dBFS); null when it declares none
  let interfaceDbu = Number.isFinite(opts.interfaceDbu) ? opts.interfaceDbu : CAL_DEFAULT_INTERFACE_DBU;
  try {
    neural = new AudioWorkletNode(ctx, 'neural-amp', {
      numberOfInputs: 1, numberOfOutputs: 1,
      channelCountMode: 'explicit', channelCount: 1, outputChannelCount: [1],
    });
  } catch { neural = null; }

  // Cab / IR loader — convolution insert after amp + tone-stack eq (dry/wet so
  // bypass = dry, and it's transparent until an IR is loaded). Sits before the
  // time fx so delay / reverb sit on the cab'd tone.
  const cabIn  = ctx.createGain();
  const cabConv = ctx.createConvolver();
  const cabDry = ctx.createGain();
  const cabWet = ctx.createGain();
  const cabSum = ctx.createGain();
  let cabBuf = null;

  // Time fx — two SERIES inserts (each dry + wet, wet gain = mix), delay first:
  // the delay's output (dry + repeats) feeds the reverb, so echoes get
  // reverberated too — repeats and dry share the same room, like a pedalboard.

  // Stereo ping-pong delay insert: in → delayL → [L], delayL → delayR → [R],
  // delayR → feedback → delayL; merged wet sums with the dry pass-through.
  const delayIn   = ctx.createGain();
  const delaySend = ctx.createGain();   // mix lives on the SEND, so repeats already in the line ring out
  const delayDry  = ctx.createGain();
  const delaySum  = ctx.createGain();
  const delayL    = ctx.createDelay(5.0);
  const delayR    = ctx.createDelay(5.0);
  const delayFb   = ctx.createGain();
  const merger    = ctx.createChannelMerger(2);
  const delayWet  = ctx.createGain();

  // Convolution reverb insert (generated decaying-noise IR).
  const reverbIn  = ctx.createGain();
  const reverbDry = ctx.createGain();
  const reverbSum = ctx.createGain();
  const convolver  = ctx.createConvolver();
  const reverbWet  = ctx.createGain();

  // Pan
  const panner = ctx.createStereoPanner();

  // ── wire the graph ──
  // Front-of-chain graphic EQ: input → 7 peaking bands → level trim.
  input.connect(inTrim);
  let geqTail = inTrim;
  for (const n of geqFilters) { geqTail.connect(n); geqTail = n; }
  geqTail.connect(geqLevel);
  // Octave: geqLevel → octave → compIn (or straight through without the worklet).
  if (octave) { geqLevel.connect(octave); octave.connect(compIn); }
  else geqLevel.connect(compIn);
  // Comp fork: compIn → (comp | direct) → earthPre; routeComp() owns the fork.
  comp.connect(compMakeup); compMakeup.connect(earthPre);
  // Earth stage: earthPre → shaper → DC block → tone LPF → earthPost
  earthPre.connect(earthShaper);
  earthShaper.connect(earthDc);
  earthDc.connect(earthTone);
  earthTone.connect(earthPost);
  // Earth's gate VCA sits between the two drives, so Metal's pre-gain never
  // sees Earth's hiss.
  earthPost.connect(earthGate.vca);
  // Metal stage: earth gate → metalPre → shaper1 → stage gain → shaper2 → 3-band EQ → metalPost
  earthGate.vca.connect(metalHp);
  metalHp.connect(metalPre);
  metalPre.connect(metalShaper1);
  metalShaper1.connect(metalStage);
  metalStage.connect(metalShaper2);
  metalShaper2.connect(mLow);
  mLow.connect(mMid);
  mMid.connect(mHigh);
  mHigh.connect(metalPost);
  // Metal's gate VCA closes out the drive block, then the spring tank feeds
  // the amp — the drives hit the spring (as on a real board into a Twin).
  metalPost.connect(metalGate.vca);
  // Volume pedal, then the boost block: metal gate → vol → sat → mid → bloom → ep → spring.
  metalGate.vca.connect(volGain);
  volGain.connect(satIn);
  satIn.connect(satDryPre); satDryPre.connect(satDryShaper); satDryShaper.connect(satDry); satDry.connect(satSum);
  satIn.connect(satPre); satPre.connect(satShaper); satShaper.connect(satWet); satWet.connect(satSum);
  satSum.connect(satPost);
  satPost.connect(midIn);
  midIn.connect(midCleanPre); midCleanPre.connect(midCleanShaper); midCleanShaper.connect(midClean); midClean.connect(midSum);
  midIn.connect(midHp); midHp.connect(midPre); midPre.connect(midShaper);
  midShaper.connect(midDrv); midDrv.connect(midSum);
  midSum.connect(midTone); midTone.connect(midPost);
  midPost.connect(bloomHp); bloomHp.connect(bloomBody); bloomBody.connect(bloomPre);
  bloomPre.connect(bloomShaper); bloomShaper.connect(bloomPost); bloomPost.connect(bloomLp);
  bloomLp.connect(epLow); epLow.connect(epHigh); epHigh.connect(epPre);
  epPre.connect(epShaper); epShaper.connect(epPost);
  // After the last drive/boost shaper, before the spring, amp and time fx — so
  // a swap is covered while reverb and delay tails ring straight through it.
  epPost.connect(stompDuck); stompDuck.connect(springIn);
  springIn.connect(springDry); springDry.connect(springSum);
  springIn.connect(springDwell);
  springDwell.connect(springDrive);
  springDrive.connect(springConv);
  springConv.connect(springTone);
  springTone.connect(springWet);
  springWet.connect(springSum);
  springSum.connect(ampIn);
  ampIn.connect(ampDry); ampDry.connect(ampSum);
  // Drive only feeds the wet (model) path — the dry blend stays unity so `mix`
  // crossfades cleanly and bypass is exactly the input.
  if (neural) { ampIn.connect(ampDrive); ampDrive.connect(ampInTap); ampDrive.connect(neural); neural.connect(ampWet); ampWet.connect(ampSum); }
  // Tone-stack EQ between amp and cab.
  ampSum.connect(eqLow);
  eqLow.connect(eqMid);
  eqMid.connect(eqHigh);
  eqHigh.connect(cabIn);
  cabIn.connect(cabDry); cabDry.connect(cabSum);
  cabIn.connect(cabConv); cabConv.connect(cabWet); cabWet.connect(cabSum);
  // Post-cab HPF → strip gate VCA → time fx in series: delay insert, then
  // reverb insert. The shared gate sidechain (clean input → key HPF → rectify)
  // fans out to all three gates' envelope chains, wired in makeGate. It's
  // always connected; a gate toggles by curve swap (GATE_OPEN_CURVE pins its
  // VCA at unity), so bypass never re-wires the graph.
  cabSum.connect(hpf);
  hpf.connect(stripGate.vca);
  stripGate.vca.connect(soloLift);
  soloLift.connect(delayIn);
  inTrim.connect(gateKeyHpf);
  gateKeyHpf.connect(gateRect);
  delayIn.connect(delayDry); delayDry.connect(delaySum);
  delayIn.connect(delaySend); delaySend.connect(delayL);
  delayL.connect(merger, 0, 0);
  delayL.connect(delayR);
  delayR.connect(merger, 0, 1);
  delayR.connect(delayFb);
  delayFb.connect(delayL);
  merger.connect(delayWet);
  delayWet.connect(delaySum);

  delaySum.connect(reverbIn);
  reverbIn.connect(reverbDry); reverbDry.connect(reverbSum);
  reverbIn.connect(convolver);
  convolver.connect(reverbWet);
  reverbWet.connect(reverbSum);

  // Output surgical EQ: reverbSum → 8 parametric bands → pan → out.
  let peqTail = reverbSum;
  for (const n of peqFilters) { peqTail.connect(n); peqTail = n; }
  peqTail.connect(panner);
  reverbSum.connect(peqPreTap);   // spectrum taps (sinks) for the peq editor
  peqTail.connect(peqPostTap);

  panner.connect(output);

  // A worklet processor that throws is dead for good: its node outputs silence
  // from then on. The octave sits IN SERIES with the whole rig, and at mix 1
  // the amp's wet path is the whole signal — so either one dying muted the
  // guitar mid-song with nothing to say why. Route around it instead.
  if (octave) {
    const dead = octave;
    dead.onprocessorerror = () => {
      console.error('[rig] octave processor crashed — pedal bypassed, signal routed around it');
      try { geqLevel.disconnect(dead); } catch {}
      try { dead.disconnect(); } catch {}
      try { geqLevel.connect(compIn); } catch {}
      if (octave === dead) octave = null;
      try { opts.onFault?.('octave', 'octave pedal crashed — bypassed'); } catch {}
    };
  }
  if (neural) {
    const dead = neural;
    dead.onprocessorerror = () => {
      console.error('[rig] amp processor crashed — amp bypassed, dry path restored');
      try { dead.disconnect(); } catch {}
      if (neural === dead) neural = null;
      const ack = ampAck; ampAck = null;
      try { ack?.reject(new Error('the amp processor crashed')); } catch {}
      ampLoaded = false;
      applyAmp();   // not active → dry at unity, wet to zero
      try { opts.onFault?.('amp', 'amp model crashed — bypassed, reload the capture'); } catch {}
    };
  }

  delayDry.gain.value = 1;
  reverbDry.gain.value = 1;
  springDry.gain.value = 1;

  // ── Reverb IR: decaying noise, cached and debounced like the spring tank ──
  // It used to be regenerated — up to 8 s of stereo noise, on the main thread —
  // on EVERY tick of the decay knob, and swapped in at once: a drag was a
  // string of main-thread stalls, each one cutting the ringing tail, and since
  // the noise was random every tick also changed the reverb's character. Now a
  // decay value always maps to the same tail (seeded noise), recent ones are
  // cached, and a fresh build waits for the knob to settle.
  const irCache = new Map();   // decay (0.05 s steps) -> AudioBuffer
  let irDecay = -1, irTimer = 0, irIdleTimer = 0;
  function irBufferFor(d) {
    let ir = irCache.get(d);
    if (ir) return ir;
    const sr = ctx.sampleRate;
    const len = Math.max(1, Math.floor(sr * d));
    ir = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      // mulberry32 — a different fixed seed per channel keeps the tail wide.
      let a = (0x9e3779b9 ^ (ch * 0x85ebca6b)) >>> 0;
      for (let i = 0; i < len; i++) {
        a = (a + 0x6d2b79f5) >>> 0;
        let r = Math.imul(a ^ (a >>> 15), 1 | a);
        r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
        const noise = ((r ^ (r >>> 14)) >>> 0) / 2147483648 - 1;
        const t = i / len;
        data[i] = noise * Math.pow(1 - t, 2.6);
      }
    }
    irCache.set(d, ir);
    if (irCache.size > 6) irCache.delete(irCache.keys().next().value);
    return ir;
  }
  function buildIR(decay) {
    const d = Math.round(clamp(decay, 0.1, 8) * 20) / 20;
    if (d === irDecay) return;
    clearTimeout(irTimer);
    const swap = () => {
      irDecay = d;
      try { convolver.buffer = irBufferFor(d); } catch {}
    };
    // An empty convolver (first engage) or a cached tail goes straight in; a
    // fresh build during a knob drag waits for the knob to settle.
    if (convolver.buffer == null || irCache.has(d)) swap();
    else irTimer = setTimeout(swap, 150);
  }

  // Spring IR — synthesized (spring-reverb.js), ~0.1–0.2 s of main-thread
  // math per build, so decay drags are debounced and recent tanks are cached
  // (decay steps by 0.1 s, so a knob sweep revisits the same few buffers).
  // The audio thread never waits: the old tank keeps ringing until the new
  // one is swapped in.
  const springCache = new Map();   // decay (0.1 s steps) -> AudioBuffer
  let springDecay = -1, springTimer = 0, springIdleTimer = 0;
  function springBufferFor(d) {
    let buf = springCache.get(d);
    if (!buf) {
      const data = buildSpringIR(ctx.sampleRate, d);
      buf = ctx.createBuffer(1, data.length, ctx.sampleRate);
      buf.getChannelData(0).set(data);
      springCache.set(d, buf);
      if (springCache.size > 6) springCache.delete(springCache.keys().next().value);
    }
    return buf;
  }
  function buildSpring(decay) {
    const d = Math.round(clamp(decay, SPRING_DECAY_MIN, SPRING_DECAY_MAX) * 10) / 10;
    if (d === springDecay) return;
    clearTimeout(springTimer);
    const swap = () => {
      springDecay = d;
      try { springConv.buffer = springBufferFor(d); } catch {}
    };
    // An empty tank (first engage) or a cached one goes straight in; a fresh
    // build during a knob drag waits for the knob to settle.
    if (springConv.buffer == null || springCache.has(d)) swap();
    else springTimer = setTimeout(swap, 150);
  }
  // Dwell → driver: up to +24 dB into a tanh soft clip (one fixed curve; the
  // dwell gain does the driving), with partial makeup (pre^-0.75) so more dwell
  // is more splash and somewhat more level, as on the real amp — a few dB of
  // return level across the whole knob (≈4 dB measured; the soft clip eats
  // the rest at high dwell) rather than 24.
  // SPRING_RETURN sets the wet level: the ConvolverNode's own normalisation is
  // hot, so this trims it to sit like a Twin's reverb knob. Measured on a
  // sustained −26 dBFS tone in the real graph: default settings (mix 0.3,
  // dwell 0.5, decay 2.5) put the wet ~12 dB under the dry; mix 1 brings it
  // to ~−1.5 dB. Shorter tanks store less energy, so they sit lower.
  const SPRING_RETURN = 0.135;
  springDrive.curve = (() => {
    const n = 2048, c = new Float32Array(n), k = Math.tanh(1.5);
    for (let i = 0; i < n; i++) c[i] = Math.tanh(((i / (n - 1)) * 2 - 1) * 1.5) / k;
    return c;
  })();

  // ── per-stage apply (bypass = neutral) ──
  // Oversample only while a drive is ON (its resamplers add real group delay —
  // see OS4X_LATENCY_FRAMES). Guarded so knob drags (which re-run apply) don't
  // rebuild the resampler kernels on every tick.
  const setOversample = (node, want) => { if (node.oversample !== want) node.oversample = want; };
  function applyHpf() {
    hpf.frequency.setTargetAtTime(state.hpf.on ? clamp(state.hpf.freq, 20, 1000) : 10, ctx.currentTime, 0.01);
  }
  function applyTrim() {
    inTrim.gain.setTargetAtTime(Math.pow(10, clamp(state.trim.gain, -12, 24) / 20), ctx.currentTime, 0.01);
  }
  // An external control SIGNAL can take the pedal over (pedal sense — see
  // looper-audio.js): an audio-rate 0…1 gain fed straight into the VCA's gain
  // param, like the gate sidechains. While one is attached the `level` knob /
  // CC11 are parked (the param's own value sits at 0 and the signal supplies
  // the gain).
  let volControl = null;
  function applyVol() {
    if (volControl) return;
    const v = clamp(state.vol.level, 0, 1);
    volGain.gain.setTargetAtTime(v * v, ctx.currentTime, 0.01);   // squared ≈ audio taper
  }
  function setVolControl(node) {
    if (volControl) { try { volControl.disconnect(volGain.gain); } catch {} }
    volControl = node || null;
    const t = ctx.currentTime;
    volGain.gain.cancelScheduledValues(t);
    if (volControl) { volGain.gain.setValueAtTime(0, t); volControl.connect(volGain.gain); }
    else applyVol();
  }
  // ── Stomp swaps ──
  // Turning a drive or boost on/off swaps its shaper's curve AND its
  // oversampling in one step: the waveform jumps, and the resampler's group
  // delay (2–4 ms) appears or vanishes mid-note. That is a click no gain glide
  // can hide — measured at −10…−19 dBFS on a −12 dBFS tone. So the swap is
  // done the way a digital pedal does it: the dry path dips to silence for a
  // few ms (stompDuck), the swap lands in the gap, and the level comes back.
  // Reverb/delay tails are downstream of the duck and ring through it.
  //
  // The whole dip is scheduled on the audio clock up front, with its own way
  // back to unity, so a stalled main thread can never leave the rig muted: if
  // the swap timer runs late, the level has already returned (and the swap
  // clicks as it used to). When the timer runs on time it pulls the return in
  // to just after the swap, keeping the gap short (~20 ms end to end).
  const DUCK_DOWN = 0.003, DUCK_UP = 0.010, DUCK_SETTLE = 0.004, DUCK_FAILSAFE = 0.060;
  const DUCK_SWAP_MS = 7;
  let built = false;       // false while the strip is being built: apply directly
  let duckFns = null, duckTimer = 0;
  function stompSwap(fn) {
    if (duckFns) { duckFns.push(fn); return; }   // a swap is already in flight: ride its gap
    duckFns = [fn];
    const g = stompDuck.gain, t = ctx.currentTime;
    try {
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(0, t + DUCK_DOWN);
      g.setValueAtTime(0, t + DUCK_FAILSAFE);
      g.linearRampToValueAtTime(1, t + DUCK_FAILSAFE + DUCK_UP);
    } catch {}
    duckTimer = setTimeout(() => {
      const fns = duckFns; duckFns = null; duckTimer = 0;
      for (const f of fns) { try { f(true); } catch (e) { console.warn('[rig] stomp swap failed:', e); } }
      const t2 = ctx.currentTime;
      try {
        g.cancelScheduledValues(t2);
        g.setValueAtTime(g.value, t2);               // 0 on time; partway back if we ran late
        g.setValueAtTime(g.value, t2 + DUCK_SETTLE); // the swap lands on the next render quantum
        g.linearRampToValueAtTime(1, t2 + DUCK_SETTLE + DUCK_UP);
      } catch { try { g.value = 1; } catch {} }
    }, DUCK_SWAP_MS);
  }
  /** Run a stage's apply — inside a duck if it is about to swap `shaper`'s
   *  oversampling (= the stage is being switched on or off). */
  function stomp(shaper, on, overs, applyNow) {
    const swapping = shaper.oversample !== (on ? overs : 'none');
    if (built && swapping) stompSwap(applyNow);
    else applyNow(swapping);
  }
  // Knob moves glide (~10 ms); values set as part of a swap, or while the strip
  // is being built, land at once.
  const put = (param, v, now) => {
    if (now || !built) param.value = v;
    else param.setTargetAtTime(v, ctx.currentTime, 0.01);
  };

  function applyEarth() { stomp(earthShaper, state.earth.on, '4x', applyEarthNow); }
  function applyEarthNow(swapping = false) {
    const d = state.earth, t = ctx.currentTime;
    applyEarthGate();   // the pedal's gate is only live while the pedal is on
    setOversample(earthShaper, d.on ? '4x' : 'none');
    earthDc.frequency.setTargetAtTime(d.on ? 25 : 2, t, 0.01);
    if (!d.on) {
      // curve = null is the spec's true bypass (a curve would clamp a hot
      // input at the edge of its span).
      earthShaper.curve = null;
      put(earthPre.gain, 1, swapping); put(earthPost.gain, 1, swapping);
      put(earthTone.frequency, 20000, swapping);
      return;
    }
    const drive = clamp(d.drive, 0, 1), level = clamp(d.level, 0, 1), tone = clamp(d.tone, 0, 1);
    // Earth Drive — asymmetric JFET soft clip, transparent and touch-dynamic.
    const G = earthGainFor(drive);
    if (earthShaper.curve !== EARTH_CURVE) earthShaper.curve = EARTH_CURVE;
    put(earthPre.gain, G / DRIVE_SPAN, swapping);
    put(earthTone.frequency, 1200 * Math.pow(2, tone * 3.2), swapping);   // ~1.2k..11k
    put(earthPost.gain, (level * 2) / refGain((x) => earthFn(G * x)), swapping);   // unity at the reference level
  }
  function applyMetal() { stomp(metalShaper1, state.metal.on, '4x', applyMetalNow); }
  function applyMetalNow(swapping = false) {
    const d = state.metal, t = ctx.currentTime;
    applyMetalGate();   // ditto — see applyEarth
    setOversample(metalShaper1, d.on ? '4x' : 'none');
    setOversample(metalShaper2, d.on ? '4x' : 'none');
    metalHp.frequency.setTargetAtTime(d.on ? 110 : 2, t, 0.01);
    if (!d.on) {
      metalShaper1.curve = null; metalShaper2.curve = null;
      put(mLow.gain, 0, swapping); put(mMid.gain, 0, swapping); put(mHigh.gain, 0, swapping);
      put(metalPre.gain, 1, swapping); put(metalStage.gain, 1, swapping); put(metalPost.gain, 1, swapping);
      return;
    }
    const drive = clamp(d.drive, 0, 1), level = clamp(d.level, 0, 1);
    // Metal Zone — cascaded clipping + active 3-band EQ with a sweepable
    // parametric mid (the heart of the MT-2's voice).
    const [g1, g2] = metalGainsFor(drive);
    if (metalShaper1.curve !== METAL_CURVE) { metalShaper1.curve = METAL_CURVE; metalShaper2.curve = METAL_CURVE; }
    put(metalPre.gain, g1 / DRIVE_SPAN, swapping);
    put(metalStage.gain, g2 / DRIVE_SPAN, swapping);
    put(mLow.gain, clamp(d.low, -15, 15), swapping);
    put(mMid.frequency, clamp(d.midFreq, 200, 5000), swapping);
    put(mMid.gain, clamp(d.mid, -15, 15), swapping);
    put(mHigh.gain, clamp(d.high, -15, 15), swapping);
    put(metalPost.gain, (level * 2) / refGain((x) => Math.tanh(g2 * Math.tanh(g1 * x))), swapping);   // unity at the reference level
  }
  // Boost pedals. Each is live whenever its own toggle is on (independent of
  // the solo switch). Gains glide (~10 ms) so a stomp doesn't click; the
  // curve + oversample swap happen at the same instant as on the drives.
  const BOOST_TC = 0.01;
  const glide = (param, v) => param.setTargetAtTime(v, ctx.currentTime, BOOST_TC);
  const voiceLive = (id) => !!state[id].on;
  const dbToGain = (db) => Math.pow(10, db / 20);
  function applyBoostMid() { stomp(midShaper, voiceLive('boostMid'), '2x', applyBoostMidNow); }
  function applyBoostMidNow() {
    const d = state.boostMid, live = voiceLive('boostMid'), H = BOOST_HEADROOM;
    setOversample(midShaper, live ? '2x' : 'none');
    setOversample(midCleanShaper, live ? '2x' : 'none');
    if (!live) {
      midShaper.curve = null; midCleanShaper.curve = null;
      glide(midClean.gain, H); glide(midDrv.gain, 0); glide(midPre.gain, 1);
      glide(midTone.frequency, 20000); glide(midPost.gain, 1);
      return;
    }
    const drive = clamp(d.drive, 0, 1);
    midShaper.curve = BOOST_MID_CURVE;
    midCleanShaper.curve = BOOST_LINEAR_CURVE;
    glide(midClean.gain, H);

    glide(midPre.gain, (1 + drive * drive * 60) / H);   // up to ~+36 dB into the diodes
    glide(midDrv.gain, H * 0.5);                        // the clipped leg sits a bit under the clean
    glide(midTone.frequency, 1000 * Math.pow(2, clamp(d.tone, 0, 1) * 2.6));   // ~1k…6k
    glide(midPost.gain, clamp(d.level, 0, 1) * 2 * BOOST_MID_TRIM);
  }
  function applyBoostBloom() { stomp(bloomShaper, voiceLive('boostBloom'), '2x', applyBoostBloomNow); }
  function applyBoostBloomNow() {
    const d = state.boostBloom, live = voiceLive('boostBloom'), H = BOOST_HEADROOM;
    setOversample(bloomShaper, live ? '2x' : 'none');
    if (!live) {
      bloomShaper.curve = null;
      glide(bloomHp.frequency, 10); glide(bloomBody.gain, 0);
      glide(bloomPre.gain, 1); glide(bloomPost.gain, 1); glide(bloomLp.frequency, 20000);
      return;
    }
    bloomShaper.curve = BOOST_BLOOM_CURVE;
    glide(bloomHp.frequency, 90);                                   // low-end tightening
    glide(bloomBody.gain, clamp(d.body, 0, 1) * 6);                 // 0…+6 dB low-mid body
    glide(bloomPre.gain, dbToGain(clamp(d.gain, 0, 1) * 20) / H);   // 0…+20 dB
    glide(bloomPost.gain, H);
    glide(bloomLp.frequency, 9000);                                 // takes the fizz off the top
  }
  function applyBoostEp() { stomp(epShaper, voiceLive('boostEp'), '2x', applyBoostEpNow); }
  function applyBoostEpNow() {
    const d = state.boostEp, live = voiceLive('boostEp'), H = BOOST_HEADROOM;
    setOversample(epShaper, live ? '2x' : 'none');
    if (!live) {
      epShaper.curve = null;
      glide(epLow.gain, 0); glide(epHigh.gain, 0); glide(epPre.gain, 1); glide(epPost.gain, 1);
      return;
    }
    epShaper.curve = BOOST_EP_CURVE;
    glide(epLow.gain, clamp(d.bass, 0, 1) * 6);       // 0…+6 dB @ 120 Hz
    glide(epHigh.gain, clamp(d.bright, 0, 1) * 5);    // 0…+5 dB @ 3 kHz
    glide(epPre.gain, dbToGain(clamp(d.gain, 0, 1) * 20) / H);   // 0…+20 dB
    glide(epPost.gain, H);
  }
  function applyBoostSat() { stomp(satShaper, voiceLive('boostSat'), '2x', applyBoostSatNow); }
  function applyBoostSatNow() {
    const d = state.boostSat, live = voiceLive('boostSat'), H = BOOST_HEADROOM;
    setOversample(satShaper, live ? '2x' : 'none');
    setOversample(satDryShaper, live ? '2x' : 'none');
    if (!live) {
      satShaper.curve = null; satDryShaper.curve = null; satCurveAmount = -1;
      glide(satDry.gain, H); glide(satWet.gain, 0); glide(satPre.gain, 1); glide(satPost.gain, 1);
      return;
    }
    const amount = clamp(d.amount, 0, 1), mix = clamp(d.mix, 0, 1);
    if (amount !== satCurveAmount) { satShaper.curve = makeSatCurve(amount); satCurveAmount = amount; }
    satDryShaper.curve = BOOST_LINEAR_CURVE;
    // Makeup: the normalised curve only ever compresses, so give back about
    // half (in dB) of what the knee takes at full scale — more amount reads
    // as thicker and a touch hotter, like the plugin, without jumping.
    const a = amount * 0.95, k = (2 * a) / (1 - a);
    glide(satPre.gain, 1 / H);
    glide(satWet.gain, H * mix * Math.sqrt(1 + k));
    glide(satDry.gain, H * (1 - mix));
    glide(satPost.gain, clamp(d.level, 0, 1) * 2);
  }
  // The solo switch: lifts the dry level into the time fx and nudges the
  // delay send (the boost pedals are independent of it).
  function applyBoost() {
    glide(soloLift.gain, state.boost.on ? dbToGain(clamp(state.boost.lift, 0, 6)) : 1);
    applyDelay();
  }

  // Route compIn → comp (on) or compIn → earthPre (off). Rewiring the graph live
  // can click, so the swap happens inside a short gain dip on compIn (~6 ms
  // down, rewire, ~6 ms up — well under audibility as a gap). The dip also
  // masks the ~6 ms timeline jump from the comp's lookahead entering/leaving
  // the path. First call (build time) wires directly, no dip.
  const COMP_DIP_SEC = 0.006;
  let compRouted = null;   // null until first route; then boolean
  function routeComp(useComp) {
    if (compRouted === useComp) return;
    if (compRouted === null) {
      compRouted = useComp;
      compIn.connect(useComp ? comp : earthPre);
      return;
    }
    compRouted = useComp;
    const t = ctx.currentTime;
    compIn.gain.cancelScheduledValues(t);
    compIn.gain.setValueAtTime(compIn.gain.value, t);
    compIn.gain.linearRampToValueAtTime(0, t + COMP_DIP_SEC);
    setTimeout(() => {
      try { compIn.disconnect(); } catch {}
      // Re-check state: a fast double-toggle may have re-routed meanwhile.
      compIn.connect(compRouted ? comp : earthPre);
      const t2 = ctx.currentTime;
      compIn.gain.cancelScheduledValues(t2);
      compIn.gain.setValueAtTime(0, t2);
      compIn.gain.linearRampToValueAtTime(1, t2 + COMP_DIP_SEC);
    }, COMP_DIP_SEC * 1000 + 5);
  }
  function applyComp() {
    const t = ctx.currentTime;
    if (state.comp.on) {
      comp.threshold.setTargetAtTime(clamp(state.comp.threshold, -60, 0), t, 0.01);
      comp.ratio.setTargetAtTime(clamp(state.comp.ratio, 1, 20), t, 0.01);
      comp.attack.setTargetAtTime(clamp(state.comp.attack, 0, 1), t, 0.01);
      comp.release.setTargetAtTime(clamp(state.comp.release, 0, 1), t, 0.01);
      comp.knee.value = 6;
    }
    const auto = compAutoMakeup(clamp(state.comp.threshold, -60, 0), 6, clamp(state.comp.ratio, 1, 20));
    compMakeup.gain.setTargetAtTime(dbToGain(clamp(state.comp.makeup, 0, 18)) / auto, t, 0.01);
    routeComp(!!state.comp.on);
  }
  function applyEq() {
    const on = state.eq.on;
    eqLow.gain.value  = on ? clamp(state.eq.low,  -15, 15) : 0;
    eqMid.gain.value  = on ? clamp(state.eq.mid,  -15, 15) : 0;
    eqHigh.gain.value = on ? clamp(state.eq.high, -15, 15) : 0;
  }
  // Octave: the worklet owns the gain ramps (one render quantum), so a stomp
  // or a knob move never clicks; bypass is a bit-exact copy with no DSP.
  function applyOctave() {
    if (!octave) return;
    const d = state.octave;
    try {
      octave.port.postMessage({ on: !!d.on, direct: d.direct, sub1: d.sub1, sub2: d.sub2,
        up: d.up, range: d.range, tone: d.tone });
    } catch {}
  }
  function applyGeq() {
    const on = state.geq.on;
    const t = ctx.currentTime;
    for (let i = 0; i < GEQ_FREQS.length; i++) {
      const g = on ? clamp(state.geq['b' + GEQ_FREQS[i]], -15, 15) : 0;
      geqFilters[i].gain.setTargetAtTime(g, t, 0.01);
    }
    const lvl = on ? Math.pow(10, clamp(state.geq.level, -15, 15) / 20) : 1;
    geqLevel.gain.setTargetAtTime(lvl, t, 0.01);
  }
  function applyPeq() {
    // Re-normalize only when the array shape is off (fresh load / foreign
    // config) — per-knob calls stay allocation-free.
    if (!Array.isArray(state.peq.bands) || state.peq.bands.length !== PEQ_BAND_COUNT) {
      state.peq.bands = sanitizePeqBands(state.peq.bands);
    }
    const on = state.peq.on;
    const t = ctx.currentTime;
    for (let i = 0; i < PEQ_BAND_COUNT; i++) {
      const node = peqFilters[i];
      const b = state.peq.bands[i];
      if (!on || !b || !b.on) {
        // Bit-transparent neutral: a peaking band at gain 0 is an exact
        // pass-through, so a disabled band (or stage) costs nothing audible.
        node.type = 'peaking';
        node.gain.setTargetAtTime(0, t, 0.01);
        continue;
      }
      node.type = PEQ_TYPES[b.type] || 'peaking';
      node.frequency.setTargetAtTime(clamp(b.freq, 20, 20000), t, 0.01);
      node.Q.setTargetAtTime(clamp(b.q, 0.1, 36), t, 0.01);
      node.gain.setTargetAtTime(clamp(b.gain, -24, 24), t, 0.01);
    }
  }
  function applyGate() { stripGate.apply(state.gate); }
  // Per-pedal gates follow their pedal: a bypassed drive isn't in the circuit,
  // so neither is its gate — otherwise arming one would silently gate the
  // clean signal passing through the bypassed stage, which is a nasty surprise
  // mid-set. applyEarth/applyMetal re-run these on every pedal toggle.
  function applyEarthGate() { earthGate.apply(state.earthGate, state.earthGate.on && state.earth.on); }
  function applyMetalGate() { metalGate.apply(state.metalGate, state.metalGate.on && state.metal.on); }
  function applyDelay() {
    const on = state.delay.on;
    const t = clamp(state.delay.time, 0.01, 2);
    delayL.delayTime.setTargetAtTime(t, ctx.currentTime, 0.02);
    delayR.delayTime.setTargetAtTime(t, ctx.currentTime, 0.02);
    put(delayFb.gain, on ? clamp(state.delay.feedback, 0, 0.95) : 0);
    // A solo adds its `delay` offset on top of the performer's mix — applied
    // here, never written back, so saved tones keep the un-soloed mix.
    // It rides the SEND (what goes into the line), with the return left open,
    // so leaving a solo doesn't cut the echoes of its last note.
    const solo = state.boost.on ? clamp(state.boost.delay, 0, 0.5) : 0;
    delaySend.gain.setTargetAtTime(on ? clamp(clamp(state.delay.mix, 0, 1) + solo, 0, 1) : 0, ctx.currentTime, 0.01);
    put(delayWet.gain, on ? 1 : 0);
  }
  // A bypassed convolver still convolves (at zero wet gain) — a multi-second
  // IR is real CPU for nothing, so the buffer is dropped shortly after bypass
  // (once the wet fade is done, so the tail fades instead of being cut) and
  // re-installed from the cache on engage.
  function applySpring() {
    const d = state.spring;
    const t = ctx.currentTime;
    setOversample(springDrive, d.on ? '2x' : 'none');
    clearTimeout(springIdleTimer);
    if (!d.on) {
      springWet.gain.setTargetAtTime(0, t, 0.01);
      clearTimeout(springTimer);
      springIdleTimer = setTimeout(() => {
        if (state.spring.on) return;
        try { springConv.buffer = null; } catch {}
        springDecay = -1;
      }, 300);
      return;
    }
    // Built lazily on first engage — a rig that never uses the spring never
    // pays for the FFT.
    buildSpring(d.decay);
    const pre = Math.pow(10, (clamp(d.dwell, 0, 1) * 24) / 20);   // 0 … +24 dB into the driver
    springDwell.gain.setTargetAtTime(pre, t, 0.01);
    springTone.frequency.setTargetAtTime(1500 * Math.pow(2, clamp(d.tone, 0, 1) * 2), t, 0.01);  // 1.5k…6k
    springWet.gain.setTargetAtTime(SPRING_RETURN * clamp(d.mix, 0, 1) / Math.pow(pre, 0.75), t, 0.01);
  }
  function applyReverb() {
    const on = state.reverb.on;
    put(reverbWet.gain, on ? clamp(state.reverb.mix, 0, 1) : 0);
    clearTimeout(irIdleTimer);
    if (!on) {
      // Same as the spring: a bypassed convolver still convolves its whole IR
      // at zero wet gain, so drop the buffer once the wet fade is done.
      clearTimeout(irTimer);
      irIdleTimer = setTimeout(() => {
        if (state.reverb.on) return;
        try { convolver.buffer = null; } catch {}
        irDecay = -1;
      }, 300);
      return;
    }
    buildIR(state.reverb.decay);   // built lazily on first engage
  }
  let ampBypassTimer = 0;
  function applyAmp() {
    const active = state.amp.on && ampLoaded && !!neural;
    // Bypassed, the processor passes its (driven) input straight through — a
    // different signal from the model's output. Engaging, wake the model at
    // once (the wet gain is still near zero); bypassing, let the wet gain fade
    // out first, then stop the model.
    clearTimeout(ampBypassTimer);
    if (neural) {
      const send = () => { try { neural.port.postMessage({ cmd: 'bypass', on: !active }); } catch {} };
      if (active || !built) send();
      else ampBypassTimer = setTimeout(send, 80);
    }
    const mix = clamp(state.amp.mix, 0, 1);
    // The normalisation trim rides with the CAPTURE, not the strip, so swapping
    // captures level-matches on its own and `level` stays the performer's knob.
    const norm = state.amp.norm ? ampNormTrim : 1;
    // Input calibration rides with the capture too: it scales only what goes
    // INTO the model (how hard it's hit), never the dry blend; `gain` stays the
    // performer's relative drive on top of it.
    const cal = (state.amp.cal !== false && ampInputDbu != null) ? calTrimFor(ampInputDbu, interfaceDbu) : 1;
    put(ampDrive.gain, clamp(state.amp.gain, 0, 4) * cal);   // input drive into the model
    put(ampDry.gain, active ? (1 - mix) : 1);
    put(ampWet.gain, active ? mix * clamp(state.amp.level, 0, 2) * norm : 0);
  }
  // The processor reports the outcome of every load. Without this a backend that
  // refuses to initialise leaves the amp silently transparent — the failure mode
  // that made unsupported captures look like they "loaded" and did nothing.
  let ampAck = null;
  if (neural) {
    neural.port.onmessage = (e) => {
      const d = e.data; if (!d || !ampAck) return;
      const ack = ampAck;
      if (d.error) { ampAck = null; ack.reject(new Error(d.error)); }
      else if (d.loaded) { ampAck = null; ack.resolve(true); }
    };
  }

  // Async because a WaveNet capture needs the WASM kernel, which is fetched on
  // demand (worklets can't fetch). Rejects with a reportable reason rather than
  // leaving the amp silently unloaded — the caller shows it.
  let ampLoadSeq = 0;
  async function setAmpModel(model) {
    if (!neural) return false;
    const seq = ++ampLoadSeq;
    ampAck = null;
    if (!model) { ampLoaded = false; ampNormTrim = 1; ampInputDbu = null; try { neural.port.postMessage({ cmd: 'clear' }); } catch {} applyAmp(); return false; }
    ampNormTrim = Number.isFinite(model.normTrim) && model.normTrim > 0 ? model.normTrim : 1;
    ampInputDbu = Number.isFinite(model.inputLevelDbu) ? model.inputLevelDbu : null;
    let wasm = null;
    if (model.type === 'wavenet') {
      try {
        wasm = await loadNamWasm();
      } catch (err) {
        if (seq === ampLoadSeq) { ampLoaded = false; applyAmp(); }
        throw new Error(`WASM kernel unavailable (${err?.message || err})`);
      }
      if (seq !== ampLoadSeq) return false;      // a newer capture won the race
    }
    const acked = new Promise((resolve, reject) => { ampAck = { resolve, reject }; });
    try { neural.port.postMessage({ cmd: 'load', model, wasm }); } catch (err) {
      ampAck = null; ampLoaded = false; applyAmp();
      throw new Error(`could not reach the amp processor (${err?.message || err})`);
    }
    ampLoaded = true;
    applyAmp();
    // A refusal from the processor is the whole point of the ack, so let it
    // throw. A missing ack is not: it only arrives while the audio thread is
    // running, and a suspended context shouldn't fail an otherwise fine load.
    try {
      await Promise.race([acked, new Promise((r) => setTimeout(r, 2000))]);
    } catch (err) {
      if (seq === ampLoadSeq) { ampLoaded = false; applyAmp(); }
      throw err;
    }
    return seq === ampLoadSeq;
  }
  let cabIdleTimer = 0;
  function applyCab() {
    // Transparent until an IR is loaded; bypass (or no IR) = full dry, no wet.
    const active = state.cab.on && !!cabBuf;
    const mix = clamp(state.cab.mix, 0, 1);
    put(cabDry.gain, active ? (1 - mix) : 1);
    put(cabWet.gain, active ? mix * clamp(state.cab.level, 0, 2) : 0);
    // Like the spring and the reverb: a bypassed convolver still convolves, so
    // the IR is only installed while the cab is on, and dropped once the wet
    // fade is done.
    clearTimeout(cabIdleTimer);
    if (active) {
      if (cabConv.buffer !== cabBuf) { try { cabConv.buffer = cabBuf; } catch {} }
    } else if (cabConv.buffer) {
      cabIdleTimer = setTimeout(() => {
        if (state.cab.on && cabBuf) return;
        try { cabConv.buffer = null; } catch {}
      }, 300);
    }
  }
  function setCabBuffer(buf) {
    cabBuf = buf || null;
    // A new IR while the cab is on swaps straight in; otherwise applyCab
    // installs it when the cab is engaged.
    if (state.cab.on || !cabBuf) { try { cabConv.buffer = cabBuf; } catch {} }
    applyCab();
  }
  // The interface's instrument-input level (dBu at 0 dBFS) — a property of the
  // hardware, not of a tone or a qualem, so it's set from outside the config.
  function setInterfaceLevel(dbu) {
    const v = Number(dbu);
    if (!Number.isFinite(v)) return;
    interfaceDbu = Math.max(-20, Math.min(30, v));
    applyAmp();
  }
  function applyPan() {
    panner.pan.setTargetAtTime(clamp(state.pan.pan, -1, 1), ctx.currentTime, 0.01);
  }
  // applyEarth/applyMetal each re-run their own pedal gate.
  function applyAll() { applyTrim(); applyVol(); applyGeq(); applyOctave(); applyComp(); applyEarth(); applyMetal(); applyBoost(); applyBoostMid(); applyBoostBloom(); applyBoostEp(); applyBoostSat(); applySpring(); applyAmp(); applyEq(); applyCab(); applyHpf(); applyGate(); applyDelay(); applyReverb(); applyPeq(); applyPan(); }

  const APPLY = { trim: applyTrim, vol: applyVol, octave: applyOctave, hpf: applyHpf, gate: applyGate, earth: applyEarth, metal: applyMetal,
    earthGate: applyEarthGate, metalGate: applyMetalGate,
    boost: applyBoost, boostMid: applyBoostMid, boostBloom: applyBoostBloom, boostEp: applyBoostEp, boostSat: applyBoostSat,
    comp: applyComp, eq: applyEq, geq: applyGeq, peq: applyPeq, spring: applySpring, amp: applyAmp, cab: applyCab, delay: applyDelay, reverb: applyReverb, pan: applyPan };

  applyAll();
  built = true;

  function setParam(stage, param, value) {
    if (!state[stage]) return;
    // The peq bands array arrives whole (the panel editor mutates band objects
    // then re-sends the array) — take a normalized copy, never the caller's ref.
    state[stage][param] = (stage === 'peq' && param === 'bands') ? sanitizePeqBands(value) : value;
    (APPLY[stage] || applyAll)();
  }
  function setEnabled(stage, on) {
    if (!state[stage]) return;
    state[stage].on = !!on;
    (APPLY[stage] || applyAll)();
  }
  function setConfig(cfg) {
    if (!cfg) return;
    for (const k of Object.keys(state)) if (cfg[k]) Object.assign(state[k], cfg[k]);
    state.peq.bands = sanitizePeqBands(state.peq.bands);
    applyAll();
  }
  function getConfig() {
    const out = deepMerge(state, null);
    out.peq.bands = sanitizePeqBands(state.peq.bands);   // fresh copy, no aliasing
    return out;
  }

  // Estimated latency this strip currently ADDS to the signal path (seconds),
  // from the stages that carry real delay when enabled (drive oversampling,
  // comp lookahead). Everything else in the chain is zero-latency: convolvers
  // (spec-mandated direct head), biquads, gains, the LSTM worklet (causal,
  // sample-by-sample). Feeds the rig panel's latency readout.
  function getLatencySeconds() {
    const sr = ctx.sampleRate || 48000;
    let s = 0;
    if (state.earth.on) s += stageLatencySeconds('earth', sr);
    if (state.metal.on) s += stageLatencySeconds('metal', sr);
    if (state.comp.on)  s += stageLatencySeconds('comp', sr);
    for (const v of ['boostMid', 'boostBloom', 'boostEp', 'boostSat']) {
      if (state[v].on) s += stageLatencySeconds(v, sr);
    }
    return s;
  }

  // Peak (dBFS) currently reaching the capture — null when no amp is live.
  function getAmpInputPeakDb() {
    if (!(state.amp.on && ampLoaded && neural)) return null;
    ampInTap.getFloatTimeDomainData(ampInBuf);
    let pk = 0;
    for (let i = 0; i < ampInBuf.length; i++) { const v = Math.abs(ampInBuf[i]); if (v > pk) pk = v; }
    return pk > 1e-6 ? 20 * Math.log10(pk) : -120;
  }

  function dispose() {
    for (const n of [input, inTrim, ...geqFilters, geqLevel, compIn, comp, compMakeup,
                     earthPre, earthShaper, earthDc, earthTone, earthPost,
                     volGain, soloLift, delaySend, ampInTap,
                     metalHp, metalPre, metalShaper1, metalStage, metalShaper2,
                     mLow, mMid, mHigh, metalPost,
                     midIn, midClean, midCleanPre, midCleanShaper, midHp, midPre, midShaper, midDrv, midSum, midTone, midPost,
                     bloomHp, bloomBody, bloomPre, bloomShaper, bloomPost, bloomLp,
                     epLow, epHigh, epPre, epShaper, epPost, stompDuck,
                     satIn, satDry, satDryPre, satDryShaper, satPre, satShaper, satWet, satSum, satPost,
                     springIn, springDry, springDwell, springDrive, springConv, springTone, springWet, springSum,
                     ampIn, ampDrive, ampDry, ampWet, ampSum,
                     eqLow, eqMid, eqHigh,
                     cabIn, cabConv, cabDry, cabWet, cabSum, hpf,
                     gateKeyHpf, gateRect,
                     ...stripGate.nodes, ...earthGate.nodes, ...metalGate.nodes,
                     delayIn, delayDry, delayL, delayR, delayFb, merger,
                     delayWet, delaySum,
                     reverbIn, reverbDry, convolver, reverbWet, reverbSum,
                     ...peqFilters, peqPreTap, peqPostTap, panner, output]) {
      try { n.disconnect(); } catch {}
    }
    // Tell the neural-amp worklet to end its processor (returns false) so its
    // weight buffers GC instead of running for the AudioContext's lifetime —
    // the strip is rebuilt on every capture reopen.
    clearTimeout(springTimer); clearTimeout(springIdleTimer);
    clearTimeout(irTimer); clearTimeout(irIdleTimer);
    clearTimeout(duckTimer); clearTimeout(ampBypassTimer); clearTimeout(cabIdleTimer);
    try { neural?.port?.postMessage({ cmd: 'dispose' }); } catch {}
    try { neural?.disconnect(); } catch {}
    try { octave?.port?.postMessage({ cmd: 'dispose' }); } catch {}
    try { octave?.disconnect(); } catch {}
  }

  function getPeqAnalysers() { return { pre: peqPreTap, post: peqPostTap }; }

  return { input, output, setParam, setEnabled, setConfig, getConfig, getLatencySeconds, getPeqAnalysers, getAmpInputPeakDb, setVolControl, setCabBuffer, setAmpModel, setInterfaceLevel, dispose };
}
