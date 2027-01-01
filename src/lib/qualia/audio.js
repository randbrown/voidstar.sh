// Audio pipeline: WebAudio analyser → bass/mids/highs bands + bass-beat +
// highs-transient, both delivered through the QualiaField every frame.
//
// Lifted near-verbatim from cymatics:688–752,760–771,1733–1784. Three
// important differences:
//   1. State is per-instance, not global, so multiple harnesses can coexist
//      (and so the page can be torn down without leaking analysers).
//   2. The output is an AudioFrame object — not a pile of free vars. Fx code
//      reads `field.audio.bands.bass`, etc.
//   3. Multiple input sources can run in parallel — the mic input and the
//      Strudel master tap each own their own analyser (on their own
//      AudioContext) and we merge their per-band readings every tick. That
//      way audio reactivity follows pedal steel + a Strudel pattern at the
//      same time, instead of whichever subsystem flipped state last.
//
// Mic constraints disable browser DSP for the same reasons as cymatics:
//   - AGC pumping in loud rooms ruins the band envelopes.
//   - Android's VOICE_COMMUNICATION mode would fight a screen recorder.

import { emptyAudioFrame, ema, PLAYER_BINS } from './field.js';

// Duo sets: which adopted sources belong to which player. `a` is the rig side
// (live input, looper, freeze), `b` is vox — on a 2-in interface that's
// input 1 → rig, input 2 → vox (micChannel 'right'); on a 4-in interface a
// stereo player 2 can take inputs 3+4 (micChannel 'pair34').
export const PLAYER_SOURCES = { a: ['rig', 'looper', 'freeze'], b: ['vocoder'] };
import { makeLimiter, setLimiterEngaged } from './limiter.js';
import { openMicStream } from './devices.js';
import { registerContext, resumeContext } from './audio-unlock.js';

const MIC_CONSTRAINTS = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl:  false,
  // Capture stereo when the device offers it (so the input monitor + the
  // recordable mix are stereo). `ideal` so mono-only inputs don't fail.
  channelCount: { ideal: 2 },
};

const NS = 'voidstar.qualia.audio';
function lsGet(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch { return d; } }
function lsSet(k, v) { try { localStorage.setItem(k, String(v)); } catch {} }

export function createAudio() {
  const frame = emptyAudioFrame();

  // Source registry: id -> { ctx, analyser, freqBuf, timeBuf, bins,
  // ownsCtx, stream }. ownsCtx=true means we created the ctx (mic) and must
  // close it on remove; false means we adopted an external one (Strudel) and
  // must leave it intact for its owner.
  const sources = new Map();
  let micId = null;

  // ── Clip / level metering ────────────────────────────────────────────────
  // Per-source peak + clip flags are computed in tick() from the same
  // time-domain buffer already read for the bands/RMS — no extra analyser
  // reads. A "rail hit" (a sample pinned at the 0 or 255 byte extreme) means
  // the signal touched full scale, i.e. it is clipping or right on the edge.
  // Each hit lights a per-source flag held for CLIP_HOLD seconds so brief overs
  // stay visible. The aggregate drives the topbar CLIP light; the per-source
  // peak + flag drive the mixer's channel meters and clip LEDs. Metering runs
  // for EVERY active source, even ones filtered out of the reactivity mix — a
  // source dropped from the visuals still plays to the speakers and can clip.
  const CLIP_HOLD = 0.5;                 // seconds a clip stays flagged
  const METER_IDS = ['mic', 'rig', 'looper', 'freeze', 'strudel', 'sequencer', 'vocoder'];
  const _levelsOut = {};                 // reused object — getLevels() never allocates
  const clipListeners = new Set();
  let _anyClip = false;
  function onClipChange(fn) { clipListeners.add(fn); return () => clipListeners.delete(fn); }
  function notifyClip(v) {
    if (v === _anyClip) return;
    _anyClip = v;
    clipListeners.forEach(fn => { try { fn(v); } catch {} });
  }
  function isClipping() { return _anyClip; }
  // Per-source { peak:0..1, clipping:bool } for every meterable id. Absent
  // sources read as silent. Fills (and returns) a reused object by default.
  function getLevels(out) {
    out = out || _levelsOut;
    for (const id of METER_IDS) {
      const s = sources.get(id);
      let e = out[id]; if (!e) e = out[id] = { peak: 0, clipping: false };
      e.peak = s ? (s.peak || 0) : 0;
      e.clipping = s ? !!s.clipping : false;
    }
    return out;
  }

  // When more than one source is active we need merged spectrum/waveform
  // buffers to expose a single Uint8Array to fx that read them directly
  // (chladni's lissajous, neural-field's audioOn check). With a single
  // source we just point frame.spectrum/waveform at that source's buffers.
  let combinedFreqBuf = null;
  let combinedTimeBuf = null;

  // State-change listeners — fired whenever the source set changes (mic
  // start/stop, Strudel adopt/release). Page UI subscribes so the topbar
  // button stays consistent regardless of which subsystem flipped state.
  const listeners = new Set();
  function notify() {
    const snap = {
      enabled: sources.size > 0,
      source: describeSources(),
      sources: Array.from(sources.keys()),
      micId,
    };
    listeners.forEach(fn => { try { fn(snap); } catch {} });
  }
  function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

  // Live input channel: the mic/instrument input as a first-class mixer
  // channel with a PRE gain and a POST (output) fader + mute.
  //   mic → preGain (mic gain) → analyser (reactivity + merged mix buffers)
  //                            → monitorGain (output fader × mute) → limiter → speakers
  // The PRE gain (`inputGain`) scales everything the mic feeds — reactivity,
  // the speaker monitor, and the recording — so a quiet room mic can be driven
  // into the visuals. The POST fader/mute (`inputLevel`/`inputMuted`) gate the
  // OUTPUT only (speaker monitor + the mic's per-source gain on the
  // recordable-mix bus): muting drops the mic from what you hear and what's
  // recorded, but reactivity keeps reading it. That's the multi-performer
  // stage case — the room mic drives the visuals in 'all' mode while only the
  // performer's own rig/strudel reach the PA. All three values persist. OFF by
  // default (output level 0) — raising it on speakers can feed back, so it's a
  // deliberate move. One shared channel drives every UI that exposes it
  // (audio panel + mixer 'mic' strip).
  let inputLevel = (() => { const v = parseFloat(lsGet(`${NS}.inputLevel`, '0')); return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0; })();
  let inputMuted = lsGet(`${NS}.inputMuted`, '0') === '1';
  let inputGain  = (() => { const v = parseFloat(lsGet(`${NS}.inputGain`, '1')); return Number.isFinite(v) ? Math.max(0, Math.min(2, v)) : 1; })();
  // Brickwall limiter on the mic monitor — on by default. Persisted so the
  // protection survives reloads independent of whether the mixer ever opens.
  let inputLimiterOn = lsGet(`${NS}.inputLimiter`, '1') === '1';
  const inputListeners = new Set();
  function onInputChange(fn) { inputListeners.add(fn); return () => inputListeners.delete(fn); }
  function notifyInput() {
    const snap = { level: inputLevel, muted: inputMuted, gain: inputGain, limiter: inputLimiterOn, available: sources.has('mic') };
    inputListeners.forEach(fn => { try { fn(snap); } catch {} });
  }
  // Set-level fade multiplier (fade.js) — NOT persisted; folded into
  // effInput() so the monitor and the recording tap both ride a fade while
  // the analyser path (reactivity) deliberately keeps reading the mic —
  // visuals stay reactive through a fade-out.
  let _fadeScale = 1;
  // Effective audible/recorded level — the fader gated by mute.
  function effInput() { return (inputMuted ? 0 : inputLevel) * _fadeScale; }
  function rampGain(param, ctxRef, target, seconds = 0.03) {
    if (!param || !ctxRef) return;
    const t = ctxRef.currentTime;
    try {
      param.cancelScheduledValues(t);
      param.setValueAtTime(param.value, t);
      param.linearRampToValueAtTime(target, t + Math.max(0.03, seconds));
    } catch { try { param.value = target; } catch {} }
  }
  /** Set-level fade (fade.js): native long ramps on the monitor + rec tap. */
  function fadeTo(scale, seconds = 0) {
    _fadeScale = Math.max(0, Math.min(1, Number(scale) || 0));
    const m = sources.get('mic');
    if (m?.monitorGain) rampGain(m.monitorGain.gain, m.ctx, effInput(), seconds);
    const tap = recMixTaps.get('mic');
    if (tap?.gain && recMixCtx) rampGain(tap.gain.gain, recMixCtx, effInput() * inputGain, seconds);
  }
  // Speakers: ramp the mic's monitorGain to the effective level.
  function applyMonitor() {
    const m = sources.get('mic');
    if (m?.monitorGain) rampGain(m.monitorGain.gain, m.ctx, effInput());
  }
  // Pre gain: ramp the mic's preGain — feeds the analyser (reactivity), the
  // monitor, and (mirrored below) the recording.
  function applyPreGain() {
    const m = sources.get('mic');
    if (m?.preGain) rampGain(m.preGain.gain, m.ctx, inputGain);
  }
  // Recording: ramp the mic's per-source mix gain so the recording carries the
  // input at pre gain × output fader (gated by mute). The tap itself stays on
  // the raw getUserMedia stream (Android-safe) — it bypasses the mic-ctx graph,
  // so BOTH gains are re-applied here to keep the file matching the monitor.
  function applyInputToMix() {
    const tap = recMixTaps.get('mic');
    if (tap?.gain && recMixCtx) rampGain(tap.gain.gain, recMixCtx, effInput() * inputGain);
  }
  function applyInput() { applyPreGain(); applyMonitor(); applyInputToMix(); }
  function setInputLevel(v) {
    inputLevel = Math.max(0, Math.min(1, Number(v) || 0));
    lsSet(`${NS}.inputLevel`, inputLevel);
    // Raising the fader is a user gesture — a good moment to recover a mic
    // context that started suspended (so the monitor actually sounds).
    const m = sources.get('mic');
    if (effInput() > 0 && m?.ctx?.state === 'suspended') m.ctx.resume().catch(() => {});
    applyInput();
    notifyInput();
  }
  function setInputMuted(on) {
    inputMuted = !!on;
    lsSet(`${NS}.inputMuted`, inputMuted ? '1' : '0');
    applyInput();
    notifyInput();
  }
  function setInputGain(v) {
    inputGain = Math.max(0, Math.min(2, Number(v) || 0));
    lsSet(`${NS}.inputGain`, inputGain);
    applyInput();
    notifyInput();
  }
  function applyInputLimiter() {
    const m = sources.get('mic');
    if (m?.inputLimiter) setLimiterEngaged(m.inputLimiter, inputLimiterOn);
  }
  function setInputLimiter(on) {
    inputLimiterOn = !!on;
    lsSet(`${NS}.inputLimiter`, inputLimiterOn ? '1' : '0');
    applyInputLimiter();
    notifyInput();
  }
  function getInputLimiter() { return inputLimiterOn; }
  function getInput() { return { level: inputLevel, muted: inputMuted, gain: inputGain, limiter: inputLimiterOn, available: sources.has('mic') }; }
  // Back-compat aliases for the prior "mic monitor" API (level-only).
  const setMonitorLevel = setInputLevel;
  const getMonitor = () => ({ level: inputLevel, available: sources.has('mic') });
  const onMonitorChange = onInputChange;
  const notifyMonitor = notifyInput;

  // Joined description for back-compat callers that compared getSource()
  // against literal strings — 'off' | 'mic' | 'strudel' | 'mic+strudel'.
  function describeSources() {
    if (sources.size === 0) return 'off';
    return Array.from(sources.keys()).sort().join('+');
  }

  // Tunables (preset-driven by presets.js)
  let gain         = 1.0;
  let alpha        = 0.30;   // EMA factor on band values — higher = snappier
  let beatThresh   = 1.30;
  let beatCooldown = 340;   // ms; matches AUDIO_PRESETS.default

  // Source filter — null = all active sources contribute, Set = allow-list.
  // Caller-set via setSourceFilter; the page binds this to the audio-mode
  // selector so the user picks which streams (mic / strudel / both) feed
  // analysis. An ignored source's analyser is also not read each tick.
  /** @type {Set<string>|null} */
  let sourceFilter = null;

  // Beat / transient state. The running means (bassAvg/highsAvg) are used as
  // a noise-floor reference for transient detection; BAND_CEILING caps them
  // so a sustained-loud passage can't push the comparator into a region
  // where multiplicative beats are mathematically impossible.
  const BAND_CEILING = 0.65;
  const BEAT_DELTA_BASS  = 0.06;
  const BEAT_DELTA_HIGHS = 0.04;
  // Snare detection uses spectral-flux (fast-EMA minus slow-EMA): a true
  // onset detector that fires whenever the current level rises sharply
  // above the recent baseline, in both loud AND quiet sections.
  const SNARE_FLUX_THRESH = 0.018;
  // Same shape for the kick detector — without an onset gate, a sustained
  // bass tail (especially low-passed kicks like `bd.lpf(500)` whose
  // envelope sits above threshold for hundreds of ms) double-fires the
  // kick the moment the cooldown elapses. Flux > threshold means bass is
  // RISING right now, not just steady-loud.
  const KICK_FLUX_THRESH  = 0.025;
  // For the snare to fire, mids must be at least SNARE_BASS_RATIO of the
  // current bass level — guards against kick-drum click bleed into the mid
  // band double-firing the snare detector. Tuned conservatively: real
  // snares almost always have mids ≥ 60-70% of their bass content; kicks
  // typically have mids < 40% of bass during the transient.
  const SNARE_BASS_RATIO = 0.55;
  // Same idea for highs: kick clicks bleed into the high band too. Cymbals
  // and hats have highs ≫ bass; kicks have highs ≪ bass. Without this gate
  // we get a "phantom" highs.active fire on every kick, which several
  // quales (Code, Fractal, Voidstar Logo) read as a separate visual event
  // and double-flash on top of the beat pulse.
  const HIGHS_BASS_RATIO  = 0.45;
  let bassAvg = 0, highsAvg = 0;
  let snareFastEma = 0, snareSlowEma = 0;
  let bassFastEma  = 0, bassSlowEma  = 0;
  let lastBeatMs = 0, lastMidsMs = 0, lastHighsMs = 0;

  function configureSource(src) {
    src.freqBuf = new Uint8Array(src.analyser.frequencyBinCount);
    src.timeBuf = new Uint8Array(src.analyser.fftSize);
    const hz = src.ctx.sampleRate / src.analyser.fftSize;
    const f2b = f => Math.max(0, Math.min(Math.round(f / hz), src.analyser.frequencyBinCount - 1));
    // Per-source bin ranges — sample rate / fftSize can differ between mic
    // ctx and Strudel ctx, so each source maps its own Hz windows to bins.
    src.bins = {
      bassLo:  f2b(20),    bassHi:  f2b(250),
      midsLo:  f2b(250),   midsHi:  f2b(4000),
      highsLo: f2b(4000),  highsHi: f2b(12000),
      // Snare body 500–2500 Hz (lower bound at 500 keeps kick-drum
      // harmonics from false-triggering the snare/clap detector).
      snareLo: f2b(500),   snareHi: f2b(2500),
    };
    // Log-spaced bar edges for the per-player spectrum (40 Hz – 12 kHz).
    // Only built for sources that belong to a player.
    src.player = PLAYER_SOURCES.a.includes(src.id) ? 'a'
               : PLAYER_SOURCES.b.includes(src.id) ? 'b' : null;
    if (src.player) {
      const edges = new Uint16Array(PLAYER_BINS + 1);
      for (let i = 0; i <= PLAYER_BINS; i++) {
        edges[i] = f2b(40 * Math.pow(12000 / 40, i / PLAYER_BINS));
      }
      // Keep every bar at least one bin wide (low bars collapse at small FFTs).
      for (let i = 1; i <= PLAYER_BINS; i++) if (edges[i] <= edges[i - 1]) edges[i] = edges[i - 1] + 1;
      src.playerEdges = edges;
    }
  }

  // Per-player scratch (raw, pre-smoothing) — reused every tick.
  const playerRaw = {
    a: { bass: 0, mids: 0, highs: 0, rmsAcc: 0, rmsN: 0, spec: new Float32Array(PLAYER_BINS), live: false, fast: 0, slow: 0, lastBeat: 0 },
    b: { bass: 0, mids: 0, highs: 0, rmsAcc: 0, rmsN: 0, spec: new Float32Array(PLAYER_BINS), live: false, fast: 0, slow: 0, lastBeat: 0 },
  };
  function accumulatePlayer(src, bass, mids, highs) {
    const r = playerRaw[src.player];
    r.live = true;
    if (bass  > r.bass)  r.bass  = bass;
    if (mids  > r.mids)  r.mids  = mids;
    if (highs > r.highs) r.highs = highs;
    const tb = src.timeBuf;
    for (let i = 0; i < tb.length; i++) { const v = (tb[i] - 128) / 128; r.rmsAcc += v * v; }
    r.rmsN += tb.length;
    const e = src.playerEdges, fb = src.freqBuf, sp = r.spec;
    for (let i = 0; i < PLAYER_BINS; i++) {
      const lo = e[i], hi = Math.min(e[i + 1], fb.length);
      let m = 0;
      for (let k = lo; k < hi; k++) if (fb[k] > m) m = fb[k];   // peak per bar: reads as a spectrum, not mush
      const v = m / 255;
      if (v > sp[i]) sp[i] = v;
    }
  }
  function finishPlayers(dt) {
    const decay = Math.pow(0.001, dt);
    const now = performance.now();
    for (const key of ['a', 'b']) {
      const r = playerRaw[key], out = frame.players[key];
      out.beat.pulse *= decay;
      out.live = r.live;
      const bass = Math.min(r.bass * gain, 1), mids = Math.min(r.mids * gain, 1), highs = Math.min(r.highs * gain, 1);
      out.bands.bass  = ema(out.bands.bass,  bass,  alpha);
      out.bands.mids  = ema(out.bands.mids,  mids,  alpha);
      out.bands.highs = ema(out.bands.highs, highs, alpha);
      out.bands.total = ema(out.bands.total, (bass + mids + highs) / 3, alpha);
      out.rms = r.rmsN ? Math.sqrt(r.rmsAcc / r.rmsN) : 0;
      // Spectrum bars: fast attack, gentle fall — legible from across a room.
      const sp = out.spectrum;
      for (let i = 0; i < PLAYER_BINS; i++) {
        const v = Math.min(1, r.spec[i] * gain);
        sp[i] = v > sp[i] ? v : sp[i] + (v - sp[i]) * Math.min(1, dt * 6);
      }
      // Onset pulse: same fast/slow flux idea as the main kick detector, but
      // on the player's whole level — a pick attack or a sung consonant, not
      // just kicks (a duo partner may never play anything bass-heavy).
      const lvl = (r.bass + r.mids + r.highs) / 3;
      r.fast = 0.55 * r.fast + 0.45 * lvl;
      r.slow = 0.94 * r.slow + 0.06 * lvl;
      out.beat.active = r.live && r.fast - r.slow > 0.02 && lvl > 0.04 && now - r.lastBeat > beatCooldown * 0.6;
      if (out.beat.active) { r.lastBeat = now; out.beat.pulse = 1; r.slow = r.fast; }
      r.bass = r.mids = r.highs = r.rmsAcc = 0; r.rmsN = 0; r.live = false;
      r.spec.fill(0);
    }
  }

  function refreshFrameBuffers() {
    if (sources.size === 0) {
      frame.spectrum = frame.waveform = null;
      combinedFreqBuf = combinedTimeBuf = null;
      return;
    }
    if (sources.size === 1) {
      const only = sources.values().next().value;
      frame.spectrum = only.freqBuf;
      frame.waveform = only.timeBuf;
      combinedFreqBuf = combinedTimeBuf = null;
      return;
    }
    // Multi-source: allocate combined buffers sized to the longest of each
    // kind. Per-tick we merge into these (max for spectrum, summed-around-
    // 128 for waveform). Sources with shorter buffers get nearest-neighbor
    // sampled into the merged length.
    let maxFreq = 0, maxTime = 0;
    for (const s of sources.values()) {
      if (s.freqBuf.length > maxFreq) maxFreq = s.freqBuf.length;
      if (s.timeBuf.length > maxTime) maxTime = s.timeBuf.length;
    }
    combinedFreqBuf = new Uint8Array(maxFreq);
    combinedTimeBuf = new Uint8Array(maxTime);
    frame.spectrum = combinedFreqBuf;
    frame.waveform = combinedTimeBuf;
  }

  function avgBins(buf, lo, hi) {
    let s = 0;
    for (let i = lo; i < hi; i++) s += buf[i];
    return s / Math.max(1, hi - lo);
  }

  async function removeSource(id) {
    const src = sources.get(id);
    if (!src) return;
    detachFromRecordableMix(id);
    releaseStem(id);
    try { src.preGain?.disconnect(); } catch {}
    try { src.monitorGain?.disconnect(); } catch {}
    if (src.stream) { try { src.stream.getTracks().forEach(t => t.stop()); } catch {} }
    if (src.ownsCtx && src.ctx) { try { await src.ctx.close(); } catch {} }
    sources.delete(id);
    refreshFrameBuffers();
    if (id === 'mic') notifyMonitor();   // monitor availability changed
    // Only reset running averages once *all* inputs are gone — when one
    // source drops out we'd rather let the EMAs re-adapt to the surviving
    // signal than zero everything and re-floor.
    if (sources.size === 0) resetState();
  }

  // ── Recordable mix ─────────────────────────────────────────────────────
  // The screen recorder needs a single MediaStream containing audio from
  // active sources (mic + strudel + sequencer + …) so the saved file
  // matches what the user hears. Each source lives in its own
  // AudioContext, and cross-context audio nodes can't be connected
  // directly, so two bridging strategies cover the two source shapes:
  //   - Sources we own a raw MediaStream for (mic from getUserMedia):
  //     read that stream directly via MediaStreamAudioSourceNode in the
  //     mix ctx. One bridge, simple and robust — observed to be far more
  //     reliable on Android Chrome than the analyser-tap path below.
  //   - Sources where we only adopt an analyser (strudel, sequencer,
  //     vocoder): in the source's own ctx, connect the analyser to a
  //     MediaStreamAudioDestinationNode, then pull that stream into a
  //     MediaStreamAudioSourceNode in the mix ctx. AnalyserNode is a
  //     transparent passthrough so this taps the audio non-destructively.
  //
  // The mix bus respects sourceFilter — same allow-list the analyser uses.
  // So `audioMode: 'mic'` puts mic-only in both the reactivity AND the
  // recording; `mix` records strudel+seq without mic; `all` records
  // everything; `off` records silence. This matters on a phone-with-
  // speakers setup where the mic catches strudel coming back through the
  // device speaker — without the filter, the recording carried BOTH the
  // direct strudel tap and the mic-captured-strudel (with phone-speaker-
  // mic latency), audible as an echo. With the filter, mic-only mode
  // records only the mic stream so there's no doubled signal. (The mic
  // can still catch strudel from the speaker; for fully clean output the
  // user wears headphones or selects 'mix'.)
  //
  // The mix bus is built lazily on first recorder access and refreshed
  // when sources or the filter change so an in-flight recording picks up
  // newly started mic/strudel/sequencer (and drops sources the user
  // filtered out) without re-attaching the recorder track.
  let recMixCtx  = null;
  let recMixDest = null;
  /** sourceId -> { tapDest? (in source ctx), mixSrc (in mix ctx), gain, analyser? } */
  const recMixTaps = new Map();

  function isRecordable(id) {
    return sourceFilter === null || sourceFilter.has(id);
  }

  function ensureRecordableMix() {
    if (!recMixCtx) {
      recMixCtx  = registerContext(new (window.AudioContext || window.webkitAudioContext)());
      recMixDest = recMixCtx.createMediaStreamDestination();
    }
    if (recMixCtx.state === 'suspended') recMixCtx.resume().catch(() => {});
    // Drop taps for sources removed since we last synced OR newly excluded
    // by the source filter. `Array.from` so we can mutate recMixTaps during
    // the loop.
    for (const id of Array.from(recMixTaps.keys())) {
      if (!sources.has(id) || !isRecordable(id)) {
        detachFromRecordableMix(id);
      }
    }
    for (const [id, src] of sources) {
      if (recMixTaps.has(id) || !src.ctx) continue;
      if (!isRecordable(id)) continue;
      try {
        let mixSrc, tapDest = null, tappedAnalyser = null;
        if (src.stream) {
          // Mic path: take the original getUserMedia stream straight into
          // the mix ctx. Skipping the analyser-tap bridge avoids a known
          // class of cross-context-with-AnalyserNode silence bug on
          // Android Chrome where the inner stream produces zero audio.
          mixSrc = recMixCtx.createMediaStreamSource(src.stream);
        } else if (src.analyser) {
          // Strudel / sequencer / vocoder path: no raw MediaStream
          // available — tap the analyser into a stream-dest in the
          // source's own ctx and bridge from there.
          tapDest = src.ctx.createMediaStreamDestination();
          src.analyser.connect(tapDest);
          tappedAnalyser = src.analyser;
          mixSrc = recMixCtx.createMediaStreamSource(tapDest.stream);
        } else {
          continue;
        }
        const gain = recMixCtx.createGain();
        // The raw mic stream skips the mic graph (and its pilot notch), so it
        // gets its own here — recordings shouldn't carry the pilot either.
        let notch = null;
        if (src.stream) {
          notch = recMixCtx.createBiquadFilter(); tunePilotNotch(notch);
          mixSrc.connect(notch).connect(gain).connect(recMixDest);
        } else {
          mixSrc.connect(gain).connect(recMixDest);
        }
        recMixTaps.set(id, { tapDest, mixSrc, gain, notch, analyser: tappedAnalyser });
      } catch (err) {
        console.warn(`[audio] recordable-mix: could not tap source ${id}:`, err);
      }
    }
    // The mic's mix gain follows pre gain × output fader/mute (every other
    // source stays at unity). Apply it now so a tap built mid-session is at
    // level.
    applyInputToMix();
  }

  function detachFromRecordableMix(id) {
    const tap = recMixTaps.get(id);
    if (!tap) return;
    try { tap.gain.disconnect(); } catch {}
    try { tap.notch?.disconnect(); } catch {}
    try { tap.mixSrc.disconnect(); } catch {}
    // For analyser-tap sources, also drop the analyser→tapDest edge so a
    // strudel pattern that keeps playing after the recording stops doesn't
    // keep feeding an unused destination node.
    if (tap.analyser && tap.tapDest) {
      try { tap.analyser.disconnect(tap.tapDest); } catch {}
    }
    recMixTaps.delete(id);
  }

  // Close the mix bus once nothing needs it. Built lazily for a take, it used
  // to stay up for the rest of the page: an extra AudioContext (its own
  // CoreAudio output stream + render thread) plus a cross-context MediaStream
  // bridge per source, all still running hours after the last recording. The
  // recorder calls this when a take ends (its cloned tracks are already
  // stopped); the next take rebuilds the bus via resumeRecordableMix(). A
  // pinned bus (the playback-sync A/V follower streams it continuously) stays.
  let recMixPinned = false;
  function releaseRecordableMix() {
    if (!recMixCtx || recMixPinned) return;
    for (const id of Array.from(recMixTaps.keys())) detachFromRecordableMix(id);
    const ctx = recMixCtx;
    recMixCtx = null;
    recMixDest = null;
    try { ctx.close(); } catch {}
  }

  function getRecordableStream({ pin = false } = {}) {
    if (pin) recMixPinned = true;
    // Always materialise the mix bus, even if no sources are live yet.
    // The recorder attaches the mix track up front; sources that come
    // online mid-recording (user enables mic, hits play on strudel, etc)
    // flow through the existing track without needing the recorder to
    // re-attach.
    ensureRecordableMix();
    return recMixDest?.stream ?? null;
  }

  // ── Per-source stem stream ─────────────────────────────────────────────
  // A single source's audio as its OWN MediaStream, for recording a stem
  // (e.g. the rig) separately from the full recordable mix. Unlike the mix
  // bus this needs no cross-context bridge: the destination lives in the
  // source's own ctx, fed directly from its (passthrough) analyser. So the
  // stem is exactly that source's contribution to the mix — the same signal
  // the recordable mix taps for it. Deliberately NOT gated by sourceFilter:
  // you can pull a rig stem while the rig also plays into the full mix.
  const stemTaps = new Map();   // sourceId -> { dest, analyser, ctx }

  function getStemStream(sourceId) {
    const src = sources.get(sourceId);
    if (!src || !src.ctx || !src.analyser) return null;
    // Reuse a live tap if the source's analyser hasn't been swapped under us
    // (the rig re-adopts a fresh analyser each time its capture reopens).
    const existing = stemTaps.get(sourceId);
    if (existing && existing.analyser === src.analyser && existing.ctx === src.ctx) {
      return existing.dest.stream;
    }
    if (existing) releaseStem(sourceId);
    try {
      const dest = src.ctx.createMediaStreamDestination();
      src.analyser.connect(dest);
      stemTaps.set(sourceId, { dest, analyser: src.analyser, ctx: src.ctx });
      return dest.stream;
    } catch (err) {
      console.warn(`[audio] stem tap failed for ${sourceId}:`, err);
      return null;
    }
  }

  function releaseStem(sourceId) {
    const t = stemTaps.get(sourceId);
    if (!t) return;
    try { t.analyser.disconnect(t.dest); } catch {}
    stemTaps.delete(sourceId);
  }

  // The raw node + ctx for a source, so a caller can attach its own tap (e.g. a
  // PCM-capture AudioWorklet for a lossless WAV stem) directly to the source's
  // passthrough analyser — the same signal getStemStream taps, in the source's
  // own ctx. Like getStemStream, NOT gated by sourceFilter: the source keeps
  // playing into the full mix while its stem is tapped. Returns null if the
  // source isn't live (e.g. the rig capture isn't open).
  function getStemNode(sourceId) {
    const src = sources.get(sourceId);
    if (!src || !src.ctx || !src.analyser) return null;
    return { ctx: src.ctx, node: src.analyser };
  }

  // Resume the recordable-mix context (and the mic context, if any) — awaited
  // at record start so the first audio actually reaches the encoder. A
  // suspended mix ctx was a likely cause of intermittently-silent recordings.
  async function resumeRecordableMix() {
    ensureRecordableMix();
    const ps = [];
    // Bounded resumes (see audio-unlock.js): record-start is a user gesture so
    // these normally settle instantly, but a hung resume must never stall the
    // recorder's start path.
    if (recMixCtx) ps.push(resumeContext(recMixCtx));
    const m = sources.get('mic');
    if (m?.ctx) ps.push(resumeContext(m.ctx));
    await Promise.all(ps);
  }

  /** Start mic capture. Returns the chosen deviceId so callers can persist it. */
  async function start(deviceId) {
    await removeSource('mic');
    // Try the requested deviceId first; if it's stale (e.g. the mic was
    // unplugged since last session), the shared ladder falls back to the
    // browser default so a returning user isn't blocked by a missing device.
    const stream = await openMicStream(deviceId, MIC_CONSTRAINTS);
    const ctx = registerContext(new (window.AudioContext || window.webkitAudioContext)());
    // Awaiting getUserMedia above expires the user-gesture activation, so on
    // some platforms (notably macOS Chrome) the new context starts 'suspended'.
    // A realtime MediaStream still feeds the analyser while suspended — so the
    // visualizers react — but a suspended context won't drive its destination,
    // which silently kills mic monitoring. Resume it so output flows — bounded,
    // because with no activation at all (auto-boot) Chrome leaves the resume
    // promise pending forever and this whole start() would never return.
    // audio-unlock.js retries it on the first real gesture.
    await resumeContext(ctx);
    const analyser = ctx.createAnalyser();
    // Smaller FFT → less internal latency; lower smoothingTimeConstant
    // makes the analyser itself respond more quickly so beat transients
    // aren't washed out by its built-in temporal smoothing.
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.40;
    const micSource = ctx.createMediaStreamSource(stream);
    // Pilot notch — first thing after the capture, so a pedal-sense pilot
    // tone on one of the interface's inputs never reaches the reactivity
    // analyser, the monitor or the scope (see setPilotNotch).
    const pilotNotch = ctx.createBiquadFilter();
    tunePilotNotch(pilotNotch);
    // Pre gain — drives the mic into everything downstream (reactivity
    // analyser, speaker monitor, and — mirrored in applyInputToMix — the
    // recording).
    const preGain = ctx.createGain();
    preGain.gain.value = inputGain;
    micSource.connect(pilotNotch);
    pilotNotch.connect(preGain);
    const monitorGain = ctx.createGain();
    monitorGain.gain.value = effInput();
    monitorGain.__qualiaBypassMute = true;   // never silenced by the Strudel mute gate
    preGain.connect(monitorGain);
    // Brickwall limiter between the fader and the speakers so a hot input
    // transient can't clip the device output. Toggle/bypass from the mixer.
    const inputLimiter = makeLimiter(ctx, inputLimiterOn);
    monitorGain.connect(inputLimiter);
    inputLimiter.connect(ctx.destination);   // speaker monitor (post-limiter)
    // Bands + the merged mix waveform/spectrum tap POST the pre gain but PRE
    // the output fader/mute — so reactivity (and the mixer's mic meter) follow
    // 'mic gain' but keep reading a mic whose OUTPUT is faded down or muted.
    // That's what lets a room mic drive the visuals without being heard.
    preGain.connect(analyser);
    // A separate raw-input analyser feeds the rig scope only — a monitor that
    // still shows the untouched capture whatever the gains are doing.
    const scopeAnalyser = ctx.createAnalyser();
    scopeAnalyser.fftSize = 1024;
    scopeAnalyser.smoothingTimeConstant = 0.40;
    pilotNotch.connect(scopeAnalyser);
    const src = { id: 'mic', ctx, analyser, ownsCtx: true, stream, micSource, pilotNotch, preGain, monitorGain, inputLimiter, scopeAnalyser };
    configureSource(src);
    sources.set('mic', src);

    const track = stream.getAudioTracks()[0];
    const settings = track ? track.getSettings() : {};
    micId = settings.deviceId || deviceId || null;

    refreshFrameBuffers();
    // If a recordable mix is already live (e.g. recording started while the
    // user was strudel-only), tap the new mic source into it so the
    // recorder's existing audio track starts carrying mic audio.
    if (recMixCtx) ensureRecordableMix();
    applyMonitor();
    notify();
    notifyMonitor();
    return micId;
  }

  async function stop() {
    await removeSource('mic');
    micId = null;
    notify();
  }

  // ── pilot notch ──────────────────────────────────────────────────────────
  // Pedal sense (looper-audio.js) runs a pilot tone through a real volume
  // pedal and back into an interface input. The mic capture is usually the
  // same interface, so that tone would otherwise sit in the reactivity
  // analysis, the monitor and recordings. The rig tells us the frequency; a
  // notch is tuned to it while sense runs, and parked as a 0 dB peaking
  // band — an exact pass-through — when it doesn't.
  let pilotNotchHz = 0;
  function tunePilotNotch(node) {
    if (!node) return;
    try {
      if (pilotNotchHz > 0) { node.type = 'notch'; node.frequency.value = Math.min(pilotNotchHz, node.context.sampleRate * 0.49); node.Q.value = 12; }
      else { node.type = 'peaking'; node.gain.value = 0; }
    } catch {}
  }
  function setPilotNotch(hz) {
    pilotNotchHz = Number(hz) > 0 ? Number(hz) : 0;
    tunePilotNotch(sources.get('mic')?.pilotNotch);
    for (const tap of recMixTaps.values()) tunePilotNotch(tap.notch);
  }

  /** Adopt an externally-owned analyser+ctx. `sourceId` defaults to 'strudel'
   *  for back-compat; new sources (sequencer, future tone.js panels) pass
   *  their own id so each maintains its own slot in the source registry. */
  function adoptAnalyser(externalCtx, externalAnalyser, sourceId = 'strudel') {
    // Replace any prior source under this id without touching the others.
    if (sources.has(sourceId)) {
      detachFromRecordableMix(sourceId);
      releaseStem(sourceId);
      sources.delete(sourceId);
    }
    const src = { id: sourceId, ctx: externalCtx, analyser: externalAnalyser, ownsCtx: false };
    configureSource(src);
    sources.set(sourceId, src);
    refreshFrameBuffers();
    // Refresh the recordable-mix taps so a freshly adopted strudel /
    // sequencer / vocoder analyser feeds into an already-live recording.
    if (recMixCtx) ensureRecordableMix();
    notify();
  }

  function releaseAdopted(sourceId = 'strudel') {
    if (!sources.has(sourceId)) return;
    detachFromRecordableMix(sourceId);
    releaseStem(sourceId);
    sources.delete(sourceId);
    refreshFrameBuffers();
    if (sources.size === 0) resetState();
    notify();
  }

  function resetState() {
    frame.bands.bass = frame.bands.mids = frame.bands.highs = frame.bands.total = 0;
    frame.beat.active  = false; frame.beat.pulse  = 0;
    frame.mids.active  = false; frame.mids.pulse  = 0;
    frame.highs.active = false; frame.highs.pulse = 0;
    frame.rms = 0;
    bassAvg = highsAvg = 0;
    snareFastEma = snareSlowEma = 0;
  }

  function mergeFreqInto(out, src) {
    const sf = src.freqBuf;
    if (sf.length === out.length) {
      for (let i = 0; i < out.length; i++) if (sf[i] > out[i]) out[i] = sf[i];
    } else {
      const ratio = sf.length / out.length;
      for (let i = 0; i < out.length; i++) {
        const v = sf[Math.min(sf.length - 1, Math.floor(i * ratio))];
        if (v > out[i]) out[i] = v;
      }
    }
  }

  // Waveform is signed-around-128. We sum source contributions (each minus
  // 128), then add 128 back and clamp — this produces something close to
  // what a hardware mixer would feed to one analyser, so lissajous-style
  // visuals see both signals interfering instead of just the loudest.
  function mergeWaveformInto(out, src, isFirst) {
    const st = src.timeBuf;
    if (st.length === out.length) {
      if (isFirst) {
        out.set(st);
      } else {
        for (let i = 0; i < out.length; i++) {
          const sum = (out[i] - 128) + (st[i] - 128) + 128;
          out[i] = sum < 0 ? 0 : sum > 255 ? 255 : sum;
        }
      }
    } else {
      const ratio = st.length / out.length;
      for (let i = 0; i < out.length; i++) {
        const v = st[Math.min(st.length - 1, Math.floor(i * ratio))];
        if (isFirst) {
          out[i] = v;
        } else {
          const sum = (out[i] - 128) + (v - 128) + 128;
          out[i] = sum < 0 ? 0 : sum > 255 ? 255 : sum;
        }
      }
    }
  }

  /** Pull one frame of data from the analyser into `frame`. dt in seconds. */
  function tick(dt) {
    // Always decay pulses, even when audio is off — keeps them from getting
    // stuck on a non-zero value after stop().
    const decay = Math.pow(0.001, dt);
    frame.beat.pulse  *= decay;
    frame.mids.pulse  *= decay;
    frame.highs.pulse *= decay;

    if (sources.size === 0) {
      frame.beat.active  = false;
      frame.mids.active  = false;
      frame.highs.active = false;
      finishPlayers(dt);   // decays the per-player bands/bars to rest
      notifyClip(false);   // nothing playing ⇒ nothing clipping
      return;
    }

    // Per-source: read the analyser, compute raw band values [0..1], and
    // take the max across sources. Max keeps band values in [0,1] (sum
    // would push past it whenever both sources are even moderately loud)
    // while still letting either source individually drive reactivity.
    let rawBassPre0 = 0, rawMidsPre0 = 0, rawHighsPre0 = 0, rawSnarePre0 = 0;
    let rmsAcc = 0, rmsCount = 0;
    let firstWave = true;
    if (combinedFreqBuf) combinedFreqBuf.fill(0);

    // Source filter — explicit allow-list of source ids that contribute to
    // band aggregation. `null` (the default) means "all active sources".
    // Caller-set: the page wires this to the audio-mode button so the user
    // controls whether mic, strudel, both, or neither feed the analysis.
    // Skipping a filtered source here also skips the analyser read below.
    const filter = sourceFilter;
    let anyClip = false;
    for (const [id, src] of sources) {
      const inFilter = !filter || filter.has(id);
      // Time-domain is read for EVERY source (metering must see sources the
      // reactivity filter drops — they still reach the speakers). Peak + rail
      // detection ride the same pass; RMS still accumulates filtered-in only.
      src.analyser.getByteTimeDomainData(src.timeBuf);
      const tb = src.timeBuf;
      let peak = 0, rails = 0;
      for (let i = 0; i < tb.length; i++) {
        const u = tb[i];
        const v = (u - 128) / 128;
        const a = v < 0 ? -v : v;
        if (a > peak) peak = a;
        if (u <= 1 || u >= 254) rails++;       // pinned at full scale
        if (inFilter) rmsAcc += v * v;
      }
      if (inFilter) rmsCount += tb.length;
      src.peak = peak;
      // 2+ rail samples in a frame ⇒ real clipping (a lone extreme sample can
      // be coincidence). Hold the flag for CLIP_HOLD so brief overs stay lit.
      src.clipHold = (rails >= 2) ? CLIP_HOLD : Math.max(0, (src.clipHold || 0) - dt);
      src.clipping = src.clipHold > 0;
      if (src.clipping) anyClip = true;

      if (!inFilter) continue;   // metered above, but excluded from band/visual aggregation
      src.analyser.getByteFrequencyData(src.freqBuf);
      const b = src.bins;
      const bass  = avgBins(src.freqBuf, b.bassLo,  b.bassHi)  / 255;
      const mids  = avgBins(src.freqBuf, b.midsLo,  b.midsHi)  / 255;
      const highs = avgBins(src.freqBuf, b.highsLo, b.highsHi) / 255;
      const snare = avgBins(src.freqBuf, b.snareLo, b.snareHi) / 255;
      if (bass  > rawBassPre0)  rawBassPre0  = bass;
      if (mids  > rawMidsPre0)  rawMidsPre0  = mids;
      if (highs > rawHighsPre0) rawHighsPre0 = highs;
      if (snare > rawSnarePre0) rawSnarePre0 = snare;
      if (src.player) accumulatePlayer(src, bass, mids, highs);
      if (combinedFreqBuf) {
        mergeFreqInto(combinedFreqBuf, src);
        mergeWaveformInto(combinedTimeBuf, src, firstWave);
        firstWave = false;
      }
    }
    notifyClip(anyClip);
    finishPlayers(dt);

    // Apply user gain to all transient/visual paths. The transient detector
    // works on UNCLAMPED gained values (so headroom > 1 is fine, the
    // comparator runs against an EMA of the same gained signal). Visual
    // band levels are clamped to [0,1] because shaders expect that range.
    const rawBassPre  = rawBassPre0  * gain;
    const rawMidsPre  = rawMidsPre0  * gain;
    const rawHighsPre = rawHighsPre0 * gain;
    const rawSnarePre = rawSnarePre0 * gain;
    const rawBass  = Math.min(rawBassPre,  1);
    const rawMids  = Math.min(rawMidsPre,  1);
    const rawHighs = Math.min(rawHighsPre, 1);
    frame.bands.bass  = ema(frame.bands.bass,  rawBass,  alpha);
    frame.bands.mids  = ema(frame.bands.mids,  rawMids,  alpha);
    frame.bands.highs = ema(frame.bands.highs, rawHighs, alpha);
    frame.bands.total = ema(frame.bands.total, (rawBass + rawMids + rawHighs) / 3, alpha);

    // Time-domain RMS for fx that want raw signal energy independent of bands.
    frame.rms = Math.sqrt(rmsAcc / Math.max(1, rmsCount));

    // Beat detection. Running means use the PRE-gain raw values + a fast
    // adaptation rate (0.10 instead of 0.03) so the floor tracks recent
    // loudness within ~1 sec. The mean is then clamped to BAND_CEILING so
    // a sustained-loud passage can't push the comparator past where beats
    // can ever exceed it. Gating uses BOTH a multiplicative ratio AND an
    // additive delta — the additive term is what guarantees beats keep
    // firing on bass-heavy material where the mean approaches the signal.
    bassAvg  = 0.90 * bassAvg  + 0.10 * rawBassPre;
    highsAvg = 0.88 * highsAvg + 0.12 * rawHighsPre;
    // Snare flux: fast EMA tracks the current level (≈3 frames lag);
    // slow EMA tracks the long-term baseline (≈20 frames). Onsets push
    // fast above slow before slow catches up — that gap is the transient.
    snareFastEma = 0.55 * snareFastEma + 0.45 * rawSnarePre;
    snareSlowEma = 0.94 * snareSlowEma + 0.06 * rawSnarePre;
    // Same fast/slow EMA pair on bass for kick onset detection.
    bassFastEma  = 0.55 * bassFastEma  + 0.45 * rawBassPre;
    bassSlowEma  = 0.94 * bassSlowEma  + 0.06 * rawBassPre;
    const bassFloor  = Math.min(bassAvg,  BAND_CEILING);
    const highsFloor = Math.min(highsAvg, BAND_CEILING);
    const now = performance.now();

    // Onset gate: bassFlux > threshold means bass is rising fresh this
    // frame, not just sustained loud. Without this, a kick's lingering
    // tail re-crosses the threshold the moment the cooldown elapses and
    // fires a phantom second kick.
    const bassFlux = bassFastEma - bassSlowEma;
    frame.beat.active = bassFlux > KICK_FLUX_THRESH
                     && rawBassPre > bassFloor * beatThresh
                     && rawBassPre > bassFloor + BEAT_DELTA_BASS
                     && rawBassPre > 0.04
                     && now - lastBeatMs > beatCooldown;
    if (frame.beat.active) {
      lastBeatMs = now;
      frame.beat.pulse = 1;
      // Collapse flux on fire: slow EMA jumps to the current fast level so
      // the next fire requires bass to rise ABOVE this level, not just
      // hang at it. Without this snap-up, a long bd envelope (especially
      // low-passed kicks) keeps flux elevated for >1s — easily long
      // enough for the 280-600ms cooldown to elapse and fire a second,
      // third, fourth phantom kick on the same physical hit.
      bassSlowEma = bassFastEma;
    }

    // Snare/clap transient via spectral flux. Fires whenever the snare
    // band's fast level pops above the slow baseline by SNARE_FLUX_THRESH.
    // Works in both loud and quiet sections because both EMAs adapt with
    // the surrounding loudness — only the *shape* of the rise matters.
    //
    // Band-dominance gate: real snares/claps have most of their energy
    // above the bass band, so we require mids ≥ bass × SNARE_BASS_RATIO.
    // Without this, a kick's broadband click leaks into the mid band and
    // double-fires the snare detector (visible as 2× snare counts on a
    // bd-heavy pattern). Mirror of the hard-kick detector's bass-dominance
    // check, which guards the kick path the other way.
    const midCooldown = beatCooldown * 0.65;
    const snareFlux   = snareFastEma - snareSlowEma;
    const midsDominant = rawMidsPre >= rawBassPre * SNARE_BASS_RATIO;
    frame.mids.active = snareFlux > SNARE_FLUX_THRESH
                     && rawSnarePre > 0.03
                     && midsDominant
                     && now - lastMidsMs > midCooldown;
    if (frame.mids.active) {
      lastMidsMs = now;
      frame.mids.pulse = 1;
      // Same flux-collapse trick as the kick path — prevents a sustained
      // snare body from re-firing the moment its cooldown elapses.
      snareSlowEma = snareFastEma;
    }

    // Highs transient — looser threshold + shorter cooldown for hat / cymbal
    // hits. Same band-dominance guard as the snare path: cymbals/hats have
    // highs ≫ bass, kicks have highs ≪ bass, so requiring highs ≥ bass ×
    // HIGHS_BASS_RATIO keeps the kick's broadband click from firing this
    // detector and visually double-flashing.
    const hiThresh   = beatThresh   * 0.88;
    const hiCooldown = beatCooldown * 0.45;
    const highsDominant = rawHighsPre >= rawBassPre * HIGHS_BASS_RATIO;
    frame.highs.active = rawHighsPre > highsFloor * hiThresh
                      && rawHighsPre > highsFloor + BEAT_DELTA_HIGHS
                      && rawHighsPre > 0.04
                      && highsDominant
                      && now - lastHighsMs > hiCooldown;
    if (frame.highs.active) { lastHighsMs = now; frame.highs.pulse = 1; }
  }

  function setTunables(t) {
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    if (t.gain         != null) gain         = clamp(t.gain, 0.25, 4.0);
    if (t.ema          != null) alpha        = clamp(t.ema, 0.05, 0.60);
    if (t.thresh       != null) beatThresh   = clamp(t.thresh, 1.10, 2.50);
    if (t.cooldown     != null) beatCooldown = clamp(t.cooldown, 80, 1000);
  }
  function getTunables() {
    return { gain, ema: alpha, thresh: beatThresh, cooldown: beatCooldown };
  }

  function firstSource() {
    return sources.values().next().value || null;
  }

  /** Restrict which sources contribute to band aggregation AND to the
   *  recordable mix bus. Pass an array of source ids (e.g. ['mic'],
   *  ['strudel'], ['mic','strudel']) or [] to silence the analysis +
   *  recording entirely. Pass null to allow every active source. */
  function setSourceFilter(allowed) {
    sourceFilter = (allowed === null || allowed === undefined) ? null : new Set(allowed);
    // Re-sync the recordable-mix taps so an in-flight recording reflects
    // the new filter immediately — flipping audioMode from 'all' to 'mic'
    // mid-recording drops strudel from the saved audio without needing
    // the user to stop/restart. No-op when the mix bus hasn't been built
    // yet (no recording has been started).
    if (recMixCtx) ensureRecordableMix();
  }

  return {
    frame,
    start,
    stop,
    setPilotNotch,
    adoptAnalyser,
    releaseAdopted,
    tick,
    setTunables,
    getTunables,
    onChange,
    setSourceFilter,
    setInputLevel,
    setInputMuted,
    setInputGain,
    setInputLimiter,
    getInputLimiter,
    getInput,
    onInputChange,
    /** Set-level fade multiplier (fade.js) — native ramp, not persisted. */
    fadeTo,
    // Clip / level metering (single source of truth for the mixer + topbar).
    getLevels,
    onClipChange,
    isClipping,
    setMonitorLevel,
    getMonitor,
    onMonitorChange,
    isEnabled: () => sources.size > 0,
    hasSource: (id) => sources.has(id),
    getSources: () => Array.from(sources.keys()),
    getSource:       () => describeSources(),
    getCurrentMicId: () => micId,
    getMicStream:    () => sources.get('mic')?.stream ?? null,
    getRecordableStream,
    releaseRecordableMix,
    getStemStream,
    getStemNode,
    releaseStem,
    resumeRecordableMix,
    getAnalyser: () => firstSource()?.analyser ?? null,
    getCtx:      () => firstSource()?.ctx ?? null,
    // The live input's raw-capture analyser (scopeAnalyser), so the rig scope
    // can monitor the untouched signal whatever the gains are doing. Null when
    // the input isn't being captured. (The source's main `analyser` sits post
    // pre-gain / pre output-fader — it drives reactivity even while the mic's
    // output is muted.)
    getInputAnalyser: () => sources.get('mic')?.scopeAnalyser ?? null,
  };
}
