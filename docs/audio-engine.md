# The audio engine — analysis, rig, vox, mixer

Everything that makes or measures sound, except the looper and sequencer (those have their own
guide: [`looper-and-sequencer.md`](looper-and-sequencer.md)). Read
[`architecture.md`](architecture.md) §5 first for the multi-`AudioContext` rationale — it explains
why there's no master bus and why each subsystem looks self-contained.

All paths are under `src/lib/qualia/`.

---

## Mental model

```
                       ┌─────────────────────────────────────────────┐
 mic / instrument ───► │ audio.js                                     │
                       │   input strip (gain → limiter → destination) │
                       │   analyser(s) ──► AudioFrame (bands/beat/...) │◄── adopted analysers
                       └─────────────────────────────────────────────┘     from rig, sequencer,
                                  │  per-frame                               strudel, vocoder
                                  ▼
                          all qualia fx (visuals)

 file player (own ctx): buffer → source → level → limiter → destination
                                         └─► analyser ──► adopted as 'file'
 app capture (own ctx): getDisplayMedia audio track → analyser ──► adopted as 'app'
                       (no destination: the captured app is already audible)
 rig (native ctx):  in → GEQ(7-band) → comp → Earth → earth gate → Metal → metal gate
                       → spring → neural amp → EQ → cab IR
                       → HPF → noise gate → ping-pong delay → reverb → PEQ(8-band parametric)
                       → pan → rig master → limiter → out
 vocoder (own ctx): mic → vocoder bank ⨉ carrier → clarity chain → limiter → mute gate → out
```

There is **no single master bus** (see architecture §5). Every track hangs its own
`limiter.js` brickwall before `destination`. `mixer.js` is a *surface* over these scattered
controls, not a summing node.

---

## audio.js — the reactivity engine + input strip

The heart of audio-reactive visuals. Captures the mic/instrument, **adopts** external analysers
(Strudel, sequencer, vocoder, rig/looper), and every reactivity tick distills all active sources
into one `AudioFrame`: `bands {bass, mids, highs, total}` (EMA-smoothed), `beat`/`mids`/`highs`
transient pulses (sharp), `rms`, merged `spectrum`/`waveform`. It also owns the live-input channel
strip and the recordable-mix bus the recorder taps.

- **`createAudio()`** returns ~40 methods. Visuals read `frame`. Lifecycle: `start(deviceId)`,
  `stop()`, `adoptAnalyser(ctx, analyser, id)`, `releaseAdopted(id)`, `tick(dt)`. Metering is the
  single source of truth for the mixer and the topbar CLIP light (`getLevels`, `onClipChange`).
  `setSourceFilter(allowed)` gates both analysis and the recordable mix.
- **Mic pre/post split:** the mic strip is `mic → preGain ('mic gain') → analyser` with the
  output fader/mute (`monitorGain`) and limiter hanging *after* the analyser tap. Reactivity and
  the mixer's mic meter follow the pre gain but ignore the output fader — so a room mic can drive
  the visuals (`'mic'`/`'all'` modes) while muted from the speakers/recording, the
  multi-performer stage case. The recordable-mix tap mirrors `pre × output fader × mute`, so the
  saved file still matches what's heard. All three persist (`inputGain`/`inputLevel`/`inputMuted`).
- **Smooth vs sharp:** `bands.bass` is EMA-smoothed (slow pump); `beat.active`/`beat.pulse` are
  sharp (percussive). Beat detection is fast/slow-EMA spectral flux per band with dominance gates
  and flux-collapse-on-fire to kill double-triggers. Use the sharp signals for anything that should
  read as percussive.
- **No external libs** here — pure native Web Audio. The hot `tick()` is already allocation-free
  (reused level buffers, one `performance.now()` per tick).

> When adding a sound source that should drive visuals or be recorded, give it an analyser and
> `adoptAnalyser(ctx, analyser, '<id>')`. That's the whole integration.

---

## limiter.js — clip insurance

`makeLimiter(ctx, on, opts)` → a **lookahead brickwall** (`worklets/lookahead-limiter.js`, the
LoudMax recipe): the audio is delayed by the lookahead, a sliding-window minimum of the gain each
sample needs (ceiling / peak, stereo-linked) is held across that window, released with a smooth
1-pole, and shaped by two cascaded moving averages that together span the lookahead. Because every
value averaged into the gain at sample *n* already "saw" the sample it is applied to, the output
never exceeds the ceiling (sample peak), yet the gain only moves along a smooth S-curve ramp — it
never reshapes the waveform, so it stays clean even when driven hard. Below the ceiling it is a
bit-exact delayed passthrough. Defaults: ceiling −1 dB, **5 ms** lookahead / 120 ms release on the
playback buses (no more latency than the `DynamicsCompressor`'s fixed ~6 ms it replaced), and
`makeRigLimiter` = **1.5 ms** / 100 ms on the rig master (live-monitor path). The freeze bus and
the vocoder (−1.5 dB ceiling) use it too. `scripts/check-qualia-limiter.mjs` drives the real
worklet DSP: ceiling held up to +24 dB of drive, exact latency, bit-exact passthrough, and a
+6 dB-driven 100 Hz sine at ~0.2 % THD (the old soft-clip curve: ~24 %).

The returned node is a composite (input gain → worklet → output gain) that quacks like an
AudioNode: `src.connect(lim)`, `lim.connect(dest)`, `lim.disconnect()`, `__qualiaBypassMute`
(defaults on — a limiter is always the last hop), plus `setEngaged`, `getReductionDb`,
`getLatencySeconds` and `dispose`. The worklet module loads asynchronously per context, so until it
lands (a few ms) — or forever where AudioWorklet is unavailable — a **fallback** carries the audio:
the old `DynamicsCompressor` brickwall on buses, the zero-latency soft-clip `WaveShaper`
(`makeSoftLimiter`) on the rig; the worklet is crossfaded in over 50 ms. Tone's
standardized-audio-context can't host a native `AudioWorkletNode`, so the sequencer passes
`opts.createNode` (Tone's factory). `setLimiterEngaged(node, on)` toggles by **transparency** (the
gain releases to unity, the delay stays), not by reconnecting, so there's no click or latency jump
mid-set.

Why it replaced the old designs: the soft-clip rig limiter was a memoryless tanh from −6 dBFS, so
a hot or boosted rig was being saturated (un-oversampled, so aliased too) — that was the audible
distortion. The bus `DynamicsCompressor` (ratio 20, 1 ms attack, 100 ms release, no hold) moves its
gain inside a bass cycle and overshoots fast transients.

The rig master is also the **pause brake**. Every audible rig path — the live instrument monitor,
the loop bus, the freeze stack, the record count-in — sums at `rigMaster` before the limiter and
`destination` (the capture's `sinkGain` is silent, it only exists to keep the worklet pulled), so
`setRigPaused(on)` gating that one node is the whole rig obeying the page's Space/pause. It's held
separately from `_rigMuted`, and `setRigLevel` ramps to `effRig()` rather than `_rigLevel`, so a
fader move can't punch through the brake and the performer's own mute/level survive the pause
untouched. `looper.setRigPaused()` also cancels a pending record count-in and stops a running take
— nothing should keep capturing behind a paused transport. `page-init.js`'s `setPaused` calls it.

The rig master carries a fixed **`RIG_MAKEUP` ×2 (+6 dB)** under the fader: an instrument-level
capture reads far below the near-full-scale sample playback of the sequencer/Strudel, so without
it the rig fader lived pinned at max while the other channels sat halfway. Applied at `rigMaster`
(inside `effRig()`), so the live signal, loops, and freeze pads scale together and the strip's
drive/amp stages (which assume a reference input level) are untouched; the count-in pips divide it
back out. On top of that the fader itself runs past unity into **boost** (`RIG_LEVEL_MAX`, 0–2×);
boost is safe because it drives the lookahead limiter (gain into a
brickwall = loudness maximizer), and `looper.js` **force-engages** the rig limiter whenever the
level sits above 1.0 (`setRigLimiter` refuses to disengage while boosted). The worklet posts its
own gain reduction (~every 20 ms while reducing), which `looper-audio.getRigReductionDb()` returns
for the mixer's rig GR bar; while the soft-clip fallback is live, GR is exact math on the
pre-limiter peak instead (`softLimiterReductionDb(peak)` + the rig's `outputAnalyser`). The rig
latency readout includes the limiter's 1.5 ms.

---

## mixer.js — the channel surface

`createMixer({audio, strudel, sequencer, looper, vocoder})` collects level/mute/limiter + live
meters for 5 channels (mic, rig, strudel, seq, vox). Each channel adapter normalizes the owning
subsystem's setter/getter shape and reads meters from `audio.getLevels()` while open. It re-plumbs
no audio. The "rig" channel drives the looper (which owns the rig master), not the rig strip
directly. Boost-capable faders (max > 1) tint their over-unity span; the rig channel additionally
shows a thin amber **gain-reduction bar** along the top of its peak meter (via
`looper.getRigReductionDb()`, full width ≈ 12 dB), glows its `lim` button while the limiter is
actively reducing, and locks the button on while the fader sits above 1.0 (the force-engage rule
in `looper.js`).

---

## rig-strip.js — the guitar/pedal-steel pedalboard

A native-Web-Audio pedalboard, fixed-order series chain laid out like a physical board. Runs in
the **looper's** native context (worklets can't live in Tone's context). Every stage **bypasses to
neutral**, so toggling a pedal never re-wires the graph (no clicks) — except the **comp**, which
hard-bypasses (rewired around, under a ~6 ms gain dip): a "transparent" `DynamicsCompressor`
still delays the signal by its ~6 ms lookahead, and this is the live monitoring path.

```
in → GEQ(7-band graphic) → octave(poly) → comp → Earth(drive) → earth gate → Metal(drive) → metal gate
   → solo boost(mid → bloom → ep) → saturate → spring(IR, pre-amp) → neural amp → EQ(lo/mid/hi) → cab(IR) → HPF → gate
   → ping-pong delay → reverb → PEQ(8-band parametric) → pan → output
```

- **Earth** = one asymmetric-tanh `WaveShaper` (JFET-voiced) + tone LPF. **Metal** = two cascaded
  shapers + 3-band parametric EQ. **Cab** + **reverb** are `ConvolverNode`s (reverb IR is generated
  decaying noise, rebuilt on decay change). **Delay** is a true ping-pong. The two time fx run
  **in series** — the delay's output (dry + repeats) feeds the reverb, so echoes get reverberated
  and share the dry signal's room. **Comp** sits up front as an instrument compressor (clarity /
  attack into the drives); output limiting stays at the rig master (`limiter.js`), never in the
  strip. The **HPF** is post-cab: it de-woofs the cab'd tone and keeps low mud out of the wash.
- **Octave** (`worklets/octave.js`) — a polyphonic octave pedal in the OC-5 Poly / POG
  family, right after the GEQ so the sub voice goes through comp, drives and amp like the
  dry note. **No pitch detection**: a bank of 40 complex band-pass filters (two cascaded
  complex one-poles each, 55 Hz–2.4 kHz, ≥24 Hz per stage at the bottom, ~12 % above
  ~200 Hz) splits the signal into analytic bands, ideally one partial per band, and each
  band is shifted by acting on its phase: `y²/|y|` doubles it (+1, exact), `±√y·√|y|`
  halves it (−1), and the same again on the −1 signal quarters it (−2). The √ sign
  ambiguity is made continuous per band by a branch tracker (a sign bit toggled when the
  phase crosses the negative real axis — a complex flip-flop divider); a once-per-quantum
  coherence pass then re-aligns the **weaker** band of any neighbouring pair whose
  sub-octaves oppose (±1 for −1, a quarter-turn for −2), so one partial straddling two
  bands can't cancel itself. Chords, bar slides and pedal/lever bends track for free.
  Knobs (all 0–1): `direct` (dry), `sub1`/`sub2`/`up` (≈0.67 = unity), `range` (highest
  note that still gets octaved, 80 Hz–2.4 kHz, max = all), `tone` (2-pole low-pass on the
  sub voices, 250 Hz–6 kHz). One worklet node carries dry + voices and ramps every gain over
  a render quantum (no clicks); bypass is a bit-exact copy with no DSP, and without the
  worklet the GEQ feeds the comp fork directly. **Latency:** the dry path adds none (same
  render quantum); the octave voice trails by the band filters' rise time — measured to
  half level ~10 ms below ~250 Hz, ~5 ms at 400 Hz, ~2 ms at 1 kHz. Narrower low bands
  would separate close low voicings better at the cost of more lag; the hard case is two
  partials sharing one band (they beat instead of dividing). CPU ≈3 % of a core for −1,
  ≈6 % with all three voices (node). `scripts/check-qualia-octave.mjs` (in `npm run check`)
  drives the real worklet: bit-exact bypass, per-voice level/purity sweeps 80 Hz–1 kHz,
  onset level, a transposed four-note chord, range, lag, NaN recovery, CPU.
- **Solo boost** — a pre-amp boost block after the drives, so it pushes the **NAM capture**
  harder and the solo voice is the amp's own breakup (a boost after the amp would only be
  louder, which the rig fader already does). `boost.on` is the **solo switch** (`` ` `` key,
  MIDI note 80, the tether's ★ solo pad): it arms the voices, lifts the strip output by
  `lift` dB (0–6, default 1.5) and adds `delay` (0–0.5, default 0.1) to the delay mix as an
  effective offset in `applyDelay` — the delay's own `mix` is never rewritten, so a solo
  can't leak into saved tones. Three **voices**, sub-stages each with its own toggle, stack in
  series and only sound while solo is on (EP is on by default so the first press does
  something). Saturate follows them in the chain but is its own pedal (below):
  - **`boostMid`** — Tube Screamer-style mid push: the TS808 topology, clean leg + a
    first-order 720 Hz high-passed leg into a symmetric diode clip, summed, then a tone LPF.
    The high-pass is an `IIRFilterNode` because a 2nd-order biquad's ~180° phase below the
    corner cancelled the clean leg on low notes.
  - **`boostBloom`** — Baby Bloomer-*voiced* silicon boost (by ear, not measured): 90 Hz
    HPF (low tightening), a 650 Hz body peak, 0–+20 dB into an earlier, lopsided transistor
    knee, 9 kHz top LPF. A faithful clone would be a NAM capture of the real pedal in a
    second capture slot (not built).
  - **`boostEp`** — EP Booster-style JFET clean boost: 0–+20 dB with bass (120 Hz) and
    bright (3 kHz) shelves standing in for the real pedal's internal switches, through a
    high-headroom asymmetric knee that only rounds off well past full scale.
  - **`boostSat`** (saturate) — Reaper-style soft-knee saturation, the classic
    `(1+k)x/(1+k|x|)` shaper (normalised to unity slope, with partial makeup), plus a parallel
    mix and level. **Not a solo voice:** it's a standalone pedal in the drive zone (and its own
    tether pad) that runs whenever its toggle is on, so solo and saturate combine in any way —
    either alone, both, or neither. The id keeps its `boost` prefix so saved tones, MIDI and the
    tether map unchanged; a saved tone that had sat enabled as a solo voice now saturates
    without solo too.

  WaveShaper input clamps to ±1, so the boost shapers run in a **scaled domain** (curve
  spans ±4 of real signal: pre ÷4, `f(4x)/4`, post ×4) — a +20 dB clean boost stays clean
  instead of hard-clipping at 0 dBFS. Each shaper is `oversample:'2x'` **only while its voice
  is live** (~2 ms each, counted in `getLatencySeconds`; sat whenever it's on, the others only
  under solo). The parallel voices (mid's clean
  leg, sat's dry leg) run their clean side through a **linear** shaper at the same
  oversampling, so both legs carry the same resampler delay and sum in phase in every
  browser (unmatched, the 2x delay comb-filtered a 220 Hz note by ~6 dB). Gains glide
  (10 ms), so a solo stomp doesn't click. Measured at −12 dBFS, 220 Hz (offline render):
  EP noon-ish (0.4) +7.8 dB / 1.6 % THD, full +17 dB / 11 %; Bloom 0.4 +8 dB / 6 %;
  Mid drive 0.4 ≈ unity at 220 Hz but +4.7 dB at 1 kHz (the mid hump); Sat 0.4 +1.5 dB /
  4.5 %. The rig master limiter catches the extra level.
- **Spring** — the **pre-amp** reverb, where a Twin's own tank sits (its return mixes back in
  ahead of the power section), so the wash goes through the capture's compression and the cab IR
  like the real amp. A dry + wet insert: `dwell` gain (0…+24 dB) → a tanh "driver tube" soft clip
  (`oversample:'2x'` only while on) → a **mono** `ConvolverNode` → `tone` low-pass (1.5–6 kHz) →
  `mix`, with partial makeup so more dwell means more splash and somewhat more level. The IR is
  **synthesized** by `spring-reverb.js`: a two-spring tank (≈33/41 ms first arrivals) built in the
  frequency domain — each traversal is a **dispersive** delay (lows slower than highs, so every
  arrival is a descending chirp), the echo train is a closed-form geometric series, highs decay
  faster than lows, and the pan's ~110 Hz–4.6 kHz band limit is applied. `decay` is the low-mid
  RT60 (0.5–5 s). A build is ~0.1–0.2 s of main-thread math, so it happens lazily on first engage,
  decay drags are debounced (150 ms) and the last six tanks are cached; the buffer is dropped
  300 ms after bypass (a bypassed convolver still burns CPU) and re-installed from the cache.
  The dry leg is unity and the convolver has a direct head, so the dry path adds **no latency**.
  `scripts/check-qualia-spring.mjs` (in `npm run check`) verifies decay rate, chirp direction,
  band limit and determinism in node. The post-cab `reverb` stays the long stereo room.
- **Gates** — the rig runs **three independent noise gates** off **one shared sidechain** (the
  vocoder's carrier-gate topology ported to the rig). Each gate is a VCA driven directly on its
  gain `AudioParam` by a sidechain envelope — rectify + LPF on the **clean strip input** — mapped
  through a soft-knee smoothstep WaveShaper curve (an expander, not a chattery hard gate).
  Detection has to be **pre-drive** (post-distortion, hiss and signal sit at nearly the same level
  after two cascaded clippers, so a local detector can't tell them apart), which is why all three
  key off the clean input rather than their own position in the chain. The detector's key HPF +
  rectifier are shared; each gate owns its envelope LPF and threshold curve, so their settings are
  fully separate. All native biquads/gains: zero added latency, toggles by curve swap (unity curve
  = bypass), no graph rewiring. `thresh` squares the knob for fine low-end resolution; `release`
  sweeps the envelope LPF 30 → 6 Hz (one symmetric filter — the slow end trades softened pick
  attack for chatter-free decays). The three:
  - **`gate`** (strip gate) sits between the HPF and the time fx. Post-cab it catches every
    upstream hiss source at once — including the amp capture's idle noise, which the pedal gates
    sit in front of — while a closing gate never chops the delay/reverb tails.
  - **`earthGate`** sits immediately after Earth, so Metal's pre-gain (up to +24 dB) never
    re-amplifies Earth's noise floor. Defaults are gentle — low threshold, slow release — because
    Earth is a low-gain JFET stage and the drive you play touch-dynamically.
  - **`metalGate`** sits immediately after Metal, before the amp. Defaults are aggressive — high
    threshold, fast release — because two cascaded clippers behind heavy pre-gain hiss far louder,
    and a tight cutoff is what that voice wants anyway.

  The per-pedal gates are **part of their pedal**: each is only live while its drive is engaged, so
  arming one can't silently gate the clean signal passing through a bypassed stage. Nothing
  downstream of them holds a tail (the time fx are post-cab), so a closing pedal gate can't chop
  one either. The UI says the same thing — `earthGate`/`metalGate` are `group: 'sub'` in
  `looper.js`'s `STRIP_SCHEMA` and render as a hairline-separated section **inside** their pedal's
  box rather than as boards beside it, while the strip-wide `gate` (set once for the rig's noise
  floor, then left alone) sits in the **utility** drawer next to the HPF it follows.
- **Three EQs spread along the chain**, one job each: **geq** at the front, shaping the raw
  instrument before comp + drives (Boss GE-7-voiced graphic: 7 octave-spaced peaking bands
  100 Hz–6.4 kHz ±15 dB + level); **eq** between amp and cab, an FX-loop tone stack on the amp'd
  signal (3 fixed shelves/peak, tone knobs); **peq** at the output after the time fx, for surgical
  fixes on the full wet signal (ReaEQ-style parametric: 8 bands, each with enable / type
  peak·shelves·pass·notch / freq / gain / Q). Nonlinear stages sit between them, so their
  positions are audible. All are plain biquads permanently in the series chain, bypassing to
  bit-transparent neutral (peaking @ 0 dB) — **zero added latency on or off**, no graph rewiring,
  negligible CPU. The peq's
  panel editor (in `looper.js`) draws the composite response on a log-frequency canvas with
  draggable band handles; the curve is queried from prototype `BiquadFilterNode`s in a dormant
  `OfflineAudioContext` via `getFrequencyResponse`, so the display is exactly the browser's own
  filter math. A **live pre/post-peq spectrum** (ReaEQ-style — grey fill in, pink line out) draws
  behind the curve from two analyser taps inside the strip (`getPeqAnalysers`); analysers are pure
  sinks whose FFT only runs when read. The static curve paints on demand; the spectrum runs a
  ~30 fps rAF loop gated on the canvas being visible **and** the rig capture open — zero cost with
  the panel closed.
- `createRigStrip(ctx, cfg)` → `{ input, output, setParam, setEnabled, setConfig, getConfig,
  setCabBuffer, setAmpModel, dispose }`. `looper-audio.js` instantiates it and hangs the rig master
  limiter/level/mute *outside* the strip.
- **Watch out:** drive knobs rebuild 2048-float waveshaper curves on every change (GC churn — see
  backlog), output-trim constants assume a reference input level, and `dispose()` hand-lists ~55
  nodes (drift risk). The drive shapers use `oversample:'4x'` **only while enabled** — the rig's
  heaviest native cost, and the resamplers add ~4 ms of group delay per shaper (why bypass drops
  to `'none'`).
- **Latency:** the strip exports `stageLatencySeconds(stage)` and instances expose
  `getLatencySeconds()` — the stages that add real delay when ON (earth ~4 ms, metal ~8 ms,
  comp ~6 ms at 48 kHz, each live solo-boost voice ~2 ms). Everything else is zero-latency (convolvers have a spec-mandated direct
  head; the LSTM worklet is causal). `looper-audio.getLatencyInfo()` combines this with
  `baseLatency`/`outputLatency` + a mic/output sample-rate-mismatch flag (hidden resampler);
  the rig strip subhead shows it live, and enabling a latency-adding stage pops a transient note.

---

## neural-amp-model.js + worklets/neural-amp.js — neural amp modeling

Loads neural "capture" files and runs realtime inference as the rig's amp. Two backends sit behind
one worklet node:

| Backend | Formats | Where it runs |
|---|---|---|
| `lstm` | GuitarML/Proteus, AIDA-X, NAM `architecture:"LSTM"` | plain JS in the worklet |
| `wavenet` | NAM `architecture:"WaveNet"` — **what virtually every shared `.nam` actually is** | WASM SIMD kernel |

- `parseAmpModel(json)` (main thread) dispatches on architecture and normalizes to flat
  `Float32Array`s — `{hidden, Wih, Whh, b, Wd, bd}` for LSTM, or the packed layer-array description
  for WaveNet. `rig-strip` sends `{cmd:'load'|'clear'|'bypass'}` and **awaits the worklet's ack**,
  so a backend that fails to initialise reports instead of leaving the amp silently transparent.
- The LSTM path runs a single-layer LSTM + dense head sample-by-sample, allocation-free.

### The WaveNet path

- **Parsing/packing:** `nam-wavenet.js`. Handles both NAM config schemas — classic (≤0.6:
  `kernel_size`, `activation:"Tanh"`, `head_size`) and extended (0.7+: `kernel_sizes[]`,
  `bottleneck`, an explicit Conv1D `head`, per-layer activations) — plus 0.7's container
  architectures. A `SlimmableContainer` holds several submodels valid up to increasing input
  levels; they are separately parameterised (not nested slices), so switching mid-stream would step
  the output. **We take the widest**, which is the only one valid across the whole input range —
  affordable now that the kernel is fast.
- **Refusals are by name.** FiLM blocks, grouped convs, per-layer gating, `secondary_activation`
  and friends are rejected saying which one stopped the load. Silently ignoring a block would load
  "fine" and sound wrong — the worst failure for a rig. The final guard is arithmetic: the weight
  cursor must land exactly on `weights.length`.
- **Kernel:** `wasm/nam-wavenet.c` → `public/wasm/nam-wavenet.wasm` (**committed** — the site
  auto-deploys from a push with no CI, and Pages has no C toolchain). Rebuild with
  `src/lib/qualia/wasm/build.sh` and commit the result. Every matrix is packed `[in][outPadded]`
  with channels padded to a multiple of 4, so the inner loop splats a scalar input and accumulates
  whole `v128` lanes — no horizontal reductions.
- **Why WASM:** a typical NAM WaveNet is ~12k mul-adds per sample. Scalar JS costs ~100% of one
  core at 48 kHz (measured, 2.1 GHz Xeon); the SIMD kernel does the same graph at ~15%.
- **The bytes cross the port, not the module.** A compiled `WebAssembly.Module` is
  structured-cloneable but an `AudioWorkletGlobalScope` is a separate agent cluster — Chrome
  *silently drops* the message. `nam-wasm.js` fetches the bytes (and compiles once to check
  `nam_abi()` against a stale service-worker copy); the worklet compiles them synchronously.
### Capture level (`norm`)

Captures are trained at wildly different output levels — well over 10 dB apart. That matters more
here than in a plugin host, because the amp's output feeds four things that care about absolute
level: the PA, the rig master limiter, recorded loops (the recorder taps the strip *output*), and
**visual reactivity** — `sigAnalyser` is adopted into the mix as the `rig` source, so a hot capture
literally makes the fx more excitable.

- The amp stage's **`norm` toggle** level-matches a capture to a common loudness
  (`NORM_TARGET_DB`, matching NAM's own target so levels translate to other NAM hosts). The trim is
  computed by `normTrimFor()` from the capture's declared `metadata.loudness`, clamped to ±12 dB.
- **Off by default** — it's a real gain change and the performer owns level.
- The trim rides with the **capture**, not the strip (`ampNormTrim`, set in `setAmpModel`), so
  swapping captures level-matches on its own while `lvl` stays the performer's knob. It's a
  separate multiplier because `lvl` alone can't do the job — it caps at 2× (+6 dB).
- **Never invisible:** the loader line states the capture's loudness and, when `norm` is on, the
  exact dB being applied. A capture that declares no loudness (GuitarML/AIDA-X, older NAM) gets a
  trim of exactly 1 and says so rather than guessing.
- Worth remembering: loudness is measured at ONE operating point of a nonlinear model, so matching
  there doesn't guarantee a match at your own dynamics or with the drive knob up.

### Input calibration (`cal`)

A capture learns how the gear reacts to the level it was fed, but interfaces digitise the same
pickup several dB apart (their instrument inputs clip anywhere from ~+8 to +20 dBu). Calibrated NAM
files declare `metadata.input_level_dbu` — the dBu that hit 0 dBFS during training — and the rig
knows the interface's own level (utility → input → `lvl`, persisted as
`voidstar.qualia.looper.interfaceDbu`, default **+12 dBu**, the NAM plugin's default). The
correction is `interface dBu − capture dBu` (`calTrimFor()`, clamped ±24 dB), the same one the NAM
plugin's "calibrate input" applies.

- **On by default** (`amp.cal: true`; anything but an explicit `false` counts as on, so old tones
  and qualems pick it up). It scales only `ampDrive` — what goes **into** the model — never the dry
  blend, and `gain` stays the performer's relative drive on top. For hot steel/guitar pickups into
  a clean capture, this is what keeps the capture as clean as its creator heard it.
- The trim rides with the **capture** (`ampInputDbu`, set in `setAmpModel`); the interface level is
  **hardware**, so it lives outside the strip config (not in tones or qualems) and reaches the strip
  via `looper-audio.setInterfaceLevel()` → `strip.setInterfaceLevel()`, surviving strip rebuilds.
- **Never invisible:** the amp loader line states the capture's level and the exact dB applied (or
  `cal off`); a capture with no declared level gets exactly 1 and says "uncalibrated". Captures
  saved to the amp library before this existed were stored already-parsed without the field —
  re-load the `.nam` once to pick it up.

Sample rate is reported but not corrected — the loader line flags a capture trained at a rate other
than the context's, since that shifts its frequency response.

### Capture gear type & the tone layer

NAM metadata can declare **what** was captured (`gear_type`: amp · pedal · pedal_amp · amp_cab ·
amp_pedal_cab · preamp · studio). The parser carries it through as `parsed.gearType`
(`isFullRigGearType()` in `neural-amp-model.js` names the "cab is baked in" set: `amp_cab`,
`amp_pedal_cab`, `studio`), and the rig's **tone layer** (`looper.js`) uses it the first time a
capture is selected: a full-rig capture bypasses the cab + eq stages (stacking a cab IR on a
baked-in cab double-filters), an amp/pedal capture engages the cab, and files with no metadata
(GuitarML/AIDA-X, older NAM) change nothing. The applied default shows in the loader line and the
status toast — never invisible, same rule as `norm`.

That default only fires **once per capture**, because every tone tweak (amp/eq/cab on/off, params,
`norm`, cab IR choice) is remembered **per amp** (`voidstar.qualia.looper.ampTones`, keyed by amp
library id) — re-selecting a capture restores exactly the eq/cab/knobs last used with it, so the
gear-type guess is just the seed and the performer's override sticks. On top of that sit **named
tone presets** (`tone-presets.js` + the tone zone's subhead select/`+`/drawer): the whole
amp + eq + cab trio — stage state plus amp/cab library *pointers* — saved, renamed, exported and
imported as `.tone.json` (pointers only; the heavy bytes travel in `.qualem.zip` bundles, and a
missing pointer leaves the current capture, the qualem policy). `qualia.rig.tone/saveTone/tones`
expose them to the code API.
- `scripts/check-nam-wavenet.mjs` (in `npm run check`) drives the real worklet + real `.wasm`
  against an independent reference forward pass across both schemas, gated layers, chained layer
  arrays and padded channel counts, and asserts the refusal paths.

---

## The vox stack

Tuned mainly for **intelligible spoken narration** during a set (vocoder), plus harmony and
pitch/formant effects. References the performer's interest in Imogen Heap / Daft Punk / Kavinsky
vocal textures.

### vocoder.js — the vox hub (largest audio file)

A channel vocoder (mic modulator, internal oscillator/noise carrier) tuned for intelligibility,
plus host for the harmonizer's two engines. Owns its own private `AudioContext`. Master clarity
chain: `outBus → lowcut → mud → presence → de-esser → comp → outputGain → limiter → muteGate →
destination`. The mic capture asks for stereo (`channelCount: {ideal: 2}`) and the panel's `chan`
select (`micChannel`: mix / ch 1 / ch 2) can take a single input of a stereo interface — pairs
with the rig's ch 1/ch 2 input mode so a 2-in device splits rig ↔ vox. A clever pattern throughout: **sidechains drive `AudioParam`s directly** (the
de-esser sidechain feeds `deEsser.gain`; the noise-gate sidechain feeds the carrier VCAs) rather
than gating audio. Pitch tracking is a rAF `autoCorrelate` loop. `createVocoder(...)` exposes
lifecycle, a mixer surface, `getConfig/setConfig` (folds in harmonizer), and a `feedAnalyser`
that `page-init` adopts into `audio.js` as the `'vocoder'` source.

> It's ~1,500 lines doing DSP + harmonizer integration + pitch tracking + mic/preset pickers +
> draggable UI + persistence. Extraction targets (backlog): the clarity-chain builder, the per-band
> bank builder, the duplicated panel-drag block, and reuse of `limiter.js`.

### harmonizer.js — the music theory brain (no audio nodes)

Decides *which notes* the vocoder sounds (chord/keys/track modes) and the autotune/voicing logic —
but owns **zero audio nodes**. Pure functions: `QUALITIES`, `SCALES`, `VOICINGS` (diatonic
degree-offset voicings), `snapToScale`, `getChord()`, `getShifts()`, `updatePitch(hz)` (with
boundary hysteresis so the lead note doesn't chatter). The standout module for testability.

### voice-shifter.js + worklets/formant-shift.js — formant-preserving pitch shift

The "voice" engine's back-end. Wraps two implementations behind one node interface and
**hot-swaps**: starts on the granular fallback (immediate audio), upgrades to the formant worklet
once it loads — callers never see the swap. `ensureModule` memoizes `addModule` per-context in a
`WeakMap`. The worklet is an STFT phase vocoder (FFT 2048 / 75% overlap) with a **stationary
formant envelope** — pitch moves, formants stay put. All scratch arrays are preallocated (no
per-frame allocation). Up to 6 FFTs/hop with active voices = the vox-engine's dominant cost.

### pitch-shift.js — the granular fallback

Two delay lines swept by looping ramp buffers, crossfaded with Hann windows; phase-locked for free.
Elegant and allocation-free at runtime. Documented limits: warble on sustained notes, no formant
preservation (formant control is a no-op until the worklet loads).

### pitch.js — monophonic pitch detection

`autoCorrelate(buf, sampleRate, fMin, fMax)` → Hz or −1. Normalized autocorrelation (works for
quiet mics), octave-error guard, parabolic interpolation for sub-sample accuracy. **Easy win:** it
allocates a `Float32Array` every call and is called per-frame — hoist the scratch buffer
(backlog).

---

## app-capture.js — another app's audio as a source

`createAppCapture({ onChange })` lets Spotify, a YouTube tab, or any other app
drive the visuals. `start()` opens the browser's share picker
(`getDisplayMedia`, voice processing off, `systemAudio: 'include'`,
`selfBrowserSurface: 'exclude'`) and keeps only the **audio track**, wired into an
analyser in a private ctx that page-init adopts as the `'app'` source (a member of
`'mix'` and `'all'`, like `'file'`; turning it on auto-bumps `off → mix` /
`mic → all`). It is **never routed to `destination`**: the app is already playing
through the speakers, so monitoring here would double it. It still lands in the
recordable mix via the usual analyser tap. Chromium requires a video track, so a
1 fps / 320 px one is requested and left running unread. The browser's own *Stop
sharing* bar ends the source (`ended` → `stop()`). UI: the *capture app audio…*
row in the deck panel.

What works where (the picker decides; a stream with no audio track throws a
"turn on Share audio" error):

| Browser / OS | Tab audio | System / desktop-app audio |
|---|---|---|
| Chrome / Edge, Windows & ChromeOS | yes | yes (*Entire screen* + *Share system audio*) |
| Chrome / Edge, macOS | yes | only on recent Chrome + macOS 13+; otherwise no |
| Chrome / Edge, Linux | yes | no (use a PulseAudio/PipeWire monitor as the mic) |
| Firefox, Safari, any mobile browser | no | no |

So the universal route is the Spotify **web player in another tab**. On macOS,
*window* / *entire screen* audio (the Spotify desktop app) has been seen arriving
pitched down and garbled with the tempo intact: the signature of a stream whose
real rate is higher than the format it reports, with the excess blocks dropped.
That is upstream of qualia and can't be repaired afterwards, so for grabs on a Mac
use a tab (or a loopback device). The capture label shows the track's reported
rate (e.g. `tab · … · 48k`) to help spot this. For a native
app where the picker offers no system audio, a loopback device (BlackHole /
Loopback on macOS, VB-Cable on Windows, a Pulse/PipeWire monitor on Linux)
selected as the ordinary mic input does the same job. The Spotify Web API can't
help: it exposes no audio stream, and its audio-analysis endpoints are closed to
new apps.

**Lookback ring (grab into the deck).** While a capture runs, the source also
feeds (via `stream-ring.js`'s `attachRing`) the looper's recorder worklet (`worklets/looper-recorder.js`, never armed
here — only its always-on ~40 s ring is used) through a 0-gain sink to
`destination` that just keeps it pulled. `grab(seconds)` posts back the last N
seconds as per-channel `Float32Array`s; page-init hands them to the deck's
`filePlayer.loadBuffer()` (loop on) — the *grab last Ns* button / `⇧O` /
`padActions.deckGrab`. Cost: one block copy per render quantum on the audio thread
and ~15 MB while capturing; `stop()` posts `dispose` so the ring is freed. Nothing
runs when capture is off.

---

## audio-file.js — play an existing track through the signal

`createAudioFilePlayer({ onFeedChange, onState })` decodes an audio file
(mp3/wav/m4a/ogg/flac — a `File`/`Blob`, `ArrayBuffer`, or CORS-reachable URL)
into an `AudioBuffer` and plays it back with a real transport
(`play`/`pause`/`seek`/`setLoop`/`setLevel`). It's the "run a finished track
through qualia" path — a projected set built around a recording, with the rig
played live over the top. Textbook instance of the two audio conventions: a
**private `AudioContext`** (so it reaches the speakers without entangling the
analysis path or Strudel's mute-patch), a `makeLimiter` **brickwall before
destination**, the output tagged `__qualiaBypassMute`, and an analyser teed off
the bus so `page-init` can `audio.adoptAnalyser(ctx, analyser, 'file')` — which
makes the track drive the visuals and land in recordings for free. The feed is
adopted **only while it's actually sounding** (`onFeedChange` fires on every
play/pause/stop/natural-end), gated like every source by the current audio
mode's filter (`'file'` is a member of `'mix'` and `'all'`). Pressing play in the
UI auto-bumps `audioMode: 'off' → 'mix'` (or `'mic' → 'all'`) so it's turn-key.

The player's UI (picker + drag-drop, transport, scrubber, level, and the two
session toggles below) lives in its own draggable **deck panel** (`#deck-panel`,
toggled by the `deck` topbar button) — a floating window like strudel/vox/mixer,
wired through `makeDraggablePanel('deck', …)`, not in the lower audio HUD card.

A `BufferSourceNode` is single-shot, so pause/seek are modelled by holding the
buffer and tracking a play offset (`start(0, offset)`, `startTime = now −
offset`); nothing runs on the audio thread and a ~10 Hz timer only ticks while
playing, purely to push the scrubber position to the UI. `setPaused(on)` is the
page pause gate — it remembers whether the track was playing and resumes it on
unpause, so the transport rides the page's Space/pause. It also emits transport
edges (`onTransport('play'|'pause'|'stop'|'ended')`) that page-init uses to drive
a **playback-synced recording**. Exposed to the code API as `qualia.player.*`
(see [`qualia-code-api.md`](../docs/qualia-code-api.md)).

**Session recording (the deck-panel toggles).** *rec with play* records for
exactly the length of the track — page-init starts it in `onFilePlayClicked`
**before** `filePlayer.play()` so the clip catches the first sample, and the
track's `ended` edge stops it — no start/end trimming. `beginSyncTake` honors
**the capture mode selected on the rec button** rather than always forcing qfx:
`viewport` composites the qfx canvas, `tab` captures the full tab, and `obs`
drives OBS Studio over its WebSocket. In the in-page modes (`viewport`/`tab`)
`pauseSyncTake`/`resumeSyncTake` mirror the transport onto the recorder
(`recorder.pause()`/`resume()`, which freeze the muxed timeline) and the take is
forced to auto-save so no save-picker races the start. In `obs` mode the take
belongs to OBS: `beginSyncTake` calls `obsStartRecording()` **and waits for OBS
to confirm it's rolling** (the restart-capture settle + `StartRecord` round-trip,
via `waitForObsRecording`) before playback begins — so nothing plays into a
not-yet-recording OBS, and if OBS never confirms the play is held. An OBS take
keeps rolling through a track pause (the stem stays aligned by not pausing
either) and the `ended`/`stop` edge stops OBS. The one-button modifiers apply per
what each mode can use (mirroring `refreshRecordModeBtn`): **auto-⛶** →
fullscreen for `viewport` and `obs` (tab's async share-picker can't compose with
the fullscreen gesture); **auto-zen** → hide the HUD for `viewport` only (never
OBS, where the HUD is the point of recording, nor tab).

*sync strudel* co-starts the Strudel REPL with the deck: pressing deck ▶ evaluates
and rolls the Strudel pattern too (`startSyncStrudel`, opening the panel first if
it's closed), so the backing track and the live-coded groove start on one button.
Strudel loops rather than running a linear transport, so a deck *pause* leaves it
playing and only a deck stop/`ended` stops it (`stopSyncStrudel`) — and only when
this deck press is what started it, never a Strudel the user rolled by hand.

*+ rig stem* captures the rig ALONE alongside the full-mix video, for a DAW stem
that lines up with the video. It's grabbed as raw Float32 PCM **off the audio
thread** by the tiny `pcm-tap` AudioWorklet, attached to the rig's passthrough
analyser in the rig's own ctx via `audio.getStemNode('rig')` — **exactly the
rig's contribution to the full mix** (same signal `getStemStream` taps). At stop,
`stem-recorder.js` writes it as a lossless 32-bit-float **WAV** (`wav.js`, no
network, works offline) or — when the deck panel's format selector is set to
**MP3** — transcodes that WAV through `ffmpeg.wasm` (`mp3-encode.js`, lazy ~31 MB
CDN core, `libmp3lame @ 320k`), falling back to the WAV (with a toast) if the
encoder can't load. `MediaRecorder` can't emit WAV/MP3, which is why the stem
takes the PCM path rather than the video's muxed encoder. Both `getStemNode` and
`getStemStream` are deliberately *not* gated by the source filter (the rig still
plays into the mix while you tap its stem). Open the rig capture first, or the
stem reports "no rig signal".

### Lick practice (the deck's *practice* section)

For learning a lick or a steel solo: loop a region, slow it down with the pitch
held, transpose, and ramp the speed back up. Pure math lives in
`deck-practice.js` (checked by `scripts/check-qualia-deck-practice.mjs`); the
engine is `audio-file.js`; the controls are page-init's *Lick practice* block.

- **A/B region** — `A` / `B` buttons set a marker at the playhead (`B` also turns
  loop on and jumps back to A), the handles on the waveform drag, and shift-drag
  across the waveform draws a fresh region. The region only bites while *loop* is
  on. It plays from a short **copy** of the region with the looper's 8 ms
  equal-power seam baked into the tail (real pre-roll before A when there is
  some), so the wrap never clicks and the stretcher only ever holds a few seconds.
  Copies are cached per (track, A, B).
- **Speed** 25–150 % (slider + 50/65/75/85/100 chips) and **pitch lock**
  (default on). Two playback paths, picked per play: a plain `BufferSource`
  (rate 1, or any rate with pitch lock off = varispeed — half speed is an octave
  down) and **signalsmith-stretch** (`looper-stretch.js`) in buffer mode when the
  pitch has to be held or moved. The stretch node is created lazily on first need
  and left inactive otherwise. Speed / lock / transpose changes apply in place
  (`playbackRate` or a `schedule()` at the live head) unless the path changes, in
  which case the source restarts at the head. The head position is analytic on
  both paths (anchor + elapsed × rate, wrapped in the loop window).
- **Transpose** ±12 semitones, always through the stretcher (with lock off the
  stretcher also applies the varispeed drop, so lock off sounds the same on both
  paths).
- **Speed trainer** — counts loop wraps on the 10 Hz UI tick; every *N* passes it
  adds the step (+2/5/10 %) until the target speed, then switches itself off.
- **Grab** — a source picker (`app` / `mic in`) plus a length (5–40 s). `app` reads
  the share-picker capture's ring (see *Lookback ring* under app-capture.js above).
  `mic in` reads a ring on qualia's own mic input (`createStreamRing` on
  `audio.getMicStream()`, `stream-ring.js`), which is the route for a native
  app through a loopback device: Spotify → a macOS Multi-Output Device (speakers +
  BlackHole 2ch, both 48 kHz) and BlackHole picked as the qualia mic, with the mic
  strip's output faded/muted so it isn't monitored twice (reactivity and the ring
  tap pre-fader). The mic ring exists only while `mic in` is selected and the mic is
  open. A 1 s check re-attaches it when the device changes.

Speed and transpose are **session-only on purpose** (a deck left at 65 % must
never surprise a gig); pitch lock, the trainer setup, the grab length and the
section's open state persist with the page settings. Code API:
`qualia.player.speed / pitchLock / transpose / region / trainer`.

## modem.js — dial-up modem tone simulator

A performance sound-generator (not part of the reactivity engine) that emulates an analog
voiceband modem: dial tone, DTMF dialing, the 2100 Hz answer tone (ANSam), the V.8 handshake
warble, the V.34 line-probe chord, and the V.32 (9600 bps) data carrier — plus **honest 300-baud
FSK** that transmits real bytes as audible, decodable bleeps. A textbook instance of the two audio
conventions below: it owns a **private `AudioContext`** (like the vocoder, so it never entangles
Strudel's mute-patch), hangs a `makeLimiter` brickwall before its destination, tags the output
`__qualiaBypassMute`, and tees an analyser off its bus. `page-init` adopts that analyser as the
`'modem'` source **only while it's audible** (an `onFeedChange` callback fires at the start and end
of every sound), so the chirps drive the visuals and record like every other source.

Nothing runs on the audio thread — each `command`/`data`/`connect`/`whistle` call builds a timeline
of oscillator + bandpassed-noise nodes scheduled against `ctx.currentTime` (calls queue after one
another so sequences don't overlap), and state changes fire a `qualia:modem` window event. All the
tone tables and the full API live in [`qualia-code-api.md`](../docs/qualia-code-api.md#modem-simulator-dial-up-tone-generator);
`page-init` gates it in the `'mix'`/`'all'` source filters and cuts it on pause.

---

## devices.js — mic/camera selection

`getStoredDeviceId(kind)`, `storeDeviceId(kind, id)`, and `wirePicker({...})` for hot-swap
`<select>` wiring (persistence, synthetic "same as main mic" leading option, etc.). Clean and
well-parameterized. The `getUserMedia` fallback ladder + `MIC_CONSTRAINTS` are currently duplicated
in `audio.js` and `vocoder.js` — a candidate to move here (backlog).

Camera **rotation + mirror persist per deviceId** (`video.js`, key
`voidstar.qualia.camTransforms`): they're physical properties of a camera, so switching between
e.g. the FaceTime cam and a sideways-clamped USB cam restores each one's own transform.
`page-init` calls `setActiveCamera(deviceId)` whenever a camera goes live; the `setRotation`/
`setMirror` setters then persist under that id. A first-seen camera keeps the current transform
(seeded as its entry), except a front/back facing flip still derives mirror from the lens.

---

## Conventions when working in audio code

- **Pick the right context.** New worklet-bearing DSP → the rig/looper native context. New
  Tone-scheduled rhythmic source → Tone's context. Something that must survive Strudel's mute →
  tag the output node `__qualiaBypassMute` (or use a private context like the vocoder).
- **Always add a limiter** before any new `destination` path.
- **Adopt an analyser** if it should drive visuals or be recorded.
- **No allocation / no large-buffer rebuilds on the audio thread or per knob tick.** Quantize and
  cache (see backlog for the existing churn spots).
- **Toggle by transparency, not reconnection,** to avoid clicks (the limiter and rig pedals model
  this) — *unless* the node delays the signal even when transparent (`DynamicsCompressor`
  lookahead, oversampled `WaveShaper` group delay). On a live monitoring path, take those out of
  the graph when off, masked by a short gain dip (the rig comp models this).
