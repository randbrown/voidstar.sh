// Looper capture + playback engine. Records the selected audio input into an
// AudioBuffer with sample-accurate timing, snaps the loop region to Strudel
// grid boundaries, and plays it back phase-locked to those boundaries.
//
// Everything runs in the looper's own native AudioContext (like the mic in
// audio.js). We deliberately do NOT reuse Tone's context: Tone wraps a
// standardized-audio-context, whose objects the native `AudioWorkletNode`
// constructor rejects. A separate context is fine for sync because
// `getStrudelCyclePos()` is only ever used to form RELATIVE durations
// (boundary − pos)/cps, which are portable across contexts — both advance at
// one audio-second per real-second, the same reason the mic's own context
// stays phase-aligned. This mirrors the sequencer's "durations are portable"
// note (see sequencer.js computeAlignedStart / getSecondsUntilNextStrudelBoundary).
//
// Length: IN snaps to the next grid downbeat (preserves the prep bar);
// OUT rounds to the NEAREST grid boundary so a slow Stop is discarded.
// The trimmed loop is always an integer number of grid units (the per-track
// "snap" control).
//
// Alignment: the captured downbeat lands later than the IN boundary by the
// round-trip latency (output + input + acoustic + reaction). We bake a PAD of
// silence-headroom on both sides of the loop region into the stored buffer so a
// "nudge (ms)" offset can slide the loop window live (no re-record) to dial the
// take into the pocket. A diagnostic logs the measured first-transient offset.
//
// v1 is varispeed: fitting a take into N cycles changes playbackRate, so pitch
// shifts with speed. Pitch-preserving time-stretch is a future pass.

// Vite emits the worklet as a standalone asset and returns its URL — the
// processor loads into the AudioWorklet global scope, it can't be page-bundled.
// `no-inline` keeps it a real network asset: the file is small enough that
// Vite would otherwise inline it as a data: URL, which addModule() can't load
// reliably across browsers.
import recorderWorkletUrl from './worklets/looper-recorder.js?url&no-inline';
import neuralWorkletUrl from './worklets/neural-amp.js?url&no-inline';
import octaveWorkletUrl from './worklets/octave.js?url&no-inline';
import { createStretchNode } from './looper-stretch.js';
import { createRigStrip } from './rig-strip.js';
import { makeLimiter, makeRigLimiter, setLimiterEngaged, softLimiterReductionDb, RIG_LEVEL_MAX } from './limiter.js';
import { loopAutoTrim, LOOP_LIMITER_CEILING_DB, LOOP_LIMITER_LOOKAHEAD_MS, LOOP_LIMITER_RELEASE_MS } from './looper-level.js';
import { autoCorrelate } from './pitch.js';
import { planLock, lockErrorSec, retroOutCycle, recordInCycle, countAudibleBlocks } from './looper-lock.js';
import { registerContext, resumeContext } from './audio-unlock.js';
import { rampParam } from './param-ramp.js';

// Reused analysis window for the input-pitch reader (allocation-free hot path).
// A ~43 ms window at 48 k still resolves down to ~70 Hz (two periods fit), and
// is a quarter the cost of the tuner's full 8192 buffer — plenty for a
// modulation channel that's smoothed downstream.
const PITCH_WINDOW = 2048;
let _pitchBuf = new Float32Array(PITCH_WINDOW);

const MIC_CONSTRAINTS = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl:  false,
  // Capture stereo when the interface offers it (the looper records whatever
  // channel count the source provides — mono stays mono). `ideal` so a
  // mono-only input doesn't OverconstrainedError.
  channelCount: { ideal: 2 },
  // Hint the browser toward the lowest input buffering it can manage. Chrome on
  // Windows (shared-mode WASAPI) often ignores this, but where it's honoured it
  // shaves real latency off the recording. The rest is compensated by `nudge`.
  latency: 0,
};
const EPS = 1e-6;
// Small scheduling lookahead so `source.start()` lands a hair in the future.
// Strudel's cycle position is already audible-corrected, so this only needs to
// cover the gap between reading the clock and the node actually starting.
const START_MARGIN = 0.08;
// Headroom baked on each side of the loop region so the "nudge (ms)" offset can
// slide the playback window live without re-recording. Bounds the offset range.
const PAD_SEC = 0.5;
// Lock watchdog: while synced, every LOCK_POLL_MS each playing voice is checked
// against Strudel's cycle clock and re-locked once it's been more than
// LOCK_TOL_SEC off for LOCK_STRIKES reads in a row (a Strudel stop/start, a
// tempo change, a playback-sync jump, a voice started while Strudel was
// stopped). Two strikes so one jittery clock read can't cause a re-lock.
const LOCK_POLL_MS = 250;
const LOCK_TOL_SEC = 0.03;
const LOCK_STRIKES = 2;
const LOCK_CPS_TOL = 0.01;   // relative tempo change that forces a re-lock (fit rate)

export function createLooperAudio({ audio, syncStrudel, onStripFault } = {}) {
  let ctx = null;
  let workletReady = null;          // Promise<boolean> — memoised module load
  let neuralReady = null;           // Promise<boolean> — neural-amp worklet module
  let octaveReady = null;           // Promise<boolean> — octave pedal worklet module

  // ── capture graph ──
  let stream = null;
  let streamOwned = false;          // false when we borrowed audio.getMicStream()
  let streamDeviceId = '';
  let srcNode = null, recNode = null, sinkGain = null, captureAnalyser = null, tunerAnalyser = null;
  let inputNode = null, monoSplitter = null;
  let _inputSampleRate = 0;         // capture track rate (0 = unknown) — see clock-match check
  let _channels = 'mono';           // 'mono' (sum L+R) | 'stereo' (pass L/R) | 'left' | 'right' (one interface channel)
  let usingWorklet = false;

  // ── retroactive ring buffer ──
  // The worklet keeps an always-on ring of the last ~40s; `_bufferOn` is the
  // user's "keep the lookback filling" intent (capture stays open even when not
  // recording). Grabs are request/response over the port, keyed by id.
  let _bufferOn = false;
  const _pendingGrabs = new Map();
  let _grabSeq = 0;
  const RING_SECONDS = 40;          // mirror of the worklet's RING_SECONDS

  // ── rig signal monitor ──
  // The rig's live instrument signal is its own source: srcNode → sigGain
  // (volume × mute) → speakers (monitor) + sigAnalyser (post-fader), and that
  // analyser is adopted into audio.js as the 'rig' source so the processed
  // signal lands in the mix (visuals + recording). Independent of the
  // audio-panel 'mic'. The scope reads the PRE-fader captureAnalyser, so the
  // raw input stays monitorable even when the signal is muted out of the mix.
  let sigGain = null, sigAnalyser = null;
  let _sigLevel = 0, _sigMuted = false, _rigAdopted = false;
  // Signal transport (the rig header's ▶/■, mirroring the vox panel): the live
  // instrument only reaches the mix after an explicit play, and stop both
  // silences it and releases the capture. Deliberately NOT persisted — like
  // vox, a fresh page starts stopped until the performer presses ▶.
  let _sigOn = false;

  // ── rig master output ──
  // Both the signal path (sigGain) and the loop bus (loopMaster) route through
  // rigMaster before hitting ctx.destination, giving a single mute + level
  // control over all rig output.
  //
  // RIG_MAKEUP: fixed +6 dB of makeup applied under the master fader. An
  // instrument-level capture (pedal steel through an interface at a sane
  // preamp setting) reads far below the near-full-scale sample playback of
  // the sequencer/Strudel — in practice the rig fader lived pinned at max
  // while the other channels sat halfway. The makeup re-centres the fader:
  // 1.0 now means "roughly as loud as the other subsystems at 1.0". Applied
  // at rigMaster so the live signal, loops, and freeze pads all scale
  // together, and the strip's drive/amp stages (which assume a reference
  // input level) are untouched. Safe because rigMaster feeds the soft
  // limiter — extra gain into a brickwall is loudness, not clipping the DAC.
  const RIG_MAKEUP = 2;
  let rigMaster = null, outputAnalyser = null, rigLimiter = null;
  let _rigMuted = false, _rigLevel = 1.0, _rigLimiterOn = true;
  // Master-pause brake. Every audible rig path — the live signal monitor, the
  // loop bus, the freeze stack, the record count-in — sums at rigMaster before
  // the limiter and the speakers (`sinkGain` is a silent worklet pull), so one
  // gate here is the whole rig obeying the page's pause. Held separately from
  // `_rigMuted` so the performer's own mute state survives the pause.
  let _rigPaused = false;
  // Channel strip (HPF/drive/comp/EQ/delay/reverb/pan) inserted between the raw
  // input and the volume fader. Rebuilt with each capture; looper.js owns the
  // persisted config and primes it via setStripConfig().
  let strip = null, _stripConfig = null, _cabBuffer = null, _ampModel = null;
  let _interfaceDbu = null;   // interface input level for capture calibration (null = strip default)

  // ── recording state ──
  let recording = false;
  let recSeq = 0;                   // bumped per take, so a stale stop timer can't cut a newer one
  let _ringStartT = null;           // ctx time the lookback ring began filling (capture open)
  let recChans = [];                 // per-channel array of Float32 chunk arrays
  let recChannelCount = 1;
  let recFrames = 0;
  let firstChunkAbs = null;         // precise ctx time of buffer frame 0 (worklet t0)
  let armEstimateAbs = 0;           // fallback frame-0 estimate (arm time)
  let snapIn = null;                // { cycleIn, inAbs, cps } when synced, else null
  let recN = 1;                     // grid (per-track "cycles") for this take
  let recCps = 0.5;                 // cps captured at record time (for unsynced lane math)
  // Transient-start (free-run only): the buffer runs from the moment ● is hit,
  // but the loop's IN point is the first note played. `_transient` holds the
  // detector state while we're still listening; `transientFrame` is the onset.
  let _transient = null;            // { floor, chunks, onFire } | null
  let transientFrame = null;        // frame index of the detected onset (or null)

  // ── live record peaks (min/max per bin, grown as chunks arrive) ──
  let liveMin = null, liveMax = null;
  let liveBins = 0, liveBinSamples = 0;
  let liveAccMin = 1, liveAccMax = -1, liveAccN = 0;
  let liveTotalFrames = 0;

  // ── playback graph (multi-voice) ──
  //   each track:  bufferSource | stretchNode → chan.gain (vol × mute) → chan.pan → loopMaster (master × mute × trim)
  //   loopMaster → loopLimiter → rigMaster + tap gate → analyser('looper')
  //
  // AUTO LEVEL (on by default, the `auto lvl` prop): layers stack the way the
  // freeze pads do, so the loop bus is trimmed by 1/N^LOOP_TRIM_EXP over the
  // N audible voices (playing, not muted, fader up) — gentler than the freeze
  // stack's 1/√N, so a new layer still lifts the mix a little instead of
  // dipping the others to hold RMS flat. Behind the trim the loop bus has its
  // OWN lookahead limiter a few dB under the rig ceiling, so a coherent stack
  // is caught here instead of driving the shared rig limiter — which would
  // duck the live guitar along with the loops. Off = trim 1 and the limiter
  // goes transparent (its short delay stays, so timing never jumps; the nudge
  // math pre-compensates it, see effLoopStartFrame).
  // Only recorded loops run through the looper. Live-input monitoring +
  // recording are a page-level concern (the audio.js 'mic' input channel), so
  // the input is never routed here and can't be double-counted.
  //
  // A per-track CHANNEL (chans) is persistent for the track's life: its gain
  // (volume × mute) and optional Signalsmith stretch node survive play/stop, so
  // volume/mute work whether or not the track is currently looping and a stretch
  // node isn't re-created on every re-lock. A VOICE (voices) is the transient
  // playback: the live bufferSource (varispeed) or the active stretch schedule.
  let loopMaster = null, analyser = null;
  const chans = new Map();          // trackId -> { gain, panner, stretch, vol, pan, muted, mod, modMuted }
  const _pendingMods = new Map();   // trackId -> { gain, mute } set before the loop bus existed
  const voices = new Map();         // trackId -> { kind: 'buffer'|'stretch', source?, playStartAbs, playLoopDur }
  let _muted = false;               // header master mute (all loops)
  let _master = 0.9;                // overall looper output level
  let _autoLevel = true;            // auto trim + loop-bus limiter (see AUTO LEVEL above)
  let _trim = 1;                    // current auto-trim factor on loopMaster
  let loopLimiter = null;
  let _adopted = false;             // 'looper' registered with audio.js
  let _offsetMs = 0;                // nudge: + = take plays earlier (compensates lateness)

  const frameZeroAbs = () => (firstChunkAbs != null ? firstChunkAbs : armEstimateAbs);

  // ── context liveness ───────────────────────────────────────────────────────
  // "Live" means the capture graph exists AND its context is actually
  // rendering. Those came apart on the auto-boot path: the rig panel restores
  // itself during page-init (no user gesture yet), so the context is created
  // suspended and every downstream readout claimed the rig was up while nothing
  // was flowing. See audio-unlock.js for the full autoplay-policy story.
  const liveListeners = new Set();
  let _warnedSuspended = false;
  function isCtxRunning() { return ctx?.state === 'running'; }
  function isLive() { return !!srcNode && isCtxRunning(); }
  function notifyLive() { for (const fn of liveListeners) { try { fn(isLive()); } catch {} } }
  function onLiveChange(fn) { liveListeners.add(fn); return () => liveListeners.delete(fn); }
  // Best-effort nudge from a user gesture (mute, fader, tuner, pedal). Cheap
  // no-op when already running; the point is that every performer reflex that
  // used to "fix" a dead rig now genuinely does, instead of coincidentally.
  function nudgeResume() {
    if (ctx && ctx.state === 'suspended') resumeContext(ctx).then(notifyLive).catch(() => {});
  }

  async function ensureContext() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
      registerContext(ctx);
      try { ctx.addEventListener?.('statechange', notifyLive); } catch {}
    }
    // Deliberately NOT `await ctx.resume()`: with no user activation Chrome
    // leaves that promise pending indefinitely, which used to stall the whole
    // capture-open path (and startRecording, and freeze) until some later
    // click released it. Race it, then build the graph regardless — the
    // shared unlock watch resumes the context on the first real gesture.
    if (!(await resumeContext(ctx)) && !_warnedSuspended) {
      _warnedSuspended = true;
      console.warn('[qualia] rig AudioContext is suspended (no user gesture yet) — the capture graph will be built now and start rendering on the first click/keypress.');
    }
    if (!workletReady) {
      if (ctx.audioWorklet && typeof ctx.audioWorklet.addModule === 'function') {
        workletReady = ctx.audioWorklet.addModule(recorderWorkletUrl)
          .then(() => true)
          .catch((err) => {
            console.warn('[qualia] looper-recorder worklet failed to load — using ScriptProcessor fallback:', err);
            workletReady = null;   // a flaky fetch must not stick: retry on the next open
            return false;
          });
      } else {
        workletReady = Promise.resolve(false);
      }
    }
    // Neural-amp worklet (best-effort; the strip degrades to a passthrough if it
    // isn't available). Awaited so the strip can construct the node on open.
    if (!neuralReady) {
      if (ctx.audioWorklet && typeof ctx.audioWorklet.addModule === 'function') {
        neuralReady = ctx.audioWorklet.addModule(neuralWorkletUrl)
          .then(() => true)
          .catch((err) => { console.warn('[qualia] neural-amp worklet failed to load:', err); neuralReady = null; return false; });
      } else {
        neuralReady = Promise.resolve(false);
      }
    }
    // Octave pedal worklet — same deal: the strip passes dry if it's missing.
    if (!octaveReady) {
      if (ctx.audioWorklet && typeof ctx.audioWorklet.addModule === 'function') {
        octaveReady = ctx.audioWorklet.addModule(octaveWorkletUrl)
          .then(() => true)
          .catch((err) => { console.warn('[qualia] octave worklet failed to load:', err); octaveReady = null; return false; });
      } else {
        octaveReady = Promise.resolve(false);
      }
    }
    // (A failed load clears its memo above, so the next open tries again —
    // one dropped request at load-in no longer costs the amp for the session.)
    try { await Promise.all([neuralReady, octaveReady]); } catch {}
    return ctx;
  }

  // ── live peak accumulation ──
  function resetLivePeaks() {
    liveBinSamples = Math.max(64, Math.round((ctx?.sampleRate || 48000) * 0.012)); // ~12 ms bins
    liveBins = 0; liveAccMin = 1; liveAccMax = -1; liveAccN = 0; liveTotalFrames = 0;
    liveMin = new Float32Array(4096);
    liveMax = new Float32Array(4096);
  }
  function pushLiveBin(mn, mx) {
    if (liveBins >= liveMin.length) {
      const nMin = new Float32Array(liveMin.length * 2);
      const nMax = new Float32Array(liveMax.length * 2);
      nMin.set(liveMin); nMax.set(liveMax);
      liveMin = nMin; liveMax = nMax;
    }
    liveMin[liveBins] = mn; liveMax[liveBins] = mx; liveBins++;
  }
  function foldChunkIntoLive(chunk) {
    for (let i = 0; i < chunk.length; i++) {
      const s = chunk[i];
      if (s < liveAccMin) liveAccMin = s;
      if (s > liveAccMax) liveAccMax = s;
      if (++liveAccN >= liveBinSamples) {
        pushLiveBin(liveAccMin, liveAccMax);
        liveAccMin = 1; liveAccMax = -1; liveAccN = 0;
      }
    }
    liveTotalFrames += chunk.length;
  }

  // ── transient onset detection (free-run "start on the first note") ──
  // Runs on the same 128-frame quanta the recorder already hands the main
  // thread — no extra analyser, no audio-thread work. The floor tracks the
  // room/hiss level (drops instantly to anything quieter, creeps up slowly),
  // and a hit is a quantum peaking well clear of it. WARMUP_CHUNKS skips the
  // first ~50 ms so the capture's own settling can't fire it.
  const TRANSIENT_WARMUP_CHUNKS = 20;    // ~53 ms at 128 frames / 48 kHz
  const TRANSIENT_ABS_FLOOR = 0.012;     // ≈ −38 dBFS — never fire on true silence
  const TRANSIENT_RATIO = 4;             // × the tracked noise floor
  function detectTransient(chunk, baseFrame) {
    const t = _transient;
    let peak = 0;
    for (let i = 0; i < chunk.length; i++) { const a = Math.abs(chunk[i]); if (a > peak) peak = a; }
    if (t.chunks++ < TRANSIENT_WARMUP_CHUNKS) {
      t.floor = t.chunks === 1 ? peak : Math.min(t.floor, peak);
      return;
    }
    const trigger = Math.max(TRANSIENT_ABS_FLOOR, t.floor * TRANSIENT_RATIO);
    if (peak >= trigger) {
      // Pin the onset to the first sample over the bar, not the quantum edge.
      let at = chunk.length - 1;
      for (let i = 0; i < chunk.length; i++) { if (Math.abs(chunk[i]) >= trigger) { at = i; break; } }
      transientFrame = baseFrame + at;
      const fire = t.onFire;
      _transient = null;
      if (fire) { try { fire(); } catch {} }
      return;
    }
    // Track the floor: instant down, slow up (so a swell can't outrun it).
    t.floor = peak < t.floor ? peak : t.floor + (peak - t.floor) * 0.02;
  }

  // Accept one render quantum as an array of per-channel Float32Arrays. The
  // channel count is fixed from the first quantum of a take; live peaks come
  // from channel 0.
  function onChunks(chans) {
    if (!chans || !chans.length) return;
    if (!recChans.length) {
      recChannelCount = chans.length;
      recChans = Array.from({ length: recChannelCount }, () => []);
    }
    const n = Math.min(chans.length, recChannelCount);
    for (let c = 0; c < n; c++) recChans[c].push(chans[c]);
    const base = recFrames;
    recFrames += chans[0].length;
    if (_transient) detectTransient(chans[0], base);
    foldChunkIntoLive(chans[0]);
  }

  // Open (or replace) the rig input capture on its OWN device (independent of
  // the audio-panel mic). deviceId '' means the default input.
  async function openCapture(deviceId) {
    await ensureContext();
    const want = deviceId || '';
    const constraints = want
      ? { ...MIC_CONSTRAINTS, deviceId: { exact: want } }
      : { ...MIC_CONSTRAINTS };
    const useStream = await navigator.mediaDevices.getUserMedia({ audio: constraints, video: false });
    teardownCapture();
    stream = useStream;
    streamOwned = true;
    const settings = stream.getAudioTracks()[0]?.getSettings() || {};
    streamDeviceId = want || settings.deviceId || '';

    // Clock-match check: when the capture device runs at a different sample
    // rate than the context (which follows the OUTPUT device), the browser
    // inserts a hidden resampler on the mic stream — extra latency that no
    // in-app setting can remove. Surface it (console + getLatencyInfo → rig
    // panel readout) so the fix — set input & output to the same rate in the
    // OS audio settings (Audio MIDI Setup on macOS) — is discoverable.
    _inputSampleRate = Number(settings.sampleRate) || 0;
    if (_inputSampleRate && Math.abs(_inputSampleRate - ctx.sampleRate) > 1) {
      console.warn(`[qualia] rig input runs at ${_inputSampleRate} Hz but the audio context (output device) runs at ${ctx.sampleRate} Hz — the browser is resampling the input, adding latency. Set both devices to the same rate in the OS sound settings.`);
    }

    srcNode = ctx.createMediaStreamSource(stream);

    // Input channel handling. Everything downstream (strip, recorder, scope,
    // tuner) taps `inputNode`:
    //   mono   → sum L+R to one channel, so a single-input instrument is
    //            centred and gets full stereo treatment from the strip's pan /
    //            ping-pong delay / stereo reverb (the panner up-mixes mono to
    //            both channels).
    //   stereo → pass both channels straight through.
    //   left / right ("ch 1" / "ch 2") → take just one channel of a stereo
    //            interface, centred like mono. This is how a 2-input interface
    //            splits between subsystems: rig on ch 1, vox mic on ch 2 —
    //            without it the rig sums the vocal into the pedal chain.
    // Either way this is an INPUT mode only — recording always taps the
    // strip's stereo output (see recTap below).
    if (_channels === 'stereo') {
      inputNode = ctx.createGain();
      srcNode.connect(inputNode);
    } else {
      monoSplitter = ctx.createChannelSplitter(2);
      inputNode = ctx.createGain();
      srcNode.connect(monoSplitter);
      if (_channels === 'left') {
        monoSplitter.connect(inputNode, 0);
      } else if (_channels === 'right') {
        monoSplitter.connect(inputNode, 1);
      } else {
        // mono — both split channels summed into one input
        monoSplitter.connect(inputNode, 0);
        monoSplitter.connect(inputNode, 1);
      }
    }

    // Channel strip inserted between the input and the volume fader, so the
    // monitor + the mix carry the PROCESSED signal. The RECORDER taps the strip's
    // OUTPUT (post-fx, see recTap below) so loops bake in the effects that were on
    // at record time; the scope + tuner stay PRE-strip for a clean signal.
    strip = createRigStrip(ctx, _stripConfig, {
      interfaceDbu: _interfaceDbu ?? undefined,
      // A pedal whose worklet died has been routed around; tell the panel.
      onFault: (stage, message) => { try { onStripFault?.(stage, message); } catch {} },
    });
    if (_cabBuffer) strip.setCabBuffer(_cabBuffer);
    if (_ampModel) strip.setAmpModel(_ampModel).catch((e) => console.warn('[qualia] amp reload failed:', e));
    inputNode.connect(strip.input);
    buildSense();   // pedal sense rides the capture (needs the input stream + the strip)

    // Rig signal monitor: strip → sigGain (volume × mute) → speakers, plus a
    // post-fader analyser adopted into audio.js as 'rig' so the processed signal
    // lands in the mix (visuals + recording) and follows volume/mute — muting
    // pulls it from the mix, like a channel strip's send.
    sigGain = ctx.createGain();
    sigGain.gain.value = effSignal();
    sigGain.__qualiaBypassMute = true;        // the rig owns its own mute
    strip.output.connect(sigGain);
    ensureRigMaster();
    sigGain.connect(rigMaster);
    sigAnalyser = ctx.createAnalyser();
    sigAnalyser.fftSize = 1024;
    sigAnalyser.smoothingTimeConstant = 0.40;
    _sigTapGate = makeTapGate();
    sigGain.connect(_sigTapGate);
    _sigTapGate.connect(sigAnalyser);
    if (audio?.adoptAnalyser) { try { audio.adoptAnalyser(ctx, sigAnalyser, 'rig'); _rigAdopted = true; } catch {} }

    // A worklet/ScriptProcessor only gets pulled if it has a live downstream;
    // route it through a silent sink so process() keeps firing.
    sinkGain = ctx.createGain();
    sinkGain.gain.value = 0;
    sinkGain.connect(ctx.destination);

    // A non-audible analyser on the raw capture (PRE-fader) so the rig scope can
    // show the exact signal being buffered/recorded even when it's muted, and so
    // the tuner gets a clean pre-distortion window (2048 ≈ 43ms handles low
    // strings down to ~50 Hz).
    captureAnalyser = ctx.createAnalyser();
    captureAnalyser.fftSize = 2048;
    captureAnalyser.smoothingTimeConstant = 0.40;
    inputNode.connect(captureAnalyser);

    // A long-window analyser dedicated to the tuner — ~171ms at 48k so the
    // autocorrelation has several periods of even very low notes (G0 ≈ 24.5 Hz,
    // ~41ms period). Separate from the scope so the scope stays responsive.
    tunerAnalyser = ctx.createAnalyser();
    tunerAnalyser.fftSize = 8192;
    tunerAnalyser.smoothingTimeConstant = 0;
    inputNode.connect(tunerAnalyser);

    // Recorder source — the strip OUTPUT, so the captured loop carries whatever
    // effects were on — ALWAYS in stereo. Mono mode used to sum this back to
    // one channel, which flattened the strip's ping-pong delay / pan / stereo
    // reverb out of every recorded loop (and every WAV / qualem export). The
    // strip output is post-StereoPanner, so it's 2-channel regardless of the
    // input mode; the mono/stereo toggle now governs input routing only.
    const recTap = strip.output;

    // Channel count for the ScriptProcessor fallback — the strip output is
    // post-panner, so always 2. The worklet adopts it via 'max' channelCount.
    const inCh = 2;

    const ready = await workletReady;
    if (ready) {
      usingWorklet = true;
      recNode = new AudioWorkletNode(ctx, 'looper-recorder', {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
      });
      recNode.port.onmessage = (e) => {
        const d = e.data;
        if (!d) return;
        // Control message: precise ctx time of the first armed quantum (frame 0).
        if (d.t0 !== undefined) { if (firstChunkAbs == null) firstChunkAbs = d.t0; return; }
        // Retro grab response — resolve the matching pending request.
        if (d.grab !== undefined) {
          const resolve = _pendingGrabs.get(d.grab);
          if (resolve) { _pendingGrabs.delete(d.grab); resolve(d); }
          return;
        }
        if (!recording) return;
        if (d.chans) onChunks(d.chans);
      };
      recTap.connect(recNode);
      recNode.connect(sinkGain);
    } else {
      usingWorklet = false;
      recNode = ctx.createScriptProcessor(4096, inCh, inCh);
      recNode.onaudioprocess = (e) => {
        if (!recording) return;
        if (firstChunkAbs == null) firstChunkAbs = e.playbackTime;
        const ib = e.inputBuffer;
        const chans = [];
        for (let c = 0; c < ib.numberOfChannels; c++) {
          const ch = ib.getChannelData(c);
          const copy = new Float32Array(ch.length);
          copy.set(ch);
          chans.push(copy);
        }
        onChunks(chans);
      };
      recTap.connect(recNode);
      recNode.connect(sinkGain);
    }
    // The ring starts filling now (worklet path only — the SP fallback has no ring).
    _ringStartT = usingWorklet ? ctx.currentTime : null;

    // Device-loss recovery. An interface that sleeps, gets unplugged, or is
    // stolen by another app ends the track — but `srcNode` stays non-null, so
    // every later ensureCapture() short-circuits and the rig is dead until the
    // performer thinks to close and reopen the panel. Reopen ourselves instead
    // (mid-record we leave it alone: tearing the graph down would truncate the
    // take, and openCapture's stale-device ladder can't help a gone device).
    const liveTrack = stream.getAudioTracks()[0];
    if (liveTrack) {
      liveTrack.addEventListener('ended', () => {
        if (stream?.getAudioTracks()[0] !== liveTrack) return;   // already replaced
        console.warn('[qualia] rig input track ended (device lost) — reopening capture');
        notifyLive();
        if (recording || !wantCapture()) return;
        // Force a rebuild: ensureCapture() would early-return on the stale srcNode.
        teardownCapture();
        ensureCapture(streamDeviceId).catch((e) => console.warn('[qualia] rig capture reopen failed:', e));
      });
    }
    notifyLive();
  }

  function teardownCapture() {
    _ringStartT = null;
    if (_rigAdopted) { try { audio?.releaseAdopted?.('rig'); } catch {} _rigAdopted = false; }
    try { srcNode?.disconnect(); } catch {}
    try { monoSplitter?.disconnect(); } catch {}
    try { inputNode?.disconnect(); } catch {}
    if (recNode) {
      // End the worklet processor (returns false) so its ~15 MB ring GCs;
      // ScriptProcessor fallback just clears its callback.
      try { recNode.port?.postMessage({ cmd: 'dispose' }); } catch {}
      try { recNode.disconnect(); } catch {}
      if ('onaudioprocess' in recNode) recNode.onaudioprocess = null;
    }
    try { sinkGain?.disconnect(); } catch {}
    try { sigGain?.disconnect(); } catch {}
    try { sigAnalyser?.disconnect(); } catch {}
    dropTapGate(_sigTapGate); _sigTapGate = null;
    try { captureAnalyser?.disconnect(); } catch {}
    try { tunerAnalyser?.disconnect(); } catch {}
    teardownSense();
    try { strip?.dispose(); } catch {}
    strip = null;
    if (stream && streamOwned) { try { stream.getTracks().forEach(t => t.stop()); } catch {} }
    srcNode = recNode = sinkGain = sigGain = sigAnalyser = captureAnalyser = tunerAnalyser = null;
    inputNode = monoSplitter = null;
    stream = null; streamOwned = false;
    _inputSampleRate = 0;
    notifyLive();
  }

  // ── pedal sense: a real volume pedal driving the strip's virtual one ───────
  // A steel player's volume pedal belongs AFTER the drives, but a pedal in
  // front of the interface is before everything. So instead of passing the
  // guitar through it, pass a PILOT TONE through it: a quiet sine leaves a
  // spare interface output, goes through the pedal, and comes back on a spare
  // input; its level IS the pedal's gain, and that drives the strip's `vol`
  // VCA (post-drives). The guitar goes straight into the interface at full
  // level, and the pedal keeps its own feel and taper exactly.
  //
  //   osc → pilot level → output N ──(cable)→ pedal →(cable)── input M
  //   input M → band-pass @ pilot → rectify → 2× LPF → ÷ ref → clamp 0…1 → vol.gain
  //
  // All native nodes, audio-rate, no JS in the loop. The detector's two 80 Hz
  // low-passes settle in ~5 ms. `ref` is the detector level with the pedal
  // floored (the "cal" button); until it's set the control is NOT attached, so
  // an unpatched or uncalibrated setup can never silence the rig. Hardware
  // config, so it lives outside the strip config (like the interface level).
  const SENSE_DEFAULTS = { on: false, out: 3, in: 2, freq: 2000, level: -24, ref: 0 };
  let _sense = { ...SENSE_DEFAULTS };
  let senseNodes = null, _senseNote = '';
  const SENSE_RECT = new Float32Array([1, 0, 1]);    // |x|
  const SENSE_CLAMP = new Float32Array([0, 0, 1]);   // clamp to 0…1
  function teardownSense() {
    try { strip?.setVolControl?.(null); } catch {}
    try { audio?.setPilotNotch?.(0); } catch {}
    if (!senseNodes) return;
    try { senseNodes.osc.stop(); } catch {}
    // Take the pilot notch back out of the instrument path first.
    if (senseNodes.notch && inputNode && strip) {
      try { inputNode.disconnect(senseNodes.notch); } catch {}
      try { inputNode.connect(strip.input); } catch {}
    }
    for (const n of Object.values(senseNodes)) { try { n.disconnect(); } catch {} }
    senseNodes = null;
  }
  function buildSense() {
    teardownSense();
    _senseNote = '';
    if (!_sense.on) return;
    if (!ctx || !srcNode || !strip) { _senseNote = 'starts with the rig signal'; return; }
    const maxOut = ctx.destination.maxChannelCount || 2;
    const inCh = stream?.getAudioTracks?.()[0]?.getSettings?.().channelCount || srcNode.channelCount || 2;
    if (_sense.out > maxOut) { _senseNote = `browser sees ${maxOut} outputs — output ${_sense.out} unavailable`; return; }
    if (_sense.in > inCh) { _senseNote = `browser sees ${inCh} input${inCh === 1 ? '' : 's'} — input ${_sense.in} unavailable`; return; }
    try {
      // Open every output the device has, so the pilot can sit on a spare one
      // (stereo sources still land on 1/2 — the standard up-mix leaves the
      // rest silent).
      if (_sense.out > 2 && ctx.destination.channelCount !== maxOut) {
        ctx.destination.channelCountMode = 'explicit';
        ctx.destination.channelCount = maxOut;
      }
      const nOut = Math.max(2, ctx.destination.channelCount);
      const osc = ctx.createOscillator(); osc.type = 'sine'; osc.frequency.value = _sense.freq;
      const oscGain = ctx.createGain(); oscGain.gain.value = Math.pow(10, _sense.level / 20);
      const merger = ctx.createChannelMerger(nOut);
      osc.connect(oscGain); oscGain.connect(merger, 0, _sense.out - 1); merger.connect(ctx.destination);
      const split = ctx.createChannelSplitter(Math.max(2, inCh));
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = _sense.freq; bp.Q.value = 6;
      const rect = ctx.createWaveShaper(); rect.curve = SENSE_RECT;
      const lp1 = ctx.createBiquadFilter(); lp1.type = 'lowpass'; lp1.frequency.value = 80; lp1.Q.value = 0.707;
      const lp2 = ctx.createBiquadFilter(); lp2.type = 'lowpass'; lp2.frequency.value = 80; lp2.Q.value = 0.707;
      const tap = ctx.createAnalyser(); tap.fftSize = 256;
      const scale = ctx.createGain(); scale.gain.value = _sense.ref > 0 ? 1 / _sense.ref : 0;
      const clampNode = ctx.createWaveShaper(); clampNode.curve = SENSE_CLAMP;
      srcNode.connect(split); split.connect(bp, _sense.in - 1);
      bp.connect(rect); rect.connect(lp1); lp1.connect(lp2);
      lp2.connect(tap); lp2.connect(scale); scale.connect(clampNode);
      // Pilot that leaks into the instrument channel (preamp / converter
      // crosstalk, a shared ground) gets the full gain of the drives and the
      // amp, so a deep notch at the pilot frequency sits on the rig input
      // while sense runs. Narrow (Q 12): inaudible on the instrument, and out
      // of the audio band entirely with a pilot up at 18–19 kHz.
      const notch = ctx.createBiquadFilter(); notch.type = 'notch'; notch.frequency.value = _sense.freq; notch.Q.value = 12;
      try { inputNode.disconnect(strip.input); } catch {}
      inputNode.connect(notch); notch.connect(strip.input);
      senseNodes = { osc, oscGain, merger, split, bp, rect, lp1, lp2, tap, scale, clampNode, notch };
      osc.start();
      // The page's own mic capture (reactivity / monitor / recordings) is
      // usually the same interface — have it notch the pilot too.
      try { audio?.setPilotNotch?.(_sense.freq); } catch {}
      if (_sense.ref > 0) strip.setVolControl(clampNode);
      else _senseNote = 'floor the pedal, then press cal';
      // The sense input must not also be the instrument input.
      const rigHears = _channels === 'mono' || _channels === 'stereo' || (_channels === 'left' && _sense.in === 1) || (_channels === 'right' && _sense.in === 2);
      if (rigHears) _senseNote = `rig input includes input ${_sense.in} — set chan to the instrument's input only`;
    } catch (e) {
      teardownSense();
      _senseNote = `failed — ${e?.message || e}`;
    }
  }
  const _senseBuf = new Float32Array(256);
  function senseLevel() {   // detector level (mean |pilot|), 0 when not running
    if (!senseNodes) return 0;
    senseNodes.tap.getFloatTimeDomainData(_senseBuf);
    let m = 0; for (let i = 0; i < _senseBuf.length; i++) m += _senseBuf[i];
    return Math.max(0, m / _senseBuf.length);
  }
  function setPedalSense(cfg) {
    const c = { ..._sense, ...(cfg || {}) };
    const int = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
    // A different tone or level makes the stored "pedal floored" level
    // meaningless — drop it so the control detaches until the next cal.
    if (Number(c.freq) !== _sense.freq || Number(c.level) !== _sense.level) c.ref = 0;
    const fMax = Math.floor(((ctx?.sampleRate) || 44100) * 0.45);
    _sense = {
      on: !!c.on,
      out: int(c.out, 1, 32, SENSE_DEFAULTS.out),
      in: int(c.in, 1, 32, SENSE_DEFAULTS.in),
      freq: int(c.freq, 200, fMax, SENSE_DEFAULTS.freq),
      level: Math.max(-60, Math.min(-6, Number.isFinite(+c.level) ? +c.level : SENSE_DEFAULTS.level)),
      ref: Number.isFinite(+c.ref) && +c.ref > 0 ? +c.ref : 0,
    };
    buildSense();
    return getPedalSense();
  }
  /** Take the current pilot level as "pedal floored". False if no pilot is arriving. */
  function calibratePedalSense() {
    const lvl = senseLevel();
    if (!senseNodes || lvl < 1e-4) return false;   // nothing coming back (≈ −76 dBFS)
    _sense.ref = lvl;
    buildSense();
    return true;
  }
  function getPedalSense() {
    const lvl = senseLevel();
    return {
      ..._sense,
      running: !!senseNodes,
      driving: !!senseNodes && _sense.ref > 0,
      maxOut: ctx?.destination?.maxChannelCount || 0,
      // pilot coming back, as the sine's peak in dBFS (mean |x| × π/2)
      returnDb: lvl > 1e-6 ? 20 * Math.log10(lvl * Math.PI / 2) : null,
      pos: senseNodes && _sense.ref > 0 ? Math.min(1, lvl / _sense.ref) : null,
      note: _senseNote,
    };
  }

  // ── rig master output ──────────────────────────────────────────────────────
  function ensureRigMaster() {
    if (rigMaster || !ctx) return;
    rigMaster = ctx.createGain();
    rigMaster.gain.value = effRig();
    rigMaster.__qualiaBypassMute = true;
    // Brickwall on the combined rig output (live signal + loop bus) before the
    // speakers — clip insurance so the rig can't push full-scale into the
    // device-level sum. The rig strip's own compressor shapes tone upstream;
    // this only catches true overs. Bypassable from the mixer. This is the
    // lookahead worklet limiter with a SHORT (1.5 ms) lookahead — the live
    // instrument monitor runs through here — and a zero-latency soft-clip
    // fallback until the worklet module lands. Gain-riding, not clipping, so
    // a boosted rig gets louder without the old soft-clip saturation.
    rigLimiter = makeRigLimiter(ctx, _rigLimiterOn);
    rigLimiter.__qualiaBypassMute = true;
    rigMaster.connect(rigLimiter);
    rigLimiter.connect(ctx.destination);
    // Non-audible analyser on the FULL rig output (processed signal + loop bus,
    // POST master level/mute, PRE limiter) — exactly what's going to the
    // speakers. Lives as long as rigMaster, so the output scope keeps drawing
    // even when the input capture is closed but loops are still playing.
    outputAnalyser = ctx.createAnalyser();
    outputAnalyser.fftSize = 2048;
    outputAnalyser.smoothingTimeConstant = 0.40;
    rigMaster.connect(outputAnalyser);
  }
  // Set-level fade multiplier (fade.js) — NOT persisted; folded into effRig()
  // so the stored rig level/mute survive a fade and a reload comes back full.
  let _fadeScale = 1;
  function effRig() { return (_rigMuted || _rigPaused) ? 0 : _rigLevel * RIG_MAKEUP * _fadeScale; }

  // ── Rig tap gates ──
  // The rig's three reactivity/record taps — 'rig' (live signal), 'looper'
  // (loop bus), 'freeze' (freeze stack) — all sit UPSTREAM of rigMaster, so
  // without a gate the rig master's mute/pause would silence the speakers but
  // leave the visuals (and the recordable mix) reacting to a rig nobody hears.
  // Each tap runs through one of these gains, held at 0 while the rig master
  // is muted/paused and at the set-fade scale otherwise. The master LEVEL
  // fader is deliberately not mirrored: like the mic's pre-gain tap,
  // reactivity reads the rig's own signal, not how loud the house hears it.
  let _sigTapGate = null, _loopTapGate = null, _freezeTapGate = null;
  const _tapGates = new Set();
  function rigTapLevel() { return (_rigMuted || _rigPaused) ? 0 : _fadeScale; }
  function makeTapGate() {
    const g = ctx.createGain();
    g.gain.value = rigTapLevel();
    _tapGates.add(g);
    return g;
  }
  function dropTapGate(g) {
    if (!g) return;
    _tapGates.delete(g);
    try { g.disconnect(); } catch {}
  }
  /** Rig master gain + every tap gate, after a mute/pause/level change. */
  function applyRigGain() {
    if (rigMaster) ramp(rigMaster.gain, effRig());
    for (const g of _tapGates) ramp(g.gain, rigTapLevel());
  }

  /** Set-level fade (fade.js): native long ramp on rigMaster — covers the
   *  live rig signal, the loops, and the freeze pads in one node. */
  function fadeTo(scale, seconds = 0) {
    _fadeScale = Math.max(0, Math.min(1, Number(scale) || 0));
    if (!rigMaster) return;
    try {
      const t = ctx.currentTime;
      rigMaster.gain.cancelScheduledValues(t);
      rigMaster.gain.setValueAtTime(rigMaster.gain.value, t);
      const end = t + Math.max(0.04, Number(seconds) || 0);
      rigMaster.gain.linearRampToValueAtTime(effRig(), end);
      for (const g of _tapGates) {
        g.gain.cancelScheduledValues(t);
        g.gain.setValueAtTime(g.gain.value, t);
        g.gain.linearRampToValueAtTime(rigTapLevel(), end);
      }
    } catch { applyRigGain(); }
  }

  // ── Freeze / infinite sustain ───────────────────────────────────────────────
  // The ambient pedal-steel drone move: grab the last moment of the PROCESSED
  // signal (the recorder ring taps the strip output, so the pad carries the
  // amp/cab/verb that were on) and loop it as an endless pad under whatever is
  // played next. A long equal-power seam (25% of the grain) makes the pad
  // smooth rather than obviously looped. Output rides rigMaster → soft
  // limiter, so it obeys the rig level/mute and can't clip the sum.
  //
  // Config (looper.js persists it + owns the settings UI):
  //   level      master freeze-bus gain (0..1) — live-ramped
  //   grainSec   loop length; longer = more texture/movement in the pad
  //   releaseSec fade-out when a layer is popped / all released
  let _freezeCfg = { level: 0.8, grainSec: 1.0, releaseSec: 2.0 };

  // ── Freeze STACK (Frippertronics-style layering) ──
  // Each grab pushes a looping pad onto the stack; pop removes the top. All
  // pads sum through ONE bus whose gain is `level / sqrt(N)` — incoherent
  // layers add ~sqrt(N) in RMS, so this keeps total loudness roughly constant
  // as you stack (fewer layers ⇒ each louder, more ⇒ each quieter). A
  // lookahead limiter on the bus catches coherent overshoot so a stack can
  // never clip the rig sum (pads aren't latency-critical, so it gets the bus
  // lookahead). Graph:
  //   pad.source → pad.gain (per-pad fade) → freezeBus (level/√N) →
  //   freezeLimiter (lookahead) → rigMaster
  //                            └→ tap gate → freezeAnalyser (adopted as 'freeze')
  // The analyser tap is what puts the pads in the reactivity mix + the
  // recordable mix: rigMaster's own outputAnalyser only feeds the scope/GR
  // meter, and the 'rig'/'looper' taps sit upstream of the freeze sum. Tapped
  // post-limiter / pre-rigMaster through a rig tap gate — the same point as the
  // 'rig' and 'looper' taps, so all three behave alike: they follow the rig
  // master's mute/pause/fade (see makeTapGate) but not its level fader.
  let _freezeStack = [];           // [{ source, gain }] — index 0 oldest, last = top
  let _freezeBus = null, _freezeLimiter = null, _freezeAnalyser = null, _freezeAdopted = false;
  let _freezePaused = false;       // pause gate — holds the whole bus silent (see setFreezePaused)

  function ensureFreezeBus() {
    if (_freezeBus) return;
    ensureRigMaster();
    _freezeBus = ctx.createGain();
    _freezeBus.gain.value = 0;
    _freezeBus.__qualiaBypassMute = true;
    _freezeLimiter = makeLimiter(ctx, true);   // always engaged on the freeze bus
    _freezeLimiter.__qualiaBypassMute = true;
    _freezeBus.connect(_freezeLimiter);
    _freezeLimiter.connect(rigMaster);
    _freezeAnalyser = ctx.createAnalyser();
    _freezeAnalyser.fftSize = 1024;
    _freezeAnalyser.smoothingTimeConstant = 0.40;
    _freezeTapGate = makeTapGate();
    _freezeLimiter.connect(_freezeTapGate);
    _freezeTapGate.connect(_freezeAnalyser);
    if (audio?.adoptAnalyser) { try { audio.adoptAnalyser(ctx, _freezeAnalyser, 'freeze'); _freezeAdopted = true; } catch {} }
  }

  function isFrozen() { return _freezeStack.length > 0; }
  function freezeDepth() { return _freezeStack.length; }

  // Constant-RMS bus gain for the current layer count. The pause gate holds the
  // whole bus silent (the pads keep looping in phase, so unpause resumes the
  // drone seamlessly). The overall rig mute is handled downstream by rigMaster.
  function freezeBusTarget() {
    if (_freezePaused) return 0;
    const n = _freezeStack.length;
    return n > 0 ? _freezeCfg.level / Math.sqrt(n) : 0;
  }
  function applyFreezeBusGain() {
    if (_freezeBus) ramp(_freezeBus.gain, freezeBusTarget());
  }

  // Pause gate for the freeze bus — brakes the infinite-sustain drone alongside
  // the loops/transports when the set is paused, then restores it (stack intact)
  // on resume. Distinct from the rig mute, which silences the freeze downstream
  // via rigMaster; this lets the spacebar "tap brake on everything" reach the
  // freeze pad too.
  function setFreezePaused(on) {
    _freezePaused = !!on;
    applyFreezeBusGain();
  }

  function getFreezeConfig() { return { ..._freezeCfg }; }
  function setFreezeConfig(partial = {}) {
    const c = { ..._freezeCfg, ...partial };
    c.level = clamp01(Number(c.level) || 0);
    c.grainSec = Math.max(0.25, Math.min(4, Number(c.grainSec) || 1));
    c.releaseSec = Math.max(0.05, Math.min(12, Number(c.releaseSec) || 2));
    _freezeCfg = c;
    applyFreezeBusGain();   // live level applies to the whole stack at once
  }

  // Grab a fresh looping pad from the ring and push it on the stack.
  async function freezePush() {
    if (!usingWorklet || !recNode || !srcNode) return false;   // needs the ring (capture open)
    await ensureContext();
    ensureFreezeBus();
    const grainSec = _freezeCfg.grainSec;
    const grabSec = Math.min(RING_SECONDS - 0.5, grainSec * 1.5 + 0.3);
    const id = `f${(_grabSeq++).toString(36)}`;
    const resp = await new Promise((resolve) => {
      _pendingGrabs.set(id, resolve);
      try { recNode.port.postMessage({ cmd: 'grab', seconds: grabSec, id }); }
      catch { _pendingGrabs.delete(id); resolve(null); }
      setTimeout(() => { if (_pendingGrabs.has(id)) { _pendingGrabs.delete(id); resolve(null); } }, 600);
    });
    if (!resp || !resp.chans || !resp.chans.length || !resp.frames) return false;

    const sr = resp.sampleRate || ctx.sampleRate;
    const grain = Math.min(Math.round(grainSec * sr), resp.frames);
    const nSeam = grain >> 2;                       // 25% seam → pad, not loop
    if (grain < sr * 0.2) return false;             // too little audio to freeze
    const start = resp.frames - grain;              // newest `grain` frames
    const buf = ctx.createBuffer(resp.chans.length, grain, sr);
    for (let ch = 0; ch < resp.chans.length; ch++) {
      const src = resp.chans[ch];
      const d = buf.getChannelData(ch);
      d.set(src.subarray(start, start + grain));
      const hasPre = start >= nSeam;
      for (let i = 0; i < nSeam; i++) {
        const t = (i + 1) / nSeam;
        const gOut = Math.cos(t * Math.PI / 2);
        const gIn = Math.sin(t * Math.PI / 2);
        d[grain - nSeam + i] = hasPre
          ? d[grain - nSeam + i] * gOut + src[start - nSeam + i] * gIn
          : d[grain - nSeam + i] * gOut + d[i] * gIn;
      }
      if (!hasPre) for (let i = 0; i < 64 && i < grain; i++) d[i] *= i / 64; // de-click head
    }

    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(_freezeBus);
    const source = ctx.createBufferSource();
    source.buffer = buf;
    source.loop = true;
    source.connect(gain);
    const t = ctx.currentTime;
    source.start(t);
    gain.gain.linearRampToValueAtTime(1, t + 0.08);   // per-pad fade-in; steady at 1
    _freezeStack.push({ source, gain });
    applyFreezeBusGain();                             // re-scale the whole stack for the new N
    return true;
  }

  // Remove one layer from the top (most recent) with a release fade.
  function freezePop({ fadeSec } = {}) {
    const f = _freezeStack.pop();
    if (!f) return false;
    const fade = fadeSec != null ? fadeSec : _freezeCfg.releaseSec;
    applyFreezeBusGain();                             // remaining layers swell to hold RMS
    try {
      const t = ctx.currentTime;
      f.gain.gain.cancelScheduledValues(t);
      f.gain.gain.setValueAtTime(f.gain.gain.value, t);
      f.gain.gain.setTargetAtTime(0, t, fade / 3);   // exponential decay
      f.source.stop(t + fade * 2 + 0.1);
      setTimeout(() => { try { f.source.disconnect(); f.gain.disconnect(); } catch {} }, (fade * 2 + 0.3) * 1000);
    } catch {}
    return true;
  }

  // Replace the top layer with a fresh grab (quick crossover, not a new layer).
  async function freezeRegrab() {
    if (_freezeStack.length) freezePop({ fadeSec: 0.2 });
    return freezePush();
  }

  // Release everything (dispose / "clear"). Each layer fades on the release.
  function freezeStop({ fadeSec } = {}) {
    if (!_freezeStack.length) return;
    const n = _freezeStack.length;
    for (let i = 0; i < n; i++) freezePop({ fadeSec });
  }

  // Back-compat aliases (page-init hotkey / MIDI still call these).
  async function freezeStart() { return freezePush(); }
  async function toggleFreeze() {
    // The pedal button/hotkey LAYERS a grab (the stack is the model); pop/clear
    // are the separate controls. Kept async so callers can await.
    return freezePush();
  }

  // Rig level runs past unity into boost (see RIG_LEVEL_MAX in limiter.js);
  // looper.js owns the force-the-limiter-on-while-boosted rule.
  const clampRig = (v) => Math.max(0, Math.min(RIG_LEVEL_MAX, Number(v) || 0));
  function setRigMuted(on) { _rigMuted = !!on; nudgeResume(); applyRigGain(); }
  // effRig(), not _rigLevel: a fader move must not punch through the pause brake.
  function setRigLevel(v) { _rigLevel = clampRig(v); nudgeResume(); applyRigGain(); }
  function setRigPaused(on) {
    const next = !!on;
    if (next === _rigPaused) return;
    _rigPaused = next;
    applyRigGain();
  }
  function isRigPaused() { return _rigPaused; }
  function primeRig(level, muted) { _rigLevel = clampRig(level); _rigMuted = !!muted; applyRigGain(); }
  function setRigLimiter(on) { _rigLimiterOn = !!on; setLimiterEngaged(rigLimiter, _rigLimiterOn); }
  function getRigLimiter() { return _rigLimiterOn; }
  function primeRigLimiter(on) { _rigLimiterOn = !!on; setLimiterEngaged(rigLimiter, _rigLimiterOn); }
  function getRigMaster() { return { level: _rigLevel, muted: _rigMuted, limiter: _rigLimiterOn }; }

  // Limiter gain-reduction readout (mixer GR meter). The lookahead worklet
  // reports its own GR. Until it's up, the soft-clip fallback is memoryless,
  // so GR is a pure function of the pre-limiter peak — and
  // outputAnalyser already taps exactly that point (rigMaster: post-fader,
  // PRE-limiter). Float time-domain data is unclamped, so boosted peaks
  // above 0 dBFS read true. Reused buffer; polled per frame by the mixer
  // only while its panel is open.
  let _grBuf = null;
  function getRigReductionDb() {
    if (!_rigLimiterOn || _rigMuted || !outputAnalyser) return 0;
    const reported = rigLimiter?.getReductionDb?.();
    if (reported != null) return reported;
    if (!_grBuf || _grBuf.length !== outputAnalyser.fftSize) _grBuf = new Float32Array(outputAnalyser.fftSize);
    outputAnalyser.getFloatTimeDomainData(_grBuf);
    let p = 0;
    for (let i = 0; i < _grBuf.length; i++) { const a = _grBuf[i] < 0 ? -_grBuf[i] : _grBuf[i]; if (a > p) p = a; }
    return softLimiterReductionDb(p);
  }

  // ── latency introspection (rig panel readout) ──────────────────────────────
  // What the browser reports plus what the strip knows it adds. `outputSec` is
  // live (Chrome updates ctx.outputLatency as the device buffer settles); input
  // capture buffering is NOT observable from JS, so the true round trip is a
  // little higher than base+output+graph. `resampled` flags a mic/output
  // clock mismatch (hidden resampler — fix in OS sound settings).
  function getLatencyInfo() {
    if (!ctx) return null;
    return {
      baseSec:   ctx.baseLatency || 0,
      outputSec: ctx.outputLatency || 0,
      graphSec:  (strip ? strip.getLatencySeconds() : 0) + (rigLimiter?.getLatencySeconds?.() || 0),
      sampleRate: ctx.sampleRate,
      inputSampleRate: _inputSampleRate,
      resampled: !!(_inputSampleRate && Math.abs(_inputSampleRate - ctx.sampleRate) > 1),
      live: isLive(),
      suspended: !isCtxRunning(),
    };
  }

  // ── rig signal level / mute (channel-strip volume + mute) ──────────────────
  function effSignal() { return (_sigMuted || !_sigOn) ? 0 : _sigLevel; }
  function wantCapture() { return _bufferOn || recording || (_sigOn && _sigLevel > 0); }
  // Open capture if anything needs it; close it when nothing does.
  async function ensureCaptureOpen(deviceId) {
    await ensureContext();
    await ensureCapture(deviceId ?? streamDeviceId ?? '');
  }
  function maybeCloseCapture() {
    if (!wantCapture() && srcNode) teardownCapture();
  }
  // Set value only (no capture open) — for restoring persisted state pre-gesture.
  function primeSignal(level, muted) {
    _sigLevel = clamp01(level);
    _sigMuted = !!muted;
    if (sigGain) ramp(sigGain.gain, effSignal());
  }
  async function setSignalLevel(v, deviceId) {
    _sigLevel = clamp01(v);
    if (_sigOn && _sigLevel > 0 && !srcNode) { try { await ensureCaptureOpen(deviceId); } catch (e) { console.warn('[qualia] rig signal capture failed:', e); } }
    else nudgeResume();   // capture already built — the fader move is our activation
    if (sigGain) ramp(sigGain.gain, effSignal());
    maybeCloseCapture();
  }
  function setSignalMuted(on) {
    _sigMuted = !!on;
    nudgeResume();
    if (sigGain) ramp(sigGain.gain, effSignal());
  }
  // Signal transport. Play opens the capture (must be called from a user
  // gesture the first time — getUserMedia) and un-gates the monitor/mix path;
  // stop gates it back to silence and releases the input device unless the
  // lookback buffer or a running take still needs the capture. Mute stays the
  // cheap mid-set gate (capture kept hot, zero-cost resume); stop is the
  // vox-style "really off" — no OS mic indicator, nothing in the mix.
  async function playSignal(deviceId) {
    _sigOn = true;
    if (!srcNode) {
      try { await ensureCaptureOpen(deviceId); }
      catch (e) { _sigOn = false; notifyLive(); throw e; }
    } else {
      nudgeResume();
    }
    if (sigGain) ramp(sigGain.gain, effSignal());
    notifyLive();
  }
  function stopSignal() {
    _sigOn = false;
    if (sigGain) ramp(sigGain.gain, effSignal());
    // Let the mute ramp land before the graph teardown so stop doesn't click.
    setTimeout(() => maybeCloseCapture(), 80);
    notifyLive();
  }
  function isSignalOn() { return _sigOn; }
  function getSignal() { return { level: _sigLevel, muted: _sigMuted, on: _sigOn, live: isLive() }; }
  function getChannels() { return _channels; }
  // Switch the input channel mode (mono / stereo / left / right). Reopens the
  // capture (cheap; loops keep playing) so the input routing rebuilds — unless
  // mid-record, where it applies next open.
  async function setChannels(mode) {
    const next = ['stereo', 'left', 'right'].includes(mode) ? mode : 'mono';
    if (next === _channels) return;
    _channels = next;
    if (srcNode && !recording) { try { await openCapture(streamDeviceId); } catch (e) { console.warn('[qualia] channel mode switch failed:', e); } }
  }

  // Dedupe concurrent opens — a fader drag from 0 can call this many times
  // before the first getUserMedia resolves (srcNode is still null), which would
  // otherwise open several streams and teardown-race each other.
  let _openPromise = null;
  async function ensureCapture(deviceId) {
    const want = deviceId || '';
    if (srcNode && want === (streamDeviceId || '')) return;
    if (_openPromise) {
      try { await _openPromise; } catch {}
      if (srcNode && want === (streamDeviceId || '')) return;
    }
    _openPromise = openCapture(want).finally(() => { _openPromise = null; });
    return _openPromise;
  }

  function armRecorder(on) {
    if (usingWorklet && recNode) {
      try { recNode.port.postMessage({ cmd: on ? 'start' : 'stop' }); } catch {}
    }
    // ScriptProcessor path is gated by the `recording` flag directly.
  }

  // ── count-in ──
  // Two short pips through the rig master (so they obey the rig level/mute and
  // the pause brake, and never touch the recorder — which taps the strip
  // output, upstream of here — so a count-in can't land in the take). Only used
  // by the free-run delayed record: hands are on the steel, the click is the
  // only cue that the IN point is coming.
  function playCountIn({ pulses = 2, spacingSec = 0.5, level = 0.28 } = {}) {
    if (!ctx) return;
    ensureRigMaster();
    // The pips ride rigMaster, which now carries RIG_MAKEUP — divide it back
    // out so the click stays at its tuned loudness relative to the fader.
    level = level / RIG_MAKEUP;
    const t0 = ctx.currentTime + 0.02;
    for (let i = 0; i < pulses; i++) {
      const at = t0 + i * spacingSec;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      // Last pip an octave up — "and… IN".
      osc.frequency.setValueAtTime(i === pulses - 1 ? 1760 : 880, at);
      g.gain.setValueAtTime(0.0001, at);
      g.gain.linearRampToValueAtTime(level, at + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.06);
      osc.connect(g); g.connect(rigMaster);
      osc.start(at); osc.stop(at + 0.09);
      osc.onended = () => { try { osc.disconnect(); g.disconnect(); } catch {} };
    }
  }

  // ── record ──
  // `transientStart` (free-run only) captures from the moment of arming but
  // parks the loop's IN point on the first note played — see detectTransient.
  // `lengthCycles` (synced only) fixes the take's length up front: IN still
  // snaps to the next `grid` downbeat, but OUT is IN + lengthCycles whenever
  // stopRecording is called, instead of the boundary nearest the stop. That's
  // the Strudel `track(name, cycles)` capture — see getRecordPlan().
  // `minLeadCycles` pushes IN to a later downbeat when the next one is closer
  // than that (a hands-free capture needs a count-in to get to the instrument).
  async function startRecording({ grid = 1, syncOn = false, cps = 0.5, deviceId = '', transientStart = false, onTransient = null, lengthCycles = 0, minLeadCycles = 0 } = {}) {
    if (recording) return { snapped: false };
    await ensureContext();
    await ensureCapture(deviceId);
    recSeq++;
    recChans = []; recChannelCount = 1; recFrames = 0;
    firstChunkAbs = null;
    armEstimateAbs = ctx.currentTime;
    recN = grid > 0 ? grid : 1;
    recCps = cps > 0 ? cps : 0.5;
    resetLivePeaks();
    snapIn = null;
    _transient = null; transientFrame = null;
    if (syncOn) {
      const info = syncStrudel?.getStrudelCyclePos?.();
      if (info && info.cps > 0 && typeof info.pos === 'number') {
        const cycleIn = recordInCycle(info.pos, recN, minLeadCycles);   // next grid downbeat (after the count-in)
        const inAbs = armEstimateAbs + (cycleIn - info.pos) / info.cps;  // absolute ctx time
        snapIn = { cycleIn, inAbs, cps: info.cps, len: lengthCycles > 0 ? lengthCycles : 0 };
        recCps = info.cps;
      }
    }
    // Transient start only makes sense free-run: with a grid snap the IN point
    // is already decided by the cycle boundary.
    if (transientStart && !snapIn) _transient = { floor: 1, chunks: 0, onFire: onTransient };
    recording = true;
    armRecorder(true);
    return { snapped: !!snapIn, listening: !!_transient, cycleIn: snapIn ? snapIn.cycleIn : null };
  }
  // The running take's snap plan, in the looper's own clock: seconds until the
  // IN downbeat (≤ 0 once it has passed) and, for a fixed-length take, until
  // OUT at the cps it was armed at. null when not recording / not snapped.
  function getRecordPlan() {
    if (!recording || !snapIn || !ctx) return null;
    const now = ctx.currentTime;
    return {
      cycleIn: snapIn.cycleIn,
      lengthCycles: snapIn.len || 0,
      cps: snapIn.cps,
      toInSec: snapIn.inAbs - now,
      toOutSec: snapIn.len ? snapIn.inAbs + snapIn.len / snapIn.cps - now : null,
    };
  }
  // Drop the running take on the floor (no buffer, no wait for OUT).
  function abortRecording() {
    if (!recording) return false;
    recording = false;
    armRecorder(false);
    recChans = []; recFrames = 0;
    snapIn = null; _transient = null; transientFrame = null;
    maybeCloseCapture();
    return true;
  }
  // True while a transient-start take is armed but hasn't heard its first note.
  function isAwaitingTransient() { return !!_transient; }

  // Resolves to a track { buffer, sampleRate, loopStartBase, regionFrames,
  // naturalSeconds, recordedCycles } or null. The stored buffer is the loop
  // region with PAD_SEC of headroom on each side so the nudge can slide it.
  function stopRecording({ grid = 1, syncOn = false } = {}) {
    return new Promise((resolve) => {
      if (!recording) { resolve(null); return; }
      const seq = recSeq;
      const N = grid > 0 ? grid : 1;
      let outAbs = ctx.currentTime;
      let cycleOut = null;
      let exactSec = 0;             // fixed-length take at a steady tempo: its exact duration
      if (snapIn) {
        const info = syncStrudel?.getStrudelCyclePos?.();
        const live = info && info.cps > 0 && typeof info.pos === 'number';
        if (snapIn.len) {
          // Fixed-length take: OUT was decided at arm time. Place it off the
          // live clock when Strudel is readable (tracks a tempo change during
          // the take), else off the arm-time cps.
          cycleOut = snapIn.cycleIn + snapIn.len;
          outAbs = live ? ctx.currentTime + (cycleOut - info.pos) / info.cps
                        : snapIn.inAbs + snapIn.len / snapIn.cps;
          // IN and OUT are each read off two clocks that tick in 128-frame
          // quanta, so (OUT − IN) lands a few ms off the musical length. When
          // the tempo didn't move during the take, cut it to exactly
          // len / cps instead: a natural-rate loop then stays in lock without
          // re-locks, and Strudel's loopAt plays the take at rate 1.000 (a
          // 6 ms error on a 2 s take is 5 cents of pitch).
          if (!live || Math.abs(info.cps / snapIn.cps - 1) < 1e-6) exactSec = snapIn.len / snapIn.cps;
        } else if (live) {
          const stopAbs = ctx.currentTime;
          cycleOut = Math.round(info.pos / N) * N;                 // NEAREST grid boundary
          if (cycleOut <= snapIn.cycleIn) cycleOut = snapIn.cycleIn + N;   // ≥ one grid unit
          outAbs = stopAbs + (cycleOut - info.pos) / info.cps;
          // Same cut as the fixed-length take above: a hand-stopped synced take
          // spans a whole number of cycles too, so at a steady tempo its length
          // is exactly cycles / cps — not whatever two quantised clock reads
          // happen to differ by.
          if (snapIn.cps > 0 && Math.abs(info.cps / snapIn.cps - 1) < 1e-6) exactSec = (cycleOut - snapIn.cycleIn) / snapIn.cps;
        }
      }

      const finish = () => {
        // Aborted while waiting out OUT + pad (abortRecording), possibly with
        // a newer take already running: nothing of ours to cut.
        if (!recording || seq !== recSeq) { resolve(null); return; }
        recording = false;
        armRecorder(false);
        // Release the rig capture if nothing else wants it open (buffer off and
        // the signal monitor down); the ring keeps filling otherwise.
        maybeCloseCapture();
        const sr = ctx.sampleRate;
        const total = recFrames;
        const nch = Math.max(1, recChannelCount);
        // Concat per-channel chunk lists into contiguous channel arrays.
        const all = [];
        for (let c = 0; c < nch; c++) {
          const a = new Float32Array(total);
          let off = 0;
          for (const chunk of (recChans[c] || [])) { a.set(chunk, off); off += chunk.length; }
          all.push(a);
        }
        recChans = [];

        const z = frameZeroAbs();
        const pad = Math.round(PAD_SEC * sr);
        let inFrame, outFrame, recordedCycles;
        if (snapIn && cycleOut != null) {
          inFrame  = Math.round((snapIn.inAbs - z) * sr);
          outFrame = exactSec > 0 ? inFrame + Math.round(exactSec * sr) : Math.round((outAbs - z) * sr);
          recordedCycles = cycleOut - snapIn.cycleIn;
        } else if (transientFrame != null) {
          // Free-run + transient start: the loop begins at the first note, backed
          // off a few ms so the attack itself isn't shaved off the front. What's
          // before it stays in the buffer as pre-roll for the nudge.
          inFrame = Math.max(0, transientFrame - Math.round(0.004 * sr));
          outFrame = total; recordedCycles = null;
        } else {
          inFrame = 0; outFrame = total; recordedCycles = null;
        }
        inFrame = Math.max(0, Math.min(total, inFrame));
        outFrame = Math.max(inFrame, Math.min(total, outFrame));
        const regionFrames = outFrame - inFrame;
        if (regionFrames < 16) { snapIn = null; _transient = null; transientFrame = null; resolve(null); return; }

        // Slice with PAD on each side (clamped to what was captured).
        const padStart = Math.min(pad, inFrame);
        const padEnd   = Math.min(pad, total - outFrame);
        const sliceFrom = inFrame - padStart;
        const sliceTo   = outFrame + padEnd;
        const regionLen = sliceTo - sliceFrom;
        const buffer = ctx.createBuffer(nch, regionLen, sr);
        for (let c = 0; c < nch; c++) buffer.copyToChannel(all[c].subarray(sliceFrom, sliceTo), c);
        const loopStartBase = padStart;   // sample idx of the musical IN within `buffer`
        const anchorCycle = (snapIn && cycleOut != null) ? snapIn.cycleIn : null;

        snapIn = null;
        _transient = null; transientFrame = null;
        resolve({
          buffer, sampleRate: sr,
          loopStartBase, regionFrames,
          naturalSeconds: regionFrames / sr,
          recordedCycles,
          anchorCycle,      // Strudel cycle of the IN downbeat (phrase lock); null = free take
          contentFrames: trailingContentFrames(buffer, loopStartBase, regionFrames, sr),
        });
      };

      // Wait for the OUT boundary + the post-pad audio to arrive (so the nudge
      // has headroom). If OUT already elapsed (rounded down), finish now.
      const waitMs = (outAbs + PAD_SEC - ctx.currentTime) * 1000;
      if (waitMs < 5) finish();
      else setTimeout(finish, waitMs + 20);
    });
  }

  // ── retroactive ring buffer ──
  // Keep the capture open so the worklet's always-on ring keeps filling, even
  // when not recording. Retro only works on the worklet path (the ring lives in
  // the processor); the ScriptProcessor fallback returns not-capable.
  async function startBuffer(deviceId) {
    await ensureContext();
    await ensureCapture(deviceId || streamDeviceId || '');
    _bufferOn = true;
    return usingWorklet;
  }
  function stopBuffer() {
    _bufferOn = false;
    maybeCloseCapture();   // keep open if the signal monitor or a record needs it
  }

  // Grab the most recent `cycles` of the live ring as a loop, phase-locked to
  // the Strudel grid. Resolves to the same track shape as stopRecording (buffer
  // padded both sides, loopStartBase, regionFrames, naturalSeconds,
  // recordedCycles) or null when the ring can't cover a single grid unit.
  async function grabRetro({ grid = 1, syncOn = false, cps = 0.5, cycles = 4, auto = false } = {}) {
    if (!usingWorklet || !recNode) return null;     // ring lives in the worklet
    await ensureContext();
    if (!srcNode) return null;                       // capture must be open
    const N = grid > 0 ? grid : 1;
    // auto: grab as many whole `cycles`-blocks as hold sound (see below), up
    // to what the ring holds — so start from the ring's worth, trimmed later.
    const block = Math.max(N, Math.round((cycles > 0 ? cycles : N) / N) * N);
    let L = auto ? Infinity : block;

    // Anchor the Strudel grid to a looper-ctx reference time read right now.
    const tRef = ctx.currentTime;
    const info = syncOn ? readClock() : null;
    const effCps = info ? info.cps : (cps > 0 ? cps : 0.5);

    // OUT boundary: the NEAREST grid boundary, same rule as stop-record. When
    // that's still ahead (grab pressed just before the downbeat) we wait for
    // it rather than dropping back a whole grid unit — the old fallback threw
    // away the phrase you'd just played and grabbed the one before it.
    // Free mode ends "now".
    let endCycle = null, outAbs = tRef;
    if (info) {
      endCycle = retroOutCycle(info.pos, N);
      outAbs = tRef + (endCycle - info.pos) / info.cps;
    }
    // Then also wait out PAD_SEC past OUT, like stop-record does, so the take
    // has post-roll for the nudge. Without it a grab couldn't slide later
    // (the usual latency-compensating direction), so grabs sat early against
    // recorded takes by the whole nudge.
    const waitSec = Math.max(0, outAbs + PAD_SEC + 0.03 - ctx.currentTime);

    // Clamp to what the ring can hold (PAD headroom both ends + the wait).
    const maxByRing = Math.max(N, Math.floor(((RING_SECONDS - 2 * PAD_SEC - 0.3 - waitSec) * effCps) / N) * N);
    if (L > maxByRing) L = maxByRing;

    if (waitSec > 0) await new Promise((r) => setTimeout(r, waitSec * 1000));
    if (!recNode || !srcNode) return null;           // capture closed while waiting

    const secondsWanted = (ctx.currentTime - outAbs) + L / effCps + PAD_SEC + 0.3;
    const id = `g${(_grabSeq++).toString(36)}`;
    const resp = await new Promise((resolve) => {
      _pendingGrabs.set(id, resolve);
      try { recNode.port.postMessage({ cmd: 'grab', seconds: secondsWanted, id }); }
      catch { _pendingGrabs.delete(id); resolve(null); }
      setTimeout(() => { if (_pendingGrabs.has(id)) { _pendingGrabs.delete(id); resolve(null); } }, 2000);
    });
    if (!resp || !resp.chans || !resp.chans.length || !resp.frames) return null;

    const sr = resp.sampleRate || ctx.sampleRate;
    const total = resp.frames;
    const fpc = sr / effCps;                          // frames per cycle

    // Clamp OUT to the captured end (it can't grab audio not yet captured).
    if (outAbs > resp.tEnd) outAbs = resp.tEnd;
    let outFrame = Math.round((outAbs - resp.tStart) * sr);
    outFrame = Math.max(0, Math.min(total, outFrame));

    // Step back whole grid units from OUT, clamped to the audio present, so the
    // loop is an integer number of cycles and phase-locked to the grid.
    const maxL = Math.floor(outFrame / fpc / N) * N;
    if (maxL < N) return null;                        // ring too short for one unit
    let effL = Math.max(N, Math.min(L, maxL));
    if (auto) {
      // Back from OUT one block at a time, keeping blocks while they're
      // audible; always at least one block (you pressed grab). A ring shorter
      // than one block keeps the grid-unit length the ring allows.
      const chans = resp.chans.map(c => (c instanceof Float32Array ? c : new Float32Array(c)));
      const maxBlocks = Math.floor(effL / block);
      if (maxBlocks >= 1) {
        const n = countAudibleBlocks(chans, outFrame, block * fpc, maxBlocks, sr);
        effL = Math.max(1, n) * block;
      }
    }
    let inFrame = Math.round(outFrame - effL * fpc);
    inFrame = Math.max(0, Math.min(outFrame, inFrame));
    const regionFrames = outFrame - inFrame;
    if (regionFrames < 16) return null;

    const pad = Math.round(PAD_SEC * sr);
    const padStart = Math.min(pad, inFrame);
    const padEnd   = Math.min(pad, total - outFrame);
    const sliceFrom = inFrame - padStart;
    const sliceTo   = outFrame + padEnd;
    const regionLen = sliceTo - sliceFrom;
    const nch = resp.chans.length;
    const buffer = ctx.createBuffer(nch, regionLen, sr);
    for (let c = 0; c < nch; c++) {
      const src = resp.chans[c] instanceof Float32Array ? resp.chans[c] : new Float32Array(resp.chans[c]);
      buffer.copyToChannel(src.subarray(sliceFrom, sliceTo), c);
    }
    return {
      buffer, sampleRate: sr,
      loopStartBase: padStart,
      regionFrames,
      naturalSeconds: regionFrames / sr,
      recordedCycles: effL,
      // Strudel cycle the loop head was played on — the phrase anchor that
      // keeps it on the same bar across stop/starts (null = free grab).
      anchorCycle: endCycle != null ? endCycle - effL : null,
      contentFrames: trailingContentFrames(buffer, padStart, regionFrames, sr),
    };
  }

  // ── playback / monitor bus ──
  function ensureBus() {
    if (loopMaster) return;
    loopMaster = ctx.createGain();
    loopMaster.gain.value = loopMasterTarget();
    // Tag so Strudel's connect-into-destination mute patch leaves the looper
    // alone — the looper owns its own mute on loopMaster (mirrors kit.output).
    loopMaster.__qualiaBypassMute = true;
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.40;
    ensureRigMaster();
    loopLimiter = makeLimiter(ctx, _autoLevel, {
      ceilingDb: LOOP_LIMITER_CEILING_DB,
      lookaheadMs: LOOP_LIMITER_LOOKAHEAD_MS,
      releaseMs: LOOP_LIMITER_RELEASE_MS,
    });
    loopLimiter.__qualiaBypassMute = true;
    loopMaster.connect(loopLimiter);
    loopLimiter.connect(rigMaster);
    _loopTapGate = makeTapGate();
    loopLimiter.connect(_loopTapGate);
    _loopTapGate.connect(analyser);
  }

  // Register the looper's loop output with audio.js so it drives the
  // visualizers AND lands in the recordable screen-recording mix.
  function ensureAdopted() {
    if (_adopted || !analyser) return;
    audio?.adoptAnalyser?.(ctx, analyser, 'looper');
    _adopted = true;
  }

  function derivePlaybackRate(track, cps) {
    const targetSec = track.length / (cps > 0 ? cps : 0.5);   // wall seconds for `length` cycles
    const rate = track.naturalSeconds / targetSec;
    return (rate > 0 && isFinite(rate)) ? rate : 1;
  }

  // Frames of audible content from the region head, i.e. the region minus
  // trailing near-silence — so "tile" can repeat gaplessly while "once" keeps the
  // full region (its trailing silence becomes the rest-of-the-bar). Scans back in
  // 5ms windows for the last sound, adds a 20ms tail, snaps to a zero-crossing to
  // avoid a click. Returns regionFrames when there's no trailing silence.
  function trailingContentFrames(buffer, startFrame, regionFrames, sr) {
    const THRESH = 0.008;                          // ≈ -42 dBFS
    const win = Math.max(1, Math.round(0.005 * sr));
    const nch = buffer.numberOfChannels;
    const end = startFrame + regionFrames;
    let last = startFrame;
    for (let w = end; w > startFrame; w -= win) {
      const from = Math.max(startFrame, w - win);
      let peak = 0;
      for (let c = 0; c < nch; c++) {
        const d = buffer.getChannelData(c);
        for (let i = from; i < w; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; }
      }
      if (peak >= THRESH) { last = w; break; }
    }
    let content = Math.min(regionFrames, (last - startFrame) + Math.round(0.02 * sr));
    const d0 = buffer.getChannelData(0);
    for (let i = startFrame + content; i < end - 1; i++) {
      if ((d0[i] <= 0 && d0[i + 1] > 0) || (d0[i] >= 0 && d0[i + 1] < 0)) { content = i - startFrame; break; }
    }
    return Math.max(1, Math.min(regionFrames, content));
  }

  // Effective loop-start sample within track.buffer after applying the nudge,
  // clamped so the region stays inside the padded buffer.
  function effLoopStartFrame(track) {
    const sr = track.sampleRate;
    const maxStart = Math.max(0, track.buffer.length - track.regionFrames);
    // + the loop limiter's lookahead: the bus delays every loop by that much,
    // so start that much further in to land on the grid unchanged.
    const want = track.loopStartBase + Math.round(((_offsetMs + LOOP_LIMITER_LOOKAHEAD_MS) / 1000) * sr);
    return Math.max(0, Math.min(maxStart, want));
  }

  // Rebuild an AudioBuffer from stored PCM (for IndexedDB restore). Accepts a
  // single Float32Array (legacy mono) or an array of per-channel Float32Arrays
  // (stereo). Uses the looper's own ctx; a buffer may carry its own sampleRate
  // (BufferSource resamples on playback) so a recording survives a
  // different-rate reload.
  function makeBuffer(pcm, sampleRate) {
    const chans = Array.isArray(pcm) ? pcm : (pcm ? [pcm] : null);
    if (!chans || !chans.length || !chans[0] || !chans[0].length) return null;
    if (!ctx) {
      try { ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' }); }
      catch { return null; }
    }
    const len = chans[0].length;
    const buf = ctx.createBuffer(chans.length, len, sampleRate || ctx.sampleRate);
    for (let c = 0; c < chans.length; c++) {
      const d = chans[c] instanceof Float32Array ? chans[c] : new Float32Array(chans[c]);
      buf.copyToChannel(d.length === len ? d : d.subarray(0, len), c);
    }
    return buf;
  }

  // The current loop region [startFrame, endFrame] for the renderer.
  function getLoopRegion(track) {
    if (!track || !track.buffer) return null;
    const startFrame = effLoopStartFrame(track);
    return { startFrame, endFrame: startFrame + track.regionFrames };
  }

  // Strudel's audible cycle clock { pos, cps }, or null when it isn't playing /
  // readable (the loop then free-runs until the watchdog can lock it).
  function readClock() {
    const info = syncStrudel?.getStrudelCyclePos?.();
    return (info && info.cps > 0 && typeof info.pos === 'number' && isFinite(info.pos)) ? info : null;
  }

  // Where (absolute looper-ctx time) and at what loop phase a voice starts.
  // Synced: phrase-locked to Strudel via the take's anchor cycle (see
  // looper-lock.js) — on the next grid boundary, or right now with "start
  // now". Unsynced / Strudel stopped: a tiny lookahead at the loop head.
  function lockPlan({ grid, syncOn, immediate, anchor, loopDurSec }) {
    const now = ctx.currentTime;
    const info = syncOn ? readClock() : null;
    if (!info) return { when: now + START_MARGIN, phase: 0, cps: null };
    const { aheadSec, phase } = planLock({
      pos: info.pos, cps: info.cps, anchor, loopDurSec, grid, immediate, margin: START_MARGIN,
    });
    return { when: now + aheadSec, phase, cps: info.cps };
  }

  // The persistent output channel for a track (gain → panner → loopMaster),
  // created on demand and reused across play/stop. Volume, mute + pan live here.
  // Takes are stereo, so StereoPanner acts as a balance control (pan ±1 fades
  // the opposite side out) rather than collapsing the image to mono.
  function ensureChan(id) {
    let c = chans.get(id);
    if (!c) {
      const gain = ctx.createGain();
      gain.gain.value = 1;
      let panner = null;
      try { panner = ctx.createStereoPanner(); panner.pan.value = 0; } catch {}
      if (panner) { gain.connect(panner); panner.connect(loopMaster); }
      else gain.connect(loopMaster);
      c = { gain, panner, stretch: null, vol: 0.5, pan: 0, muted: false, mod: 1, modMuted: false };
      chans.set(id, c);
    }
    return c;
  }
  // A channel's gain target: the panel's fader × mute, times the code-side
  // multiplier / mute set by Strudel's track(name, n, { gain, mute }) — kept
  // apart so code never moves (or persists into) the performer's fader.
  const chanLevel = (c) => ((c.muted || c.modMuted) ? 0 : c.vol * c.mod);

  // Lazily attach a Signalsmith stretch node to a channel (pitch-preserving
  // time-stretch). Cached on the channel; null if the library fails to load
  // (caller falls back to varispeed).
  async function ensureStretch(c, channels) {
    if (c.stretch) return c.stretch;
    const node = await createStretchNode(ctx, channels);
    if (!node) return null;
    try { node.connect(c.gain); } catch {}
    c.stretch = node;
    return node;
  }

  // ── Loop-seam crossfade ────────────────────────────────────────────────────
  // A loop region whose IN/OUT are grid boundaries lands mid-waveform, so the
  // wrap (last sample → first sample) is an amplitude step — an audible click
  // every pass, which on sustained ambient material is a metronome of clicks.
  // Fix: equal-power crossfade the region's TAIL into the audio immediately
  // BEFORE the region start (the ring/recording has pre-roll), so at the wrap
  // the signal is genuinely continuous (B[s-1]→B[s] as recorded). With no
  // pre-roll, fall back to a micro fade-out(tail)+fade-in(head) — a tiny dip,
  // never a click.
  const SEAM_FADE_SEC = 0.008;

  // Bake the seam into the track's buffer IN PLACE, before source.start()
  // acquires the content. Returns an undo record (restored by stopVoice) so
  // the stored PCM/waveform stays pristine and re-locks re-bake at the new
  // nudge-shifted position.
  function bakeSeam(buffer, startFrame, loopFrames, sr) {
    const n = Math.min(Math.round(SEAM_FADE_SEC * sr), loopFrames >> 1);
    if (n < 8) return null;
    const tailAt = startFrame + loopFrames - n;
    const hasPre = startFrame >= n;
    const nch = buffer.numberOfChannels;
    const saved = { tailAt, n, tails: [], heads: hasPre ? null : [] };
    for (let ch = 0; ch < nch; ch++) {
      const d = buffer.getChannelData(ch);
      saved.tails.push(d.slice(tailAt, tailAt + n));
      if (!hasPre) saved.heads.push(d.slice(startFrame, startFrame + n));
      for (let i = 0; i < n; i++) {
        const t = (i + 1) / n;
        const gOut = Math.cos(t * Math.PI / 2);
        if (hasPre) {
          d[tailAt + i] = d[tailAt + i] * gOut + d[startFrame - n + i] * Math.sin(t * Math.PI / 2);
        } else {
          d[tailAt + i] *= gOut;                       // tail → 0…
          d[startFrame + i] *= Math.sin((i / n) * Math.PI / 2); // …head from 0
        }
      }
    }
    saved.startFrame = startFrame;
    return saved;
  }

  function unbakeSeam(buffer, bake) {
    if (!bake) return;
    try {
      for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
        const d = buffer.getChannelData(ch);
        d.set(bake.tails[ch], bake.tailAt);
        if (bake.heads) d.set(bake.heads[ch], bake.startFrame);
      }
    } catch {}
  }

  // Same crossfade applied to freshly-sliced region copies (the stretch path
  // owns its copies, so no undo needed). `preSlices` = per-channel arrays of
  // the n samples before the region start, or null.
  function xfadeRegionCopies(regions, preSlices, sr) {
    const len = regions[0]?.length || 0;
    const n = Math.min(Math.round(SEAM_FADE_SEC * sr), len >> 1);
    if (n < 8) return;
    for (let ch = 0; ch < regions.length; ch++) {
      const d = regions[ch];
      const pre = preSlices ? preSlices[ch] : null;
      for (let i = 0; i < n; i++) {
        const t = (i + 1) / n;
        const gOut = Math.cos(t * Math.PI / 2);
        if (pre) d[len - n + i] = d[len - n + i] * gOut + pre[i] * Math.sin(t * Math.PI / 2);
        else {
          d[len - n + i] *= gOut;
          d[i] *= Math.sin((i / n) * Math.PI / 2);
        }
      }
    }
  }

  // Start (or restart) one track's loop voice. Other voices keep playing — only
  // the voice for this track.id is replaced, so re-locking one loop to a new
  // boundary (length / nudge change) doesn't disturb the rest.
  async function playVoice(track, { grid = 1, syncOn = false, cps = 0.5, immediate = false } = {}) {
    if (!track || !track.buffer || !track.id) return false;
    await ensureContext();
    ensureBus();
    // No re-trim on this internal stop: the replacement voice re-trims at its
    // start time, so a re-lock doesn't bounce the stack up and back down.
    stopVoice(track.id, { retrim: false });
    const c = ensureChan(track.id);
    const pm = _pendingMods.get(track.id);
    if (pm) { _pendingMods.delete(track.id); c.mod = Math.max(0, Math.min(2, Number.isFinite(+pm.gain) ? +pm.gain : 1)); c.modMuted = !!pm.mute; }
    c.vol = clamp01(track.volume == null ? 0.5 : track.volume);
    c.muted = !!track.muted;
    c.pan = clampPan(track.pan);
    if (c.panner) { try { c.panner.pan.cancelScheduledValues(0); c.panner.pan.value = c.pan; } catch {} }
    try { c.gain.gain.cancelScheduledValues(0); } catch {}   // a hand-over fade may still be scheduled
    c.gain.gain.value = chanLevel(c);
    const sr = track.sampleRate;
    // Fill mode decides rate + loop length:
    //   fit  → stretch the region to `length` cycles (rate ≠ 1; vari/keep pitch)
    //   once → natural rate, loop the FULL region (trailing silence = rest of bar)
    //   tile → natural rate, loop the region trimmed of trailing silence (gapless)
    const mode = track.fitMode || 'once';
    const isFit = mode === 'fit';
    // Synced, the live Strudel tempo wins over the caller's cached cps, so a
    // fit take is sized to the tempo it's about to lock against.
    const clk = syncOn ? readClock() : null;
    const rate = isFit ? derivePlaybackRate(track, clk ? clk.cps : cps) : 1;
    const loopFrames = (mode === 'tile')
      ? Math.max(1, Math.min(track.regionFrames, track.contentFrames || track.regionFrames))
      : track.regionFrames;
    const startFrame = effLoopStartFrame(track);
    const regionSec = loopFrames / sr;
    const playLoopDur = regionSec / rate;   // output seconds per loop

    // When + phase to start at: the next grid boundary (default) or right now
    // ("start now"), at the phase that puts the take back on the bar of the
    // phrase it was captured on. Computed fresh per call (after any async load).
    const anchor = Number.isFinite(track.anchorCycle) ? track.anchorCycle : 0;
    const plan = () => lockPlan({ grid, syncOn, immediate, anchor, loopDurSec: playLoopDur });
    // What the lock watchdog needs to check + re-lock this voice later.
    const lockInfo = (when, lockCps) => ({ track, grid, syncOn, anchor, when, lockCps, strikes: 0 });

    // Pitch-preserving path: feed the nudge-adjusted region (all channels) into
    // the stretch node and loop it at `rate` with no pitch shift. Only in `fit`
    // mode — once/tile play at natural rate (1×), where there's nothing to
    // pitch-preserve, so they take the plain varispeed path below.
    if (isFit && track.preservePitch) {
      const nch = track.buffer.numberOfChannels;
      const node = await ensureStretch(c, nch);
      if (node) {
        const regions = [];
        for (let ch = 0; ch < nch; ch++) regions.push(track.buffer.getChannelData(ch).slice(startFrame, startFrame + track.regionFrames));
        // Seam crossfade on the copies (see bakeSeam) so the stretch loop
        // doesn't click every wrap.
        const nPre = Math.min(Math.round(SEAM_FADE_SEC * sr), track.regionFrames >> 1);
        const preSlices = startFrame >= nPre && nPre >= 8
          ? Array.from({ length: nch }, (_, ch) => track.buffer.getChannelData(ch).slice(startFrame - nPre, startFrame))
          : null;
        xfadeRegionCopies(regions, preSlices, sr);
        try {
          node.dropBuffers();
          await node.addBuffers(regions);
          const { when, phase, cps: lockCps } = plan();   // re-read after the async load for a tight lock
          node.schedule({ output: when, active: true, input: phase * regionSec, rate, semitones: 0, loopStart: 0, loopEnd: regionSec });
          voices.set(track.id, { kind: 'stretch', playStartAbs: when - phase * playLoopDur, playLoopDur, ...lockInfo(when, lockCps) });
          applyTrim(when);
          ensureLockWatch();
          ensureAdopted();
          return true;
        } catch (err) {
          console.warn('[qualia] looper stretch playback failed; varispeed fallback:', err);
        }
      }
    }

    // Varispeed path (default): a looping BufferSource (pitch shifts with rate).
    // Stereo buffers play natively; `offset` drops in at the current phase.
    // Seam-bake BEFORE start() and keep it for the voice's lifetime (restored
    // in stopVoice): whether the engine snapshots the buffer at start() or
    // keeps referencing it live (implementations differ), the playing loop has
    // the crossfade either way. A persist/export while the voice plays
    // captures the 8 ms seam — which loops cleanly in a DAW too; stopped
    // tracks persist pristine. A re-lock (stop→play) re-bakes at the new
    // nudge-shifted position.
    const seam = bakeSeam(track.buffer, startFrame, loopFrames, sr);
    const { when, phase, cps: lockCps } = plan();
    const source = ctx.createBufferSource();
    source.buffer = track.buffer;
    source.loop = true;
    source.loopStart = startFrame / sr;
    source.loopEnd = (startFrame + loopFrames) / sr;
    source.playbackRate.value = rate;
    source.connect(c.gain);
    source.start(when, (startFrame + phase * loopFrames) / sr);
    voices.set(track.id, { kind: 'buffer', source, playStartAbs: when - phase * playLoopDur, playLoopDur, seam, buffer: track.buffer, ...lockInfo(when, lockCps) });
    applyTrim(when);
    ensureAdopted();
    ensureLockWatch();
    return true;
  }

  // ── lock watchdog ──
  // Loops are free-running BufferSources once started, so anything that moves
  // Strudel's clock afterwards (■/▶ on Strudel resets its cycle count to 0, a
  // setcps, a playback-sync jump) used to leave them wherever they were. This
  // compares each synced voice against the clock a few times a second and
  // re-locks it (dropped in at the right phase, not waiting for a boundary)
  // when it's drifted off. With Strudel stopped, loops simply keep free-running
  // and snap back in as soon as it plays again.
  let _lockTimer = null;
  function ensureLockWatch() {
    if (_lockTimer || !voices.size) return;
    _lockTimer = setInterval(checkLock, LOCK_POLL_MS);
  }
  function stopLockWatch() {
    if (_lockTimer) { clearInterval(_lockTimer); _lockTimer = null; }
  }
  function checkLock() {
    if (!voices.size || !ctx) { stopLockWatch(); return; }
    // Right after a Strudel (re)start its scheduler can still expose the
    // previous run's anchor — wait until it's fresh, like the sequencer does.
    if (syncStrudel?.isStrudelSchedulerFresh && !syncStrudel.isStrudelSchedulerFresh()) return;
    const info = readClock();
    if (!info) return;
    const now = ctx.currentTime;
    for (const v of voices.values()) {
      if (!v.syncOn || !v.track || v.relocking || v.ending || now < v.when + 0.05) continue;
      let off;
      if (!(v.lockCps > 0) || Math.abs(info.cps / v.lockCps - 1) > LOCK_CPS_TOL) off = true;
      else {
        const err = lockErrorSec({
          pos: info.pos, cps: info.cps, anchor: v.anchor,
          loopDurSec: v.playLoopDur, sinceStartSec: now - v.playStartAbs,
        });
        off = Math.abs(err) > LOCK_TOL_SEC;
      }
      v.strikes = off ? v.strikes + 1 : 0;
      if (v.strikes >= LOCK_STRIKES) relock(v);
    }
  }
  function relock(v) {
    v.relocking = true;
    console.debug('[qualia] looper re-lock', v.track.id);
    playVoice(v.track, { grid: v.grid, syncOn: true, cps: readClock()?.cps || 0.5, immediate: true })
      .catch((e) => { console.warn('[qualia] looper re-lock failed:', e); v.relocking = false; });
  }

  function stopVoice(id, { retrim = true } = {}) {
    const v = voices.get(id);
    if (!v) return;
    if (v.kind === 'buffer' && v.source) {
      try { v.source.stop(); } catch {}
      try { v.source.disconnect(); } catch {}
      if (v.seam) unbakeSeam(v.buffer, v.seam);
    } else if (v.kind === 'stretch') {
      // Keep the cached stretch node; just stop processing.
      try { chans.get(id)?.stretch?.stop(); } catch {}
    }
    voices.delete(id);
    maybeRelease();
    if (retrim) applyTrim();
  }

  // Stop a voice `sec` from now, sample-accurately on the looper's clock, with
  // a short fade — the hand-over when Strudel's own playback of the take (the
  // `tape()` sample) picks the loop up on its next boundary.
  const HANDOVER_FADE_SEC = 0.012;
  function stopVoiceIn(id, sec = 0) {
    const v = voices.get(id);
    const c = chans.get(id);
    if (!v || !c || !ctx) return false;
    const wait = Math.max(0, Number(sec) || 0);
    v.ending = true;                       // the lock watchdog leaves it alone
    if (v.kind === 'buffer' && v.source) {
      const at = ctx.currentTime + wait;
      try {
        c.gain.gain.cancelScheduledValues(at);
        c.gain.gain.setValueAtTime(chanLevel(c), at);
        c.gain.gain.linearRampToValueAtTime(0, at + HANDOVER_FADE_SEC);
        v.source.stop(at + HANDOVER_FADE_SEC + 0.004);
      } catch {}
    }
    setTimeout(() => {
      if (voices.get(id) !== v) return;    // replaced or stopped meanwhile
      stopVoice(id);
      try { c.gain.gain.cancelScheduledValues(0); c.gain.gain.value = chanLevel(c); } catch {}
    }, (wait + HANDOVER_FADE_SEC + 0.03) * 1000);
    return true;
  }

  function stopAll() {
    for (const id of Array.from(voices.keys())) stopVoice(id);
  }

  // Tear down a track's whole channel (gain + stretch node) — on delete.
  function removeTrack(id) {
    stopVoice(id);
    const c = chans.get(id);
    if (c) {
      try { c.stretch?.stop?.(); } catch {}
      try { c.stretch?.disconnect?.(); } catch {}
      try { c.gain.disconnect(); } catch {}
      try { c.panner?.disconnect(); } catch {}
      chans.delete(id);
    }
  }

  function removeAll() {
    for (const id of Array.from(chans.keys())) removeTrack(id);
    for (const id of Array.from(voices.keys())) stopVoice(id);
  }

  // Drop the adopted 'looper' analyser once nothing is looping, so the source
  // disappears from the visualizer + recordable mix when silent.
  function maybeRelease() {
    if (voices.size === 0) stopLockWatch();
    if (voices.size === 0 && _adopted) { audio?.releaseAdopted?.('looper'); _adopted = false; }
  }

  // Anchored (see param-ramp.js): every mute, fader and master move is a real
  // 40 ms ramp, not only the first one on each param.
  function ramp(param, target) { rampParam(param, target, ctx.currentTime, 0.04); }

  const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));
  const clampPan = (v) => Math.max(-1, Math.min(1, Number(v) || 0));
  // Header master (all loops) — volume + mute on loopMaster.
  function setMuted(on) { _muted = !!on; if (loopMaster) ramp(loopMaster.gain, loopMasterTarget()); }
  function setMaster(v)  { _master = clamp01(v); if (loopMaster) ramp(loopMaster.gain, loopMasterTarget()); }

  // ── auto level ──
  // loopMaster carries master × mute × trim. The trim follows how many voices
  // are actually audible, recomputed whenever a voice starts/stops or a
  // track's level/mute moves, and glides (TRIM_RAMP_SEC) so a new layer
  // settles the stack instead of stepping it.
  const TRIM_RAMP_SEC = 0.25;
  function loopMasterTarget() { return _muted ? 0 : _master * _trim; }
  function audibleVoiceCount() {
    let n = 0;
    for (const [id, v] of voices) {
      if (v.ending) continue;
      const c = chans.get(id);
      if (c && chanLevel(c) > 0) n++;
    }
    return n;
  }
  // `atAbs` (ctx time) delays the glide to when a newly scheduled voice
  // actually enters — a take queued for the next boundary shouldn't dip the
  // others a bar early.
  function applyTrim(atAbs) {
    const next = _autoLevel ? loopAutoTrim(audibleVoiceCount()) : 1;
    if (next === _trim) return;
    _trim = next;
    if (!loopMaster || !ctx) return;
    try {
      const now = ctx.currentTime, p = loopMaster.gain;
      const t = Math.max(now, Number.isFinite(atAbs) ? atAbs : now);
      p.cancelScheduledValues(now);
      p.setValueAtTime(p.value, now);
      if (t > now) p.setValueAtTime(p.value, t);
      p.linearRampToValueAtTime(loopMasterTarget(), t + TRIM_RAMP_SEC);
    } catch { ramp(loopMaster.gain, loopMasterTarget()); }
  }
  function setAutoLevel(on) {
    _autoLevel = !!on;
    if (loopLimiter) setLimiterEngaged(loopLimiter, _autoLevel);
    applyTrim();
  }
  function getAutoLevel() { return _autoLevel; }
  // Current trim in dB (0 when off / ≤1 voice) — for the status / tooltip.
  function getLoopTrimDb() { return _trim > 0 ? 20 * Math.log10(_trim) : 0; }
  // Per-track volume + mute — operate on the persistent channel gain, so they
  // work whether or not the track is currently playing. Before a track has ever
  // played there's no channel yet; the model holds the value and playVoice
  // applies it on next play.
  function setTrackVolume(id, v) {
    const c = chans.get(id);
    if (!c) return;
    c.vol = clamp01(v);
    ramp(c.gain.gain, chanLevel(c));
    applyTrim();
  }
  function setTrackMuted(id, on) {
    const c = chans.get(id);
    if (!c) return;
    c.muted = !!on;
    ramp(c.gain.gain, chanLevel(c));
    applyTrim();
  }
  // Per-track pan, −1 (left) … 0 (centre) … +1 (right). Same no-channel-yet
  // rule as volume: playVoice applies the model's value on next play.
  function setTrackPan(id, v) {
    const c = chans.get(id);
    if (!c) return;
    c.pan = clampPan(v);
    if (c.panner) ramp(c.panner.pan, c.pan);
  }
  // Code-side gain multiplier (0..2) + mute for one track. Works before the
  // track has ever played (the channel is created on demand).
  function setTrackMod(id, { gain = 1, mute = false } = {}) {
    if (!ctx || !loopMaster) {
      // No bus yet: remember it on a stub so the first play picks it up.
      _pendingMods.set(id, { gain, mute });
      return;
    }
    const c = ensureChan(id);
    c.mod = Math.max(0, Math.min(2, Number.isFinite(+gain) ? +gain : 1));
    c.modMuted = !!mute;
    ramp(c.gain.gain, chanLevel(c));
    applyTrim();
  }
  function setOffsetMs(v) { _offsetMs = Number(v) || 0; }
  function getOffsetMs() { return _offsetMs; }

  // Loop phase 0..1 across the whole take for one track, or null when that
  // track isn't playing.
  function getPlayhead01(id) {
    const v = voices.get(id);
    if (!v || v.playStartAbs == null || !(v.playLoopDur > 0) || !ctx) return null;
    const t = ctx.currentTime;
    if (t < v.playStartAbs) return 0;
    return ((t - v.playStartAbs) % v.playLoopDur) / v.playLoopDur;
  }

  // Live view for the renderer while recording: min/max peak bins (from frame
  // 0), the bin index of the musical IN, the head position in cycles, and the
  // lane geometry (grid, cps).
  function getLiveView() {
    if (!recording) return { recording: false };
    const sr = ctx?.sampleRate || 48000;
    const inFrame = snapIn ? Math.max(0, Math.round((snapIn.inAbs - frameZeroAbs()) * sr)) : 0;
    let headCycle = snapIn
      ? Math.max(0, (ctx.currentTime - snapIn.inAbs) * snapIn.cps)
      : (liveTotalFrames / sr) * recCps;
    // A fixed-length take keeps recording PAD_SEC past OUT (nudge headroom);
    // hold the head at OUT so that tail doesn't sprout an extra lane.
    if (snapIn && snapIn.len) headCycle = Math.min(headCycle, snapIn.len - 2e-3);
    return {
      recording: true,
      lengthCycles: snapIn ? (snapIn.len || 0) : 0,
      toInCycles: snapIn ? Math.max(0, (snapIn.inAbs - ctx.currentTime) * snapIn.cps) : 0,
      min: liveMin, max: liveMax, bins: liveBins,
      binSamples: liveBinSamples, sampleRate: sr,
      inBin: Math.floor(inFrame / Math.max(1, liveBinSamples)),
      grid: recN, cps: recCps,
      headCycle,
    };
  }

  function dispose() {
    // Stop every pad hard + tear down the freeze bus.
    for (const f of _freezeStack) { try { f.source.stop(); } catch {} try { f.source.disconnect(); f.gain.disconnect(); } catch {} }
    _freezeStack = [];
    try { _freezeBus?.disconnect(); } catch {}
    try { _freezeLimiter?.dispose(); } catch {}
    try { _freezeAnalyser?.disconnect(); } catch {}
    dropTapGate(_freezeTapGate); _freezeTapGate = null;
    if (_freezeAdopted) { try { audio?.releaseAdopted?.('freeze'); } catch {} _freezeAdopted = false; }
    _freezeBus = _freezeLimiter = _freezeAnalyser = null;
    for (const resolve of _pendingGrabs.values()) { try { resolve(null); } catch {} }
    _pendingGrabs.clear();
    stopLockWatch();
    removeAll();
    teardownCapture();
    if (_adopted) { audio?.releaseAdopted?.('looper'); _adopted = false; }
    try { loopMaster?.disconnect(); } catch {}
    try { loopLimiter?.dispose(); } catch {}
    loopLimiter = null;
    try { analyser?.disconnect(); } catch {}
    dropTapGate(_loopTapGate); _loopTapGate = null;
    try { outputAnalyser?.disconnect(); } catch {}
    try { rigLimiter?.dispose(); } catch {}
    try { rigMaster?.disconnect(); } catch {}
    rigMaster = outputAnalyser = rigLimiter = null;
    loopMaster = analyser = null;
    try { ctx?.close(); } catch {}
    ctx = null; workletReady = null;
  }

  return {
    ensureContext,
    // Switch the rig input device: reopen on the new device when capture is
    // live, otherwise just remember it for the next open.
    setInputDevice: async (id) => {
      const want = id || '';
      if (srcNode && !recording) await openCapture(want);
      else streamDeviceId = want;
    },
    getInputDeviceId: () => streamDeviceId,
    startRecording, stopRecording, isAwaitingTransient,
    playCountIn,
    startBuffer, stopBuffer, grabRetro,
    ensureCaptureOpen,
    setRigMuted, setRigLevel, primeRig, getRigMaster,
    /** Set-level fade multiplier (fade.js) — native ramp, not persisted. */
    fadeTo,
    setRigPaused, isRigPaused,
    setRigLimiter, getRigLimiter, primeRigLimiter, getRigReductionDb,
    getLatencyInfo,
    setSignalLevel, setSignalMuted, getSignal, primeSignal,
    // Signal transport (rig header ▶/■): play opens capture + un-gates the
    // live path; stop silences it and releases the device. Session-local.
    playSignal, stopSignal, isSignalOn,
    // Fires whenever the rig's live-ness changes — capture open/teardown, the
    // context resuming after the first user gesture, or the input device
    // dropping out. The panel/topbar subscribe so they stop reporting a rig
    // that isn't actually rendering.
    onLiveChange, isLive,
    setChannels, getChannels,
    // Channel strip — persisted config lives in looper.js; updates apply to the
    // live strip when capture is open and are remembered for the next open.
    setStripConfig: (cfg) => { _stripConfig = cfg; strip?.setConfig(cfg); },
    getStripConfig: () => (strip ? strip.getConfig() : _stripConfig),
    setStripParam: (stage, param, val) => {
      if (!_stripConfig) _stripConfig = {};
      _stripConfig[stage] = { ...(_stripConfig[stage] || {}), [param]: val };
      strip?.setParam(stage, param, val);
    },
    setStripEnabled: (stage, on) => {
      if (!_stripConfig) _stripConfig = {};
      _stripConfig[stage] = { ...(_stripConfig[stage] || {}), on: !!on };
      strip?.setEnabled(stage, !!on);
    },
    // Live pre/post-peq analyser taps for the peq editor's spectrum overlay.
    // Re-query per frame — the strip (and its taps) are rebuilt on capture open.
    getPeqAnalysers: () => strip?.getPeqAnalysers?.() || null,
    setPedalSense, calibratePedalSense, getPedalSense,
    // Peak (dBFS) reaching the amp capture, or null when no amp is live.
    getAmpInputPeakDb: () => strip?.getAmpInputPeakDb?.() ?? null,
    // Cab / IR loader: decode raw file bytes with the looper's ctx and apply to
    // the strip's convolver (kept across capture reopens). bytes are copied so
    // the caller's ArrayBuffer survives (decodeAudioData detaches its input).
    setCabIRBytes: async (bytes) => {
      if (!bytes) return false;
      await ensureContext();
      try {
        const buf = await ctx.decodeAudioData(bytes.slice(0));
        _cabBuffer = buf;
        strip?.setCabBuffer(buf);
        return true;
      } catch (e) { console.warn('[qualia] cab IR decode failed:', e); return false; }
    },
    clearCabIR: () => { _cabBuffer = null; strip?.setCabBuffer(null); },
    hasCabIR: () => !!_cabBuffer,
    // Neural amp: a normalised LSTM or WaveNet model (from neural-amp-model.js)
    // applied to the strip's worklet node; kept across capture reopens. Async —
    // a WaveNet capture waits on the WASM kernel — and rejects with a reason.
    setAmpModel: (model) => { _ampModel = model || null; return strip ? strip.setAmpModel(_ampModel) : Promise.resolve(false); },
    clearAmp: () => { _ampModel = null; return strip ? strip.setAmpModel(null).catch(() => false) : Promise.resolve(false); },
    hasAmp: () => !!_ampModel,
    // Interface instrument-input level (dBu at 0 dBFS) for NAM input
    // calibration — hardware, so it's held here across strip rebuilds rather
    // than in the strip config (which travels with tones and qualems).
    setInterfaceLevel: (dbu) => { _interfaceDbu = Number(dbu); strip?.setInterfaceLevel?.(_interfaceDbu); },
    isAmpCapable: () => typeof AudioWorkletNode !== 'undefined',
    // Context rate, for flagging a capture trained at a different one.
    getSampleRate: () => ctx?.sampleRate || 0,
    isBuffering: () => _bufferOn && !!srcNode,
    isRetroCapable: () => usingWorklet,
    // How much lookback is available right now, for the "grab" buffer readout.
    // `seconds` grows from capture-open to the RING_SECONDS cap.
    getBufferInfo: () => {
      const capable = usingWorklet && !!srcNode && _ringStartT != null;
      const seconds = capable ? Math.min(Math.max(0, ctx.currentTime - _ringStartT), RING_SECONDS) : 0;
      return { capable, seconds, capSeconds: RING_SECONDS };
    },
    getCaptureAnalyser: () => captureAnalyser,
    getTunerAnalyser: () => tunerAnalyser,
    // Freeze / infinite-sustain STACK (see freezePush above).
    toggleFreeze, isFrozen, freezeStart, freezeStop, getFreezeConfig, setFreezeConfig,
    freezePush, freezePop, freezeRegrab, freezeDepth, setFreezePaused,
    // Current monophonic pitch of the clean (pre-strip) input, in Hz, or -1
    // when the rig isn't capturing / the signal is unvoiced or too quiet. Reads
    // the tuner analyser's newest window and autocorrelates it — allocation-
    // free. Callers (the pitch-channel glue) throttle this; it never runs on
    // the audio thread.
    getInputPitchHz() {
      if (!tunerAnalyser) return -1;
      const n = Math.min(PITCH_WINDOW, tunerAnalyser.fftSize);
      const buf = n === PITCH_WINDOW ? _pitchBuf : (_pitchBuf = new Float32Array(n));
      try { tunerAnalyser.getFloatTimeDomainData(buf); } catch { return -1; }
      return autoCorrelate(buf, ctx?.sampleRate || 48000, 60, 1200);
    },
    // Full rig output (signal + loops, post master) — for the output scope.
    getOutputAnalyser: () => outputAnalyser,
    playVoice, stopVoice, stopVoiceIn, stopAll, removeTrack, removeAll,
    setMuted, setMaster, setAutoLevel, getAutoLevel, getLoopTrimDb,
    setTrackVolume, setTrackPan, setTrackMuted, setTrackMod,
    getOffsetFrames: (track) => effLoopStartFrame(track),
    setOffsetMs, getOffsetMs,
    makeBuffer,
    getLoopRegion,
    getPlayhead01,
    getLiveView,
    getRecordPlan, abortRecording,
    // Loop bus only (the recorded takes, pre rig master) — for the Strudel
    // ._rigscope({ source: 'loops' }) widget.
    getLoopAnalyser: () => analyser,
    isCapturing: () => !!srcNode,
    isRecording: () => recording,
    isVoicePlaying: (id) => voices.has(id),
    // Sync toggled while loops play: synced voices are watched + re-locked to
    // Strudel; unsynced ones are left free-running where they are.
    setVoicesSynced: (on) => { for (const v of voices.values()) { v.syncOn = !!on; v.strikes = 0; } if (on) ensureLockWatch(); },
    anyPlaying: () => voices.size > 0,
    dispose,
  };
}
